import { describe, expect, it } from 'vitest'
import { predictEventSchedule } from '@/utils/pitbox/schedulePredictor'
import type { OfficialMatch } from '@/types'

function iso(baseMs: number, offsetMin: number): string {
  return new Date(baseMs + offsetMin * 60_000).toISOString()
}

describe('schedulePredictor', () => {
  it('detects delay, estimates efficiency with recency weighting, and rejects sudden spike incidents', () => {
    const t0 = Date.parse('2026-12-02T09:00:00.000Z')
    // Scheduled every 6 min: Q1=0, Q2=6, Q3=12, Q4=18, Q5=24, Q6=30, Q7=36, Q8=42, Q9=48, Q10=54
    // Actuals: Q1=0, Q2=7.5, Q3=15.0, Q4=22.5, Q5=50.5 (+28m incident!), Q6=58.0 (+7.5), Q7=65.5 (+7.5)
    // Normal clean pace = 7.5m/match (80% efficiency vs 6m scheduled), cumulative delay at Q7 = 65.5 - 36 = +29.5m (~30m).
    const actualOffsets = [0, 7.5, 15.0, 22.5, 50.5, 58.0, 65.5]
    const matches: OfficialMatch[] = []

    for (let m = 1; m <= 10; m++) {
      const played = m <= 7
      matches.push({
        matchNum: m,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: iso(t0, (m - 1) * 6),
        actualStartTime: played ? iso(t0, actualOffsets[m - 1]!) : null,
        scores: played
          ? {
              red: { penaltyPointsCommitted: 0, totalPointsNp: 60, finalScore: 60 },
              blue: { penaltyPointsCommitted: 0, totalPointsNp: 45, finalScore: 45 }
            }
          : null,
        teams: [
          { teamNumber: 27570, alliance: 'Red', onField: true },
          { teamNumber: 1000 + m, alliance: 'Blue', onField: true }
        ]
      })
    }

    const nowMs = t0 + 67 * 60_000
    const res = predictEventSchedule({ officialMatches: matches, nowMs })
    const stats = res.activeStats!

    expect(res.activeLevel).toBe('QUALIFICATION')
    expect(stats.hasActualTiming).toBe(true)
    expect(stats.playedCount).toBe(7)
    expect(stats.unplayedCount).toBe(3)

    // Strictly rejects ONLY the Q4 -> Q5 28-minute incident
    expect(stats.outlierCount).toBe(1)
    expect(stats.rejectedOutliers[0]!.fromBadge).toBe('Q4')
    expect(stats.rejectedOutliers[0]!.toBadge).toBe('Q5')
    expect(stats.rejectedOutliers[0]!.outlierReason).toBe('spike_incident')
    expect(stats.rejectedOutliers[0]!.actualIntervalMin).toBeCloseTo(28, 1)

    // Clean interval stays 7.5m (80% efficiency), NOT inflated to naive ~10.9m
    expect(stats.scheduledIntervalMin).toBeCloseTo(6.0, 1)
    expect(stats.robustActualIntervalMin).toBeCloseTo(7.5, 1)
    expect(stats.naiveActualIntervalMin!).toBeGreaterThan(10.5)
    expect(stats.efficiencyPct).toBe(80)
    expect(stats.paceRatio).toBeCloseTo(1.25, 2)
    expect(stats.confidence).toBe('high')

    // Current delay includes the permanent shift from the past incident (~30m)
    expect(stats.currentDelayMin).toBe(30)

    // Future projections advance from Q7 (65.5m) by 7.5m/match:
    // Q8 = 65.5 + 7.5 = 73.0m (sched 42m -> +31m delay)
    // Q9 = 73.0 + 7.5 = 80.5m (sched 48m -> +33m delay)
    // Q10 = 80.5 + 7.5 = 88.0m (sched 54m -> +34m delay)
    const q8 = res.matchTimingsByKey['QUALIFICATION_0_8']!
    const q9 = res.matchTimingsByKey['QUALIFICATION_0_9']!
    const q10 = res.matchTimingsByKey['QUALIFICATION_0_10']!

    expect(q8.source).toBe('predicted_pace')
    expect(q8.predictedStartMs).toBe(t0 + 73 * 60_000)
    expect(q8.delayMin).toBe(31)
    expect(q9.predictedStartMs).toBe(t0 + 80.5 * 60_000)
    expect(q10.predictedStartMs).toBe(t0 + 88 * 60_000)
    expect(q10.delayMin).toBe(34)

    // Incoming outlier attached on Q5 row for UI inspection
    expect(res.matchTimingsByKey['QUALIFICATION_0_5']!.incomingOutlier?.toBadge).toBe('Q5')
  })

  it('rejects multiple spike incidents without contaminating robust pace (50% breakdown MAD)', () => {
    const t0 = Date.parse('2026-12-02T09:00:00.000Z')
    // 8 played matches => 7 intervals: [7, 7, 24, 7, 20, 7, 7] on 6m schedule
    const actualOffsets = [0, 7, 14, 38, 45, 65, 72, 79]
    const matches: OfficialMatch[] = actualOffsets.map((min, idx) => ({
      matchNum: idx + 1,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      startTime: iso(t0, idx * 6),
      actualStartTime: iso(t0, min),
      scores: {
        red: { penaltyPointsCommitted: 0, totalPointsNp: 30, finalScore: 30 },
        blue: { penaltyPointsCommitted: 0, totalPointsNp: 20, finalScore: 20 }
      },
      teams: []
    }))

    const res = predictEventSchedule({ officialMatches: matches, nowMs: t0 + 81 * 60_000 })
    const stats = res.activeStats!
    expect(stats.outlierCount).toBe(2)
    expect(stats.rejectedOutliers.map((o) => `${o.fromBadge}->${o.toBadge}`)).toEqual(['Q3->Q4', 'Q5->Q6'])
    expect(stats.robustActualIntervalMin).toBeCloseTo(7.0, 1)
    expect(stats.efficiencyPct).toBe(Math.round((6 / 7) * 100))
  })

  it('does not misclassify scheduled lunch breaks as spike incidents or stretch breaks by paceRatio', () => {
    const t0 = Date.parse('2026-12-02T11:30:00.000Z')
    // Q1=0, Q2=6, Q3=12, Q4=18, Q5=24, (LUNCH 60m -> Q6=84), Q7=90, Q8=96
    // Played Q1..Q5 running at 8m/match (Q5 actual = 32m, +8m late). Lunch at 84m absorbs the 8m morning delay!
    const schedOffsets = [0, 6, 12, 18, 24, 84, 90, 96]
    const actualOffsets = [0, 8, 16, 24, 32]
    const matches: OfficialMatch[] = schedOffsets.map((schedMin, idx) => {
      const played = idx < actualOffsets.length
      return {
        matchNum: idx + 1,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: iso(t0, schedMin),
        actualStartTime: played ? iso(t0, actualOffsets[idx]!) : null,
        scores: played
          ? {
              red: { penaltyPointsCommitted: 0, totalPointsNp: 40, finalScore: 40 },
              blue: { penaltyPointsCommitted: 0, totalPointsNp: 40, finalScore: 40 }
            }
          : null,
        teams: []
      }
    })

    const res = predictEventSchedule({ officialMatches: matches, nowMs: t0 + 35 * 60_000 })
    expect(res.activeStats!.outlierCount).toBe(0)
    expect(res.activeStats!.robustActualIntervalMin).toBeCloseTo(8.0, 1)

    // Q6 after lunch starts back on time at 84m, then Q7 takes +8m (=92m), Q8 takes +8m (=100m)
    const q6 = res.matchTimingsByKey['QUALIFICATION_0_6']!
    const q7 = res.matchTimingsByKey['QUALIFICATION_0_7']!
    expect(q6.predictedStartMs).toBe(t0 + 84 * 60_000)
    expect(q6.delayMin).toBe(0)
    expect(q7.predictedStartMs).toBe(t0 + 92 * 60_000)
    expect(q7.delayMin).toBe(2)
  })

  it('detects live overdue delay even when actualStartTime is unavailable', () => {
    const t0 = Date.parse('2026-12-02T10:00:00.000Z')
    const matches: OfficialMatch[] = [
      {
        matchNum: 1,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: iso(t0, 0),
        scores: { red: { penaltyPointsCommitted: 0, totalPointsNp: 20 }, blue: { penaltyPointsCommitted: 0, totalPointsNp: 10 } },
        teams: []
      },
      {
        matchNum: 2,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: iso(t0, 6),
        scores: null,
        teams: []
      },
      {
        matchNum: 3,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: iso(t0, 12),
        scores: null,
        teams: []
      }
    ]

    // Current time is 18m after t0, meaning Q2 (scheduled at +6m) is 12m overdue
    const res = predictEventSchedule({ officialMatches: matches, nowMs: t0 + 18 * 60_000 })
    expect(res.activeStats!.currentDelayMin).toBe(12)
    expect(res.matchTimingsByKey['QUALIFICATION_0_2']!.source).toBe('predicted_overdue')
    expect(res.matchTimingsByKey['QUALIFICATION_0_2']!.delayMin).toBe(12)
    expect(res.matchTimingsByKey['QUALIFICATION_0_3']!.predictedStartMs).toBe(t0 + 24 * 60_000)
  })
})
