package com.bear27570.scoutingpro.webview

import android.app.Activity
import com.bear27570.scoutingpro.keepalive.PitAlarmScheduler
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import com.bear27570.scoutingpro.nearby.NearFieldRouter
import com.bear27570.scoutingpro.nfc.BatteryNfcManager
import com.bear27570.scoutingpro.storage.AndroidHostDbService
import com.bear27570.scoutingpro.storage.SafFileExporter
import com.bear27570.scoutingpro.storage.SaveOrShareParams
import com.bear27570.scoutingpro.update.AndroidUpdateManager
import com.bear27570.scoutingpro.usb.UsbInstrumentManager
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class SecureWebBridgeTest {
    private fun makeBridge(
        nearFieldRouter: NearFieldRouter = mockk(relaxed = true),
        batteryNfcManager: BatteryNfcManager? = null,
        usbInstrumentManager: UsbInstrumentManager? = null,
        androidUpdateManager: AndroidUpdateManager? = null,
        hostDbService: AndroidHostDbService? = null,
        onBootReady: (BootReadyParams) -> Unit = {}
    ): SecureWebBridge {
        val ctx = RuntimeEnvironment.getApplication()
        val relay = LanRelayClient()
        val scheduler = mockk<PitAlarmScheduler>(relaxed = true)
        val readiness = mockk<ReadinessChecker>(relaxed = true)
        val exporter = mockk<SafFileExporter>(relaxed = true)
        val host = object : BridgeHostCallbacks {
            override fun getCurrentInsets() = InsetsPayload(24, 16, 0, 0, 0)
            override fun getActivity(): Activity? = null
            override fun requestRuntimePermissions(permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit) {
                onResult(permissions.associateWith { true })
            }
            override fun launchSaveDocument(params: SaveOrShareParams, onComplete: (Boolean, String?) -> Unit) {
                onComplete(true, "content://doc")
            }
            override fun setKeepAliveRendererPriority(active: Boolean) = Unit
            override fun onWebBootReady(params: BootReadyParams) = onBootReady(params)
        }
        return SecureWebBridge(
            context = ctx,
            scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined),
            lanRelayClient = relay,
            alarmScheduler = scheduler,
            readinessChecker = readiness,
            nearFieldRouter = nearFieldRouter,
            safFileExporter = exporter,
            hostCallbacks = host,
            batteryNfcManager = batteryNfcManager,
            usbInstrumentManager = usbInstrumentManager,
            androidUpdateManager = androidUpdateManager,
            hostDbService = hostDbService
        )
    }

    @org.junit.Test
    fun enforcesMainFrameAndExactOriginAllowlist() {
        assertTrue(SecureWebBridge.isAuthorizedMessage("https://appassets.androidplatform.net", true))
        assertFalse(SecureWebBridge.isAuthorizedMessage("https://appassets.androidplatform.net", false))
        assertFalse(SecureWebBridge.isAuthorizedMessage("https://evil.example", true))
        assertFalse(SecureWebBridge.isAuthorizedMessage("http://appassets.androidplatform.net", true))
    }

    @org.junit.Test
    fun dispatchesJsonRpcAndReportsUnavailableWhenHardwareManagersUnattached() = runTest {
        val bridge = makeBridge()

        val insetsRes = bridge.handleJsonRpc("""{"id":"1","method":"system.getInsets","params":{}}""")
        assertTrue(insetsRes.ok)
        assertEquals("24", insetsRes.result?.jsonObject?.get("top")?.jsonPrimitive?.content)

        val nfcRes = bridge.handleJsonRpc("""{"id":"2","method":"nfc.armWrite","params":{}}""")
        assertFalse(nfcRes.ok)
        assertEquals("nfc_unavailable", nfcRes.error?.code)

        val usbRes = bridge.handleJsonRpc("""{"id":"3","method":"usb.connect","params":{}}""")
        assertFalse(usbRes.ok)
        assertEquals("usb_unavailable", usbRes.error?.code)

        val updateRes = bridge.handleJsonRpc("""{"id":"4","method":"update.check","params":{}}""")
        assertFalse(updateRes.ok)
        assertEquals("update_unavailable", updateRes.error?.code)

        val hostDbRes = bridge.handleJsonRpc("""{"id":"5","method":"hostDb.getStats","params":{}}""")
        assertFalse(hostDbRes.ok)
        assertEquals("host_db_unavailable", hostDbRes.error?.code)

        for (style in listOf("light", "selection", "medium", "heavy", "success", "warning", "error")) {
            val hapticRes = bridge.handleJsonRpc("""{"id":"h_$style","method":"system.haptic","params":{"style":"$style"}}""")
            assertTrue(hapticRes.ok)
            assertEquals(style, hapticRes.result?.jsonObject?.get("style")?.jsonPrimitive?.content)
        }
    }

    @org.junit.Test
    fun dispatchesLiveM4ToM6HardwareAndUpdateMethodsWhenManagersAttached() = runTest {
        val nfcMgr = mockk<BatteryNfcManager>(relaxed = true)
        every { nfcMgr.getStatus() } returns buildJsonObject {
            put("supported", true)
            put("adapterEnabled", true)
        }
        val usbMgr = mockk<UsbInstrumentManager>(relaxed = true)
        every { usbMgr.setParser("virtual_curve") } returns "virtual_curve"
        val updateMgr = mockk<AndroidUpdateManager>(relaxed = true)
        every { updateMgr.getInstallPermissionStatus() } returns buildJsonObject {
            put("allowed", true)
        }

        val bridge = makeBridge(
            batteryNfcManager = nfcMgr,
            usbInstrumentManager = usbMgr,
            androidUpdateManager = updateMgr
        )

        val nfcRes = bridge.handleJsonRpc("""{"id":"n1","method":"nfc.getStatus","params":{}}""")
        assertTrue(nfcRes.ok)
        assertEquals("true", nfcRes.result?.jsonObject?.get("supported")?.jsonPrimitive?.content)

        val usbRes = bridge.handleJsonRpc("""{"id":"u1","method":"usb.setParser","params":{"parserId":"virtual_curve"}}""")
        assertTrue(usbRes.ok)
        assertEquals("virtual_curve", usbRes.result?.jsonObject?.get("parserId")?.jsonPrimitive?.content)

        val updRes = bridge.handleJsonRpc("""{"id":"up1","method":"update.getInstallPermissionStatus","params":{}}""")
        assertTrue(updRes.ok)
        assertEquals("true", updRes.result?.jsonObject?.get("allowed")?.jsonPrimitive?.content)
    }

    @org.junit.Test
    fun dispatchesHostDbRequestAndStatsWhenAttached() = runTest {
        val dbSvc = mockk<AndroidHostDbService>(relaxed = true)
        io.mockk.coEvery { dbSvc.getStats() } returns buildJsonObject {
            put("dbName", "sp27_host.db")
            put("journalMode", "WAL")
        }
        io.mockk.coEvery { dbSvc.handleRequest(any()) } returns LanHttpResponseDto(
            status = 200,
            statusText = "OK",
            headers = mapOf("Content-Type" to "application/json"),
            body = """{"exists":false}"""
        )

        val bridge = makeBridge(hostDbService = dbSvc)
        val statsRes = bridge.handleJsonRpc("""{"id":"hd1","method":"hostDb.getStats","params":{}}""")
        assertTrue(statsRes.ok)
        assertEquals("sp27_host.db", statsRes.result?.jsonObject?.get("dbName")?.jsonPrimitive?.content)

        val reqRes = bridge.handleJsonRpc(
            """{"id":"hd2","method":"hostDb.request","params":{"method":"GET","path":"/api/user/check?username=a"}}"""
        )
        assertTrue(reqRes.ok)
        assertEquals("200", reqRes.result?.jsonObject?.get("status")?.jsonPrimitive?.content)
    }

    @org.junit.Test
    fun decodesAndDispatchesBinarySp2bFrame() = runTest {
        val router = mockk<NearFieldRouter>(relaxed = true)
        every { router.sendBytes(any(), any(), any(), any()) } returns true
        val bridge = makeBridge(router)

        val payload = byteArrayOf(10, 20, 30, 40)
        val rawFrame = SecureWebBridge.encodeBinaryFrame(
            """{"id":"b1","method":"nearby.sendBytes","payloadType":"sync_package","packetId":"pkt99"}""",
            payload
        )
        val decoded = SecureWebBridge.decodeBinaryFrame(rawFrame)
        assertNotNull(decoded)
        assertArrayEquals(payload, decoded!!.payload)

        val res = bridge.handleBinaryFrame(rawFrame)
        assertTrue(res.ok)
        assertEquals("true", res.result?.jsonObject?.get("sent")?.jsonPrimitive?.content)
        verify(exactly = 1) {
            router.sendBytes(
                null,
                com.bear27570.scoutingpro.nearby.NearFieldPayloadType.SYNC_PACKAGE,
                "pkt99",
                payload
            )
        }
    }

    @org.junit.Test
    fun dispatchesSystemBootReadyWithExactTargetRect() = runTest {
        var captured: BootReadyParams? = null
        val bridge = makeBridge(onBootReady = { captured = it })

        val res = bridge.handleJsonRpc(
            """{"id":"br1","method":"system.bootReady","params":{"hasTarget":true,"reducedMotion":false,"targetRect":{"left":169.0,"top":235.5,"width":52.0,"height":52.0,"dpr":3.0,"viewportWidth":390.0,"viewportHeight":844.0}}}"""
        )
        assertTrue(res.ok)
        assertEquals("true", res.result?.jsonObject?.get("accepted")?.jsonPrimitive?.content)
        val got = requireNotNull(captured)
        assertTrue(got.hasTarget)
        assertFalse(got.reducedMotion)
        assertEquals(169.0, got.targetRect?.left)
        assertEquals(235.5, got.targetRect?.top)
        assertEquals(52.0, got.targetRect?.width)
        assertEquals(390.0, got.targetRect?.viewportWidth)
    }

    @org.junit.Test
    fun reportsPermanentlyDeniedPermissionsAndResolvedSettingsTarget() = runTest {
        val ctx = RuntimeEnvironment.getApplication()
        val readiness = mockk<ReadinessChecker>(relaxed = true)
        every { readiness.openSettingsSafely(any(), "bluetooth") } returns "bluetooth"
        val host = object : BridgeHostCallbacks {
            override fun getCurrentInsets() = InsetsPayload(0, 0, 0, 0, 0)
            override fun getActivity(): Activity? = null
            override fun requestRuntimePermissions(permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit) {
                onResult(mapOf(
                    "android.permission.BLUETOOTH_SCAN" to false,
                    "android.permission.BLUETOOTH_CONNECT" to false
                ))
            }
            override fun shouldShowPermissionRationale(permission: String): Boolean {
                return permission != "android.permission.BLUETOOTH_SCAN"
            }
            override fun launchSaveDocument(params: SaveOrShareParams, onComplete: (Boolean, String?) -> Unit) {
                onComplete(true, null)
            }
            override fun setKeepAliveRendererPriority(active: Boolean) = Unit
        }
        val bridge = SecureWebBridge(
            context = ctx,
            scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined),
            lanRelayClient = LanRelayClient(),
            alarmScheduler = mockk(relaxed = true),
            readinessChecker = readiness,
            nearFieldRouter = mockk(relaxed = true),
            safFileExporter = mockk(relaxed = true),
            hostCallbacks = host
        )

        val permRes = bridge.handleJsonRpc(
            """{"id":"p1","method":"system.requestPermissions","params":{"permissions":["android.permission.BLUETOOTH_SCAN","android.permission.BLUETOOTH_CONNECT"]}}"""
        )
        assertTrue(permRes.ok)
        val permDenied = permRes.result?.jsonObject?.get("permanentlyDenied").toString()
        assertTrue(permDenied.contains("android.permission.BLUETOOTH_SCAN"))
        assertFalse(permDenied.contains("android.permission.BLUETOOTH_CONNECT"))

        val setRes = bridge.handleJsonRpc(
            """{"id":"s1","method":"system.openAppSettings","params":{"target":"bluetooth"}}"""
        )
        assertTrue(setRes.ok)
        assertEquals("bluetooth", setRes.result?.jsonObject?.get("resolvedTarget")?.jsonPrimitive?.content)
    }
}
