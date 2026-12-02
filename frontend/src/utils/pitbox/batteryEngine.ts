import type { ScoutingRecord } from '@/types'
import type {
  BatteryAsset,
  BatteryChemistry,
  BatteryDiagnosticReport,
  BatteryHealthGrade,
  BatteryStatus,
  BatteryTagColor,
  FalseChargeFlag,
  FalseChargeVerdict
} from '@/types/pitBox'
import { formatMatchBadge } from '@/utils/tournament'

export const DEFAULT_COOLDOWN_MINUTES = 15
export const DEFAULT_CHARGE_TARGET_MINUTES = 45

export interface ChemistryProfile {
  peakMatchCurrentA: number
  irGoodMOhm: number
  irWarnMOhm: number
  irCriticalMOhm: number
  surfaceChargeHighV: number
  surfaceRestMin: number
  restDecayWarnV: number
  restedFullMinV: number
  lowOcvWarnV: number
  deadCellMinV: number
  deadCellMaxV: number
  postMatchCollapseV: number
  falsePeakMinChargeMin: number
  falsePeakMinMah: number
  matchSafePredV: number
  warnPredV: number
  surfaceDiscountV: number
}

export const BATTERY_CHEMISTRY_PROFILES: Record<BatteryChemistry, ChemistryProfile> = {
  NIMH_12V: {
    peakMatchCurrentA: 18,
    irGoodMOhm: 120,
    irWarnMOhm: 160,
    irCriticalMOhm: 200,
    surfaceChargeHighV: 13.85,
    surfaceRestMin: 30,
    restDecayWarnV: 0.65,
    restedFullMinV: 13.0,
    lowOcvWarnV: 12.4,
    deadCellMinV: 11.2,
    deadCellMaxV: 12.15,
    postMatchCollapseV: 11.8,
    falsePeakMinChargeMin: 15,
    falsePeakMinMah: 500,
    matchSafePredV: 10.2,
    warnPredV: 9.2,
    surfaceDiscountV: 0.8
  },
  SLA_12V: {
    peakMatchCurrentA: 120,
    irGoodMOhm: 22,
    irWarnMOhm: 35,
    irCriticalMOhm: 50,
    surfaceChargeHighV: 13.4,
    surfaceRestMin: 30,
    restDecayWarnV: 0.55,
    restedFullMinV: 12.7,
    lowOcvWarnV: 12.2,
    deadCellMinV: 10.0,
    deadCellMaxV: 11.4,
    postMatchCollapseV: 11.9,
    falsePeakMinChargeMin: 20,
    falsePeakMinMah: 1500,
    matchSafePredV: 9.5,
    warnPredV: 8.0,
    surfaceDiscountV: 0.5
  }
}

const VALID_TAG_COLORS = new Set<BatteryTagColor>(['red', 'blue', 'green', 'amber', 'purple', 'slate'])
const VALID_STATUSES = new Set<BatteryStatus>(['READY', 'IN_ROBOT', 'COOLDOWN', 'CHARGING', 'RETIRED'])
const VALID_GRADES = new Set<BatteryHealthGrade>(['A', 'B', 'C', 'WARN'])
const VALID_CHEMISTRIES = new Set<BatteryChemistry>(['NIMH_12V', 'SLA_12V'])

export interface BatteryTimerState {
  active: boolean
  elapsedMs: number
  totalMs: number
  remainingMs: number
  progressPct: number
  isComplete: boolean
}

export interface InRobotConflictResult {
  primary: BatteryAsset | null
  duplicates: BatteryAsset[]
  hasConflict: boolean
}

export interface BatteryRecommendation {
  battery: BatteryAsset | null
  score: number
  verdict: FalseChargeVerdict | null
  predictedLoadV: number | null
  reasonKey: string
  reasonParams: Record<string, string | number>
}

export interface LoadTestCalculation {
  irMOhm: number
  loadCurrentA: number
  voltageDropV: number
  sagPct: number
}

function clampOptionalFloat(raw: unknown, max: number, decimals: number): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return -1
  const factor = Math.pow(10, decimals)
  return Math.round(Math.min(max, n) * factor) / factor
}

