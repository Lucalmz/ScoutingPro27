package com.bear27570.scoutingpro.webview

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import com.bear27570.scoutingpro.storage.AndroidHostPhotoStore
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

object AssetLoaderFactory {
    const val ALLOWED_HOST = "appassets.androidplatform.net"
    const val ALLOWED_ORIGIN = "https://$ALLOWED_HOST"
    const val ASSET_WEB_ROOT = "web"

    private val PIT_PHOTO_PATH_REGEX = Regex("^/api/events/([^/]+)/pit/photos/([^/]+)$")

    fun isSafeAssetPath(rawPath: String): Boolean {
        if (rawPath.contains('\u0000')) return false
        val lowerRaw = rawPath.lowercase()
        if (lowerRaw.contains("%2e") || lowerRaw.contains("%2f") || lowerRaw.contains("%5c") || lowerRaw.contains("%00")) {
            return false
        }
        if (rawPath.contains('\\') || rawPath.contains("..")) return false
        if (rawPath.any { it.code < 0x20 || it.code == 0x7F }) return false

        val decoded = try {
            URLDecoder.decode(rawPath, StandardCharsets.UTF_8.name())
        } catch (_: IllegalArgumentException) {
            return false
        }
        if (decoded.contains('\u0000') || decoded.contains('\\') || decoded.contains("..")) return false
        if (decoded.any { it.code < 0x20 || it.code == 0x7F }) return false

        val segments = decoded.split('/')
        return segments.none { it == "." || it == ".." }
    }

    fun resolveStrictMime(path: String): String {
        val clean = path.substringBefore('?').substringBefore('#').lowercase()
        val ext = clean.substringAfterLast('.', "")
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs", "cjs" -> "application/javascript"
            "css" -> "text/css"
            "wasm" -> "application/wasm"
            "json", "map" -> "application/json"
            "webmanifest" -> "application/manifest+json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "glb" -> "model/gltf-binary"
            "gltf" -> "model/gltf+json"
            "3mf" -> "model/3mf"
            "stl" -> "model/stl"
            "obj" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    fun resolveTextEncoding(mime: String): String? {
        return when {
            mime.startsWith("text/") -> "utf-8"
            mime == "application/javascript" -> "utf-8"
            mime == "application/json" -> "utf-8"
            mime == "application/manifest+json" -> "utf-8"
            mime == "image/svg+xml" -> "utf-8"
            mime == "model/gltf+json" -> "utf-8"
            else -> null
        }
    }

    fun create(
        context: Context,
        lanRelayClient: LanRelayClient,
        hostPhotoStore: AndroidHostPhotoStore? = null
    ): WebViewAssetLoader {
        val appContext = context.applicationContext
        return WebViewAssetLoader.Builder()
            .setDomain(ALLOWED_HOST)
            .addPathHandler("/") { path ->
                handleAssetOrPhotoRequest(path, lanRelayClient, hostPhotoStore) { rel ->
                    appContext.assets.open("$ASSET_WEB_ROOT/$rel")
                }
            }
            .build()
    }

    fun handleAssetOrPhotoRequest(
        path: String,
        lanRelayClient: LanRelayClient,
        openAsset: (String) -> java.io.InputStream
    ): WebResourceResponse? = handleAssetOrPhotoRequest(path, lanRelayClient, null, openAsset)

    fun handleAssetOrPhotoRequest(
        path: String,
        lanRelayClient: LanRelayClient,
        hostPhotoStore: AndroidHostPhotoStore?,
        openAsset: (String) -> java.io.InputStream
    ): WebResourceResponse? {
        val normalizedPath = if (path.startsWith("/")) path else "/$path"
        if (!isSafeAssetPath(normalizedPath)) {
            return WebResourceResponse(
                "text/plain",
                "utf-8",
                403,
                "Forbidden",
                mapOf("Cache-Control" to "no-store"),
                ByteArrayInputStream("Forbidden path".toByteArray(Charsets.UTF_8))
            )
        }

        // Serve pit photos requested via <img src="/api/events/{id}/pit/photos/{key}">:
        // when paired to a LAN Javalin host proxy over OkHttp; otherwise stream from local Android Host disk store.
        val photoMatch = PIT_PHOTO_PATH_REGEX.matchEntire(normalizedPath)
        if (photoMatch != null) {
            if (lanRelayClient.getPairedHost() != null) {
                return try {
                    val streamResult = lanRelayClient.openPhotoStream(normalizedPath) ?: return null
                    WebResourceResponse(
                        streamResult.contentType,
                        null,
                        streamResult.status,
                        if (streamResult.status in 200..299) "OK" else "Error",
                        mapOf("Cache-Control" to "private, max-age=300"),
                        streamResult.inputStream
                    )
                } catch (_: Exception) {
                    null
                }
            }
            val store = hostPhotoStore ?: return null
            val eventId = photoMatch.groupValues[1]
            val key = photoMatch.groupValues[2]
            val local = store.openPhotoStream(eventId, key) ?: return null
            return WebResourceResponse(
                local.contentType,
                null,
                200,
                "OK",
                mapOf("Cache-Control" to "public, max-age=31536000, immutable"),
                local.inputStream
            )
        }

        val rel = if (normalizedPath == "/" || normalizedPath.isEmpty()) {
            "index.html"
        } else {
            normalizedPath.removePrefix("/")
        }
        return try {
            val mime = resolveStrictMime(rel)
            val encoding = resolveTextEncoding(mime)
            val stream = openAsset(rel)
            WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                mapOf("X-Content-Type-Options" to "nosniff"),
                stream
            )
        } catch (_: IOException) {
            null
        }
    }

    fun isAllowedOrigin(uri: Uri?): Boolean {
        if (uri == null) return false
        return uri.scheme.equals("https", ignoreCase = true) &&
            uri.host.equals(ALLOWED_HOST, ignoreCase = true)
    }
}
