import type {
  BatteryAsset,
  BatteryChemistry,
  BatteryHealthGrade,
  BatteryStatus,
  FalseChargeFlag,
  FalseChargeVerdict
} from '@/types/pitBox'
import { diagnoseBattery } from '@/utils/pitbox/batteryEngine'

export const BATTERY_NFC_MIME_TYPE = 'application/vnd.sp27.bat'
export const BATTERY_NFC_SCHEMA_VER = 1
export const BATTERY_NFC_MAX_BYTES = 96
export const BATTERY_NFC_MAX_TEXT_BYTES = 16
export const BATTERY_NFC_UNMEASURED_U16 = 0xffff

const FIXED_HEADER_BYTES = 28
const CRC_BYTES = 2

// Exact bit order synced with Android BatteryNfcCodec.kt and types/pitBox.ts
export const FALSE_CHARGE_FLAG_ORDER: readonly FalseChargeFlag[] = [
  'SURFACE_CHARGE_UNSETTLED',
  'EXCESSIVE_REST_DECAY',
  'FALSE_PEAK_SHORT_CHARGE',
  'FALSE_PEAK_LOW_MAH',
  'HOT_CHARGE_RISK',
  'HIGH_INTERNAL_RESISTANCE',
  'CRITICAL_INTERNAL_RESISTANCE',
  'IR_TREND_DEGRADATION',
  'BROWNOUT_SAG_RISK',
  'LOAD_VOLTAGE_COLLAPSE',
  'POSSIBLE_DEAD_CELL',
  'POST_MATCH_COLLAPSE',
  'BROKEN_MATCH_LINKED'
]

const CHEMISTRIES: readonly BatteryChemistry[] = ['NIMH_12V', 'SLA_12V']
const STATUSES: readonly BatteryStatus[] = ['READY', 'IN_ROBOT', 'COOLDOWN', 'CHARGING', 'RETIRED']
const VERDICTS: readonly FalseChargeVerdict[] = [
  'VERIFIED_REAL',
  'UNVERIFIED',
  'SUSPECT',
  'FALSE_CHARGE'
]
const GRADES: readonly BatteryHealthGrade[] = ['A', 'B', 'C', 'WARN']

export interface BatteryNfcPayload {
  schemaVer: number
  flagsBitmask: number
  chemistry: BatteryChemistry
  status: BatteryStatus
  verdict: FalseChargeVerdict
  healthGrade: BatteryHealthGrade
  falseChargeScore: number
  cycleCount: number
  voltageMv: number
  irTenthsMOhm: number
  baselineIrTenthsMOhm: number
  lastChargedEpochSec: number
  lastChargedMah: number
  lastChargeDurMin: number
  updatedAtSec: number
  batteryId: string
  label: string
}

export function flagsToBitmask(flags: readonly FalseChargeFlag[]): number {
  let mask = 0
  for (const flag of flags) {
    const bit = FALSE_CHARGE_FLAG_ORDER.indexOf(flag)
    if (bit >= 0 && bit < 16) {
      mask |= 1 << bit
    }
  }
  return mask & 0xffff
}

export function bitmaskToFlags(bitmask: number): FalseChargeFlag[] {
  const out: FalseChargeFlag[] = []
  for (let i = 0; i < FALSE_CHARGE_FLAG_ORDER.length; i++) {
    if ((bitmask & (1 << i)) !== 0) {
      out.push(FALSE_CHARGE_FLAG_ORDER[i]!)
    }
  }
  return out
}

export function crc16CcittFalse(bytes: Uint8Array, offset = 0, length = bytes.length - offset): number {
  let crc = 0xffff
  const end = offset + length
  for (let i = offset; i < end; i++) {
    crc ^= (bytes[i]! & 0xff) << 8
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff
      } else {
        crc = (crc << 1) & 0xffff
      }
    }
  }
  return crc & 0xffff
}

function truncateUtf8(input: string, maxBytes: number): Uint8Array {
  const encoder = new TextEncoder()
  const raw = encoder.encode((input || '').trim())
  if (raw.length <= maxBytes) return raw
  let end = maxBytes
  // Step back over UTF-8 continuation bytes (0b10xxxxxx) so we never split a multi-byte char.
  while (end > 0 && (raw[end]! & 0xc0) === 0x80) {
    end--
  }
  return raw.slice(0, end)
}

