package com.bear27570.scoutingpro.ui

import com.bear27570.scoutingpro.webview.BootLogoRect
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SplashGeometryTest {

    @Test
    fun computeEffectiveScalePrefersRealWebViewWidthRatioOverDprAndDensity() {
        // Real device scenario: 1080px WebView reporting 390 CSS px (ratio = 2.76923f != dpr 2.75f).
        val ratio = SplashGeometry.computeEffectiveScale(
            webViewWidthPx = 1080,
            viewportWidthCss = 390.0,
            dpr = 2.75,
            displayDensity = 2.625f
        )
        assertEquals(1080f / 390f, ratio, 0.0001f)

        // Fallback to dpr when viewportWidthCss is unavailable.
        val dprFallback = SplashGeometry.computeEffectiveScale(
            webViewWidthPx = 1080,
            viewportWidthCss = 0.0,
            dpr = 3.0,
            displayDensity = 2.625f
        )
        assertEquals(3.0f, dprFallback, 0.0001f)

        // Fallback to displayDensity when both viewportWidthCss and dpr are invalid.
        val densityFallback = SplashGeometry.computeEffectiveScale(
            webViewWidthPx = 0,
            viewportWidthCss = 0.0,
            dpr = 0.0,
            displayDensity = 2.625f
        )
        assertEquals(2.625f, densityFallback, 0.0001f)
    }

    @Test
    fun computeLogoFlightMapsCssRectAndWebViewOffsetToExactPixelTransform() {
        // WebView sits at (0, 96) inside overlay (e.g. inset below status bar).
        // Target CSS rect: left=169, top=200, width=52, height=52 at scale=3.0.
        // Target center px = (0 + (169+26)*3, 96 + (200+26)*3) = (585, 774).
        // Target width px = 52 * 3 = 156.
        // Source logo center = (540, 900), width = 324.
        val flight = SplashGeometry.computeLogoFlight(
            srcCenterX = 540f,
            srcCenterY = 900f,
            srcWidth = 324f,
            webViewLeftInOverlay = 0f,
            webViewTopInOverlay = 96f,
            target = BootLogoRect(
                left = 169.0,
                top = 200.0,
                width = 52.0,
                height = 52.0,
                dpr = 3.0,
                viewportWidth = 390.0,
                viewportHeight = 844.0
            ),
            effectiveScale = 3.0f
        )

        assertEquals(45f, flight.translationX, 0.001f)
        assertEquals(-126f, flight.translationY, 0.001f)
        assertEquals(156f / 324f, flight.scale, 0.001f)
    }

    @Test
    fun computeLogoFlightHandlesTopLeftDashboardBrandLogoOnAutoLogin() {
        // 1080×2400 screen @3.0 density: native 108dp (324px) logo centered at (540, 1080).
        // Dashboard top-left 24dp logo at CSS (left=12, top=46, w=24, h=24) with edge-to-edge WebView (0, 0).
        // Target center px = ((12+12)*3, (46+12)*3) = (72, 174). Target width px = 72.
        val flight = SplashGeometry.computeLogoFlight(
            srcCenterX = 540f,
            srcCenterY = 1080f,
            srcWidth = 324f,
            webViewLeftInOverlay = 0f,
            webViewTopInOverlay = 0f,
            target = BootLogoRect(
                left = 12.0,
                top = 46.0,
                width = 24.0,
                height = 24.0,
                dpr = 3.0,
                viewportWidth = 360.0,
                viewportHeight = 800.0
            ),
            effectiveScale = 3.0f
        )

        assertEquals(-468f, flight.translationX, 0.001f)
        assertEquals(-906f, flight.translationY, 0.001f)
        assertEquals(72f / 324f, flight.scale, 0.001f)
    }

    @Test
    fun isDeepLinkRouteSkipsSplashOnlyForDeepLinks() {
        assertFalse(SplashGeometry.isDeepLinkRoute(null))
        assertFalse(SplashGeometry.isDeepLinkRoute(""))
        assertFalse(SplashGeometry.isDeepLinkRoute("/"))
        assertFalse(SplashGeometry.isDeepLinkRoute("#/"))
        assertFalse(SplashGeometry.isDeepLinkRoute("#/?join=AB12"))
        assertFalse(SplashGeometry.isDeepLinkRoute("#/dashboard"))

        assertTrue(SplashGeometry.isDeepLinkRoute("#/event/42"))
        assertTrue(SplashGeometry.isDeepLinkRoute("/event/1/team/27570"))
        assertTrue(SplashGeometry.isDeepLinkRoute("event/9"))
    }

    @Test
    fun mapWebProgressStaysBoundedAndMonotonic() {
        assertEquals(0.08f, SplashGeometry.mapWebProgress(-10), 0.0001f)
        assertEquals(0.08f, SplashGeometry.mapWebProgress(0), 0.0001f)
        assertEquals(0.40f, SplashGeometry.mapWebProgress(50), 0.0001f)
        assertEquals(0.72f, SplashGeometry.mapWebProgress(100), 0.0001f)
        assertEquals(0.72f, SplashGeometry.mapWebProgress(150), 0.0001f)
    }
}
