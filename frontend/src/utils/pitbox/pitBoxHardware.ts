import type { BatteryAsset, BatteryChemistry } from '@/types/pitBox'
import { calculateLoadTestMetrics, clampBatteryFields } from '@/utils/pitbox/batteryEngine'
import {
  BATTERY_NFC_UNMEASURED_U16,
  type BatteryNfcPayload
} from '@/utils/pitbox/batteryNfcCodec'
import type { UsbInstrumentSample } from '@/utils/androidBridge'

export interface MergedNfcBatteryResult {
  battery: BatteryAsset
  tagNewer: boolean
  shouldAppendLog: boolean
}

/**
 * Merges a decoded NFC tag snapshot with local CRDT battery state.
 * Why: `cycleCount` is strictly monotonic (max) so scanning a stale backup tag never rolls back cycles,
 * while voltage/IR snapshots follow the newer timestamp.
 */
export function mergeNfcSnapshotIntoBattery(
  existing: BatteryAsset | null,
  tag: BatteryNfcPayload,
  eventId: string,
  nowMs: number
): MergedNfcBatteryResult {
  const tagUpdatedMs = tag.updatedAtSec > 0 ? tag.updatedAtSec * 1000 : nowMs
  const tagVoltageV = tag.voltageMv !== BATTERY_NFC_UNMEASURED_U16 ? tag.voltageMv / 1000 : -1
  const tagIrMOhm = tag.irTenthsMOhm !== BATTERY_NFC_UNMEASURED_U16 ? tag.irTenthsMOhm / 10 : -1
  const tagBaselineIr =
    tag.baselineIrTenthsMOhm !== BATTERY_NFC_UNMEASURED_U16 ? tag.baselineIrTenthsMOhm / 10 : -1
  const tagChargedAt = tag.lastChargedEpochSec > 0 ? tag.lastChargedEpochSec * 1000 : 0
  const tagMah = tag.lastChargedMah !== BATTERY_NFC_UNMEASURED_U16 ? tag.lastChargedMah : -1
  const tagChargeDur = tag.lastChargeDurMin !== BATTERY_NFC_UNMEASURED_U16 ? tag.lastChargeDurMin : -1

  if (!existing) {
    const created = clampBatteryFields({
      id: tag.batteryId || `bat_nfc_${nowMs.toString(36)}`,
      eventId,
      label: tag.label || tag.batteryId || 'NFC-BAT',
      chemistry: tag.chemistry,
      status: tag.status,
      healthGrade: tag.healthGrade,
      voltageV: tagVoltageV,
      internalResistanceMOhm: tagIrMOhm,
      baselineIrMOhm: tagBaselineIr > 0 ? tagBaselineIr : tagIrMOhm,
      chargedAt: tagChargedAt,
      lastChargedMah: tagMah,
      lastChargeDurationMin: tagChargeDur,
      lastMeasuredAt: tagVoltageV > 0 || tagIrMOhm > 0 ? tagUpdatedMs : 0,
      cycleCount: tag.cycleCount,
      statusChangedAt: tagUpdatedMs,
      isDeleted: false
    })
    return {
      battery: created,
      tagNewer: true,
      shouldAppendLog: tagVoltageV > 0 || tagIrMOhm > 0
    }
  }

  const localTs = Math.max(existing.lastMeasuredAt || 0, existing.statusChangedAt || 0)
  const tagNewer = tagUpdatedMs > localTs
  const mergedCycles = Math.max(existing.cycleCount, tag.cycleCount)
  const mergedBaselineIr =
    existing.baselineIrMOhm > 0 ? existing.baselineIrMOhm : tagBaselineIr > 0 ? tagBaselineIr : -1

  const merged = clampBatteryFields({
    ...existing,
    eventId,
    label: tagNewer && tag.label ? tag.label : existing.label,
    chemistry: tagNewer ? tag.chemistry : existing.chemistry,
    status: tagNewer ? tag.status : existing.status,
    voltageV: tagNewer && tagVoltageV > 0 ? tagVoltageV : existing.voltageV,
    internalResistanceMOhm:
      tagNewer && tagIrMOhm > 0 ? tagIrMOhm : existing.internalResistanceMOhm,
    baselineIrMOhm: mergedBaselineIr,
    chargedAt: Math.max(existing.chargedAt || 0, tagChargedAt),
    lastChargedMah: tagNewer && tagMah >= 0 ? tagMah : existing.lastChargedMah,
    lastChargeDurationMin:
      tagNewer && tagChargeDur >= 0 ? tagChargeDur : existing.lastChargeDurationMin,
    lastMeasuredAt: Math.max(existing.lastMeasuredAt || 0, tagNewer ? tagUpdatedMs : 0),
    cycleCount: mergedCycles
  })

  return {
    battery: merged,
    tagNewer,
    shouldAppendLog: tagNewer && (tagVoltageV > 0 || tagIrMOhm > 0)
  }
}

export interface SettledUsbLoadCurve {
  ocvV: number
  loadedV: number | undefined
  loadCurrentA: number | undefined
  directIrMOhm: number | undefined
  chargedMah: number | undefined
  sampleCount: number
}

/**
 * Distills a streamed USB curve into inputs for `recordLoadTest()` / `diagnoseBattery()`.
 */
export function settleUsbCurveSamples(
  samples: readonly UsbInstrumentSample[],
  _chemistry: BatteryChemistry = 'NIMH_12V'
): SettledUsbLoadCurve | null {
  if (!samples || samples.length === 0) return null

  const ocvSamples = samples.filter((s) => s.phase === 'OCV' || Math.abs(s.currentA) < 1.5)
  const loadSamples = samples.filter((s) => s.phase === 'LOAD_TEST' || Math.abs(s.currentA) >= 5.0)
  const ocvV =
    ocvSamples.length > 0
      ? Math.round(
          (ocvSamples.reduce((acc, s) => acc + s.voltageV, 0) / ocvSamples.length) * 100
        ) / 100
      : Math.round(Math.max(...samples.map((s) => s.voltageV)) * 100) / 100

  let loadedV: number | undefined
  let loadCurrentA: number | undefined
  let directIrMOhm: number | undefined

  if (loadSamples.length > 0) {
    // Use the lowest stable voltage under load to capture peak sag risk
    const worst = loadSamples.reduce((min, s) => (s.voltageV < min.voltageV ? s : min), loadSamples[0]!)
    loadedV = Math.round(worst.voltageV * 100) / 100
    loadCurrentA = Math.round(Math.abs(worst.currentA) * 100) / 100

    const irReported = loadSamples.find((s) => typeof s.irMOhm === 'number' && s.irMOhm! > 0)?.irMOhm
    if (typeof irReported === 'number') {
      directIrMOhm = Math.round(irReported * 10) / 10
    } else {
      const calc = calculateLoadTestMetrics({ ocvV, loadedV, loadCurrentA })
      directIrMOhm = calc?.irMOhm
    }
  }

  const maxMah = samples.reduce<number | undefined>((acc, s) => {
    if (typeof s.mah === 'number' && Number.isFinite(s.mah) && s.mah >= 0) {
      return acc === undefined ? s.mah : Math.max(acc, s.mah)
    }
    return acc
  }, undefined)

  return {
    ocvV,
    loadedV,
    loadCurrentA,
    directIrMOhm,
    chargedMah: maxMah,
    sampleCount: samples.length
  }
}