function clampOptionalTimestamp(raw: unknown): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

export function clampBatteryFields(raw: Partial<BatteryAsset> & { id: string; eventId: string }): BatteryAsset {
  const label = (raw.label ?? '').trim().slice(0, 24) || 'BAT-01'
  const notes = (raw.notes ?? '').trim().slice(0, 160)
  const lastMatchKey = (raw.lastMatchKey ?? '').trim().slice(0, 24)
  const updatedBy = (raw.updatedBy ?? '').trim().slice(0, 64)

  const tagColor: BatteryTagColor = VALID_TAG_COLORS.has(raw.tagColor as BatteryTagColor)
    ? (raw.tagColor as BatteryTagColor)
    : 'slate'
  const status: BatteryStatus = VALID_STATUSES.has(raw.status as BatteryStatus)
    ? (raw.status as BatteryStatus)
    : 'READY'
  const healthGrade: BatteryHealthGrade = VALID_GRADES.has(raw.healthGrade as BatteryHealthGrade)
    ? (raw.healthGrade as BatteryHealthGrade)
    : 'A'
  const chemistry: BatteryChemistry = VALID_CHEMISTRIES.has(raw.chemistry as BatteryChemistry)
    ? (raw.chemistry as BatteryChemistry)
    : 'NIMH_12V'

  const voltageV = clampOptionalFloat(raw.voltageV, 30, 2)
  const internalResistanceMOhm = clampOptionalFloat(raw.internalResistanceMOhm, 5000, 1)
  const loadedVoltageV = clampOptionalFloat(raw.loadedVoltageV, 30, 2)
  const loadTestCurrentA = clampOptionalFloat(raw.loadTestCurrentA, 200, 2)
  const postChargeVoltageV = clampOptionalFloat(raw.postChargeVoltageV, 30, 2)
  const baselineIrMOhm = clampOptionalFloat(raw.baselineIrMOhm, 5000, 1)
  const postMatchVoltageV = clampOptionalFloat(raw.postMatchVoltageV, 30, 2)

  const rawChargeDur = Number(raw.lastChargeDurationMin)
  const lastChargeDurationMin =
    !Number.isFinite(rawChargeDur) || rawChargeDur < 0 ? -1 : Math.round(Math.min(600, rawChargeDur))

  const rawMah = Number(raw.lastChargedMah)
  const lastChargedMah =
    !Number.isFinite(rawMah) || rawMah < 0 ? -1 : Math.round(Math.min(10000, rawMah))

  const rawCycle = Number(raw.cycleCount)
  const cycleCount = Number.isFinite(rawCycle) ? Math.max(0, Math.min(10000, Math.round(rawCycle))) : 0

  const rawCooldown = Number(raw.cooldownMinutes)
  const cooldownMinutes = Number.isFinite(rawCooldown)
    ? Math.max(0, Math.min(60, Math.round(rawCooldown)))
    : DEFAULT_COOLDOWN_MINUTES

  const rawCharge = Number(raw.chargeTargetMinutes)
  const chargeTargetMinutes = Number.isFinite(rawCharge)
    ? Math.max(10, Math.min(180, Math.round(rawCharge)))
    : DEFAULT_CHARGE_TARGET_MINUTES

  const statusChangedAt = clampOptionalTimestamp(raw.statusChangedAt)
  const chargedAt = clampOptionalTimestamp(raw.chargedAt)
  const lastMeasuredAt = clampOptionalTimestamp(raw.lastMeasuredAt)

  return {
    id: raw.id.trim().slice(0, 64),
    eventId: raw.eventId.trim(),
    label,
    tagColor,
    status,
    chemistry,
    voltageV,
    internalResistanceMOhm,
    loadedVoltageV,
    loadTestCurrentA,
    postChargeVoltageV,
    chargedAt,
    lastChargeDurationMin,
    lastChargedMah,
    lastMeasuredAt,
    skippedCooldown: Boolean(raw.skippedCooldown),
    baselineIrMOhm,
    postMatchVoltageV,
    cycleCount,
    lastMatchKey,
    statusChangedAt,
    cooldownMinutes,
    chargeTargetMinutes,
    healthGrade,
    notes,
    updatedBy,
    isDeleted: Boolean(raw.isDeleted)
  }
}

