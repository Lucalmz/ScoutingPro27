import { describe, expect, it } from 'vitest'
import {
  buildTeamMatchTimeline,
  computeNextMatchStatus,
  formatCountdownDuration,
  resolveTargetTeamNumber
} from '@/utils/pitbox/nextMatchEngine'
import { clampBatteryFields } from '@/utils/pitbox/batteryEngine'
import type { OfficialMatch } from '@/types'
import type { PitOpsState } from '@/types/pitBox'

function makeOps(overrides?: Partial<PitOpsState>): PitOpsState {
  return {
    eventId: 'evt-1',
    targetTeamNumber: 27570,
    delayOffsetMin: 0,
    manualCurrentMatchNum: 0,
    avgMatchIntervalMin: 7,
    manualTargetEpochMs: 0,
    updatedBy: 'Coach',
    updatedAt: 0,
    ...overrides
  }
}

describe('nextMatchEngine', () => {
  it('merges matches, skips played matches, treats scores===null strictly as unplayed, and sorts QUAL->PLAYOFF', () => {
    const t0 = Date.parse('2026-11-30T10:00:00.000Z')
    const officialMatches: OfficialMatch[] = [
      {
        matchNum: 2,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        startTime: new Date(t0 + 40 * 60_000).toISOString(),
        scores: null,
        teams: [
          { teamNumber: 27570, alliance: 'Red', onField: true },
          { teamNumber: 1111, alliance: 'Blue', onField: true }
        ]
      },
      {
        matchNum: 1,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: new Date(t0 - 15 * 60_000).toISOString(),
        scores: {
          red: { penaltyPointsCommitted: 0, totalPointsNp: 50, finalScore: 50 },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: 30, finalScore: 30 }
        },
        teams: [
          { teamNumber: 27570, alliance: 'Red', onField: true },
          { teamNumber: 2222, alliance: 'Blue', onField: true }
        ]
      },
      {
        matchNum: 5,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: new Date(t0 + 10 * 60_000).toISOString(),
        scores: null,
        teams: [
          { teamNumber: 3333, alliance: 'Red', onField: true },
          { teamNumber: 27570, alliance: 'Blue', onField: true }
        ]
      }
    ]

    const timeline = buildTeamMatchTimeline(27570, officialMatches, [])
    expect(timeline.playedMatches.map((m) => m.badge)).toEqual(['Q1'])
    expect(timeline.upcomingMatches.map((m) => m.badge)).toEqual(['Q5', 'P1-2'])
    expect(timeline.nextMatch?.badge).toBe('Q5')
    expect(timeline.nextMatch?.ourAlliance).toBe('blue')
    expect(timeline.onDeckMatch?.badge).toBe('P1-2')
  })

  it('applies delayOffsetMin, transitions 3 prep phases, and triggers/clears <20m battery swap warning', () => {
    const now = Date.parse('2026-11-30T10:00:00.000Z')
    const officialMatches: OfficialMatch[] = [
      {
        matchNum: 1,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: new Date(now - 10 * 60_000).toISOString(),
        scores: {
          red: { penaltyPointsCommitted: 0, totalPointsNp: 40, finalScore: 40 },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: 20, finalScore: 20 }
        },
        teams: [{ teamNumber: 27570, alliance: 'Red' }]
      },
      {
        matchNum: 5,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: new Date(now + 15 * 60_000).toISOString(),
        scores: null,
        teams: [{ teamNumber: 27570, alliance: 'Red' }]
      }
    ]
    const timeline = buildTeamMatchTimeline(27570, officialMatches, [])

    const unswappedBat = clampBatteryFields({
      id: 'b1',
      eventId: 'evt-1',
      label: 'BAT-01',
      status: 'IN_ROBOT',
      lastMatchKey: 'Q1',
      statusChangedAt: now - 20 * 60_000
    })

    // 15m remaining (<20m) + battery still from Q1 -> prep_warn + swap warning
    const warnStatus = computeNextMatchStatus({
      nowMs: now,
      timeline,
      opsState: makeOps({ delayOffsetMin: 0 }),
      activeInRobotBattery: unswappedBat,
      allEventOfficialMatches: officialMatches
    })
    expect(warnStatus.phase).toBe('prep_warn')
    expect(warnStatus.needsBatterySwapWarning).toBe(true)
    expect(warnStatus.swapWarningReasonKey).toBe('pitbox.warn_battery_not_swapped')
    expect(warnStatus.suggestedDelayMin).toBe(10)
    expect(warnStatus.formattedCountdown).toBe('15:00')

    // Adding +10m delay pushes match to 25m -> charging_window, clears <20m warning
    const delayedStatus = computeNextMatchStatus({
      nowMs: now,
      timeline,
      opsState: makeOps({ delayOffsetMin: 10 }),
      activeInRobotBattery: unswappedBat
    })
    expect(delayedStatus.phase).toBe('charging_window')
    expect(delayedStatus.needsBatterySwapWarning).toBe(false)
    expect(delayedStatus.formattedCountdown).toBe('25:00')

    // Freshly swapped battery before Q5 clears swap warning even at 5m (<8m queueing)
    const freshBat = clampBatteryFields({
      id: 'b2',
      eventId: 'evt-1',
      label: 'BAT-02',
      status: 'IN_ROBOT',
      lastMatchKey: '',
      statusChangedAt: now - 60_000
    })
    const queueingStatus = computeNextMatchStatus({
      nowMs: now,
      timeline,
      opsState: makeOps({ delayOffsetMin: -10 }),
      activeInRobotBattery: freshBat
    })
    expect(queueingStatus.phase).toBe('queueing')
    expect(queueingStatus.needsBatterySwapWarning).toBe(false)
    expect(formatCountdownDuration(-90_000)).toBe('-01:30')
  })

  it('supports manual pace fallback and AI my-team fallback', () => {
    const now = 1_000_000
    const timeline = buildTeamMatchTimeline(
      27570,
      [
        {
          matchNum: 10,
          tournamentLevel: 'QUALIFICATION',
          startTime: null,
          scores: null,
          teams: [{ teamNumber: 27570, alliance: 'Red' }]
        }
      ],
      []
    )
    const status = computeNextMatchStatus({
      nowMs: now,
      timeline,
      opsState: makeOps({ manualCurrentMatchNum: 8, avgMatchIntervalMin: 6 }),
      activeInRobotBattery: null
    })
    expect(status.source).toBe('manual_pace')
    expect(status.remainingMs).toBe(12 * 60_000)
    expect(resolveTargetTeamNumber(makeOps({ targetTeamNumber: 0 }), 'evt-1', { 'evt-1': 12345 })).toBe(12345)
  })
})
