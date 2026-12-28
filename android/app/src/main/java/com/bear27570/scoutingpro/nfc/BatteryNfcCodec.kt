package com.bear27570.scoutingpro.nfc

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlinx.serialization.Serializable

/**
 * Compact big-endian binary codec for `application/vnd.sp27.bat` NDEF payloads.
 * Must stay bit-for-bit identical to `frontend/src/utils/pitbox/batteryNfcCodec.ts`.
 */
@Serializable
data class BatteryNfcPayload(
    val schemaVer: Int = BatteryNfcCodec.SCHEMA_VER,
    val flagsBitmask: Int = 0,
    val chemistry: String = "NIMH_12V",
    val status: String = "READY",
    val verdict: String = "UNVERIFIED",
    val healthGrade: String = "A",
    val falseChargeScore: Int = 0,
    val cycleCount: Int = 0,
    val voltageMv: Int = BatteryNfcCodec.UNMEASURED_U16,
    val irTenthsMOhm: Int = BatteryNfcCodec.UNMEASURED_U16,
    val baselineIrTenthsMOhm: Int = BatteryNfcCodec.UNMEASURED_U16,
    val lastChargedEpochSec: Long = 0L,
    val lastChargedMah: Int = BatteryNfcCodec.UNMEASURED_U16,
    val lastChargeDurMin: Int = BatteryNfcCodec.UNMEASURED_U16,
    val updatedAtSec: Long = 0L,
    val batteryId: String = "",
    val label: String = ""
)

object BatteryNfcCodec {
    const val MIME_TYPE = "application/vnd.sp27.bat"
    const val SCHEMA_VER = 1
    const val MAX_PAYLOAD_BYTES = 96
    const val MAX_TEXT_BYTES = 16
    const val UNMEASURED_U16 = 0xFFFF

    private val MAGIC = byteArrayOf('S'.code.toByte(), 'P'.code.toByte())
    private const val FIXED_HEADER_BYTES = 28 // offset 0..27 inclusive
    private const val CRC_BYTES = 2

    // Exact declaration order from frontend/src/types/pitBox.ts (bits 0..12)
    val FALSE_CHARGE_FLAG_ORDER: List<String> = listOf(
        "SURFACE_CHARGE_UNSETTLED",
        "EXCESSIVE_REST_DECAY",
        "FALSE_PEAK_SHORT_CHARGE",
        "FALSE_PEAK_LOW_MAH",
        "HOT_CHARGE_RISK",
        "HIGH_INTERNAL_RESISTANCE",
        "CRITICAL_INTERNAL_RESISTANCE",
        "IR_TREND_DEGRADATION",
        "BROWNOUT_SAG_RISK",
        "LOAD_VOLTAGE_COLLAPSE",
        "POSSIBLE_DEAD_CELL",
        "POST_MATCH_COLLAPSE",
        "BROKEN_MATCH_LINKED"
    )

    private val CHEMISTRIES = listOf("NIMH_12V", "SLA_12V")
    private val STATUSES = listOf("READY", "IN_ROBOT", "COOLDOWN", "CHARGING", "RETIRED")
    private val VERDICTS = listOf("VERIFIED_REAL", "UNVERIFIED", "SUSPECT", "FALSE_CHARGE")
    private val GRADES = listOf("A", "B", "C", "WARN")

    fun flagsToBitmask(flags: Collection<String>): Int {
        var mask = 0
        for (flag in flags) {
            val bit = FALSE_CHARGE_FLAG_ORDER.indexOf(flag)
            if (bit in 0..15) {
                mask = mask or (1 shl bit)
            }
        }
        return mask and 0xFFFF
    }

    fun bitmaskToFlags(bitmask: Int): List<String> {
        val out = mutableListOf<String>()
        for (i in FALSE_CHARGE_FLAG_ORDER.indices) {
            if ((bitmask and (1 shl i)) != 0) {
                out.add(FALSE_CHARGE_FLAG_ORDER[i])
            }
        }
        return out
    }

