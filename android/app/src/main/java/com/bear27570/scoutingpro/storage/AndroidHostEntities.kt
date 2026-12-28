package com.bear27570.scoutingpro.storage

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
    tableName = "host_users",
    indices = [Index(value = ["normalizedUsername"])]
)
data class HostUserEntity(
    @PrimaryKey val id: String,
    val username: String,
    val normalizedUsername: String,
    val passwordHash: String,
    val passwordSalt: String,
    val token: String,
    val isPlaceholder: Boolean = false,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_events",
    indices = [Index(value = ["inviteCode"], unique = true)]
)
data class HostEventEntity(
    @PrimaryKey val id: String,
    val name: String,
    val inviteCode: String,
    val hostId: String,
    val ftcYear: Int? = null,
    val ftcEventCode: String? = null,
    val customTurnJson: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_event_members",
    primaryKeys = ["eventId", "userId"],
    indices = [Index(value = ["userId"])]
)
data class HostEventMemberEntity(
    val eventId: String,
    val userId: String,
    val username: String,
    val isHost: Boolean,
    val joinedAt: String
)

@Entity(tableName = "host_crdt_state")
data class HostCrdtStateEntity(
    @PrimaryKey val eventId: String,
    val hostEpoch: Int,
    val snapshotRevision: Long,
    val snapshotJson: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_scouting_records",
    indices = [
        Index(value = ["eventId"]),
        Index(value = ["eventId", "syncStatus"]),
        Index(value = ["eventId", "scoutId"])
    ]
)
data class HostScoutingRecordEntity(
    @PrimaryKey val id: String,
    val eventId: String,
    val scoutId: String,
    val scoutName: String,
    val matchNumber: Int,
    val teamNumber: Int,
    val autoScore: Int,
    val teleopScore: Int,
    val endgameScore: Int,
    val totalScore: Int,
    val notes: String,
    val rawData: String,
    val syncStatus: String,
    val isBroken: Boolean,
    val isDeleted: Boolean,
    val version: Int,
    val authorPubKey: String? = null,
    val authorSig: String? = null,
    val hostSig: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_pit_records",
    primaryKeys = ["eventId", "teamNumber"],
    indices = [Index(value = ["id"], unique = false)]
)
data class HostPitRecordEntity(
    val eventId: String,
    val teamNumber: Int,
    val id: String,
    val scoutId: String,
    val scoutName: String,
    val payloadJson: String,
    val version: Int,
    val isDeleted: Boolean,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_official_teams",
    primaryKeys = ["eventId", "teamNumber"]
)
data class HostOfficialTeamEntity(
    val eventId: String,
    val teamNumber: Int,
    val nameFull: String,
    val robotName: String? = null,
    val city: String? = null,
    val country: String? = null,
    val updatedAt: String
)

@Entity(
    tableName = "host_schedules",
    primaryKeys = ["eventId", "tournamentLevel", "series", "matchNumber"],
    indices = [Index(value = ["eventId"])]
)
data class HostScheduleEntity(
    val eventId: String,
    val tournamentLevel: String,
    val series: Int,
    val matchNumber: Int,
    val id: String,
    val description: String? = null,
    val red1: Int,
    val red2: Int,
    val blue1: Int,
    val blue2: Int,
    val createdAt: String
)

@Entity(
    tableName = "host_assignments",
    primaryKeys = ["eventId", "tournamentLevel", "series", "matchNumber", "station"],
    indices = [Index(value = ["eventId"])]
)
data class HostAssignmentEntity(
    val eventId: String,
    val tournamentLevel: String,
    val series: Int,
    val matchNumber: Int,
    val station: String,
    val id: String,
    val teamNumber: Int,
    val scoutId: String? = null,
    val scoutName: String? = null,
    val updatedAt: String
)

@Entity(
    tableName = "host_custom_fields",
    indices = [
        Index(value = ["eventId"]),
        Index(value = ["eventId", "target", "fieldKey"], unique = true)
    ]
)
data class HostCustomFieldEntity(
    @PrimaryKey val id: String,
    val eventId: String,
    val target: String,
    val fieldKey: String,
    val orderSeq: Int,
    val payloadJson: String,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_team_tags",
    primaryKeys = ["eventId", "teamNumber", "tag"],
    indices = [Index(value = ["eventId"])]
)
data class HostTeamTagEntity(
    val eventId: String,
    val teamNumber: Int,
    val tag: String,
    val id: String,
    val color: String,
    val isPreset: Boolean,
    val createdBy: String,
    val createdAt: String,
    val updatedAt: String
)

@Entity(
    tableName = "host_banned_teams",
    primaryKeys = ["eventId", "teamNumber"]
)
data class HostBannedTeamEntity(
    val eventId: String,
    val teamNumber: Int,
    val createdAt: String
)

@Entity(
    tableName = "host_pit_photos",
    primaryKeys = ["eventId", "photoKey"],
    indices = [Index(value = ["eventId"])]
)
data class HostPitPhotoEntity(
    val eventId: String,
    val photoKey: String,
    val relativePath: String,
    val mimeType: String,
    val sizeBytes: Long,
    val createdAt: String
)
