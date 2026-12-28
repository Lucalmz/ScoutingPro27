package com.bear27570.scoutingpro.usb

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import com.bear27570.scoutingpro.BuildConfig
import com.bear27570.scoutingpro.storage.UsbCurveDraftDao
import com.bear27570.scoutingpro.storage.UsbCurveDraftEntity
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialProber
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

class UsbInstrumentManager(
    private val context: Context,
    private val scope: CoroutineScope,
    private val draftDao: UsbCurveDraftDao,
    private val allowVirtualInTest: Boolean = false,
    private val flushIntervalMs: Long = SAMPLE_BATCH_INTERVAL_MS,
    private val clockMs: () -> Long = { System.currentTimeMillis() }
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val lock = Any()
    private var sink: ((String, JsonElement) -> Unit)? = null
    private var activeTransport: BatteryInstrumentTransport? = null
    private var activeParser: InstrumentProtocolParser = RawStreamParser()
    private var activeProfileOrDevice: String = ""
    private var activeBatteryId: String? = null
    private var receiversRegistered = AtomicBoolean(false)

    private val pendingSamples = mutableListOf<InstrumentSample>()
    private val capturedSamples = mutableListOf<InstrumentSample>()
    private var batchFlushJob: Job? = null

    private var recordingLabel: String? = null
    private val recordedLines = mutableListOf<String>()

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action != ACTION_USB_PERMISSION) return
            val device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            emit(
                "usb.permission",
                buildJsonObject {
                    put("deviceId", device?.deviceName.orEmpty())
                    put("granted", granted)
                }
            )
            if (granted && device != null) {
                runCatching { openUsbDevice(device.deviceName, DEFAULT_BAUD_RATE) }
                    .onFailure { err ->
                        emit(
                            "usb.error",
                            buildJsonObject {
                                put("code", "OPEN_FAILED")
                                put("message", err.message ?: "Failed to open USB serial device")
                            }
                        )
                    }
            }
        }
    }

    private val detachReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action != UsbManager.ACTION_USB_DEVICE_DETACHED) return
            val device = IntentCompat.getParcelableExtra(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            val deviceId = device?.deviceName.orEmpty()
            val shouldDisconnect = synchronized(lock) {
                activeTransport?.id == "usb:$deviceId"
            }
            if (shouldDisconnect) {
                handleUnexpectedDisconnect("DEVICE_DETACHED", deviceId)
            } else {
                emit(
                    "usb.detached",
                    buildJsonObject {
                        put("deviceId", deviceId)
                        put("draftSaved", false)
                    }
                )
            }
        }
    }

    fun setEventSink(eventSink: (String, JsonElement) -> Unit) {
        sink = eventSink
        ensureReceiversRegistered()
    }

    private fun ensureReceiversRegistered() {
        if (!receiversRegistered.compareAndSet(false, true)) return
        runCatching {
            ContextCompat.registerReceiver(
                context,
                permissionReceiver,
                IntentFilter(ACTION_USB_PERMISSION),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            ContextCompat.registerReceiver(
                context,
                detachReceiver,
                IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED),
                ContextCompat.RECEIVER_EXPORTED
            )
        }
    }

    private fun emit(event: String, payload: JsonElement) {
        sink?.invoke(event, payload)
    }

    fun onDeviceAttached(device: UsbDevice?) {
        if (device == null) return
        ensureReceiversRegistered()
        val um = usbManager()
        emit(
            "usb.attached",
            buildJsonObject {
                put("deviceId", device.deviceName)
                put("vendorId", device.vendorId)
                put("productId", device.productId)
                put("manufacturerName", device.manufacturerName.orEmpty())
                put("productName", device.productName.orEmpty())
                put("hasPermission", um?.hasPermission(device) == true)
            }
        )
    }

    fun listDevices(): List<UsbDeviceDescriptor> {
        val um = usbManager() ?: return emptyList()
        val driversByName = findAllDrivers(um).associateBy { it.device.deviceName }
        return um.deviceList.values.map { dev ->
            val driver = driversByName[dev.deviceName]
            UsbDeviceDescriptor(
                deviceId = dev.deviceName,
                deviceName = dev.productName ?: dev.deviceName,
                vendorId = dev.vendorId,
                productId = dev.productId,
                manufacturerName = dev.manufacturerName.orEmpty(),
                productName = dev.productName.orEmpty(),
                driverName = driver?.javaClass?.simpleName.orEmpty(),
                hasPermission = um.hasPermission(dev)
            )
        }
    }

    fun setParser(parserId: String): String {
        val next: InstrumentProtocolParser = when (parserId.trim().lowercase()) {
            "virtual_curve", "virtual" -> VirtualCurveParser(json)
            else -> RawStreamParser()
        }
        synchronized(lock) {
            activeParser = next
        }
        return next.id
    }

    fun connect(deviceId: String, baudRate: Int = DEFAULT_BAUD_RATE, batteryId: String? = null): String {
        ensureReceiversRegistered()
        val um = usbManager() ?: throw IllegalStateException("UsbManager unavailable")
        val driver = findAllDrivers(um).firstOrNull { it.device.deviceName == deviceId }
            ?: throw IllegalArgumentException("No supported USB serial driver for $deviceId")
        activeBatteryId = batteryId

        if (!um.hasPermission(driver.device)) {
            val pi = buildPermissionPendingIntent(context, driver.device.deviceId)
            um.requestPermission(driver.device, pi)
            return "permission_requested"
        }

        openUsbDevice(deviceId, baudRate)
        return "connected"
    }

    private fun openUsbDevice(deviceId: String, baudRate: Int) {
        val um = usbManager() ?: throw IllegalStateException("UsbManager unavailable")
        val driver = findAllDrivers(um).firstOrNull { it.device.deviceName == deviceId }
            ?: throw IllegalArgumentException("No supported USB serial driver for $deviceId")
        disconnect(saveDraftIfPending = false)
        val transport = UsbSerialTransport(um, driver)
        startTransport(transport, baudRate, label = deviceId)
    }

    fun injectVirtualProfile(
        profileId: String,
        intervalMs: Long = 50L,
        batteryId: String? = null
    ): Map<String, Any> {
        if (!BuildConfig.DEBUG && !allowVirtualInTest) {
            throw SecurityException("Virtual USB curve injection is restricted to debug builds")
        }
        val cleanProfile = profileId.trim().uppercase().ifEmpty { VirtualCurveTransport.PROFILE_HEALTHY }
        require(cleanProfile in VirtualCurveTransport.SUPPORTED_PROFILES) {
            "Unknown virtual profile: $cleanProfile"
        }
        disconnect(saveDraftIfPending = false)
        activeBatteryId = batteryId
        synchronized(lock) {
            activeParser = VirtualCurveParser(json)
        }
        val transport = VirtualCurveTransport(
            scope = scope,
            profileId = cleanProfile,
            intervalMs = intervalMs,
            baseEpochMs = clockMs(),
            onCompleted = {
                flushPendingSamples()
                stopBatchJob()
            }
        )
        startTransport(transport, DEFAULT_BAUD_RATE, label = "virtual:$cleanProfile")
        return mapOf(
            "started" to true,
            "profileId" to cleanProfile,
            "parserId" to "virtual_curve"
        )
    }

    private fun startTransport(transport: BatteryInstrumentTransport, baudRate: Int, label: String) {
        synchronized(lock) {
            activeTransport = transport
            activeProfileOrDevice = label
            pendingSamples.clear()
            capturedSamples.clear()
            activeParser.reset()
        }
        startBatchJob()
        transport.open(
            baudRate = baudRate,
            onData = { chunk -> handleIncomingBytes(chunk) },
            onError = { err -> handleUnexpectedDisconnect("STREAM_ERROR", label, err.message) }
        )
    }

    fun handleIncomingBytes(bytes: ByteArray) {
        val now = clockMs()
        val parser = synchronized(lock) { activeParser }
        val chunks = parser.feed(bytes, now)
        for (chunk in chunks) {
            when (chunk) {
                is ParsedChunk.RawFrame -> {
                    recordLineIfActive(json.encodeToString(RawSerialFrame.serializer(), chunk.frame))
                    emit("usb.rawFrame", json.encodeToJsonElement(chunk.frame))
                }
                is ParsedChunk.Samples -> {
                    synchronized(lock) {
                        pendingSamples.addAll(chunk.items)
                        if (capturedSamples.size < MAX_CAPTURED_SAMPLES) {
                            capturedSamples.addAll(chunk.items)
                        }
                    }
                    for (s in chunk.items) {
                        recordLineIfActive(json.encodeToString(InstrumentSample.serializer(), s))
                    }
                }
            }
        }
    }

    private fun startBatchJob() {
        stopBatchJob()
        if (flushIntervalMs <= 0L) return
        batchFlushJob = scope.launch {
            while (isActive) {
                delay(flushIntervalMs)
                flushPendingSamples()
            }
        }
    }

    private fun stopBatchJob() {
        batchFlushJob?.cancel()
        batchFlushJob = null
    }

    fun flushPendingSamples() {
        val batch: List<InstrumentSample>
        val source: String
        synchronized(lock) {
            if (pendingSamples.isEmpty()) return
            batch = pendingSamples.toList()
            pendingSamples.clear()
            source = activeProfileOrDevice
        }
        emit(
            "usb.samples",
            buildJsonObject {
                put("source", source)
                put("samples", json.encodeToJsonElement(batch))
            }
        )
    }

    private fun handleUnexpectedDisconnect(code: String, source: String, message: String? = null) {
        flushPendingSamples()
        val snapshot: List<InstrumentSample>
        val batId: String?
        synchronized(lock) {
            stopBatchJob()
            runCatching { activeTransport?.close() }
            activeTransport = null
            snapshot = capturedSamples.toList()
            batId = activeBatteryId
        }
        val shouldSave = snapshot.isNotEmpty()
        if (shouldSave) {
            val now = clockMs()
            val draft = UsbCurveDraftEntity(
                id = "draft_${now}_${UUID.randomUUID().toString().take(8)}",
                batteryId = batId,
                profileOrDevice = source,
                samplesJson = json.encodeToString(ListSerializer(InstrumentSample.serializer()), snapshot),
                createdAtMs = now,
                updatedAtMs = now
            )
            scope.launch {
                runCatching { draftDao.upsert(draft) }
            }
        }
        emit(
            if (code == "DEVICE_DETACHED") "usb.detached" else "usb.error",
            buildJsonObject {
                put("code", code)
                put("deviceId", source)
                put("draftSaved", shouldSave)
                put("sampleCount", snapshot.size)
                if (message != null) put("message", message)
            }
        )
    }

    suspend fun persistCurrentDraftSync(): UsbCurveDraftEntity? {
        flushPendingSamples()
        val snapshot: List<InstrumentSample>
        val source: String
        val batId: String?
        synchronized(lock) {
            snapshot = capturedSamples.toList()
            source = activeProfileOrDevice
            batId = activeBatteryId
        }
        if (snapshot.isEmpty()) return null
        val now = clockMs()
        val draft = UsbCurveDraftEntity(
            id = "draft_${now}_${UUID.randomUUID().toString().take(8)}",
            batteryId = batId,
            profileOrDevice = source,
            samplesJson = json.encodeToString(ListSerializer(InstrumentSample.serializer()), snapshot),
            createdAtMs = now,
            updatedAtMs = now
        )
        draftDao.upsert(draft)
        return draft
    }

    fun disconnect(saveDraftIfPending: Boolean = true) {
        if (saveDraftIfPending) {
            val hasPending = synchronized(lock) { capturedSamples.isNotEmpty() }
            if (hasPending) {
                handleUnexpectedDisconnect("USER_DISCONNECT", activeProfileOrDevice)
                return
            }
        }
        flushPendingSamples()
        stopBatchJob()
        synchronized(lock) {
            runCatching { activeTransport?.close() }
            activeTransport = null
        }
    }

    fun startRecording(label: String): Map<String, Any> {
        synchronized(lock) {
            recordingLabel = label.trim().ifEmpty { "capture" }.replace(Regex("[^a-zA-Z0-9_-]"), "_")
            recordedLines.clear()
        }
        return mapOf("recording" to true, "label" to (recordingLabel ?: "capture"))
    }

    fun stopRecording(): Map<String, Any> {
        val count: Int
        synchronized(lock) {
            count = recordedLines.size
            recordingLabel = null
        }
        return mapOf("recording" to false, "lines" to count)
    }

    fun exportRecording(): Map<String, Any> {
        val label: String
        val content: String
        synchronized(lock) {
            label = recordingLabel ?: "usb_capture"
            content = recordedLines.joinToString("\n")
        }
        val exportsDir = File(context.cacheDir, "exports").apply { mkdirs() }
        val file = File(exportsDir, "${label}_${clockMs()}.jsonl")
        file.writeText(content, Charsets.UTF_8)
        return mapOf(
            "path" to file.absolutePath,
            "filename" to file.name,
            "lines" to recordedLines.size,
            "bytes" to file.length()
        )
    }

    private fun recordLineIfActive(line: String) {
        synchronized(lock) {
            if (recordingLabel != null && recordedLines.size < MAX_RECORDED_LINES) {
                recordedLines.add(line)
            }
        }
    }

    private fun usbManager(): UsbManager? =
        context.getSystemService(Context.USB_SERVICE) as? UsbManager

    private fun findAllDrivers(um: UsbManager): List<UsbSerialDriver> {
        return try {
            UsbSerialProber.getDefaultProber().findAllDrivers(um)
        } catch (_: Exception) {
            emptyList()
        }
    }

    companion object {
        const val ACTION_USB_PERMISSION = "com.bear27570.scoutingpro.USB_PERMISSION"
        const val DEFAULT_BAUD_RATE = 115200
        const val SAMPLE_BATCH_INTERVAL_MS = 200L // 5Hz UI throttle
        private const val MAX_CAPTURED_SAMPLES = 10_000
        private const val MAX_RECORDED_LINES = 50_000

        /**
         * Android 14/15 compliant USB permission PendingIntent:
         * must be explicit (`setPackage`) AND mutable (`FLAG_MUTABLE`) on API 31+ so the system
         * can populate `EXTRA_DEVICE` and `EXTRA_PERMISSION_GRANTED` into the broadcast.
         */
        fun buildPermissionPendingIntent(
            context: Context,
            requestCode: Int,
            sdkInt: Int = Build.VERSION.SDK_INT
        ): PendingIntent {
            val intent = Intent(ACTION_USB_PERMISSION).apply {
                setPackage(context.packageName)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (sdkInt >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            return PendingIntent.getBroadcast(context, requestCode, intent, flags)
        }
    }
}