export function collectBrokenMatchKeys(records: ScoutingRecord[], teamNumber?: number | null): Set<string> {
  const broken = new Set<string>()
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (!rec || rec.isDeleted || !rec.isBroken) continue
    if (teamNumber && Number(rec.teamNumber) !== Number(teamNumber)) continue
    broken.add(formatMatchBadge(rec))
  }
  return broken
}

/**
 * Computes DC Internal Resistance via Ohm's Law:
 * R_int = ((V_oc - V_load) / I_load) * 1000 (in mΩ),
 * where I_load = loadCurrentA ?? (loadedV / loadResistanceOhm).
 */
export function calculateLoadTestMetrics(params: {
  ocvV: number
  loadedV: number
  loadResistanceOhm?: number
  loadCurrentA?: number
}): LoadTestCalculation | null {
  const { ocvV, loadedV, loadResistanceOhm, loadCurrentA } = params
  if (!Number.isFinite(ocvV) || !Number.isFinite(loadedV) || ocvV <= 0 || loadedV <= 0 || ocvV <= loadedV) {
    return null
  }
  let currentA = 0
  if (typeof loadCurrentA === 'number' && Number.isFinite(loadCurrentA) && loadCurrentA > 0) {
    currentA = loadCurrentA
  } else if (typeof loadResistanceOhm === 'number' && Number.isFinite(loadResistanceOhm) && loadResistanceOhm > 0) {
    currentA = loadedV / loadResistanceOhm
  }
  if (!Number.isFinite(currentA) || currentA <= 0) {
    return null
  }
  const voltageDropV = ocvV - loadedV
  const irMOhm = Math.round(((voltageDropV / currentA) * 1000) * 10) / 10
  const sagPct = Math.round(((voltageDropV / ocvV) * 100) * 10) / 10
  return {
    irMOhm: Math.min(5000, Math.max(0, irMOhm)),
    loadCurrentA: Math.round(currentA * 100) / 100,
    voltageDropV: Math.round(voltageDropV * 100) / 100,
    sagPct
  }
}

export function predictPeakLoadVoltage(
  ocvV: number,
  irMOhm: number,
  peakCurrentA = 18
): number | null {
  if (!Number.isFinite(ocvV) || !Number.isFinite(irMOhm) || ocvV <= 0 || irMOhm < 0 || peakCurrentA <= 0) {
    return null
  }
  const pred = ocvV - peakCurrentA * (irMOhm / 1000)
  return Math.round(Math.max(0, pred) * 100) / 100
}

const HARD_FALSE_CHARGE_FLAGS = new Set<FalseChargeFlag>([
  'CRITICAL_INTERNAL_RESISTANCE',
  'LOAD_VOLTAGE_COLLAPSE',
  'BROWNOUT_SAG_RISK',
  'POSSIBLE_DEAD_CELL'
])

/**
 * Industry-grade FTC 12V NiMH / SLA false-charge (虚电) & SOH diagnostic engine.
 * Combines 5 electrochemical signal families:
 *  1. Surface charge relaxation (<30m rest or >0.65V post-charge sag)
 *  2. Smart-charger -dV False Peak early cutoff (short charge, low mAh, hot charge)
 *  3. DCIR / Ohm's Law 18A brownout sag prediction & baseline trend degradation
 *  4. Dead-cell OCV signature (e.g. 11.2..12.15V on 10S NiMH)
 *  5. Post-match collapse or broken-robot match linkage
 */
