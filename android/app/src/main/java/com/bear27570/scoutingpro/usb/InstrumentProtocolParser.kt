package com.bear27570.scoutingpro.usb

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class RawSerialFrame(
    val tsMs: Long,
    val length: Int,
    val hex: String,
    val ascii: String
)

sealed interface ParsedChunk {
    data class Samples(val items: List<InstrumentSample>) : ParsedChunk
    data class RawFrame(val frame: RawSerialFrame) : ParsedChunk
}

interface InstrumentProtocolParser {
    val id: String
    fun feed(bytes: ByteArray, nowMs: Long): List<ParsedChunk>
    fun reset()
}

/**
 * Default sniffer parser used before a real charger's wire protocol is reverse-engineered.
 * Emits hex + printable ASCII frames suitable for `.jsonl` capture.
 */
class RawStreamParser : InstrumentProtocolParser {
    override val id: String = "raw_stream"

    override fun feed(bytes: ByteArray, nowMs: Long): List<ParsedChunk> {
        if (bytes.isEmpty()) return emptyList()
        val hex = bytes.joinToString(" ") { String.format("%02X", it.toInt() and 0xFF) }
        val ascii = buildString(bytes.size) {
            for (b in bytes) {
                val c = b.toInt() and 0xFF
                append(if (c in 0x20..0x7E) c.toChar() else '.')
            }
        }
        return listOf(
            ParsedChunk.RawFrame(
                RawSerialFrame(
                    tsMs = nowMs,
                    length = bytes.size,
                    hex = hex,
                    ascii = ascii
                )
            )
        )
    }

    override fun reset() = Unit
}

/**
 * Line-buffered NDJSON parser matching `VirtualCurveTransport` (and future ESP32 INA226 fixtures).
 */
class VirtualCurveParser(
    private val json: Json = Json { ignoreUnknownKeys = true }
) : InstrumentProtocolParser {
    override val id: String = "virtual_curve"
    private val lineBuffer = StringBuilder()

    override fun feed(bytes: ByteArray, nowMs: Long): List<ParsedChunk> {
        if (bytes.isEmpty()) return emptyList()
        lineBuffer.append(String(bytes, Charsets.UTF_8))
        val parsed = mutableListOf<InstrumentSample>()

        while (true) {
            val nl = lineBuffer.indexOf('\n')
            if (nl < 0) break
            val line = lineBuffer.substring(0, nl).trim()
            lineBuffer.delete(0, nl + 1)
            if (line.isEmpty()) continue
            try {
                parsed.add(json.decodeFromString(InstrumentSample.serializer(), line))
            } catch (_: Exception) {
                // Skip malformed partial lines gracefully during live streaming.
            }
        }

        // Prevent unbounded growth if a misconfigured device sends binary garbage without newlines.
        if (lineBuffer.length > MAX_BUFFER_CHARS) {
            lineBuffer.setLength(0)
        }

        return if (parsed.isEmpty()) emptyList() else listOf(ParsedChunk.Samples(parsed))
    }

    override fun reset() {
        lineBuffer.setLength(0)
    }

    companion object {
        private const val MAX_BUFFER_CHARS = 16_384
    }
}
