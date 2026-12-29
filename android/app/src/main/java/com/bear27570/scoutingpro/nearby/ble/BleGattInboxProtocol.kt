package com.bear27570.scoutingpro.nearby.ble

import com.bear27570.scoutingpro.nearby.NearFieldDedupeCache
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import java.util.LinkedHashMap
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Pure JVM protocol core for Unbonded BLE GATT Inbox v1.
 * 为什么零 android.* 依赖：避免 Robolectric/Conscrypt 阴影 JCE，保证黄金密码向量测试在标准 JDK 21 下逐字节复现。
 */
object BleGattInboxConstants {
    const val PROTOCOL_VERSION = 1
    const val SERVICE_UUID = "27570001-2727-4e46-9b27-53503237424c"
    const val INFO_CHAR_UUID = "27570002-2727-4e46-9b27-53503237424c"
    const val HANDSHAKE_CHAR_UUID = "27570003-2727-4e46-9b27-53503237424c"
    const val TX_CHUNK_CHAR_UUID = "27570004-2727-4e46-9b27-53503237424c"
    const val STATUS_CHAR_UUID = "27570005-2727-4e46-9b27-53503237424c"
    const val CCCD_UUID = "00002902-0000-1000-8000-00805f9b34fb"

    const val TOPIC_HASH_SUFFIX = "-scoutingpro27"
    const val HKDF_INFO = "sp27-ble-gatt-inbox-v1"
    const val AAD_PREFIX = "SP27BLE1|"

    const val CHUNK_HEADER_BYTES = 8
    const val CHUNK_FLAG_LAST = 0x0001
    const val MAX_PAYLOAD_BYTES = 512 * 1024
    const val MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024
    const val ACK_WINDOW_CHUNKS = 8
    const val MAX_CONCURRENT_SESSIONS = 4
    const val SESSION_TTL_MS = 30_000L
}

data class DerivedBleSession(
    val sharedSecret: ByteArray,
    val aesKey: ByteArray,
    val sasDigits: String
)

object BleGattInboxCrypto {
    private const val GCM_IV_LEN = 12
    private const val GCM_TAG_BITS = 128
    private const val GCM_TAG_BYTES = 16
    private val rng = SecureRandom()

    fun base64UrlEncode(bytes: ByteArray): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun base64UrlDecode(text: String): ByteArray =
        Base64.getUrlDecoder().decode(text.trim())

