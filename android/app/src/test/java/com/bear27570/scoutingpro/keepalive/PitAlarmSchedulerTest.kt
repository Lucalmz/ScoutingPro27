package com.bear27570.scoutingpro.keepalive

import android.app.AlarmManager
import androidx.room.Room
import com.bear27570.scoutingpro.storage.PitAlertDatabase
import com.bear27570.scoutingpro.webview.AlarmSpecDto
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class PitAlarmSchedulerTest {
    private lateinit var db: PitAlertDatabase
    private lateinit var alarmManager: AlarmManager
    private var nowMs: Long = 1_700_000_000_000L

    @Before
    fun setUp() {
        val ctx = RuntimeEnvironment.getApplication()
        db = Room.inMemoryDatabaseBuilder(ctx, PitAlertDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        alarmManager = ctx.getSystemService(AlarmManager::class.java)
    }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun schedulesSetAlarmClockDropsExpiredAndRestoresFromRoom() = runTest {
        val ctx = RuntimeEnvironment.getApplication()
        val scheduler = PitAlarmScheduler(ctx, alarmManager, db.scheduledAlarmDao()) { nowMs }

        val specs = listOf(
            AlarmSpecDto(
                id = "evt1:MATCH_PREP_20M:Q5",
                eventId = "evt1",
                kind = "MATCH_PREP_20M",
                title = "Q5 in 20m",
                body = "Prep robot",
                triggerEpochMs = nowMs + 20 * 60_000L,
                deepLinkRoute = "/event/evt1?tab=pitbox",
                severity = "warning",
                matchBadge = "Q5"
            ),
            AlarmSpecDto(
                id = "evt1:BATTERY_SWAP:Q5",
                eventId = "evt1",
                kind = "BATTERY_SWAP",
                title = "Swap battery",
                body = "Mount fresh pack",
                triggerEpochMs = nowMs + 25 * 60_000L,
                deepLinkRoute = "/event/evt1?tab=pitbox",
                severity = "critical",
                batteryId = "bat_1"
            ),
            AlarmSpecDto(
                id = "evt1:EXPIRED:Q1",
                eventId = "evt1",
                kind = "MATCH_QUEUE_8M",
                title = "Old match",
                body = "Expired >2m ago",
                triggerEpochMs = nowMs - 3 * 60_000L,
                deepLinkRoute = "/event/evt1?tab=pitbox"
            )
        )

        val saved = scheduler.syncSchedule("evt1", specs)
        assertEquals(2, saved.size)
        assertFalse(saved.any { it.id == "evt1:EXPIRED:Q1" })

        val shadowAm = shadowOf(alarmManager)
        assertEquals(2, shadowAm.scheduledAlarms.size)
        assertEquals(nowMs + 20 * 60_000L, shadowAm.nextScheduledAlarm?.triggerAtTime)

        // Advance time so the first alarm expires >2min ago, then simulate reboot restore
        nowMs += 23 * 60_000L
        val restoredCount = scheduler.restoreAllFromDb()
        assertEquals(1, restoredCount)
        val remaining = scheduler.listActive()
        assertEquals(1, remaining.size)
        assertTrue(remaining.first().id == "evt1:BATTERY_SWAP:Q5")
    }
}
