package com.bear27570.scoutingpro.storage

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase

import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Entity(tableName = "scheduled_alarms")
data class ScheduledAlarmEntity(
    @PrimaryKey val id: String,
    val eventId: String,
    val kind: String,
    val title: String,
    val body: String,
    val triggerEpochMs: Long,
    val deepLinkRoute: String,
    val severity: String,
    val matchBadge: String? = null,
    val batteryId: String? = null,
    val createdAtMs: Long
)

@Entity(tableName = "nfc_tag_bindings")
data class NfcTagBindingEntity(
    @PrimaryKey val tagUidHex: String,
    val batteryId: String,
    val eventId: String,
    val boundAtMs: Long
)

@Entity(tableName = "usb_curve_drafts")
data class UsbCurveDraftEntity(
    @PrimaryKey val id: String,
    val batteryId: String? = null,
    val profileOrDevice: String,
    val samplesJson: String,
    val createdAtMs: Long,
    val updatedAtMs: Long
)

@Dao
interface ScheduledAlarmDao {
    @Query("SELECT * FROM scheduled_alarms ORDER BY triggerEpochMs ASC")
    suspend fun listAll(): List<ScheduledAlarmEntity>

    @Query("SELECT * FROM scheduled_alarms WHERE eventId = :eventId ORDER BY triggerEpochMs ASC")
    suspend fun listByEvent(eventId: String): List<ScheduledAlarmEntity>

    @Query("SELECT * FROM scheduled_alarms WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): ScheduledAlarmEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<ScheduledAlarmEntity>)

    @Query("DELETE FROM scheduled_alarms WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM scheduled_alarms WHERE eventId = :eventId")
    suspend fun deleteByEvent(eventId: String)

    @Query("DELETE FROM scheduled_alarms WHERE triggerEpochMs < :cutoffMs")
    suspend fun deleteOlderThan(cutoffMs: Long): Int
}

@Dao
interface NfcTagBindingDao {
    @Query("SELECT * FROM nfc_tag_bindings WHERE tagUidHex = :uidHex LIMIT 1")
    suspend fun findByUid(uidHex: String): NfcTagBindingEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(binding: NfcTagBindingEntity)

    @Query("DELETE FROM nfc_tag_bindings WHERE tagUidHex = :uidHex")
    suspend fun deleteByUid(uidHex: String)
}

@Dao
interface UsbCurveDraftDao {
    @Query("SELECT * FROM usb_curve_drafts ORDER BY updatedAtMs DESC")
    suspend fun listAll(): List<UsbCurveDraftEntity>

    @Query("SELECT * FROM usb_curve_drafts ORDER BY updatedAtMs DESC LIMIT 1")
    suspend fun findLatest(): UsbCurveDraftEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(draft: UsbCurveDraftEntity)

    @Query("DELETE FROM usb_curve_drafts WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM usb_curve_drafts")
    suspend fun deleteAll()
}

@Database(
    entities = [ScheduledAlarmEntity::class, NfcTagBindingEntity::class, UsbCurveDraftEntity::class],
    version = 2,
    exportSchema = false
)
abstract class PitAlertDatabase : RoomDatabase() {
    abstract fun scheduledAlarmDao(): ScheduledAlarmDao
    abstract fun nfcTagBindingDao(): NfcTagBindingDao
    abstract fun usbCurveDraftDao(): UsbCurveDraftDao

    companion object {
        // Why: Preserve alarms and NFC UID bindings from M0–M3 installs during in-place upgrades.
        val MIGRATION_1_2: Migration = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS usb_curve_drafts (
                        id TEXT NOT NULL PRIMARY KEY,
                        batteryId TEXT,
                        profileOrDevice TEXT NOT NULL,
                        samplesJson TEXT NOT NULL,
                        createdAtMs INTEGER NOT NULL,
                        updatedAtMs INTEGER NOT NULL
                    )
                    """.trimIndent()
                )
            }
        }

        @Volatile
        private var instance: PitAlertDatabase? = null

        fun getInstance(context: Context): PitAlertDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    PitAlertDatabase::class.java,
                    "sp27_pit_alerts.db"
                )
                    .addMigrations(MIGRATION_1_2)
                    .build()
                    .also { instance = it }
            }
        }
    }
}
