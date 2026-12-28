package com.bear27570.scoutingpro.nfc

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class BatteryNfcCodecTest {

    @Test
    fun roundTripsAll13FlagsAndUnmeasuredSentinels() {
        assertEquals(13, BatteryNfcCodec.FALSE_CHARGE_FLAG_ORDER.size)
        val allMask = BatteryNfcCodec.flagsToBitmask(BatteryNfcCodec.FALSE_CHARGE_FLAG_ORDER)
        assertEquals((1 shl 13) - 1, allMask)
        assertEquals(BatteryNfcCodec.FALSE_CHARGE_FLAG_ORDER, BatteryNfcCodec.bitmaskToFlags(allMask))

        val payload = BatteryNfcPayload(
            schemaVer = 1,
            flagsBitmask = BatteryNfcCodec.flagsToBitmask(
                listOf("SURFACE_CHARGE_UNSETTLED", "CRITICAL_INTERNAL_RESISTANCE", "BROKEN_MATCH_LINKED")
            ),
            chemistry = "NIMH_12V",
            status = "READY",
            verdict = "FALSE_CHARGE",
            healthGrade = "WARN",
            falseChargeScore = 85,
            cycleCount = 17,
            voltageMv = 13250,
            irTenthsMOhm = 2425,
            baselineIrTenthsMOhm = 1100,
            lastChargedEpochSec = 1700000000L,
            lastChargedMah = BatteryNfcCodec.UNMEASURED_U16,
            lastChargeDurMin = 12,
            updatedAtSec = 1700000500L,
            batteryId = "bat_01",
            label = "A-1"
        )

        val encoded = BatteryNfcCodec.encode(payload)
        assertEquals(28 + 1 + 6 + 1 + 3 + 2, encoded.size)
        assertEquals('S'.code.toByte(), encoded[0])
        assertEquals('P'.code.toByte(), encoded[1])
        assertEquals(0x29B1, BatteryNfcCodec.crc16CcittFalse("123456789".toByteArray(Charsets.US_ASCII)))

        val decoded = BatteryNfcCodec.decode(encoded)
        assertEquals(payload, decoded)
    }

    @Test
    fun rejectsSingleBitTamperAndBadMagic() {
        val encoded = BatteryNfcCodec.encode(
            BatteryNfcPayload(batteryId = "b1", label = "L1", voltageMv = 13100, irTenthsMOhm = 850)
        )
        val tampered = encoded.copyOf()
        tampered[7] = (tampered[7].toInt() xor 0x01).toByte()
        assertThrows(IllegalArgumentException::class.java) {
            BatteryNfcCodec.decode(tampered)
        }

        val badMagic = encoded.copyOf()
        badMagic[0] = 'X'.code.toByte()
        assertThrows(IllegalArgumentException::class.java) {
            BatteryNfcCodec.decode(badMagic)
        }
    }

    @Test
    fun truncatesUtf8LabelsOnCodePointBoundaries() {
        val encoded = BatteryNfcCodec.encode(
            BatteryNfcPayload(
                batteryId = "bat_utf8",
                label = "主赛备用电池一号测试超长"
            )
        )
        val decoded = BatteryNfcCodec.decode(encoded)
        assertFalse(decoded.label.contains('\uFFFD'))
        assertTrue(decoded.label.toByteArray(Charsets.UTF_8).size <= BatteryNfcCodec.MAX_TEXT_BYTES)
    }
}
