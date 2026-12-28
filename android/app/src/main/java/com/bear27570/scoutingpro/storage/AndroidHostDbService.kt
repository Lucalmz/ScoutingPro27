package com.bear27570.scoutingpro.storage

import androidx.room.withTransaction
import com.bear27570.scoutingpro.webview.LanHttpRequestParams
import com.bear27570.scoutingpro.webview.LanHttpResponseDto
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.util.Base64
import java.util.Locale
import java.util.UUID
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * Local SQLite WAL backend router for Android-as-Host mode.
 * Executes all `/api/user`, `/api/events`, and `/api/records` routes in-process
 * against [AndroidHostDatabase] (`sp27_host.db`) and [AndroidHostPhotoStore].
 */
class AndroidHostDbService(
    private val database: AndroidHostDatabase,
    private val photoStore: AndroidHostPhotoStore
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private val random = SecureRandom()

    suspend fun getStats(): JsonObject {
        val users = database.hostUserDao().countRegistered()
        val events = database.hostEventDao().countAll()
        val records = database.hostScoutingRecordDao().countAll()
        val pitRecords = database.hostPitDao().countActive()
        val photos = database.hostPitPhotoDao().countAll()
        val photoBytes = photoStore.computeTotalBytes()
        return buildJsonObject {
            put("dbName", AndroidHostDatabase.DB_NAME)
            put("journalMode", "WAL")
            put("users", users)
            put("events", events)
            put("records", records)
            put("pitRecords", pitRecords)
            put("photos", photos)
            put("photoBytes", photoBytes)
        }
    }

    suspend fun handleRequest(req: LanHttpRequestParams): LanHttpResponseDto {
        val method = req.method.trim().uppercase(Locale.ROOT)
        val rawPath = req.path.trim()
        val qIdx = rawPath.indexOf('?')
        val pathOnly = if (qIdx >= 0) rawPath.substring(0, qIdx) else rawPath
        val query = if (qIdx >= 0) parseQuery(rawPath.substring(qIdx + 1)) else emptyMap()
        val normalizedPath = when {
            pathOnly.startsWith("/api/") -> pathOnly.removePrefix("/api")
            pathOnly == "/api" -> "/"
            pathOnly.startsWith("/") -> pathOnly
            else -> "/$pathOnly"
        }

        return try {
            route(method, normalizedPath, query, req.headers, req.body)
        } catch (se: SecurityException) {
            textRes(400, se.message ?: "Illegal path traversal detected")
        } catch (iae: IllegalArgumentException) {
            textRes(400, iae.message ?: "Bad Request")
        } catch (e: Exception) {
            jsonRes(
                500,
                buildJsonObject { put("error", e.message ?: "Internal server error") }
            )
        }
    }

    private suspend fun route(
        method: String,
        path: String,
        query: Map<String, String>,
        headers: Map<String, String>,
        body: String?
    ): LanHttpResponseDto {
        // ---- Unauthenticated user routes ----
        if (method == "GET" && path == "/user/check") {
            val username = query["username"]?.trim().orEmpty()
            if (username.isEmpty()) return textRes(400, "username required")
            val exists = database.hostUserDao()
                .findRegisteredByNormalizedUsername(username.lowercase(Locale.ROOT)) != null
            return jsonRes(200, buildJsonObject { put("exists", exists) })
        }

        if (method == "POST" && path == "/user/verify-token") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val token = obj.str("token")?.trim().orEmpty()
            if (token.isEmpty()) return textRes(400, "token required")
            val user = database.hostUserDao().findByToken(token)
                ?: return textRes(404, "User not found")
            return jsonRes(
                200,
                buildJsonObject {
                    put("valid", true)
                    put("userId", user.id)
                    put("username", user.username)
                }
            )
        }

        if (method == "POST" && path == "/user/register") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val username = obj.str("username")?.trim().orEmpty()
            val password = obj.str("password").orEmpty()
            if (username.isEmpty() || password.isEmpty()) {
                return textRes(400, "username and password required")
            }
            if (username.length > 50 || password.length > 72) {
                return textRes(400, "username or password too long")
            }
            val norm = username.lowercase(Locale.ROOT)
            val dao = database.hostUserDao()
            if (dao.findRegisteredByNormalizedUsername(norm) != null) {
                return textRes(409, "User already exists")
            }
            val now = nowIso()
            val salt = generateSaltBase64()
            val hash = hashPassword(password, salt)
            val token = generateToken()
            val id = deterministicUserId(norm).let { candidate ->
                val existing = dao.findById(candidate)
                if (existing == null || (existing.isPlaceholder && (existing.username.isBlank() || existing.normalizedUsername == norm))) {
                    candidate
                } else {
                    UUID.randomUUID().toString()
                }
            }
            val user = HostUserEntity(
                id = id,
                username = username,
                normalizedUsername = norm,
                passwordHash = hash,
                passwordSalt = salt,
                token = token,
                isPlaceholder = false,
                createdAt = now,
                updatedAt = now
            )
            dao.upsert(user)
            return jsonRes(200, userAuthJson(user))
        }

        if (method == "POST" && path == "/user/login") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val username = obj.str("username")?.trim().orEmpty()
            val password = obj.str("password").orEmpty()
            if (username.isEmpty() || password.isEmpty()) {
                return textRes(400, "username and password required")
            }
            val norm = username.lowercase(Locale.ROOT)
            val dao = database.hostUserDao()
            val user = dao.findRegisteredByNormalizedUsername(norm)
                ?: return textRes(401, "Invalid credentials")
            if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
                return textRes(401, "Invalid credentials")
            }
            val refreshed = user.copy(token = generateToken(), updatedAt = nowIso())
            dao.upsert(refreshed)
            return jsonRes(200, userAuthJson(refreshed))
        }

        // ---- Unauthenticated pit photo GET (for native <img> tags) ----
        if (method == "GET") {
            EVENT_SUB_REGEX.matchEntire(path)?.let { m ->
                val eventId = m.groupValues[1]
                val sub = m.groupValues[2]
                if (sub.startsWith("pit/photos/")) {
                    val key = sub.removePrefix("pit/photos/")
                    if (!photoStore.isValidIdentifier(eventId) || !photoStore.isValidIdentifier(key)) {
                        return textRes(400, "Invalid eventId or key")
                    }
                    val stream = photoStore.openPhotoStream(eventId, key)
                        ?: return textRes(404, "Photo not found")
                    val bytes = stream.inputStream.use { it.readBytes() }
                    return LanHttpResponseDto(
                        status = 200,
                        statusText = "OK",
                        headers = mapOf("Content-Type" to stream.contentType),
                        body = Base64.getEncoder().encodeToString(bytes)
                    )
                }
            }
        }

        // ---- Auth gate for remaining routes ----
        val caller = resolveAuthenticatedUser(headers)
            ?: return textRes(401, "Missing or invalid token")

        if (method == "POST" && path == "/user/rename") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val newUsername = obj.str("newUsername")?.trim()?.takeIf { it.isNotEmpty() } ?: caller.username
            if (newUsername.length > 50) return textRes(400, "newUsername too long")
            val newPassword = obj.str("newPassword")
            val oldPassword = obj.str("oldPassword").orEmpty()
            if (!newPassword.isNullOrEmpty() && newPassword.length > 72) {
                return textRes(400, "newPassword too long")
            }
            val newNorm = newUsername.lowercase(Locale.ROOT)
            val userDao = database.hostUserDao()
            if (newNorm != caller.normalizedUsername) {
                val clash = userDao.findRegisteredByNormalizedUsername(newNorm)
                if (clash != null && clash.id != caller.id) {
                    return textRes(409, "Username already taken")
                }
            }
            var salt = caller.passwordSalt
            var hash = caller.passwordHash
            if (!newPassword.isNullOrEmpty()) {
                if (caller.passwordHash.isNotEmpty() && !verifyPassword(oldPassword, caller.passwordSalt, caller.passwordHash)) {
                    return textRes(401, "Incorrect old password")
                }
                salt = generateSaltBase64()
                hash = hashPassword(newPassword, salt)
            }
            val now = nowIso()
            val updated = caller.copy(
                username = newUsername,
                normalizedUsername = newNorm,
                passwordSalt = salt,
                passwordHash = hash,
                updatedAt = now
            )
            database.withTransaction {
                userDao.upsert(updated)
                database.hostEventMemberDao().updateUsernameForUser(caller.id, newUsername)
                database.hostScoutingRecordDao().updateScoutNameForUser(caller.id, newUsername, now)
                database.hostPitDao().updateScoutNameForUser(caller.id, newUsername, now)
                database.hostScheduleDao().updateScoutNameForUser(caller.id, newUsername, now)
            }
            return jsonRes(200, userAuthJson(updated))
        }

        // ---- Events ----
        if (method == "GET" && path == "/events") {
            val events = database.hostEventDao().listForUser(caller.id)
            return jsonRes(200, buildJsonArray { events.forEach { add(eventToJson(it)) } })
        }

        if (method == "GET" && path == "/events/check") {
            val code = InviteCodeUtil.normalize(query["inviteCode"])
            if (code.isEmpty()) return textRes(400, "inviteCode required")
            val exists = findEventByInviteCodeOrLegacy(code) != null
            return jsonRes(200, buildJsonObject { put("exists", exists) })
        }

        if (method == "POST" && path == "/events") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val name = obj.str("name")?.trim().orEmpty()
            if (name.isEmpty()) return textRes(400, "Event name is required")
            if (name.length > 100) return textRes(400, "Event name cannot exceed 100 characters")
            val id = UUID.randomUUID().toString()
            val code = generateUniqueInviteCode()
            val now = nowIso()
            val evt = HostEventEntity(
                id = id,
                name = name,
                inviteCode = code,
                hostId = caller.id,
                createdAt = now,
                updatedAt = now
            )
            database.withTransaction {
                database.hostEventDao().upsert(evt)
                database.hostEventMemberDao().upsert(
                    HostEventMemberEntity(
                        eventId = id,
                        userId = caller.id,
                        username = caller.username,
                        isHost = true,
                        joinedAt = now
                    )
                )
            }
            return jsonRes(
                200,
                buildJsonObject {
                    put("id", id)
                    put("inviteCode", code)
                }
            )
        }

        if (method == "POST" && path == "/events/join") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val code = InviteCodeUtil.normalize(obj.str("inviteCode"))
            if (code.isEmpty()) return textRes(400, "Missing inviteCode")
            if (!INVITE_CODE_PARAM_REGEX.matches(code)) return textRes(400, "Invalid inviteCode")
            val allowStub = obj.bool("allowOfflineStub") == true

            val existing = findEventByInviteCodeOrLegacy(code)
            if (existing != null) {
                database.hostEventMemberDao().upsert(
                    HostEventMemberEntity(
                        eventId = existing.id,
                        userId = caller.id,
                        username = caller.username,
                        isHost = existing.hostId == caller.id,
                        joinedAt = nowIso()
                    )
                )
                return jsonRes(200, eventToJson(existing))
            }

            if (!allowStub) return textRes(404, "Event not found")
            if (!InviteCodeUtil.isValidV2(code)) {
                return textRes(400, "Invalid inviteCode checksum for offline stub")
            }
            val now = nowIso()
            val stubId = "ext_$code"
            val stub = HostEventEntity(
                id = stubId,
                name = "Event $code",
                inviteCode = code,
                hostId = EXTERNAL_HOST_ID,
                createdAt = now,
                updatedAt = now
            )
            database.withTransaction {
                ensurePlaceholderUser(EXTERNAL_HOST_ID, "External Host")
                database.hostEventDao().upsert(stub)
                database.hostEventMemberDao().upsert(
                    HostEventMemberEntity(
                        eventId = stubId,
                        userId = caller.id,
                        username = caller.username,
                        isHost = false,
                        joinedAt = now
                    )
                )
            }
            return jsonRes(200, eventToJson(stub))
        }

        if (method == "POST" && path == "/events/external-sync") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid event payload")
            val id = obj.str("id")?.trim().orEmpty()
            var inviteCode = InviteCodeUtil.normalize(obj.str("inviteCode"))
            val hostId = obj.str("hostId")?.trim().orEmpty()
            if (id.isEmpty() || inviteCode.isEmpty() || !EVENT_ID_REGEX.matches(id) || !INVITE_CODE_PARAM_REGEX.matches(inviteCode)) {
                return textRes(400, "Invalid event payload")
            }
            if (id.startsWith("ext_") || hostId == EXTERNAL_HOST_ID) {
                return textRes(400, "Invalid event payload: placeholder stubs cannot be synced via external-sync")
            }
            val eventDao = database.hostEventDao()
            val existingById = eventDao.findById(id)
            if (existingById != null && !existingById.id.startsWith("ext_") && existingById.hostId != EXTERNAL_HOST_ID) {
                val existingHost = database.hostUserDao().findById(existingById.hostId)
                if (existingHost != null && !existingHost.isPlaceholder && existingById.hostId != caller.id) {
                    return textRes(403, "Only the event host can modify an authoritative local event")
                }
                if (hostId.isNotEmpty() && hostId != existingById.hostId) {
                    return textRes(403, "Cannot hijack host ownership of an existing event")
                }
                if (existingById.inviteCode != inviteCode) {
                    val upgradedOk = InviteCodeUtil.isLegacy6(existingById.inviteCode) &&
                        InviteCodeUtil.upgradeLegacyCode(existingById.inviteCode) == inviteCode
                    if (!upgradedOk) {
                        return textRes(400, "Event inviteCode is immutable and cannot be changed")
                    }
                }
            }
            if (existingById == null && InviteCodeUtil.isLegacy6(inviteCode)) {
                inviteCode = InviteCodeUtil.upgradeLegacyCode(inviteCode)
            }
            val existingByCode = eventDao.findByInviteCode(inviteCode)
            if (existingByCode != null && existingByCode.id != id) {
                if (existingByCode.id.startsWith("ext_") || existingByCode.hostId == EXTERNAL_HOST_ID) {
                    deleteEventCascade(existingByCode.id)
                } else {
                    return textRes(403, "Event inviteCode is immutable; cannot overwrite invite code of an existing event")
                }
            }
            val resolvedHostId = hostId.ifEmpty { caller.id }
            val rawName = obj.str("name")?.trim().orEmpty()
            val name = rawName.ifEmpty { "Event $inviteCode" }.take(100)
            val now = nowIso()
            val evt = HostEventEntity(
                id = id,
                name = name,
                inviteCode = inviteCode,
                hostId = resolvedHostId,
                ftcYear = obj.int("ftcYear") ?: existingById?.ftcYear,
                ftcEventCode = obj.str("ftcEventCode") ?: existingById?.ftcEventCode,
                customTurnJson = existingById?.customTurnJson,
                createdAt = existingById?.createdAt ?: now,
                updatedAt = now
            )
            database.withTransaction {
                if (resolvedHostId != caller.id) {
                    ensurePlaceholderUser(resolvedHostId, "Host ${resolvedHostId.take(6)}")
                }
                eventDao.upsert(evt)
                database.hostEventMemberDao().upsert(
                    HostEventMemberEntity(
                        eventId = id,
                        userId = caller.id,
                        username = caller.username,
                        isHost = resolvedHostId == caller.id,
                        joinedAt = now
                    )
                )
            }
            return jsonRes(200, eventToJson(evt))
        }

        // ---- Event sub-routes ----
        EVENT_SUB_REGEX.matchEntire(path)?.let { m ->
            val eventId = m.groupValues[1]
            val sub = m.groupValues[2]
            return routeEventSub(method, eventId, sub, query, body, caller)
        }

        // ---- Event root DELETE ----
        EVENT_ROOT_REGEX.matchEntire(path)?.let { m ->
            val eventId = m.groupValues[1]
            if (method == "DELETE") {
                val evt = database.hostEventDao().findById(eventId)
                    ?: return LanHttpResponseDto(204, "No Content", emptyMap(), "")
                if (evt.hostId == caller.id) {
                    deleteEventCascade(eventId)
                } else {
                    database.hostEventMemberDao().delete(eventId, caller.id)
                }
                return LanHttpResponseDto(204, "No Content", emptyMap(), "")
            }
        }

        // ---- Records ----
        if (method == "GET" && path == "/records") {
            val eventId = query["eventId"]?.trim().orEmpty()
            if (eventId.isEmpty()) return textRes(400, "eventId required")
            if (!isMember(eventId, caller.id)) return textRes(403, "Not a member of this event")
            val list = database.hostScoutingRecordDao().listByEvent(eventId)
            return jsonRes(200, buildJsonArray { list.forEach { add(recordToJson(it)) } })
        }

        if (method == "GET" && path == "/records/pending") {
            val eventId = query["eventId"]?.trim().orEmpty()
            if (eventId.isEmpty()) return textRes(400, "eventId required")
            if (!isMember(eventId, caller.id)) return textRes(403, "Not a member of this event")
            val list = database.hostScoutingRecordDao().listPendingByEvent(eventId)
            return jsonRes(200, buildJsonArray { list.forEach { add(recordToJson(it)) } })
        }

        if (method == "POST" && path == "/records") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val err = upsertScoutingRecordFromJson(obj, caller, forceSynced = false)
            return err ?: textRes(200, "OK")
        }

        if (method == "POST" && path == "/records/sync") {
            val arr = parseArrayBody(body) ?: return textRes(400, "Invalid JSON body")
            return try {
                database.withTransaction {
                    for (el in arr) {
                        val obj = el as? JsonObject ?: continue
                        val err = upsertScoutingRecordFromJson(obj, caller, forceSynced = true)
                        if (err != null) {
                            throw TransactionAbortException(err)
                        }
                    }
                }
                textRes(200, "OK")
            } catch (abort: TransactionAbortException) {
                abort.response
            }
        }

        if (method == "POST" && path == "/records/mark-synced") {
            val arr = parseArrayBody(body) ?: return textRes(400, "Invalid JSON body")
            val now = nowIso()
            database.withTransaction {
                for (el in arr) {
                    val id = (el as? JsonPrimitive)?.contentOrNull ?: continue
                    database.hostScoutingRecordDao().markSyncedForUser(id, caller.id, now)
                }
            }
            return textRes(200, "OK")
        }

        if (method == "POST" && path == "/records/migrate-scout") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val eventId = obj.str("eventId")?.trim().orEmpty()
            val oldScoutId = obj.str("oldScoutId")?.trim().orEmpty()
            val newScoutId = obj.str("newScoutId")?.trim().orEmpty()
            val newScoutName = obj.str("newScoutName")?.trim().orEmpty()
            if (eventId.isEmpty() || oldScoutId.isEmpty() || newScoutId.isEmpty() || newScoutName.isEmpty()) {
                return textRes(400, "eventId, oldScoutId, newScoutId, and newScoutName required")
            }
            val evt = database.hostEventDao().findById(eventId)
                ?: return textRes(404, "Event not found")
            if (evt.hostId != caller.id && caller.id != oldScoutId) {
                return textRes(403, "Only event host or the migrating scout can migrate records")
            }
            val now = nowIso()
            database.withTransaction {
                database.hostScoutingRecordDao().migrateScout(eventId, oldScoutId, newScoutId, newScoutName, now)
                database.hostPitDao().migrateScout(eventId, oldScoutId, newScoutId, newScoutName, now)
                database.hostScheduleDao().migrateScout(eventId, oldScoutId, newScoutId, newScoutName, now)
                database.hostTagAndBanDao().migrateTagCreator(eventId, oldScoutId, newScoutId, now)
                ensurePlaceholderUser(newScoutId, newScoutName)
                database.hostEventMemberDao().upsert(
                    HostEventMemberEntity(
                        eventId = eventId,
                        userId = newScoutId,
                        username = newScoutName,
                        isHost = evt.hostId == newScoutId,
                        joinedAt = now
                    )
                )
            }
            return textRes(200, "OK")
        }

        return textRes(404, "Not found: $method $path")
    }

    private suspend fun routeEventSub(
        method: String,
        eventId: String,
        sub: String,
        query: Map<String, String>,
        body: String?,
        caller: HostUserEntity
    ): LanHttpResponseDto {
        val evt = database.hostEventDao().findById(eventId)
        if (evt == null) {
            return textRes(404, "Event not found")
        }
        val member = isMember(eventId, caller.id)
        val isHost = evt.hostId == caller.id
        if (!member && !isHost) {
            return textRes(403, "Not a member of this event")
        }

        // ---- FTC config ----
        if (method == "PUT" && sub == "ftc-config") {
            if (!isHost) return textRes(403, "Only the host can configure the event")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val year = obj.int("ftcYear")
            if (year != null && year !in 2000..2100) return textRes(400, "Invalid ftcYear")
            val code = obj.str("ftcEventCode")?.trim()?.ifEmpty { null }
            if (code != null && !FTC_EVENT_CODE_REGEX.matches(code)) {
                return textRes(400, "Invalid ftcEventCode format")
            }
            database.hostEventDao().upsert(
                evt.copy(ftcYear = year, ftcEventCode = code, updatedAt = nowIso())
            )
            return textRes(200, "OK")
        }

        // ---- TURN config ----
        if (method == "PUT" && sub == "turn-config") {
            if (!isHost) return textRes(403, "Only the host can configure the event")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val clear = obj.bool("clear") == true
            val nextTurnJson: String? = if (clear) {
                null
            } else {
                val urlsArr = obj["urls"] as? JsonArray ?: return textRes(400, "urls must be a list of strings")
                if (urlsArr.size > 10) return textRes(400, "Too many TURN URLs (max 10)")
                val urls = urlsArr.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }
                if (urls.any { !it.startsWith("turn:") && !it.startsWith("turns:") }) {
                    return textRes(400, "Invalid TURN URL: must start with turn: or turns:")
                }
                val username = obj.str("username")?.trim().orEmpty()
                if (username.isEmpty()) return textRes(400, "TURN username is required")
                val incomingCred = obj.str("credential")
                val prevCred = evt.customTurnJson?.let { parseObjectBody(it)?.str("credential") }
                val cred = if (incomingCred.isNullOrEmpty() || incomingCred.contains("***")) {
                    prevCred.orEmpty()
                } else {
                    incomingCred
                }
                if (cred.isEmpty()) return textRes(400, "TURN credential is required")
                buildJsonObject {
                    put("urls", buildJsonArray { urls.forEach { add(JsonPrimitive(it)) } })
                    put("username", username)
                    put("credential", cred)
                }.toString()
            }
            val updated = evt.copy(customTurnJson = nextTurnJson, updatedAt = nowIso())
            database.hostEventDao().upsert(updated)
            return jsonRes(
                200,
                buildJsonObject {
                    put("hasCustomTurn", nextTurnJson != null)
                    put("customTurnConfig", nextTurnJson?.let { json.parseToJsonElement(it) } ?: JsonNull)
                }
            )
        }

        // ---- Members ----
        if (method == "GET" && sub == "members") {
            val members = database.hostEventMemberDao().listByEvent(eventId)
            return jsonRes(
                200,
                buildJsonArray {
                    members.forEach { m ->
                        add(
                            buildJsonObject {
                                put("id", m.userId)
                                put("username", m.username)
                                put("host", m.isHost || m.userId == evt.hostId)
                            }
                        )
                    }
                }
            )
        }

        if (method == "POST" && sub == "members") {
            if (!isHost) return textRes(403, "Only the event host can register members")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val userId = obj.str("userId")?.trim().orEmpty()
            if (userId.isEmpty()) return textRes(400, "Missing userId")
            val username = obj.str("username")?.trim()?.ifEmpty { null } ?: userId
            ensurePlaceholderUser(userId, username)
            database.hostEventMemberDao().upsert(
                HostEventMemberEntity(
                    eventId = eventId,
                    userId = userId,
                    username = username,
                    isHost = evt.hostId == userId,
                    joinedAt = nowIso()
                )
            )
            return textRes(200, "OK")
        }

        if (method == "DELETE" && sub.startsWith("members/")) {
            if (!isHost) return textRes(403, "Only the event host can remove members")
            val targetId = sub.removePrefix("members/")
            if (targetId == evt.hostId) return textRes(400, "Host cannot be removed from event")
            database.hostEventMemberDao().delete(eventId, targetId)
            return textRes(200, "OK")
        }

        // ---- Banned teams ----
        if (method == "GET" && sub == "banned-teams") {
            val teams = database.hostTagAndBanDao().listBannedTeams(eventId)
            return jsonRes(200, buildJsonArray { teams.forEach { add(JsonPrimitive(it)) } })
        }

        if (method == "POST" && sub == "banned-teams") {
            if (!isHost) return textRes(403, "Only the host can ban teams")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val teamNumber = obj.int("teamNumber") ?: return textRes(400, "Invalid teamNumber format")
            database.hostTagAndBanDao().banTeam(HostBannedTeamEntity(eventId, teamNumber, nowIso()))
            return textRes(200, "OK")
        }

        if (method == "DELETE" && sub.startsWith("banned-teams/")) {
            if (!isHost) return textRes(403, "Only the host can unban teams")
            val teamNumber = sub.removePrefix("banned-teams/").toIntOrNull()
                ?: return textRes(400, "Invalid teamNumber format")
            database.hostTagAndBanDao().unbanTeam(eventId, teamNumber)
            return textRes(200, "OK")
        }

        // ---- Tags ----
        if (method == "GET" && sub == "tags") {
            val tags = database.hostTagAndBanDao().listTags(eventId)
            return jsonRes(200, buildJsonArray { tags.forEach { add(tagToJson(it)) } })
        }

        TEAM_TAG_POST_REGEX.matchEntire(sub)?.let { m ->
            if (method == "POST") {
                val teamNumber = m.groupValues[1].toIntOrNull()?.takeIf { it > 0 }
                    ?: return textRes(400, "Invalid teamNumber format")
                val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
                val rawTag = obj.str("tag")?.trim().orEmpty()
                if (rawTag.isEmpty()) return textRes(400, "tag required")
                if (rawTag.length > 30) return textRes(400, "Tag must be between 1 and 30 characters")
                if (rawTag.contains('.')) return textRes(400, "Tags cannot contain '.'")
                if (!TAG_CHAR_REGEX.matches(rawTag)) return textRes(400, "Tag contains invalid characters")
                val normalizedTag = if (ASCII_TAG_REGEX.matches(rawTag)) rawTag.lowercase(Locale.ROOT) else rawTag
                val color = obj.str("color")?.lowercase(Locale.ROOT).let {
                    if (it in ALLOWED_TAG_COLORS) it!! else "blue"
                }
                val dao = database.hostTagAndBanDao()
                val existing = dao.findTag(eventId, teamNumber, normalizedTag)
                if (existing == null && dao.listTagsForTeam(eventId, teamNumber).size >= MAX_TAGS_PER_TEAM) {
                    return textRes(400, "Maximum $MAX_TAGS_PER_TEAM tags per team allowed")
                }
                val now = nowIso()
                val entity = HostTeamTagEntity(
                    eventId = eventId,
                    teamNumber = teamNumber,
                    tag = normalizedTag,
                    id = existing?.id ?: UUID.randomUUID().toString(),
                    color = color,
                    isPreset = false,
                    createdBy = existing?.createdBy ?: caller.id,
                    createdAt = existing?.createdAt ?: now,
                    updatedAt = now
                )
                dao.upsertTag(entity)
                return jsonRes(200, tagToJson(entity))
            }
        }

        TEAM_TAG_DELETE_REGEX.matchEntire(sub)?.let { m ->
            if (method == "DELETE") {
                val teamNumber = m.groupValues[1].toIntOrNull()?.takeIf { it > 0 }
                    ?: return textRes(400, "Invalid teamNumber format")
                val rawTag = decodePathSegment(m.groupValues[2])
                val dao = database.hostTagAndBanDao()
                val existing = dao.findTag(eventId, teamNumber, rawTag.lowercase(Locale.ROOT))
                    ?: dao.findTag(eventId, teamNumber, rawTag)
                if (existing != null) {
                    if (!isHost && existing.createdBy != caller.id) {
                        return textRes(403, "Only the tag creator or event host can delete this tag")
                    }
                    dao.deleteTag(eventId, teamNumber, existing.tag)
                }
                return textRes(200, "OK")
            }
        }

        // ---- Schedule & assignments ----
        if (method == "GET" && sub == "schedule") {
            val schedules = database.hostScheduleDao().listSchedules(eventId)
            val assignments = database.hostScheduleDao().listAssignments(eventId)
            return jsonRes(
                200,
                buildJsonObject {
                    put("schedules", buildJsonArray { schedules.forEach { add(scheduleToJson(it)) } })
                    put("assignments", buildJsonArray { assignments.forEach { add(assignmentToJson(it)) } })
                }
            )
        }

        if (method == "POST" && sub == "schedule/batch") {
            if (!isHost) return textRes(403, "Only the event host can modify match schedule or assignments")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON payload")
            val items = obj["items"] as? JsonArray ?: return textRes(400, "items array required")
            val replace = obj.bool("replace") == true
            val incomingAssignments = obj["assignments"] as? JsonArray
            val now = nowIso()
            var count = 0
            database.withTransaction {
                val dao = database.hostScheduleDao()
                if (replace) {
                    dao.deleteAssignmentsByEvent(eventId)
                    dao.deleteSchedulesByEvent(eventId)
                }
                for (el in items) {
                    val item = el as? JsonObject ?: continue
                    val matchNumber = item.int("matchNumber") ?: 0
                    if (matchNumber <= 0) continue
                    val level = normalizeTournamentLevel(item.str("tournamentLevel"))
                    val rawSeries = item.int("series") ?: 0
                    if (rawSeries < 0) throw IllegalArgumentException("series must be >= 0")
                    val series = if (level == "QUALIFICATION") 0 else rawSeries
                    val id = item.str("id")?.takeIf { it.isNotBlank() } ?: scheduleId(eventId, level, series, matchNumber)
                    val red1 = item.int("red1") ?: 0
                    val red2 = item.int("red2") ?: 0
                    val blue1 = item.int("blue1") ?: 0
                    val blue2 = item.int("blue2") ?: 0
                    dao.upsertSchedule(
                        HostScheduleEntity(
                            eventId = eventId,
                            tournamentLevel = level,
                            series = series,
                            matchNumber = matchNumber,
                            id = id,
                            description = item.str("description")?.take(120),
                            red1 = red1,
                            red2 = red2,
                            blue1 = blue1,
                            blue2 = blue2,
                            createdAt = now
                        )
                    )
                    val stations = listOf("red1" to red1, "red2" to red2, "blue1" to blue1, "blue2" to blue2)
                    for ((station, teamNum) in stations) {
                        val existingAssign = dao.findAssignment(eventId, level, series, matchNumber, station)
                        dao.upsertAssignment(
                            HostAssignmentEntity(
                                eventId = eventId,
                                tournamentLevel = level,
                                series = series,
                                matchNumber = matchNumber,
                                station = station,
                                id = existingAssign?.id ?: assignmentId(eventId, level, series, matchNumber, station),
                                teamNumber = teamNum,
                                scoutId = if (replace) null else existingAssign?.scoutId,
                                scoutName = if (replace) null else existingAssign?.scoutName,
                                updatedAt = now
                            )
                        )
                    }
                    count++
                }
                if (incomingAssignments != null) {
                    applyAssignments(eventId, incomingAssignments, now)
                }
            }
            return jsonRes(200, buildJsonObject { put("success", true); put("count", count) })
        }

        if (method == "DELETE" && sub == "schedule") {
            if (!isHost) return textRes(403, "Only the event host can modify match schedule or assignments")
            database.withTransaction {
                database.hostScheduleDao().deleteAssignmentsByEvent(eventId)
                database.hostScheduleDao().deleteSchedulesByEvent(eventId)
            }
            return jsonRes(200, buildJsonObject { put("success", true) })
        }

        if (method == "PUT" && sub == "assignments") {
            if (!isHost) return textRes(403, "Only the event host can modify match schedule or assignments")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON payload")
            val arr = obj["assignments"] as? JsonArray ?: return textRes(400, "assignments array required")
            var count = 0
            database.withTransaction {
                count = applyAssignments(eventId, arr, nowIso())
            }
            return jsonRes(200, buildJsonObject { put("success", true); put("count", count) })
        }

        // ---- Pit records & official teams ----
        if (method == "GET" && sub == "pit-records") {
            val includeDeleted = query["includeDeleted"].equals("true", ignoreCase = true)
            val records = if (includeDeleted) {
                database.hostPitDao().listAllByEvent(eventId)
            } else {
                database.hostPitDao().listActiveByEvent(eventId)
            }
            val teams = database.hostPitDao().listOfficialTeams(eventId)
            return jsonRes(
                200,
                buildJsonObject {
                    put("records", buildJsonArray { records.forEach { add(json.parseToJsonElement(it.payloadJson)) } })
                    put("officialTeams", buildJsonArray { teams.forEach { add(officialTeamToJson(it)) } })
                }
            )
        }

        if (method == "POST" && sub == "pit-records") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid PitScoutingRecord payload")
            val saved = upsertPitRecordFromJson(eventId, obj, caller, isHost)
                ?: return textRes(400, "Invalid teamNumber")
            return jsonRes(
                200,
                buildJsonObject {
                    put("success", true)
                    put("record", json.parseToJsonElement(saved.payloadJson))
                }
            )
        }

        if (method == "POST" && sub == "pit-records/batch") {
            val trimmed = body?.trim().orEmpty()
            if (trimmed.isEmpty() || trimmed == "null") {
                return jsonRes(200, buildJsonObject { put("success", true); put("count", 0) })
            }
            val arr = parseArrayBody(trimmed) ?: return textRes(400, "Invalid PitScoutingRecord batch payload")
            var count = 0
            database.withTransaction {
                for (el in arr) {
                    val obj = el as? JsonObject ?: continue
                    val res = upsertPitRecordFromJson(eventId, obj, caller, isHost)
                    if (res != null) count++
                }
            }
            return jsonRes(200, buildJsonObject { put("success", true); put("count", count) })
        }

        if (method == "GET" && sub == "official-teams") {
            val teams = database.hostPitDao().listOfficialTeams(eventId)
            return jsonRes(200, buildJsonArray { teams.forEach { add(officialTeamToJson(it)) } })
        }

        if (method == "POST" && sub == "official-teams/sync") {
            val arr = parseArrayBody(body) ?: return textRes(400, "Invalid JSON payload")
            val now = nowIso()
            val entities = arr.mapNotNull { el ->
                val obj = el as? JsonObject ?: return@mapNotNull null
                val teamNumber = obj.int("teamNumber")?.takeIf { it > 0 } ?: return@mapNotNull null
                HostOfficialTeamEntity(
                    eventId = eventId,
                    teamNumber = teamNumber,
                    nameFull = obj.str("nameFull").orEmpty(),
                    robotName = obj.str("robotName"),
                    city = obj.str("city"),
                    country = obj.str("country"),
                    updatedAt = now
                )
            }
            if (entities.isNotEmpty()) {
                database.hostPitDao().upsertOfficialTeams(entities)
            }
            return jsonRes(200, buildJsonObject { put("success", true); put("count", entities.size) })
        }

        // ---- Pit photos ----
        if (method == "POST" && sub == "pit/photos") {
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON payload")
            val key = obj.str("key")?.trim().orEmpty()
            val dataUrl = obj.str("dataUrl").orEmpty()
            if (!photoStore.isValidIdentifier(eventId)) return textRes(400, "Invalid eventId")
            if (!photoStore.isValidIdentifier(key)) return textRes(400, "Invalid photo key")
            val meta = photoStore.saveDataUrl(eventId, key, dataUrl)
            database.hostPitPhotoDao().upsert(
                HostPitPhotoEntity(
                    eventId = eventId,
                    photoKey = key,
                    relativePath = meta.relativePath,
                    mimeType = meta.mimeType,
                    sizeBytes = meta.sizeBytes,
                    createdAt = nowIso()
                )
            )
            return jsonRes(
                200,
                buildJsonObject {
                    put("success", true)
                    put("key", key)
                    put("url", "/api/events/$eventId/pit/photos/$key")
                }
            )
        }

        if (method == "DELETE" && sub.startsWith("pit/photos/")) {
            val key = sub.removePrefix("pit/photos/")
            if (!photoStore.isValidIdentifier(eventId) || !photoStore.isValidIdentifier(key)) {
                return textRes(400, "Invalid eventId or key")
            }
            photoStore.deletePhoto(eventId, key)
            database.hostPitPhotoDao().delete(eventId, key)
            return jsonRes(200, buildJsonObject { put("success", true); put("key", key) })
        }

        // ---- Custom fields ----
        if (method == "GET" && sub == "custom-fields") {
            val items = database.hostCustomFieldDao().listByEvent(eventId)
            return jsonRes(200, buildJsonArray { items.forEach { add(json.parseToJsonElement(it.payloadJson)) } })
        }

        if (method == "POST" && sub == "custom-fields") {
            if (!isHost) return textRes(403, "Only event host can manage custom fields")
            val obj = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val name = obj.str("name")?.trim().orEmpty()
            if (name.isEmpty()) return textRes(400, "Field name is required")
            if (name.length > 100) return textRes(400, "Field name cannot exceed 100 characters")
            val target = (obj.str("target") ?: "MATCH").uppercase(Locale.ROOT)
            if (target !in setOf("MATCH", "PIT", "TEAM")) {
                return textRes(400, "Invalid target: must be 'MATCH', 'PIT', or 'TEAM'")
            }
            val fieldType = obj.str("fieldType") ?: if (target == "TEAM") "formula" else "text"
            if (target == "TEAM" && fieldType != "formula") {
                return textRes(400, "TEAM custom fields must have fieldType 'formula'")
            }
            val rawKey = obj.str("fieldKey")?.trim().orEmpty()
            val fieldKey = if (rawKey.isEmpty()) "field_${UUID.randomUUID().toString().take(8)}" else rawKey.lowercase(Locale.ROOT)
            if (!FIELD_KEY_REGEX.matches(fieldKey)) {
                return textRes(400, "Field key must contain only letters, numbers, and underscores (max 100 chars)")
            }
            val dao = database.hostCustomFieldDao()
            if (dao.findByKey(eventId, target, fieldKey) != null) {
                return textRes(400, "Field key '$fieldKey' already exists for target $target")
            }
            val now = nowIso()
            val id = obj.str("id")?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
            val orderSeq = obj.int("orderSeq") ?: dao.listByEvent(eventId).size
            val stored = buildJsonObject {
                obj.forEach { (k, v) -> put(k, v) }
                put("id", id)
                put("eventId", eventId)
                put("target", target)
                put("name", name)
                put("fieldKey", fieldKey)
                put("fieldType", fieldType)
                put("phase", obj.str("phase") ?: "overall")
                put("required", obj.bool("required") ?: false)
                put("orderSeq", orderSeq)
                put("isActive", obj.bool("isActive") ?: true)
                put("createdAt", now)
                put("updatedAt", now)
            }
            dao.upsert(
                HostCustomFieldEntity(
                    id = id,
                    eventId = eventId,
                    target = target,
                    fieldKey = fieldKey,
                    orderSeq = orderSeq,
                    payloadJson = stored.toString(),
                    createdAt = now,
                    updatedAt = now
                )
            )
            return jsonRes(201, stored)
        }

        if (method == "PUT" && sub.startsWith("custom-fields/")) {
            if (!isHost) return textRes(403, "Only event host can manage custom fields")
            val fieldId = sub.removePrefix("custom-fields/")
            val dao = database.hostCustomFieldDao()
            val existing = dao.findById(eventId, fieldId) ?: return textRes(404, "Custom field not found")
            val patch = parseObjectBody(body) ?: return textRes(400, "Invalid JSON body")
            val base = parseObjectBody(existing.payloadJson) ?: JsonObject(emptyMap())
            val now = nowIso()
            val merged = buildJsonObject {
                base.forEach { (k, v) -> put(k, v) }
                patch.forEach { (k, v) ->
                    if (k != "id" && k != "eventId" && k != "target" && k != "fieldKey") {
                        put(k, v)
                    }
                }
                put("updatedAt", now)
            }
            dao.upsert(
                existing.copy(
                    orderSeq = merged.int("orderSeq") ?: existing.orderSeq,
                    payloadJson = merged.toString(),
                    updatedAt = now
                )
            )
            return jsonRes(200, merged)
        }

        if (method == "DELETE" && sub.startsWith("custom-fields/")) {
            if (!isHost) return textRes(403, "Only event host can manage custom fields")
            val fieldId = sub.removePrefix("custom-fields/")
            val dao = database.hostCustomFieldDao()
            dao.findById(eventId, fieldId) ?: return textRes(404, "Custom field not found")
            dao.deleteById(eventId, fieldId)
            return jsonRes(200, buildJsonObject { put("success", true); put("id", fieldId) })
        }

        // ---- CRDT state ----
        if (method == "GET" && sub == "crdt-state") {
            val state = database.hostCrdtStateDao().findByEvent(eventId)
            return if (state == null) {
                jsonRes(
                    200,
                    buildJsonObject {
                        put("exists", false)
                        put("eventId", eventId)
                        put("hostEpoch", 0)
                        put("snapshotRevision", 0)
                        put("snapshot", JsonNull)
                        put("updatedAt", JsonNull)
                    }
                )
            } else {
                jsonRes(
                    200,
                    buildJsonObject {
                        put("exists", true)
                        put("eventId", eventId)
                        put("hostEpoch", state.hostEpoch)
                        put("snapshotRevision", state.snapshotRevision)
                        put("snapshot", json.parseToJsonElement(state.snapshotJson))
                        put("updatedAt", state.updatedAt)
                    }
                )
            }
        }

        if (method == "PUT" && sub == "crdt-state") {
            val obj = parseObjectBody(body) ?: return jsonRes(400, buildJsonObject { put("error", "Invalid JSON body") })
            val requestedEpoch = maxOf(1, obj.int("hostEpoch") ?: 1)
            val requestedRev = obj.long("snapshotRevision") ?: 0L
            val isDelta = obj.bool("isDelta") == true
            val rawSnapEl = obj["snapshot"] ?: obj["crdtSnapshotJson"]
            val incomingSnapshot = when (rawSnapEl) {
                is JsonArray -> rawSnapEl
                is JsonPrimitive -> rawSnapEl.contentOrNull?.let { json.parseToJsonElement(it) as? JsonArray }
                else -> null
            } ?: return jsonRes(400, buildJsonObject { put("error", "snapshot array is required") })

            val dao = database.hostCrdtStateDao()
            val existing = dao.findByEvent(eventId)
            if (existing != null) {
                if (requestedEpoch < existing.hostEpoch) {
                    return jsonRes(
                        409,
                        buildJsonObject {
                            put("saved", false)
                            put("stale", true)
                            put("merged", false)
                            put("error", "stale_epoch")
                            put("eventId", eventId)
                            put("hostEpoch", existing.hostEpoch)
                            put("snapshotRevision", existing.snapshotRevision)
                        }
                    )
                }
                if (requestedEpoch == existing.hostEpoch && requestedRev > 0L && requestedRev < existing.snapshotRevision) {
                    return jsonRes(
                        409,
                        buildJsonObject {
                            put("saved", false)
                            put("stale", true)
                            put("merged", false)
                            put("error", "stale_revision")
                            put("eventId", eventId)
                            put("hostEpoch", existing.hostEpoch)
                            put("snapshotRevision", existing.snapshotRevision)
                        }
                    )
                }
            }

            val finalSnapshot: JsonArray
            val merged: Boolean
            if (isDelta && existing != null) {
                val base = try {
                    json.parseToJsonElement(existing.snapshotJson) as? JsonArray
                } catch (_: Exception) {
                    null
                }
                if (base != null) {
                    finalSnapshot = mergeDeltaSnapshot(base, incomingSnapshot)
                    merged = true
                } else {
                    finalSnapshot = incomingSnapshot
                    merged = false
                }
            } else {
                finalSnapshot = incomingSnapshot
                merged = false
            }

            val effectiveRev = when {
                existing == null -> maxOf(1L, requestedRev)
                requestedEpoch > existing.hostEpoch -> maxOf(requestedRev, existing.snapshotRevision + 1L)
                requestedRev == existing.snapshotRevision && requestedRev > 0L -> existing.snapshotRevision + 1L
                merged -> maxOf(requestedRev, existing.snapshotRevision + 1L)
                else -> maxOf(requestedRev, existing.snapshotRevision + 1L)
            }
            val now = nowIso()
            dao.upsert(
                HostCrdtStateEntity(
                    eventId = eventId,
                    hostEpoch = requestedEpoch,
                    snapshotRevision = effectiveRev,
                    snapshotJson = finalSnapshot.toString(),
                    updatedAt = now
                )
            )
            return jsonRes(
                200,
                buildJsonObject {
                    put("saved", true)
                    put("stale", false)
                    put("merged", merged)
                    put("eventId", eventId)
                    put("hostEpoch", requestedEpoch)
                    put("snapshotRevision", effectiveRev)
                    put(
                        "projectedCounts",
                        buildJsonObject {
                            put("pit_records", 0)
                            put("team_tags", 0)
                            put("custom_fields", 0)
                            put("schedules", 0)
                            put("assignments", 0)
                            put("scouting_records", 0)
                        }
                    )
                }
            )
        }

        return textRes(404, "Not found: $method /events/$eventId/$sub")
    }

    private suspend fun upsertScoutingRecordFromJson(
        obj: JsonObject,
        caller: HostUserEntity,
        forceSynced: Boolean
    ): LanHttpResponseDto? {
        val eventId = obj.str("eventId")?.trim().orEmpty()
        if (eventId.isEmpty()) return textRes(400, "Event ID cannot be blank")
        val evt = database.hostEventDao().findById(eventId)
            ?: return textRes(403, "Not a member of this event")
        val isHost = evt.hostId == caller.id
        if (!isHost && !isMember(eventId, caller.id)) {
            return textRes(403, "Not a member of this event")
        }
        val matchNumber = obj.int("matchNumber") ?: 0
        val teamNumber = obj.int("teamNumber") ?: 0
        if (matchNumber <= 0 || teamNumber <= 0) {
            return textRes(400, "Invalid matchNumber or teamNumber")
        }
        val id = obj.str("id")?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        val dao = database.hostScoutingRecordDao()
        val existing = dao.findById(id)
        if (existing != null && existing.eventId != eventId) {
            return textRes(403, "Record belongs to another event")
        }
        val incomingScoutId = obj.str("scoutId")?.trim().orEmpty()
        val scoutId = if (isHost && incomingScoutId.isNotEmpty()) incomingScoutId else caller.id
        if (!isHost && existing != null && existing.scoutId != caller.id) {
            return textRes(403, "Cannot modify another scout's record")
        }
        val incomingVersion = maxOf(1, obj.int("version") ?: 1)
        val now = nowIso()
        val incomingUpdatedAt = obj.str("updatedAt")?.takeIf { it.isNotBlank() } ?: now
        if (existing != null) {
            if (incomingVersion < existing.version) return null
            if (incomingVersion == existing.version && incomingUpdatedAt < existing.updatedAt) return null
        }
        val entity = HostScoutingRecordEntity(
            id = id,
            eventId = eventId,
            scoutId = scoutId,
            scoutName = obj.str("scoutName")?.takeIf { it.isNotBlank() } ?: caller.username,
            matchNumber = matchNumber,
            teamNumber = teamNumber,
            autoScore = obj.int("autoScore") ?: 0,
            teleopScore = obj.int("teleopScore") ?: 0,
            endgameScore = obj.int("endgameScore") ?: 0,
            totalScore = obj.int("totalScore") ?: 0,
            notes = obj.str("notes").orEmpty(),
            rawData = obj.str("rawData").orEmpty().ifEmpty { "{}" },
            syncStatus = if (forceSynced) "SYNCED" else (obj.str("syncStatus") ?: "SYNCED"),
            isBroken = obj.bool("isBroken") ?: false,
            isDeleted = obj.bool("isDeleted") ?: false,
            version = incomingVersion,
            authorPubKey = obj.str("authorPubKey"),
            authorSig = obj.str("authorSig"),
            hostSig = obj.str("hostSig") ?: existing?.hostSig,
            createdAt = existing?.createdAt ?: (obj.str("createdAt") ?: now),
            updatedAt = incomingUpdatedAt
        )
        dao.upsert(entity)
        return null
    }

    private suspend fun upsertPitRecordFromJson(
        eventId: String,
        obj: JsonObject,
        caller: HostUserEntity,
        isHost: Boolean
    ): HostPitRecordEntity? {
        val teamNumber = obj.int("teamNumber")?.takeIf { it > 0 } ?: return null
        val dao = database.hostPitDao()
        val existing = dao.find(eventId, teamNumber)
        val id = obj.str("id")?.takeIf { it.isNotBlank() } ?: existing?.id ?: UUID.randomUUID().toString()
        val existingById = dao.findById(id)
        if (existingById != null && existingById.eventId != eventId) {
            throw IllegalArgumentException("Pit record ID belongs to another event")
        }
        val incomingDeleted = obj.bool("isDeleted") ?: false
        if (incomingDeleted && existing != null && existing.scoutId.isNotEmpty() && !isHost && existing.scoutId != caller.id) {
            throw IllegalArgumentException("Only the pit record author or event host can delete this pit record")
        }
        val incomingVersion = maxOf(1, obj.int("version") ?: 1)
        val now = nowIso()
        val incomingUpdatedAt = obj.str("updatedAt")?.takeIf { it.isNotBlank() } ?: now
        if (existing != null) {
            if (incomingVersion < existing.version) return existing
            if (incomingVersion == existing.version && incomingUpdatedAt < existing.updatedAt) return existing
        }
        val scoutId = obj.str("scoutId")?.takeIf { it.isNotBlank() } ?: caller.id
        val scoutName = obj.str("scoutName")?.takeIf { it.isNotBlank() } ?: caller.username
        val storedJson = buildJsonObject {
            obj.forEach { (k, v) -> put(k, v) }
            put("id", id)
            put("eventId", eventId)
            put("teamNumber", teamNumber)
            put("scoutId", scoutId)
            put("scoutName", scoutName)
            put("version", incomingVersion)
            put("isDeleted", incomingDeleted)
            put("createdAt", existing?.createdAt ?: (obj.str("createdAt") ?: now))
            put("updatedAt", incomingUpdatedAt)
        }
        val entity = HostPitRecordEntity(
            eventId = eventId,
            teamNumber = teamNumber,
            id = id,
            scoutId = scoutId,
            scoutName = scoutName,
            payloadJson = storedJson.toString(),
            version = incomingVersion,
            isDeleted = incomingDeleted,
            createdAt = existing?.createdAt ?: now,
            updatedAt = incomingUpdatedAt
        )
        dao.upsertRecord(entity)
        return entity
    }

    private suspend fun applyAssignments(eventId: String, arr: JsonArray, now: String): Int {
        val dao = database.hostScheduleDao()
        var count = 0
        for (el in arr) {
            val item = el as? JsonObject ?: continue
            val matchNumber = item.int("matchNumber") ?: 0
            val station = item.str("station")?.trim().orEmpty()
            if (matchNumber <= 0 || station.isEmpty()) continue
            val level = normalizeTournamentLevel(item.str("tournamentLevel"))
            val rawSeries = item.int("series") ?: 0
            if (rawSeries < 0) throw IllegalArgumentException("series must be >= 0")
            val series = if (level == "QUALIFICATION") 0 else rawSeries
            val id = item.str("id")?.takeIf { it.isNotBlank() } ?: assignmentId(eventId, level, series, matchNumber, station)
            val scoutId = item.str("scoutId")?.trim()?.ifEmpty { null }
            val scoutName = item.str("scoutName")?.trim()?.ifEmpty { null }
            dao.upsertAssignment(
                HostAssignmentEntity(
                    eventId = eventId,
                    tournamentLevel = level,
                    series = series,
                    matchNumber = matchNumber,
                    station = station,
                    id = id,
                    teamNumber = item.int("teamNumber") ?: 0,
                    scoutId = scoutId,
                    scoutName = scoutName,
                    updatedAt = now
                )
            )
            count++
        }
        return count
    }

    private suspend fun deleteEventCascade(eventId: String) {
        database.withTransaction {
            database.hostCrdtStateDao().deleteByEvent(eventId)
            database.hostScoutingRecordDao().deleteByEvent(eventId)
            database.hostPitDao().deleteRecordsByEvent(eventId)
            database.hostPitDao().deleteOfficialTeamsByEvent(eventId)
            database.hostScheduleDao().deleteAssignmentsByEvent(eventId)
            database.hostScheduleDao().deleteSchedulesByEvent(eventId)
            database.hostCustomFieldDao().deleteByEvent(eventId)
            database.hostTagAndBanDao().deleteTagsByEvent(eventId)
            database.hostTagAndBanDao().deleteBansByEvent(eventId)
            database.hostPitPhotoDao().deleteByEvent(eventId)
            database.hostEventMemberDao().deleteByEvent(eventId)
            database.hostEventDao().deleteById(eventId)
        }
        photoStore.deletePhotosForEvent(eventId)
    }

    private suspend fun findEventByInviteCodeOrLegacy(code: String): HostEventEntity? {
        val dao = database.hostEventDao()
        dao.findByInviteCode(code)?.let { return it }
        if (InviteCodeUtil.isLegacy6(code)) {
            val upgraded = InviteCodeUtil.upgradeLegacyCode(code)
            val hit = dao.findByInviteCode(upgraded)
            if (hit != null && !hit.id.startsWith("ext_") && hit.hostId != EXTERNAL_HOST_ID) {
                return hit
            }
        }
        return null
    }

    private suspend fun generateUniqueInviteCode(): String {
        val dao = database.hostEventDao()
        repeat(16) {
            val candidate = InviteCodeUtil.generate()
            if (dao.findByInviteCode(candidate) == null) return candidate
        }
        return InviteCodeUtil.generate()
    }

    private suspend fun isMember(eventId: String, userId: String): Boolean {
        val evt = database.hostEventDao().findById(eventId) ?: return false
        if (evt.hostId == userId) return true
        return database.hostEventMemberDao().find(eventId, userId) != null
    }

    private suspend fun ensurePlaceholderUser(userId: String, username: String) {
        val dao = database.hostUserDao()
        if (dao.findById(userId) != null) return
        val now = nowIso()
        dao.upsert(
            HostUserEntity(
                id = userId,
                username = username,
                normalizedUsername = username.trim().lowercase(Locale.ROOT),
                passwordHash = "",
                passwordSalt = "",
                token = "",
                isPlaceholder = true,
                createdAt = now,
                updatedAt = now
            )
        )
    }

    private suspend fun resolveAuthenticatedUser(headers: Map<String, String>): HostUserEntity? {
        val auth = headers.entries.firstOrNull { it.key.equals("authorization", ignoreCase = true) }?.value
            ?: return null
        if (!auth.startsWith("Bearer ", ignoreCase = true)) return null
        val token = auth.substring(7).trim()
        if (token.isEmpty()) return null
        return database.hostUserDao().findByToken(token)
    }

    private fun mergeDeltaSnapshot(base: JsonArray, delta: JsonArray): JsonArray {
        val baseTablesStamp = base.getOrNull(0) as? JsonArray ?: return delta
        val deltaTablesStamp = delta.getOrNull(0) as? JsonArray ?: return base
        val baseTables = (baseTablesStamp.getOrNull(0) as? JsonObject)?.toMutableMap() ?: mutableMapOf()
        val deltaTables = (deltaTablesStamp.getOrNull(0) as? JsonObject) ?: emptyMap()

        for ((tableId, deltaTableEl) in deltaTables) {
            val deltaTableStamp = deltaTableEl as? JsonArray ?: continue
            val deltaRows = deltaTableStamp.getOrNull(0) as? JsonObject ?: continue
            val existingTableStamp = baseTables[tableId] as? JsonArray
            val mergedRows = (existingTableStamp?.getOrNull(0) as? JsonObject)?.toMutableMap() ?: mutableMapOf()
            for ((rowId, deltaRowEl) in deltaRows) {
                mergedRows[rowId] = deltaRowEl
            }
            baseTables[tableId] = buildJsonArray {
                add(JsonObject(mergedRows))
                if (deltaTableStamp.size > 1) add(deltaTableStamp[1])
                else if (existingTableStamp != null && existingTableStamp.size > 1) add(existingTableStamp[1])
            }
        }

        val mergedValues = delta.getOrNull(1) ?: base.getOrNull(1) ?: buildJsonArray { add(JsonObject(emptyMap())) }
        return buildJsonArray {
            add(
                buildJsonArray {
                    add(JsonObject(baseTables))
                    if (deltaTablesStamp.size > 1) add(deltaTablesStamp[1])
                }
            )
            add(mergedValues)
        }
    }

    // ---- Password & token helpers ----
    private fun generateSaltBase64(): String {
        val salt = ByteArray(16)
        random.nextBytes(salt)
        return Base64.getEncoder().encodeToString(salt)
    }

    private fun hashPassword(password: String, saltBase64: String): String {
        val salt = Base64.getDecoder().decode(saltBase64)
        val spec = PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LEN_BITS)
        val derived = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        return Base64.getEncoder().encodeToString(derived)
    }

    private fun verifyPassword(password: String, saltBase64: String, expectedHashBase64: String): Boolean {
        if (saltBase64.isEmpty() || expectedHashBase64.isEmpty()) return false
        val actual = hashPassword(password, saltBase64).toByteArray(Charsets.UTF_8)
        val expected = expectedHashBase64.toByteArray(Charsets.UTF_8)
        return MessageDigest.isEqual(actual, expected)
    }

    private fun generateToken(): String {
        val bytes = ByteArray(32)
        random.nextBytes(bytes)
        return "ah_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    private fun deterministicUserId(normalizedUsername: String): String {
        return UUID.nameUUIDFromBytes("sp27:user:$normalizedUsername".toByteArray(Charsets.UTF_8)).toString()
    }

    // ---- JSON mappers ----
    private fun userAuthJson(user: HostUserEntity) = buildJsonObject {
        put("id", user.id)
        put("username", user.username)
        put("token", user.token)
    }

    private fun eventToJson(evt: HostEventEntity) = buildJsonObject {
        put("id", evt.id)
        put("name", evt.name)
        put("inviteCode", evt.inviteCode)
        put("hostId", evt.hostId)
        if (evt.ftcYear != null) put("ftcYear", evt.ftcYear) else put("ftcYear", JsonNull)
        if (evt.ftcEventCode != null) put("ftcEventCode", evt.ftcEventCode) else put("ftcEventCode", JsonNull)
        put("hasCustomTurn", evt.customTurnJson != null)
        put("customTurnConfig", evt.customTurnJson?.let { json.parseToJsonElement(it) } ?: JsonNull)
    }

    private fun recordToJson(r: HostScoutingRecordEntity) = buildJsonObject {
        put("id", r.id)
        put("eventId", r.eventId)
        put("scoutId", r.scoutId)
        put("scoutName", r.scoutName)
        put("matchNumber", r.matchNumber)
        put("teamNumber", r.teamNumber)
        put("autoScore", r.autoScore)
        put("teleopScore", r.teleopScore)
        put("endgameScore", r.endgameScore)
        put("totalScore", r.totalScore)
        put("notes", r.notes)
        put("rawData", r.rawData)
        put("syncStatus", r.syncStatus)
        put("isBroken", r.isBroken)
        put("isDeleted", r.isDeleted)
        put("version", r.version)
        if (r.authorPubKey != null) put("authorPubKey", r.authorPubKey)
        if (r.authorSig != null) put("authorSig", r.authorSig)
        if (r.hostSig != null) put("hostSig", r.hostSig)
        put("createdAt", r.createdAt)
        put("updatedAt", r.updatedAt)
    }

    private fun officialTeamToJson(t: HostOfficialTeamEntity) = buildJsonObject {
        put("eventId", t.eventId)
        put("teamNumber", t.teamNumber)
        put("nameFull", t.nameFull)
        if (t.robotName != null) put("robotName", t.robotName)
        if (t.city != null) put("city", t.city)
        if (t.country != null) put("country", t.country)
        put("updatedAt", t.updatedAt)
    }

    private fun scheduleToJson(s: HostScheduleEntity) = buildJsonObject {
        put("id", s.id)
        put("eventId", s.eventId)
        put("matchNumber", s.matchNumber)
        put("tournamentLevel", s.tournamentLevel)
        put("series", s.series)
        if (s.description != null) put("description", s.description) else put("description", JsonNull)
        put("red1", s.red1)
        put("red2", s.red2)
        put("blue1", s.blue1)
        put("blue2", s.blue2)
        put("createdAt", s.createdAt)
    }

    private fun assignmentToJson(a: HostAssignmentEntity) = buildJsonObject {
        put("id", a.id)
        put("eventId", a.eventId)
        put("matchNumber", a.matchNumber)
        put("tournamentLevel", a.tournamentLevel)
        put("series", a.series)
        put("station", a.station)
        put("teamNumber", a.teamNumber)
        if (a.scoutId != null) put("scoutId", a.scoutId) else put("scoutId", JsonNull)
        if (a.scoutName != null) put("scoutName", a.scoutName) else put("scoutName", JsonNull)
        put("updatedAt", a.updatedAt)
    }

    private fun tagToJson(t: HostTeamTagEntity) = buildJsonObject {
        put("id", t.id)
        put("eventId", t.eventId)
        put("teamNumber", t.teamNumber)
        put("tag", t.tag)
        put("color", t.color)
        put("isPreset", false)
        put("createdBy", t.createdBy)
        put("createdAt", t.createdAt)
        put("updatedAt", t.updatedAt)
    }

    private fun parseObjectBody(raw: String?): JsonObject? {
        if (raw.isNullOrBlank()) return null
        return try {
            json.parseToJsonElement(raw) as? JsonObject
        } catch (_: Exception) {
            null
        }
    }

    private fun parseArrayBody(raw: String?): JsonArray? {
        if (raw.isNullOrBlank()) return null
        return try {
            json.parseToJsonElement(raw) as? JsonArray
        } catch (_: Exception) {
            null
        }
    }

    private fun parseQuery(qs: String): Map<String, String> {
        val out = linkedMapOf<String, String>()
        for (pair in qs.split('&')) {
            if (pair.isEmpty()) continue
            val idx = pair.indexOf('=')
            val k = if (idx >= 0) pair.substring(0, idx) else pair
            val v = if (idx >= 0) pair.substring(idx + 1) else ""
            out[decodePathSegment(k)] = decodePathSegment(v)
        }
        return out
    }

    private fun decodePathSegment(s: String): String {
        return try {
            java.net.URLDecoder.decode(s, Charsets.UTF_8.name())
        } catch (_: Exception) {
            s
        }
    }

    private fun normalizeTournamentLevel(raw: String?): String {
        val upper = raw?.trim()?.uppercase(Locale.ROOT).orEmpty()
        return when {
            upper.contains("PLAYOFF") || upper.contains("SEMI") || upper.contains("FINAL") -> "PLAYOFF"
            else -> "QUALIFICATION"
        }
    }

    private fun scheduleId(eventId: String, level: String, series: Int, matchNumber: Int): String =
        if (series > 0) "${eventId}_${level}_S${series}_$matchNumber" else "${eventId}_${level}_$matchNumber"

    private fun assignmentId(eventId: String, level: String, series: Int, matchNumber: Int, station: String): String =
        if (series > 0) "${eventId}_${level}_S${series}_${matchNumber}_$station" else "${eventId}_${level}_${matchNumber}_$station"

    private fun nowIso(): String = Instant.now().toString()

    private fun jsonRes(status: Int, el: JsonElement) = LanHttpResponseDto(
        status = status,
        statusText = statusTextFor(status),
        headers = mapOf("Content-Type" to "application/json"),
        body = el.toString()
    )

    private fun textRes(status: Int, text: String) = LanHttpResponseDto(
        status = status,
        statusText = statusTextFor(status),
        headers = mapOf("Content-Type" to "text/plain; charset=utf-8"),
        body = text
    )

    private fun statusTextFor(status: Int): String = when (status) {
        200 -> "OK"
        201 -> "Created"
        204 -> "No Content"
        400 -> "Bad Request"
        401 -> "Unauthorized"
        403 -> "Forbidden"
        404 -> "Not Found"
        409 -> "Conflict"
        else -> "Error"
    }

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun JsonObject.int(key: String): Int? {
        val p = this[key] as? JsonPrimitive ?: return null
        if (p is JsonNull) return null
        return p.intOrNull ?: p.doubleOrNull?.toInt()
    }

    private fun JsonObject.long(key: String): Long? {
        val p = this[key] as? JsonPrimitive ?: return null
        if (p is JsonNull) return null
        return p.longOrNull ?: p.doubleOrNull?.toLong()
    }

    private fun JsonObject.bool(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.booleanOrNull

    private class TransactionAbortException(val response: LanHttpResponseDto) : RuntimeException()

    companion object {
        private const val EXTERNAL_HOST_ID = "external_host"
        private const val MAX_TAGS_PER_TEAM = 15
        private const val PBKDF2_ITERATIONS = 10_000
        private const val PBKDF2_KEY_LEN_BITS = 256
        private val EVENT_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,128}$")
        private val INVITE_CODE_PARAM_REGEX = Regex("^[A-Za-z0-9_-]{1,32}$")
        private val FTC_EVENT_CODE_REGEX = Regex("^[A-Za-z0-9_-]{1,32}$")
        private val FIELD_KEY_REGEX = Regex("^[a-z0-9_]{1,100}$")
        private val EVENT_ROOT_REGEX = Regex("^/events/([^/]+)$")
        private val EVENT_SUB_REGEX = Regex("^/events/([^/]+)/(.+)$")
        private val TEAM_TAG_POST_REGEX = Regex("^teams/([^/]+)/tags$")
        private val TEAM_TAG_DELETE_REGEX = Regex("^teams/([^/]+)/tags/([^/]+)$")
        private val ASCII_TAG_REGEX = Regex("^[A-Za-z0-9 _#-]+$")
        private val TAG_CHAR_REGEX = Regex("^[\\p{L}\\p{N} _#-]+$")
        private val ALLOWED_TAG_COLORS = setOf("red", "orange", "green", "blue", "purple", "gray", "yellow")
    }
}
