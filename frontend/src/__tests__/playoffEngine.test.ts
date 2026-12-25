import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OfficialMatch, PitScoutingRecord, RankingRow, ScoutingRecord } from '@/types'
import type {
  BracketSize,
  OfficialPlayoffMatchSync,
  OfficialPlayoffScheduleHint,
  PlayoffAlliance,
  PlayoffBracketNode,
  PlayoffWorkerRequest,
  PlayoffWorkerResponse
} from '@/types/playoff'
import { getPlayoffBracketTemplate } from '@/utils/analytics/playoffBracketTemplates'
import {
  buildTeamStrengthMap,
  calculateMatchupWinProb,
  computeSwingMatches,
  evaluateAllianceStrength,
  getActivePair,
  getBracketChampion,
  getDownstreamMatchIds,
  inferPlayoffFormatFromOfficialData,
  inferProvisionalAlliancesFromMatches,
  matchOfficialPlayoffResults,
  matchOfficialPlayoffSchedules,
  pruneStaleOverrides,
  resolveProjectedBracket,
  simulatePlayoffMonteCarlo
} from '@/utils/analytics/playoffEngine'
import {
  createPlayoffAsyncRunner,
  getAdaptiveIterations,
  type WorkerLike
} from '@/utils/analytics/playoffAsyncRunner'

function makeAlliance(
  number: number,
  teams: (number | null)[],
  starterIndices?: [number, number]
): PlayoffAlliance {
  return starterIndices ? { number, teams, starterIndices } : { number, teams }
}

function makeAlliances(count: BracketSize): PlayoffAlliance[] {
  return Array.from({ length: count }, (_, idx) => {
    const seed = idx + 1
    return makeAlliance(seed, [seed * 100 + 1, seed * 100 + 2])
  })
}

function makeRankingRow(overrides: Partial<RankingRow> & { teamNumber: number }): RankingRow {
  return {
    teamNumber: overrides.teamNumber,
    matchCount: overrides.matchCount ?? 4,
    avgAutoScore: overrides.avgAutoScore ?? 15,
    avgTeleopScore: overrides.avgTeleopScore ?? 40,
    avgEndgameScore: overrides.avgEndgameScore ?? 15,
    avgMobilityRpPts: overrides.avgMobilityRpPts ?? 8,
    maxScore: overrides.maxScore ?? 80,
    avgRating: overrides.avgRating ?? 70,
    brokenCount: overrides.brokenCount ?? 0,
    trend: overrides.trend ?? 'stable',
    spNpOpr: overrides.spNpOpr,
    spNpOprAuto: overrides.spNpOprAuto,
    spNpOprTeleop: overrides.spNpOprTeleop,
    spNpOprEndgame: overrides.spNpOprEndgame,
    spNpOprOfficialMatches: overrides.spNpOprOfficialMatches
  }
}

function makeRecord(overrides: Partial<ScoutingRecord> & { teamNumber: number }): ScoutingRecord {
  return {
    id: overrides.id ?? `rec-${overrides.teamNumber}-${overrides.matchNumber ?? 1}`,
    eventId: 'evt-1',
    scoutId: overrides.scoutId ?? 'scout-1',
    scoutName: 'Scout 1',
    matchNumber: overrides.matchNumber ?? 1,
    teamNumber: overrides.teamNumber,
    autoScore: overrides.autoScore ?? 15,
    teleopScore: overrides.teleopScore ?? 40,
    endgameScore: overrides.endgameScore ?? 15,
    totalScore: overrides.totalScore ?? 70,
    notes: '',
    rawData: overrides.rawData ?? '{}',
    syncStatus: 'SYNCED',
    createdAt: overrides.createdAt ?? '2026-02-01T10:00:00Z',
    updatedAt: overrides.updatedAt ?? '2026-02-01T10:00:00Z',
    isBroken: overrides.isBroken ?? false,
    isDeleted: overrides.isDeleted ?? false,
    version: overrides.version ?? 1
  }
}

function makePitRecord(
  overrides: Partial<PitScoutingRecord> & { teamNumber: number }
): PitScoutingRecord {
  return {
    id: overrides.id ?? `pit-${overrides.teamNumber}`,
    eventId: 'evt-1',
    teamNumber: overrides.teamNumber,
    scoutId: 'scout-1',
    scoutName: 'Scout 1',
    drivetrainType: 'mecanum',
    weightLbs: 28,
    ballCompatibility: 'universal',
    launcherType: 'flywheel',
    flowerMechanism: 'claw',
    hasColorSensor: true,
    odometryType: 'three_wheel',
    claimedAutoScore: overrides.claimedAutoScore ?? 20,
    claimedTeleopCycles: 8,
    claimedTeleopScore: overrides.claimedTeleopScore ?? 50,
    claimedTeleopPark: overrides.claimedTeleopPark ?? true,
    claimedEndgameScore: overrides.claimedEndgameScore ?? 15,
    claimedTotalScore: overrides.claimedTotalScore ?? 85,
    version: overrides.version ?? 1,
    isDeleted: overrides.isDeleted ?? false,
    updatedAt: overrides.updatedAt ?? '2026-02-01T09:00:00Z'
  }
}

function makePlayoffOfficialMatch(params: {
  matchNum: number
  series?: number
  redTeams: Array<{ teamNumber: number; onField?: boolean }>
  blueTeams: Array<{ teamNumber: number; onField?: boolean }>
  scores: { red: number; blue: number } | null
  tournamentLevel?: string
  description?: string
}): OfficialMatch {
  return {
    matchNum: params.matchNum,
    series: params.series ?? 1,
    tournamentLevel: params.tournamentLevel ?? 'PLAYOFF',
    description: params.description ?? null,
    scores: params.scores
      ? {
          red: { penaltyPointsCommitted: 0, totalPointsNp: params.scores.red, finalScore: params.scores.red },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: params.scores.blue, finalScore: params.scores.blue }
        }
      : null,
    teams: [
      ...params.redTeams.map((t) => ({
        teamNumber: t.teamNumber,
        alliance: 'Red',
        onField: t.onField
      })),
      ...params.blueTeams.map((t) => ({
        teamNumber: t.teamNumber,
        alliance: 'Blue',
        onField: t.onField
      }))
    ]
  }
}

