package com.bear27570.scoutingpro.storage

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Dedicated SQLite WAL database for Android-as-Host mode (`sp27_host.db`).
 * Kept completely separate from [PitAlertDatabase] (`sp27_pit_alerts.db`) so existing
 * M0–M5 hardware/alarm installs never undergo risky schema migrations.
 */
@Database(
    entities = [
        HostUserEntity::class,
        HostEventEntity::class,
        HostEventMemberEntity::class,
        HostCrdtStateEntity::class,
        HostScoutingRecordEntity::class,
        HostPitRecordEntity::class,
        HostOfficialTeamEntity::class,
        HostScheduleEntity::class,
        HostAssignmentEntity::class,
        HostCustomFieldEntity::class,
        HostTeamTagEntity::class,
        HostBannedTeamEntity::class,
        HostPitPhotoEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class AndroidHostDatabase : RoomDatabase() {
    abstract fun hostUserDao(): HostUserDao
    abstract fun hostEventDao(): HostEventDao
    abstract fun hostEventMemberDao(): HostEventMemberDao
    abstract fun hostCrdtStateDao(): HostCrdtStateDao
    abstract fun hostScoutingRecordDao(): HostScoutingRecordDao
    abstract fun hostPitDao(): HostPitDao
    abstract fun hostScheduleDao(): HostScheduleDao
    abstract fun hostCustomFieldDao(): HostCustomFieldDao
    abstract fun hostTagAndBanDao(): HostTagAndBanDao
    abstract fun hostPitPhotoDao(): HostPitPhotoDao

    companion object {
        const val DB_NAME = "sp27_host.db"

        @Volatile
        private var instance: AndroidHostDatabase? = null

        fun getInstance(context: Context): AndroidHostDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    AndroidHostDatabase::class.java,
                    DB_NAME
                )
                    .setJournalMode(JournalMode.WRITE_AHEAD_LOGGING)
                    .build()
                    .also { instance = it }
            }
        }

        fun createInMemoryForTesting(context: Context): AndroidHostDatabase {
            return Room.inMemoryDatabaseBuilder(
                context.applicationContext,
                AndroidHostDatabase::class.java
            )
                .allowMainThreadQueries()
                .build()
        }
    }
}
