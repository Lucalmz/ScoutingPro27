package com.bear27570.scoutingpro.webview

import android.app.Activity
import android.content.Context
import android.net.Uri
import android.util.Base64
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.bear27570.scoutingpro.BuildConfig
import com.bear27570.scoutingpro.keepalive.PitAlarmFireReceiver
import com.bear27570.scoutingpro.keepalive.PitAlarmScheduler
import com.bear27570.scoutingpro.keepalive.PitKeepAliveService
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import com.bear27570.scoutingpro.nearby.GmsNearbyProvider
import com.bear27570.scoutingpro.nearby.NearFieldConfig
import com.bear27570.scoutingpro.nearby.NearFieldMode
import com.bear27570.scoutingpro.nearby.NearFieldPayloadType
import com.bear27570.scoutingpro.nearby.NearFieldRouter
import com.bear27570.scoutingpro.nfc.BatteryNfcManager
import com.bear27570.scoutingpro.storage.AndroidHostDbService
import com.bear27570.scoutingpro.storage.SafFileExporter
import com.bear27570.scoutingpro.storage.SaveOrShareParams
import com.bear27570.scoutingpro.update.AndroidUpdateManager
import com.bear27570.scoutingpro.usb.UsbInstrumentManager
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

interface BridgeHostCallbacks {
    fun getCurrentInsets(): InsetsPayload
    fun getActivity(): Activity?
    fun requestRuntimePermissions(permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit)
    // 默认返回 true 以兼容既有单测 stub；MainActivity 覆写为 ActivityCompat.shouldShowRequestPermissionRationale，
    // 用于识别用户在系统弹窗勾选“不再询问”/二次拒绝后的永久拒绝状态。
    fun shouldShowPermissionRationale(permission: String): Boolean = true
    fun launchSaveDocument(params: SaveOrShareParams, onComplete: (Boolean, String?) -> Unit)
    fun setKeepAliveRendererPriority(active: Boolean)
    fun onWebBootReady(params: BootReadyParams) {}
}