function assertDagAcyclic(nodes: PlayoffBracketNode[]): void {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const final1 = nodes.find((n) => n.bracket === 'finals' && !n.isReset)

  const depsOf = (node: PlayoffBracketNode): string[] => {
    const deps: string[] = []
    if (node.redSource.type !== 'seed') deps.push(node.redSource.matchId)
    if (node.blueSource.type !== 'seed') deps.push(node.blueSource.matchId)
    if (node.isReset && final1) deps.push(final1.id)
    return deps
  }

  const dfs = (id: string) => {
    if (visited.has(id)) return
    expect(visiting.has(id)).toBe(false)
    visiting.add(id)
    const node = byId.get(id)
    expect(node).toBeDefined()
    for (const dep of depsOf(node!)) {
      dfs(dep)
    }
    visiting.delete(id)
    visited.add(id)
  }

  for (const n of nodes) {
    dfs(n.id)
  }
  expect(visited.size).toBe(nodes.length)
}

describe('playoffBracketTemplates', () => {
  it('generates acyclic FTC official double-elimination topologies for 4, 6, and 8 alliances', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const t6 = getPlayoffBracketTemplate(6)
    const t8 = getPlayoffBracketTemplate(8)

    expect(t4).toHaveLength(7)
    expect(t6).toHaveLength(11)
    expect(t8).toHaveLength(15)

    assertDagAcyclic(t4)
    assertDagAcyclic(t6)
    assertDagAcyclic(t8)

    // Verify 4-alliance R1 seeding & reset
    expect(t4[0].redSource).toEqual({ type: 'seed', seed: 1 })
    expect(t4[0].blueSource).toEqual({ type: 'seed', seed: 4 })
    expect(t4[1].redSource).toEqual({ type: 'seed', seed: 2 })
    expect(t4[1].blueSource).toEqual({ type: 'seed', seed: 3 })
    expect(t4[6].isReset).toBe(true)

    // Verify 6-alliance R1/R2 byes for seeds 1 and 2
    expect(t6[0].redSource).toEqual({ type: 'seed', seed: 4 })
    expect(t6[0].blueSource).toEqual({ type: 'seed', seed: 5 })
    expect(t6[1].redSource).toEqual({ type: 'seed', seed: 3 })
    expect(t6[1].blueSource).toEqual({ type: 'seed', seed: 6 })
    expect(t6[2].redSource).toEqual({ type: 'seed', seed: 1 })
    expect(t6[3].redSource).toEqual({ type: 'seed', seed: 2 })
    expect(t6[10].isReset).toBe(true)

    // Verify 8-alliance R1 seeding & reset
    expect(t8[0].redSource).toEqual({ type: 'seed', seed: 1 })
    expect(t8[0].blueSource).toEqual({ type: 'seed', seed: 8 })
    expect(t8[1].redSource).toEqual({ type: 'seed', seed: 4 })
    expect(t8[1].blueSource).toEqual({ type: 'seed', seed: 5 })
    expect(t8[2].redSource).toEqual({ type: 'seed', seed: 2 })
    expect(t8[2].blueSource).toEqual({ type: 'seed', seed: 7 })
    expect(t8[3].redSource).toEqual({ type: 'seed', seed: 3 })
    expect(t8[3].blueSource).toEqual({ type: 'seed', seed: 6 })
    expect(t8[14].isReset).toBe(true)
  })

  it('enforces anti-rematch loser bracket crossover for all R1/R2 outcomes in 6- and 8-alliance brackets', () => {
    // 6-alliance bracket: M5 = L(M2) vs L(M3), M6 = L(M1) vs L(M4)
    const t6 = getPlayoffBracketTemplate(6)
    const a6 = makeAlliances(6)
    for (let mask = 0; mask < 16; mask++) {
      const overrides: Record<string, 'red' | 'blue'> = {
        M1: mask & 1 ? 'red' : 'blue',
        M2: mask & 2 ? 'red' : 'blue',
        M3: mask & 4 ? 'red' : 'blue',
        M4: mask & 8 ? 'red' : 'blue'
      }
      const proj = resolveProjectedBracket(t6, a6, overrides, {}, {})
      const priorPairs = new Set(
        proj.slice(0, 4).map((p) => {
          const r = p.redAllianceNumber!
          const b = p.blueAllianceNumber!
          return `${Math.min(r, b)}-${Math.max(r, b)}`
        })
      )
      for (const lowerMatchId of ['M5', 'M6']) {
        const lm = proj.find((p) => p.matchId === lowerMatchId)!
        const pair = `${Math.min(lm.redAllianceNumber!, lm.blueAllianceNumber!)}-${Math.max(lm.redAllianceNumber!, lm.blueAllianceNumber!)}`
        expect(priorPairs.has(pair)).toBe(false)
      }
    }

    // 8-alliance bracket: M9 = L(M8) vs W(M5), M10 = L(M7) vs W(M6)
    const t8 = getPlayoffBracketTemplate(8)
    const a8 = makeAlliances(8)
    for (let mask = 0; mask < 256; mask++) {
      const overrides: Record<string, 'red' | 'blue'> = {
        M1: mask & 1 ? 'red' : 'blue',
        M2: mask & 2 ? 'red' : 'blue',
        M3: mask & 4 ? 'red' : 'blue',
        M4: mask & 8 ? 'red' : 'blue',
        M5: mask & 16 ? 'red' : 'blue',
        M6: mask & 32 ? 'red' : 'blue',
        M7: mask & 64 ? 'red' : 'blue',
        M8: mask & 128 ? 'red' : 'blue'
      }
      const proj = resolveProjectedBracket(t8, a8, overrides, {}, {})
      const priorPairs = new Set(
        proj.slice(0, 8).map((p) => {
          const r = p.redAllianceNumber!
          const b = p.blueAllianceNumber!
          return `${Math.min(r, b)}-${Math.max(r, b)}`
        })
      )
      for (const lowerMatchId of ['M9', 'M10']) {
        const lm = proj.find((p) => p.matchId === lowerMatchId)!
        const pair = `${Math.min(lm.redAllianceNumber!, lm.blueAllianceNumber!)}-${Math.max(lm.redAllianceNumber!, lm.blueAllianceNumber!)}`
        expect(priorPairs.has(pair)).toBe(false)
      }
    }
  })

  it('activates Bracket Reset only when lower bracket champion wins Final 1 and skips it otherwise', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const a4 = makeAlliances(4)

    // Upper champ (red) wins M6 -> M7 skipped, champion is M3 winner (Alliance 1)
    const upperWinsProj = resolveProjectedBracket(
      t4,
      a4,
      { M1: 'red', M2: 'red', M3: 'red', M4: 'red', M5: 'red', M6: 'red' },
      {},
      {}
    )
    const m7Skipped = upperWinsProj.find((p) => p.matchId === 'M7')!
    expect(m7Skipped.isSkippedReset).toBe(true)
    expect(m7Skipped.isPlayable).toBe(false)
    expect(getBracketChampion(t4, upperWinsProj)).toBe(1)

    // Lower champ (blue, Alliance 2) wins M6 -> M7 active; if M7 blue wins, champion is 2
    const resetProj = resolveProjectedBracket(
      t4,
      a4,
      { M1: 'red', M2: 'red', M3: 'red', M4: 'red', M5: 'red', M6: 'blue', M7: 'blue' },
      {},
      {}
    )
    const m7Active = resetProj.find((p) => p.matchId === 'M7')!
    expect(m7Active.isSkippedReset).toBe(false)
    expect(m7Active.isPlayable).toBe(true)
    expect(m7Active.redAllianceNumber).toBe(1)
    expect(m7Active.blueAllianceNumber).toBe(2)
    expect(getBracketChampion(t4, resetProj)).toBe(2)
  })
})

