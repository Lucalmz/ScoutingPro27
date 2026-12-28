import { describe, it, expect } from 'vitest'
import { buildPitBoxAlarmSpecs } from '@/utils/pitbox/pitAlarmPlanner'
import type { BatteryAsset, PitOpsState } from '@/types/pitBox'
import type { OfficialMatch } from '@/types'

function makeBattery(overrides: Partial<BatteryAsset> = {}): BatteryAsset {
  return {
    id: 'bat_1',
    eventId: 'evt-1',
    label: 'BAT-01',
    tagColor: 'green',
    status: 'READY',
    chemistry: 'NIMH_12V',
    voltageV: 13.4,
    internalResistanceMOhm: 90,
    loadedVoltageV: -1,
    loadTestCurrentA: -1,
    postChargeVoltageV: -1,
    chargedAt: 0,
    lastChargeDurationMin: -1,
    lastChargedMah: -1,
    lastMeasuredAt: 0,
    skippedCooldown: false,
    baselineIrMOhm: 90,
    postMatchVoltageV: -1,
    cycleCount: 1,
    lastMatchKey: '',
    statusChangedAt: 0,
    cooldownMinutes: 15,
    chargeTargetMinutes: 45,
    healthGrade: 'A',
    notes: '',
    updatedBy: 'scout',
    isDeleted: false,
    ...overrides
  }
}

describe('pitAlarmPlanner', () => {
  const baseNow = Date.parse('2026-12-27T10:00:00.000Z')
  const opsState: PitOpsState = {
    eventId: 'evt-1',
    targetTeamNumber: 27570,
    delayOffsetMin: 0,
    manualCurrentMatchNum: 0,
    avgMatchIntervalMin: 7,
    manualTargetEpochMs: 0,
    autoPredictEnabled: true,
    updatedBy: 'scout',
    updatedAt: baseNow
  }

  it('schedules 20m prep, 8m queue, cooldown, charge, and surface-rest alarms in order', () => {
    const matchStartIso = new Date(baseNow + 40 * 60_000).toISOString()
    const officialMatches: OfficialMatch[] = [
      {
        matchNum: 5,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        description: 'Qual 5',
        startTime: matchStartIso,
        actualStartTime: null,
        scores: null,
        teams: [
          { teamNumber: 27570, alliance: 'red', onField: true },
          { teamNumber: 1234, alliance: 'blue', onField: true }
        ]
      }
    ]

    const batteries: BatteryAsset[] = [
      makeBattery({
        id: 'bat_cool',
        label: 'BAT-COOL',
        status: 'COOLDOWN',
        statusChangedAt: baseNow - 5 * 60_000,
        cooldownMinutes: 15 // due in +10m
      }),
      makeBattery({
        id: 'bat_chg',
        label: 'BAT-CHG',
        status: 'CHARGING',
        statusChangedAt: baseNow - 15 * 60_000,
        chargeTargetMinutes: 45 // due in +30m
      }),
      makeBattery({
        id: 'bat_rest',
        label: 'BAT-REST',
        status: 'READY',
        chargedAt: baseNow - 10 * 60_000 // surface rest 30m -> due in +20m
      })
    ]

    const specs = buildPitBoxAlarmSpecs({
      eventId: 'evt-1',
      nowMs: baseNow,
      batteries,
      opsState,
      officialMatches,
      schedules: [],
      targetTeamNumber: 27570
    })

    const kinds = specs.map((s) => s.kind)
    expect(kinds).toContain('MATCH_PREP_20M')
    expect(kinds).toContain('MATCH_QUEUE_8M')
    expect(kinds).toContain('BATTERY_COOLDOWN_DONE')
    expect(kinds).toContain('BATTERY_SURFACE_REST_DONE')
    expect(kinds).toContain('BATTERY_CHARGE_DONE')

    // Verify chronological sorting
    for (let i = 1; i < specs.length; i++) {
      expect(specs[i]!.triggerEpochMs).toBeGreaterThanOrEqual(specs[i - 1]!.triggerEpochMs)
    }

    const prep = specs.find((s) => s.kind === 'MATCH_PREP_20M')!
    const queue = specs.find((s) => s.kind === 'MATCH_QUEUE_8M')!
    expect(prep.triggerEpochMs).toBe(baseNow + 20 * 60_000)
    expect(queue.triggerEpochMs).toBe(baseNow + 32 * 60_000)
    expect(queue.severity).toBe('critical')
  })

  it('emits BATTERY_SWAP alert when match is within 20m and no IN_ROBOT battery is mounted', () => {
    const officialMatches: OfficialMatch[] = [
      {
        matchNum: 2,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        description: 'Qual 2',
        startTime: new Date(baseNow + 12 * 60_000).toISOString(),
        actualStartTime: null,
        scores: null,
        teams: [{ teamNumber: 27570, alliance: 'red', onField: true }]
      }
    ]

    const specs = buildPitBoxAlarmSpecs({
      eventId: 'evt-1',
      nowMs: baseNow,
      batteries: [makeBattery({ status: 'READY' })],
      opsState,
      officialMatches,
      schedules: [],
      targetTeamNumber: 27570
    })

    expect(specs.some((s) => s.kind === 'MATCH_PREP_20M')).toBe(false) // already past 20m window
    expect(specs.some((s) => s.kind === 'BATTERY_SWAP')).toBe(true)
    expect(specs.some((s) => s.kind === 'MATCH_QUEUE_8M')).toBe(true)
  })
})