export function diagnoseBattery(
  battery: BatteryAsset,
  nowMs: number,
  brokenMatchKeys?: Set<string>
): BatteryDiagnosticReport {
  const profile = BATTERY_CHEMISTRY_PROFILES[battery.chemistry] ?? BATTERY_CHEMISTRY_PROFILES.NIMH_12V
  const flags: FalseChargeFlag[] = []
  let risk = 0

  // Resolve effective DCIR (direct measurement or derived from loaded test)
  let effectiveIrMOhm: number | null = battery.internalResistanceMOhm > 0 ? battery.internalResistanceMOhm : null
  if (
    effectiveIrMOhm === null &&
    battery.voltageV > 0 &&
    battery.loadedVoltageV > 0 &&
    battery.loadTestCurrentA > 0
  ) {
    const calc = calculateLoadTestMetrics({
      ocvV: battery.voltageV,
      loadedV: battery.loadedVoltageV,
      loadCurrentA: battery.loadTestCurrentA
    })
    if (calc) {
      effectiveIrMOhm = calc.irMOhm
    }
  }

  // 1. Surface Charge & Relaxation Curve
  const restRequiredMs = profile.surfaceRestMin * 60_000
  let surfaceRestRemainingMs = 0
  if (battery.chargedAt > 0 && nowMs >= battery.chargedAt) {
    const elapsedSinceCharge = nowMs - battery.chargedAt
    if (elapsedSinceCharge < restRequiredMs) {
      surfaceRestRemainingMs = restRequiredMs - elapsedSinceCharge
    }
  }

  const measureFreshAfterCharge =
    battery.chargedAt > 0 &&
    (battery.lastMeasuredAt <= 0 || battery.lastMeasuredAt - battery.chargedAt < restRequiredMs)
  const hasHighSurfaceReading =
    (battery.voltageV >= profile.surfaceChargeHighV && (surfaceRestRemainingMs > 0 || measureFreshAfterCharge)) ||
    (battery.postChargeVoltageV >= profile.surfaceChargeHighV &&
      battery.voltageV <= 0 &&
      surfaceRestRemainingMs > 0)

  if (
    (surfaceRestRemainingMs > 0 &&
      (battery.status === 'READY' || battery.status === 'IN_ROBOT') &&
      (battery.voltageV >= profile.surfaceChargeHighV ||
        battery.postChargeVoltageV >= profile.surfaceChargeHighV ||
        battery.voltageV <= 0)) ||
    hasHighSurfaceReading
  ) {
    flags.push('SURFACE_CHARGE_UNSETTLED')
    risk += 25
  }

  if (
    battery.postChargeVoltageV > 0 &&
    battery.voltageV > 0 &&
    battery.postChargeVoltageV - battery.voltageV > profile.restDecayWarnV
  ) {
    flags.push('EXCESSIVE_REST_DECAY')
    risk += 35
  }

  // 2. Smart-Charger -dV False Peak Early Cutoff
  if (battery.lastChargeDurationMin >= 0 && battery.lastChargeDurationMin < profile.falsePeakMinChargeMin) {
    flags.push('FALSE_PEAK_SHORT_CHARGE')
    risk += 35
  }
  if (battery.lastChargedMah >= 0 && battery.lastChargedMah < profile.falsePeakMinMah) {
    flags.push('FALSE_PEAK_LOW_MAH')
    risk += 40
  }
  if (battery.skippedCooldown) {
    flags.push('HOT_CHARGE_RISK')
    risk += 20
  }

  // 3. DCIR, Load-Test Voltage Collapse & 18A Brownout Sag Prediction
  let predictedMatchLoadV: number | null = null
  const ocvForPrediction =
    battery.voltageV > 0
      ? battery.voltageV - (flags.includes('SURFACE_CHARGE_UNSETTLED') ? profile.surfaceDiscountV : 0)
      : battery.postChargeVoltageV > 0
        ? battery.postChargeVoltageV - profile.surfaceDiscountV
        : -1

  if (effectiveIrMOhm !== null && ocvForPrediction > 0) {
    predictedMatchLoadV = predictPeakLoadVoltage(ocvForPrediction, effectiveIrMOhm, profile.peakMatchCurrentA)
  }

  if (effectiveIrMOhm !== null) {
    if (effectiveIrMOhm >= profile.irCriticalMOhm) {
      flags.push('CRITICAL_INTERNAL_RESISTANCE')
      risk += 60
    } else if (effectiveIrMOhm >= profile.irWarnMOhm) {
      flags.push('HIGH_INTERNAL_RESISTANCE')
      risk += 35
    }
    if (battery.baselineIrMOhm > 0 && effectiveIrMOhm >= battery.baselineIrMOhm * 1.5 && effectiveIrMOhm > profile.irGoodMOhm) {
      flags.push('IR_TREND_DEGRADATION')
      risk += 25
    }
  }

  if (battery.loadedVoltageV > 0 && battery.loadedVoltageV < profile.warnPredV) {
    flags.push('LOAD_VOLTAGE_COLLAPSE')
    risk += 55
  }

  if (predictedMatchLoadV !== null && predictedMatchLoadV < profile.warnPredV) {
    flags.push('BROWNOUT_SAG_RISK')
    risk += 55
  }

  // 4. Dead-Cell / Low-OCV Signature & 5. Post-Match Collapse / Broken Match
  if (
    battery.voltageV > 0 &&
    battery.voltageV >= profile.deadCellMinV &&
    battery.voltageV <= profile.deadCellMaxV &&
    (battery.status === 'READY' || battery.status === 'IN_ROBOT')
  ) {
    flags.push('POSSIBLE_DEAD_CELL')
    risk += 60
  } else if (
    battery.voltageV > 0 &&
    battery.voltageV < profile.lowOcvWarnV &&
    (battery.status === 'READY' || battery.status === 'IN_ROBOT')
  ) {
    risk += 25
  }

  if (battery.postMatchVoltageV > 0 && battery.postMatchVoltageV < profile.postMatchCollapseV) {
    flags.push('POST_MATCH_COLLAPSE')
    risk += 30
  }

  if (battery.lastMatchKey && brokenMatchKeys?.has(battery.lastMatchKey)) {
    flags.push('BROKEN_MATCH_LINKED')
    risk += 30
  }

  const falseChargeRiskScore = Math.max(0, Math.min(100, Math.round(risk)))
  const hasHardFlag = flags.some((f) => HARD_FALSE_CHARGE_FLAGS.has(f))

  let verdict: FalseChargeVerdict
  if (falseChargeRiskScore >= 55 || hasHardFlag) {
    verdict = 'FALSE_CHARGE'
  } else if (falseChargeRiskScore >= 25) {
    verdict = 'SUSPECT'
  } else if (
    effectiveIrMOhm !== null ||
    (battery.voltageV >= profile.restedFullMinV && surfaceRestRemainingMs === 0)
  ) {
    verdict = 'VERIFIED_REAL'
  } else {
    verdict = 'UNVERIFIED'
  }

  // SOH estimation (0..100%)
  let soh = 100
  if (effectiveIrMOhm !== null) {
    const irExcess = Math.max(0, effectiveIrMOhm - profile.irGoodMOhm * 0.65)
    const irSpan = Math.max(20, profile.irCriticalMOhm - profile.irGoodMOhm * 0.65)
    soh -= Math.min(60, (irExcess / irSpan) * 52)
  }
  if (flags.includes('POSSIBLE_DEAD_CELL')) soh -= 45
  if (flags.includes('LOAD_VOLTAGE_COLLAPSE')) soh -= 35
  if (flags.includes('POST_MATCH_COLLAPSE')) soh -= 20
  if (flags.includes('IR_TREND_DEGRADATION')) soh -= 15
  soh -= Math.min(15, battery.cycleCount * 0.6)
  const sohPct = Math.max(5, Math.min(100, Math.round(soh)))

  let healthGrade: BatteryHealthGrade
  if (
    verdict === 'FALSE_CHARGE' ||
    flags.includes('BROKEN_MATCH_LINKED') ||
    flags.includes('POST_MATCH_COLLAPSE') ||
    (effectiveIrMOhm !== null && effectiveIrMOhm >= profile.irWarnMOhm)
  ) {
    healthGrade = 'WARN'
  } else if (sohPct >= 82 && verdict === 'VERIFIED_REAL' && (effectiveIrMOhm === null || effectiveIrMOhm <= profile.irGoodMOhm)) {
    healthGrade = 'A'
  } else if (sohPct >= 62 && falseChargeRiskScore < 25) {
    healthGrade = 'B'
  } else {
    healthGrade = 'C'
  }

  const competitionReady =
    !battery.isDeleted &&
    battery.status !== 'RETIRED' &&
    verdict !== 'FALSE_CHARGE' &&
    healthGrade !== 'WARN' &&
    surfaceRestRemainingMs === 0

  let recommendedActionKey = 'pitbox.bat_action_ready_match'
  if (flags.includes('POSSIBLE_DEAD_CELL') || flags.includes('CRITICAL_INTERNAL_RESISTANCE')) {
    recommendedActionKey = 'pitbox.bat_action_retire_or_practice'
  } else if (flags.includes('FALSE_PEAK_SHORT_CHARGE') || flags.includes('FALSE_PEAK_LOW_MAH')) {
    recommendedActionKey = 'pitbox.bat_action_recharge_after_cool'
  } else if (flags.includes('SURFACE_CHARGE_UNSETTLED')) {
    recommendedActionKey = 'pitbox.bat_action_wait_surface_rest'
  } else if (flags.includes('LOAD_VOLTAGE_COLLAPSE') || flags.includes('BROWNOUT_SAG_RISK')) {
    recommendedActionKey = 'pitbox.bat_action_run_load_test'
  } else if (verdict === 'UNVERIFIED') {
    recommendedActionKey = 'pitbox.bat_action_measure_dcir'
  }

  return {
    effectiveIrMOhm,
    predictedMatchLoadV,
    sohPct,
    falseChargeRiskScore,
    verdict,
    flags,
    surfaceRestRemainingMs,
    competitionReady,
    recommendedActionKey,
    healthGrade
  }
}

