package com.bear27570.scoutingpro

import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.bear27570.scoutingpro.nearby.GmsNearbyProvider
import com.bear27570.scoutingpro.nearby.NearFieldConfig
import com.bear27570.scoutingpro.nearby.NearFieldConnectionPolicy
import com.bear27570.scoutingpro.nearby.NearFieldMode
import com.bear27570.scoutingpro.nearby.NearFieldRouter
import com.bear27570.scoutingpro.nearby.RadioStateChecker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class GmsDegradationInstrumentedTest {
    private fun hasGmsPackage(pm: PackageManager): Boolean {
        return try {
            pm.getPackageInfo("com.google.android.gms", 0)
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
    }

    @Test
    fun fallsBackToAospEngineWhenGmsIsAbsentOrFossFlavor() {
        val ctx = ApplicationProvider.getApplicationContext<ScoutingProApp>()
        val hasGms = hasGmsPackage(ctx.packageManager)

        if (!hasGms || !BuildConfig.HAS_GMS_NEARBY) {
            assertFalse(
                "Expected GmsNearbyProvider.isGmsAvailable() to be false without GMS or on foss flavor",
                GmsNearbyProvider.isGmsAvailable(ctx)
            )
            assertNull(
                "Expected GmsNearbyProvider.createEngine() to return null without GMS or on foss flavor",
                GmsNearbyProvider.createEngine(ctx, CoroutineScope(SupervisorJob() + Dispatchers.IO))
            )
        }

        val okRadios = object : RadioStateChecker {
            override fun isBluetoothEnabled() = true
            override fun isWifiEnabled() = true
            override fun hasRequiredPermissions() = true
        }
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val router = NearFieldRouter(
            context = ctx,
            scope = scope,
            radioStateChecker = okRadios,
            idleTimeoutMs = 0L
        )
        try {
            val engineId = router.start(
                config = NearFieldConfig(
                    inviteCode = "ABC2345",
                    roomHashHex = "a1b2c3d4e5f60718999999999999999999999999999999999999999999999999",
                    deviceId = "emu_nogms",
                    username = "Scout"
                ),
                requestedMode = NearFieldMode.AUTO,
                isLanConnected = true
            )
            if (!hasGms || !BuildConfig.HAS_GMS_NEARBY) {
                assertEquals("aosp_wifi_direct_ble", engineId)
            }
            assertEquals(NearFieldConnectionPolicy.NON_DISRUPTIVE, router.getCurrentPolicy())
        } finally {
            router.stop()
        }
    }
}
