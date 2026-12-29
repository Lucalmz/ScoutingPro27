package com.bear27570.scoutingpro.ui

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.AccelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.view.animation.PathInterpolator
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import com.bear27570.scoutingpro.R
import com.bear27570.scoutingpro.webview.BootLogoRect
import com.bear27570.scoutingpro.webview.BootReadyParams
import com.bear27570.scoutingpro.webview.NativeHaptics
import kotlin.math.max
import kotlin.math.min

/**
 * Pure geometry and progress mapping helpers for NativeSplashOverlay.
 * Extracted for exact JVM unit testing of the 0px WebView-to-native handoff math.
 */
object SplashGeometry {
    data class LogoFlightTransform(
        val translationX: Float,
        val translationY: Float,
        val scale: Float
    )

    /**
     * Computes the exact CSS-px -> physical-px ratio for a WebView viewport.
     * Prefers `webViewWidthPx / viewportWidthCss` because it reflects the actual rendered
     * WebView width regardless of system font scaling or fractional DPI rounding.
     */
    fun computeEffectiveScale(
        webViewWidthPx: Int,
        viewportWidthCss: Double,
        dpr: Double,
        displayDensity: Float
    ): Float {
        if (webViewWidthPx > 0 && viewportWidthCss > 0.0 && viewportWidthCss.isFinite()) {
            val ratio = (webViewWidthPx.toDouble() / viewportWidthCss).toFloat()
            if (ratio > 0f && ratio.isFinite()) return ratio
        }
        if (dpr > 0.0 && dpr.isFinite()) {
            return dpr.toFloat()
        }
        return if (displayDensity > 0f && displayDensity.isFinite()) displayDensity else 1f
    }

    /**
     * Computes the exact translation and uniform scale required to move the native splash
     * logo onto the WebView `.login-brand-logo` rect with 0px deviation.
     */
    fun computeLogoFlight(
        srcCenterX: Float,
        srcCenterY: Float,
        srcWidth: Float,
        webViewLeftInOverlay: Float,
        webViewTopInOverlay: Float,
        target: BootLogoRect,
        effectiveScale: Float
    ): LogoFlightTransform {
        val safeSrcWidth = if (srcWidth > 0f) srcWidth else 1f
        val safeScale = if (effectiveScale > 0f) effectiveScale else 1f
        val targetCenterX =
            webViewLeftInOverlay + ((target.left + target.width / 2.0) * safeScale).toFloat()
        val targetCenterY =
            webViewTopInOverlay + ((target.top + target.height / 2.0) * safeScale).toFloat()
        val targetWidthPx = (target.width * safeScale).toFloat()
        return LogoFlightTransform(
            translationX = targetCenterX - srcCenterX,
            translationY = targetCenterY - srcCenterY,
            scale = max(0.05f, targetWidthPx / safeSrcWidth)
        )
    }

    /**
     * Returns true when a cold-start route targets a deep link (e.g. alarm notification
     * `#/event/42`) that must render immediately without being covered by the splash overlay.
     */
    fun isDeepLinkRoute(route: String?): Boolean {
        if (route.isNullOrBlank()) return false
        val withoutHash = route.trim().removePrefix("#")
        val path = withoutHash.substringBefore('?').trim()
        return path.isNotEmpty() && path != "/" && path != "/dashboard"
    }

    /**
     * Maps WebChromeClient.onProgressChanged (0..100) onto the [0.08, 0.72] band so
     * onPageFinished (0.88) and Vue system.bootReady (1.0) remain visibly monotonic.
     */
    fun mapWebProgress(rawProgress: Int): Float {
        val clamped = rawProgress.coerceIn(0, 100) / 100f
        return 0.08f + clamped * 0.64f
    }
}

/**
 * Full-screen native splash overlay mounted directly above the WebView on cold start.
 * Renders statically (no typewriter or artificial delay), tracks real WebView boot progress,
 * then sweeps green across "ScoutingPro 27", drops the lower elements, and flies the SP27 logo
 * onto the exact pixel rect reported by LoginView's `.login-brand-logo`.
 */
