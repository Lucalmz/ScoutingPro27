package com.bear27570.scoutingpro

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import kotlin.math.ceil
import com.bear27570.scoutingpro.keepalive.LockScreenAlertActivity
import com.bear27570.scoutingpro.keepalive.PitAlarmScheduler
import com.bear27570.scoutingpro.keepalive.PitKeepAliveService
import com.bear27570.scoutingpro.storage.SafFileExporter
import com.bear27570.scoutingpro.storage.SaveOrShareParams
import com.bear27570.scoutingpro.ui.NativeSplashOverlay
import com.bear27570.scoutingpro.ui.SplashGeometry
import com.bear27570.scoutingpro.webview.AssetLoaderFactory
import com.bear27570.scoutingpro.webview.BootReadyParams
import com.bear27570.scoutingpro.webview.BridgeHostCallbacks
import com.bear27570.scoutingpro.webview.InsetsPayload
import com.bear27570.scoutingpro.webview.SecureWebBridge
import com.bear27570.scoutingpro.webview.ShellWebChromeClient
import com.bear27570.scoutingpro.webview.ShellWebViewClient
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

class MainActivity : ComponentActivity(), BridgeHostCallbacks {
    private lateinit var rootContainer: FrameLayout
    private var webView: WebView? = null
    private var webBridge: SecureWebBridge? = null
    private var splashOverlay: NativeSplashOverlay? = null
    private var splashDismissed = false
    private val safFileExporter = SafFileExporter()

