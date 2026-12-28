package com.bear27570.scoutingpro.nfc

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.TagLostException
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.os.Build
import android.os.Bundle
import android.util.Base64
import com.bear27570.scoutingpro.storage.NfcTagBindingDao
import com.bear27570.scoutingpro.storage.NfcTagBindingEntity
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class ArmedNfcWrite(
    val batteryId: String,
    val eventId: String,
    val payloadBytes: ByteArray,
    val forceRebind: Boolean = false
)

interface NfcTagHandle {
    val uidHex: String
    fun readNdefMessage(): NdefMessage?
    fun writeNdefMessage(message: NdefMessage)
    fun readAfterWrite(): NdefMessage?
}

class AndroidNfcTagHandle(private val tag: Tag) : NfcTagHandle {
    override val uidHex: String = BatteryNfcManager.bytesToHex(tag.id ?: ByteArray(0))

    override fun readNdefMessage(): NdefMessage? {
        val ndef = Ndef.get(tag) ?: return null
        return ndef.use {
            it.connect()
            it.ndefMessage ?: it.cachedNdefMessage
        }
    }

    override fun writeNdefMessage(message: NdefMessage) {
        val ndef = Ndef.get(tag)
        if (ndef != null) {
            ndef.use {
                check(it.isWritable) { "Tag is read-only" }
                val size = message.byteArrayLength
                check(size <= it.maxSize) { "Payload ${size}B exceeds tag capacity ${it.maxSize}B" }
                it.connect()
                // Never call makeReadOnly(): battery tags are rewritten after every match/charge cycle.
                it.writeNdefMessage(message)
            }
            return
        }
        val formatable = NdefFormatable.get(tag)
            ?: throw IOException("Tag supports neither NDEF nor NdefFormatable")
        formatable.use {
            it.connect()
            it.format(message)
        }
    }

    override fun readAfterWrite(): NdefMessage? = readNdefMessage()
}