class NativeSplashOverlay(context: Context) : FrameLayout(context) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val backdropView: View
    private val contentColumn: LinearLayout
    private val logoView: ImageView
    private val wordmarkContainer: FrameLayout
    private val wordmarkGreenOverlay: GreenSweepTextView
    private val bylineView: TextView
    private val teamLogoView: ImageView
    private val progressContainer: FrameLayout
    private val progressFillView: View

    private var currentProgress = 0.08f
    private var progressAnimator: ValueAnimator? = null
    private var sweepAnimator: ValueAnimator? = null
    private var hardTimeoutRunnable: Runnable? = null
    private var visualStateFallbackRunnable: Runnable? = null
    private val pendingRunnables = mutableListOf<Runnable>()
    private var handoffStarted = false
    private var cleanedUp = false

    init {
        layoutParams = LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        // Why: Block accidental taps on the WebView while the splash covers the screen;
        // released as soon as the exit transition begins.
        isClickable = true
        isFocusable = true
        clipChildren = false
        clipToPadding = false
        setBackgroundColor(Color.TRANSPARENT)

        val bgColor = ContextCompat.getColor(context, R.color.sp27_bg)
        val signalGreen = ContextCompat.getColor(context, R.color.sp27_green)
        val textColor = ContextCompat.getColor(context, R.color.sp27_text)
        val mutedColor = ContextCompat.getColor(context, R.color.sp27_muted)

        // Separate backdrop layer so the background fades away to reveal LoginView
        // while the flying SP27 logo stays completely opaque at alpha 1.
        backdropView = View(context).apply {
            layoutParams = LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            background = GradientDrawable().apply {
                gradientType = GradientDrawable.RADIAL_GRADIENT
                colors = intArrayOf(
                    Color.argb(14, 0x39, 0xFF, 0x14),
                    Color.TRANSPARENT
                )
                gradientRadius = dp(320f)
                setGradientCenter(0.5f, 0.42f)
            }.let { radial ->
                android.graphics.drawable.LayerDrawable(
                    arrayOf(
                        android.graphics.drawable.ColorDrawable(bgColor),
                        radial
                    )
                )
            }
        }
        addView(backdropView)

        val screenH = resources.displayMetrics.heightPixels
        contentColumn = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            clipChildren = false
            clipToPadding = false
            setPadding(dpInt(24f), dpInt(24f), dpInt(24f), (screenH * 0.10f).toInt())
            layoutParams = LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        addView(contentColumn)

        val logoSizePx = dpInt(108f)
        logoView = ImageView(context).apply {
            setImageResource(R.drawable.sp27_splash_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(logoSizePx, logoSizePx)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        contentColumn.addView(logoView)

        val orbitronTypeface = loadOrbitronTypeface(context)

        wordmarkContainer = FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpInt(18f)
            }
        }
        val wordmarkBase = TextView(context).apply {
            text = WORDMARK_TEXT
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 25f)
            typeface = orbitronTypeface
            setTextColor(textColor)
            letterSpacing = 0.04f
            includeFontPadding = false
            gravity = Gravity.CENTER
            layoutParams = LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        wordmarkGreenOverlay = GreenSweepTextView(context).apply {
            text = WORDMARK_TEXT
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 25f)
            typeface = orbitronTypeface
            setTextColor(signalGreen)
            letterSpacing = 0.04f
            includeFontPadding = false
            gravity = Gravity.CENTER
            layoutParams = LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        wordmarkContainer.addView(wordmarkBase)
        wordmarkContainer.addView(wordmarkGreenOverlay)
        contentColumn.addView(wordmarkContainer)

        bylineView = TextView(context).apply {
            text = BYLINE_TEXT
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
            setTextColor(mutedColor)
            letterSpacing = 0.06f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dpInt(8f)
            }
        }
        contentColumn.addView(bylineView)

        teamLogoView = ImageView(context).apply {
            setImageResource(R.drawable.sp27_splash_team_bear)
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dpInt(76f)
            ).apply {
                topMargin = dpInt(22f)
            }
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        contentColumn.addView(teamLogoView)

        val trackHeightPx = dpInt(2.5f).coerceAtLeast(3)
        progressContainer = FrameLayout(context).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = trackHeightPx / 2f
                setColor(Color.parseColor("#1B2126"))
            }
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(
                dpInt(168f),
                trackHeightPx
            ).apply {
                topMargin = dpInt(32f)
            }
        }
        progressFillView = View(context).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = trackHeightPx / 2f
                setColor(signalGreen)
            }
            pivotX = 0f
            scaleX = currentProgress
            layoutParams = LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        progressContainer.addView(progressFillView)
        contentColumn.addView(progressContainer)
    }

    fun setRealProgress(fraction: Float, durationMs: Long = 180L) {
        if (cleanedUp) return
        val clamped = min(1f, max(currentProgress, fraction))
        if (clamped <= currentProgress && durationMs >= 180L) return
        currentProgress = clamped
        progressAnimator?.cancel()
        val startScale = progressFillView.scaleX
        progressAnimator = ValueAnimator.ofFloat(startScale, clamped).apply {
            duration = durationMs
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                progressFillView.scaleX = anim.animatedValue as Float
            }
            start()
        }
    }

    fun startHardTimeout(timeoutMs: Long = 5_000L, onForceFinish: () -> Unit) {
        cancelHardTimeout()
        val r = Runnable {
            if (handoffStarted || cleanedUp) return@Runnable
            handoffStarted = true
            releaseInput()
            animate()
                .alpha(0f)
                .setDuration(260L)
                .setInterpolator(DecelerateInterpolator())
                .withEndAction {
                    onForceFinish()
                    detachFromParent()
                }
                .start()
        }
        hardTimeoutRunnable = r
        mainHandler.postDelayed(r, timeoutMs)
    }

    fun finishWithHandoff(
        params: BootReadyParams,
        webView: WebView,
        onRevealWebLogo: () -> Unit,
        onOverlayRemoved: () -> Unit
    ) {
        if (handoffStarted || cleanedUp) return
        handoffStarted = true
        cancelHardTimeout()
        setRealProgress(1f, durationMs = 110L)

        val systemAnimScale = try {
            Settings.Global.getFloat(
                context.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE,
                1f
            )
        } catch (_: Exception) {
            1f
        }
        val reduced = params.reducedMotion || systemAnimScale == 0f
        if (reduced) {
            releaseInput()
            onRevealWebLogo()
            removeAfterWebVisualCommit(webView, onOverlayRemoved)
            return
        }

        val target = params.targetRect
        val canFlyToTarget =
            params.hasTarget &&
                target != null &&
                target.width > 0.0 &&
                target.height > 0.0 &&
                logoView.width > 0 &&
                webView.width > 0

        if (!canFlyToTarget) {
            releaseInput()
            onRevealWebLogo()
            animate()
                .alpha(0f)
                .setDuration(260L)
                .setInterpolator(DecelerateInterpolator())
                .withEndAction {
                    onOverlayRemoved()
                    detachFromParent()
                }
                .start()
            return
        }

        // Phase 1 (t=0ms): Green clip-rect sweep across "ScoutingPro 27" + subtle pulse (no outer glow).
        NativeHaptics.play(context, "success")
        sweepAnimator?.cancel()
        sweepAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 200L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                wordmarkGreenOverlay.sweepProgress = anim.animatedValue as Float
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (cleanedUp) return
                    wordmarkGreenOverlay.animate()
                        .alpha(0.55f)
                        .setDuration(100L)
                        .withEndAction {
                            if (!cleanedUp) {
                                wordmarkGreenOverlay.animate().alpha(1f).setDuration(100L).start()
                            }
                        }
                        .start()
                }
            })
            start()
        }

        // Phase 2 (t=220ms): Staggered gravity drop of wordmark, byline, team logo, and progress bar.
        val dropViews = listOf(
            wordmarkContainer to -2.5f,
            bylineView to 1.5f,
            teamLogoView to -1.5f,
            progressContainer to 1.0f
        )
        postDelayedManaged(220L) {
            val dropDistance = dp(56f)
            val accel = AccelerateInterpolator(1.6f)
            dropViews.forEachIndexed { idx, (view, deg) ->
                postDelayedManaged(idx * 35L) {
                    view.setLayerType(LAYER_TYPE_HARDWARE, null)
                    val anim = ValueAnimator.ofFloat(0f, 1f).apply {
                        duration = 260L
                        interpolator = accel
                        addUpdateListener { va ->
                            val t = va.animatedValue as Float
                            view.translationY = dropDistance * t
                            view.rotation = deg * t
                            // Fade to zero by 55% so nothing overlaps LoginView when backdrop fades out.
                            view.alpha = (1f - t / 0.55f).coerceIn(0f, 1f)
                        }
                        addListener(object : AnimatorListenerAdapter() {
                            override fun onAnimationEnd(animation: Animator) {
                                view.alpha = 0f
                                view.setLayerType(LAYER_TYPE_NONE, null)
                            }
                        })
                    }
                    anim.start()
                }
            }
        }

        // Phase 3 (t=360ms): Fade backdrop after lower elements have cleared, while flying
        // the native SP27 logo onto the exact WebView pixel rect.
        postDelayedManaged(360L) {
            releaseInput()

            val logoLoc = IntArray(2)
            val wvLoc = IntArray(2)
            logoView.getLocationInWindow(logoLoc)
            webView.getLocationInWindow(wvLoc)

            val srcCenterX = logoLoc[0] + logoView.width / 2f
            val srcCenterY = logoLoc[1] + logoView.height / 2f
            val effectiveScale = SplashGeometry.computeEffectiveScale(
                webViewWidthPx = webView.width,
                viewportWidthCss = target.viewportWidth,
                dpr = target.dpr,
                displayDensity = resources.displayMetrics.density
            )
            val flight = SplashGeometry.computeLogoFlight(
                srcCenterX = srcCenterX,
                srcCenterY = srcCenterY,
                srcWidth = logoView.width.toFloat(),
                webViewLeftInOverlay = wvLoc[0].toFloat(),
                webViewTopInOverlay = wvLoc[1].toFloat(),
                target = target,
                effectiveScale = effectiveScale
            )

            backdropView.animate()
                .alpha(0f)
                .setStartDelay(80L)
                .setDuration(320L)
                .setInterpolator(DecelerateInterpolator())
                .start()

            logoView.pivotX = logoView.width / 2f
            logoView.pivotY = logoView.height / 2f
            logoView.animate()
                .translationX(flight.translationX)
                .translationY(flight.translationY)
                .scaleX(flight.scale)
                .scaleY(flight.scale)
                .setDuration(460L)
                .setInterpolator(PathInterpolator(0.22f, 1f, 0.36f, 1f))
                .withEndAction {
                    if (cleanedUp) return@withEndAction
                    onRevealWebLogo()
                    removeAfterWebVisualCommit(webView, onOverlayRemoved)
                }
                .start()
        }
    }

    /**
     * Waits for the WebView compositor to commit the frame showing `.login-brand-logo`
     * before removing the native overlay, preventing any 1-frame empty logo blink.
     */
    private fun removeAfterWebVisualCommit(webView: WebView, onOverlayRemoved: () -> Unit) {
        var settled = false
        val settle = {
            if (!settled && !cleanedUp) {
                settled = true
                visualStateFallbackRunnable?.let { mainHandler.removeCallbacks(it) }
                visualStateFallbackRunnable = null
                onOverlayRemoved()
                detachFromParent()
            }
        }
        val fallback = Runnable { settle() }
        visualStateFallbackRunnable = fallback
        mainHandler.postDelayed(fallback, 160L)

        try {
            webView.postVisualStateCallback(
                System.nanoTime(),
                object : WebView.VisualStateCallback() {
                    override fun onComplete(requestId: Long) {
                        mainHandler.post { settle() }
                    }
                }
            )
        } catch (_: Exception) {
            mainHandler.post { settle() }
        }
    }

    private fun releaseInput() {
        isClickable = false
        isFocusable = false
    }

    private fun cancelHardTimeout() {
        hardTimeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        hardTimeoutRunnable = null
    }

    private fun postDelayedManaged(delayMs: Long, block: () -> Unit) {
        val r = Runnable {
            if (!cleanedUp) block()
        }
        pendingRunnables.add(r)
        mainHandler.postDelayed(r, delayMs)
    }

    private fun detachFromParent() {
        cancelAndCleanup()
        (parent as? ViewGroup)?.removeView(this)
    }

    fun cancelAndCleanup() {
        if (cleanedUp) return
        cleanedUp = true
        cancelHardTimeout()
        visualStateFallbackRunnable?.let { mainHandler.removeCallbacks(it) }
        visualStateFallbackRunnable = null
        for (r in pendingRunnables) {
            mainHandler.removeCallbacks(r)
        }
        pendingRunnables.clear()
        progressAnimator?.cancel()
        progressAnimator = null
        sweepAnimator?.cancel()
        sweepAnimator = null
        animate().cancel()
        backdropView.animate().cancel()
        logoView.animate().cancel()
        wordmarkGreenOverlay.animate().cancel()
    }

    private fun dp(value: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics)

    private fun dpInt(value: Float): Int = dp(value).toInt()

    private fun loadOrbitronTypeface(context: Context): Typeface {
        return try {
            val tf = ResourcesCompat.getFont(context, R.font.orbitron_variable)
            if (tf != null) Typeface.create(tf, Typeface.BOLD) else Typeface.DEFAULT_BOLD
        } catch (_: Exception) {
            Typeface.DEFAULT_BOLD
        }
    }

    private class GreenSweepTextView(context: Context) : TextView(context) {
        var sweepProgress: Float = 0f
            set(value) {
                field = value.coerceIn(0f, 1f)
                invalidate()
            }

        override fun onDraw(canvas: Canvas) {
            if (sweepProgress <= 0f) return
            val saveCount = canvas.save()
            canvas.clipRect(0f, 0f, width * sweepProgress, height.toFloat())
            super.onDraw(canvas)
            canvas.restoreToCount(saveCount)
        }
    }

    companion object {
        const val WORDMARK_TEXT = "ScoutingPro 27"
        const val BYLINE_TEXT = "developed by 27570 B.E.A.R."
    }
}