describe('playoffEngine strength modeling & win probability', () => {
  it('computes blended strength, sample stdDev from non-broken records, and handles all-broken team fallback', () => {
    const rankings: RankingRow[] = [
      // Team 101: blended (0.65 * 80 + 0.35 * 60 = 73)
      makeRankingRow({
        teamNumber: 101,
        matchCount: 4,
        brokenCount: 1,
        avgRating: 60,
        spNpOpr: 80,
        spNpOprOfficialMatches: 3,
        avgMobilityRpPts: 9
      }),
      // Team 102: all matches broken (matchCount === brokenCount === 2), smoothed spNpOpr 0 -> must fall back to Pit!
      makeRankingRow({
        teamNumber: 102,
        matchCount: 2,
        brokenCount: 2,
        avgRating: 0,
        spNpOpr: 0,
        spNpOprOfficialMatches: 0
      }),
      // Team 103: scout-only
      makeRankingRow({
        teamNumber: 103,
        matchCount: 2,
        brokenCount: 0,
        avgRating: 50
      }),
      // Team 104: all-broken with no pit -> must fall back to event median, NOT 0
      makeRankingRow({
        teamNumber: 104,
        matchCount: 1,
        brokenCount: 1,
        avgRating: 0,
        spNpOpr: 0,
        spNpOprOfficialMatches: 0
      })
    ]

    const records: ScoutingRecord[] = [
      makeRecord({ id: '1', teamNumber: 101, matchNumber: 1, totalScore: 40 }),
      makeRecord({ id: '2', teamNumber: 101, matchNumber: 2, totalScore: 80 }),
      // Duplicate match 2 with newer timestamp -> replaces 80 with 80
      makeRecord({ id: '2b', teamNumber: 101, matchNumber: 2, totalScore: 80, updatedAt: '2026-02-01T11:00:00Z' }),
      // Broken match -> excluded from stdDev, included in brokenRate
      makeRecord({ id: '3', teamNumber: 101, matchNumber: 3, totalScore: 0, isBroken: true }),
      // Deleted match -> completely ignored
      makeRecord({ id: '4', teamNumber: 101, matchNumber: 4, totalScore: 999, isDeleted: true }),
      makeRecord({ id: '5', teamNumber: 102, matchNumber: 1, totalScore: 0, isBroken: true }),
      makeRecord({ id: '6', teamNumber: 102, matchNumber: 2, totalScore: 0, isBroken: true })
    ]

    const pitRecords: PitScoutingRecord[] = [
      makePitRecord({ teamNumber: 102, claimedTotalScore: 100, claimedAutoScore: 20, claimedTeleopScore: 60, claimedEndgameScore: 20 }),
      makePitRecord({ teamNumber: 105, claimedTotalScore: 60, claimedAutoScore: 10, claimedTeleopScore: 40, claimedEndgameScore: 10 })
    ]

    const map = buildTeamStrengthMap(rankings, records, pitRecords)

    const s101 = map.get(101)!
    expect(s101.source).toBe('blended')
    expect(s101.meanScore).toBeCloseTo(73, 1)
    // Sample stdDev of [40, 80] = sqrt((400+400)/1) = 28.28 -> rounded 28.3 (> floor 0.16*73=11.68)
    expect(s101.stdDev).toBeCloseTo(28.3, 1)
    expect(s101.brokenRate).toBeCloseTo(0.25, 2)

    const s102 = map.get(102)!
    expect(s102.source).toBe('pit_fallback')
    expect(s102.meanScore).toBeCloseTo(85, 1) // 100 * 0.85
    expect(s102.brokenRate).toBe(1)

    const s103 = map.get(103)!
    expect(s103.source).toBe('scout_only')
    expect(s103.meanScore).toBe(50)
    expect(s103.stdDev).toBe(8) // floor max(8, 0.16*50) = 8

    const s104 = map.get(104)!
    expect(s104.source).toBe('event_median')
    // Measured teams: 101 (73), 103 (50) -> median = 61.5
    expect(s104.meanScore).toBeCloseTo(61.5, 1)

    const s105 = map.get(105)!
    expect(s105.source).toBe('pit_fallback')
    expect(s105.meanScore).toBe(51) // 60 * 0.85
  })

  it('evaluates 3-robot alliance starters, Swarm RP, combined broken risk, and win probability symmetry', () => {
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 70, avgMobilityRpPts: 9, brokenCount: 1, matchCount: 4 }),
        makeRankingRow({ teamNumber: 102, avgRating: 50, avgMobilityRpPts: 8, brokenCount: 0, matchCount: 4 }),
        makeRankingRow({ teamNumber: 103, avgRating: 30, avgMobilityRpPts: 3, brokenCount: 0, matchCount: 4 }),
        makeRankingRow({ teamNumber: 201, avgRating: 45, avgMobilityRpPts: 6, brokenCount: 0, matchCount: 4 }),
        makeRankingRow({ teamNumber: 202, avgRating: 45, avgMobilityRpPts: 6, brokenCount: 0, matchCount: 4 })
      ],
      [],
      []
    )

    const a1Default = makeAlliance(1, [101, 102, 103])
    expect(getActivePair(a1Default)).toEqual([101, 102])
    const s1Default = evaluateAllianceStrength(a1Default, map)
    expect(s1Default.meanScore).toBe(120)
    expect(s1Default.mobilityRpPts).toBe(17)
    expect(s1Default.hasSwarmRp).toBe(true)
    expect(s1Default.combinedBrokenRisk).toBeCloseTo(0.25, 4)

    const a1CustomStarters = makeAlliance(1, [101, 102, 103], [0, 2])
    expect(getActivePair(a1CustomStarters)).toEqual([101, 103])
    const s1Custom = evaluateAllianceStrength(a1CustomStarters, map)
    expect(s1Custom.meanScore).toBe(100)
    expect(s1Custom.hasSwarmRp).toBe(false)

    const a2 = makeAlliance(2, [201, 202])
    const s2 = evaluateAllianceStrength(a2, map)

    const ab = calculateMatchupWinProb(s1Default, s2)
    const ba = calculateMatchupWinProb(s2, s1Default)
    expect(ab.redWinProb + ab.blueWinProb).toBeCloseTo(1, 12)
    expect(ab.redWinProb + ba.redWinProb).toBeCloseTo(1, 12)
    expect(ab.redWinProb).toBeGreaterThan(0.8)

    const aa = calculateMatchupWinProb(s2, s2)
    expect(aa.redWinProb).toBeCloseTo(0.5, 12)
  })
})