    fun bytesToHex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) sb.append(String.format("%02x", b.toInt() and 0xFF))
        return sb.toString()
    }

    fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim().lowercase()
        require(clean.length % 2 == 0) { "Hex length must be even" }
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            out[i] = clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    fun sha256(bytes: ByteArray): ByteArray =
        MessageDigest.getInstance("SHA-256").digest(bytes)

    fun sha256Hex(bytes: ByteArray): String = bytesToHex(sha256(bytes))

    fun computeRoomHashPrefix(inviteCode: String): String {
        val normalized = inviteCode.trim().uppercase() + BleGattInboxConstants.TOPIC_HASH_SUFFIX
        return sha256Hex(normalized.toByteArray(Charsets.UTF_8)).substring(0, 16)
    }

    fun generateKeyPair(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        return kpg.generateKeyPair()
    }

    fun keyPairFromPkcs8AndPub65(pkcs8Base64: String, pub65Bytes: ByteArray): KeyPair {
        val kf = KeyFactory.getInstance("EC")
        val priv = kf.generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(pkcs8Base64.trim())))
        val pub = decodeUncompressedPoint(pub65Bytes)
        return KeyPair(pub, priv)
    }

    private fun p256Spec(): ECParameterSpec {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        return params.getParameterSpec(ECParameterSpec::class.java)
    }

    fun encodeUncompressedPoint(pub: ECPublicKey): ByteArray {
        val out = ByteArray(65)
        out[0] = 0x04
        writeFixed32(pub.w.affineX, out, 1)
        writeFixed32(pub.w.affineY, out, 33)
        return out
    }

    private fun writeFixed32(value: BigInteger, dest: ByteArray, offset: Int) {
        val raw = value.toByteArray()
        val srcOffset = if (raw.size > 32 && raw[0] == 0.toByte()) raw.size - 32 else 0
        val copyLen = minOf(raw.size - srcOffset, 32)
        val destOffset = offset + (32 - copyLen)
        raw.copyInto(dest, destOffset, srcOffset, srcOffset + copyLen)
    }

    fun decodeUncompressedPoint(pub65: ByteArray): ECPublicKey {
        require(pub65.size == 65 && pub65[0] == 0x04.toByte()) {
            "Remote public key must be a 65-byte uncompressed P-256 point"
        }
        val x = BigInteger(1, pub65.copyOfRange(1, 33))
        val y = BigInteger(1, pub65.copyOfRange(33, 65))
        val kf = KeyFactory.getInstance("EC")
        return kf.generatePublic(ECPublicKeySpec(ECPoint(x, y), p256Spec())) as ECPublicKey
    }

    fun buildAad(roomHashPrefix: String, sidHex: String, pktId: String, payloadType: String): ByteArray {
        // 将 sidHex 绑入 AES-GCM AAD，阻止截获的密文跨会话重放（即便 pktId 与临时密钥材料相同）。
        val text = "${BleGattInboxConstants.AAD_PREFIX}${roomHashPrefix.lowercase()}|${sidHex.lowercase()}|$pktId|$payloadType"
        return text.toByteArray(Charsets.UTF_8)
    }

    fun deriveSession(
        localKeyPair: KeyPair,
        remotePub65: ByteArray,
        roomHashPrefix: String,
        nonceBytes: ByteArray
    ): DerivedBleSession {
        val roomPrefixBytes = hexToBytes(roomHashPrefix)
        require(roomPrefixBytes.size == 8) { "roomHashPrefix must be 8 bytes (16 hex chars)" }
        require(nonceBytes.size == 16) { "nonce must be 16 bytes" }

        val remotePub = decodeUncompressedPoint(remotePub65)
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(localKeyPair.private)
        ka.doPhase(remotePub, true)
        val sharedSecret = ka.generateSecret()

        // HKDF-SHA256: salt = roomHashPrefix(8B) || nonce(16B), info = "sp27-ble-gatt-inbox-v1"
        val salt = roomPrefixBytes + nonceBytes
        val prk = hmacSha256(salt, sharedSecret)
        val infoBytes = BleGattInboxConstants.HKDF_INFO.toByteArray(Charsets.UTF_8)
        val okm = hmacSha256(prk, infoBytes + byteArrayOf(0x01))
        val aesKey = okm.copyOfRange(0, 32)

        val localPub65 = encodeUncompressedPoint(localKeyPair.public as ECPublicKey)
        val (first, second) = if (compareUnsigned(localPub65, remotePub65) <= 0) {
            localPub65 to remotePub65
        } else {
            remotePub65 to localPub65
        }
        val sasDigest = sha256(first + second + roomPrefixBytes + nonceBytes)
        val rawNum = ByteBuffer.wrap(sasDigest, 0, 4).order(ByteOrder.BIG_ENDIAN).int and 0x7FFFFFFF
        val sasDigits = String.format("%04d", rawNum % 10_000)

        return DerivedBleSession(sharedSecret, aesKey, sasDigits)
    }

    fun encrypt(
        aesKey: ByteArray,
        plaintext: ByteArray,
        aad: ByteArray,
        ivOverride: ByteArray? = null
    ): ByteArray {
        val iv = ivOverride ?: ByteArray(GCM_IV_LEN).also { rng.nextBytes(it) }
        require(iv.size == GCM_IV_LEN) { "GCM IV must be 12 bytes" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(aesKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aad)
        val ctAndTag = cipher.doFinal(plaintext)
        return iv + ctAndTag
    }

    fun decrypt(aesKey: ByteArray, blob: ByteArray, aad: ByteArray): ByteArray {
        require(blob.size > GCM_IV_LEN + GCM_TAG_BYTES) { "Ciphertext blob too short" }
        val iv = blob.copyOfRange(0, GCM_IV_LEN)
        val ctAndTag = blob.copyOfRange(GCM_IV_LEN, blob.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(aesKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aad)
        return cipher.doFinal(ctAndTag)
    }

    fun gzipCompress(bytes: ByteArray): ByteArray {
        val bos = ByteArrayOutputStream()
        GZIPOutputStream(bos).use { it.write(bytes) }
        return bos.toByteArray()
    }

    fun gunzipWithLimit(compressed: ByteArray, maxOutputBytes: Int = BleGattInboxConstants.MAX_DECOMPRESSED_BYTES): ByteArray {
        val bos = ByteArrayOutputStream()
        val buf = ByteArray(4096)
        GZIPInputStream(ByteArrayInputStream(compressed)).use { gis ->
            var total = 0
            while (true) {
                val n = gis.read(buf)
                if (n < 0) break
                total += n
                if (total > maxOutputBytes) {
                    throw IllegalStateException("Decompressed payload exceeds ${maxOutputBytes}B safety cap")
                }
                bos.write(buf, 0, n)
            }
        }
        return bos.toByteArray()
    }

    private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    private fun compareUnsigned(a: ByteArray, b: ByteArray): Int {
        val min = minOf(a.size, b.size)
        for (i in 0 until min) {
            val av = a[i].toInt() and 0xFF
            val bv = b[i].toInt() and 0xFF
            if (av != bv) return av - bv
        }
        return a.size - b.size
    }
}

data class BleInboxChunk(
    val sid: Long,
    val chunkIndex: Int,
    val isLast: Boolean,
    val data: ByteArray
)

object BleGattChunkCodec {
    fun encodeChunk(sid: Long, chunkIndex: Int, isLast: Boolean, data: ByteArray): ByteArray {
        val buf = ByteBuffer.allocate(BleGattInboxConstants.CHUNK_HEADER_BYTES + data.size)
            .order(ByteOrder.BIG_ENDIAN)
        buf.putInt((sid and 0xFFFFFFFFL).toInt())
        buf.putShort((chunkIndex and 0xFFFF).toShort())
        buf.putShort(if (isLast) BleGattInboxConstants.CHUNK_FLAG_LAST.toShort() else 0)
        buf.put(data)
        return buf.array()
    }

    fun decodeChunk(raw: ByteArray): BleInboxChunk? {
        if (raw.size < BleGattInboxConstants.CHUNK_HEADER_BYTES) return null
        val buf = ByteBuffer.wrap(raw).order(ByteOrder.BIG_ENDIAN)
        val sid = buf.int.toLong() and 0xFFFFFFFFL
        val chunkIndex = buf.short.toInt() and 0xFFFF
        val flags = buf.short.toInt() and 0xFFFF
        val data = raw.copyOfRange(BleGattInboxConstants.CHUNK_HEADER_BYTES, raw.size)
        return BleInboxChunk(
            sid = sid,
            chunkIndex = chunkIndex,
            isLast = (flags and BleGattInboxConstants.CHUNK_FLAG_LAST) != 0,
            data = data
        )
    }

    fun splitIntoChunks(sid: Long, blob: ByteArray, maxDataPerChunk: Int): List<ByteArray> {
        // 为什么下限取 12 字节而非 20 字节：
        // BLE 默认 ATT MTU=23 减去 3B ATT 写入头与 8B 分片头（sid+seq+flags）后，单帧最大净载荷恰为 12B。
        val step = maxOf(12, maxDataPerChunk)
        val out = mutableListOf<ByteArray>()
        var offset = 0
        var idx = 0
        while (offset < blob.size) {
            val end = minOf(offset + step, blob.size)
            out.add(encodeChunk(sid, idx, end == blob.size, blob.copyOfRange(offset, end)))
            offset = end
            idx++
        }
        return out
    }
}

/**
 * Pure-JVM BLE GATT Long Write (`preparedWrite=true` / `onExecuteWrite`) accumulator.
 * 为什么需要它：握手 JSON 约 325B，在 MTU=185/247 的安卓或 iOS 设备上会走 Prepared Write 分段写入，
 * 若不按 offset 拼装并在 executeWrite 时提交，握手将被截断或直接丢弃。
 */
class PreparedWriteAccumulator(
    private val maxBytes: Int = 4096
) {
    private var characteristicUuid: String? = null
    private var buffer: ByteArray = ByteArray(0)

    fun append(uuid: String, offset: Int, data: ByteArray): Boolean {
        if (offset < 0 || offset > maxBytes || data.size > maxBytes - offset) {
            clear()
            return false
        }
        if (characteristicUuid != null && characteristicUuid != uuid) {
            clear()
        }
        characteristicUuid = uuid
        val required = offset + data.size
        if (required > buffer.size) {
            buffer = buffer.copyOf(required)
        }
        data.copyInto(buffer, destinationOffset = offset)
        return true
    }

    fun drain(): Pair<String, ByteArray>? {
        val uuid = characteristicUuid ?: return null
        val bytes = buffer
        clear()
        return uuid to bytes
    }

    fun clear() {
        characteristicUuid = null
        buffer = ByteArray(0)
    }
}

data class CompletedBleInboxPacket(
    val sid: Long,
    val pktId: String,
    val payloadType: String,
    val sasCode: String,
    val plaintextBytes: ByteArray
)

class BleGattInboxSessionManager(
    private var roomHashPrefix: String,
    private val name: String = "SP27 Android Ferry",
    private var eventId: String = "",
    private val role: String = "android_ferry",
    private val maxBytes: Int = BleGattInboxConstants.MAX_PAYLOAD_BYTES,
    private val dedupeCache: NearFieldDedupeCache = NearFieldDedupeCache(),
    private val clock: () -> Long = System::currentTimeMillis,
    private val keyPair: KeyPair = BleGattInboxCrypto.generateKeyPair(),
    private val onPacketComplete: (CompletedBleInboxPacket) -> Pair<Int, Int> = { 0 to 0 }
) {
    private data class ActiveSession(
        val sid: Long,
        val sidHex: String,
        val pktId: String,
        val payloadType: String,
        val comp: String,
        val totalLen: Int,
        val expectedSha: String,
        val aesKey: ByteArray,
        val sasDigits: String,
        val createdAt: Long,
        var nextSeq: Int = 0,
        var bytesReceived: Int = 0,
        val buffer: ByteArrayOutputStream = ByteArrayOutputStream()
    )

    private val json = Json { ignoreUnknownKeys = true }
    private val sessions = LinkedHashMap<Long, ActiveSession>()

    @Synchronized
    fun updateRoom(newRoomHashPrefix: String, newEventId: String = "") {
        roomHashPrefix = newRoomHashPrefix.trim().lowercase()
        eventId = newEventId.trim()
        sessions.clear()
    }

    @Synchronized
    fun getInfoJson(): String {
        val pub65 = BleGattInboxCrypto.encodeUncompressedPoint(keyPair.public as ECPublicKey)
        return buildJsonObject {
            put("v", BleGattInboxConstants.PROTOCOL_VERSION)
            put("role", role)
            put("room", roomHashPrefix.lowercase())
            put("name", name)
            if (eventId.isNotEmpty()) put("eventId", eventId)
            put("maxBytes", maxBytes)
            put("pub", BleGattInboxCrypto.base64UrlEncode(pub65))
        }.toString()
    }

    private fun pruneSessionsLocked() {
        val now = clock()
        val iter = sessions.entries.iterator()
        while (iter.hasNext()) {
            val e = iter.next()
            if (now - e.value.createdAt > BleGattInboxConstants.SESSION_TTL_MS) {
                iter.remove()
            }
        }
        while (sessions.size >= BleGattInboxConstants.MAX_CONCURRENT_SESSIONS) {
            val oldest = sessions.entries.firstOrNull()?.key ?: break
            sessions.remove(oldest)
        }
    }

    @Synchronized
    fun handleHandshake(rawBytes: ByteArray, negotiatedMtu: Int = 247): JsonObject {
        val obj = try {
            json.decodeFromString(JsonObject.serializer(), String(rawBytes, Charsets.UTF_8))
        } catch (_: Exception) {
            return rejectJson(0L, "bad_json", "Invalid handshake JSON")
        }

        val ver = obj["v"]?.jsonPrimitive?.intOrNull ?: 0
        val sid = obj["sid"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()?.and(0xFFFFFFFFL) ?: 0L
        if (ver != BleGattInboxConstants.PROTOCOL_VERSION || sid == 0L) {
            return rejectJson(sid, "bad_version", "Unsupported handshake version or sid")
        }
        val room = obj["room"]?.jsonPrimitive?.contentOrNull?.trim()?.lowercase().orEmpty()
        if (room != roomHashPrefix.lowercase()) {
            return rejectJson(sid, "room_mismatch", "Event room mismatch")
        }
        val enc = obj["enc"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val comp = obj["comp"]?.jsonPrimitive?.contentOrNull.orEmpty()
        if (enc != "aes-256-gcm" || (comp != "none" && comp != "gzip")) {
            return rejectJson(sid, "bad_cipher", "Unsupported cipher or compression")
        }
        val totalLen = obj["totalLen"]?.jsonPrimitive?.intOrNull ?: 0
        if (totalLen <= 28 || totalLen > maxBytes) {
            return rejectJson(sid, "payload_too_large", "Payload exceeds allowed limit")
        }
        val pktId = obj["pktId"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (pktId.isEmpty() || pktId.length > 64) {
            return rejectJson(sid, "bad_pkt_id", "Invalid packet ID")
        }
        val expectedSha = obj["sha256"]?.jsonPrimitive?.contentOrNull?.trim()?.lowercase().orEmpty()
        if (!Regex("^[0-9a-f]{64}$").matches(expectedSha)) {
            return rejectJson(sid, "bad_sha256", "Invalid sha256 digest field")
        }
        val payloadType = obj["type"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty().ifEmpty { "sync_package" }

        val derived = try {
            val remotePub = BleGattInboxCrypto.base64UrlDecode(obj["pub"]?.jsonPrimitive?.contentOrNull.orEmpty())
            val nonce = BleGattInboxCrypto.base64UrlDecode(obj["nonce"]?.jsonPrimitive?.contentOrNull.orEmpty())
            BleGattInboxCrypto.deriveSession(keyPair, remotePub, roomHashPrefix, nonce)
        } catch (e: Exception) {
            return rejectJson(sid, "bad_key", e.message ?: "Key derivation failed")
        }

        pruneSessionsLocked()
        sessions[sid] = ActiveSession(
            sid = sid,
            sidHex = String.format("%08x", sid),
            pktId = pktId,
            payloadType = payloadType,
            comp = comp,
            totalLen = totalLen,
            expectedSha = expectedSha,
            aesKey = derived.aesKey,
            sasDigits = derived.sasDigits,
            createdAt = clock()
        )

        return buildJsonObject {
            put("sid", sid)
            put("state", "ready")
            put("sas", derived.sasDigits)
            put("mtu", negotiatedMtu)
            put("nextSeq", 0)
        }
    }

    @Synchronized
    fun handleChunk(rawBytes: ByteArray): JsonObject? {
        val chunk = BleGattChunkCodec.decodeChunk(rawBytes)
            ?: return rejectJson(0L, "bad_chunk", "Malformed chunk header")
        val session = sessions[chunk.sid]
            ?: return rejectJson(chunk.sid, "unknown_session", "No active session")

        if (chunk.chunkIndex != session.nextSeq) {
            return rejectJson(chunk.sid, "out_of_order", "Expected chunk ${session.nextSeq}, got ${chunk.chunkIndex}")
        }
        if (session.bytesReceived + chunk.data.size > session.totalLen) {
            sessions.remove(chunk.sid)
            return rejectJson(chunk.sid, "overflow", "Chunk exceeds declared totalLen")
        }

        session.buffer.write(chunk.data)
        session.bytesReceived += chunk.data.size
        session.nextSeq += 1

        if (!chunk.isLast) {
            return if (session.nextSeq % BleGattInboxConstants.ACK_WINDOW_CHUNKS == 0) {
                buildJsonObject {
                    put("sid", chunk.sid)
                    put("state", "ack")
                    put("nextSeq", session.nextSeq)
                }
            } else {
                null
            }
        }

        sessions.remove(chunk.sid)
        val blob = session.buffer.toByteArray()
        if (blob.size != session.totalLen) {
            return rejectJson(chunk.sid, "length_mismatch", "Declared totalLen mismatch")
        }
        if (BleGattInboxCrypto.sha256Hex(blob) != session.expectedSha) {
            return rejectJson(chunk.sid, "sha256_mismatch", "Encrypted payload checksum mismatch")
        }

        val plaintext = try {
            val aad = BleGattInboxCrypto.buildAad(roomHashPrefix, session.sidHex, session.pktId, session.payloadType)
            val decrypted = BleGattInboxCrypto.decrypt(session.aesKey, blob, aad)
            if (session.comp == "gzip") BleGattInboxCrypto.gunzipWithLimit(decrypted) else decrypted
        } catch (e: Exception) {
            return rejectJson(chunk.sid, "decrypt_failed", e.message ?: "Decrypt or decompress failed")
        }

        if (!dedupeCache.markIfNew(session.pktId)) {
            // 为什么去重放在 AES-GCM 解密与解压校验之后：
            // 防止未认证攻击者伪造 pktId 提前污染去重缓存，或借握手响应探测已投递包 ID。
            return buildJsonObject {
                put("sid", chunk.sid)
                put("state", "accepted")
                put("sas", session.sasDigits)
                put("duplicate", true)
                put("accepted", 0)
                put("dropped", 0)
            }
        }

        return try {
            val (accepted, dropped) = onPacketComplete(
                CompletedBleInboxPacket(
                    sid = session.sid,
                    pktId = session.pktId,
                    payloadType = session.payloadType,
                    sasCode = session.sasDigits,
                    plaintextBytes = plaintext
                )
            )
            buildJsonObject {
                put("sid", chunk.sid)
                put("state", "accepted")
                put("sas", session.sasDigits)
                put("accepted", accepted)
                put("dropped", dropped)
            }
        } catch (e: Exception) {
            rejectJson(chunk.sid, "deliver_failed", e.message ?: "Delivery failed")
        }
    }

    private fun rejectJson(sid: Long, code: String, msg: String): JsonObject = buildJsonObject {
        put("sid", sid)
        put("state", "rejected")
        put("code", code)
        put("msg", msg)
    }
}
