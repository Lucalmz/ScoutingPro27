package com.bear27570.scoutingpro.usb

import android.app.PendingIntent
import android.os.Build
import com.bear27570.scoutingpro.storage.UsbCurveDraftDao
import com.bear27570.scoutingpro.storage.UsbCurveDraftEntity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class UsbInstrumentManagerTest {
    private class InMemoryDraftDao : UsbCurveDraftDao {
        val list = mutableListOf<UsbCurveDraftEntity>()
        override suspend fun listAll(): List<UsbCurveDraftEntity> = list.toList()
        override suspend fun findLatest(): UsbCurveDraftEntity? = list.lastOrNull()
        override suspend fun upsert(draft: UsbCurveDraftEntity) {
            list.removeAll { it.id == draft.id }
            list.add(draft)
        }
        override suspend fun deleteById(id: String) {
            list.removeAll { it.id == id }
        }
        override suspend fun deleteAll() {
            list.clear()
        }
    }

    @Test
    fun buildsExplicitMutablePendingIntentOnAndroid12Plus() {
        val ctx = RuntimeEnvironment.getApplication()
        val pi = UsbInstrumentManager.buildPermissionPendingIntent(ctx, 42, Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        val shadowPi = shadowOf(pi)
        assertTrue((shadowPi.flags and PendingIntent.FLAG_MUTABLE) != 0)
        assertEquals(ctx.packageName, shadowPi.savedIntent.`package`)
        assertEquals(UsbInstrumentManager.ACTION_USB_PERMISSION, shadowPi.savedIntent.action)
    }

    @Test
    fun rawStreamParserEmitsHexAndPrintableAscii() {
        val parser = RawStreamParser()
        val chunks = parser.feed(byteArrayOf(0x41, 0x0A, 0xFF.toByte(), 0x42), 1234L)
        assertEquals(1, chunks.size)
        val frame = (chunks[0] as ParsedChunk.RawFrame).frame
        assertEquals("41 0A FF 42", frame.hex)
        assertEquals("A..B", frame.ascii)
    }

    @Test
    fun virtualCurveBatchesSamplesAndPersistsDraftInRoomDao() = runTest {
        val ctx = RuntimeEnvironment.getApplication()
        val dao = InMemoryDraftDao()
        val events = mutableListOf<Pair<String, JsonElement>>()

        val mgr = UsbInstrumentManager(
            context = ctx,
            scope = CoroutineScope(Dispatchers.Unconfined),
            draftDao = dao,
            allowVirtualInTest = true,
            flushIntervalMs = 0L
        )
        mgr.setEventSink { ev, payload -> events.add(ev to payload) }

        val started = mgr.injectVirtualProfile(
            profileId = VirtualCurveTransport.PROFILE_HIGH_IR_FALSE_CHARGE,
            intervalMs = 0L,
            batteryId = "bat_sag"
        )
        assertEquals(true, started["started"])
        mgr.flushPendingSamples()

        val sampleEvent = events.firstOrNull { it.first == "usb.samples" }
        assertNotNull(sampleEvent)
        val sampleCount = sampleEvent!!.second.jsonObject["samples"]?.jsonArray?.size ?: 0
        assertTrue("Expected streamed virtual samples, got $sampleCount", sampleCount >= 10)

        val draft = mgr.persistCurrentDraftSync()
        assertNotNull(draft)
        assertEquals("bat_sag", draft!!.batteryId)
        assertEquals(1, dao.list.size)
    }
}
