package com.bear27570.scoutingpro.nearby

import com.bear27570.scoutingpro.nearby.aosp.AospBleBeaconCodec
import com.bear27570.scoutingpro.nearby.aosp.BleBeaconPayload
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private class FakeEngine(override val engineId: String) : NearFieldEngine {
    var lastPolicy: NearFieldConnectionPolicy? = null
    var lastCallback: NearFieldCallback? = null
    var stopped = false

    override fun start(config: NearFieldConfig, policy: NearFieldConnectionPolicy, callback: NearFieldCallback) {
        lastPolicy = policy
        lastCallback = callback
        stopped = false
    }

    override fun stop() {
        stopped = true
    }

    override fun updateConnectionPolicy(policy: NearFieldConnectionPolicy) {
        lastPolicy = policy
    }

    override fun acceptPeer(endpointId: String) = Unit
    override fun rejectPeer(endpointId: String) = Unit
    override fun sendBytes(endpointId: String?, frameBytes: ByteArray): Boolean = true
    override fun sendFile(endpointId: String?, filePath: String, metaJson: String): Boolean = true
}

@RunWith(RobolectricTestRunner::class)
class NearFieldRouterTest {
    private val roomHex = "a1b2c3d4e5f60718999999999999999999999999999999999999999999999999"
    private val otherRoomHex = "ffffffffffffffff000000000000000000000000000000000000000000000000"

    private val okRadios = object : RadioStateChecker {
        override fun isBluetoothEnabled() = true
        override fun isWifiEnabled() = true
        override fun hasRequiredPermissions() = true
    }

    @Test
    fun frameCodecRoundTripsCleanlyAndRejectsCorruptedFrames() {
        val prefix = NearFieldFrameCodec.roomHashPrefixFromHex(roomHex)
        val payload = "hello-ftc".toByteArray(Charsets.UTF_8)
        val encoded = NearFieldFrameCodec.encode(
            NearFieldFrame(NearFieldPayloadType.SYNC_PACKAGE, prefix, "pkt_001", payload)
        )
        val decoded = NearFieldFrameCodec.decode(encoded)
        assertNotNull(decoded)
        assertEquals(NearFieldPayloadType.SYNC_PACKAGE, decoded!!.payloadType)
        assertEquals("pkt_001", decoded.packetId)
        assertArrayEquals(prefix, decoded.roomHashPrefix)
        assertArrayEquals(payload, decoded.payload)

        val corrupted = encoded.copyOf()
        corrupted[0] = 'X'.code.toByte()
        assertNull(NearFieldFrameCodec.decode(corrupted))
        assertNull(NearFieldFrameCodec.decode(encoded.copyOf(10)))
    }

    @Test
    fun bleBeaconEncodesAndDecodesWithin24Bytes() {
        val prefix = NearFieldFrameCodec.roomHashPrefixFromHex(roomHex)
        val encoded = AospBleBeaconCodec.encode(BleBeaconPayload(prefix, 0x12345678, 0x01, 45678))
        assertTrue(encoded.size <= AospBleBeaconCodec.MAX_BEACON_BYTES)
        val decoded = AospBleBeaconCodec.decode(encoded)
        assertNotNull(decoded)
        assertArrayEquals(prefix, decoded!!.roomHashPrefix)
        assertEquals(45678, decoded.tcpPort)
    }

