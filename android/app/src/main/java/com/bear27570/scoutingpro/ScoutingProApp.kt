package com.bear27570.scoutingpro

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import com.bear27570.scoutingpro.keepalive.PitAlarmScheduler
import com.bear27570.scoutingpro.keepalive.ReadinessChecker
import com.bear27570.scoutingpro.nearby.NearFieldRouter
import com.bear27570.scoutingpro.nfc.BatteryNfcManager
import com.bear27570.scoutingpro.storage.AndroidHostDatabase
import com.bear27570.scoutingpro.storage.AndroidHostDbService
import com.bear27570.scoutingpro.storage.AndroidHostPhotoStore
import com.bear27570.scoutingpro.storage.PitAlertDatabase
import com.bear27570.scoutingpro.update.AndroidUpdateManager
import com.bear27570.scoutingpro.usb.UsbInstrumentManager
import com.bear27570.scoutingpro.webview.LanRelayClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class ScoutingProApp : Application() {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val database: PitAlertDatabase by lazy { PitAlertDatabase.getInstance(this) }
    val hostDatabase: AndroidHostDatabase by lazy { AndroidHostDatabase.getInstance(this) }
    val hostPhotoStore: AndroidHostPhotoStore by lazy { AndroidHostPhotoStore(filesDir) }
    val hostDbService: AndroidHostDbService by lazy {
        AndroidHostDbService(hostDatabase, hostPhotoStore)
    }
    val lanRelayClient: LanRelayClient by lazy { LanRelayClient() }
    val alarmScheduler: PitAlarmScheduler by lazy {
        val am = getSystemService(ALARM_SERVICE) as android.app.AlarmManager
        PitAlarmScheduler(this, am, database.scheduledAlarmDao())
    }
    val readinessChecker: ReadinessChecker by lazy { ReadinessChecker(this) }
    val nearFieldRouter: NearFieldRouter by lazy { NearFieldRouter(this, appScope) }
    val batteryNfcManager: BatteryNfcManager by lazy {
        BatteryNfcManager(this, appScope, database.nfcTagBindingDao())
    }
    val usbInstrumentManager: UsbInstrumentManager by lazy {
        UsbInstrumentManager(this, appScope, database.usbCurveDraftDao())
    }
    val androidUpdateManager: AndroidUpdateManager by lazy {
        AndroidUpdateManager(this)
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val keepAlive = NotificationChannel(
            CHANNEL_KEEPALIVE,
            getString(R.string.channel_keepalive_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.channel_keepalive_desc)
            setShowBadge(false)
        }

        val degraded = NotificationChannel(
            CHANNEL_KEEPALIVE_DEGRADED,
            getString(R.string.channel_keepalive_degraded_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = getString(R.string.channel_keepalive_degraded_desc)
        }

        val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val pitAlarm = NotificationChannel(
            CHANNEL_PIT_ALARM,
            getString(R.string.channel_pit_alarm_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = getString(R.string.channel_pit_alarm_desc)
            enableVibration(true)
            setBypassDnd(true)
            setSound(
                alarmSound,
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
        }

        nm.createNotificationChannels(listOf(keepAlive, degraded, pitAlarm))
    }

    companion object {
        const val CHANNEL_KEEPALIVE = "sp27_keepalive"
        const val CHANNEL_KEEPALIVE_DEGRADED = "sp27_keepalive_degraded"
        const val CHANNEL_PIT_ALARM = "sp27_pit_alarm"
    }
}
