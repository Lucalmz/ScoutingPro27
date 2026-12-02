import { describe, expect, it } from 'vitest'
import {
  calculateLoadTestMetrics,
  clampBatteryFields,
  collectBrokenMatchKeys,
  detectInRobotConflicts,
  diagnoseBattery,
  evaluateBatteryHealth,
  getBatteryTimerState,
  predictPeakLoadVoltage,
  recommendNextBattery
} from '@/utils/pitbox/batteryEngine'
import type { BatteryAsset } from '@/types/pitBox'
import type { ScoutingRecord } from '@/types'

function makeBattery(overrides: Partial<BatteryAsset> & { id: string }): BatteryAsset {
  return clampBatteryFields({
    eventId: 'evt-1',
    label: overrides.id.toUpperCase(),
    tagColor: 'green',
    status: 'READY',
    chemistry: 'NIMH_12V',
    voltageV: 13.4,
    internalResistanceMOhm: 85,
    cycleCount: 1,
    lastMatchKey: '',
    statusChangedAt: 1_000_000,
    chargedAt: 0,
    lastMeasuredAt: 1_000_000,
    cooldownMinutes: 15,
    chargeTargetMinutes: 45,
    healthGrade: 'A',
    notes: '',
    updatedBy: 'Scout',
    isDeleted: false,
    ...overrides
  })
}