class BatteryNfcManager(
    private val context: Context,
    private val scope: CoroutineScope,
    private val bindingDao: NfcTagBindingDao,
    private val haptics: NfcFeedbackPlayer = NfcHaptics(context),
    private val retryDelayMs: Long = 80L,
    private val clockMs: () -> Long = { System.currentTimeMillis() },
    private val nfcAdapterProvider: () -> NfcAdapter? = { NfcAdapter.getDefaultAdapter(context) }
) {
    private val armedWriteRef = AtomicReference<ArmedNfcWrite?>(null)
    private var readerEnabled = true
    private var sink: ((String, JsonElement) -> Unit)? = null
    private val pendingEvents = mutableListOf<Pair<String, JsonElement>>()
    private val pendingLock = Any()

    fun setEventSink(eventSink: (String, JsonElement) -> Unit) {
        val flush: List<Pair<String, JsonElement>>
        synchronized(pendingLock) {
            sink = eventSink
            flush = pendingEvents.toList()
            pendingEvents.clear()
        }
        for ((ev, payload) in flush) {
            eventSink(ev, payload)
        }
    }

    private fun emit(event: String, payload: JsonElement) {
        val target = synchronized(pendingLock) {
            val current = sink
            if (current == null) {
                if (pendingEvents.size < 16) {
                    pendingEvents.add(event to payload)
                }
            }
            current
        }
        target?.invoke(event, payload)
    }

    fun getStatus(): JsonElement {
        val adapter = safeAdapter()
        val armed = armedWriteRef.get()
        return buildJsonObject {
            put("supported", adapter != null)
            put("adapterEnabled", adapter?.isEnabled == true)
            put("readerEnabled", readerEnabled)
            put("armedBatteryId", armed?.batteryId)
        }
    }

    fun setEnabled(enabled: Boolean, activity: Activity? = null) {
        readerEnabled = enabled
        if (activity != null) {
            if (enabled) onActivityResumed(activity) else onActivityPaused(activity)
        }
    }

    fun armWrite(
        batteryId: String,
        eventId: String,
        payloadBase64: String,
        forceRebind: Boolean = false
    ): Boolean {
        val cleanBatteryId = batteryId.trim()
        require(cleanBatteryId.isNotEmpty()) { "batteryId is required" }
        val raw = Base64.decode(payloadBase64, Base64.DEFAULT)
        // Validate magic, schema version, bounds, and CRC before arming a physical tag write.
        BatteryNfcCodec.decode(raw)
        armedWriteRef.set(
            ArmedNfcWrite(
                batteryId = cleanBatteryId,
                eventId = eventId.trim(),
                payloadBytes = raw,
                forceRebind = forceRebind
            )
        )
        return true
    }

    fun cancelWrite() {
        armedWriteRef.set(null)
    }

    suspend fun unbindTagUid(tagUidHex: String): Boolean {
        val clean = tagUidHex.trim().uppercase()
        if (clean.isEmpty()) return false
        bindingDao.deleteByUid(clean)
        return true
    }

    fun onActivityResumed(activity: Activity) {
        if (!readerEnabled) return
        val adapter = safeAdapter() ?: return
        if (!adapter.isEnabled) return
        val extras = Bundle().apply {
            putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, PRESENCE_CHECK_DELAY_MS)
        }
        try {
            adapter.enableReaderMode(
                activity,
                { tag: Tag ->
                    // onTagDiscovered runs on a Binder background thread; dispatch I/O via scope.
                    scope.launch { handleTagHandle(AndroidNfcTagHandle(tag)) }
                },
                READER_FLAGS,
                extras
            )
        } catch (_: Exception) {
            emit(
                "nfc.error",
                buildJsonObject {
                    put("code", "READER_ENABLE_FAILED")
                    put("message", "Unable to start NFC reader mode")
                }
            )
        }
    }

    fun onActivityPaused(activity: Activity) {
        try {
            safeAdapter()?.disableReaderMode(activity)
        } catch (_: Exception) {
        }
    }

    fun handleColdStartIntent(intent: Intent?) {
        if (intent == null || intent.action != NfcAdapter.ACTION_NDEF_DISCOVERED) return
        val rawMessages = readParcelableNdefMessages(intent)
        val uidBytes = intent.getByteArrayExtra(NfcAdapter.EXTRA_ID) ?: ByteArray(0)
        val uidHex = bytesToHex(uidBytes)

        // Why: Clear NFC action/extras immediately so configuration changes never replay the tap.
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
        intent.removeExtra(NfcAdapter.EXTRA_TAG)
        intent.removeExtra(NfcAdapter.EXTRA_ID)

        val payloadBytes = rawMessages
            .asSequence()
            .mapNotNull { extractBatteryRecordBytes(it) }
            .firstOrNull()
        if (payloadBytes != null) {
            scope.launch { processDecodedRead(uidHex, payloadBytes, source = "cold_start") }
        }
    }

    suspend fun handleTagHandle(handle: NfcTagHandle) {
        val armed = armedWriteRef.get()
        if (armed != null) {
            performWrite(handle, armed)
            return
        }
        try {
            val msg = handle.readNdefMessage()
            val payloadBytes = msg?.let { extractBatteryRecordBytes(it) }
            if (payloadBytes == null) {
                emit(
                    "nfc.error",
                    buildJsonObject {
                        put("code", "NO_SP27_RECORD")
                        put("tagUidHex", handle.uidHex)
                        put("message", "Tag does not contain an SP27 battery record")
                    }
                )
                return
            }
            processDecodedRead(handle.uidHex, payloadBytes, source = "reader_mode")
        } catch (e: Exception) {
            emit(
                "nfc.error",
                buildJsonObject {
                    put("code", "READ_FAILED")
                    put("tagUidHex", handle.uidHex)
                    put("message", e.message ?: "Failed to read NFC tag")
                }
            )
        }
    }

    private suspend fun processDecodedRead(uidHex: String, payloadBytes: ByteArray, source: String) {
        val decoded = try {
            BatteryNfcCodec.decode(payloadBytes)
        } catch (e: Exception) {
            haptics.play(NfcFeedbackTier.DANGER)
            emit(
                "nfc.error",
                buildJsonObject {
                    put("code", "CORRUPT_PAYLOAD")
                    put("tagUidHex", uidHex)
                    put("message", e.message ?: "NFC battery CRC or format invalid")
                }
            )
            return
        }
        val tier = NfcHaptics.classifyFeedbackTier(decoded)
        haptics.play(tier)
        val bound = if (uidHex.isNotEmpty()) bindingDao.findByUid(uidHex) else null
        emit(
            "nfc.tagRead",
            buildJsonObject {
                put("tagUidHex", uidHex)
                put("payloadBase64", Base64.encodeToString(payloadBytes, Base64.NO_WRAP))
                put("batteryId", decoded.batteryId)
                put("label", decoded.label)
                put("verdict", decoded.verdict)
                put("healthGrade", decoded.healthGrade)
                put("falseChargeScore", decoded.falseChargeScore)
                put("cycleCount", decoded.cycleCount)
                put("feedbackTier", tier.name.lowercase())
                put("boundBatteryId", bound?.batteryId)
                put("source", source)
            }
        )
    }

    private suspend fun performWrite(handle: NfcTagHandle, armed: ArmedNfcWrite) {
        val uidHex = handle.uidHex.uppercase()
        val existingBinding = if (uidHex.isNotEmpty()) bindingDao.findByUid(uidHex) else null
        if (
            existingBinding != null &&
            existingBinding.batteryId != armed.batteryId &&
            !armed.forceRebind
        ) {
            // Why: Prevent accidentally overwriting another physical battery pack's tag history.
            haptics.play(NfcFeedbackTier.DANGER)
            emit(
                "nfc.writeResult",
                buildJsonObject {
                    put("ok", false)
                    put("tagUidHex", uidHex)
                    put("batteryId", armed.batteryId)
                    put("boundBatteryId", existingBinding.batteryId)
                    put("errorCode", "UID_MISMATCH")
                    put("message", "Tag UID is already bound to ${existingBinding.batteryId}")
                }
            )
            return
        }

        val message = buildBatteryNdefMessage(armed.payloadBytes, context.packageName)
        var lastError: Exception? = null
        var attempt = 0
        while (attempt < MAX_WRITE_ATTEMPTS) {
            attempt++
            try {
                handle.writeNdefMessage(message)
                val readBack = handle.readAfterWrite()
                val readBytes = readBack?.let { extractBatteryRecordBytes(it) }
                if (readBytes == null || !readBytes.contentEquals(armed.payloadBytes)) {
                    haptics.play(NfcFeedbackTier.DANGER)
                    emit(
                        "nfc.writeResult",
                        buildJsonObject {
                            put("ok", false)
                            put("tagUidHex", uidHex)
                            put("batteryId", armed.batteryId)
                            put("attempts", attempt)
                            put("verified", false)
                            put("errorCode", "VERIFY_MISMATCH")
                            put("message", "Read-after-write verification failed")
                        }
                    )
                    return
                }
                // Double-check CRC integrity of the bytes read back from silicon.
                BatteryNfcCodec.decode(readBytes)

                if (uidHex.isNotEmpty()) {
                    bindingDao.upsert(
                        NfcTagBindingEntity(
                            tagUidHex = uidHex,
                            batteryId = armed.batteryId,
                            eventId = armed.eventId,
                            boundAtMs = clockMs()
                        )
                    )
                }
                armedWriteRef.compareAndSet(armed, null)
                haptics.play(NfcFeedbackTier.HEALTHY)
                emit(
                    "nfc.writeResult",
                    buildJsonObject {
                        put("ok", true)
                        put("tagUidHex", uidHex)
                        put("batteryId", armed.batteryId)
                        put("attempts", attempt)
                        put("verified", true)
                    }
                )
                return
            } catch (e: TagLostException) {
                lastError = e
                if (attempt < MAX_WRITE_ATTEMPTS && retryDelayMs > 0L) {
                    delay(retryDelayMs * attempt)
                }
            } catch (e: IOException) {
                lastError = e
                if (attempt < MAX_WRITE_ATTEMPTS && retryDelayMs > 0L) {
                    delay(retryDelayMs * attempt)
                }
            } catch (e: Exception) {
                haptics.play(NfcFeedbackTier.DANGER)
                emit(
                    "nfc.writeResult",
                    buildJsonObject {
                        put("ok", false)
                        put("tagUidHex", uidHex)
                        put("batteryId", armed.batteryId)
                        put("attempts", attempt)
                        put("verified", false)
                        put("errorCode", "WRITE_FAILED")
                        put("message", e.message ?: "Failed to write NFC tag")
                    }
                )
                return
            }
        }

        haptics.play(NfcFeedbackTier.WARNING)
        emit(
            "nfc.writeResult",
            buildJsonObject {
                put("ok", false)
                put("tagUidHex", uidHex)
                put("batteryId", armed.batteryId)
                put("attempts", attempt)
                put("verified", false)
                put("errorCode", "TAG_LOST")
                put("message", lastError?.message ?: "Tag moved away before write completed")
            }
        )
    }

    private fun safeAdapter(): NfcAdapter? = try {
        nfcAdapterProvider()
    } catch (_: Exception) {
        null
    }

    @Suppress("DEPRECATION")
    private fun readParcelableNdefMessages(intent: Intent): List<NdefMessage> {
        val raw = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES, NdefMessage::class.java)
        } else {
            intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
        } ?: return emptyList()
        return raw.mapNotNull { it as? NdefMessage }
    }

    companion object {
        const val MAX_WRITE_ATTEMPTS = 3
        const val PRESENCE_CHECK_DELAY_MS = 250

        // Why: MUST NOT include FLAG_READER_SKIP_NDEF_CHECK — Android skips NDEF enumeration when
        // that flag is set, causing Ndef.get(tag) to reliably return null and breaking reads/writes.
        const val READER_FLAGS: Int =
            NfcAdapter.FLAG_READER_NFC_A or
                NfcAdapter.FLAG_READER_NFC_B or
                NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS

        fun buildBatteryNdefMessage(payloadBytes: ByteArray, packageName: String): NdefMessage {
            val mimeRecord = NdefRecord.createMime(BatteryNfcCodec.MIME_TYPE, payloadBytes)
            val aarRecord = NdefRecord.createApplicationRecord(packageName)
            return NdefMessage(arrayOf(mimeRecord, aarRecord))
        }

        fun extractBatteryRecordBytes(message: NdefMessage): ByteArray? {
            val mimeBytes = BatteryNfcCodec.MIME_TYPE.toByteArray(Charsets.US_ASCII)
            for (record in message.records) {
                if (
                    record.tnf == NdefRecord.TNF_MIME_MEDIA &&
                    record.type.contentEquals(mimeBytes)
                ) {
                    return record.payload
                }
            }
            return null
        }

        fun bytesToHex(bytes: ByteArray): String {
            if (bytes.isEmpty()) return ""
            val sb = StringBuilder(bytes.size * 2)
            for (b in bytes) {
                sb.append(String.format("%02X", b.toInt() and 0xFF))
            }
            return sb.toString()
        }
    }
}