function clampU16(val: number): number {
  if (!Number.isFinite(val) || val < 0) return BATTERY_NFC_UNMEASURED_U16
  return Math.min(0xffff, Math.round(val))
}

function clampU32(val: number): number {
  if (!Number.isFinite(val) || val < 0) return 0
  return Math.min(0xffffffff, Math.floor(val))
}

export function encodeBatteryNfcPayload(payload: BatteryNfcPayload): Uint8Array {
  const idBytes = truncateUtf8(payload.batteryId, BATTERY_NFC_MAX_TEXT_BYTES)
  const labelBytes = truncateUtf8(payload.label, BATTERY_NFC_MAX_TEXT_BYTES)
  const totalLen = FIXED_HEADER_BYTES + 1 + idBytes.length + 1 + labelBytes.length + CRC_BYTES
  if (totalLen > BATTERY_NFC_MAX_BYTES) {
    throw new Error(`Encoded NFC battery payload exceeds ${BATTERY_NFC_MAX_BYTES}B (${totalLen})`)
  }

  const out = new Uint8Array(totalLen)
  const view = new DataView(out.buffer)
  out[0] = 0x53 // 'S'
  out[1] = 0x50 // 'P'
  out[2] = BATTERY_NFC_SCHEMA_VER
  view.setUint16(3, payload.flagsBitmask & 0xffff, false)

  const chemIdx = Math.max(0, CHEMISTRIES.indexOf(payload.chemistry))
  const statusIdx = Math.max(0, STATUSES.indexOf(payload.status))
  out[5] = ((chemIdx & 0x0f) << 4) | (statusIdx & 0x0f)

  const verdictIdx = VERDICTS.indexOf(payload.verdict)
  const gradeIdx = Math.max(0, GRADES.indexOf(payload.healthGrade))
  out[6] = (((verdictIdx >= 0 ? verdictIdx : 1) & 0x0f) << 4) | (gradeIdx & 0x0f)

  out[7] = Math.max(0, Math.min(100, Math.round(payload.falseChargeScore)))
  view.setUint16(8, Math.max(0, Math.min(0xffff, Math.round(payload.cycleCount))), false)
  view.setUint16(10, clampU16(payload.voltageMv), false)
  view.setUint16(12, clampU16(payload.irTenthsMOhm), false)
  view.setUint16(14, clampU16(payload.baselineIrTenthsMOhm), false)
  view.setUint32(16, clampU32(payload.lastChargedEpochSec), false)
  view.setUint16(20, clampU16(payload.lastChargedMah), false)
  view.setUint16(22, clampU16(payload.lastChargeDurMin), false)
  view.setUint32(24, clampU32(payload.updatedAtSec), false)

  let offset = FIXED_HEADER_BYTES
  out[offset++] = idBytes.length
  out.set(idBytes, offset)
  offset += idBytes.length
  out[offset++] = labelBytes.length
  out.set(labelBytes, offset)
  offset += labelBytes.length

  const crc = crc16CcittFalse(out, 0, totalLen - CRC_BYTES)
  view.setUint16(offset, crc, false)
  return out
}