    fun encode(payload: BatteryNfcPayload): ByteArray {
        val batteryIdBytes = truncateUtf8(payload.batteryId, MAX_TEXT_BYTES)
        val labelBytes = truncateUtf8(payload.label, MAX_TEXT_BYTES)
        val totalLen = FIXED_HEADER_BYTES + 1 + batteryIdBytes.size + 1 + labelBytes.size + CRC_BYTES
        require(totalLen <= MAX_PAYLOAD_BYTES) {
            "Encoded NFC battery payload exceeds ${MAX_PAYLOAD_BYTES}B limit ($totalLen)"
        }

        val buf = ByteBuffer.allocate(totalLen).order(ByteOrder.BIG_ENDIAN)
        buf.put(MAGIC)
        buf.put(SCHEMA_VER.toByte())
        buf.putShort((payload.flagsBitmask and 0xFFFF).toShort())

        val chemIdx = CHEMISTRIES.indexOf(payload.chemistry).let { if (it >= 0) it else 0 }
        val statusIdx = STATUSES.indexOf(payload.status).let { if (it >= 0) it else 0 }
        buf.put(((chemIdx shl 4) or (statusIdx and 0x0F)).toByte())

        val verdictIdx = VERDICTS.indexOf(payload.verdict).let { if (it >= 0) it else 1 }
        val gradeIdx = GRADES.indexOf(payload.healthGrade).let { if (it >= 0) it else 0 }
        buf.put(((verdictIdx shl 4) or (gradeIdx and 0x0F)).toByte())

        buf.put(payload.falseChargeScore.coerceIn(0, 100).toByte())
        buf.putShort(payload.cycleCount.coerceIn(0, 0xFFFF).toShort())
        buf.putShort(payload.voltageMv.coerceIn(0, 0xFFFF).toShort())
        buf.putShort(payload.irTenthsMOhm.coerceIn(0, 0xFFFF).toShort())
        buf.putShort(payload.baselineIrTenthsMOhm.coerceIn(0, 0xFFFF).toShort())
        buf.putInt(payload.lastChargedEpochSec.coerceIn(0L, 0xFFFFFFFFL).toInt())
        buf.putShort(payload.lastChargedMah.coerceIn(0, 0xFFFF).toShort())
        buf.putShort(payload.lastChargeDurMin.coerceIn(0, 0xFFFF).toShort())
        buf.putInt(payload.updatedAtSec.coerceIn(0L, 0xFFFFFFFFL).toInt())

        buf.put(batteryIdBytes.size.toByte())
        buf.put(batteryIdBytes)
        buf.put(labelBytes.size.toByte())
        buf.put(labelBytes)

        val arr = buf.array()
        val crc = crc16CcittFalse(arr, 0, totalLen - CRC_BYTES)
        arr[totalLen - 2] = ((crc ushr 8) and 0xFF).toByte()
        arr[totalLen - 1] = (crc and 0xFF).toByte()
        return arr
    }