    @Test
    fun routerFallsBackToAospWhenGmsUnavailableAndFiltersAndDedupes() {
        val gmsEngine = FakeEngine("google_nearby")
        val aospEngine = FakeEngine("aosp_wifi_direct_ble")
        val events = mutableListOf<Pair<String, JsonObject>>()

        val router = NearFieldRouter(
            context = io.mockk.mockk(relaxed = true),
            scope = CoroutineScope(Dispatchers.Unconfined),
            gmsAvailableProvider = { false },
            gmsEngineFactory = { gmsEngine },
            aospEngineFactory = { aospEngine },
            radioStateChecker = okRadios,
            idleTimeoutMs = 0L
        )
        router.setEventSink { e, p -> events.add(e to p) }

        val cfg = NearFieldConfig("ABC2345", roomHex, "dev1", "Alice")
        val chosen = router.start(cfg, NearFieldMode.AUTO, isLanConnected = true)
        assertEquals("aosp_wifi_direct_ble", chosen)
        assertEquals(NearFieldConnectionPolicy.NON_DISRUPTIVE, aospEngine.lastPolicy)

        router.setLanHostConnected(false)
        assertEquals(NearFieldConnectionPolicy.BALANCED, aospEngine.lastPolicy)

        // Foreign roomHash packet MUST be dropped
        val foreignFrame = NearFieldFrameCodec.encode(
            NearFieldFrame(
                NearFieldPayloadType.CRDT_DELTA,
                NearFieldFrameCodec.roomHashPrefixFromHex(otherRoomHex),
                "foreign_pkt",
                "{}".toByteArray()
            )
        )
        aospEngine.lastCallback!!.onRawBytesReceived("peer1", foreignFrame)
        assertFalse(events.any { it.first == "nearby.payloadReceived" })

        // Valid packet accepted once, duplicate packetId dropped
        val validFrame = NearFieldFrameCodec.encode(
            NearFieldFrame(
                NearFieldPayloadType.CRDT_DELTA,
                NearFieldFrameCodec.roomHashPrefixFromHex(roomHex),
                "dup_pkt_1",
                "{}".toByteArray()
            )
        )
        aospEngine.lastCallback!!.onRawBytesReceived("peer1", validFrame)
        aospEngine.lastCallback!!.onRawBytesReceived("peer1", validFrame)
        val received = events.filter { it.first == "nearby.payloadReceived" }
        assertEquals(1, received.size)
        assertEquals("dup_pkt_1", received.first().second["packetId"]?.jsonPrimitive?.content)

        router.stop()
        assertTrue(aospEngine.stopped)
    }

    @Test
    fun routerUsesGmsInAutoModeAndForcesAospInCompatMode() {
        val gmsEngine = FakeEngine("google_nearby")
        val aospEngine = FakeEngine("aosp_wifi_direct_ble")
        val router = NearFieldRouter(
            context = io.mockk.mockk(relaxed = true),
            scope = CoroutineScope(Dispatchers.Unconfined),
            gmsAvailableProvider = { true },
            gmsEngineFactory = { gmsEngine },
            aospEngineFactory = { aospEngine },
            radioStateChecker = okRadios,
            idleTimeoutMs = 0L
        )
        val cfg = NearFieldConfig("ABC2345", roomHex, "dev1", "Alice")
        assertEquals("google_nearby", router.start(cfg, NearFieldMode.AUTO, isLanConnected = false))
        assertEquals("aosp_wifi_direct_ble", router.start(cfg, NearFieldMode.AOSP_COMPAT, isLanConnected = false))
    }

    @Test
    fun routerNeverLeaksInviteCodeIntoUnencryptedBleInboxEventId() {
        val aospEngine = FakeEngine("aosp_wifi_direct_ble")
        val fakeBleServer = io.mockk.mockk<com.bear27570.scoutingpro.nearby.ble.BleGattInboxServer>(relaxed = true)
        io.mockk.every { fakeBleServer.start(any(), any(), any()) } returns true
        val capturedEventIds = mutableListOf<String>()
        io.mockk.every { fakeBleServer.start(any(), any(), capture(capturedEventIds)) } returns true

        val router = NearFieldRouter(
            context = io.mockk.mockk(relaxed = true),
            scope = CoroutineScope(Dispatchers.Unconfined),
            gmsAvailableProvider = { false },
            gmsEngineFactory = { null },
            aospEngineFactory = { aospEngine },
            radioStateChecker = okRadios,
            idleTimeoutMs = 0L,
            bleInboxServerFactory = { _, _ -> fakeBleServer }
        )

        val cfg = NearFieldConfig("SECRET7", roomHex, "dev1", "Alice")
        router.start(cfg, NearFieldMode.AOSP_COMPAT, isLanConnected = false)
        assertEquals(listOf(""), capturedEventIds)
    }
}