describe('matchOfficialPlayoffResults & projection precedence', () => {
  it('skips null-score and non-playoff matches, aligns sidesSwapped, 3-robot rosters, and Final 1 + Reset rematches', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances: PlayoffAlliance[] = [
      makeAlliance(1, [101, 102, 103]),
      makeAlliance(2, [201, 202, 203]),
      makeAlliance(3, [301, 302]),
      makeAlliance(4, [401, 402])
    ]

    const officialMatches: OfficialMatch[] = [
      // Qualification match must be ignored
      makePlayoffOfficialMatch({
        matchNum: 1,
        series: 0,
        tournamentLevel: 'QUALIFICATION',
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        scores: { red: 200, blue: 50 }
      }),
      // M1 (1 vs 4) with sidesSwapped=true (Alliance 4 on Red, Alliance 1 on Blue using 3rd robot 103!)
      makePlayoffOfficialMatch({
        matchNum: 1,
        series: 1,
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 101 }, { teamNumber: 102, onField: false }, { teamNumber: 103, onField: true }],
        scores: { red: 90, blue: 130 }
      }),
      // M2 (2 vs 3): Alliance 2 wins
      makePlayoffOfficialMatch({
        matchNum: 2,
        series: 1,
        redTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 120, blue: 100 }
      }),
      // M3 (Upper Final: 1 vs 2): Alliance 1 wins
      makePlayoffOfficialMatch({
        matchNum: 3,
        series: 2,
        redTeams: [{ teamNumber: 101 }, { teamNumber: 103 }],
        blueTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        scores: { red: 140, blue: 115 }
      }),
      // M4 (Lower R1: 4 vs 3): Alliance 3 wins
      makePlayoffOfficialMatch({
        matchNum: 4,
        series: 2,
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 80, blue: 110 }
      }),
      // M5 (Lower Final: 2 vs 3): Alliance 2 wins
      makePlayoffOfficialMatch({
        matchNum: 5,
        series: 3,
        redTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 125, blue: 105 }
      }),
      // M6 (Final 1: 1 vs 2): Lower champ (2) wins on Blue -> triggers Reset M7!
      makePlayoffOfficialMatch({
        matchNum: 6,
        series: 4,
        tournamentLevel: 'FINAL',
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        scores: { red: 118, blue: 132 }
      }),
      // M7 (Bracket Reset: 1 vs 2, sidesSwapped=true): Alliance 1 wins on Blue!
      makePlayoffOfficialMatch({
        matchNum: 7,
        series: 5,
        tournamentLevel: 'FINAL',
        redTeams: [{ teamNumber: 201 }, { teamNumber: 203 }],
        blueTeams: [{ teamNumber: 101 }, { teamNumber: 103 }],
        scores: { red: 110, blue: 145 }
      }),
      // Future unplayed match with null scores must be skipped
      makePlayoffOfficialMatch({
        matchNum: 8,
        series: 6,
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        scores: null
      })
    ]

    const synced = matchOfficialPlayoffResults(t4, alliances, officialMatches)
    expect(Object.keys(synced)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7'])

    // M1 normalized back to template (Seed 1 = Red, Seed 4 = Blue)
    expect(synced['M1'].sidesSwapped).toBe(true)
    expect(synced['M1'].redScore).toBe(130)
    expect(synced['M1'].blueScore).toBe(90)
    expect(synced['M1'].winner).toBe('red')
    expect(synced['M1'].redTeams).toEqual([101, 103])

    // Final 1 and Reset mapped cleanly without colliding
    expect(synced['M6'].matchNum).toBe(6)
    expect(synced['M6'].winner).toBe('blue')
    expect(synced['M7'].matchNum).toBe(7)
    expect(synced['M7'].sidesSwapped).toBe(true)
    expect(synced['M7'].redScore).toBe(145)
    expect(synced['M7'].blueScore).toBe(110)
    expect(synced['M7'].winner).toBe('red')

    const proj = resolveProjectedBracket(t4, alliances, {}, synced, {})
    expect(getBracketChampion(t4, proj)).toBe(1)
  })

  it('enforces manualOverride > officialResult > predictedFavorite and cleans downstream/stale overrides', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances = makeAlliances(4)
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 90 }),
        makeRankingRow({ teamNumber: 102, avgRating: 90 }),
        makeRankingRow({ teamNumber: 401, avgRating: 20 }),
        makeRankingRow({ teamNumber: 402, avgRating: 20 })
      ],
      [],
      []
    )
    const officialResults = {
      M1: {
        matchId: 'M1',
        matchNum: 1,
        series: 1,
        redScore: 150,
        blueScore: 40,
        winner: 'red' as const,
        sidesSwapped: false,
        redTeams: [101, 102],
        blueTeams: [401, 402]
      }
    }

    // 1. Manual override beats official & predicted
    const manualProj = resolveProjectedBracket(
      t4,
      alliances,
      { M1: 'blue' },
      officialResults,
      map
    )
    const m1Manual = manualProj.find((p) => p.matchId === 'M1')!
    expect(m1Manual.sourceState).toBe('manual')
    expect(m1Manual.effectiveWinner).toBe('blue')
    expect(manualProj.find((p) => p.matchId === 'M3')!.redAllianceNumber).toBe(4)

    // 2. Without manual override, official beats predicted
    const officialProj = resolveProjectedBracket(t4, alliances, {}, officialResults, map)
    const m1Official = officialProj.find((p) => p.matchId === 'M1')!
    expect(m1Official.sourceState).toBe('official')
    expect(m1Official.effectiveWinner).toBe('red')

    // 3. Downstream match traversal & stale override pruning
    expect(getDownstreamMatchIds(t4, 'M1')).toEqual(['M3', 'M4', 'M5', 'M6', 'M7'])
    const pruned = pruneStaleOverrides(
      t4,
      alliances,
      { M6: 'red', M7: 'blue', M99: 'red' },
      {},
      map
    )
    // M6 forced 'red' causes M7 to be skipped reset, and M99 is invalid -> both pruned!
    expect(pruned).toEqual({ M6: 'red' })
  })

  it('replaces a tied official playoff match with its decisive replay and propagates downstream official matches', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances = makeAlliances(4)

    const officialMatches: OfficialMatch[] = [
      // M1 (1 vs 4) ends in a 100-100 tie
      makePlayoffOfficialMatch({
        matchNum: 1,
        series: 1,
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        scores: { red: 100, blue: 100 }
      }),
      // M2 (2 vs 3) won by Alliance 2
      makePlayoffOfficialMatch({
        matchNum: 2,
        series: 1,
        redTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 115, blue: 95 }
      }),
      // M1 decisive replay (1 vs 4, sidesSwapped=true) won by Alliance 1 (120-90)
      makePlayoffOfficialMatch({
        matchNum: 3,
        series: 1,
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        scores: { red: 90, blue: 120 }
      }),
      // M3 (Upper Final: 1 vs 2) won by Alliance 1
      makePlayoffOfficialMatch({
        matchNum: 4,
        series: 2,
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        scores: { red: 135, blue: 110 }
      }),
      // M4 (Lower R1: 4 vs 3) won by Alliance 3
      makePlayoffOfficialMatch({
        matchNum: 5,
        series: 2,
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 85, blue: 105 }
      })
    ]

    const synced = matchOfficialPlayoffResults(t4, alliances, officialMatches)
    expect(synced['M1']).toBeDefined()
    expect(synced['M1'].matchNum).toBe(3)
    expect(synced['M1'].sidesSwapped).toBe(true)
    expect(synced['M1'].redScore).toBe(120)
    expect(synced['M1'].blueScore).toBe(90)
    expect(synced['M1'].winner).toBe('red')

    // Downstream M3 (W(M1) vs W(M2)) and M4 (L(M1) vs L(M2)) must align cleanly
    expect(synced['M3']?.winner).toBe('red')
    expect(synced['M3']?.redScore).toBe(135)
    expect(synced['M4']?.winner).toBe('blue')
    expect(synced['M4']?.blueScore).toBe(105)

    const proj = resolveProjectedBracket(t4, alliances, {}, synced, {})
    const m1Proj = proj.find((p) => p.matchId === 'M1')!
    const m3Proj = proj.find((p) => p.matchId === 'M3')!
    const m4Proj = proj.find((p) => p.matchId === 'M4')!
    expect(m1Proj.sourceState).toBe('official')
    expect(m1Proj.effectiveWinner).toBe('red')
    expect(m3Proj.redAllianceNumber).toBe(1)
    expect(m3Proj.blueAllianceNumber).toBe(2)
    expect(m3Proj.sourceState).toBe('official')
    expect(m4Proj.redAllianceNumber).toBe(4)
    expect(m4Proj.blueAllianceNumber).toBe(3)
    expect(m4Proj.sourceState).toBe('official')
  })
})

