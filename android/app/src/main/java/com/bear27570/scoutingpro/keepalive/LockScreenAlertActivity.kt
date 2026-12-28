package com.bear27570.scoutingpro.keepalive

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.bear27570.scoutingpro.MainActivity
import com.bear27570.scoutingpro.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Pure native full-screen lockscreen alert activity (no WebView overhead -> instant display).
 */
class LockScreenAlertActivity : ComponentActivity() {
    private var ringtone: Ringtone? = null
    private var vibrator: Vibrator? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // Must be applied before setContentView so the alert wakes the lockscreen immediately.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_lock_screen_alert)

        val alarmId = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_ID).orEmpty()
        val kind = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_KIND).orEmpty().ifBlank { "PIT_ALERT" }
        val title = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_TITLE).orEmpty().ifBlank { "Pit Alert" }
        val body = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_BODY).orEmpty()
        val severity = intent.getStringExtra(PitAlarmScheduler.EXTRA_ALARM_SEVERITY).orEmpty()
        val deepLinkRoute = intent.getStringExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE).orEmpty()
        val matchBadge = intent.getStringExtra(PitAlarmScheduler.EXTRA_MATCH_BADGE)
        val batteryId = intent.getStringExtra(PitAlarmScheduler.EXTRA_BATTERY_ID)

        val isCritical = severity.equals("critical", ignoreCase = true) ||
            kind.equals("BATTERY_SWAP", ignoreCase = true) ||
            kind.equals("MATCH_QUEUE_8M", ignoreCase = true)
        val accentColor = ContextCompat.getColor(
            this,
            if (isCritical) R.color.sp27_red else R.color.sp27_green
        )

        findViewById<View>(R.id.alert_accent_bar).setBackgroundColor(accentColor)
        val badgeView = findViewById<TextView>(R.id.alert_badge)
        badgeView.text = kind.replace('_', ' ')
        badgeView.setTextColor(accentColor)

        findViewById<TextView>(R.id.alert_title).text = title
        findViewById<TextView>(R.id.alert_body).text = body

        val matchView = findViewById<TextView>(R.id.alert_match_meta)
        val batView = findViewById<TextView>(R.id.alert_battery_meta)
        if (!matchBadge.isNullOrBlank()) {
            matchView.visibility = View.VISIBLE
            matchView.text = "Match: $matchBadge"
        }
        if (!batteryId.isNullOrBlank()) {
            batView.visibility = View.VISIBLE
            batView.text = "Battery: $batteryId"
        }
        if (matchBadge.isNullOrBlank() && batteryId.isNullOrBlank()) {
            findViewById<View>(R.id.alert_meta_container).visibility = View.GONE
        }

        val openBtn = findViewById<Button>(R.id.btn_open_pitbox)
        openBtn.setBackgroundColor(accentColor)
        openBtn.setOnClickListener {
            stopAlarmFeedback()
            val openMain = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
                putExtra(PitAlarmScheduler.EXTRA_ALARM_ID, alarmId)
                putExtra(PitAlarmScheduler.EXTRA_DEEP_LINK_ROUTE, deepLinkRoute)
                putExtra(EXTRA_ALARM_ACTION, "open")
            }
            startActivity(openMain)
            finish()
        }

        findViewById<Button>(R.id.btn_dismiss_alert).setOnClickListener {
            stopAlarmFeedback()
            finish()
        }

        val shouldPlaySound = intent.getBooleanExtra(EXTRA_PLAY_SOUND, true)
        if (shouldPlaySound) {
            startAlarmFeedback(isCritical)
        }
    }

    private fun startAlarmFeedback(isCritical: Boolean) {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            ringtone = RingtoneManager.getRingtone(applicationContext, uri)?.apply {
                audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                play()
            }
        } catch (_: Exception) {
            // Safe fallback on headless emulators or silent profiles
        }

        try {
            val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            vibrator = vib
            val pattern = if (isCritical) {
                longArrayOf(0, 260, 120, 260, 120, 400, 600)
            } else {
                longArrayOf(0, 350, 400, 350, 900)
            }
            vib?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } catch (_: Exception) {
            // Ignore missing vibrator hardware
        }

        // Auto-stop ringtone/vibration after 60 seconds so batteries are not drained if unattended.
        lifecycleScope.launch {
            delay(AUTO_STOP_MS)
            stopAlarmFeedback()
        }
    }

    private fun stopAlarmFeedback() {
        try {
            ringtone?.stop()
        } catch (_: Exception) {
        }
        ringtone = null
        try {
            vibrator?.cancel()
        } catch (_: Exception) {
        }
        vibrator = null
    }

    override fun onDestroy() {
        stopAlarmFeedback()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_ALARM_ACTION = "sp27_alarm_action"
        const val EXTRA_PLAY_SOUND = "sp27_play_sound"
        private const val AUTO_STOP_MS = 60_000L
    }
}
