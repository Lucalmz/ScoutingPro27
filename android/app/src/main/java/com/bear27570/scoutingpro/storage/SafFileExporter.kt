package com.bear27570.scoutingpro.storage

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.serialization.Serializable

@Serializable
data class SaveOrShareParams(
    val filename: String,
    val content: String = "",
    val base64Content: String? = null,
    val mimeType: String = "application/json",
    val mode: String = "share"
)

class SafFileExporter {
    private var pendingBytes: ByteArray? = null
    private var pendingResultCallback: ((Boolean, String?) -> Unit)? = null

    fun sanitizeFilename(raw: String): String {
        val cleaned = raw
            .replace(Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fa5]"), "_")
            .replace(Regex("\\.{2,}"), "_")
            .trim('.', '_', ' ')
        return cleaned.ifEmpty { "export.bin" }.take(96)
    }

    fun decodePayloadBytes(params: SaveOrShareParams): ByteArray {
        val b64 = params.base64Content
        return if (!b64.isNullOrEmpty()) {
            Base64.decode(b64, Base64.DEFAULT)
        } else {
            params.content.toByteArray(Charsets.UTF_8)
        }
    }

    fun prepareSaveIntent(params: SaveOrShareParams, onComplete: (Boolean, String?) -> Unit): Intent {
        pendingBytes = decodePayloadBytes(params)
        pendingResultCallback = onComplete
        return Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = params.mimeType.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_TITLE, sanitizeFilename(params.filename))
        }
    }

    fun handleCreateDocumentResult(activity: Activity, uri: Uri?) {
        val bytes = pendingBytes
        val cb = pendingResultCallback
        pendingBytes = null
        pendingResultCallback = null

        if (uri == null || bytes == null) {
            cb?.invoke(false, "cancelled")
            return
        }

        try {
            activity.contentResolver.openOutputStream(uri)?.use { out ->
                out.write(bytes)
                out.flush()
            } ?: run {
                cb?.invoke(false, "Unable to open output stream")
                return
            }
            cb?.invoke(true, uri.toString())
        } catch (e: Exception) {
            cb?.invoke(false, e.message ?: "Write failed")
        }
    }

    fun shareViaFileProvider(activity: Activity, params: SaveOrShareParams): String {
        val exportsDir = File(activity.cacheDir, "exports").apply { mkdirs() }
        val targetFile = File(exportsDir, sanitizeFilename(params.filename))
        targetFile.writeBytes(decodePayloadBytes(params))

        val authority = "${activity.packageName}.fileprovider"
        val contentUri = FileProvider.getUriForFile(activity, authority, targetFile)

        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = params.mimeType.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_STREAM, contentUri)
            putExtra(Intent.EXTRA_SUBJECT, targetFile.name)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, targetFile.name)
        activity.startActivity(chooser)
        return contentUri.toString()
    }
}
