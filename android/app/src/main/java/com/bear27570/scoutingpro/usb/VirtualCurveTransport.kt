package com.bear27570.scoutingpro.usb

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/**
 * Debug/test-only synthetic FTC 12V NiMH curve emitter for end-to-end verification
 * of DCIR, brownout sag, and false-peak diagnostics without physical serial hardware.
 */
class VirtualCurveTransport(
    private val scope: CoroutineScope,
    val profileId: String,
    private val intervalMs: Long = 50L,
    private val baseEpochMs: Long = System.currentTimeMillis(),
    private val onCompleted: (() -> Unit)? = null
) : BatteryInstrumentTransport {
    override val id: String = "virtual:$profileId"

    @Volatile
    override var isOpen: Boolean = false
        private set

    private var emitterJob: Job? = null
    private val json = Json { encodeDefaults = true }

    override fun open(baudRate: Int, onData: (ByteArray) -> Unit, onError: (Exception) -> Unit) {
        val frames = buildProfileSamples(profileId, baseEpochMs)
        isOpen = true
        emitterJob = scope.launch {
            try {
                for (sample in frames) {
                    if (!isActive || !isOpen) break
                    val line = json.encodeToString(InstrumentSample.serializer(), sample) + "\n"
                    onData(line.toByteArray(Charsets.UTF_8))
                    if (intervalMs > 0L) {
                        delay(intervalMs)
                    }
                }
            } catch (e: Exception) {
                if (isOpen) onError(e)
            } finally {
                isOpen = false
                onCompleted?.invoke()
            }
        }
    }

    override fun write(bytes: ByteArray) = Unit

    override fun close() {
        isOpen = false
        emitterJob?.cancel()
        emitterJob = null
    }

    companion object {
        const val PROFILE_HEALTHY = "HEALTHY_18A_LOAD"
        const val PROFILE_HIGH_IR_FALSE_CHARGE = "HIGH_IR_FALSE_CHARGE_SAG"
        const val PROFILE_FALSE_PEAK = "FALSE_PEAK_EARLY_CUTOFF"

        val SUPPORTED_PROFILES: Set<String> = setOf(
            PROFILE_HEALTHY,
            PROFILE_HIGH_IR_FALSE_CHARGE,
            PROFILE_FALSE_PEAK
        )

        fun buildProfileSamples(profileId: String, startMs: Long): List<InstrumentSample> {
            val samples = mutableListOf<InstrumentSample>()
            var idx = 0
            fun emit(
                voltageV: Double,
                currentA: Double,
                phase: String,
                irMOhm: Double? = null,
                mah: Double? = null,
                note: String = ""
            ) {
                samples.add(
                    InstrumentSample(
                        tsMs = startMs + idx * 250L,
                        voltageV = voltageV,
                        currentA = currentA,
                        irMOhm = irMOhm,
                        mah = mah,
                        phase = phase,
                        note = note
                    )
                )
                idx++
            }

            when (profileId.uppercase()) {
                PROFILE_HIGH_IR_FALSE_CHARGE -> {
                    // High surface OCV (13.6V) collapses badly under 18A load (~240 mΩ DCIR)
                    listOf(13.62, 13.60, 13.59, 13.58).forEach { emit(it, 0.2, "OCV") }
                    listOf(10.05, 9.65, 9.42, 9.30, 9.25, 9.22).forEach {
                        emit(it, 18.0, "LOAD_TEST", irMOhm = 242.0, note = "severe_sag")
                    }
                    listOf(12.35, 12.60, 12.72, 12.75).forEach { emit(it, 0.1, "RECOVERY") }
                }

                PROFILE_FALSE_PEAK -> {
                    // Short -dV false peak charge ending after low mAh input (<500 mAh)
                    listOf(13.95, 13.92, 13.88, 13.70).forEach {
                        emit(it, 1.5, "CHARGE", mah = 210.0, note = "early_delta_v")
                    }
                    listOf(13.85, 13.45, 13.10, 12.82).forEach {
                        emit(it, 0.2, "OCV", mah = 210.0, note = "rapid_rest_decay")
                    }
                    listOf(11.15, 10.65, 10.42, 10.30).forEach {
                        emit(it, 18.0, "LOAD_TEST", irMOhm = 175.0, mah = 210.0)
                    }
                }

                else -> {
                    // Healthy rested FTC 12V NiMH pack (~75 mΩ DCIR, holds ~11.8V @ 18A)
                    listOf(13.22, 13.21, 13.20, 13.20).forEach { emit(it, 0.2, "OCV") }
                    listOf(11.98, 11.91, 11.86, 11.85, 11.84, 11.84).forEach {
                        emit(it, 18.0, "LOAD_TEST", irMOhm = 75.5)
                    }
                    listOf(12.82, 12.96, 13.05, 13.10).forEach { emit(it, 0.1, "RECOVERY") }
                }
            }
            return samples
        }
    }
}
