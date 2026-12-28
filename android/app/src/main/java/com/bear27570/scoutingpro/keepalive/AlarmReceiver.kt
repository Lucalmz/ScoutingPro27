package com.bear27570.scoutingpro.keepalive

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.bear27570.scoutingpro.MainActivity
import com.bear27570.scoutingpro.R
import com.bear27570.scoutingpro.ScoutingProApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Non-exported receiver triggered solely by our internal AlarmManager PendingIntent.
 * Deliberately never cold-starts a ForegroundService from the background broadcast.
 */
class PitAlarmFireReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != PitAlarmScheduler.ACTION_PIT_ALARM_FIRE) return

        val alarmId = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_ID) ?: return
        val title = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_TITLE).orEmpty().ifBlank { "Pit Alert" }
        val body = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_BODY).orEmpty()
        val kind = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_KIND).orEmpty()
        val severity = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_SEVERITY).orEmpty().ifBlank { "info" }
        val deepLinkRoute = intent.getStringExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE).orEmpty()
        val matchBadge = intent.getStringExtra(PitAlarmScheduler.EXTRA_MATCH_BADGE)
        val batteryId = intent.getStringExtra(PitAlarmScheduler.EXTRA_BATTERY_ID)

        val pendingResult = goAsync()
        val app = context.applicationContext as? ScoutingProApp
        CoroutineScope(Dispatchers.IO).launch {
            try {
                app?.database?.scheduledAlarmDao()?.deleteById(alarmId)
            } finally {
                postAlarmNotification(
                    context = context.applicationContext,
                    alarmId = alarmId,
                    kind = kind,
                    title = title,
                    body = body,
                    severity = severity,
                    deepLinkRoute = deepLinkRoute,
                    matchBadge = matchBadge,
                    batteryId = batteryId
                )
                pendingResult.finish()
            }
        }
    }

    companion object {
        fun postAlarmNotification(
            context: Context,
            alarmId: String,
            kind: String,
            title: String,
            body: String,
            severity: String,
            deepLinkRoute: String,
            matchBadge: String? = null,
            batteryId: String? = null
        ) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val reqCode = PitAlarmScheduler.requestCodeFor(alarmId)

            val fullScreenIntent = Intent(context, LockScreenAlertActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(PitAlarmScheduler.EXTRA_ALARM_ID, alarmId)
                putExtra(PitAlarmScheduler.EXTRA_ALARM_KIND, kind)
                putExtra(PitAlarmScheduler.EXTRA_ALARM_TITLE, title)
                putExtra(PitAlarmScheduler.EXTRA_ALARM_BODY, body)
                putExtra(PitAlarmScheduler.EXTRA_ALARM_SEVERITY, severity)
                putExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE, deepLinkRoute)
                putExtra(PitAlarmScheduler.EXTRA_MATCH_BADGE, matchBadge)
                putExtra(PitAlarmScheduler.EXTRA_BATTERY_ID, batteryId)
            }
            val fullScreenPi = PendingIntent.getActivity(
                context,
                reqCode,
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val openMainIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(PitAlarmScheduler.EXTRA_ALARM_ID, alarmId)
                putExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE, deepLinkRoute)
            }
            val openMainPi = PendingIntent.getActivity(
                context,
                reqCode + 1,
                openMainIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val canFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
                nm.canUseFullScreenIntent()

            val builder = NotificationCompat.Builder(context, ScoutingProApp.CHANNEL_PIT_ALARM)
                .setSmallIcon(R.drawable.ic_stat_sp27)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setAutoCancel(true)
                .setContentIntent(openMainPi)
                .addAction(0, context.getString(R.string.alert_open_pitbox), openMainPi)

            if (canFullScreen) {
                builder.setFullScreenIntent(fullScreenPi, true)
            }

            try {
                nm.notify(reqCode, builder.build())
            } catch (_: SecurityException) {
                // Notification permission denied on API 33+
            }
        }
    }
}

/**
 * Restores persisted alarms from Room after reboot, clock change, timezone change, or app update.
 */
class PitAlarmBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action !in ALLOWED_SYSTEM_ACTIONS) return
        val pendingResult = goAsync()
        val app = context.applicationContext as? ScoutingProApp
        CoroutineScope(Dispatchers.IO).launch {
            try {
                app?.alarmScheduler?.restoreAllFromDb()
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        private val ALLOWED_SYSTEM_ACTIONS = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_MY_PACKAGE_REPLACED
        )
    }
}