export function evaluateBatteryHealth(
  battery: BatteryAsset,
  brokenMatchKeys?: Set<string>,
  nowMs?: number
): BatteryHealthGrade {
  const refNow =
    typeof nowMs === 'number' && Number.isFinite(nowMs)
      ? nowMs
      : Math.max(battery.lastMeasuredAt || 0, battery.chargedAt || 0, battery.statusChangedAt || 0)
  return diagnoseBattery(battery, refNow, brokenMatchKeys).healthGrade
}

export function getBatteryTimerState(battery: BatteryAsset, nowMs: number): BatteryTimerState {
  if (battery.status !== 'COOLDOWN' && battery.status !== 'CHARGING') {
    return {
      active: false,
      elapsedMs: 0,
      totalMs: 0,
      remainingMs: 0,
      progressPct: 100,
      isComplete: true
    }
  }
  const targetMin = battery.status === 'COOLDOWN' ? battery.cooldownMinutes : battery.chargeTargetMinutes
  const totalMs = Math.max(0, targetMin) * 60_000
  const elapsedMs = battery.statusChangedAt > 0 ? Math.max(0, nowMs - battery.statusChangedAt) : 0
  if (totalMs <= 0) {
    return {
      active: true,
      elapsedMs,
      totalMs: 0,
      remainingMs: 0,
      progressPct: 100,
      isComplete: true
    }
  }
  const remainingMs = Math.max(0, totalMs - elapsedMs)
  const progressPct = Math.max(0, Math.min(100, Math.round((elapsedMs / totalMs) * 100)))
  return {
    active: true,
    elapsedMs,
    totalMs,
    remainingMs,
    progressPct,
    isComplete: remainingMs === 0
  }
}

