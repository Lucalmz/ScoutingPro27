package com.bear27570.scoutingpro.storage

import android.util.Base64
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.util.Locale

data class LocalPhotoStream(
    val contentType: String,
    val contentLength: Long,
    val inputStream: InputStream
)

data class SavedPhotoMeta(
    val relativePath: String,
    val mimeType: String,
    val sizeBytes: Long
)

/**
 * App-private binary file store for pit photos on Android Host.
 * Files live at `{filesDir}/pit_photos/{safeEventId}/{safeKey}.{ext}` and are streamed
 * synchronously to WebView `<img src="/api/events/{eventId}/pit/photos/{key}">` by [AssetLoaderFactory].
 */
class AndroidHostPhotoStore(
    private val baseDir: File
) {
    constructor(filesDir: File, subDir: String = "pit_photos") : this(File(filesDir, subDir))

    private val rootDir: File
        get() = baseDir.canonicalFile

    fun isValidIdentifier(raw: String): Boolean {
        return SAFE_ID_REGEX.matches(raw) && raw != "." && raw != ".."
    }

    private fun resolveEventDir(eventId: String): File {
        require(isValidIdentifier(eventId)) { "Invalid eventId" }
        val root = rootDir
        val dir = File(root, eventId).canonicalFile
        if (dir.parentFile != root) {
            throw SecurityException("Illegal path traversal detected")
        }
        return dir
    }

    private fun resolvePhotoFile(eventId: String, key: String, ext: String): File {
        require(isValidIdentifier(key)) { "Invalid photo key" }
        val eventDir = resolveEventDir(eventId)
        val file = File(eventDir, "$key.$ext").canonicalFile
        if (file.parentFile != eventDir) {
            throw SecurityException("Illegal path traversal detected")
        }
        return file
    }

    fun saveDataUrl(eventId: String, key: String, rawDataUrl: String): SavedPhotoMeta {
        require(isValidIdentifier(eventId)) { "Invalid eventId" }
        require(isValidIdentifier(key)) { "Invalid photo key" }
        val trimmed = rawDataUrl.trim()
        require(trimmed.isNotEmpty()) { "Missing photo data" }

        var mimeType = "image/webp"
        var b64Payload = trimmed
        if (trimmed.startsWith("data:", ignoreCase = true)) {
            val commaIdx = trimmed.indexOf(',')
            require(commaIdx > 5) { "Invalid base64 encoding" }
            val header = trimmed.substring(5, commaIdx)
            val semiIdx = header.indexOf(';')
            val parsedMime = if (semiIdx >= 0) header.substring(0, semiIdx) else header
            if (parsedMime.isNotBlank()) {
                mimeType = parsedMime.trim().lowercase(Locale.ROOT)
            }
            b64Payload = trimmed.substring(commaIdx + 1)
        }

        val bytes = try {
            Base64.decode(b64Payload, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            throw IllegalArgumentException("Invalid base64 encoding")
        }
        if (bytes.isEmpty()) {
            throw IllegalArgumentException("Missing photo data")
        }
        if (bytes.size > MAX_PHOTO_BYTES) {
            throw IllegalArgumentException("Photo exceeds 10 MB limit")
        }

        val ext = extForMime(mimeType)
        val eventDir = resolveEventDir(eventId)
        if (!eventDir.exists() && !eventDir.mkdirs()) {
            throw IllegalStateException("Failed to create photo directory")
        }

        // Clean up any previous file under a different extension for the same key.
        for (candidateExt in SUPPORTED_EXTS) {
            if (candidateExt == ext) continue
            val stale = resolvePhotoFile(eventId, key, candidateExt)
            if (stale.exists()) stale.delete()
        }

        val target = resolvePhotoFile(eventId, key, ext)
        val temp = File(eventDir, ".tmp_${key}_${System.nanoTime()}.$ext")
        try {
            FileOutputStream(temp).use { fos ->
                fos.write(bytes)
                fos.flush()
            }
            if (target.exists() && !target.delete()) {
                // fallback overwrite handled below
            }
            if (!temp.renameTo(target)) {
                temp.copyTo(target, overwrite = true)
                temp.delete()
            }
        } catch (e: Exception) {
            if (temp.exists()) temp.delete()
            throw e
        }

        val relPath = "$eventId/$key.$ext"
        return SavedPhotoMeta(
            relativePath = relPath,
            mimeType = mimeType,
            sizeBytes = bytes.size.toLong()
        )
    }

    /**
     * Synchronous lookup for WebViewAssetLoader's background I/O thread.
     * Supports bare key (`photo1`) or key with extension (`photo1.webp`).
     */
    fun openPhotoStream(eventId: String, rawKey: String): LocalPhotoStream? {
        if (!isValidIdentifier(eventId) || !isValidIdentifier(rawKey)) return null
        val eventDir = try {
            resolveEventDir(eventId)
        } catch (_: Exception) {
            return null
        }
        if (!eventDir.isDirectory) return null

        val directCandidate = File(eventDir, rawKey).canonicalFile
        if (directCandidate.parentFile == eventDir && directCandidate.isFile) {
            val mime = mimeForExt(directCandidate.extension.lowercase(Locale.ROOT))
            return LocalPhotoStream(mime, directCandidate.length(), FileInputStream(directCandidate))
        }

        val baseKey = rawKey.substringBeforeLast('.', rawKey)
        if (!isValidIdentifier(baseKey)) return null
        for (ext in SUPPORTED_EXTS) {
            val candidate = try {
                resolvePhotoFile(eventId, baseKey, ext)
            } catch (_: Exception) {
                continue
            }
            if (candidate.isFile) {
                return LocalPhotoStream(
                    contentType = mimeForExt(ext),
                    contentLength = candidate.length(),
                    inputStream = FileInputStream(candidate)
                )
            }
        }
        return null
    }

    fun deletePhoto(eventId: String, key: String): Boolean {
        if (!isValidIdentifier(eventId) || !isValidIdentifier(key)) return false
        var deleted = false
        for (ext in SUPPORTED_EXTS) {
            val f = try {
                resolvePhotoFile(eventId, key, ext)
            } catch (_: SecurityException) {
                throw SecurityException("Illegal path traversal detected")
            }
            if (f.exists() && f.delete()) {
                deleted = true
            }
        }
        return deleted
    }

    fun deletePhotosForEvent(eventId: String): Boolean {
        if (!isValidIdentifier(eventId)) return false
        val dir = try {
            resolveEventDir(eventId)
        } catch (_: Exception) {
            return false
        }
        return if (dir.exists()) dir.deleteRecursively() else true
    }

    fun computeTotalBytes(): Long {
        val root = baseDir
        if (!root.exists()) return 0L
        return root.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }

    companion object {
        const val MAX_PHOTO_BYTES = 10 * 1024 * 1024 // 10 MB
        private val SAFE_ID_REGEX = Regex("^[A-Za-z0-9._-]{1,128}$")
        private val SUPPORTED_EXTS = listOf("webp", "jpg", "jpeg", "png", "gif")

        fun extForMime(mime: String): String = when (mime.lowercase(Locale.ROOT)) {
            "image/jpeg", "image/jpg" -> "jpg"
            "image/png" -> "png"
            "image/gif" -> "gif"
            else -> "webp"
        }

        fun mimeForExt(ext: String): String = when (ext.lowercase(Locale.ROOT)) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "gif" -> "image/gif"
            else -> "image/webp"
        }
    }
}
