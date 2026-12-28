package com.bear27570.scoutingpro.storage

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface HostUserDao {
    @Query("SELECT * FROM host_users WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): HostUserEntity?

    @Query("SELECT * FROM host_users WHERE normalizedUsername = :normalized AND isPlaceholder = 0 LIMIT 1")
    suspend fun findRegisteredByNormalizedUsername(normalized: String): HostUserEntity?

    @Query("SELECT * FROM host_users WHERE token = :token AND isPlaceholder = 0 LIMIT 1")
    suspend fun findByToken(token: String): HostUserEntity?

    @Query("SELECT COUNT(*) FROM host_users WHERE isPlaceholder = 0")
    suspend fun countRegistered(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(user: HostUserEntity)

    @Query("DELETE FROM host_users WHERE id = :id")
    suspend fun deleteById(id: String)
}

@Dao
interface HostEventDao {
    @Query("SELECT * FROM host_events ORDER BY updatedAt DESC")
    suspend fun listAll(): List<HostEventEntity>

    @Query(
        """
        SELECT e.* FROM host_events e
        INNER JOIN host_event_members m ON m.eventId = e.id
        WHERE m.userId = :userId
        ORDER BY e.updatedAt DESC
        """
    )
    suspend fun listForUser(userId: String): List<HostEventEntity>

    @Query("SELECT * FROM host_events WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): HostEventEntity?

    @Query("SELECT * FROM host_events WHERE inviteCode = :code LIMIT 1")
    suspend fun findByInviteCode(code: String): HostEventEntity?

    @Query("SELECT COUNT(*) FROM host_events")
    suspend fun countAll(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(event: HostEventEntity)

    @Query("DELETE FROM host_events WHERE id = :id")
    suspend fun deleteById(id: String)
}

@Dao
interface HostEventMemberDao {
    @Query("SELECT * FROM host_event_members WHERE eventId = :eventId ORDER BY isHost DESC, joinedAt ASC")
    suspend fun listByEvent(eventId: String): List<HostEventMemberEntity>

    @Query("SELECT * FROM host_event_members WHERE eventId = :eventId AND userId = :userId LIMIT 1")
    suspend fun find(eventId: String, userId: String): HostEventMemberEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(member: HostEventMemberEntity)

    @Query("DELETE FROM host_event_members WHERE eventId = :eventId AND userId = :userId")
    suspend fun delete(eventId: String, userId: String)

    @Query("DELETE FROM host_event_members WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)

    @Query("UPDATE host_event_members SET username = :username WHERE userId = :userId")
    suspend fun updateUsernameForUser(userId: String, username: String)
}

@Dao
interface HostCrdtStateDao {
    @Query("SELECT * FROM host_crdt_state WHERE eventId = :eventId LIMIT 1")
    suspend fun findByEvent(eventId: String): HostCrdtStateEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(state: HostCrdtStateEntity)

    @Query("DELETE FROM host_crdt_state WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)
}

@Dao
interface HostScoutingRecordDao {
    @Query("SELECT * FROM host_scouting_records WHERE eventId = :eventId ORDER BY matchNumber ASC, teamNumber ASC")
    suspend fun listByEvent(eventId: String): List<HostScoutingRecordEntity>

    @Query("SELECT * FROM host_scouting_records WHERE eventId = :eventId AND syncStatus = 'PENDING' ORDER BY matchNumber ASC")
    suspend fun listPendingByEvent(eventId: String): List<HostScoutingRecordEntity>

    @Query("SELECT * FROM host_scouting_records WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): HostScoutingRecordEntity?

    @Query("SELECT COUNT(*) FROM host_scouting_records")
    suspend fun countAll(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(record: HostScoutingRecordEntity)

    @Query("UPDATE host_scouting_records SET syncStatus = 'SYNCED', updatedAt = :updatedAt WHERE id = :id AND scoutId = :userId")
    suspend fun markSyncedForUser(id: String, userId: String, updatedAt: String)

    @Query("UPDATE host_scouting_records SET scoutName = :username, version = version + 1, updatedAt = :updatedAt WHERE scoutId = :userId")
    suspend fun updateScoutNameForUser(userId: String, username: String, updatedAt: String)

    @Query(
        """
        UPDATE host_scouting_records
        SET scoutId = :newScoutId, scoutName = :newScoutName, authorPubKey = NULL, authorSig = NULL, version = version + 1, updatedAt = :updatedAt
        WHERE eventId = :eventId AND scoutId = :oldScoutId
        """
    )
    suspend fun migrateScout(eventId: String, oldScoutId: String, newScoutId: String, newScoutName: String, updatedAt: String)

    @Query("DELETE FROM host_scouting_records WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)
}

@Dao
interface HostPitDao {
    @Query("SELECT * FROM host_pit_records WHERE eventId = :eventId AND isDeleted = 0 ORDER BY teamNumber ASC")
    suspend fun listActiveByEvent(eventId: String): List<HostPitRecordEntity>

    @Query("SELECT * FROM host_pit_records WHERE eventId = :eventId ORDER BY teamNumber ASC")
    suspend fun listAllByEvent(eventId: String): List<HostPitRecordEntity>

    @Query("SELECT * FROM host_pit_records WHERE eventId = :eventId AND teamNumber = :teamNumber LIMIT 1")
    suspend fun find(eventId: String, teamNumber: Int): HostPitRecordEntity?

    @Query("SELECT * FROM host_pit_records WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): HostPitRecordEntity?

    @Query("SELECT COUNT(*) FROM host_pit_records WHERE isDeleted = 0")
    suspend fun countActive(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertRecord(record: HostPitRecordEntity)

    @Query("UPDATE host_pit_records SET scoutName = :username, version = version + 1, updatedAt = :updatedAt WHERE scoutId = :userId")
    suspend fun updateScoutNameForUser(userId: String, username: String, updatedAt: String)

    @Query(
        """
        UPDATE host_pit_records
        SET scoutId = :newScoutId, scoutName = :newScoutName, version = version + 1, updatedAt = :updatedAt
        WHERE eventId = :eventId AND scoutId = :oldScoutId
        """
    )
    suspend fun migrateScout(eventId: String, oldScoutId: String, newScoutId: String, newScoutName: String, updatedAt: String)

    @Query("DELETE FROM host_pit_records WHERE eventId = :eventId")
    suspend fun deleteRecordsByEvent(eventId: String)

    @Query("SELECT * FROM host_official_teams WHERE eventId = :eventId ORDER BY teamNumber ASC")
    suspend fun listOfficialTeams(eventId: String): List<HostOfficialTeamEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertOfficialTeams(teams: List<HostOfficialTeamEntity>)

    @Query("DELETE FROM host_official_teams WHERE eventId = :eventId")
    suspend fun deleteOfficialTeamsByEvent(eventId: String)
}

@Dao
interface HostScheduleDao {
    @Query("SELECT * FROM host_schedules WHERE eventId = :eventId ORDER BY CASE WHEN tournamentLevel = 'QUALIFICATION' THEN 0 WHEN tournamentLevel = 'PLAYOFF' THEN 1 ELSE 2 END, series ASC, matchNumber ASC")
    suspend fun listSchedules(eventId: String): List<HostScheduleEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSchedule(item: HostScheduleEntity)

    @Query("DELETE FROM host_schedules WHERE eventId = :eventId")
    suspend fun deleteSchedulesByEvent(eventId: String)

    @Query("SELECT * FROM host_assignments WHERE eventId = :eventId ORDER BY CASE WHEN tournamentLevel = 'QUALIFICATION' THEN 0 WHEN tournamentLevel = 'PLAYOFF' THEN 1 ELSE 2 END, series ASC, matchNumber ASC, station ASC")
    suspend fun listAssignments(eventId: String): List<HostAssignmentEntity>

    @Query("SELECT * FROM host_assignments WHERE eventId = :eventId AND tournamentLevel = :level AND series = :series AND matchNumber = :matchNumber AND station = :station LIMIT 1")
    suspend fun findAssignment(eventId: String, level: String, series: Int, matchNumber: Int, station: String): HostAssignmentEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAssignment(item: HostAssignmentEntity)

    @Query("UPDATE host_assignments SET scoutName = :username, updatedAt = :updatedAt WHERE scoutId = :userId")
    suspend fun updateScoutNameForUser(userId: String, username: String, updatedAt: String)

    @Query("UPDATE host_assignments SET scoutId = :newScoutId, scoutName = :newScoutName, updatedAt = :updatedAt WHERE eventId = :eventId AND scoutId = :oldScoutId")
    suspend fun migrateScout(eventId: String, oldScoutId: String, newScoutId: String, newScoutName: String, updatedAt: String)

    @Query("DELETE FROM host_assignments WHERE eventId = :eventId")
    suspend fun deleteAssignmentsByEvent(eventId: String)
}

@Dao
interface HostCustomFieldDao {
    @Query("SELECT * FROM host_custom_fields WHERE eventId = :eventId ORDER BY orderSeq ASC, createdAt ASC")
    suspend fun listByEvent(eventId: String): List<HostCustomFieldEntity>

    @Query("SELECT * FROM host_custom_fields WHERE eventId = :eventId AND id = :id LIMIT 1")
    suspend fun findById(eventId: String, id: String): HostCustomFieldEntity?

    @Query("SELECT * FROM host_custom_fields WHERE eventId = :eventId AND target = :target AND fieldKey = :fieldKey LIMIT 1")
    suspend fun findByKey(eventId: String, target: String, fieldKey: String): HostCustomFieldEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(field: HostCustomFieldEntity)

    @Query("DELETE FROM host_custom_fields WHERE eventId = :eventId AND id = :id")
    suspend fun deleteById(eventId: String, id: String)

    @Query("DELETE FROM host_custom_fields WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)
}

@Dao
interface HostTagAndBanDao {
    @Query("SELECT * FROM host_team_tags WHERE eventId = :eventId ORDER BY teamNumber ASC, tag ASC")
    suspend fun listTags(eventId: String): List<HostTeamTagEntity>

    @Query("SELECT * FROM host_team_tags WHERE eventId = :eventId AND teamNumber = :teamNumber")
    suspend fun listTagsForTeam(eventId: String, teamNumber: Int): List<HostTeamTagEntity>

    @Query("SELECT * FROM host_team_tags WHERE eventId = :eventId AND teamNumber = :teamNumber AND tag = :tag LIMIT 1")
    suspend fun findTag(eventId: String, teamNumber: Int, tag: String): HostTeamTagEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTag(tag: HostTeamTagEntity)

    @Query("DELETE FROM host_team_tags WHERE eventId = :eventId AND teamNumber = :teamNumber AND tag = :tag")
    suspend fun deleteTag(eventId: String, teamNumber: Int, tag: String)

    @Query("UPDATE host_team_tags SET createdBy = :newScoutId, updatedAt = :updatedAt WHERE eventId = :eventId AND createdBy = :oldScoutId")
    suspend fun migrateTagCreator(eventId: String, oldScoutId: String, newScoutId: String, updatedAt: String)

    @Query("DELETE FROM host_team_tags WHERE eventId = :eventId")
    suspend fun deleteTagsByEvent(eventId: String)

    @Query("SELECT teamNumber FROM host_banned_teams WHERE eventId = :eventId ORDER BY teamNumber ASC")
    suspend fun listBannedTeams(eventId: String): List<Int>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun banTeam(entity: HostBannedTeamEntity)

    @Query("DELETE FROM host_banned_teams WHERE eventId = :eventId AND teamNumber = :teamNumber")
    suspend fun unbanTeam(eventId: String, teamNumber: Int)

    @Query("DELETE FROM host_banned_teams WHERE eventId = :eventId")
    suspend fun deleteBansByEvent(eventId: String)
}

@Dao
interface HostPitPhotoDao {
    @Query("SELECT * FROM host_pit_photos WHERE eventId = :eventId AND photoKey = :photoKey LIMIT 1")
    suspend fun find(eventId: String, photoKey: String): HostPitPhotoEntity?

    @Query("SELECT COUNT(*) FROM host_pit_photos")
    suspend fun countAll(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(photo: HostPitPhotoEntity)

    @Query("DELETE FROM host_pit_photos WHERE eventId = :eventId AND photoKey = :photoKey")
    suspend fun delete(eventId: String, photoKey: String)

    @Query("DELETE FROM host_pit_photos WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)
}