class SecureWebBridge(
    private val context: Context,
    private val scope: CoroutineScope,
    private val lanRelayClient: LanRelayClient,
    private val alarmScheduler: PitAlarmScheduler,
    private val readinessChecker: ReadinessChecker,
    private val nearFieldRouter: NearFieldRouter,
    private val safFileExporter: SafFileExporter,
    private val hostCallbacks: BridgeHostCallbacks,
    private val batteryNfcManager: BatteryNfcManager? = null,
    private val usbInstrumentManager: UsbInstrumentManager? = null,
    private val androidUpdateManager: AndroidUpdateManager? = null,
    private val hostDbService: AndroidHostDbService? = null
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val replyProxyRef = AtomicReference<JavaScriptReplyProxy?>(null)
    private var supportsArrayBuffer: Boolean = false

    init {
        nearFieldRouter.setEventSink { event, payload ->
            emitEvent(event, payload)
        }
        batteryNfcManager?.setEventSink { event, payload ->
            emitEvent(event, payload)
        }
        usbInstrumentManager?.setEventSink { event, payload ->
            emitEvent(event, payload)
        }
        androidUpdateManager?.setEventSink { event, payload ->
            emitEvent(event, payload)
        }
        PitKeepAliveService.stateListener = { running, reason ->
            hostCallbacks.setKeepAliveRendererPriority(running)
            emitEvent(
                "keepalive.stateChanged",
                buildJsonObject {
                    put("running", running)
                    put("reason", reason)
                }
            )
        }
    }

    fun attach(webView: WebView) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(
                webView,
                buildDocumentStartScript(BuildConfig.DIST_FLAVOR),
                ALLOWED_ORIGINS
            )
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            supportsArrayBuffer = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
            WebViewCompat.addWebMessageListener(
                webView,
                JS_OBJECT_NAME,
                ALLOWED_ORIGINS
            ) { _: WebView, message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, replyProxy: JavaScriptReplyProxy ->
                if (!isAuthorizedMessage(sourceOrigin.toString(), isMainFrame)) {
                    return@addWebMessageListener
                }
                replyProxyRef.set(replyProxy)
                if (supportsArrayBuffer && message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                    val bytes = message.arrayBuffer
                    scope.launch(Dispatchers.IO) {
                        val response = handleBinaryFrame(bytes)
                        sendResponse(replyProxy, response)
                    }
                } else {
                    val raw = message.data ?: return@addWebMessageListener
                    scope.launch(Dispatchers.IO) {
                        val response = handleJsonRpc(raw)
                        sendResponse(replyProxy, response)
                    }
                }
            }
        }
    }

    fun detach() {
        replyProxyRef.set(null)
    }

    fun emitEvent(event: String, payload: JsonElement) {
        val proxy = replyProxyRef.get() ?: return
        val envelope = json.encodeToString(BridgeEvent.serializer(), BridgeEvent(event, payload))
        try {
            proxy.postMessage(envelope)
        } catch (_: Exception) {
            // Proxy can become invalid if the renderer process crashed or navigated.
            replyProxyRef.compareAndSet(proxy, null)
        }
    }

    suspend fun handleBinaryFrame(bytes: ByteArray): BridgeResponse {
        val decoded = decodeBinaryFrame(bytes)
            ?: return BridgeResponse(
                id = "",
                ok = false,
                error = BridgeError("bad_binary_frame", "Invalid SP2B binary frame")
            )
        val headerObj = try {
            json.decodeFromString(JsonObject.serializer(), decoded.headerJson)
        } catch (e: Exception) {
            return BridgeResponse(
                id = "",
                ok = false,
                error = BridgeError("bad_binary_header", e.message ?: "Malformed JSON header")
            )
        }
        val reqId = headerObj["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val method = headerObj["method"]?.jsonPrimitive?.contentOrNull.orEmpty()

        return try {
            when (method) {
                "nearby.sendBytes" -> {
                    val endpointId = headerObj["endpointId"]?.jsonPrimitive?.contentOrNull
                    val payloadType = NearFieldPayloadType.fromWireName(
                        headerObj["payloadType"]?.jsonPrimitive?.contentOrNull
                    )
                    val packetId = headerObj["packetId"]?.jsonPrimitive?.contentOrNull
                        ?: "pkt_${System.currentTimeMillis()}"
                    val sent = nearFieldRouter.sendBytes(endpointId, payloadType, packetId, decoded.payload)
                    okResponse(reqId, buildJsonObject { put("sent", sent) })
                }
                "nearby.sendToBleInbox" -> {
                    val address = headerObj["address"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val roomHash = headerObj["roomHash"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val payloadType = headerObj["payloadType"]?.jsonPrimitive?.contentOrNull ?: "sync_package"
                    val packetId = headerObj["packetId"]?.jsonPrimitive?.contentOrNull
                        ?: "ble_${System.currentTimeMillis()}"
                    if (address.isBlank() || roomHash.isBlank()) {
                        errResponse(reqId, "invalid_params", "address and roomHash are required")
                    } else {
                        val started = nearFieldRouter.sendToBleInbox(address, roomHash, packetId, payloadType, decoded.payload)
                        okResponse(reqId, buildJsonObject { put("started", started) })
                    }
                }
                else -> errResponse(reqId, "NOT_SUPPORTED_BINARY", "Unsupported binary method: $method")
            }
        } catch (e: Exception) {
            errResponse(reqId, "binary_error", e.message ?: "Binary dispatch failed")
        }
    }

    suspend fun handleJsonRpc(rawJson: String): BridgeResponse {
        val req = try {
            json.decodeFromString(BridgeRequest.serializer(), rawJson)
        } catch (e: Exception) {
            return errResponse("", "invalid_json", e.message ?: "Invalid JSON-RPC request")
        }

        val params = req.params ?: JsonObject(emptyMap())
        return try {
            when {
                // M4: Native NFC battery read/write
                req.method == "nfc.getStatus" -> {
                    val mgr = batteryNfcManager
                        ?: return errResponse(req.id, "nfc_unavailable", "NFC manager not attached")
                    okResponse(req.id, mgr.getStatus())
                }

                req.method == "nfc.setEnabled" -> {
                    val mgr = batteryNfcManager
                        ?: return errResponse(req.id, "nfc_unavailable", "NFC manager not attached")
                    val enabled = params["enabled"]?.jsonPrimitive?.booleanOrNull ?: true
                    mgr.setEnabled(enabled, hostCallbacks.getActivity())
                    okResponse(req.id, buildJsonObject { put("enabled", enabled) })
                }

                req.method == "nfc.armWrite" -> {
                    val mgr = batteryNfcManager
                        ?: return errResponse(req.id, "nfc_unavailable", "NFC manager not attached")
                    val batteryId = params["batteryId"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val eventId = params["eventId"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val payloadBase64 = params["payloadBase64"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val forceRebind = params["forceRebind"]?.jsonPrimitive?.booleanOrNull ?: false
                    mgr.armWrite(batteryId, eventId, payloadBase64, forceRebind)
                    okResponse(req.id, buildJsonObject { put("armed", true); put("batteryId", batteryId) })
                }

                req.method == "nfc.cancelWrite" -> {
                    val mgr = batteryNfcManager
                        ?: return errResponse(req.id, "nfc_unavailable", "NFC manager not attached")
                    mgr.cancelWrite()
                    okResponse(req.id, buildJsonObject { put("cancelled", true) })
                }

                req.method == "nfc.unbindTagUid" -> {
                    val mgr = batteryNfcManager
                        ?: return errResponse(req.id, "nfc_unavailable", "NFC manager not attached")
                    val tagUidHex = params["tagUidHex"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val ok = mgr.unbindTagUid(tagUidHex)
                    okResponse(req.id, buildJsonObject { put("unbound", ok) })
                }

                // M5: Pluggable USB serial instrumentation
                req.method == "usb.listDevices" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    okResponse(req.id, json.encodeToJsonElement(mgr.listDevices()))
                }

                req.method == "usb.connect" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val deviceId = params["deviceId"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val baudRate = params["baudRate"]?.jsonPrimitive?.intOrNull
                        ?: UsbInstrumentManager.DEFAULT_BAUD_RATE
                    val batteryId = params["batteryId"]?.jsonPrimitive?.contentOrNull
                    val state = mgr.connect(deviceId, baudRate, batteryId)
                    okResponse(req.id, buildJsonObject { put("state", state); put("deviceId", deviceId) })
                }

                req.method == "usb.disconnect" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    mgr.disconnect()
                    okResponse(req.id, buildJsonObject { put("disconnected", true) })
                }

                req.method == "usb.setParser" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val parserId = params["parserId"]?.jsonPrimitive?.contentOrNull ?: "raw_stream"
                    val activeId = mgr.setParser(parserId)
                    okResponse(req.id, buildJsonObject { put("parserId", activeId) })
                }

                req.method == "usb.startRecording" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val label = params["label"]?.jsonPrimitive?.contentOrNull ?: "capture"
                    val res = mgr.startRecording(label)
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("recording", res["recording"] as? Boolean ?: true)
                            put("label", res["label"]?.toString().orEmpty())
                        }
                    )
                }

                req.method == "usb.stopRecording" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val res = mgr.stopRecording()
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("recording", res["recording"] as? Boolean ?: false)
                            put("lines", (res["lines"] as? Number)?.toInt() ?: 0)
                        }
                    )
                }

                req.method == "usb.exportRecording" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val res = mgr.exportRecording()
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("path", res["path"]?.toString().orEmpty())
                            put("filename", res["filename"]?.toString().orEmpty())
                            put("lines", (res["lines"] as? Number)?.toInt() ?: 0)
                            put("bytes", (res["bytes"] as? Number)?.toLong() ?: 0L)
                        }
                    )
                }

                req.method == "usb.injectVirtualProfile" -> {
                    val mgr = usbInstrumentManager
                        ?: return errResponse(req.id, "usb_unavailable", "USB manager not attached")
                    val profileId = params["profileId"]?.jsonPrimitive?.contentOrNull ?: "HEALTHY_18A_LOAD"
                    val intervalMs = (params["intervalMs"]?.jsonPrimitive?.intOrNull ?: 50).toLong()
                    val batteryId = params["batteryId"]?.jsonPrimitive?.contentOrNull
                    val res = mgr.injectVirtualProfile(profileId, intervalMs, batteryId)
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("started", res["started"] as? Boolean ?: true)
                            put("profileId", res["profileId"]?.toString().orEmpty())
                            put("parserId", res["parserId"]?.toString().orEmpty())
                        }
                    )
                }

                // M6: Zero-cost signed APK updater
                req.method == "update.check" -> {
                    val mgr = androidUpdateManager
                        ?: return errResponse(req.id, "update_unavailable", "Update manager not attached")
                    val force = params["force"]?.jsonPrimitive?.booleanOrNull ?: false
                    val res = mgr.check(force)
                    okResponse(req.id, json.encodeToJsonElement(res))
                }

                req.method == "update.downloadAndInstall" -> {
                    val mgr = androidUpdateManager
                        ?: return errResponse(req.id, "update_unavailable", "Update manager not attached")
                    val forceCheck = params["forceCheck"]?.jsonPrimitive?.booleanOrNull ?: false
                    val res = mgr.downloadAndInstall(forceCheck)
                    okResponse(req.id, json.encodeToJsonElement(res))
                }

                req.method == "update.openReleasesPage" -> {
                    val mgr = androidUpdateManager
                        ?: return errResponse(req.id, "update_unavailable", "Update manager not attached")
                    val rawUrl = params["url"]?.jsonPrimitive?.contentOrNull
                    okResponse(req.id, buildJsonObject { put("opened", mgr.openReleasesPage(rawUrl)) })
                }

                req.method == "update.getInstallPermissionStatus" -> {
                    val mgr = androidUpdateManager
                        ?: return errResponse(req.id, "update_unavailable", "Update manager not attached")
                    okResponse(req.id, mgr.getInstallPermissionStatus())
                }

                req.method == "update.openInstallPermissionSettings" -> {
                    val mgr = androidUpdateManager
                        ?: return errResponse(req.id, "update_unavailable", "Update manager not attached")
                    okResponse(req.id, buildJsonObject { put("opened", mgr.openInstallPermissionSettings()) })
                }

                req.method == "system.getInfo" -> {
                    val result = buildJsonObject {
                        put("flavor", BuildConfig.DIST_FLAVOR)
                        put("hasGmsNearby", BuildConfig.HAS_GMS_NEARBY)
                        put("gmsAvailable", GmsNearbyProvider.isGmsAvailable(context))
                        put("versionName", BuildConfig.VERSION_NAME)
                        put("versionCode", BuildConfig.VERSION_CODE)
                        put("sdkInt", android.os.Build.VERSION.SDK_INT)
                        put("manufacturer", android.os.Build.MANUFACTURER.orEmpty())
                        put("supportsArrayBuffer", supportsArrayBuffer)
                    }
                    okResponse(req.id, result)
                }

                req.method == "system.getInsets" -> {
                    okResponse(req.id, json.encodeToJsonElement(hostCallbacks.getCurrentInsets()))
                }

                req.method == "system.haptic" -> {
                    val style = params["style"]?.jsonPrimitive?.contentOrNull ?: "light"
                    val fired = NativeHaptics.play(context, style)
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("fired", fired)
                            put("style", style)
                        }
                    )
                }

                req.method == "system.bootReady" -> {
                    val bootParams = try {
                        json.decodeFromJsonElement<BootReadyParams>(params)
                    } catch (_: Exception) {
                        BootReadyParams(hasTarget = false)
                    }
                    hostCallbacks.onWebBootReady(bootParams)
                    okResponse(req.id, buildJsonObject { put("accepted", true) })
                }

                req.method == "system.getReadinessStatus" -> {
                    okResponse(req.id, json.encodeToJsonElement(readinessChecker.check()))
                }

                req.method == "system.openAppSettings" -> {
                    val target = params["target"]?.jsonPrimitive?.contentOrNull ?: "app_details"
                    val resolvedTarget = readinessChecker.openSettingsSafely(context, target)
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("opened", true)
                            put("resolvedTarget", resolvedTarget)
                        }
                    )
                }

                req.method == "system.requestPermissions" -> {
                    val requested = (params["permissions"] as? JsonArray)
                        ?.mapNotNull { it.jsonPrimitive.contentOrNull }
                        .orEmpty()
                    if (requested.isEmpty()) {
                        okResponse(
                            req.id,
                            buildJsonObject {
                                put("results", JsonObject(emptyMap()))
                                put("permanentlyDenied", JsonArray(emptyList()))
                            }
                        )
                    } else {
                        val deferred = kotlinx.coroutines.CompletableDeferred<Map<String, Boolean>>()
                        hostCallbacks.requestRuntimePermissions(requested) { map ->
                            deferred.complete(map)
                        }
                        val map = deferred.await()
                        // 仅在弹窗返回后，同时满足“未授权”且“系统不再展示理由说明”，
                        // 才判定为永久拒绝（避免首请求前误判为永久拒绝）。
                        val permanentlyDenied = map
                            .filter { (perm, granted) -> !granted && !hostCallbacks.shouldShowPermissionRationale(perm) }
                            .keys
                            .toList()
                        okResponse(
                            req.id,
                            buildJsonObject {
                                put("results", JsonObject(map.mapValues { JsonPrimitive(it.value) }))
                                put("permanentlyDenied", JsonArray(permanentlyDenied.map { JsonPrimitive(it) }))
                            }
                        )
                    }
                }

                req.method == "net.setPairedLanHost" -> {
                    val host = params["host"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val port = params["port"]?.jsonPrimitive?.intOrNull ?: 8080
                    val scheme = params["scheme"]?.jsonPrimitive?.contentOrNull ?: "http"
                    val saved = lanRelayClient.setPairedHost(PairedLanHost(host, port, scheme))
                    okResponse(req.id, json.encodeToJsonElement(saved))
                }

                req.method == "net.clearPairedLanHost" -> {
                    lanRelayClient.clearPairedHost()
                    okResponse(req.id, buildJsonObject { put("cleared", true) })
                }

                req.method == "net.httpRequest" -> {
                    val httpReq = json.decodeFromJsonElement<LanHttpRequestParams>(params)
                    val res = lanRelayClient.executeHttp(httpReq)
                    okResponse(req.id, json.encodeToJsonElement(res))
                }

                // Android-as-Host local Room SQLite WAL backend
                req.method == "hostDb.request" -> {
                    val svc = hostDbService
                        ?: return errResponse(req.id, "host_db_unavailable", "Android Host DB service not attached")
                    val httpReq = json.decodeFromJsonElement<LanHttpRequestParams>(params)
                    val res = svc.handleRequest(httpReq)
                    okResponse(req.id, json.encodeToJsonElement(res))
                }

                req.method == "hostDb.getStats" -> {
                    val svc = hostDbService
                        ?: return errResponse(req.id, "host_db_unavailable", "Android Host DB service not attached")
                    okResponse(req.id, svc.getStats())
                }

                req.method == "net.wsOpen" -> {
                    val socketId = params["socketId"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "socketId is required")
                    val path = params["path"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "path is required")
                    lanRelayClient.wsOpen(socketId, path) { type, payload, code, reason ->
                        emitEvent(
                            "net.wsEvent",
                            buildJsonObject {
                                put("socketId", socketId)
                                put("type", type)
                                if (payload != null) put("data", payload)
                                if (code != null) put("code", code)
                                if (reason != null) put("reason", reason)
                            }
                        )
                    }
                    okResponse(req.id, buildJsonObject { put("opened", true) })
                }

                req.method == "net.wsSend" -> {
                    val socketId = params["socketId"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "socketId is required")
                    val data = params["data"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val sent = lanRelayClient.wsSend(socketId, data)
                    okResponse(req.id, buildJsonObject { put("sent", sent) })
                }

                req.method == "net.wsClose" -> {
                    val socketId = params["socketId"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "socketId is required")
                    val code = params["code"]?.jsonPrimitive?.intOrNull ?: 1000
                    val reason = params["reason"]?.jsonPrimitive?.contentOrNull ?: "Client closed"
                    lanRelayClient.wsClose(socketId, code, reason)
                    okResponse(req.id, buildJsonObject { put("closed", true) })
                }

                req.method == "file.saveOrShare" -> {
                    val saveParams = json.decodeFromJsonElement<SaveOrShareParams>(params)
                    val activity = hostCallbacks.getActivity()
                        ?: return errResponse(req.id, "no_activity", "Activity unavailable")
                    if (saveParams.mode.equals("save", ignoreCase = true)) {
                        val deferred = kotlinx.coroutines.CompletableDeferred<Pair<Boolean, String?>>()
                        hostCallbacks.launchSaveDocument(saveParams) { ok, info ->
                            deferred.complete(ok to info)
                        }
                        val (ok, info) = deferred.await()
                        okResponse(
                            req.id,
                            buildJsonObject {
                                put("ok", ok)
                                if (info != null) put("uri", info)
                            }
                        )
                    } else {
                        val uri = kotlinx.coroutines.withContext(Dispatchers.Main) {
                            safFileExporter.shareViaFileProvider(activity, saveParams)
                        }
                        okResponse(
                            req.id,
                            buildJsonObject {
                                put("ok", true)
                                put("uri", uri)
                            }
                        )
                    }
                }

                req.method == "alarm.syncSchedule" -> {
                    val dto = json.decodeFromJsonElement<SyncAlarmScheduleParams>(params)
                    val saved = alarmScheduler.syncSchedule(dto.eventId, dto.specs)
                    okResponse(req.id, buildJsonObject { put("count", saved.size) })
                }

                req.method == "alarm.cancelById" -> {
                    val id = params["id"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "id is required")
                    alarmScheduler.cancelById(id)
                    okResponse(req.id, buildJsonObject { put("cancelled", true) })
                }

                req.method == "alarm.listActive" -> {
                    val items = alarmScheduler.listActive().map {
                        AlarmSpecDto(
                            id = it.id,
                            eventId = it.eventId,
                            kind = it.kind,
                            title = it.title,
                            body = it.body,
                            triggerEpochMs = it.triggerEpochMs,
                            deepLinkRoute = it.deepLinkRoute,
                            severity = it.severity,
                            matchBadge = it.matchBadge,
                            batteryId = it.batteryId
                        )
                    }
                    okResponse(req.id, json.encodeToJsonElement(items))
                }

                req.method == "alarm.testFireAlert" -> {
                    val title = params["title"]?.jsonPrimitive?.contentOrNull ?: "Test Pit Alert"
                    val body = params["body"]?.jsonPrimitive?.contentOrNull ?: "Lockscreen alert check"
                    val route = params["deepLinkRoute"]?.jsonPrimitive?.contentOrNull ?: "/dashboard"
                    val severity = params["severity"]?.jsonPrimitive?.contentOrNull ?: "critical"
                    PitAlarmFireReceiver.postAlarmNotification(
                        context = context,
                        alarmId = "test_${System.currentTimeMillis()}",
                        kind = "TEST_ALERT",
                        title = title,
                        body = body,
                        severity = severity,
                        deepLinkRoute = route
                    )
                    okResponse(req.id, buildJsonObject { put("fired", true) })
                }

                req.method == "keepalive.start" -> {
                    val dto = json.decodeFromJsonElement<KeepAliveStartParams>(params)
                    val res = PitKeepAliveService.start(context, dto.title, dto.text)
                    if (res.isSuccess) {
                        okResponse(req.id, buildJsonObject { put("started", true) })
                    } else {
                        errResponse(
                            req.id,
                            "keepalive_start_failed",
                            res.exceptionOrNull()?.message ?: "Failed to start keepalive service"
                        )
                    }
                }

                req.method == "keepalive.stop" -> {
                    PitKeepAliveService.stop(context)
                    okResponse(req.id, buildJsonObject { put("stopped", true) })
                }

                req.method == "keepalive.updateNotification" -> {
                    val dto = json.decodeFromJsonElement<KeepAliveUpdateParams>(params)
                    PitKeepAliveService.updateNotification(context, dto.title, dto.text)
                    okResponse(req.id, buildJsonObject { put("updated", true) })
                }

                req.method == "keepalive.getState" -> {
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("running", PitKeepAliveService.isRunning.value)
                            put("reason", PitKeepAliveService.lastReason.value)
                        }
                    )
                }

                req.method == "nearby.setMode" -> {
                    val mode = NearFieldMode.parse(params["mode"]?.jsonPrimitive?.contentOrNull)
                    val isLan = params["isLanHostConnected"]?.jsonPrimitive?.booleanOrNull
                    nearFieldRouter.setMode(mode, isLan)
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("mode", nearFieldRouter.getMode().name.lowercase())
                            put("policy", nearFieldRouter.getCurrentPolicy().name.lowercase())
                        }
                    )
                }

                req.method == "nearby.start" -> {
                    val dto = json.decodeFromJsonElement<NearFieldStartParams>(params)
                    val engineId = nearFieldRouter.start(
                        config = NearFieldConfig(
                            inviteCode = dto.inviteCode,
                            roomHashHex = dto.roomHash,
                            deviceId = dto.deviceId,
                            username = dto.username
                        ),
                        requestedMode = NearFieldMode.parse(dto.mode),
                        isLanConnected = dto.isLanHostConnected
                    )
                    okResponse(
                        req.id,
                        buildJsonObject {
                            put("started", true)
                            put("engineId", engineId)
                            put("policy", nearFieldRouter.getCurrentPolicy().name.lowercase())
                            put("bleInboxRunning", nearFieldRouter.isBleInboxRunning())
                        }
                    )
                }

                req.method == "nearby.startBleInbox" -> {
                    val dto = json.decodeFromJsonElement<BleInboxStartParams>(params)
                    val started = nearFieldRouter.startBleInbox(dto.roomHash, dto.name, dto.eventId)
                    okResponse(req.id, buildJsonObject { put("running", started) })
                }

                req.method == "nearby.stopBleInbox" -> {
                    nearFieldRouter.stopBleInbox()
                    okResponse(req.id, buildJsonObject { put("stopped", true) })
                }

                req.method == "nearby.scanBleInboxes" -> {
                    val started = nearFieldRouter.startBleInboxScan()
                    okResponse(req.id, buildJsonObject { put("scanning", started) })
                }

                req.method == "nearby.stopBleScan" -> {
                    nearFieldRouter.stopBleInboxScan()
                    okResponse(req.id, buildJsonObject { put("stopped", true) })
                }

                req.method == "nearby.sendToBleInbox" -> {
                    val dto = json.decodeFromJsonElement<BleInboxSendParams>(params)
                    val raw = Base64.decode(dto.dataBase64, Base64.DEFAULT)
                    val started = nearFieldRouter.sendToBleInbox(
                        address = dto.address,
                        roomHashHex = dto.roomHash,
                        packetId = dto.packetId,
                        payloadType = dto.payloadType,
                        rawPayload = raw
                    )
                    okResponse(req.id, buildJsonObject { put("started", started) })
                }

                req.method == "nearby.stop" -> {
                    nearFieldRouter.stop()
                    okResponse(req.id, buildJsonObject { put("stopped", true) })
                }

                req.method == "nearby.sendBytes" -> {
                    val dto = json.decodeFromJsonElement<NearFieldSendBytesParams>(params)
                    val raw = Base64.decode(dto.dataBase64, Base64.DEFAULT)
                    val sent = nearFieldRouter.sendBytes(
                        endpointId = dto.endpointId,
                        payloadType = NearFieldPayloadType.fromWireName(dto.payloadType),
                        packetId = dto.packetId,
                        rawPayload = raw
                    )
                    okResponse(req.id, buildJsonObject { put("sent", sent) })
                }

                req.method == "nearby.sendFile" -> {
                    val dto = json.decodeFromJsonElement<NearFieldSendFileParams>(params)
                    val sent = nearFieldRouter.sendFile(dto.endpointId, dto.filePath, dto.metaJson)
                    okResponse(req.id, buildJsonObject { put("sent", sent) })
                }

                req.method == "nearby.acceptPeer" -> {
                    val endpointId = params["endpointId"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "endpointId is required")
                    nearFieldRouter.acceptPeer(endpointId)
                    okResponse(req.id, buildJsonObject { put("accepted", true) })
                }

                req.method == "nearby.rejectPeer" -> {
                    val endpointId = params["endpointId"]?.jsonPrimitive?.contentOrNull
                        ?: return errResponse(req.id, "invalid_params", "endpointId is required")
                    nearFieldRouter.rejectPeer(endpointId)
                    okResponse(req.id, buildJsonObject { put("rejected", true) })
                }

                else -> errResponse(req.id, "unknown_method", "Unknown bridge method: ${req.method}")
            }
        } catch (se: SecurityException) {
            errResponse(req.id, "security_error", se.message ?: "Security policy rejected request")
        } catch (e: Exception) {
            errResponse(req.id, "bridge_error", e.message ?: "Bridge call failed")
        }
    }

    private fun sendResponse(replyProxy: JavaScriptReplyProxy, response: BridgeResponse) {
        val text = json.encodeToString(BridgeResponse.serializer(), response)
        try {
            replyProxy.postMessage(text)
        } catch (_: Exception) {
            replyProxyRef.compareAndSet(replyProxy, null)
        }
    }

    private fun okResponse(id: String, result: JsonElement) = BridgeResponse(
        id = id,
        ok = true,
        result = result
    )

    private fun errResponse(id: String, code: String, message: String) = BridgeResponse(
        id = id,
        ok = false,
        error = BridgeError(code, message)
    )

    data class DecodedBinaryFrame(val headerJson: String, val payload: ByteArray)

    companion object {
        const val JS_OBJECT_NAME = "sp27AndroidHost"
        val ALLOWED_ORIGINS: Set<String> = setOf(AssetLoaderFactory.ALLOWED_ORIGIN)
        private val BINARY_MAGIC = "SP2B".toByteArray(Charsets.US_ASCII)

        fun isAuthorizedMessage(sourceOrigin: String, isMainFrame: Boolean): Boolean {
            return isMainFrame && sourceOrigin == AssetLoaderFactory.ALLOWED_ORIGIN
        }

        fun encodeBinaryFrame(headerJson: String, payload: ByteArray): ByteArray {
            val headerBytes = headerJson.toByteArray(Charsets.UTF_8)
            val buf = ByteBuffer.allocate(4 + 4 + headerBytes.size + payload.size).order(ByteOrder.BIG_ENDIAN)
            buf.put(BINARY_MAGIC)
            buf.putInt(headerBytes.size)
            buf.put(headerBytes)
            buf.put(payload)
            return buf.array()
        }

        fun decodeBinaryFrame(bytes: ByteArray): DecodedBinaryFrame? {
            if (bytes.size < 8) return null
            for (i in BINARY_MAGIC.indices) {
                if (bytes[i] != BINARY_MAGIC[i]) return null
            }
            val headerLen = ByteBuffer.wrap(bytes, 4, 4).order(ByteOrder.BIG_ENDIAN).int
            if (headerLen < 0 || 8 + headerLen > bytes.size) return null
            val headerJson = String(bytes, 8, headerLen, Charsets.UTF_8)
            val payload = bytes.copyOfRange(8 + headerLen, bytes.size)
            return DecodedBinaryFrame(headerJson, payload)
        }

        /**
         * Injected before any Vite ESM or prometheus-sync module executes.
         * Installs a narrow-scope WebSocket shim solely for LAN signaling URLs; all external
         * wss:// brokers (EMQX/HiveMQ/Mosquitto/Gemini Live) stay on native Chromium WebSocket.
         */
        fun buildDocumentStartScript(flavor: String): String {
            return """
                (function() {
                  window.__SP27_ANDROID_SHELL__ = true;
                  window.__SP27_ANDROID_FLAVOR__ = "$flavor";
                  if (window.__SP27_WS_SHIM_INSTALLED__) return;
                  window.__SP27_WS_SHIM_INSTALLED__ = true;

                  var NativeWS = window.WebSocket;
                  if (!NativeWS) return;

                  var APP_WS_RE = /^wss?:\/\/appassets\.androidplatform\.net(\/ws\/signal\/.+)$/i;
                  var LAN_WS_RE = /^ws:\/\/(?:10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)(?::\d+)?(\/ws\/signal\/.+)$/i;

                  function matchSignalPath(rawUrl) {
                    var s = String(rawUrl || '');
                    var m1 = s.match(APP_WS_RE);
                    if (m1) return m1[1];
                    var m2 = s.match(LAN_WS_RE);
                    if (m2) return m2[1];
                    return null;
                  }

                  var sockets = Object.create(null);
                  var seq = 0;

                  window.__sp27NativeWsDispatch = function(ev) {
                    var sock = sockets[ev && ev.socketId];
                    if (!sock) return;
                    if (ev.type === 'open') {
                      sock.readyState = 1;
                      sock._emit('open', new Event('open'));
                    } else if (ev.type === 'message') {
                      sock._emit('message', new MessageEvent('message', { data: ev.data }));
                    } else if (ev.type === 'error') {
                      sock._emit('error', new Event('error'));
                    } else if (ev.type === 'close') {
                      sock.readyState = 3;
                      delete sockets[sock._id];
                      var ce = typeof CloseEvent === 'function'
                        ? new CloseEvent('close', { code: ev.code || 1000, reason: ev.reason || '' })
                        : new Event('close');
                      sock._emit('close', ce);
                    }
                  };

                  function ShimmedWebSocket(url, protocols) {
                    var signalPath = matchSignalPath(url);
                    if (!signalPath) {
                      return protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
                    }
                    this.url = String(url);
                    this.readyState = 0;
                    this.binaryType = 'arraybuffer';
                    this.bufferedAmount = 0;
                    this.protocol = '';
                    this.extensions = '';
                    this.onopen = null;
                    this.onmessage = null;
                    this.onerror = null;
                    this.onclose = null;
                    this._listeners = {};
                    this._id = 'ws_' + (++seq) + '_' + Date.now();
                    sockets[this._id] = this;

                    var self = this;
                    var openCall = function() {
                      if (!window.__sp27NativeWsBridge) {
                        setTimeout(function() {
                          self.readyState = 3;
                          delete sockets[self._id];
                          self._emit('error', new Event('error'));
                          self._emit('close', new Event('close'));
                        }, 0);
                        return;
                      }
                      window.__sp27NativeWsBridge.open(self._id, signalPath);
                    };
                    openCall();
                  }

                  ShimmedWebSocket.CONNECTING = 0;
                  ShimmedWebSocket.OPEN = 1;
                  ShimmedWebSocket.CLOSING = 2;
                  ShimmedWebSocket.CLOSED = 3;

                  ShimmedWebSocket.prototype.addEventListener = function(type, fn) {
                    if (!fn) return;
                    if (!this._listeners[type]) this._listeners[type] = [];
                    this._listeners[type].push(fn);
                  };
                  ShimmedWebSocket.prototype.removeEventListener = function(type, fn) {
                    var list = this._listeners[type];
                    if (!list) return;
                    this._listeners[type] = list.filter(function(item) { return item !== fn; });
                  };
                  ShimmedWebSocket.prototype._emit = function(type, event) {
                    var handler = this['on' + type];
                    if (typeof handler === 'function') {
                      try { handler.call(this, event); } catch (_e) {}
                    }
                    var list = this._listeners[type] || [];
                    for (var i = 0; i < list.length; i++) {
                      try { list[i].call(this, event); } catch (_e) {}
                    }
                  };
                  ShimmedWebSocket.prototype.send = function(data) {
                    if (this.readyState !== 1) return;
                    if (window.__sp27NativeWsBridge) {
                      window.__sp27NativeWsBridge.send(this._id, typeof data === 'string' ? data : String(data));
                    }
                  };
                  ShimmedWebSocket.prototype.close = function(code, reason) {
                    if (this.readyState >= 2) return;
                    this.readyState = 2;
                    if (window.__sp27NativeWsBridge) {
                      window.__sp27NativeWsBridge.close(this._id, code || 1000, reason || '');
                    }
                  };

                  window.WebSocket = ShimmedWebSocket;
                })();
            """.trimIndent()
        }
    }
}
