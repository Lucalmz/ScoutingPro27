package com.bear27570.scoutingpro.storage

import com.bear27570.scoutingpro.webview.LanHttpRequestParams
import java.io.File
import java.util.Base64
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class AndroidHostDbServiceTest {
    private val json = Json { ignoreUnknownKeys = true }
    private lateinit var db: AndroidHostDatabase
    private lateinit var photoDir: File
    private lateinit var photoStore: AndroidHostPhotoStore
    private lateinit var service: AndroidHostDbService

    @Before
    fun setUp() {
        val ctx = RuntimeEnvironment.getApplication()
        db = AndroidHostDatabase.createInMemoryForTesting(ctx)
        photoDir = File(ctx.cacheDir, "test_host_photos_${System.nanoTime()}").apply { mkdirs() }
        photoStore = AndroidHostPhotoStore(photoDir)
        service = AndroidHostDbService(db, photoStore)
    }

    @After
    fun tearDown() {
        db.close()
        photoDir.deleteRecursively()
    }

    private suspend fun registerAndGetToken(username: String, password: String): Pair<String, String> {
        val res = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/user/register",
                body = """{"username":"$username","password":"$password"}"""
            )
        )
        assertEquals(200, res.status)
        val obj = json.parseToJsonElement(res.body).jsonObject
        return obj["id"]!!.jsonPrimitive.content to obj["token"]!!.jsonPrimitive.content
    }

    private fun authHeaders(token: String) = mapOf("Authorization" to "Bearer $token")

    @Test
    fun inviteCodeUtilMatchesLuhnMod32Rules() {
        val code = InviteCodeUtil.generate()
        assertEquals(7, code.length)
        assertTrue(InviteCodeUtil.isValidV2(code))
        assertFalse(InviteCodeUtil.isValidV2(code.take(6)))
        val badChar = if (code[6] == 'A') 'B' else 'A'
        assertFalse(InviteCodeUtil.isValidV2(code.take(6) + badChar))
    }

    @Test
    fun hashesPasswordsAndPreservesImmutableUserIdOnRename() = runTest {
        val (userId, token) = registerAndGetToken("HostAlpha", "Secret123!")

        val stored = db.hostUserDao().findById(userId)
        assertNotNull(stored)
        assertNotEquals("Secret123!", stored!!.passwordHash)
        assertTrue(stored.passwordSalt.isNotBlank())

        val badLogin = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/user/login",
                body = """{"username":"hostalpha","password":"wrong"}"""
            )
        )
        assertEquals(401, badLogin.status)

        val renameRes = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/user/rename",
                headers = authHeaders(token),
                body = """{"newUsername":"HostBeta"}"""
            )
        )
        assertEquals(200, renameRes.status)
        val renamedObj = json.parseToJsonElement(renameRes.body).jsonObject
        assertEquals(userId, renamedObj["id"]!!.jsonPrimitive.content)
        assertEquals("HostBeta", renamedObj["username"]!!.jsonPrimitive.content)
    }

    @Test
    fun createsUuidEventWithValidV2CodeEnforcesJoin404AndCascadesDelete() = runTest {
        val (_, token) = registerAndGetToken("HostUser", "pass1234")

        val createRes = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events",
                headers = authHeaders(token),
                body = """{"name":"Regional Demo"}"""
            )
        )
        assertEquals(200, createRes.status)
        val created = json.parseToJsonElement(createRes.body).jsonObject
        val eventId = created["id"]!!.jsonPrimitive.content
        val inviteCode = created["inviteCode"]!!.jsonPrimitive.content
        assertTrue(eventId.matches(Regex("^[0-9a-f-]{36}$")))
        assertTrue(InviteCodeUtil.isValidV2(inviteCode))

        val missingJoin = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events/join",
                headers = authHeaders(token),
                body = """{"inviteCode":"ZZZZZZZ"}"""
            )
        )
        assertEquals(404, missingJoin.status)

        val photoPayload = Base64.getEncoder().encodeToString(byteArrayOf(0x52, 0x49, 0x46, 0x46))
        val uploadRes = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events/$eventId/pit/photos",
                headers = authHeaders(token),
                body = """{"key":"bot_front","dataUrl":"data:image/webp;base64,$photoPayload"}"""
            )
        )
        assertEquals(200, uploadRes.status)
        val opened = photoStore.openPhotoStream(eventId, "bot_front")
        assertNotNull(opened)
        opened!!.inputStream.close()

        // Unauthenticated GET for pit photo must succeed
        val publicPhotoGet = service.handleRequest(
            LanHttpRequestParams(
                method = "GET",
                path = "/api/events/$eventId/pit/photos/bot_front"
            )
        )
        assertEquals(200, publicPhotoGet.status)
        assertEquals("image/webp", publicPhotoGet.headers["Content-Type"])
        assertEquals(photoPayload, publicPhotoGet.body)

        val statsBefore = service.getStats()
        assertEquals("1", statsBefore["events"]?.jsonPrimitive?.content)
        assertEquals("1", statsBefore["photos"]?.jsonPrimitive?.content)

        val delRes = service.handleRequest(
            LanHttpRequestParams(
                method = "DELETE",
                path = "/api/events/$eventId",
                headers = authHeaders(token)
            )
        )
        assertEquals(204, delRes.status)
        val statsAfter = service.getStats()
        assertEquals("0", statsAfter["events"]?.jsonPrimitive?.content)
        assertEquals("0", statsAfter["photos"]?.jsonPrimitive?.content)
        val afterDel = photoStore.openPhotoStream(eventId, "bot_front")
        afterDel?.inputStream?.close()
        assertEquals(null, afterDel)
    }

    @Test
    fun enforcesScoutingRecordLwwAndTag15CapAndPhotoPathSafety() = runTest {
        val (userId, token) = registerAndGetToken("ScoutHost", "pass1234")
        val createRes = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events",
                headers = authHeaders(token),
                body = """{"name":"LWW Event"}"""
            )
        )
        val eventId = json.parseToJsonElement(createRes.body).jsonObject["id"]!!.jsonPrimitive.content

        // v2 record written first
        val recV2 = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/records",
                headers = authHeaders(token),
                body = """{"id":"r1","eventId":"$eventId","scoutId":"$userId","scoutName":"ScoutHost","matchNumber":1,"teamNumber":27570,"autoScore":10,"teleopScore":20,"endgameScore":5,"totalScore":35,"notes":"v2","rawData":"{}","version":2,"updatedAt":"2026-01-02T00:00:00Z"}"""
            )
        )
        assertEquals(200, recV2.status)

        // stale v1 must NOT overwrite v2
        val recV1 = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/records",
                headers = authHeaders(token),
                body = """{"id":"r1","eventId":"$eventId","scoutId":"$userId","scoutName":"ScoutHost","matchNumber":1,"teamNumber":27570,"autoScore":1,"teleopScore":1,"endgameScore":0,"totalScore":2,"notes":"stale","rawData":"{}","version":1,"updatedAt":"2026-01-01T00:00:00Z"}"""
            )
        )
        assertEquals(200, recV1.status)
        val listRes = service.handleRequest(
            LanHttpRequestParams(method = "GET", path = "/api/records?eventId=$eventId", headers = authHeaders(token))
        )
        val arr = json.parseToJsonElement(listRes.body).jsonArray
        assertEquals(1, arr.size)
        assertEquals("v2", arr[0].jsonObject["notes"]!!.jsonPrimitive.content)

        // 15 tag cap
        for (i in 1..15) {
            val tagRes = service.handleRequest(
                LanHttpRequestParams(
                    method = "POST",
                    path = "/api/events/$eventId/teams/27570/tags",
                    headers = authHeaders(token),
                    body = """{"tag":"tag_$i","color":"blue"}"""
                )
            )
            assertEquals(200, tagRes.status)
        }
        val tag16 = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events/$eventId/teams/27570/tags",
                headers = authHeaders(token),
                body = """{"tag":"tag_16","color":"red"}"""
            )
        )
        assertEquals(400, tag16.status)

        // Photo path traversal rejected
        val traversal = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events/$eventId/pit/photos",
                headers = authHeaders(token),
                body = """{"key":"../evil","dataUrl":"data:image/webp;base64,AAAA"}"""
            )
        )
        assertEquals(400, traversal.status)
    }

    @Test
    fun supportsCrdtConflictGuardsAndDeltaMerge() = runTest {
        val (_, token) = registerAndGetToken("CrdtHost", "pass1234")
        val createRes = service.handleRequest(
            LanHttpRequestParams(
                method = "POST",
                path = "/api/events",
                headers = authHeaders(token),
                body = """{"name":"CRDT Event"}"""
            )
        )
        val eventId = json.parseToJsonElement(createRes.body).jsonObject["id"]!!.jsonPrimitive.content

        val put1 = service.handleRequest(
            LanHttpRequestParams(
                method = "PUT",
                path = "/api/events/$eventId/crdt-state",
                headers = authHeaders(token),
                body = """{"hostEpoch":2,"snapshotRevision":5,"snapshot":[[{"team_tags":[{"1::a":[{"tag":["a"]}]}]}],[{}]]}"""
            )
        )
        assertEquals(200, put1.status)

        val staleEpoch = service.handleRequest(
            LanHttpRequestParams(
                method = "PUT",
                path = "/api/events/$eventId/crdt-state",
                headers = authHeaders(token),
                body = """{"hostEpoch":1,"snapshotRevision":10,"snapshot":[[{}],[{}]]}"""
            )
        )
        assertEquals(409, staleEpoch.status)
        assertEquals("stale_epoch", json.parseToJsonElement(staleEpoch.body).jsonObject["error"]!!.jsonPrimitive.content)

        val staleRev = service.handleRequest(
            LanHttpRequestParams(
                method = "PUT",
                path = "/api/events/$eventId/crdt-state",
                headers = authHeaders(token),
                body = """{"hostEpoch":2,"snapshotRevision":2,"snapshot":[[{}],[{}]]}"""
            )
        )
        assertEquals(409, staleRev.status)
        assertEquals("stale_revision", json.parseToJsonElement(staleRev.body).jsonObject["error"]!!.jsonPrimitive.content)

        // isDelta merges new row while preserving existing row
        val deltaRes = service.handleRequest(
            LanHttpRequestParams(
                method = "PUT",
                path = "/api/events/$eventId/crdt-state",
                headers = authHeaders(token),
                body = """{"hostEpoch":2,"snapshotRevision":6,"isDelta":true,"snapshot":[[{"team_tags":[{"2::b":[{"tag":["b"]}]}]}],[{}]]}"""
            )
        )
        assertEquals(200, deltaRes.status)
        assertTrue(json.parseToJsonElement(deltaRes.body).jsonObject["merged"]!!.jsonPrimitive.content == "true")

        val getRes = service.handleRequest(
            LanHttpRequestParams(method = "GET", path = "/api/events/$eventId/crdt-state", headers = authHeaders(token))
        )
        assertEquals(200, getRes.status)
        assertTrue(getRes.body.contains("1::a"))
        assertTrue(getRes.body.contains("2::b"))
    }
}
