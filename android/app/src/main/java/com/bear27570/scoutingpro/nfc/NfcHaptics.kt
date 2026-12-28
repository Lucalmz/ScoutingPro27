package com.bear27570.scoutingpro.nfc

import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

enum class NfcFeedbackTier {
    HEALTHY,
    WARNING,
    DANGER
}

interface NfcFeedbackPlayer {
    fun play(tier: NfcFeedbackTier)
}

class NfcHaptics(private val context: Context) : NfcFeedbackPlayer {

    override fun play(tier: NfcFeedbackTier) {
        try {
            val vibrator = resolveVibrator(context)
            when (tier) {
                NfcFeedbackTier.HEALTHY -> {
                    vibrator?.vibrate(VibrationEffect.createOneShot(60L, VibrationEffect.DEFAULT_AMPLITUDE))
                }
                NfcFeedbackTier.WARNING -> {
                    val timings = longArrayOf(0L, 70L, 80L, 70L)
                    val amplitudes = intArrayOf(0, 190, 0, 190)
                    vibrator?.vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1))
                }
                NfcFeedbackTier.DANGER -> {
                    val timings = longArrayOf(0L, 110L, 70L, 110L, 70L, 160L)
                    val amplitudes = intArrayOf(0, 255, 0, 255, 0, 255)
                    vibrator?.vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1))
                    playDangerTone()
                }
            }
        } catch (_: Exception) {
            // Never let haptics/audio failures disrupt tag I/O.
        }
    }

    private fun playDangerTone() {
        var tone: ToneGenerator? = null
        try {
            tone = ToneGenerator(AudioManager.STREAM_ALARM, 85)
            tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 220)
        } catch (_: Exception) {
            // Audio device may be absent or muted on some tablets/emulators.
        } finally {
            try {
                tone?.release()
            } catch (_: Exception) {
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun resolveVibrator(context: Context): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    companion object {
        private val DANGER_FLAGS = setOf(
            "CRITICAL_INTERNAL_RESISTANCE",
            "POSSIBLE_DEAD_CELL",
            "LOAD_VOLTAGE_COLLAPSE"
        )

        fun classifyFeedbackTier(payload: BatteryNfcPayload): NfcFeedbackTier {
            val flags = BatteryNfcCodec.bitmaskToFlags(payload.flagsBitmask)
            if (payload.verdict == "FALSE_CHARGE" || flags.any { it in DANGER_FLAGS }) {
                return NfcFeedbackTier.DANGER
            }
            if (
                payload.verdict == "SUSPECT" ||
                payload.healthGrade == "WARN" ||
                "SURFACE_CHARGE_UNSETTLED" in flags
            ) {
                return NfcFeedbackTier.WARNING
            }
            return NfcFeedbackTier.HEALTHY
        }
    }
}
