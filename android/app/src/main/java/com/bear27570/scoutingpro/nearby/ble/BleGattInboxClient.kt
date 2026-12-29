package com.bear27570.scoutingpro.nearby.ble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.ParcelUuid
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Unbonded BLE GATT Inbox Client for Android (`full` & `foss` flavors).
 * 为什么显式传入 TRANSPORT_LE 且绝不调用 createBond()：
 * 避免双模芯片误走经典蓝牙 BR/EDR 触发系统配对弹窗；应用层加密与验签保障安全。
 */
open class BleGattInboxClient(
    private val context: Context,
    private val scope: CoroutineScope,
    private val onDeviceFound: (address: String, name: String, rssi: Int) -> Unit = { _, _, _ -> },
    private val onStatusEvent: (event: JsonObject) -> Unit = {}
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val rng = SecureRandom()
    private val seenDevices = ConcurrentHashMap<String, Boolean>()
    private var scanner: BluetoothLeScanner? = null
    private var scanCallback: ScanCallback? = null

    @SuppressLint("MissingPermission")
    open fun startScan(): Boolean {
        if (!ReadinessChecker.hasBluetoothPermissions(context)) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_missing_permissions")
                put("msg", "Bluetooth permissions are missing")
            })
            return false
        }
        val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: run {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_scan_unsupported")
                put("msg", "Bluetooth manager unavailable")
            })
            return false
        }
        val adapter = bm.adapter ?: run {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_scan_unsupported")
                put("msg", "Bluetooth adapter unavailable")
            })
            return false
        }
        if (!adapter.isEnabled) {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_bt_disabled")
                put("msg", "Bluetooth is disabled")
            })
            return false
        }

        stopScan()
        seenDevices.clear()
        val sc = adapter.bluetoothLeScanner ?: run {
            onStatusEvent(buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_scan_unsupported")
                put("msg", "BLE scanner unavailable on this device")
            })
            return false
        }
        scanner = sc
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(BleGattInboxServer.SERVICE_UUID))
            .build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val addr = result.device?.address ?: return
                val devName = try {
                    result.scanRecord?.deviceName ?: result.device?.name ?: "SP27 Inbox"
                } catch (_: Exception) {
                    "SP27 Inbox"
                }
                if (seenDevices.putIfAbsent(addr, true) == null) {
                    onDeviceFound(addr, devName, result.rssi)
                }
            }
        }
        scanCallback = cb
        return try {
            sc.startScan(listOf(filter), settings, cb)
            true
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("MissingPermission")
    open fun stopScan() {
        try {
            scanCallback?.let { scanner?.stopScan(it) }
        } catch (_: Exception) {
        }
        scanCallback = null
        scanner = null
    }

    @SuppressLint("MissingPermission")
    open fun sendPackage(
        address: String,
        roomHashHex: String,
        packetId: String,
        payloadType: String,
        plaintextBytes: ByteArray
    ) {
        scope.launch(Dispatchers.IO) {
            var gatt: BluetoothGatt? = null
            try {
                if (!ReadinessChecker.hasBluetoothPermissions(context)) {
                    throw SecurityException("Missing Bluetooth permissions")
                }
                val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
                    ?: throw IllegalStateException("Bluetooth unavailable")
                val device = bm.adapter?.getRemoteDevice(address)
                    ?: throw IllegalStateException("Remote device unavailable")

                val connected = CompletableDeferred<BluetoothGatt>()
                val servicesReady = CompletableDeferred<BluetoothGatt>()
                val mtuDeferred = CompletableDeferred<Int>()
                val infoDeferred = CompletableDeferred<ByteArray>()
                val servicesDiscoveryStarted = AtomicBoolean(false)
                // Android BluetoothGatt 内部通过 mDeviceBusy 严格串行化所有读写，
                // 即便是 WRITE_TYPE_NO_RESPONSE 也必须等待 onCharacteristicWrite 回调后再发下一帧，
                // 否则连续写入分片会被系统栈静默丢弃返回 false / ERROR_GATT_WRITE_REQUEST_BUSY。
                val pendingWriteAckRef = AtomicReference<CompletableDeferred<Boolean>?>(null)
                val statusChannel = Channel<JsonObject>(Channel.UNLIMITED)

                val cb = object : BluetoothGattCallback() {
                    override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                        if (newState == BluetoothGatt.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                            connected.complete(g)
                        } else if (newState == BluetoothGatt.STATE_DISCONNECTED) {
                            val err = IllegalStateException("Disconnected ($status)")
                            if (!connected.isCompleted) connected.completeExceptionally(err)
                            pendingWriteAckRef.getAndSet(null)?.completeExceptionally(err)
                            statusChannel.close()
                        }
                    }

                    override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
                        if (!mtuDeferred.isCompleted) {
                            mtuDeferred.complete(if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23)
                        }
                        if (servicesDiscoveryStarted.compareAndSet(false, true)) {
                            g.discoverServices()
                        }
                    }

                    override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                        if (status == BluetoothGatt.GATT_SUCCESS) servicesReady.complete(g)
                        else servicesReady.completeExceptionally(IllegalStateException("discoverServices failed ($status)"))
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
                        if (c.uuid == BleGattInboxServer.INFO_UUID) {
                            @Suppress("DEPRECATION")
                            val bytes = c.value ?: ByteArray(0)
                            if (status == BluetoothGatt.GATT_SUCCESS) infoDeferred.complete(bytes)
                            else infoDeferred.completeExceptionally(IllegalStateException("INFO read failed ($status)"))
                        }
                    }

                    override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
                        if (c.uuid == BleGattInboxServer.INFO_UUID) {
                            if (status == BluetoothGatt.GATT_SUCCESS) infoDeferred.complete(value)
                            else infoDeferred.completeExceptionally(IllegalStateException("INFO read failed ($status)"))
                        }
                    }

                    override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
                        pendingWriteAckRef.getAndSet(null)?.complete(status == BluetoothGatt.GATT_SUCCESS)
                    }

                    override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
                        pendingWriteAckRef.getAndSet(null)?.complete(status == BluetoothGatt.GATT_SUCCESS)
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
                        if (c.uuid == BleGattInboxServer.STATUS_UUID) {
                            @Suppress("DEPRECATION")
                            val bytes = c.value ?: return
                            runCatching { json.decodeFromString(JsonObject.serializer(), String(bytes, Charsets.UTF_8)) }
                                .onSuccess { statusChannel.trySend(it) }
                        }
                    }

                    override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
                        if (c.uuid == BleGattInboxServer.STATUS_UUID) {
                            runCatching { json.decodeFromString(JsonObject.serializer(), String(value, Charsets.UTF_8)) }
                                .onSuccess { statusChannel.trySend(it) }
                        }
                    }
                }

                gatt = device.connectGatt(context, false, cb, BluetoothDevice.TRANSPORT_LE)
                val connectedGatt = withTimeout(15_000L) { connected.await() }
                // 若部分机型不支持 requestMtu 或回调超时，降级到默认 ATT MTU=23 并继续发现服务。
                val mtuRequested = runCatching { connectedGatt.requestMtu(517) }.getOrDefault(false)
                val mtu = if (mtuRequested) {
                    try {
                        withTimeout(2_500L) { mtuDeferred.await() }.coerceIn(23, 517)
                    } catch (_: Exception) {
                        if (servicesDiscoveryStarted.compareAndSet(false, true)) {
                            connectedGatt.discoverServices()
                        }
                        23
                    }
                } else {
                    if (servicesDiscoveryStarted.compareAndSet(false, true)) {
                        connectedGatt.discoverServices()
                    }
                    23
                }
                val readyGatt = withTimeout(10_000L) { servicesReady.await() }
                val svc = readyGatt.getService(BleGattInboxServer.SERVICE_UUID)
                    ?: throw IllegalStateException("BLE GATT Inbox service missing")

                val infoChar = svc.getCharacteristic(BleGattInboxServer.INFO_UUID)!!
                val hsChar = svc.getCharacteristic(BleGattInboxServer.HANDSHAKE_UUID)!!
                val txChar = svc.getCharacteristic(BleGattInboxServer.TX_CHUNK_UUID)!!
                val statusChar = svc.getCharacteristic(BleGattInboxServer.STATUS_UUID)!!

                readyGatt.readCharacteristic(infoChar)
                val infoBytes = withTimeout(5_000L) { infoDeferred.await() }
                val infoObj = json.decodeFromString(JsonObject.serializer(), String(infoBytes, Charsets.UTF_8))
                val remoteRoom = infoObj["room"]?.jsonPrimitive?.contentOrNull?.lowercase().orEmpty()
                val expectedRoom = roomHashHex.trim().lowercase().take(16)
                if (remoteRoom != expectedRoom) {
                    throw IllegalStateException("Receiver room mismatch ($remoteRoom != $expectedRoom)")
                }

                val remotePub = BleGattInboxCrypto.base64UrlDecode(infoObj["pub"]?.jsonPrimitive?.contentOrNull.orEmpty())
                val infoMaxBytes = infoObj["maxBytes"]?.jsonPrimitive?.intOrNull ?: BleGattInboxConstants.MAX_PAYLOAD_BYTES
                val maxAllowed = minOf(BleGattInboxConstants.MAX_PAYLOAD_BYTES, infoMaxBytes)
                val localKp = BleGattInboxCrypto.generateKeyPair()
                val localPub65 = BleGattInboxCrypto.encodeUncompressedPoint(localKp.public as ECPublicKey)
                val nonce = ByteArray(16).also { rng.nextBytes(it) }
                val sid = (rng.nextInt() and 0x7FFFFFFF).let { if (it == 0) 1 else it }.toLong()
                val sidHex = String.format("%08x", sid)

                val derived = BleGattInboxCrypto.deriveSession(localKp, remotePub, expectedRoom, nonce)
                val comp = if (plaintextBytes.size > 1024) "gzip" else "none"
                val preparedPlain = if (comp == "gzip") BleGattInboxCrypto.gzipCompress(plaintextBytes) else plaintextBytes
                val aad = BleGattInboxCrypto.buildAad(expectedRoom, sidHex, packetId, payloadType)
                val blob = BleGattInboxCrypto.encrypt(derived.aesKey, preparedPlain, aad)
                if (blob.size > maxAllowed) {
                    throw IllegalStateException("Encrypted package (${blob.size}B) exceeds receiver limit (${maxAllowed}B)")
                }
                val sha = BleGattInboxCrypto.sha256Hex(blob)

                onStatusEvent(buildJsonObject {
                    put("direction", "outbound")
                    put("address", address)
                    put("state", "sas")
                    put("sas", derived.sasDigits)
                    put("bytesTransferred", 0)
                    put("totalBytes", blob.size)
                })

                suspend fun awaitWrite(label: String, initiate: () -> Boolean) {
                    val ack = CompletableDeferred<Boolean>()
                    pendingWriteAckRef.set(ack)
                    val dispatched = initiate()
                    if (!dispatched) {
                        pendingWriteAckRef.compareAndSet(ack, null)
                        throw IllegalStateException("BLE write initiation failed: $label")
                    }
                    val ok = withTimeout(5_000L) { ack.await() }
                    if (!ok) {
                        throw IllegalStateException("BLE write rejected by peer: $label")
                    }
                }

                // Enable unbonded STATUS notifications
                readyGatt.setCharacteristicNotification(statusChar, true)
                val cccd = statusChar.getDescriptor(BleGattInboxServer.CCCD_UUID)
                if (cccd != null) {
                    awaitWrite("cccd") {
                        writeDescriptorCompat(readyGatt, cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    }
                }

                val hsJson = buildJsonObject {
                    put("v", BleGattInboxConstants.PROTOCOL_VERSION)
                    put("sid", sid)
                    put("room", expectedRoom)
                    put("pub", BleGattInboxCrypto.base64UrlEncode(localPub65))
                    put("nonce", BleGattInboxCrypto.base64UrlEncode(nonce))
                    put("pktId", packetId)
                    put("type", payloadType)
                    put("enc", "aes-256-gcm")
                    put("comp", comp)
                    put("totalLen", blob.size)
                    put("sha256", sha)
                }.toString().toByteArray(Charsets.UTF_8)

                awaitWrite("handshake") {
                    writeCharCompat(readyGatt, hsChar, hsJson, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)
                }
                val readyMsg = withTimeout(5_000L) { statusChannel.receive() }
                if (readyMsg["state"]?.jsonPrimitive?.contentOrNull != "ready") {
                    throw IllegalStateException(readyMsg["msg"]?.jsonPrimitive?.contentOrNull ?: "Handshake rejected")
                }
                val readySid = readyMsg["sid"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()
                if (readySid != null && readySid != sid) {
                    throw IllegalStateException("Handshake session mismatch ($readySid != $sid)")
                }
                val readySas = readyMsg["sas"]?.jsonPrimitive?.contentOrNull
                if (!readySas.isNullOrBlank() && readySas != derived.sasDigits) {
                    throw IllegalStateException("SAS verification mismatch ($readySas != ${derived.sasDigits})")
                }

                // ATT MTU=23 扣除 3B ATT 头与 8B 分片头后单片最少可承载 12B。
                val chunkDataMax = (mtu - 3 - BleGattInboxConstants.CHUNK_HEADER_BYTES).coerceAtLeast(12)
                val chunks = BleGattChunkCodec.splitIntoChunks(sid, blob, chunkDataMax)
                var sentBytes = 0
                for ((idx, frame) in chunks.withIndex()) {
                    val isLast = idx == chunks.lastIndex
                    val writeType = if (!isLast && (idx + 1) % BleGattInboxConstants.ACK_WINDOW_CHUNKS != 0) {
                        BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                    } else {
                        BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                    }
                    awaitWrite("chunk_$idx") {
                        writeCharCompat(readyGatt, txChar, frame, writeType)
                    }
                    sentBytes += frame.size - BleGattInboxConstants.CHUNK_HEADER_BYTES
                    onStatusEvent(buildJsonObject {
                        put("direction", "outbound")
                        put("address", address)
                        put("state", "progress")
                        put("sas", derived.sasDigits)
                        put("bytesTransferred", sentBytes)
                        put("totalBytes", blob.size)
                    })
                    if (!isLast && (idx + 1) % BleGattInboxConstants.ACK_WINDOW_CHUNKS == 0) {
                        val ack = withTimeout(8_000L) { statusChannel.receive() }
                        if (ack["state"]?.jsonPrimitive?.contentOrNull == "rejected") {
                            throw IllegalStateException(ack["msg"]?.jsonPrimitive?.contentOrNull ?: "Chunk rejected")
                        }
                    }
                }

                val finalMsg = withTimeout(15_000L) { statusChannel.receive() }
                val finalState = finalMsg["state"]?.jsonPrimitive?.contentOrNull ?: "rejected"
                if (finalState != "accepted") {
                    throw IllegalStateException(finalMsg["msg"]?.jsonPrimitive?.contentOrNull ?: "Transfer rejected")
                }
                onStatusEvent(buildJsonObject {
                    put("direction", "outbound")
                    put("address", address)
                    put("state", "accepted")
                    put("sas", derived.sasDigits)
                    put("accepted", finalMsg["accepted"]?.jsonPrimitive?.intOrNull ?: 0)
                    put("dropped", finalMsg["dropped"]?.jsonPrimitive?.intOrNull ?: 0)
                })
            } catch (e: Exception) {
                onStatusEvent(buildJsonObject {
                    put("direction", "outbound")
                    put("address", address)
                    put("state", "rejected")
                    put("code", "ble_client_failed")
                    put("msg", e.message ?: "BLE GATT send failed")
                })
            } finally {
                try {
                    gatt?.disconnect()
                    gatt?.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun writeCharCompat(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, writeType: Int): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeCharacteristic(c, value, writeType) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            c.writeType = writeType
            @Suppress("DEPRECATION")
            c.value = value
            @Suppress("DEPRECATION")
            g.writeCharacteristic(c)
        }
    }

    @SuppressLint("MissingPermission")
    private fun writeDescriptorCompat(g: BluetoothGatt, d: BluetoothGattDescriptor, value: ByteArray): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(d, value) == BluetoothStatusCodes.SUCCESS
        } else {
            @Suppress("DEPRECATION")
            d.value = value
            @Suppress("DEPRECATION")
            g.writeDescriptor(d)
        }
    }
}
