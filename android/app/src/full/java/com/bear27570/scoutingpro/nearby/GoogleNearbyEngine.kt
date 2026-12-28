package com.bear27570.scoutingpro.nearby

import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.AdvertisingOptions
import com.google.android.gms.nearby.connection.ConnectionInfo
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback
import com.google.android.gms.nearby.connection.ConnectionResolution
import com.google.android.gms.nearby.connection.ConnectionType
import com.google.android.gms.nearby.connection.ConnectionsClient
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo
import com.google.android.gms.nearby.connection.DiscoveryOptions
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback
import com.google.android.gms.nearby.connection.Payload
import com.google.android.gms.nearby.connection.PayloadCallback
import com.google.android.gms.nearby.connection.PayloadTransferUpdate
import com.google.android.gms.nearby.connection.Strategy
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope

/**
 * Google Play Services Nearby Connections 19.5.1 engine (compiled into `full` flavor ONLY).
 * Uses ConnectionType.NON_DISRUPTIVE / BALANCED instead of deprecated setDisruptiveUpgrade().
 */
class GoogleNearbyEngine(
    private val context: Context,
    @Suppress("unused") private val scope: CoroutineScope
) : NearFieldEngine {
    override val engineId: String = ENGINE_ID

    private val client: ConnectionsClient by lazy { Nearby.getConnectionsClient(context.applicationContext) }

    private var activeConfig: NearFieldConfig? = null
    private var activeCallback: NearFieldCallback? = null
    private var activeRoomPrefixHex: String = ""
    private val connectedEndpoints = ConcurrentHashMap.newKeySet<String>()
    private val pendingFilePayloads = ConcurrentHashMap<Long, Payload>()

    private val payloadCallback = object : PayloadCallback() {
        override fun onPayloadReceived(endpointId: String, payload: Payload) {
            when (payload.type) {
                Payload.Type.BYTES -> {
                    val bytes = payload.asBytes() ?: return
                    activeCallback?.onRawBytesReceived(endpointId, bytes)
                }
                Payload.Type.FILE -> {
                    pendingFilePayloads[payload.id] = payload
                }
                else -> Unit
            }
        }

        override fun onPayloadTransferUpdate(endpointId: String, update: PayloadTransferUpdate) {
            val statusStr = when (update.status) {
                PayloadTransferUpdate.Status.SUCCESS -> "success"
                PayloadTransferUpdate.Status.FAILURE -> "failure"
                PayloadTransferUpdate.Status.CANCELED -> "canceled"
                else -> "in_progress"
            }
            activeCallback?.onTransferProgress(
                endpointId,
                update.payloadId.toString(),
                update.bytesTransferred,
                update.totalBytes,
                statusStr
            )
            if (update.status == PayloadTransferUpdate.Status.SUCCESS) {
                val filePayload = pendingFilePayloads.remove(update.payloadId) ?: return
                val uri: Uri = filePayload.asFile()?.asUri() ?: return
                try {
                    val outDir = File(context.cacheDir, "nearby_incoming").apply { mkdirs() }
                    val outFile = File(outDir, "gms_${update.payloadId}.bin")
                    context.contentResolver.openInputStream(uri)?.use { inp ->
                        outFile.outputStream().use { out -> inp.copyTo(out) }
                    }
                    activeCallback?.onFileReceived(endpointId, outFile.absolutePath, "{}")
                } catch (e: Exception) {
                    activeCallback?.onError("nearby_file_read_failed", e.message ?: "Unable to read received file")
                }
            } else if (update.status != PayloadTransferUpdate.Status.IN_PROGRESS) {
                pendingFilePayloads.remove(update.payloadId)
            }
        }
    }

    private val lifecycleCallback = object : ConnectionLifecycleCallback() {
        override fun onConnectionInitiated(endpointId: String, info: ConnectionInfo) {
            val parsedRoom = parseRoomPrefix(info.endpointName)
            if (parsedRoom == null || parsedRoom != activeRoomPrefixHex) {
                client.rejectConnection(endpointId)
                return
            }
            // Surface 4-digit authenticationDigits to UI/TOFU layer before accepting.
            activeCallback?.onPeerFound(endpointId, info.endpointName, info.authenticationDigits, engineId)
        }

        override fun onConnectionResult(endpointId: String, resolution: ConnectionResolution) {
            if (resolution.status.statusCode == ConnectionsStatusCodes.STATUS_OK) {
                connectedEndpoints.add(endpointId)
                activeCallback?.onConnected(endpointId, endpointId, null, engineId)
            } else {
                activeCallback?.onError(
                    "nearby_conn_${resolution.status.statusCode}",
                    resolution.status.statusMessage ?: "Connection failed"
                )
            }
        }

        override fun onDisconnected(endpointId: String) {
            connectedEndpoints.remove(endpointId)
            activeCallback?.onPeerLost(endpointId)
        }
    }

    private val discoveryCallback = object : EndpointDiscoveryCallback() {
        override fun onEndpointFound(endpointId: String, info: DiscoveredEndpointInfo) {
            val parsedRoom = parseRoomPrefix(info.endpointName)
            if (parsedRoom == null || parsedRoom != activeRoomPrefixHex) {
                return
            }
            activeCallback?.onPeerFound(endpointId, info.endpointName, null, engineId)
            val cfg = activeConfig ?: return
            client.requestConnection(encodeEndpointName(cfg), endpointId, lifecycleCallback)
                .addOnFailureListener { e -> emitApiError("request_connection", e) }
        }

        override fun onEndpointLost(endpointId: String) {
            activeCallback?.onPeerLost(endpointId)
        }
    }

    override fun start(
        config: NearFieldConfig,
        policy: NearFieldConnectionPolicy,
        callback: NearFieldCallback
    ) {
        stop()
        activeConfig = config
        activeCallback = callback
        activeRoomPrefixHex = NearFieldFrameCodec.roomHashPrefixToHex(
            NearFieldFrameCodec.roomHashPrefixFromHex(config.roomHashHex)
        )

        val endpointName = encodeEndpointName(config)
        val gmsConnectionType = toGmsConnectionType(policy)

        val advOptions = AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .setConnectionType(gmsConnectionType)
            .setLowPower(true)
            .build()

        val discOptions = DiscoveryOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .setLowPower(true)
            .build()

        client.startAdvertising(endpointName, SERVICE_ID, lifecycleCallback, advOptions)
            .addOnFailureListener { e -> emitApiError("start_advertising", e) }

        client.startDiscovery(SERVICE_ID, discoveryCallback, discOptions)
            .addOnFailureListener { e -> emitApiError("start_discovery", e) }
    }

    override fun stop() {
        try {
            client.stopAdvertising()
            client.stopDiscovery()
            client.stopAllEndpoints()
        } catch (_: Exception) {
        }
        connectedEndpoints.clear()
        pendingFilePayloads.clear()
        activeConfig = null
        activeCallback = null
        activeRoomPrefixHex = ""
    }

    override fun updateConnectionPolicy(policy: NearFieldConnectionPolicy) {
        val cfg = activeConfig ?: return
        val advOptions = AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .setConnectionType(toGmsConnectionType(policy))
            .setLowPower(true)
            .build()
        try {
            client.stopAdvertising()
            client.startAdvertising(encodeEndpointName(cfg), SERVICE_ID, lifecycleCallback, advOptions)
                .addOnFailureListener { e -> emitApiError("update_policy_adv", e) }
        } catch (e: Exception) {
            emitApiError("update_policy", e)
        }
    }

    override fun acceptPeer(endpointId: String) {
        client.acceptConnection(endpointId, payloadCallback)
            .addOnFailureListener { e -> emitApiError("accept_connection", e) }
    }

    override fun rejectPeer(endpointId: String) {
        client.rejectConnection(endpointId)
            .addOnFailureListener { e -> emitApiError("reject_connection", e) }
    }

    override fun sendBytes(endpointId: String?, frameBytes: ByteArray): Boolean {
        val targets = if (endpointId != null) listOf(endpointId) else connectedEndpoints.toList()
        if (targets.isEmpty()) return false
        client.sendPayload(targets, Payload.fromBytes(frameBytes))
            .addOnFailureListener { e -> emitApiError("send_bytes", e) }
        return true
    }

    override fun sendFile(endpointId: String?, filePath: String, metaJson: String): Boolean {
        val file = File(filePath)
        if (!file.exists() || !file.isFile) return false
        val targets = if (endpointId != null) listOf(endpointId) else connectedEndpoints.toList()
        if (targets.isEmpty()) return false
        return try {
            val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            val payload = Payload.fromFile(pfd)
            client.sendPayload(targets, payload)
                .addOnFailureListener { e -> emitApiError("send_file", e) }
            true
        } catch (e: Exception) {
            emitApiError("open_file", e)
            false
        }
    }

    private fun emitApiError(op: String, err: Exception) {
        val code = if (err is ApiException) {
            "nearby_${op}_${err.statusCode}"
        } else {
            "nearby_${op}_error"
        }
        activeCallback?.onError(code, err.message ?: "Nearby error during $op")
    }

    companion object {
        const val ENGINE_ID = "google_nearby"
        const val SERVICE_ID = "com.bear27570.scoutingpro.nearby.v1"

        fun toGmsConnectionType(policy: NearFieldConnectionPolicy): Int {
            return when (policy) {
                NearFieldConnectionPolicy.NON_DISRUPTIVE -> ConnectionType.NON_DISRUPTIVE
                NearFieldConnectionPolicy.BALANCED -> ConnectionType.BALANCED
            }
        }

        fun encodeEndpointName(config: NearFieldConfig): String {
            val roomPrefix = NearFieldFrameCodec.roomHashPrefixToHex(
                NearFieldFrameCodec.roomHashPrefixFromHex(config.roomHashHex)
            )
            val shortDev = config.deviceId.replace("|", "").take(8).ifEmpty { "dev" }
            val user = config.username.replace("|", "").take(20).ifEmpty { "Scout" }
            return "SP27|$roomPrefix|$shortDev|$user"
        }

        fun parseRoomPrefix(endpointName: String): String? {
            val parts = endpointName.split('|')
            if (parts.size < 4 || parts[0] != "SP27") return null
            val prefix = parts[1].lowercase()
            return if (prefix.length == 16 && prefix.all { it in '0'..'9' || it in 'a'..'f' }) prefix else null
        }
    }
}
