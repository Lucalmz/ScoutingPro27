package com.bear27570.scoutingpro.keepalive

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.lifecycle.LifecycleService
import com.bear27570.scoutingpro.MainActivity
import com.bear27570.scoutingpro.R
import com.bear27570.scoutingpro.ScoutingProApp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * connectedDevice foreground service for field standby and offline near-field sync.
 * Intentionally avoids dataSync (which has a 6-hour/24h cap on Android 15+).
 */
class PitKeepAliveService : LifecycleService() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)

        if (intent?.action == ACTION_STOP) {
            setRunningState(false, "user_stopped")
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return START_NOT_STICKY
        }

        val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() }
            ?: getString(R.string.keepalive_default_title)
        val text = intent?.getStringExtra(EXTRA_TEXT)?.takeIf { it.isNotBlank() }
            ?: getString(R.string.keepalive_default_text)

        val notification = buildOngoingNotification(title, text)
        return try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            )
            setRunningState(true, if (intent?.action == ACTION_UPDATE) "updated" else "started")
            START_NOT_STICKY
        } catch (e: Exception) {
            setRunningState(false, "start_failed:${e.javaClass.simpleName}")
            stopSelf(startId)
            START_NOT_STICKY
        }
    }

    // Android 14 (API 34) timeout callback
    override fun onTimeout(startId: Int) {
        handleServiceTimeout(startId, "api34_timeout")
    }

    // Android 15+ (API 35/36) timeout callback carrying the timed-out FGS type
    override fun onTimeout(startId: Int, fgsType: Int) {
        handleServiceTimeout(startId, "fgsType=$fgsType")
    }

    private fun handleServiceTimeout(startId: Int, reason: String) {
        // Must tear down radios and stopSelf promptly to avoid ForegroundServiceDidNotStopInTimeException.
        (application as? ScoutingProApp)?.nearFieldRouter?.stop()
        postDegradedTimeoutNotification()
        setRunningState(false, "timeout:$reason")
        stopSelf(startId)
    }

    override fun onDestroy() {
        if (_isRunning.value) {
            setRunningState(false, "destroyed")
        }
        super.onDestroy()
    }

    private fun buildOngoingNotification(title: String, text: String): Notification {
        val openPi = PendingIntent.getActivity(
            this,
            1001,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopPi = PendingIntent.getService(
            this,
            1002,
            Intent(this, PitKeepAliveService::class.java).apply {
                action = ACTION_STOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, ScoutingProApp.CHANNEL_KEEPALIVE)
            .setSmallIcon(R.drawable.ic_stat_sp27)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPi)
            .addAction(0, getString(R.string.keepalive_stop), stopPi)
            .build()
    }

    private fun postDegradedTimeoutNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val openPi = PendingIntent.getActivity(
            this,
            1003,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notif = NotificationCompat.Builder(this, ScoutingProApp.CHANNEL_KEEPALIVE_DEGRADED)
            .setSmallIcon(R.drawable.ic_stat_sp27)
            .setContentTitle(getString(R.string.keepalive_timeout_title))
            .setContentText(getString(R.string.keepalive_timeout_text))
            .setAutoCancel(true)
            .setContentIntent(openPi)
            .build()
        try {
            nm.notify(DEGRADED_NOTIFICATION_ID, notif)
        } catch (_: SecurityException) {
            // Permission may be revoked
        }
    }

    companion object {
        const val NOTIFICATION_ID = 2701
        const val DEGRADED_NOTIFICATION_ID = 2702
        const val ACTION_START = "com.bear27570.scoutingpro.action.KEEPALIVE_START"
        const val ACTION_UPDATE = "com.bear27570.scoutingpro.action.KEEPALIVE_UPDATE"
        const val ACTION_STOP = "com.bear27570.scoutingpro.action.KEEPALIVE_STOP"
        const val EXTRA_TITLE = "sp27_keepalive_title"
        const val EXTRA_TEXT = "sp27_keepalive_text"

        private val _isRunning = MutableStateFlow(false)
        val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()

        private val _lastReason = MutableStateFlow("idle")
        val lastReason: StateFlow<String> = _lastReason.asStateFlow()

        internal var stateListener: ((Boolean, String) -> Unit)? = null

        private fun setRunningState(running: Boolean, reason: String) {
            _isRunning.value = running
            _lastReason.value = reason
            stateListener?.invoke(running, reason)
        }

        fun start(context: Context, title: String, text: String): Result<Unit> {
            val intent = Intent(context, PitKeepAliveService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_TEXT, text)
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                Result.success(Unit)
            } catch (e: Exception) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && e is ForegroundServiceStartNotAllowedException) {
                    Result.failure(e)
                } else {
                    Result.failure(e)
                }
            }
        }

        fun updateNotification(context: Context, title: String, text: String) {
            if (!_isRunning.value) return
            val intent = Intent(context, PitKeepAliveService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_TEXT, text)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, PitKeepAliveService::class.java).apply {
                action = ACTION_STOP
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
                setRunningState(false, "stopped")
            }
        }
    }
}
