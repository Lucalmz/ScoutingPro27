package com.bear27570.scoutingpro.nearby

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.LinkedHashMap

enum class NearFieldMode {
    AUTO,
    AOSP_COMPAT;

    companion object {
        fun parse(raw: String?): NearFieldMode {
            return when (raw?.trim()?.lowercase()) {
                "aosp_compat", "aosp" -> AOSP_COMPAT
                else -> AUTO
            }
        }
    }
}

enum class NearFieldConnectionPolicy {
    NON_DISRUPTIVE,
    BALANCED
}

enum class NearFieldPayloadType(val code: Byte) {
    CRDT_DELTA(1),
    SYNC_PACKAGE(2),
    DIRECT_MESSAGE(3),
    BATTERY_UPDATE(4),
    PIT_PHOTO(5);

    companion object {
        fun fromCode(code: Byte): NearFieldPayloadType? = entries.firstOrNull { it.code == code }
        fun fromWireName(name: String?): NearFieldPayloadType {
            return when (name?.trim()?.lowercase()) {
                "sync_package", "sync" -> SYNC_PACKAGE
                "direct_message", "dm" -> DIRECT_MESSAGE
                "battery_update", "battery" -> BATTERY_UPDATE
                "pit_photo", "photo" -> PIT_PHOTO
                else -> CRDT_DELTA
            }
        }
    }
}

data class NearFieldFrame(
    val payloadType: NearFieldPayloadType,
    val roomHashPrefix: ByteArray,
    val packetId: String,
    val payload: ByteArray
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is NearFieldFrame) return false
        return payloadType == other.payloadType &&
            roomHashPrefix.contentEquals(other.roomHashPrefix) &&
            packetId == other.packetId &&
            payload.contentEquals(other.payload)
    }

    override fun hashCode(): Int {
        var result = payloadType.hashCode()
        result = 31 * result + roomHashPrefix.contentHashCode()
        result = 31 * result + packetId.hashCode()
        result = 31 * result + payload.contentHashCode()
        return result
    }
}

object NearFieldFrameCodec {
    private val MAGIC = "SP27NF".toByteArray(Charsets.US_ASCII)
    const val VERSION: Byte = 1
    const val ROOM_HASH_PREFIX_LEN = 8
    const val PACKET_ID_LEN = 16
    const val HEADER_LEN = 6 + 1 + 1 + ROOM_HASH_PREFIX_LEN + PACKET_ID_LEN + 4
    const val MAX_PAYLOAD_BYTES = 8 * 1024 * 1024