    private var currentInsets = InsetsPayload(0, 0, 0, 0, 0)
    private var lastHashRoute: String = "#/"
    private var lastBackPressMs: Long = 0L

    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermissionCallback: ((Map<String, Boolean>) -> Unit)? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        if (cb == null) return@registerForActivityResult
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        cb.onReceiveValue(uris)
    }

    private val createDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        safFileExporter.handleCreateDocumentResult(this, uri)
    }

    private val permissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val cb = pendingPermissionCallback
        pendingPermissionCallback = null
        cb?.invoke(results)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Force dark system bars so clock/battery icons remain light on #0B0E10 even when OS uses light mode.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.sp27_bg))
        }
        setContentView(rootContainer)

        setupBackPressedHandler()
        val initialRoute = intent?.getStringExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE)
        val shouldShowNativeSplash = !SplashGeometry.isDeepLinkRoute(initialRoute)
        mountWebView(resolveStartUrlFromIntent(intent), attachSplash = shouldShowNativeSplash)
        handleAlarmIntent(intent)
        (application as ScoutingProApp).batteryNfcManager.handleColdStartIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAlarmIntent(intent)
        (application as ScoutingProApp).batteryNfcManager.handleColdStartIntent(intent)
    }

    private fun resolveStartUrlFromIntent(intent: Intent?): String {
        val route = intent?.getStringExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE)
        if (!route.isNullOrBlank()) {
            val cleanHash = if (route.startsWith("#")) route else "#${if (route.startsWith("/")) route else "/$route"}"
            lastHashRoute = cleanHash
        }
        return "${AssetLoaderFactory.ALLOWED_ORIGIN}/$lastHashRoute"
    }

    private fun handleAlarmIntent(intent: Intent?) {
        val route = intent?.getStringExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE) ?: return
        val alarmId = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_ID).orEmpty()
        val action = intent.getStringExtra(LockScreenAlertActivity.EXTRA_ALARM_ACTION) ?: "open"
        val cleanHash = if (route.startsWith("#")) route else "#${if (route.startsWith("/")) route else "/$route"}"
        lastHashRoute = cleanHash

        webView?.post {
            webView?.evaluateJavascript(
                "window.location.hash = ${Json.encodeToString(String.serializer(), cleanHash)};",
                null
            )
        }
        webBridge?.emitEvent(
            "alarm.actionTapped",
            buildJsonObject {
                put("alarmId", alarmId)
                put("action", action)
                put("deepLinkRoute", route)
            }
        )
        intent.removeExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun mountWebView(initialUrl: String, attachSplash: Boolean = false) {
        val app = application as ScoutingProApp
        val assetLoader = AssetLoaderFactory.create(this, app.lanRelayClient, app.hostPhotoStore)

        val wv = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.sp27_bg))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                mediaPlaybackRequiresUserGesture = false
            }
        }

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        val bridge = SecureWebBridge(
            context = applicationContext,
            scope = lifecycleScope,
            lanRelayClient = app.lanRelayClient,
            alarmScheduler = app.alarmScheduler,
            readinessChecker = app.readinessChecker,
            nearFieldRouter = app.nearFieldRouter,
            safFileExporter = safFileExporter,
            hostCallbacks = this,
            batteryNfcManager = app.batteryNfcManager,
            usbInstrumentManager = app.usbInstrumentManager,
            androidUpdateManager = app.androidUpdateManager,
            hostDbService = app.hostDbService
        )
        bridge.attach(wv)

        wv.webViewClient = ShellWebViewClient(
            context = this,
            assetLoader = assetLoader,
            onRendererCrashed = { _ -> recreateWebViewAfterCrash() },
            onPageFinished = { view ->
                // Initial WindowInsets often fire on about:blank before index.html loads; re-apply once ready.
                applyInsetsToCss(view, currentInsets)
                ViewCompat.requestApplyInsets(view)
                splashOverlay?.setRealProgress(0.88f)
            }
        )

        wv.webChromeClient = ShellWebChromeClient(
            onOpenFileChooser = { chooserIntent, callback ->
                // Always clear any previous dangling callback so <input type="file"> never freezes.
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = callback
                try {
                    fileChooserLauncher.launch(chooserIntent)
                } catch (_: Exception) {
                    pendingFileCallback = null
                    callback.onReceiveValue(null)
                }
            },
            onRequestMediaPermissions = { perms, onResult ->
                requestRuntimePermissions(perms, onResult)
            },
            onProgressChanged = { progress ->
                splashOverlay?.setRealProgress(SplashGeometry.mapWebProgress(progress))
            }
        )

        ViewCompat.setOnApplyWindowInsetsListener(wv) { view, windowInsets ->
            val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
            val bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            // Round up fractional CSS pixels (e.g. 2.75x/3.5x displays) so content never clips 1px under the cutout.
            currentInsets = InsetsPayload(
                top = ceil(bars.top / density).toInt(),
                bottom = ceil(bars.bottom / density).toInt(),
                left = ceil(bars.left / density).toInt(),
                right = ceil(bars.right / density).toInt(),
                imeBottom = ceil(ime.bottom / density).toInt()
            )
            applyInsetsToCss(view as WebView, currentInsets)
            bridge.emitEvent("system.insetsChanged", Json.encodeToJsonElement(currentInsets))
            windowInsets
        }

        rootContainer.removeAllViews()
        rootContainer.addView(wv)
        if (attachSplash && !splashDismissed) {
            val overlay = NativeSplashOverlay(this)
            rootContainer.addView(overlay)
            splashOverlay = overlay
            overlay.startHardTimeout(5_000L) {
                revealWebLogoNow()
                detachSplashOverlay()
            }
        }
        ViewCompat.requestApplyInsets(wv)
        webView = wv
        webBridge = bridge
        setKeepAliveRendererPriority(PitKeepAliveService.isRunning.value)
        wv.loadUrl(initialUrl)
    }

    private fun recreateWebViewAfterCrash() {
        runOnUiThread {
            val old = webView
            old?.url?.let { url ->
                val hashIdx = url.indexOf('#')
                if (hashIdx >= 0) {
                    lastHashRoute = url.substring(hashIdx)
                }
            }
            webBridge?.detach()
            webBridge = null
            webView = null
            old?.let {
                rootContainer.removeView(it)
                it.destroy()
            }
            mountWebView("${AssetLoaderFactory.ALLOWED_ORIGIN}/$lastHashRoute")
        }
    }

    private fun applyInsetsToCss(wv: WebView, insets: InsetsPayload) {
        val js = """
            (function() {
              var s = document.documentElement && document.documentElement.style;
              if (!s) return;
              s.setProperty('--sat', '${insets.top}px');
              s.setProperty('--sab', '${insets.bottom}px');
              s.setProperty('--sal', '${insets.left}px');
              s.setProperty('--sar', '${insets.right}px');
              s.setProperty('--ime-inset-bottom', '${insets.imeBottom}px');
            })();
        """.trimIndent()
        wv.post { wv.evaluateJavascript(js, null) }
    }

    private fun setupBackPressedHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webView
                if (wv == null) {
                    finish()
                    return
                }
                wv.evaluateJavascript(
                    "(function(){ try { return typeof window.__sp27HandleAndroidBack === 'function' ? window.__sp27HandleAndroidBack() : 'root'; } catch(_e) { return 'root'; } })()"
                ) { raw ->
                    val outcome = raw?.trim()?.trim('"') ?: "root"
                    if (outcome == "handled") {
                        return@evaluateJavascript
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastBackPressMs <= 2_000L) {
                        finish()
                    } else {
                        lastBackPressMs = now
                        Toast.makeText(this@MainActivity, R.string.press_back_again, Toast.LENGTH_SHORT).show()
                    }
                }
            }
        })
    }

    override fun onResume() {
        super.onResume()
        (application as ScoutingProApp).batteryNfcManager.onActivityResumed(this)
        webBridge?.emitEvent("system.lifecycle", buildJsonObject { put("state", "resumed") })
    }

    override fun onPause() {
        (application as ScoutingProApp).batteryNfcManager.onActivityPaused(this)
        webBridge?.emitEvent("system.lifecycle", buildJsonObject { put("state", "paused") })
        super.onPause()
    }

    override fun onDestroy() {
        splashOverlay?.cancelAndCleanup()
        splashOverlay = null
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        webBridge?.detach()
        webBridge = null
        PitKeepAliveService.stateListener = null
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    override fun getCurrentInsets(): InsetsPayload = currentInsets

    override fun getActivity(): Activity? = if (!isFinishing && !isDestroyed) this else null

    override fun requestRuntimePermissions(
        permissions: List<String>,
        onResult: (Map<String, Boolean>) -> Unit
    ) {
        val currentMap = linkedMapOf<String, Boolean>()
        val missing = mutableListOf<String>()
        for (p in permissions) {
            val granted = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
            currentMap[p] = granted
            if (!granted) missing.add(p)
        }
        if (missing.isEmpty()) {
            onResult(currentMap)
            return
        }
        runOnUiThread {
            pendingPermissionCallback = { requestedResults ->
                val merged = currentMap.toMutableMap()
                merged.putAll(requestedResults)
                onResult(merged)
            }
            permissionsLauncher.launch(missing.toTypedArray())
        }
    }

    override fun shouldShowPermissionRationale(permission: String): Boolean {
        return ActivityCompat.shouldShowRequestPermissionRationale(this, permission)
    }

    override fun launchSaveDocument(
        params: SaveOrShareParams,
        onComplete: (Boolean, String?) -> Unit
    ) {
        runOnUiThread {
            val intent = safFileExporter.prepareSaveIntent(params, onComplete)
            try {
                createDocumentLauncher.launch(intent)
            } catch (e: Exception) {
                onComplete(false, e.message ?: "Unable to open document picker")
            }
        }
    }

    override fun setKeepAliveRendererPriority(active: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val wv = webView ?: return
        runOnUiThread {
            if (active) {
                wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            } else {
                wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true)
            }
        }
    }

    override fun onWebBootReady(params: BootReadyParams) {
        runOnUiThread {
            val overlay = splashOverlay
            val wv = webView
            if (overlay == null || wv == null || splashDismissed) {
                revealWebLogoNow()
                return@runOnUiThread
            }
            overlay.finishWithHandoff(
                params = params,
                webView = wv,
                onRevealWebLogo = { revealWebLogoNow() },
                onOverlayRemoved = { detachSplashOverlay() }
            )
        }
    }

    private fun revealWebLogoNow() {
        webView?.evaluateJavascript(
            "document.documentElement && document.documentElement.classList.remove('sp27-boot-morphing');",
            null
        )
        webBridge?.emitEvent(
            "system.bootSplashFinished",
            buildJsonObject { put("finished", true) }
        )
    }

    private fun detachSplashOverlay() {
        splashDismissed = true
        splashOverlay = null
    }

    // Exposed helper for androidTest inspection
    internal fun getWebViewForTesting(): WebView? = webView
}
