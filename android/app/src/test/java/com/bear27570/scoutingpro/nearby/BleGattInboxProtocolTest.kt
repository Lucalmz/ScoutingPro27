package com.bear27570.scoutingpro.nearby

import com.bear27570.scoutingpro.nearby.ble.BleGattChunkCodec
import com.bear27570.scoutingpro.nearby.ble.BleGattInboxConstants
import com.bear27570.scoutingpro.nearby.ble.BleGattInboxCrypto
import com.bear27570.scoutingpro.nearby.ble.BleGattInboxSessionManager
import com.bear27570.scoutingpro.nearby.ble.CompletedBleInboxPacket
import com.bear27570.scoutingpro.nearby.ble.PreparedWriteAccumulator
import java.io.File
import java.security.interfaces.ECPublicKey
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

/**
 * Pure JVM test validating Kotlin BLE GATT Inbox v1 byte-for-byte against
 * `shared/ble-gatt-inbox-vectors.json` (zero Robolectric Conscrypt JCE shadow).
 */
class BleGattInboxProtocolTest {

    private fun loadVectors(): JsonObject {
        val candidates = listOf(
            File("../shared/ble-gatt-inbox-vectors.json"),
            File("../../shared/ble-gatt-inbox-vectors.json"),
            File("shared/ble-gatt-inbox-vectors.json")
        )
        val file = candidates.firstOrNull { it.exists() }
            ?: error("Unable to locate shared/ble-gatt-inbox-vectors.json")
        return Json.decodeFromString(JsonObject.serializer(), file.readText(Charsets.UTF_8))
    }

    @Test
    fun `matches shared BLE GATT Inbox v1 golden vectors byte-for-byte`() {
        val vec = loadVectors()
        val inviteCode = vec["inviteCode"]!!.jsonPrimitive.content
        val roomPrefix = vec["roomHashPrefix"]!!.jsonPrimitive.content
        assertEquals(roomPrefix, BleGattInboxCrypto.computeRoomHashPrefix(inviteCode))

        val srvObj = vec["server"] as JsonObject
        val cliObj = vec["client"] as JsonObject
        val srvPub65 = BleGattInboxCrypto.hexToBytes(srvObj["pub65Hex"]!!.jsonPrimitive.content)
        val cliPub65 = BleGattInboxCrypto.hexToBytes(cliObj["pub65Hex"]!!.jsonPrimitive.content)
        val srvKp = BleGattInboxCrypto.keyPairFromPkcs8AndPub65(srvObj["pkcs8Base64"]!!.jsonPrimitive.content, srvPub65)
        val cliKp = BleGattInboxCrypto.keyPairFromPkcs8AndPub65(cliObj["pkcs8Base64"]!!.jsonPrimitive.content, cliPub65)

        val nonce = BleGattInboxCrypto.hexToBytes(vec["nonceHex"]!!.jsonPrimitive.content)
        val srvDerived = BleGattInboxCrypto.deriveSession(srvKp, cliPub65, roomPrefix, nonce)
        val cliDerived = BleGattInboxCrypto.deriveSession(cliKp, srvPub65, roomPrefix, nonce)

        val expectedSecret = vec["sharedSecretHex"]!!.jsonPrimitive.content
        val expectedAes = vec["aesKeyHex"]!!.jsonPrimitive.content
        val expectedSas = vec["sasDigits"]!!.jsonPrimitive.content
        assertEquals(expectedSecret, BleGattInboxCrypto.bytesToHex(srvDerived.sharedSecret))
        assertEquals(expectedSecret, BleGattInboxCrypto.bytesToHex(cliDerived.sharedSecret))
        assertEquals(expectedAes, BleGattInboxCrypto.bytesToHex(srvDerived.aesKey))
        assertEquals(expectedAes, BleGattInboxCrypto.bytesToHex(cliDerived.aesKey))
        assertEquals(expectedSas, srvDerived.sasDigits)
        assertEquals(expectedSas, cliDerived.sasDigits)

        val sid = vec["sid"]!!.jsonPrimitive.content.toLong()
        val sidHex = vec["sidHex"]!!.jsonPrimitive.content
        val pktId = vec["pktId"]!!.jsonPrimitive.content
        val payloadType = vec["payloadType"]!!.jsonPrimitive.content
        val aad = BleGattInboxCrypto.buildAad(roomPrefix, sidHex, pktId, payloadType)
        assertEquals(vec["aadUtf8"]!!.jsonPrimitive.content, String(aad, Charsets.UTF_8))

        val iv = BleGattInboxCrypto.hexToBytes(vec["ivHex"]!!.jsonPrimitive.content)
        val plain = vec["plaintextUtf8"]!!.jsonPrimitive.content.toByteArray(Charsets.UTF_8)
        val blob = BleGattInboxCrypto.encrypt(cliDerived.aesKey, plain, aad, iv)
        assertEquals(vec["ciphertextBlobHex"]!!.jsonPrimitive.content, BleGattInboxCrypto.bytesToHex(blob))
        assertEquals(vec["ciphertextSha256Hex"]!!.jsonPrimitive.content, BleGattInboxCrypto.sha256Hex(blob))

        val decrypted = BleGattInboxCrypto.decrypt(srvDerived.aesKey, blob, aad)
        assertEquals(String(plain, Charsets.UTF_8), String(decrypted, Charsets.UTF_8))

        val chunk0 = BleGattChunkCodec.encodeChunk(sid, 0, true, blob)
        assertEquals(vec["chunk0Hex"]!!.jsonPrimitive.content, BleGattInboxCrypto.bytesToHex(chunk0))
        val decoded = BleGattChunkCodec.decodeChunk(chunk0)
        assertNotNull(decoded)
        assertEquals(sid, decoded!!.sid)
        assertEquals(0, decoded.chunkIndex)
        assertTrue(decoded.isLast)
    }