    fun decode(bytes: ByteArray): BatteryNfcPayload {
        val minLen = FIXED_HEADER_BYTES + 2 + CRC_BYTES
        require(bytes.size in minLen..MAX_PAYLOAD_BYTES) {
            "Invalid NFC battery payload length: ${bytes.size}"
        }
        require(bytes[0] == MAGIC[0] && bytes[1] == MAGIC[1]) {
            "Invalid NFC battery payload magic"
        }
        val expectedCrc = crc16CcittFalse(bytes, 0, bytes.size - CRC_BYTES)
        val actualCrc = ((bytes[bytes.size - 2].toInt() and 0xFF) shl 8) or
            (bytes[bytes.size - 1].toInt() and 0xFF)
        require(expectedCrc == actualCrc) {
            "NFC battery payload CRC-16 mismatch (expected=0x${expectedCrc.toString(16)}, actual=0x${actualCrc.toString(16)})"
        }

        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
        buf.position(2)
        val schemaVer = buf.get().toInt() and 0xFF
        require(schemaVer == SCHEMA_VER) { "Unsupported NFC battery schema version: $schemaVer" }

        val flagsBitmask = buf.short.toInt() and 0xFFFF
        val chemAndStatus = buf.get().toInt() and 0xFF
        val chemIdx = (chemAndStatus ushr 4) and 0x0F
        val statusIdx = chemAndStatus and 0x0F

        val verdictAndGrade = buf.get().toInt() and 0xFF
        val verdictIdx = (verdictAndGrade ushr 4) and 0x0F
        val gradeIdx = verdictAndGrade and 0x0F

        val falseChargeScore = (buf.get().toInt() and 0xFF).coerceIn(0, 100)
        val cycleCount = buf.short.toInt() and 0xFFFF
        val voltageMv = buf.short.toInt() and 0xFFFF
        val irTenthsMOhm = buf.short.toInt() and 0xFFFF
        val baselineIrTenthsMOhm = buf.short.toInt() and 0xFFFF
        val lastChargedEpochSec = buf.int.toLong() and 0xFFFFFFFFL
        val lastChargedMah = buf.short.toInt() and 0xFFFF
        val lastChargeDurMin = buf.short.toInt() and 0xFFFF
        val updatedAtSec = buf.int.toLong() and 0xFFFFFFFFL

        val dataEnd = bytes.size - CRC_BYTES
        val batteryIdLen = buf.get().toInt() and 0xFF
        require(batteryIdLen in 0..MAX_TEXT_BYTES && buf.position() + batteryIdLen < dataEnd) {
            "Invalid batteryId length in NFC payload: $batteryIdLen"
        }
        val batteryIdBytes = ByteArray(batteryIdLen)
        buf.get(batteryIdBytes)

        val labelLen = buf.get().toInt() and 0xFF
        require(labelLen in 0..MAX_TEXT_BYTES && buf.position() + labelLen == dataEnd) {
            "Invalid label length or trailing bytes in NFC payload: $labelLen"
        }
        val labelBytes = ByteArray(labelLen)
        buf.get(labelBytes)

        return BatteryNfcPayload(
            schemaVer = schemaVer,
            flagsBitmask = flagsBitmask,
            chemistry = CHEMISTRIES.getOrElse(chemIdx) { "NIMH_12V" },
            status = STATUSES.getOrElse(statusIdx) { "READY" },
            verdict = VERDICTS.getOrElse(verdictIdx) { "UNVERIFIED" },
            healthGrade = GRADES.getOrElse(gradeIdx) { "A" },
            falseChargeScore = falseChargeScore,
            cycleCount = cycleCount,
            voltageMv = voltageMv,
            irTenthsMOhm = irTenthsMOhm,
            baselineIrTenthsMOhm = baselineIrTenthsMOhm,
            lastChargedEpochSec = lastChargedEpochSec,
            lastChargedMah = lastChargedMah,
            lastChargeDurMin = lastChargeDurMin,
            updatedAtSec = updatedAtSec,
            batteryId = String(batteryIdBytes, Charsets.UTF_8),
            label = String(labelBytes, Charsets.UTF_8)
        )
    }

    /**
     * Truncates a string to at most `maxBytes` UTF-8 bytes without splitting multi-byte characters.
     */
    fun truncateUtf8(input: String, maxBytes: Int): ByteArray {
        val raw = input.trim().toByteArray(Charsets.UTF_8)
        if (raw.size <= maxBytes) return raw
        var end = maxBytes
        // Step back over UTF-8 continuation bytes (0b10xxxxxx) so we never slice a code point.
        while (end > 0 && (raw[end].toInt() and 0xC0) == 0x80) {
            end--
        }
        return raw.copyOfRange(0, end)
    }

    /**
     * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection, xorout 0x0000).
     */
    fun crc16CcittFalse(bytes: ByteArray, offset: Int = 0, length: Int = bytes.size - offset): Int {
        var crc = 0xFFFF
        val end = offset + length
        for (i in offset until end) {
            crc = crc xor ((bytes[i].toInt() and 0xFF) shl 8)
            for (bit in 0 until 8) {
                crc = if ((crc and 0x8000) != 0) {
                    ((crc shl 1) xor 0x1021) and 0xFFFF
                } else {
                    (crc shl 1) and 0xFFFF
                }
            }
        }
        return crc and 0xFFFF
    }
}
