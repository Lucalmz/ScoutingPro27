package com.bear27570.scoutingpro.webview

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat

class ShellWebViewClient(
    private val context: Context,
    private val assetLoader: WebViewAssetLoader,
    private val onRendererCrashed: (didCrash: Boolean) -> Unit,
    private val onPageFinished: (WebView) -> Unit = {}
) : WebViewClientCompat() {

    override fun onPageFinished(view: WebView, url: String?) {
        super.onPageFinished(view, url)
        onPageFinished(view)
    }

    override fun shouldInterceptRequest(
        view: WebView,
        request: WebResourceRequest
    ): WebResourceResponse? {
        return assetLoader.shouldInterceptRequest(request.url)
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val uri = request.url ?: return true
        // Keep main shell navigation strictly locked to https://appassets.androidplatform.net
        if (AssetLoaderFactory.isAllowedOrigin(uri)) {
            return false
        }
        // Only hand https links to the external browser; block http/file/javascript navigations.
        if (uri.scheme.equals("https", ignoreCase = true)) {
            try {
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
            } catch (_: Exception) {
            }
        }
        return true
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        // Returning true prevents the whole Android process from terminating; MainActivity recreates WebView.
        onRendererCrashed(detail.didCrash())
        return true
    }
}

class ShellWebChromeClient(
    private val onOpenFileChooser: (intent: Intent, callback: ValueCallback<Array<Uri>>) -> Unit,
    private val onRequestMediaPermissions: (permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit) -> Unit,
    private val onProgressChanged: (Int) -> Unit = {}
) : WebChromeClient() {

    override fun onProgressChanged(view: WebView?, newProgress: Int) {
        super.onProgressChanged(view, newProgress)
        onProgressChanged(newProgress)
    }

    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams
    ): Boolean {
        val intent = try {
            fileChooserParams.createIntent()
        } catch (_: Exception) {
            filePathCallback.onReceiveValue(null)
            return true
        }
        onOpenFileChooser(intent, filePathCallback)
        return true
    }

    override fun onPermissionRequest(request: PermissionRequest) {
        val originStr = request.origin?.toString().orEmpty().trimEnd('/')
        if (originStr != AssetLoaderFactory.ALLOWED_ORIGIN) {
            request.deny()
            return
        }

        val neededAndroidPerms = mutableListOf<String>()
        val requestedResources = request.resources ?: emptyArray()
        for (res in requestedResources) {
            when (res) {
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> neededAndroidPerms.add(Manifest.permission.CAMERA)
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
            }
        }

        if (neededAndroidPerms.isEmpty()) {
            request.deny()
            return
        }

        onRequestMediaPermissions(neededAndroidPerms.distinct()) { grantMap ->
            val grantedResources = requestedResources.filter { res ->
                when (res) {
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> grantMap[Manifest.permission.CAMERA] == true
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> grantMap[Manifest.permission.RECORD_AUDIO] == true
                    else -> false
                }
            }.toTypedArray()

            if (grantedResources.isNotEmpty()) {
                request.grant(grantedResources)
            } else {
                request.deny()
            }
        }
    }
}
