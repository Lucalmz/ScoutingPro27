package com.bear27570.scoutingpro.keepalive

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.bear27570.scoutingpro.MainActivity
import com.bear27570.scoutingpro.storage.ScheduledAlarmDao
import com.bear27570.scoutingpro.storage.ScheduledAlarmEntity
import com.bear27570.scoutingpro.webview.AlarmSpecDto

class PitAlarmScheduler(
    private val context: Context,
    private val alarmManager: AlarmManager,
    private val alarmDao: ScheduledAlarmDao,
    private val clock: () -> Long = System::currentTimeMillis
) {
    suspend fun syncSchedule(eventId: String, specs: List<AlarmSpecDto>): List<ScheduledAlarmEntity> {
        val nowMs = clock()
        val cutoffMs = nowMs - EXPIRED_GRACE_MS

        val existing = alarmDao.listByEvent(eventId)
        val validEntities = specs
            .filter { it.id.isNotBlank() && it.triggerEpochMs >= cutoffMs }
            .map { spec ->
                ScheduledAlarmEntity(
                    id = spec.id,
                    eventId = eventId,
                    kind = spec.kind,
                    title = spec.title.take(120),
                    body = spec.body.take(400),
                    triggerEpochMs = maxOf(spec.triggerEpochMs, nowMs + 1_000L),
                    deepLinkRoute = spec.deepLinkRoute.ifBlank { "/event/$eventId" },
                    severity = spec.severity.ifBlank { "info" },
                    matchBadge = spec.matchBadge,
                    batteryId = spec.batteryId,
                    createdAtMs = nowMs
                )
            }

        val incomingIds = validEntities.map { it.id }.toSet()
        for (old in existing) {
            if (old.id !in incomingIds) {
                cancelSystemAlarm(old.id)
                alarmDao.deleteById(old.id)
            }
        }

        if (validEntities.isNotEmpty()) {
            alarmDao.upsertAll(validEntities)
            for (entity in validEntities) {
                scheduleSystemAlarm(entity)
            }
        }
        return validEntities
    }

    suspend fun cancelById(id: String) {
        cancelSystemAlarm(id)
        alarmDao.deleteById(id)
    }

    suspend fun listActive(): List<ScheduledAlarmEntity> {
        val cutoffMs = clock() - EXPIRED_GRACE_MS
        alarmDao.deleteOlderThan(cutoffMs)
        return alarmDao.listAll()
    }

    suspend fun restoreAllFromDb(): Int {
        val nowMs = clock()
        val cutoffMs = nowMs - EXPIRED_GRACE_MS
        alarmDao.deleteOlderThan(cutoffMs)
        val remaining = alarmDao.listAll()
        var restored = 0
        for (entity in remaining) {
            val safeEntity = if (entity.triggerEpochMs < nowMs + 1_000L) {
                entity.copy(triggerEpochMs = nowMs + 1_500L)
            } else {
                entity
            }
            if (scheduleSystemAlarm(safeEntity)) {
                restored++
            }
        }
        return restored
    }

    internal fun scheduleSystemAlarm(entity: ScheduledAlarmEntity): Boolean {
        val showIntent = PendingIntent.getActivity(
            context,
            requestCodeFor(entity.id),
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_DEEP_LINK_ROUTE, entity.deepLinkRoute)
                putExtra(EXTRA_ALARM_ID, entity.id)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fireIntent = buildFirePendingIntent(entity)
        return try {
            alarmManager.setAlarmClock(
                AlarmManager.AlarmClockInfo(entity.triggerEpochMs, showIntent),
                fireIntent
            )
            true
        } catch (_: SecurityException) {
            // Exotic OEM restriction: degrade silently rather than crashing
            false
        }
    }

    internal fun cancelSystemAlarm(alarmId: String) {
        val intent = Intent(context, PitAlarmFireReceiver::class.java).apply {
            action = ACTION_PIT_ALARM_FIRE
            setPackage(context.packageName)
            putExtra(EXTRA_ALARM_ID, alarmId)
        }
        val pi = PendingIntent.getBroadcast(
            context,
            requestCodeFor(alarmId),
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pi != null) {
            alarmManager.cancel(pi)
            pi.cancel()
        }
    }

    internal fun buildFirePendingIntent(entity: ScheduledAlarmEntity): PendingIntent {
        val intent = Intent(context, PitAlarmFireReceiver::class.java).apply {
            action = ACTION_PIT_ALARM_FIRE
            setPackage(context.packageName)
            putExtra(EXTRA_ALARM_ID, entity.id)
            putExtra(EXTRA_EVENT_ID, entity.eventId)
            putExtra(EXTRA_ALARM_KIND, entity.kind)
            putExtra(EXTRA_ALARM_TITLE, entity.title)
            putExtra(EXTRA_ALARM_BODY, entity.body)
            putExtra(EXTRA_ALARM_SEVERITY, entity.severity)
            putExtra(EXTRA_DEEP_LINK_ROUTE, entity.deepLinkRoute)
            putExtra(EXTRA_MATCH_BADGE, entity.matchBadge)
            putExtra(EXTRA_BATTERY_ID, entity.batteryId)
        }
        return PendingIntent.getBroadcast(
            context,
            requestCodeFor(entity.id),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    companion object {
        const val EXPIRED_GRACE_MS = 2 * 60_000L
        const val ACTION_PIT_ALARM_FIRE = "com.bear27570.scoutingpro.action.PIT_ALARM_FIRE"

        const val EXTRA_ALARM_ID = "sp27_alarm_id"
        const val EXTRA_EVENT_ID = "sp27_event_id"
        const val EXTRA_ALARM_KIND = "sp27_alarm_kind"
        const val EXTRA_ALARM_TITLE = "sp27_alarm_title"
        const val EXTRA_ALARM_BODY = "sp27_alarm_body"
        const val EXTRA_ALARM_SEVERITY = "sp27_alarm_severity"
        const val EXTRA_DEEP_LINK_ROUTE = "sp27_deep_link_route"
        const val EXTRA_MATCH_BADGE = "sp27_match_badge"
        const val EXTRA_BATTERY_ID = "sp27_battery_id"

        fun requestCodeFor(alarmId: String): Int = alarmId.hashCode() and 0x7FFFFFFF
    }
}
