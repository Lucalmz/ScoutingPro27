package com.bear27570.scoutingpro.nfc

import android.nfc.NdefMessage
import android.nfc.NfcAdapter
import android.nfc.TagLostException
import android.util.Base64
import com.bear27570.scoutingpro.storage.NfcTagBindingDao
import com.bear27570.scoutingpro.storage.NfcTagBindingEntity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class BatteryNfcManagerTest {
    private class InMemoryBindingDao : NfcTagBindingDao {
        val map = mutableMapOf<String, NfcTagBindingEntity>()
        override suspend fun findByUid(uidHex: String): NfcTagBindingEntity? = map[uidHex]
        override suspend fun upsert(binding: NfcTagBindingEntity) {
            map[binding.tagUidHex] = binding
        }
        override suspend fun deleteByUid(uidHex: String) {
            map.remove(uidHex)
        }
    }

    private class FakeHaptics : NfcFeedbackPlayer {
        val played = mutableListOf<NfcFeedbackTier>()
        override fun play(tier: NfcFeedbackTier) {
            played.add(tier)
        }
    }

    @Test
    fun readerFlagsMustNotIncludeSkipNdefCheck() {
        assertEquals(
            "FLAG_READER_SKIP_NDEF_CHECK breaks Ndef.get(tag) and must NEVER be set",
            0,
            BatteryNfcManager.READER_FLAGS and NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
        )
        assertTrue((BatteryNfcManager.READER_FLAGS and NfcAdapter.FLAG_READER_NFC_A) != 0)
        assertTrue((BatteryNfcManager.READER_FLAGS and NfcAdapter.FLAG_READER_NFC_B) != 0)
    }

    @Test
    fun rejectsWriteWhenTagUidIsBoundToDifferentBattery() = runTest {
        val dao = InMemoryBindingDao()
        dao.upsert(NfcTagBindingEntity("AABBCCDD", "bat_other", "evt_1", 100L))
        val haptics = FakeHaptics()
        val events = mutableListOf<Pair<String, JsonElement>>()

        val mgr = BatteryNfcManager(
            context = RuntimeEnvironment.getApplication(),
            scope = CoroutineScope(Dispatchers.Unconfined),
            bindingDao = dao,
            haptics = haptics,
            retryDelayMs = 0L,
            nfcAdapterProvider = { null }
        )
        mgr.setEventSink { ev, payload -> events.add(ev to payload) }

        val payloadBytes = BatteryNfcCodec.encode(BatteryNfcPayload(batteryId = "bat_new", label = "N1"))
        mgr.armWrite("bat_new", "evt_1", Base64.encodeToString(payloadBytes, Base64.NO_WRAP))

        var writeCalled = false
        val fakeTag = object : NfcTagHandle {
            override val uidHex = "AABBCCDD"
            override fun readNdefMessage(): NdefMessage? = null
            override fun writeNdefMessage(message: NdefMessage) {
                writeCalled = true
            }
            override fun readAfterWrite(): NdefMessage? = null
        }

        mgr.handleTagHandle(fakeTag)
        assertFalse(writeCalled)
        assertEquals(1, events.size)
        assertEquals("nfc.writeResult", events[0].first)
        assertEquals("UID_MISMATCH", events[0].second.jsonObject["errorCode"]?.jsonPrimitive?.content)
        assertEquals(listOf(NfcFeedbackTier.DANGER), haptics.played)
    }

    @Test
    fun retriesTagLostTwiceThenVerifiesReadAfterWrite() = runTest {
        val dao = InMemoryBindingDao()
        val haptics = FakeHaptics()
        val events = mutableListOf<Pair<String, JsonElement>>()
        val mgr = BatteryNfcManager(
            context = RuntimeEnvironment.getApplication(),
            scope = CoroutineScope(Dispatchers.Unconfined),
            bindingDao = dao,
            haptics = haptics,
            retryDelayMs = 0L,
            nfcAdapterProvider = { null }
        )
        mgr.setEventSink { ev, payload -> events.add(ev to payload) }

        val payloadBytes = BatteryNfcCodec.encode(BatteryNfcPayload(batteryId = "bat_ok", label = "OK1"))
        mgr.armWrite("bat_ok", "evt_1", Base64.encodeToString(payloadBytes, Base64.NO_WRAP))

        var attempts = 0
        var written: NdefMessage? = null
        val flakyTag = object : NfcTagHandle {
            override val uidHex = "11223344"
            override fun readNdefMessage(): NdefMessage? = written
            override fun writeNdefMessage(message: NdefMessage) {
                attempts++
                if (attempts < 3) throw TagLostException("RF wobble")
                written = message
            }
            override fun readAfterWrite(): NdefMessage? = written
        }

        mgr.handleTagHandle(flakyTag)
        assertEquals(3, attempts)
        assertEquals("true", events.last().second.jsonObject["ok"]?.jsonPrimitive?.content)
        assertEquals("true", events.last().second.jsonObject["verified"]?.jsonPrimitive?.content)
        assertEquals("bat_ok", dao.findByUid("11223344")?.batteryId)
        assertEquals(listOf(NfcFeedbackTier.HEALTHY), haptics.played)
    }

    @Test
    fun failsWriteWhenReadAfterWriteBytesMismatch() = runTest {
        val dao = InMemoryBindingDao()
        val events = mutableListOf<Pair<String, JsonElement>>()
        val mgr = BatteryNfcManager(
            context = RuntimeEnvironment.getApplication(),
            scope = CoroutineScope(Dispatchers.Unconfined),
            bindingDao = dao,
            haptics = FakeHaptics(),
            retryDelayMs = 0L,
            nfcAdapterProvider = { null }
        )
        mgr.setEventSink { ev, payload -> events.add(ev to payload) }

        val payloadBytes = BatteryNfcCodec.encode(BatteryNfcPayload(batteryId = "bat_bad", label = "B1"))
        val corruptedBytes = payloadBytes.copyOf().also { it[7] = (it[7].toInt() xor 0xFF).toByte() }
        mgr.armWrite("bat_bad", "evt_1", Base64.encodeToString(payloadBytes, Base64.NO_WRAP))

        val corruptTag = object : NfcTagHandle {
            override val uidHex = "99887766"
            override fun readNdefMessage(): NdefMessage? = null
            override fun writeNdefMessage(message: NdefMessage) = Unit
            override fun readAfterWrite(): NdefMessage =
                BatteryNfcManager.buildBatteryNdefMessage(corruptedBytes, "com.bear27570.scoutingpro")
        }

        mgr.handleTagHandle(corruptTag)
        assertEquals("false", events.last().second.jsonObject["ok"]?.jsonPrimitive?.content)
        assertEquals("VERIFY_MISMATCH", events.last().second.jsonObject["errorCode"]?.jsonPrimitive?.content)
        assertEquals(null, dao.findByUid("99887766"))
    }
}