describe('batteryEngine & NiMH false-charge detection', () => {
  it('calculates Ohm Law DCIR from 10-ohm resistor load test and predicts 18A voltage sag', () => {
    // V_oc = 13.30V, V_load = 12.10V across 10 ohm => I = 1.21A, R_int = (1.20 / 1.21) * 1000 = 991.7 mOhm
    const severe = calculateLoadTestMetrics({ ocvV: 13.3, loadedV: 12.1, loadResistanceOhm: 10 })
    expect(severe).not.toBeNull()
    expect(severe!.loadCurrentA).toBeCloseTo(1.21, 2)
    expect(severe!.irMOhm).toBeCloseTo(991.7, 1)

    // Healthy pack: V_oc = 13.40V, V_load = 13.30V across 10 ohm => I = 1.33A, R_int = 75.2 mOhm
    const healthy = calculateLoadTestMetrics({ ocvV: 13.4, loadedV: 13.3, loadResistanceOhm: 10 })
    expect(healthy!.irMOhm).toBeCloseTo(75.2, 1)
    expect(predictPeakLoadVoltage(13.4, healthy!.irMOhm, 18)).toBeCloseTo(12.05, 2)
    expect(predictPeakLoadVoltage(13.3, 250, 18)).toBeCloseTo(8.8, 2) // < 9.2V brownout risk
  })

  it('detects surface charge (<30m rest & >0.65V rest decay) and -dV false peak early cutoff', () => {
    const now = 10_000_000

    // 1. Just taken off charger 5m ago reading 14.15V (unsettled surface charge)
    const freshOffCharger = makeBattery({
      id: 'b_surface',
      voltageV: 14.15,
      postChargeVoltageV: 14.15,
      internalResistanceMOhm: -1,
      chargedAt: now - 5 * 60_000,
      lastMeasuredAt: now - 5 * 60_000
    })
    const surfDiag = diagnoseBattery(freshOffCharger, now)
    expect(surfDiag.flags).toContain('SURFACE_CHARGE_UNSETTLED')
    expect(surfDiag.surfaceRestRemainingMs).toBe(25 * 60_000)
    expect(surfDiag.verdict).toBe('SUSPECT')

    // 2. Resting drop > 0.65V + short 8-min charge (320 mAh) => FALSE_CHARGE
    const falsePeak = makeBattery({
      id: 'b_false_peak',
      voltageV: 13.1,
      postChargeVoltageV: 14.1,
      internalResistanceMOhm: -1,
      chargedAt: now - 40 * 60_000,
      lastChargeDurationMin: 8,
      lastChargedMah: 320,
      skippedCooldown: true
    })
    const fpDiag = diagnoseBattery(falsePeak, now)
    expect(fpDiag.flags).toEqual(
      expect.arrayContaining([
        'EXCESSIVE_REST_DECAY',
        'FALSE_PEAK_SHORT_CHARGE',
        'FALSE_PEAK_LOW_MAH',
        'HOT_CHARGE_RISK'
      ])
    )
    expect(fpDiag.verdict).toBe('FALSE_CHARGE')
    expect(fpDiag.competitionReady).toBe(false)
  })

  it('detects critical DCIR, 18A brownout sag, IR +50% trend degradation, and dead-cell signature', () => {
    const now = 20_000_000

    // High DCIR 220 mOhm + baseline 110 mOhm -> 18A sag below 9.2V => FALSE_CHARGE
    const highIr = makeBattery({
      id: 'b_high_ir',
      voltageV: 13.0,
      internalResistanceMOhm: 220,
      baselineIrMOhm: 110
    })
    const irDiag = diagnoseBattery(highIr, now)
    expect(irDiag.flags).toEqual(
      expect.arrayContaining(['CRITICAL_INTERNAL_RESISTANCE', 'IR_TREND_DEGRADATION', 'BROWNOUT_SAG_RISK'])
    )
    expect(irDiag.verdict).toBe('FALSE_CHARGE')
    expect(irDiag.healthGrade).toBe('WARN')

    // 10S NiMH with 1 shorted cell (~11.8V resting)
    const deadCell = makeBattery({
      id: 'b_dead_cell',
      voltageV: 11.85,
      internalResistanceMOhm: 95
    })
    const dcDiag = diagnoseBattery(deadCell, now)
    expect(dcDiag.flags).toContain('POSSIBLE_DEAD_CELL')
    expect(dcDiag.verdict).toBe('FALSE_CHARGE')
  })

  it('excludes FALSE_CHARGE batteries and ranks VERIFIED_REAL READY batteries highest', () => {
    const now = 2_000_000
    const batteries: BatteryAsset[] = [
      makeBattery({ id: 'b_retired', status: 'RETIRED', voltageV: 13.8 }),
      makeBattery({ id: 'b_deleted', status: 'READY', isDeleted: true, voltageV: 13.9 }),
      makeBattery({ id: 'b_in_robot', status: 'IN_ROBOT', voltageV: 13.7 }),
      makeBattery({ id: 'b_false', status: 'READY', voltageV: 13.2, internalResistanceMOhm: 230, label: 'BAT-FALSE' }),
      makeBattery({ id: 'b_unverified', status: 'READY', voltageV: 12.8, internalResistanceMOhm: -1, label: 'BAT-UNVER' }),
      makeBattery({ id: 'b_cooling', status: 'COOLDOWN', statusChangedAt: now - 5 * 60_000, cooldownMinutes: 15 }),
      makeBattery({ id: 'b_charging', status: 'CHARGING', statusChangedAt: now - 30 * 60_000, voltageV: 13.2 }),
      makeBattery({ id: 'b_ready_worn', status: 'READY', voltageV: 13.3, internalResistanceMOhm: 115, cycleCount: 6, label: 'BAT-WORN' }),
      makeBattery({ id: 'b_ready_fresh', status: 'READY', voltageV: 13.5, internalResistanceMOhm: 75, cycleCount: 1, label: 'BAT-FRESH' })
    ]

    const rec = recommendNextBattery(batteries, now)
    expect(rec.battery?.id).toBe('b_ready_fresh')
    expect(rec.verdict).toBe('VERIFIED_REAL')
    expect(rec.reasonKey).toBe('pitbox.battery_rec_ready')
    expect(rec.reasonParams.label).toBe('BAT-FRESH')

    // If only FALSE_CHARGE batteries remain, recommendNextBattery returns null
    const falseOnly = recommendNextBattery([batteries[3]!], now)
    expect(falseOnly.battery).toBeNull()
    expect(falseOnly.reasonKey).toBe('pitbox.battery_all_false_or_unready')

    const finishedCooldown = getBatteryTimerState(batteries[5]!, now + 11 * 60_000)
    expect(finishedCooldown.isComplete).toBe(true)
    expect(finishedCooldown.progressPct).toBe(100)
  })

  it('flags WARN health on broken match key or post-match collapse', () => {
    const records: ScoutingRecord[] = [
      {
        id: 'r1',
        eventId: 'evt-1',
        scoutId: 'u1',
        scoutName: 'S',
        matchNumber: 12,
        teamNumber: 27570,
        autoScore: 0,
        teleopScore: 0,
        endgameScore: 0,
        totalScore: 0,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: true,
        version: 1
      }
    ]
    const brokenKeys = collectBrokenMatchKeys(records, 27570)
    expect(brokenKeys.has('Q12')).toBe(true)

    const afterBrokenMatch = makeBattery({ id: 'b3', voltageV: 13.4, lastMatchKey: 'Q12', postMatchVoltageV: 11.4 })
    expect(evaluateBatteryHealth(afterBrokenMatch, brokenKeys)).toBe('WARN')
  })

  it('detects dual IN_ROBOT concurrency conflicts and picks latest statusChangedAt as primary', () => {
    const older = makeBattery({ id: 'b_old', label: 'BAT-01', status: 'IN_ROBOT', statusChangedAt: 1000 })
    const newer = makeBattery({ id: 'b_new', label: 'BAT-02', status: 'IN_ROBOT', statusChangedAt: 5000 })
    const ready = makeBattery({ id: 'b_ready', label: 'BAT-03', status: 'READY' })

    const res = detectInRobotConflicts([older, newer, ready])
    expect(res.hasConflict).toBe(true)
    expect(res.primary?.id).toBe('b_new')
    expect(res.duplicates.map((d) => d.id)).toEqual(['b_old'])
  })
})
