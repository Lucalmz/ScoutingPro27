package com.bear27570.scoutingpro.keepalive

import org.junit.Assert.assertEquals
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

        val checker = ReadinessChecker(
            context = RuntimeEnvironment.getApplication(),
            manufacturerOverride = "Xiaomi",
            sdkIntOverride = 34
        )
        val status = checker.check()
        assertEquals("xiaomi", status.oemGuidanceKey)
        assertEquals("Xiaomi", status.manufacturer)
    }
}
