package com.bear27570.scoutingpro.webview

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Hardware-tuned native haptics for mobile scouting clicks.
 * Why: Many OEM Android WebViews ignore or heavily muffle `navigator.vibrate()`,
 * so routing tactile feedback through `VibrationEffect` gives consistent crispness.
 */
object NativeHaptics {
    fun play(context: Context, style: String): Boolean {
        val vibrator = resolveVibrator(context) ?: return false
        return try {
            if (!vibrator.hasVibrator()) return false
            val effect = buildEffect(style.trim().lowercase())
            vibrator.vibrate(effect)
            true
        } catch (_: Exception) {
            // Never allow haptics/OEM vibration restrictions to disrupt scouting input.
            false
        }
    }

    internal fun buildEffect(normalizedStyle: String): VibrationEffect {
        return when (normalizedStyle) {
            "light", "selection" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                } else {
                    VibrationEffect.createOneShot(12L, 90)
                }
            }
            "medium" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                } else {
                    VibrationEffect.createOneShot(22L, 175)
                }
            }
            "heavy" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
                } else {
                    VibrationEffect.createOneShot(32L, 235)
                }
            }
            "success" -> {
                VibrationEffect.createWaveform(
                    longArrayOf(0L, 18L, 46L, 26L),
                    intArrayOf(0, 175, 0, 235),
                    -1
                )
            }
            "warning", "error" -> {
                VibrationEffect.createWaveform(
                    longArrayOf(0L, 30L, 45L, 30L),
                    intArrayOf(0, 225, 0, 225),
                    -1
                )
            }
            else -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                } else {
                    VibrationEffect.createOneShot(12L, 90)
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveVibrator(context: Context): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (_: Exception) {
            null
        }
    }
}