export function detectInRobotConflicts(batteries: BatteryAsset[]): InRobotConflictResult {
  const inRobot = batteries
    .filter((b) => !b.isDeleted && b.status === 'IN_ROBOT')
    .sort((a, b) => {
      if (b.statusChangedAt !== a.statusChangedAt) {
        return b.statusChangedAt - a.statusChangedAt
      }
      return a.id.localeCompare(b.id)
    })

  if (inRobot.length === 0) {
    return { primary: null, duplicates: [], hasConflict: false }
  }
  return {
    primary: inRobot[0]!,
    duplicates: inRobot.slice(1),
    hasConflict: inRobot.length > 1
  }
}

function verdictPriority(verdict: FalseChargeVerdict): number {
  switch (verdict) {
    case 'VERIFIED_REAL':
      return 3000
    case 'UNVERIFIED':
      return 1200
    case 'SUSPECT':
      return 200
    case 'FALSE_CHARGE':
    default:
      return -10000
  }
}

function healthPriority(grade: BatteryHealthGrade): number {
  switch (grade) {
    case 'A':
      return 300
    case 'B':
      return 200
    case 'C':
      return 100
    case 'WARN':
    default:
      return 0
  }
}

export function recommendNextBattery(
  batteries: BatteryAsset[],
  nowMs: number,
  brokenMatchKeys?: Set<string>
): BatteryRecommendation {
  const candidates: Array<{
    battery: BatteryAsset
    score: number
    diag: BatteryDiagnosticReport
    timer: BatteryTimerState
  }> = []

  let hadFalseChargeOnly = false

  for (let i = 0; i < batteries.length; i++) {
    const b = batteries[i]!
    if (b.isDeleted || b.status === 'RETIRED' || b.status === 'IN_ROBOT') continue

    const timer = getBatteryTimerState(b, nowMs)
    if (b.status === 'COOLDOWN' && !timer.isComplete) {
      continue
    }

    const diag = diagnoseBattery(b, nowMs, brokenMatchKeys)
    if (diag.verdict === 'FALSE_CHARGE') {
      hadFalseChargeOnly = true
      continue
    }

    let score = 0
    if (b.status === 'READY') {
      score += 10_000
    } else if (b.status === 'CHARGING') {
      score += timer.isComplete ? 6_000 : 3_000 + timer.progressPct * 15
    } else if (b.status === 'COOLDOWN') {
      score += 2_000
    }

    score += verdictPriority(diag.verdict)
    score += healthPriority(diag.healthGrade) * 3
    score += diag.sohPct * 10
    score -= diag.falseChargeRiskScore * 25

    if (diag.predictedMatchLoadV !== null) {
      score += Math.round(diag.predictedMatchLoadV * 120)
    } else if (b.voltageV > 0) {
      score += Math.round(b.voltageV * 80)
    }

    if (diag.effectiveIrMOhm !== null) {
      score -= Math.min(800, diag.effectiveIrMOhm * 2)
    }

    score -= Math.min(500, b.cycleCount * 20)

    if (b.statusChangedAt > 0 && nowMs > b.statusChangedAt) {
      const restedMin = Math.min(120, Math.floor((nowMs - b.statusChangedAt) / 60_000))
      score += restedMin * 0.5
    }

    candidates.push({ battery: b, score, diag, timer })
  }

  if (candidates.length === 0) {
    return {
      battery: null,
      score: 0,
      verdict: null,
      predictedLoadV: null,
      reasonKey: hadFalseChargeOnly ? 'pitbox.battery_all_false_or_unready' : 'pitbox.battery_no_candidate',
      reasonParams: {}
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.battery.cycleCount !== b.battery.cycleCount) {
      return a.battery.cycleCount - b.battery.cycleCount
    }
    return a.battery.label.localeCompare(b.battery.label)
  })

  const best = candidates[0]!
  const voltLabel = best.battery.voltageV > 0 ? `${best.battery.voltageV.toFixed(2)}V` : '--V'
  let reasonKey = 'pitbox.battery_rec_ready'
  if (best.battery.status === 'CHARGING') {
    reasonKey = best.timer.isComplete ? 'pitbox.battery_rec_charged' : 'pitbox.battery_rec_charging'
  } else if (best.battery.status === 'COOLDOWN') {
    reasonKey = 'pitbox.battery_rec_cooled'
  }

  return {
    battery: best.battery,
    score: Math.round(best.score),
    verdict: best.diag.verdict,
    predictedLoadV: best.diag.predictedMatchLoadV,
    reasonKey,
    reasonParams: {
      label: best.battery.label,
      voltage: voltLabel,
      cycles: best.battery.cycleCount,
      grade: best.diag.healthGrade,
      soh: best.diag.sohPct,
      pct: best.timer.progressPct
    }
  }
}
