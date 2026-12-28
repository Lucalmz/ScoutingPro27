package com.bear27570.scoutingpro.webview

import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlinx.serialization.Serializable
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString

@Serializable
data class PairedLanHost(
    val host: String,
    val port: Int,
    val scheme: String = "http"
)

data class PhotoStreamResult(
    val status: Int,
    val contentType: String,
    val inputStream: InputStream
)

class LanRelaySecurityException(message: String) : SecurityException(message)

class LanRelayClient internal constructor(
    baseClient: OkHttpClient?,
    private val hostValidator: (PairedLanHost) -> PairedLanHost
) {
    constructor(baseClient: OkHttpClient? = null) : this(baseClient, Companion::validatePairedLanHost)

    private val client: OkHttpClient = (baseClient?.newBuilder() ?: OkHttpClient.Builder())
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val pairedHostRef = AtomicReference<PairedLanHost?>(null)
    private val activeSockets = ConcurrentHashMap<String, WebSocket>()

    fun setPairedHost(candidate: PairedLanHost): PairedLanHost {
        val validated = hostValidator(candidate)
        val previous = pairedHostRef.getAndSet(validated)
        if (previous != null && previous != validated) {
            closeAllSockets(1000, "Paired host changed")
        }
        return validated
    }

    fun clearPairedHost() {
        pairedHostRef.set(null)
        closeAllSockets(1000, "Paired host cleared")
    }

    fun getPairedHost(): PairedLanHost? = pairedHostRef.get()

    fun executeHttp(params: LanHttpRequestParams): LanHttpResponseDto {
        val paired = pairedHostRef.get()
            ?: throw LanRelaySecurityException("No paired LAN host configured")

        val method = params.method.trim().uppercase()
        if (method !in ALLOWED_HTTP_METHODS) {
            throw LanRelaySecurityException("Unsupported HTTP method: $method")
        }

        val targetUrl = buildValidatedHttpUrl(paired, params.path, hostValidator)
        val callClient = if (params.timeoutMs in 500L..60_000L) {
            client.newBuilder()
                .callTimeout(params.timeoutMs, TimeUnit.MILLISECONDS)
                .build()
        } else {
            client
        }

        val builder = Request.Builder().url(targetUrl)
        var contentType = "application/json; charset=utf-8"
        for ((k, v) in params.headers) {
            val lower = k.trim().lowercase()
            if (lower == "host" || lower == "connection" || lower == "content-length") continue
            if (lower == "content-type" && v.isNotBlank()) contentType = v
            builder.header(k, v)
        }

        val bodyObj = when {
            method == "GET" || method == "HEAD" -> null
            params.body != null -> params.body.toRequestBody(contentType.toMediaTypeOrNull())
            method == "POST" || method == "PUT" || method == "PATCH" -> ByteArray(0).toRequestBody(contentType.toMediaTypeOrNull())
            else -> null
        }
        builder.method(method, bodyObj)

        callClient.newCall(builder.build()).execute().use { res ->
            val headersMap = linkedMapOf<String, String>()
            for (name in res.headers.names()) {
                val lower = name.lowercase()
                if (lower == "content-type" || lower == "x-refreshed-token" || lower == "etag") {
                    headersMap[lower] = res.header(name).orEmpty()
                }
            }
            val bodyStr = res.body.string()
            return LanHttpResponseDto(
                status = res.code,
                statusText = res.message,
                headers = headersMap,
                body = bodyStr
            )
        }
    }

    fun openPhotoStream(path: String): PhotoStreamResult? {
        val paired = pairedHostRef.get() ?: return null
        val targetUrl = buildValidatedHttpUrl(paired, path, hostValidator)
        val req = Request.Builder().url(targetUrl).get().build()
        val res: Response = client.newCall(req).execute()
        val body = res.body
        val contentType = res.header("Content-Type")?.substringBefore(';')?.trim()
            ?.takeIf { it.isNotEmpty() } ?: "application/octet-stream"
        val stream = object : InputStream() {
            private val delegate = body.byteStream()
            override fun read(): Int = delegate.read()
            override fun read(b: ByteArray, off: Int, len: Int): Int = delegate.read(b, off, len)
            override fun close() {
                try {
                    delegate.close()
                } finally {
                    res.close()
                }
            }
        }
        return PhotoStreamResult(
            status = res.code,
            contentType = contentType,
            inputStream = stream
        )
    }

    fun wsOpen(
        socketId: String,
        rawPath: String,
        onEvent: (eventType: String, payload: String?, code: Int?, reason: String?) -> Unit
    ) {
        val paired = pairedHostRef.get()
            ?: throw LanRelaySecurityException("No paired LAN host configured")
        val targetUrl = buildValidatedWsUrl(paired, rawPath, hostValidator)

        activeSockets.remove(socketId)?.close(1000, "Replaced")
        val request = Request.Builder().url(targetUrl).build()
        val ws = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                onEvent("open", null, null, null)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                onEvent("message", text, null, null)
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                onEvent("message", bytes.utf8(), null, null)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, reason)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                activeSockets.remove(socketId, webSocket)
                onEvent("close", null, code, reason)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                activeSockets.remove(socketId, webSocket)
                onEvent("error", t.message ?: "WebSocket failure", null, null)
                onEvent("close", null, 1006, t.message ?: "Abnormal closure")
            }
        })
        activeSockets[socketId] = ws
    }

    fun wsSend(socketId: String, data: String): Boolean {
        val ws = activeSockets[socketId] ?: return false
        return ws.send(data)
    }

    fun wsClose(socketId: String, code: Int = 1000, reason: String = "Client closed") {
        val safeCode = if (code == 1000 || code in 3000..4999) code else 1000
        activeSockets.remove(socketId)?.close(safeCode, reason.take(120))
    }

    fun closeAllSockets(code: Int = 1000, reason: String = "Shutdown") {
        val keys = activeSockets.keys.toList()
        for (k in keys) {
            wsClose(k, code, reason)
        }
    }

    companion object {
        private val ALLOWED_HTTP_METHODS = setOf("GET", "POST", "PUT", "DELETE", "PATCH", "HEAD")

        fun isStrictRfc1918Ipv4(host: String): Boolean {
            val trimmed = host.trim()
            if (trimmed.isEmpty()) return false
            val parts = trimmed.split('.')
            if (parts.size != 4) return false

            val octets = IntArray(4)
            for (i in 0 until 4) {
                val p = parts[i]
                if (p.isEmpty() || p.length > 3) return false
                // Reject octal/leading-zero tricks such as "010.0.0.1"
                if (p.length > 1 && p[0] == '0') return false
                if (!p.all { it in '0'..'9' }) return false
                val v = p.toIntOrNull() ?: return false
                if (v !in 0..255) return false
                octets[i] = v
            }

            val a = octets[0]
            val b = octets[1]
            // 10.0.0.0/8 (includes Android emulator host 10.0.2.2)
            if (a == 10) return true
            // 172.16.0.0/12
            if (a == 172 && b in 16..31) return true
            // 192.168.0.0/16
            if (a == 192 && b == 168) return true
            return false
        }

        fun validatePairedLanHost(candidate: PairedLanHost): PairedLanHost {
            val cleanHost = candidate.host.trim()
            val cleanScheme = candidate.scheme.trim().lowercase()
            if (cleanScheme != "http" && cleanScheme != "https") {
                throw LanRelaySecurityException("Unsupported LAN scheme: ${candidate.scheme}")
            }
            if (candidate.port !in 1..65535) {
                throw LanRelaySecurityException("Invalid LAN port: ${candidate.port}")
            }
            if (!isStrictRfc1918Ipv4(cleanHost)) {
                throw LanRelaySecurityException("Host is not a valid RFC1918 private IPv4 address: $cleanHost")
            }
            return PairedLanHost(host = cleanHost, port = candidate.port, scheme = cleanScheme)
        }

        private fun assertSafeRelativePath(rawPath: String, requiredPrefix: String): String {
            val trimmed = rawPath.trim()
            if (!trimmed.startsWith(requiredPrefix)) {
                throw LanRelaySecurityException("Path must start with $requiredPrefix")
            }
            if (trimmed.contains('@') || trimmed.contains('\\') || trimmed.contains("://") ||
                trimmed.contains('\r') || trimmed.contains('\n') || trimmed.contains('\u0000')
            ) {
                throw LanRelaySecurityException("Illegal characters in relay path")
            }
            return trimmed
        }

        fun buildValidatedHttpUrl(
            paired: PairedLanHost,
            rawPath: String,
            validator: (PairedLanHost) -> PairedLanHost = Companion::validatePairedLanHost
        ): String {
            val safePaired = validator(paired)
            val safePath = assertSafeRelativePath(rawPath, "/api/")
            return "${safePaired.scheme}://${safePaired.host}:${safePaired.port}$safePath"
        }

        fun buildValidatedWsUrl(
            paired: PairedLanHost,
            rawPath: String,
            validator: (PairedLanHost) -> PairedLanHost = Companion::validatePairedLanHost
        ): String {
            val safePaired = validator(paired)
            val safePath = assertSafeRelativePath(rawPath, "/ws/signal/")
            val wsScheme = if (safePaired.scheme == "https") "wss" else "ws"
            return "$wsScheme://${safePaired.host}:${safePaired.port}$safePath"
        }
    }
}