export function decodeBatteryNfcPayload(bytes: Uint8Array): BatteryNfcPayload {
  const minLen = FIXED_HEADER_BYTES + 2 + CRC_BYTES
  if (bytes.length < minLen || bytes.length > BATTERY_NFC_MAX_BYTES) {
    throw new Error(`Invalid NFC battery payload length: ${bytes.length}`)
  }
  if (bytes[0] !== 0x53 || bytes[1] !== 0x50) {
    throw new Error('Invalid NFC battery payload magic')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const expectedCrc = crc16CcittFalse(bytes, 0, bytes.length - CRC_BYTES)
  const actualCrc = view.getUint16(bytes.length - CRC_BYTES, false)
  if (expectedCrc !== actualCrc) {
    throw new Error(
      `NFC battery payload CRC-16 mismatch (expected=0x${expectedCrc.toString(16)}, actual=0x${actualCrc.toString(16)})`
    )
  }

  const schemaVer = bytes[2]!
  if (schemaVer !== BATTERY_NFC_SCHEMA_VER) {
    throw new Error(`Unsupported NFC battery schema version: ${schemaVer}`)
  }

  const flagsBitmask = view.getUint16(3, false)
  const chemAndStatus = bytes[5]!
  const chemIdx = (chemAndStatus >> 4) & 0x0f
  const statusIdx = chemAndStatus & 0x0f

  const verdictAndGrade = bytes[6]!
  const verdictIdx = (verdictAndGrade >> 4) & 0x0f
  const gradeIdx = verdictAndGrade & 0x0f

  const dataEnd = bytes.length - CRC_BYTES
  let offset = FIXED_HEADER_BYTES
  const idLen = bytes[offset++]!
  if (idLen > BATTERY_NFC_MAX_TEXT_BYTES || offset + idLen >= dataEnd) {
    throw new Error(`Invalid batteryId length: ${idLen}`)
  }
  const decoder = new TextDecoder()
  const batteryId = decoder.decode(bytes.subarray(offset, offset + idLen))
  offset += idLen

  const labelLen = bytes[offset++]!
  if (labelLen > BATTERY_NFC_MAX_TEXT_BYTES || offset + labelLen !== dataEnd) {
    throw new Error(`Invalid label length or trailing bytes: ${labelLen}`)
  }
  const label = decoder.decode(bytes.subarray(offset, offset + labelLen))

  return {
    schemaVer,
    flagsBitmask,
    chemistry: CHEMISTRIES[chemIdx] ?? 'NIMH_12V',
    status: STATUSES[statusIdx] ?? 'READY',
    verdict: VERDICTS[verdictIdx] ?? 'UNVERIFIED',
    healthGrade: GRADES[gradeIdx] ?? 'A',
    falseChargeScore: Math.min(100, bytes[7]!),
    cycleCount: view.getUint16(8, false),
    voltageMv: view.getUint16(10, false),
    irTenthsMOhm: view.getUint16(12, false),
    baselineIrTenthsMOhm: view.getUint16(14, false),
    lastChargedEpochSec: view.getUint32(16, false),
    lastChargedMah: view.getUint16(20, false),
    lastChargeDurMin: view.getUint16(22, false),
    updatedAtSec: view.getUint32(24, false),
    batteryId,
    label
  }
}

export function buildNfcPayloadFromBattery(battery: BatteryAsset, nowMs: number): BatteryNfcPayload {
  const diag = diagnoseBattery(battery, nowMs)
  return {
    schemaVer: BATTERY_NFC_SCHEMA_VER,
    flagsBitmask: flagsToBitmask(diag.flags),
    chemistry: battery.chemistry,
    status: battery.status,
    verdict: diag.verdict,
    healthGrade: diag.healthGrade,
    falseChargeScore: diag.falseChargeRiskScore,
    cycleCount: battery.cycleCount,
    voltageMv: battery.voltageV > 0 ? Math.round(battery.voltageV * 1000) : BATTERY_NFC_UNMEASURED_U16,
    irTenthsMOhm:
      diag.effectiveIrMOhm !== null && diag.effectiveIrMOhm > 0
        ? Math.round(diag.effectiveIrMOhm * 10)
        : BATTERY_NFC_UNMEASURED_U16,
    baselineIrTenthsMOhm:
      battery.baselineIrMOhm > 0
        ? Math.round(battery.baselineIrMOhm * 10)
        : BATTERY_NFC_UNMEASURED_U16,
    lastChargedEpochSec: battery.chargedAt > 0 ? Math.floor(battery.chargedAt / 1000) : 0,
    lastChargedMah: battery.lastChargedMah >= 0 ? Math.round(battery.lastChargedMah) : BATTERY_NFC_UNMEASURED_U16,
    lastChargeDurMin:
      battery.lastChargeDurationMin >= 0
        ? Math.round(battery.lastChargeDurationMin)
        : BATTERY_NFC_UNMEASURED_U16,
    updatedAtSec: Math.floor(Math.max(nowMs, battery.lastMeasuredAt || 0, battery.statusChangedAt || 0) / 1000),
    batteryId: battery.id,
    label: battery.label
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}
