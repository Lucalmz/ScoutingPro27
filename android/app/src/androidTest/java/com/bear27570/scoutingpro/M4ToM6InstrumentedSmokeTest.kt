package com.bear27570.scoutingpro

import androidx.core.content.FileProvider
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.bear27570.scoutingpro.storage.UsbCurveDraftEntity
import java.io.File
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class M4ToM6InstrumentedSmokeTest {

    @Test
    fun verifiesFileProviderUpdatesRootRoomV2AndHardwareManagers() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<ScoutingProApp>()

        // 1) Confirm file_paths.xml exposes cacheDir/updates/ on real Android runtime
        val updatesDir = File(app.cacheDir, "updates").apply { mkdirs() }
        val dummyApk = File(updatesDir, "smoke.apk").apply { writeBytes(byteArrayOf(0x50, 0x4B)) }
        try {
            val contentUri = FileProvider.getUriForFile(
                app,
                "${app.packageName}.fileprovider",
                dummyApk
            )
            assertEquals("content", contentUri.scheme)
            assertTrue(
                "Unexpected FileProvider URI: $contentUri",
                contentUri.toString().contains("/updates/smoke.apk")
            )
        } finally {
            dummyApk.delete()
        }

        // 2) Confirm Room v2 usb_curve_drafts table CRUD works on real Android SQLite
        val draftDao = app.database.usbCurveDraftDao()
        val draftId = "smoke_draft_1"
        draftDao.upsert(
            UsbCurveDraftEntity(
                id = draftId,
                batteryId = "bat_smoke",
                profileOrDevice = "virtual:HEALTHY_18A_LOAD",
                samplesJson = "[]",
                createdAtMs = 1000L,
                updatedAtMs = 2000L
            )
        )
        val latest = draftDao.findLatest()
        assertNotNull(latest)
        assertEquals(draftId, latest?.id)
        assertEquals("bat_smoke", latest?.batteryId)
        draftDao.deleteById(draftId)
        assertNull(draftDao.listAll().firstOrNull { it.id == draftId })

        // 3) Confirm M4/M5/M6 lazy singletons initialize cleanly without GMS or hardware
        val nfcStatus = app.batteryNfcManager.getStatus().jsonObject
        assertNotNull(nfcStatus["supported"]?.jsonPrimitive?.content)

        val usbDevices = app.usbInstrumentManager.listDevices()
        assertNotNull(usbDevices)

        val installPerm = app.androidUpdateManager.getInstallPermissionStatus().jsonObject
        assertNotNull(installPerm["allowed"]?.jsonPrimitive?.content)
    }
}
