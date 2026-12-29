package com.bear27570.scoutingpro.nearby

import android.bluetooth.BluetoothManager
import android.content.Context
import android.net.wifi.WifiManager
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import com.bear27570.scoutingpro.nearby.aosp.AospWifiDirectBleEngine
import com.bear27570.scoutingpro.nearby.ble.BleGattInboxClient
import com.bear27570.scoutingpro.nearby.ble.BleGattInboxServer
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class DefaultRadioStateChecker(private val context: Context) : RadioStateChecker {
    override fun isBluetoothEnabled(): Boolean {
        return try {
            val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            bm?.adapter?.isEnabled == true
        } catch (_: Exception) {
            false
        }
    }

    override fun isWifiEnabled(): Boolean {
        return try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            wm?.isWifiEnabled == true
        } catch (_: Exception) {
            false
        }
    }

    override fun hasRequiredPermissions(): Boolean {
        return ReadinessChecker.hasBluetoothPermissions(context) &&
            ReadinessChecker.hasNearbyWifiPermissions(context)
    }
}

class NearFieldRouter(
    private val context: Context,
    private val scope: CoroutineScope,
    private val gmsAvailableProvider: () -> Boolean = { GmsNearbyProvider.isGmsAvailable(context) },
    private val gmsEngineFactory: () -> NearFieldEngine? = { GmsNearbyProvider.createEngine(context, scope) },
    private val aospEngineFactory: () -> NearFieldEngine = { AospWifiDirectBleEngine(context, scope) },
    private val radioStateChecker: RadioStateChecker = DefaultRadioStateChecker(context),
    private val dedupeCache: NearFieldDedupeCache = NearFieldDedupeCache(),
    private val idleTimeoutMs: Long = DEFAULT_IDLE_TIMEOUT_MS,
    private val bleInboxServerFactory: (
        onPacketReceived: (String, com.bear27570.scoutingpro.nearby.ble.CompletedBleInboxPacket) -> Unit,
        onStatusEvent: (JsonObject) -> Unit
    ) -> BleGattInboxServer = { onPkt, onStatus ->
        BleGattInboxServer(context, onPkt, onStatus)
    },
    private val bleInboxClientFactory: (
        onDeviceFound: (String, String, Int) -> Unit,
        onStatusEvent: (JsonObject) -> Unit
    ) -> BleGattInboxClient = { onFound, onStatus ->
        BleGattInboxClient(context, scope, onFound, onStatus)
    }
) {
    private var eventSink: ((event: String, payload: JsonObject) -> Unit)? = null
    private var activeEngine: NearFieldEngine? = null
    private var activeConfig: NearFieldConfig? = null
    private var activeRoomPrefix: ByteArray? = null
    private var mode: NearFieldMode = NearFieldMode.AUTO
    private var lanHostConnected: Boolean = false
    private var idleWatchdogJob: Job? = null
    private var bleInboxServer: BleGattInboxServer? = null
    private var bleInboxClient: BleGattInboxClient? = null

    fun setEventSink(sink: ((event: String, payload: JsonObject) -> Unit)?) {
        eventSink = sink
    }

    fun getMode(): NearFieldMode = mode

    fun getActiveEngineId(): String? = activeEngine?.engineId

    fun getCurrentPolicy(): NearFieldConnectionPolicy {
        return if (lanHostConnected) {
            NearFieldConnectionPolicy.NON_DISRUPTIVE
        } else {
            NearFieldConnectionPolicy.BALANCED
        }
    }

    fun setMode(newMode: NearFieldMode, isLanConnected: Boolean? = null) {
        mode = newMode
        if (isLanConnected != null) {
            lanHostConnected = isLanConnected
        }
        activeEngine?.updateConnectionPolicy(getCurrentPolicy())
    }

    fun setLanHostConnected(connected: Boolean) {
        lanHostConnected = connected
        activeEngine?.updateConnectionPolicy(getCurrentPolicy())
    }

    fun start(config: NearFieldConfig, requestedMode: NearFieldMode? = null, isLanConnected: Boolean? = null): String {
        if (requestedMode != null) mode = requestedMode
        if (isLanConnected != null) lanHostConnected = isLanConnected

        if (!radioStateChecker.hasRequiredPermissions()) {
            emitError("missing_permissions", "Bluetooth or Nearby Wi-Fi permissions are not granted")
            throw SecurityException("Missing Bluetooth/Nearby Wi-Fi permissions")
        }
        if (!radioStateChecker.isBluetoothEnabled() || !radioStateChecker.isWifiEnabled()) {
            emitError("radios_disabled", "Bluetooth and Wi-Fi must be enabled for near-field sync")
        }

        stop()
        val chosenEngine = resolveEngine()
        val roomPrefix = NearFieldFrameCodec.roomHashPrefixFromHex(config.roomHashHex)
        activeConfig = config
        activeRoomPrefix = roomPrefix
        activeEngine = chosenEngine

        chosenEngine.start(config, getCurrentPolicy(), object : NearFieldCallback {
            override fun onPeerFound(endpointId: String, endpointName: String, authDigits: String?, engineId: String) {
                resetIdleWatchdog()
                emit("nearby.peerFound", buildJsonObject {
                    put("endpointId", endpointId)
                    put("endpointName", endpointName)
                    if (authDigits != null) put("authDigits", authDigits)
                    put("engineId", engineId)
                })
            }

            override fun onPeerLost(endpointId: String) {
                emit("nearby.peerLost", buildJsonObject {
                    put("endpointId", endpointId)
                })
            }

            override fun onConnected(endpointId: String, endpointName: String, authDigits: String?, engineId: String) {
                resetIdleWatchdog()
                emit("nearby.connected", buildJsonObject {
                    put("endpointId", endpointId)
                    put("endpointName", endpointName)
                    if (authDigits != null) put("authDigits", authDigits)
                    put("engineId", engineId)
                })
            }

            override fun onRawBytesReceived(endpointId: String, bytes: ByteArray) {
                val frame = NearFieldFrameCodec.decode(bytes) ?: run {
                    emitError("invalid_frame", "Dropped malformed near-field frame")
                    return
                }
                val expectedPrefix = activeRoomPrefix ?: return
                if (!frame.roomHashPrefix.contentEquals(expectedPrefix)) {
                    // Drop foreign roomHash packets before surfacing to WebView.
                    return
                }
                if (!dedupeCache.markIfNew(frame.packetId)) {
                    return
                }
                resetIdleWatchdog()
                emit("nearby.payloadReceived", buildJsonObject {
                    put("endpointId", endpointId)
                    put("payloadType", frame.payloadType.name.lowercase())
                    put("packetId", frame.packetId)
                    put("dataBase64", Base64.getEncoder().encodeToString(frame.payload))
                })
            }

            override fun onFileReceived(endpointId: String, filePath: String, metaJson: String) {
                resetIdleWatchdog()
                emit("nearby.payloadReceived", buildJsonObject {
                    put("endpointId", endpointId)
                    put("payloadType", "file")
                    put("filePath", filePath)
                    put("metaJson", metaJson)
                })
            }

            override fun onTransferProgress(
                endpointId: String,
                payloadId: String,
                bytesTransferred: Long,
                totalBytes: Long,
                status: String
            ) {
                resetIdleWatchdog()
                emit("nearby.transferProgress", buildJsonObject {
                    put("endpointId", endpointId)
                    put("payloadId", payloadId)
                    put("bytesTransferred", bytesTransferred)
                    put("totalBytes", totalBytes)
                    put("status", status)
                })
            }

            override fun onError(code: String, message: String) {
                emitError(code, message)
            }
        })

        // Auto-start unbonded BLE GATT Inbox server alongside Nearby engine so Android Chrome/Edge
        // PWA phones can drop off packages with zero OS pairing dialogs. Failures are non-fatal.
        // 为什么 eventId 传空字符串而不传 config.inviteCode：
        // BLE INFO 特征在握手前是明文可读的，绝不能把房间邀请码明文广播出去；房间匹配仅暴露 SHA-256 截断前缀。
        startBleInbox(config.roomHashHex, config.username.ifBlank { "SP27 Android Ferry" }, "")

        resetIdleWatchdog()
        return chosenEngine.engineId
    }

    fun isBleInboxRunning(): Boolean = bleInboxServer?.isRunning() == true

    fun startBleInbox(roomHashHex: String, name: String, eventId: String = ""): Boolean {
        return try {
            val srv = bleInboxServer ?: bleInboxServerFactory(
                { endpointId, pkt ->
                    if (!dedupeCache.markIfNew(pkt.pktId)) return@bleInboxServerFactory
                    resetIdleWatchdog()
                    emit("nearby.payloadReceived", buildJsonObject {
                        put("endpointId", endpointId)
                        put("payloadType", pkt.payloadType.lowercase())
                        put("packetId", pkt.pktId)
                        put("sasCode", pkt.sasCode)
                        put("dataBase64", Base64.getEncoder().encodeToString(pkt.plaintextBytes))
                    })
                },
                { statusJson ->
                    emit("nearby.bleInboxStatus", statusJson)
                }
            ).also { bleInboxServer = it }
            srv.start(roomHashHex, name, eventId)
        } catch (e: Exception) {
            emit("nearby.bleInboxStatus", buildJsonObject {
                put("state", "error")
                put("code", "ble_inbox_unavailable")
                put("msg", e.message ?: "BLE GATT Inbox unavailable")
            })
            false
        }
    }

    fun stopBleInbox() {
        bleInboxServer?.stop()
    }

    fun startBleInboxScan(): Boolean {
        val cli = bleInboxClient ?: bleInboxClientFactory(
            { address, name, rssi ->
                emit("nearby.bleInboxDeviceFound", buildJsonObject {
                    put("address", address)
                    put("name", name)
                    put("rssi", rssi)
                })
            },
            { statusJson ->
                emit("nearby.bleInboxStatus", statusJson)
            }
        ).also { bleInboxClient = it }
        return cli.startScan()
    }

    fun stopBleInboxScan() {
        bleInboxClient?.stopScan()
    }

    fun sendToBleInbox(
        address: String,
        roomHashHex: String,
        packetId: String,
        payloadType: String,
        rawPayload: ByteArray
    ): Boolean {
        val cli = bleInboxClient ?: bleInboxClientFactory(
            { addr, name, rssi ->
                emit("nearby.bleInboxDeviceFound", buildJsonObject {
                    put("address", addr)
                    put("name", name)
                    put("rssi", rssi)
                })
            },
            { statusJson ->
                emit("nearby.bleInboxStatus", statusJson)
            }
        ).also { bleInboxClient = it }
        cli.sendPackage(address, roomHashHex, packetId, payloadType, rawPayload)
        return true
    }

    fun stop() {
        idleWatchdogJob?.cancel()
        idleWatchdogJob = null
        stopBleInboxScan()
        stopBleInbox()
        activeEngine?.stop()
        activeEngine = null
        activeConfig = null
        activeRoomPrefix = null
    }

    fun acceptPeer(endpointId: String) {
        activeEngine?.acceptPeer(endpointId)
    }

    fun rejectPeer(endpointId: String) {
        activeEngine?.rejectPeer(endpointId)
    }

    fun sendBytes(
        endpointId: String?,
        payloadType: NearFieldPayloadType,
        packetId: String,
        rawPayload: ByteArray
    ): Boolean {
        val engine = activeEngine ?: return false
        val prefix = activeRoomPrefix ?: return false
        val frame = NearFieldFrame(
            payloadType = payloadType,
            roomHashPrefix = prefix,
            packetId = packetId,
            payload = rawPayload
        )
        dedupeCache.markIfNew(packetId)
        val ok = engine.sendBytes(endpointId, NearFieldFrameCodec.encode(frame))
        if (ok) resetIdleWatchdog()
        return ok
    }

    fun sendFile(endpointId: String?, filePath: String, metaJson: String): Boolean {
        val engine = activeEngine ?: return false
        val ok = engine.sendFile(endpointId, filePath, metaJson)
        if (ok) resetIdleWatchdog()
        return ok
    }

    private fun resolveEngine(): NearFieldEngine {
        return when (mode) {
            NearFieldMode.AOSP_COMPAT -> aospEngineFactory()
            NearFieldMode.AUTO -> {
                if (gmsAvailableProvider()) {
                    gmsEngineFactory() ?: aospEngineFactory()
                } else {
                    aospEngineFactory()
                }
            }
        }
    }

    private fun resetIdleWatchdog() {
        idleWatchdogJob?.cancel()
        if (idleTimeoutMs <= 0L) return
        idleWatchdogJob = scope.launch {
            delay(idleTimeoutMs)
            emit("nearby.error", buildJsonObject {
                put("code", "idle_timeout")
                put("message", "Near-field radio stopped after 15 minutes idle")
            })
            stop()
        }
    }

    private fun emit(event: String, payload: JsonObject) {
        eventSink?.invoke(event, payload)
    }

    private fun emitError(code: String, message: String) {
        emit("nearby.error", buildJsonObject {
            put("code", JsonPrimitive(code))
            put("message", JsonPrimitive(message))
        })
    }

    companion object {
        const val DEFAULT_IDLE_TIMEOUT_MS = 15 * 60_000L
    }
}