    @Test
    fun `session manager handles gzipped chunked ACK stream, dedupe, tamper rejection, and zip cap`() {
        val roomPrefix = BleGattInboxCrypto.computeRoomHashPrefix("FTC2027")
        val completed = mutableListOf<CompletedBleInboxPacket>()
        val mgr = BleGattInboxSessionManager(
            roomHashPrefix = roomPrefix,
            eventId = "evt-1",
            onPacketComplete = { pkt ->
                completed.add(pkt)
                2 to 0
            }
        )

        val info = Json.decodeFromString(JsonObject.serializer(), mgr.getInfoJson())
        val serverPub65 = BleGattInboxCrypto.base64UrlDecode(info["pub"]!!.jsonPrimitive.content)
        val cliKp = BleGattInboxCrypto.generateKeyPair()
        val cliPub65 = BleGattInboxCrypto.encodeUncompressedPoint(cliKp.public as ECPublicKey)
        val nonce = ByteArray(16) { it.toByte() }
        val sid = 0x123456L
        val sidHex = String.format("%08x", sid)
        val pktId = "pkt_kt_stream_1"

        // Use varied content so gzipped ciphertext exceeds ACK_WINDOW_CHUNKS * 20B (160B) minimum split.
        val sampleJson = (1..25).joinToString(",") { i ->
            """{"id":"r_$i","team":${27570 + i},"auto":${(i * 7) % 40},"teleop":${(i * 13) % 90},"notes":"match_${i}_${i * 31}"}"""
        }.let { """{"format":"SCOUTING_PRO_27_SYNC","version":1,"records":[$it]}""" }
        val gz = BleGattInboxCrypto.gzipCompress(sampleJson.toByteArray(Charsets.UTF_8))
        val derived = BleGattInboxCrypto.deriveSession(cliKp, serverPub65, roomPrefix, nonce)
        val aad = BleGattInboxCrypto.buildAad(roomPrefix, sidHex, pktId, "sync_package")
        val blob = BleGattInboxCrypto.encrypt(derived.aesKey, gz, aad)
        val sha = BleGattInboxCrypto.sha256Hex(blob)

        val badRoom = mgr.handleHandshake(
            buildJsonObject {
                put("v", 1); put("sid", sid); put("room", "0000000000000000")
                put("pub", BleGattInboxCrypto.base64UrlEncode(cliPub65))
                put("nonce", BleGattInboxCrypto.base64UrlEncode(nonce))
                put("pktId", pktId); put("type", "sync_package")
                put("enc", "aes-256-gcm"); put("comp", "gzip")
                put("totalLen", blob.size); put("sha256", sha)
            }.toString().toByteArray(Charsets.UTF_8)
        )
        assertEquals("rejected", badRoom["state"]?.jsonPrimitive?.contentOrNull)
        assertEquals("room_mismatch", badRoom["code"]?.jsonPrimitive?.contentOrNull)

        val ready = mgr.handleHandshake(
            buildJsonObject {
                put("v", 1); put("sid", sid); put("room", roomPrefix)
                put("pub", BleGattInboxCrypto.base64UrlEncode(cliPub65))
                put("nonce", BleGattInboxCrypto.base64UrlEncode(nonce))
                put("pktId", pktId); put("type", "sync_package")
                put("enc", "aes-256-gcm"); put("comp", "gzip")
                put("totalLen", blob.size); put("sha256", sha)
            }.toString().toByteArray(Charsets.UTF_8)
        )
        assertEquals("ready", ready["state"]?.jsonPrimitive?.contentOrNull)
        assertEquals(derived.sasDigits, ready["sas"]?.jsonPrimitive?.contentOrNull)

        val step = maxOf(20, blob.size / (BleGattInboxConstants.ACK_WINDOW_CHUNKS + 2))
        val chunks = BleGattChunkCodec.splitIntoChunks(sid, blob, step)
        val responses = chunks.mapNotNull { mgr.handleChunk(it) }
        assertTrue(responses.any { it["state"]?.jsonPrimitive?.contentOrNull == "ack" })
        val finalResp = responses.last()
        assertEquals("accepted", finalResp["state"]?.jsonPrimitive?.contentOrNull)
        assertEquals(2, finalResp["accepted"]?.jsonPrimitive?.intOrNull)
        assertEquals(1, completed.size)
        assertEquals(sampleJson, String(completed.first().plaintextBytes, Charsets.UTF_8))

        // Cross-session replay of sid1's ciphertext under sid2 must fail AES-GCM auth
        // because AAD binds sidHex and dedupe runs only after decryption succeeds.
        val sid2 = 0x223344L
        mgr.handleHandshake(
            buildJsonObject {
                put("v", 1); put("sid", sid2); put("room", roomPrefix)
                put("pub", BleGattInboxCrypto.base64UrlEncode(cliPub65))
                put("nonce", BleGattInboxCrypto.base64UrlEncode(nonce))
                put("pktId", pktId); put("type", "sync_package")
                put("enc", "aes-256-gcm"); put("comp", "gzip")
                put("totalLen", blob.size); put("sha256", sha)
            }.toString().toByteArray(Charsets.UTF_8)
        )
        val replayResp = mgr.handleChunk(BleGattChunkCodec.encodeChunk(sid2, 0, true, blob))!!
        assertEquals("rejected", replayResp["state"]?.jsonPrimitive?.contentOrNull)
        assertEquals("decrypt_failed", replayResp["code"]?.jsonPrimitive?.contentOrNull)
        assertEquals(1, completed.size)

        // Freshly encrypted duplicate packetId under sid3 passes GCM auth and is deduplicated.
        val sid3 = 0x334455L
        val sid3Hex = String.format("%08x", sid3)
        val aad3 = BleGattInboxCrypto.buildAad(roomPrefix, sid3Hex, pktId, "sync_package")
        val blob3 = BleGattInboxCrypto.encrypt(derived.aesKey, gz, aad3)
        val sha3 = BleGattInboxCrypto.sha256Hex(blob3)
        mgr.handleHandshake(
            buildJsonObject {
                put("v", 1); put("sid", sid3); put("room", roomPrefix)
                put("pub", BleGattInboxCrypto.base64UrlEncode(cliPub65))
                put("nonce", BleGattInboxCrypto.base64UrlEncode(nonce))
                put("pktId", pktId); put("type", "sync_package")
                put("enc", "aes-256-gcm"); put("comp", "gzip")
                put("totalLen", blob3.size); put("sha256", sha3)
            }.toString().toByteArray(Charsets.UTF_8)
        )
        val dupResp = mgr.handleChunk(BleGattChunkCodec.encodeChunk(sid3, 0, true, blob3))!!
        assertEquals("accepted", dupResp["state"]?.jsonPrimitive?.contentOrNull)
        assertEquals(true, dupResp["duplicate"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(1, completed.size)

        // Zip bomb guard
        val huge = ByteArray(1024) { 'A'.code.toByte() }
        val hugeGz = BleGattInboxCrypto.gzipCompress(huge)
        assertThrows(IllegalStateException::class.java) {
            BleGattInboxCrypto.gunzipWithLimit(hugeGz, maxOutputBytes = 256)
        }
    }

    @Test
    fun `supports MTU-23 12-byte chunk floor and GATT long write reassembly with overflow guard`() {
        val blob = ByteArray(30) { (it + 1).toByte() }
        val chunks = BleGattChunkCodec.splitIntoChunks(0x42L, blob, 12)
        assertEquals(3, chunks.size)
        assertEquals(12, BleGattChunkCodec.decodeChunk(chunks[0])!!.data.size)
        assertEquals(12, BleGattChunkCodec.decodeChunk(chunks[1])!!.data.size)
        assertEquals(6, BleGattChunkCodec.decodeChunk(chunks[2])!!.data.size)
        assertTrue(BleGattChunkCodec.decodeChunk(chunks[2])!!.isLast)

        val acc = PreparedWriteAccumulator(maxBytes = 32)
        val uuid = BleGattInboxConstants.HANDSHAKE_CHAR_UUID
        assertTrue(acc.append(uuid, 0, "0123456789abcdef".toByteArray()))
        assertTrue(acc.append(uuid, 16, "GHIJKL".toByteArray()))
        val drained = acc.drain()
        assertNotNull(drained)
        assertEquals(uuid, drained!!.first)
        assertEquals("0123456789abcdefGHIJKL", String(drained.second))

        // Overflow rejected and clears buffered state
        assertTrue(acc.append(uuid, 0, ByteArray(20)))
        assertTrue(!acc.append(uuid, 20, ByteArray(20)))
        assertEquals(null, acc.drain())
    }
}
