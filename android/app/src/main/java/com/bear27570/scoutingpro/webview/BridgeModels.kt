package com.bear27570.scoutingpro.webview

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

@Serializable
data class BridgeRequest(
    val id: String,
    val method: String,
    val params: JsonObject? = null
)

@Serializable
data class BridgeError(
    val code: String,
    val message: String
)

@Serializable
data class BridgeResponse(
    val id: String,
    val ok: Boolean,
    val result: JsonElement? = null,
    val error: BridgeError? = null
)

@Serializable
data class BridgeEvent(
    val event: String,
    val payload: JsonElement
)

@Serializable
data class InsetsPayload(
    val top: Int,
    val bottom: Int,
    val left: Int,
    val right: Int,
    val imeBottom: Int
)

@Serializable
data class AlarmSpecDto(
    val id: String,
    val eventId: String,
    val kind: String,
    val title: String,
    val body: String,
    val triggerEpochMs: Long,
    val deepLinkRoute: String,
    val severity: String = "info",
    val matchBadge: String? = null,
    val batteryId: String? = null
)

@Serializable
data class SyncAlarmScheduleParams(
    val eventId: String,
    val specs: List<AlarmSpecDto>
)

@Serializable
data class KeepAliveStartParams(
    val title: String = "ScoutingPro 27 Standby",
    val text: String = "Connected standby active",
    val hasActiveHardwareSession: Boolean = true
)

@Serializable
data class KeepAliveUpdateParams(
    val title: String,
    val text: String
)

@Serializable
data class NearFieldStartParams(
    val inviteCode: String,
    val roomHash: String,
    val deviceId: String,
    val username: String,
    val mode: String = "auto",
    val isLanHostConnected: Boolean = false
)

@Serializable
data class NearFieldSendBytesParams(
    val endpointId: String? = null,
    val payloadType: String = "crdt_delta",
    val packetId: String,
    val dataBase64: String
)

@Serializable
data class NearFieldSendFileParams(
    val endpointId: String? = null,
    val filePath: String,
    val metaJson: String = "{}"
)

@Serializable
data class BleInboxStartParams(
    val roomHash: String,
    val name: String = "SP27 Android Ferry",
    val eventId: String = ""
)

@Serializable
data class BleInboxSendParams(
    val address: String,
    val roomHash: String,
    val packetId: String,
    val payloadType: String = "sync_package",
    val dataBase64: String
)

@Serializable
data class LanHttpRequestParams(
    val method: String = "GET",
    val path: String,
    val headers: Map<String, String> = emptyMap(),
    val body: String? = null,
    val timeoutMs: Long = 8000L
)

@Serializable
data class LanHttpResponseDto(
    val status: Int,
    val statusText: String = "",
    val headers: Map<String, String> = emptyMap(),
    val body: String = ""
)

@Serializable
data class BootLogoRect(
    val left: Double,
    val top: Double,
    val width: Double,
    val height: Double,
    val dpr: Double = 1.0,
    val viewportWidth: Double = 0.0,
    val viewportHeight: Double = 0.0
)

@Serializable
data class BootReadyParams(
    val hasTarget: Boolean = false,
    val targetRect: BootLogoRect? = null,
    val reducedMotion: Boolean = false
)