    fun roomHashPrefixFromHex(hex: String): ByteArray {
        val clean = hex.trim().lowercase().filter { it in '0'..'9' || it in 'a'..'f' }
        val padded = clean.padEnd(ROOM_HASH_PREFIX_LEN * 2, '0').take(ROOM_HASH_PREFIX_LEN * 2)
        val out = ByteArray(ROOM_HASH_PREFIX_LEN)
        for (i in 0 until ROOM_HASH_PREFIX_LEN) {
            out[i] = padded.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    fun roomHashPrefixToHex(prefix: ByteArray): String {
        val sb = StringBuilder(prefix.size * 2)
        for (b in prefix) {
            sb.append(String.format("%02x", b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    fun encode(frame: NearFieldFrame): ByteArray {
        require(frame.roomHashPrefix.size == ROOM_HASH_PREFIX_LEN) {
            "roomHashPrefix must be exactly $ROOM_HASH_PREFIX_LEN bytes"
        }
        require(frame.payload.size <= MAX_PAYLOAD_BYTES) {
            "payload exceeds max size $MAX_PAYLOAD_BYTES"
        }
        val packetIdBytes = frame.packetId.toByteArray(Charsets.UTF_8)
        val fixedPacketId = ByteArray(PACKET_ID_LEN)
        packetIdBytes.copyInto(fixedPacketId, 0, 0, minOf(packetIdBytes.size, PACKET_ID_LEN))

        val out = ByteArrayOutputStream(HEADER_LEN + frame.payload.size)
        out.write(MAGIC)
        out.write(byteArrayOf(VERSION, frame.payloadType.code))
        out.write(frame.roomHashPrefix)
        out.write(fixedPacketId)
        val lenBuf = ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(frame.payload.size).array()
        out.write(lenBuf)
        out.write(frame.payload)
        return out.toByteArray()
    }

    fun decode(bytes: ByteArray): NearFieldFrame? {
        if (bytes.size < HEADER_LEN) return null
        for (i in MAGIC.indices) {
            if (bytes[i] != MAGIC[i]) return null
        }
        val ver = bytes[6]
        if (ver != VERSION) return null
        val payloadType = NearFieldPayloadType.fromCode(bytes[7]) ?: return null

        val roomPrefix = bytes.copyOfRange(8, 8 + ROOM_HASH_PREFIX_LEN)
        val rawIdBytes = bytes.copyOfRange(16, 16 + PACKET_ID_LEN)
        val packetId = String(rawIdBytes, Charsets.UTF_8).trimEnd('\u0000')
        if (packetId.isEmpty()) return null

        val payloadLen = ByteBuffer.wrap(bytes, 32, 4).order(ByteOrder.BIG_ENDIAN).int
        if (payloadLen < 0 || payloadLen > MAX_PAYLOAD_BYTES) return null
        if (bytes.size != HEADER_LEN + payloadLen) return null

        val payload = bytes.copyOfRange(HEADER_LEN, HEADER_LEN + payloadLen)
        return NearFieldFrame(
            payloadType = payloadType,
            roomHashPrefix = roomPrefix,
            packetId = packetId,
            payload = payload
        )
    }
}

class NearFieldDedupeCache(
    private val maxEntries: Int = 1024,
    private val ttlMs: Long = 15 * 60_000L,
    private val clock: () -> Long = System::currentTimeMillis
) {
    private val seen = object : LinkedHashMap<String, Long>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>): Boolean {
            return size > maxEntries
        }
    }

    /**
     * Returns true if packetId has NOT been seen within TTL (and records it), false if duplicate.
     */
    @Synchronized
    fun markIfNew(packetId: String): Boolean {
        if (packetId.isBlank()) return false
        val now = clock()
        val existingTs = seen[packetId]
        if (existingTs != null && now - existingTs in 0..ttlMs) {
            return false
        }
        seen[packetId] = now
        return true
    }

    @Synchronized
    fun clear() {
        seen.clear()
    }
}

data class NearFieldConfig(
    val inviteCode: String,
    val roomHashHex: String,
    val deviceId: String,
    val username: String
)

interface NearFieldCallback {
    fun onPeerFound(endpointId: String, endpointName: String, authDigits: String?, engineId: String)
    fun onPeerLost(endpointId: String)
    fun onConnected(endpointId: String, endpointName: String, authDigits: String?, engineId: String)
    fun onRawBytesReceived(endpointId: String, bytes: ByteArray)
    fun onFileReceived(endpointId: String, filePath: String, metaJson: String)
    fun onTransferProgress(endpointId: String, payloadId: String, bytesTransferred: Long, totalBytes: Long, status: String)
    fun onError(code: String, message: String)
}

interface NearFieldEngine {
    val engineId: String
    fun start(config: NearFieldConfig, policy: NearFieldConnectionPolicy, callback: NearFieldCallback)
    fun stop()
    fun updateConnectionPolicy(policy: NearFieldConnectionPolicy)
    fun acceptPeer(endpointId: String)
    fun rejectPeer(endpointId: String)
    fun sendBytes(endpointId: String?, frameBytes: ByteArray): Boolean
    fun sendFile(endpointId: String?, filePath: String, metaJson: String): Boolean
}

interface RadioStateChecker {
    fun isBluetoothEnabled(): Boolean
    fun isWifiEnabled(): Boolean
    fun hasRequiredPermissions(): Boolean
}
