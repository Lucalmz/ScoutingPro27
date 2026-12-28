package com.bear27570.scoutingpro.keepalive

import android.content.Intent
import android.content.pm.ServiceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PitKeepAliveServiceTest {
    @Test
    fun startsAsConnectedDeviceAndBothOnTimeoutOverloadsStopSelfCleanly() {
        val ctx = RuntimeEnvironment.getApplication()
        val startIntent = Intent(ctx, PitKeepAliveService::class.java).apply {
            action = PitKeepAliveService.ACTION_START
            putExtra(PitKeepAliveService.EXTRA_TITLE, "Pit Standby")
            putExtra(PitKeepAliveService.EXTRA_TEXT, "Ready")
        }

        val controller = Robolectric.buildService(PitKeepAliveService::class.java, startIntent)
            .create()
        val service = controller.get()
        service.onStartCommand(startIntent, 0, 7)

        val shadowService = shadowOf(service)
        assertTrue(shadowService.isLastForegroundNotificationAttached)
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
            service.foregroundServiceType
        )
        assertTrue(PitKeepAliveService.isRunning.value)

        // Android 14 (API 34) timeout overload
        service.onTimeout(7)
        assertTrue(shadowService.isStoppedBySelf)
        assertFalse(PitKeepAliveService.isRunning.value)
        assertTrue(PitKeepAliveService.lastReason.value.contains("api34_timeout"))

        // Android 15+ (API 35/36) timeout overload
        service.onStartCommand(startIntent, 0, 9)
        assertTrue(PitKeepAliveService.isRunning.value)
        service.onTimeout(9, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        assertFalse(PitKeepAliveService.isRunning.value)
        assertTrue(PitKeepAliveService.lastReason.value.contains("fgsType="))
    }
}
