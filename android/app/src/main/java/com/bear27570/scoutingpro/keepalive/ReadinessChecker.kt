package com.bear27570.scoutingpro.keepalive

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.net.wifi.WifiManager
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
    val oemGuidanceKey: String,
    val bluetoothEnabled: Boolean = true,
    val wifiEnabled: Boolean = true,
    val locationEnabled: Boolean = true,
    val locationServiceRequiredForNearby: Boolean = false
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
        val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager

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
        val btEnabled = try {
            bm?.adapter?.isEnabled == true
        } catch (_: Exception) {
            false
        }
        val wifiEnabled = try {
            wm?.isWifiEnabled == true
        } catch (_: Exception) {
            false
        }
        val locationEnabled = isLocationServiceEnabled(context, lm)
        // Android 12 及以下未提供 NEARBY_WIFI_DEVICES / neverForLocation 语义豁免，
        // 即使已授定位权限，若系统定位总开关关闭，Wi-Fi Direct / 旧版 BLE 扫描仍会被系统拦截。
        val locationRequired = sdkInt < Build.VERSION_CODES.TIRAMISU
        val mfr = (manufacturerOverride ?: Build.MANUFACTURER.orEmpty()).trim()

        return ReadinessStatus(
            notificationsEnabled = notificationsGranted,
            fullScreenIntentAllowed = fullScreenAllowed,
            exactAlarmAllowed = exactAlarmAllowed,
            ignoringBatteryOptimizations = ignoringBattery,
            bluetoothPermissionsGranted = btGranted,
            nearbyWifiPermissionsGranted = wifiGranted,
            manufacturer = mfr,
            oemGuidanceKey = classifyOemGuidanceKey(mfr),
            bluetoothEnabled = btEnabled,
            wifiEnabled = wifiEnabled,
            locationEnabled = locationEnabled,
            locationServiceRequiredForNearby = locationRequired
        )
    }

    private fun isLocationServiceEnabled(context: Context, lm: LocationManager?): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                lm?.isLocationEnabled == true
            } else {
                @Suppress("DEPRECATION")
                Settings.Secure.getInt(
                    context.contentResolver,
                    Settings.Secure.LOCATION_MODE,
                    Settings.Secure.LOCATION_MODE_OFF
                ) != Settings.Secure.LOCATION_MODE_OFF
            }
        } catch (_: Exception) {
            true
        }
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
            "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
            "wifi" -> Intent(Settings.ACTION_WIFI_SETTINGS)
            "location" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            // 为什么 "app_permissions" 仍跳转 ACTION_APPLICATION_DETAILS_SETTINGS：
            // Intent.ACTION_MANAGE_APP_PERMISSIONS 属于系统特权 Intent，第三方普通应用启动会抛出 SecurityException；
            // 应用详情页在所有 OEM ROM 上均可稳定打开，且用户一键即可进入「权限」。
            "app_permissions", "app_details" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
        }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /**
     * Launches the most specific system settings page available for [target], falling back
     * gracefully to app details and top-level system Settings when an OEM ROM omits a screen.
     */
    fun openSettingsSafely(launchContext: Context, target: String): String {
        val normalized = target.trim().lowercase().ifEmpty { "app_details" }
        val candidates = buildList {
            add(normalized to buildSettingsIntent(normalized))
            if (normalized != "app_details") {
                add("app_details" to buildSettingsIntent("app_details"))
            }
            add("settings" to Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        var lastError: Exception? = null
        for ((resolvedName, intent) in candidates) {
            try {
                launchContext.startActivity(intent)
                return resolvedName
            } catch (e: ActivityNotFoundException) {
                lastError = e
            } catch (e: SecurityException) {
                lastError = e
            }
        }
        throw lastError ?: ActivityNotFoundException("No settings activity available for $normalized")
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
                // Android 6–11（API <= 30）下，BluetoothLeScanner.startScan 与 BLE 广播扫描
                // 强制依赖 ACCESS_FINE_LOCATION 运行时权限，绝不能无条件返回 true。
                ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
                    PackageManager.PERMISSION_GRANTED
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