describe('simulatePlayoffMonteCarlo & computeSwingMatches', () => {
  it('normalizes titleProb=1, finalsProb=2, top3Prob=3 across 4, 6, and 8 alliances and handles full lock convergence', () => {
    const map = buildTeamStrengthMap(
      Array.from({ length: 16 }, (_, i) =>
        makeRankingRow({
          teamNumber: (Math.floor(i / 2) + 1) * 100 + ((i % 2) + 1),
          avgRating: 80 - i * 3
        })
      ),
      [],
      []
    )

    for (const size of [4, 6, 8] as const) {
      const template = getPlayoffBracketTemplate(size)
      const alliances = makeAlliances(size)
      const sim = simulatePlayoffMonteCarlo(template, alliances, {}, {}, map, {
        iterations: 1500,
        seed: 42
      })

      const oddsList = Object.values(sim.allianceOdds)
      expect(oddsList).toHaveLength(size)
      const sumTitle = oddsList.reduce((acc, o) => acc + o.titleProb, 0)
      const sumFinals = oddsList.reduce((acc, o) => acc + o.finalsProb, 0)
      const sumTop3 = oddsList.reduce((acc, o) => acc + o.top3Prob, 0)

      expect(sumTitle).toBeCloseTo(1, 2)
      expect(sumFinals).toBeCloseTo(2, 2)
      expect(sumTop3).toBeCloseTo(3, 2)
      expect(sim.topFinalsMatchups.length).toBeGreaterThan(0)
      expect(sim.topFinalsMatchups.length).toBeLessThanOrEqual(3)
    }

    // Full-locked 4-alliance deterministic convergence
    const t4 = getPlayoffBracketTemplate(4)
    const a4 = makeAlliances(4)
    const lockedSim = simulatePlayoffMonteCarlo(
      t4,
      a4,
      { M1: 'red', M2: 'red', M3: 'red', M4: 'blue', M5: 'blue', M6: 'red' },
      {},
      map,
      { iterations: 500, seed: 123 }
    )
    expect(lockedSim.allianceOdds[1].titleProb).toBe(1)
    expect(lockedSim.allianceOdds[1].expectedPlayoffPoints).toBe(40)
    expect(lockedSim.allianceOdds[3].expectedPlayoffPoints).toBe(20) // Runner-up
    expect(lockedSim.allianceOdds[2].expectedPlayoffPoints).toBe(10) // 3rd place (M5 loser)
    expect(lockedSim.allianceOdds[4].expectedPlayoffPoints).toBe(5) // 4th place (M4 loser)
    expect(lockedSim.allianceOdds[4].titleProb).toBe(0)
  })

  it('penalizes alliances with high brokenRate and ranks impactful Swing Matches', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances = makeAlliances(4)
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        makeRankingRow({ teamNumber: 102, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        makeRankingRow({ teamNumber: 201, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        makeRankingRow({ teamNumber: 202, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        makeRankingRow({ teamNumber: 301, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        makeRankingRow({ teamNumber: 302, avgRating: 60, matchCount: 5, brokenCount: 0 }),
        // Alliance 4 has identical avgRating=60 on paper, but 60% broken rate!
        makeRankingRow({ teamNumber: 401, avgRating: 60, matchCount: 5, brokenCount: 3 }),
        makeRankingRow({ teamNumber: 402, avgRating: 60, matchCount: 5, brokenCount: 3 })
      ],
      [],
      []
    )

    const sim = simulatePlayoffMonteCarlo(t4, alliances, {}, {}, map, {
      iterations: 2000,
      seed: 99
    })
    expect(sim.allianceOdds[1].titleProb).toBeGreaterThan(sim.allianceOdds[4].titleProb)

    const swings = computeSwingMatches(t4, alliances, {}, {}, map, 1, {
      iterations: 600,
      seed: 99
    })
    expect(swings.length).toBeGreaterThan(0)
    // Verify descending sort order and non-zero swing for M1 (Seed 1's opening match)
    for (let i = 1; i < swings.length; i++) {
      expect(swings[i - 1].swingDelta).toBeGreaterThanOrEqual(swings[i].swingDelta)
    }
    const m1Swing = swings.find((s) => s.matchId === 'M1')
    expect(m1Swing).toBeDefined()
    expect(m1Swing!.swingDelta).toBeGreaterThan(0)
  })

  it('keeps sum(titleProb) within 1.0 ± 1e-6 and enforces top3Prob >= finalsProb >= titleProb for 8 equal alliances at 3000 iterations', () => {
    const t8 = getPlayoffBracketTemplate(8)
    const a8 = makeAlliances(8)
    const equalMap = buildTeamStrengthMap(
      Array.from({ length: 16 }, (_, i) =>
        makeRankingRow({
          teamNumber: (Math.floor(i / 2) + 1) * 100 + ((i % 2) + 1),
          avgRating: 60
        })
      ),
      [],
      []
    )

    const sim = simulatePlayoffMonteCarlo(t8, a8, {}, {}, equalMap, {
      iterations: 3000,
      seed: 0x5f3759df
    })

    const oddsList = Object.values(sim.allianceOdds)
    expect(oddsList).toHaveLength(8)

    const sumTitle = oddsList.reduce((acc, o) => acc + o.titleProb, 0)
    const sumFinals = oddsList.reduce((acc, o) => acc + o.finalsProb, 0)
    const sumTop3 = oddsList.reduce((acc, o) => acc + o.top3Prob, 0)

    expect(Math.abs(sumTitle - 1.0)).toBeLessThan(1e-6)
    expect(Math.abs(sumFinals - 2.0)).toBeLessThan(1e-6)
    expect(Math.abs(sumTop3 - 3.0)).toBeLessThan(1e-6)

    for (const o of oddsList) {
      expect(o.top3Prob).toBeGreaterThanOrEqual(o.finalsProb)
      expect(o.finalsProb).toBeGreaterThanOrEqual(o.titleProb)
    }
  })
})

describe('playoffAsyncRunner', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('computes adaptive iteration counts based on navigator.hardwareConcurrency', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 4 })
    expect(getAdaptiveIterations()).toBe(3000)

    vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
    expect(getAdaptiveIterations()).toBe(5000)
  })

  it('falls back to async Promise simulation cleanly when Worker is unavailable', async () => {
    const t4 = getPlayoffBracketTemplate(4)
    const a4 = makeAlliances(4)
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 70 }),
        makeRankingRow({ teamNumber: 102, avgRating: 70 }),
        makeRankingRow({ teamNumber: 401, avgRating: 40 }),
        makeRankingRow({ teamNumber: 402, avgRating: 40 })
      ],
      [],
      []
    )

    const runner = createPlayoffAsyncRunner({ debounceMs: 0, workerFactory: () => null })
    const res = await runner.run({
      template: t4,
      alliances: a4,
      overrides: {},
      officialResults: {},
      teamStrengthMap: map,
      iterations: 300,
      targetAllianceNumber: 1,
      seed: 7
    })

    expect(res).not.toBeNull()
    expect(res!.seq).toBe(1)
    expect(res!.simulation.iterations).toBe(300)
    expect(res!.simulation.allianceOdds[1].titleProb).toBeGreaterThan(0)
    expect(res!.swingMatches.length).toBeGreaterThan(0)
    runner.terminate()
  })

  it('coalesces rapid calls with 60ms debounce and discards stale seq responses from Worker', async () => {
    vi.useFakeTimers()

    const postedRequests: PlayoffWorkerRequest[] = []
    const mockWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (msg) => {
        postedRequests.push(msg)
      },
      terminate: vi.fn()
    }

    const runner = createPlayoffAsyncRunner({
      debounceMs: 60,
      workerFactory: () => mockWorker
    })

    const t4 = getPlayoffBracketTemplate(4)
    const a4 = makeAlliances(4)
    const baseInput = {
      template: t4,
      alliances: a4,
      overrides: {},
      officialResults: {},
      teamStrengthMap: {},
      iterations: 200,
      targetAllianceNumber: 1
    }

    // Rapid burst: seq 1 superseded within 60ms by seq 2
    const p1 = runner.run(baseInput)
    const p2 = runner.run(baseInput)
    expect(await p1).toBeNull()
    expect(postedRequests).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(60)
    expect(postedRequests).toHaveLength(1)
    expect(postedRequests[0].seq).toBe(2)

    // Before seq 2 returns from worker, seq 3 is fired -> seq 2 becomes stale!
    const p3 = runner.run(baseInput)
    await vi.advanceTimersByTimeAsync(60)
    expect(postedRequests).toHaveLength(2)
    expect(postedRequests[1].seq).toBe(3)

    // Late response for seq 2 arrives first -> must be discarded!
    const staleResp: PlayoffWorkerResponse = {
      seq: 2,
      simulation: { iterations: 200, durationMs: 1, allianceOdds: {}, topFinalsMatchups: [] },
      swingMatches: [],
      durationMs: 1
    }
    mockWorker.onmessage?.({ data: staleResp } as MessageEvent<PlayoffWorkerResponse>)
    expect(await p2).toBeNull()

    // Now seq 3 response arrives -> resolves p3!
    const validResp: PlayoffWorkerResponse = {
      seq: 3,
      simulation: {
        iterations: 200,
        durationMs: 2,
        allianceOdds: {
          1: { allianceNumber: 1, titleProb: 0.75, finalsProb: 0.9, top3Prob: 0.95, expectedPlayoffPoints: 34, expectedRank: 1.4 }
        },
        topFinalsMatchups: [{ allianceA: 1, allianceB: 2, prob: 0.5 }]
      },
      swingMatches: [],
      durationMs: 2
    }
    mockWorker.onmessage?.({ data: validResp } as MessageEvent<PlayoffWorkerResponse>)
    const resolved3 = await p3
    expect(resolved3).not.toBeNull()
    expect(resolved3!.seq).toBe(3)
    expect(resolved3!.simulation.allianceOdds[1].titleProb).toBe(0.75)

    runner.terminate()
  })

  it('recovers via fallback simulation when Worker emits onerror mid-flight instead of leaving pending promises unresolved', async () => {
    const t4 = getPlayoffBracketTemplate(4)
    const a4 = makeAlliances(4)
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 75 }),
        makeRankingRow({ teamNumber: 102, avgRating: 75 }),
        makeRankingRow({ teamNumber: 401, avgRating: 40 }),
        makeRankingRow({ teamNumber: 402, avgRating: 40 })
      ],
      [],
      []
    )

    const terminateSpy = vi.fn()
    const postedRequests: PlayoffWorkerRequest[] = []
    let factoryCalls = 0
    const crashingWorker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (msg) => {
        postedRequests.push(msg)
      },
      terminate: terminateSpy
    }

    const runner = createPlayoffAsyncRunner({
      debounceMs: 0,
      workerFactory: () => {
        factoryCalls += 1
        return crashingWorker
      }
    })

    const pendingPromise = runner.run({
      template: t4,
      alliances: a4,
      overrides: {},
      officialResults: {},
      teamStrengthMap: map,
      iterations: 200,
      targetAllianceNumber: 1,
      seed: 17
    })

    expect(postedRequests).toHaveLength(1)
    expect(postedRequests[0].seq).toBe(1)

    // Worker crashes mid-flight after postMessage
    crashingWorker.onerror?.(new Error('Worker script crash'))
    expect(terminateSpy).toHaveBeenCalledTimes(1)

    // Pending promise must settle via fallback simulation instead of hanging
    const res = await pendingPromise
    expect(res).not.toBeNull()
    expect(res!.seq).toBe(1)
    expect(res!.simulation.iterations).toBe(200)
    expect(res!.simulation.allianceOdds[1].titleProb).toBeGreaterThan(0)
    expect(res!.swingMatches.length).toBeGreaterThan(0)

    // Subsequent runs use fallback without recreating the disabled worker
    const res2 = await runner.run({
      template: t4,
      alliances: a4,
      overrides: { M1: 'red' },
      officialResults: {},
      teamStrengthMap: map,
      iterations: 150,
      targetAllianceNumber: 1,
      seed: 17
    })
    expect(res2).not.toBeNull()
    expect(res2!.seq).toBe(2)
    expect(factoryCalls).toBe(1)

    runner.terminate()
  })

  it('infers bracketSize (4/6/8) and allianceSize (2/3) from FTC /alliances, playoff matches, and team count', () => {
    // 1. FTC Manual Table 13-2 thresholds: <=20 -> 4, 21..40 -> 6, >=41 -> 8
    expect(inferPlayoffFormatFromOfficialData({ teamCount: 18 })).toMatchObject({
      bracketSize: 4,
      allianceSize: 2,
      hasOfficialAlliances: false
    })
    expect(inferPlayoffFormatFromOfficialData({ teamCount: 28 })).toMatchObject({
      bracketSize: 6,
      allianceSize: 2,
      hasOfficialAlliances: false
    })
    expect(inferPlayoffFormatFromOfficialData({ teamCount: 44 })).toMatchObject({
      bracketSize: 8,
      allianceSize: 2,
      hasOfficialAlliances: false
    })

    // 2. Explicit /alliances overrides teamCount and detects 3-robot rosters via round2
    const sixAlliances3Robot = Array.from({ length: 6 }, (_, i) => ({
      number: i + 1,
      captain: (i + 1) * 100 + 1,
      round1: (i + 1) * 100 + 2,
      round2: (i + 1) * 100 + 3
    }))
    expect(
      inferPlayoffFormatFromOfficialData({
        officialAlliances: sixAlliances3Robot,
        teamCount: 16
      })
    ).toMatchObject({
      bracketSize: 6,
      allianceSize: 3,
      hasOfficialAlliances: true
    })

    // 3. Infers 6-alliance bracket from playoff match clusters even when teamCount is missing
    const matchClusters6: OfficialMatch[] = [
      makePlayoffOfficialMatch({
        matchNum: 1,
        series: 1,
        redTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        blueTeams: [{ teamNumber: 601 }, { teamNumber: 602 }],
        scores: { red: 100, blue: 90 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 2,
        series: 2,
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 501 }, { teamNumber: 502 }],
        scores: { red: 105, blue: 85 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 3,
        series: 3,
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        scores: { red: 120, blue: 100 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 4,
        series: 4,
        redTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 115, blue: 110 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 5,
        series: 5,
        redTeams: [{ teamNumber: 501 }, { teamNumber: 502 }],
        blueTeams: [{ teamNumber: 601 }, { teamNumber: 602 }],
        scores: { red: 98, blue: 80 }
      })
    ]
    expect(inferPlayoffFormatFromOfficialData({ officialMatches: matchClusters6 }).bracketSize).toBe(6)
  })

  it('matches out-of-order playoff results via multi-pass convergence, supports backup teams, skips 0-0 placeholders, and resolves schedules', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances = makeAlliances(4)

    // Intentionally put Upper Final (M3) BEFORE M1 & M2, include a 0-0 unplayed match for M4,
    // use a backup team 199 on Alliance 1 in M3, and include an unplayed scheduled M5 matchup
    const officialMatches: OfficialMatch[] = [
      makePlayoffOfficialMatch({
        matchNum: 4,
        series: 2,
        description: 'Upper Bracket Final',
        redTeams: [{ teamNumber: 101 }, { teamNumber: 199 }],
        blueTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        scores: { red: 155, blue: 130 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 2,
        series: 1,
        description: 'Upper Bracket Round 1 Match 2',
        redTeams: [{ teamNumber: 201 }, { teamNumber: 202 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 120, blue: 100 }
      }),
      makePlayoffOfficialMatch({
        matchNum: 1,
        series: 1,
        description: 'Upper Bracket Round 1 Match 1',
        redTeams: [{ teamNumber: 101 }, { teamNumber: 102 }],
        blueTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        scores: { red: 140, blue: 90 }
      }),
      // Unplayed 0-0 placeholder for M4 (4 vs 3) -> must be treated as scheduled, NOT scored OFFICIAL!
      makePlayoffOfficialMatch({
        matchNum: 3,
        series: 1,
        description: 'Lower Bracket Round 1 Match 1',
        redTeams: [{ teamNumber: 401 }, { teamNumber: 402 }],
        blueTeams: [{ teamNumber: 301 }, { teamNumber: 302 }],
        scores: { red: 0, blue: 0 }
      })
    ]

    const extraTeams: Record<number, number[]> = { 1: [199] }
    const results = matchOfficialPlayoffResults(t4, alliances, officialMatches, extraTeams)
    expect(results.M1?.winner).toBe('red')
    expect(results.M2?.winner).toBe('red')
    expect(results.M3?.winner).toBe('red')
    expect(results.M3?.redTeams).toEqual([101, 199])
    expect(results.M4).toBeUndefined()

    const map = buildTeamStrengthMap([], [], [])
    const schedules = matchOfficialPlayoffSchedules(t4, alliances, officialMatches, results, extraTeams)
    expect(schedules.M4?.matchNum).toBe(3)
    expect(schedules.M4?.series).toBe(1)

    const projs = resolveProjectedBracket(t4, alliances, {}, results, map, schedules)
    const m3 = projs.find((p) => p.matchId === 'M3')!
    expect(m3.sourceState).toBe('official')
    expect(m3.redTeams).toEqual([101, 199])
    const m4 = projs.find((p) => p.matchId === 'M4')!
    expect(m4.sourceState).toBe('predicted')
    expect(m4.officialSchedule?.matchNum).toBe(3)

    // What-If override on M1 invalidates M3's stale official result because Red changes from A1 to A4
    const whatIfProjs = resolveProjectedBracket(t4, alliances, { M1: 'blue' }, results, map, schedules)
    const m3WhatIf = whatIfProjs.find((p) => p.matchId === 'M3')!
    expect(m3WhatIf.redAllianceNumber).toBe(4)
    expect(m3WhatIf.sourceState).toBe('predicted')

    // Provisional inference recovers alliances cleanly when /alliances is absent
    const provisional = inferProvisionalAlliancesFromMatches(
      4,
      2,
      [officialMatches[2], officialMatches[1]]
    )
    expect(provisional[0].teams).toEqual([101, 102])
    expect(provisional[1].teams).toEqual([201, 202])
    expect(provisional[2].teams).toEqual([301, 302])
    expect(provisional[3].teams).toEqual([401, 402])
  })

  it('ignores participant-mismatched officialResults in Monte Carlo and officialSchedule in resolveProjectedBracket', () => {
    const t4 = getPlayoffBracketTemplate(4)
    const alliances = makeAlliances(4)
    // Make A4 massively stronger than A1 so M1 normally predicts blue (A4) winning
    const map = buildTeamStrengthMap(
      [
        makeRankingRow({ teamNumber: 101, avgRating: 20 }),
        makeRankingRow({ teamNumber: 102, avgRating: 20 }),
        makeRankingRow({ teamNumber: 201, avgRating: 50 }),
        makeRankingRow({ teamNumber: 202, avgRating: 50 }),
        makeRankingRow({ teamNumber: 301, avgRating: 50 }),
        makeRankingRow({ teamNumber: 302, avgRating: 50 }),
        makeRankingRow({ teamNumber: 401, avgRating: 100 }),
        makeRankingRow({ teamNumber: 402, avgRating: 100 })
      ],
      [],
      []
    )
    // Stale official result on M3 claimed A1 beat A2, but with M1 overridden to blue (A4 wins),
    // M3 is actually A4 vs A2 so the stale officialResult must NOT lock Monte Carlo outcome.
    const staleOfficialResults: Record<string, OfficialPlayoffMatchSync> = {
      M3: {
        matchId: 'M3',
        matchNum: 3,
        series: 1,
        sidesSwapped: false,
        redTeams: [101, 102],
        blueTeams: [201, 202],
        redScore: 150,
        blueScore: 100,
        winner: 'red'
      }
    }
    const staleSchedules: Record<string, OfficialPlayoffScheduleHint> = {
      M3: {
        matchId: 'M3',
        matchNum: 3,
        series: 1,
        sidesSwapped: false,
        redTeams: [101, 102],
        blueTeams: [201, 202]
      }
    }

    const projWithOverride = resolveProjectedBracket(
      t4,
      alliances,
      { M1: 'blue', M2: 'red' },
      staleOfficialResults,
      map,
      staleSchedules
    )
    const m3 = projWithOverride.find((p) => p.matchId === 'M3')!
    expect(m3.redAllianceNumber).toBe(4)
    expect(m3.officialResult).toBeUndefined()
    expect(m3.officialSchedule).toBeUndefined()

    const sim = simulatePlayoffMonteCarlo(
      t4,
      alliances,
      { M1: 'blue', M2: 'red' },
      staleOfficialResults,
      map,
      { iterations: 500, seed: 42 }
    )
    // Positive control: A4 (strength 100) vs A2 (strength 50) must heavily beat A2 in Monte Carlo,
    // proving stale M3 (A1 wins red) did not lock M3 to red with 0% blue win rate.
    expect(sim.allianceOdds[4].titleProb).toBeGreaterThan(0.7)
    expect(sim.allianceOdds[2].titleProb).toBeLessThan(0.3)
  })
})
