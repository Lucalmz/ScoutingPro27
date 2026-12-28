package com.bear27570.scoutingpro.keepalive

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import kotlinx.serialization.Serializable

@Serializable
data class ReadinessStatus(
    val notificationsEnabled: Boolean,
    val fullScreenIntentAllowed: Boolean,
    val exactAlarmAllowed: Boolean,
    val ignoringBatteryOptimizations: Boolean,
    val bluetoothPermissionsGranted: Boolean,
    val nearbyWifiPermissionsGranted: Boolean,
    val manufacturer: String,
    val oemGuidanceKey: String
)

class ReadinessChecker(
    private val context: Context,
    private val manufacturerOverride: String? = null,
    private val sdkIntOverride: Int? = null
) {
    private val sdkInt: Int
        get() = sdkIntOverride ?: Build.VERSION.SDK_INT

    fun check(): ReadinessStatus {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager

        val notificationsGranted = if (sdkInt >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED && (nm?.areNotificationsEnabled() ?: true)
        } else {
            nm?.areNotificationsEnabled() ?: true
        }

        val fullScreenAllowed = if (sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            nm?.canUseFullScreenIntent() ?: false
        } else {
            true
        }

        val exactAlarmAllowed = if (sdkInt >= Build.VERSION_CODES.S && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am?.canScheduleExactAlarms() ?: true
        } else {
            true
        }

        val ignoringBattery = pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        val btGranted = hasBluetoothPermissions(context, sdkInt)
        val wifiGranted = hasNearbyWifiPermissions(context, sdkInt)
        val mfr = (manufacturerOverride ?: Build.MANUFACTURER.orEmpty()).trim()

        return ReadinessStatus(
            notificationsEnabled = notificationsGranted,
            fullScreenIntentAllowed = fullScreenAllowed,
            exactAlarmAllowed = exactAlarmAllowed,
            ignoringBatteryOptimizations = ignoringBattery,
            bluetoothPermissionsGranted = btGranted,
            nearbyWifiPermissionsGranted = wifiGranted,
            manufacturer = mfr,
            oemGuidanceKey = classifyOemGuidanceKey(mfr)
        )
    }

    fun buildSettingsIntent(target: String): Intent {
        val pkgUri = Uri.parse("package:${context.packageName}")
        return when (target.trim().lowercase()) {
            "notifications" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            }
            "full_screen_intent" -> if (sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkgUri)
            } else {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            }
            "exact_alarm" -> if (sdkInt >= Build.VERSION_CODES.S) {
                Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkgUri)
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
            }
            "battery_optimization" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri)
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
        }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    companion object {
        fun classifyOemGuidanceKey(manufacturer: String): String {
            val lower = manufacturer.trim().lowercase()
            return when {
                lower.contains("xiaomi") || lower.contains("redmi") || lower.contains("poco") -> "xiaomi"
                lower.contains("huawei") || lower.contains("honor") -> "huawei"
                lower.contains("oppo") || lower.contains("realme") || lower.contains("oneplus") -> "oppo"
                lower.contains("vivo") || lower.contains("iqoo") -> "vivo"
                lower.contains("samsung") -> "samsung"
                else -> "generic"
            }
        }

        fun hasBluetoothPermissions(context: Context, sdkInt: Int = Build.VERSION.SDK_INT): Boolean {
            return if (sdkInt >= Build.VERSION_CODES.S) {
                listOf(
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_ADVERTISE,
                    Manifest.permission.BLUETOOTH_CONNECT
                ).all {
                    ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
                }
            } else {
                true
            }
        }

        fun hasNearbyWifiPermissions(context: Context, sdkInt: Int = Build.VERSION.SDK_INT): Boolean {
            return if (sdkInt >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(context, Manifest.permission.NEARBY_WIFI_DEVICES) ==
                    PackageManager.PERMISSION_GRANTED
            } else {
                ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
                    PackageManager.PERMISSION_GRANTED
            }
        }
    }
}
