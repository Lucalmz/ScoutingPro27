package com.bear27570.scoutingpro.keepalive

import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class ReadinessCheckerTest {
    @Test
    fun classifiesMajorOemManufacturersAndReportsReadiness() {
        assertEquals("xiaomi", ReadinessChecker.classifyOemGuidanceKey("Xiaomi"))
        assertEquals("xiaomi", ReadinessChecker.classifyOemGuidanceKey("Redmi"))
        assertEquals("huawei", ReadinessChecker.classifyOemGuidanceKey("HUAWEI"))
        assertEquals("huawei", ReadinessChecker.classifyOemGuidanceKey("HONOR"))
        assertEquals("oppo", ReadinessChecker.classifyOemGuidanceKey("OnePlus"))
        assertEquals("oppo", ReadinessChecker.classifyOemGuidanceKey("OPPO"))
        assertEquals("vivo", ReadinessChecker.classifyOemGuidanceKey("vivo"))
        assertEquals("samsung", ReadinessChecker.classifyOemGuidanceKey("samsung"))
        assertEquals("generic", ReadinessChecker.classifyOemGuidanceKey("Google"))

        val app = RuntimeEnvironment.getApplication()
        val checker34 = ReadinessChecker(
            context = app,
            manufacturerOverride = "Xiaomi",
            sdkIntOverride = 34
        )
        val status34 = checker34.check()
        assertEquals("xiaomi", status34.oemGuidanceKey)
        assertEquals("Xiaomi", status34.manufacturer)
        assertFalse(status34.locationServiceRequiredForNearby)

        val checker32 = ReadinessChecker(
            context = app,
            manufacturerOverride = "Google",
            sdkIntOverride = 32
        )
        assertTrue(checker32.check().locationServiceRequiredForNearby)

        // API <= 30 requires ACCESS_FINE_LOCATION for BLE scanning instead of unconditionally returning true.
        assertFalse(ReadinessChecker.hasBluetoothPermissions(app, sdkInt = 30))
    }

    @Test
    fun buildsTargetedSettingsIntentsForRadiosLocationAndAppDetails() {
        val app = RuntimeEnvironment.getApplication()
        val checker = ReadinessChecker(context = app, sdkIntOverride = 34)

        assertEquals(Settings.ACTION_BLUETOOTH_SETTINGS, checker.buildSettingsIntent("bluetooth").action)
        assertEquals(Settings.ACTION_WIFI_SETTINGS, checker.buildSettingsIntent("wifi").action)
        assertEquals(Settings.ACTION_LOCATION_SOURCE_SETTINGS, checker.buildSettingsIntent("location").action)
        assertEquals(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            checker.buildSettingsIntent("app_permissions").action
        )
        assertEquals(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            checker.buildSettingsIntent("app_details").action
        )
    }
}
