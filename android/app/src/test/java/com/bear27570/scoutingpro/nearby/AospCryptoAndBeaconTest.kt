package com.bear27570.scoutingpro.nearby

import com.bear27570.scoutingpro.nearby.aosp.AospBleBeaconCodec
import com.bear27570.scoutingpro.nearby.aosp.AospCryptoSession
import com.bear27570.scoutingpro.nearby.aosp.BleBeaconPayload
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

/**
 * Pure JVM test (no Robolectric Conscrypt JCE shadow) for AOSP BLE beacon & ECDH-P256 AES-256-GCM.
 */
class AospCryptoAndBeaconTest {
    private val roomHex = "a1b2c3d4e5f60718999999999999999999999999999999999999999999999999"

    @Test
    fun `BLE beacon fits in 24B limit and ECDH-P256 AES-GCM rejects tampering`() {
        val prefix = NearFieldFrameCodec.roomHashPrefixFromHex(roomHex)
        val encoded = AospBleBeaconCodec.encode(BleBeaconPayload(prefix, 0x12345678, 0x01, 45678))
        assertTrue(encoded.size <= AospBleBeaconCodec.MAX_BEACON_BYTES)
        val decoded = AospBleBeaconCodec.decode(encoded)
        assertNotNull(decoded)
        assertArrayEquals(prefix, decoded!!.roomHashPrefix)
        assertEquals(45678, decoded.tcpPort)

        val kpA = AospCryptoSession.generateKeyPair()
        val kpB = AospCryptoSession.generateKeyPair()
        val sessA = AospCryptoSession.derive(kpA, kpB.public.encoded)
        val sessB = AospCryptoSession.derive(kpB, kpA.public.encoded)
        assertEquals(sessA.authDigits, sessB.authDigits)
        assertEquals(4, sessA.authDigits.length)

        val plain = "secret-scouting-delta".toByteArray(Charsets.UTF_8)
        val cipher = sessA.encrypt(plain)
        assertArrayEquals(plain, sessB.decrypt(cipher))

        val tampered = cipher.copyOf()
        tampered[tampered.size - 1] = (tampered[tampered.size - 1].toInt() xor 0xFF).toByte()
        assertThrows(Exception::class.java) {
            sessB.decrypt(tampered)
        }
    }
}
