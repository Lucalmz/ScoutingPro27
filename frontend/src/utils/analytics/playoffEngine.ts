import type {
  AllianceTeamRef,
  OfficialAlliance,
  OfficialMatch,
  OfficialRanking,
  PitScoutingRecord,
  RankingRow,
  ScoutingRecord
} from '@/types'
import type {
  AllianceOdds,
  AllianceSize,
  AllianceStrength,
  BracketSize,
  BracketSlotSource,
  MatchProjection,
  OfficialPlayoffMatchSync,
  OfficialPlayoffScheduleHint,
  PlayoffAlliance,
  PlayoffBracketNode,
  PlayoffSimulationSummary,
  SwingMatchImpact,
  TeamStrength,
  TeamStrengthSource
} from '@/types/playoff'
import { getPlayoffBracketTemplate } from '@/utils/analytics/playoffBracketTemplates'
import {
  getMatchCompositeKey,
  getRecordMatchSeries,
  getRecordTournamentLevel,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'

export type TeamStrengthInput = Map<number, TeamStrength> | Record<number, TeamStrength>

const DEFAULT_TEAM_SCORE = 30
const MATCH_NOISE_STDDEV = 6
const PIT_DISCOUNT_FACTOR = 0.85
const DEFAULT_MC_SEED = 0x5f3759df

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function roundTo1(value: number): number {
  const rounded = Math.round(value * 10) / 10
  return Object.is(rounded, -0) ? 0 : rounded
}

function roundTo4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000
  return Object.is(rounded, -0) ? 0 : rounded
}

function isValidTeamNumber(teamNumber: unknown): teamNumber is number {
  return typeof teamNumber === 'number' && Number.isFinite(teamNumber) && teamNumber > 0
}

/**
 * Abramowitz & Stegun erf(x) approximation (Formula 7.1.26)
 */
export function erfApprox(x: number): number {
  if (x === 0) return 0
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911

  const sign = x < 0 ? -1 : 1
  const absX = Math.abs(x)
  const t = 1.0 / (1.0 + p * absX)
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX)
  return sign * y
}

/**
 * Standard Normal CDF Phi(z)
 */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0
  return 0.5 * (1 + erfApprox(z / Math.SQRT2))
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export function lookupTeamStrength(
  teamStrengthMap: TeamStrengthInput,
  teamNumber: number
): TeamStrength | undefined {
  if (teamStrengthMap instanceof Map) {
    return teamStrengthMap.get(teamNumber)
  }
  return teamStrengthMap[teamNumber]
}

export function teamStrengthMapToRecord(
  teamStrengthMap: TeamStrengthInput
): Record<number, TeamStrength> {
  if (!(teamStrengthMap instanceof Map)) {
    return { ...teamStrengthMap }
  }
  const out: Record<number, TeamStrength> = {}
  for (const [teamNumber, strength] of teamStrengthMap.entries()) {
    out[teamNumber] = strength
  }
  return out
}

function parseMobilityRpFromRawData(rawData: string): number {
  if (!rawData) return 0
  try {
    const parsed = JSON.parse(rawData) as Record<string, unknown>
    const autoLeave = Boolean(parsed.autoLeave)
    const autoPark = Boolean(parsed.autoPark)
    const teleopPark = Boolean(parsed.teleopPark)
    return (autoLeave ? 3 : 0) + (autoPark ? 5 : 0) + (teleopPark ? 5 : 0)
  } catch {
    return 0
  }
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? null
  }
  const low = sorted[mid - 1]
  const high = sorted[mid]
  if (low === undefined || high === undefined) return null
  return (low + high) / 2
}

function deduplicateRecords(records: ScoutingRecord[]): ScoutingRecord[] {
  const unique = new Map<string, ScoutingRecord>()
  for (const record of records) {
    if (!record || record.isDeleted || !isValidTeamNumber(record.teamNumber)) continue
    const level = getRecordTournamentLevel(record)
    const series = getRecordMatchSeries(record)
    const key = `${getMatchCompositeKey(record.matchNumber, level, series)}-${record.teamNumber}`
    const existing = unique.get(key)
    if (!existing) {
      unique.set(key, record)
      continue
    }
    const existingTime = Date.parse(existing.updatedAt || '') || 0
    const nextTime = Date.parse(record.updatedAt || '') || 0
    if (nextTime >= existingTime) {
      unique.set(key, record)
    }
  }
  return Array.from(unique.values())
}

function computeSampleStdDev(values: number[]): number | null {
  if (values.length < 2) return null
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length
  const sumSq = values.reduce((acc, v) => {
    const diff = v - mean
    return acc + diff * diff
  }, 0)
  return Math.sqrt(sumSq / (values.length - 1))
}

function splitStagesByDefaultRatio(meanScore: number): {
  autoMean: number
  teleopMean: number
  endgameMean: number
} {
  const autoMean = roundTo1(meanScore * 0.22)
  const teleopMean = roundTo1(meanScore * 0.58)
  const endgameMean = roundTo1(Math.max(0, meanScore - autoMean - teleopMean))
  return { autoMean, teleopMean, endgameMean }
}

/**
 * Extracts active 2-robot starter pair from a 2- or 3-robot alliance roster.
 * Uses `starterIndices ?? [0, 1]` and falls back to remaining valid roster slots if needed.
 */
export function getActivePair(alliance: PlayoffAlliance): number[] {
  const indices = alliance.starterIndices ?? [0, 1]
  const chosen: number[] = []
  const seen = new Set<number>()

  for (const idx of indices) {
    const t = alliance.teams[idx]
    if (isValidTeamNumber(t) && !seen.has(t)) {
      chosen.push(t)
      seen.add(t)
    }
  }

  if (chosen.length < 2) {
    for (const t of alliance.teams) {
      if (isValidTeamNumber(t) && !seen.has(t)) {
        chosen.push(t)
        seen.add(t)
        if (chosen.length >= 2) break
      }
    }
  }

  return chosen
}

export function getRosterTeams(alliance: PlayoffAlliance): number[] {
  const seen = new Set<number>()
  const result: number[] = []
  for (const t of alliance.teams) {
    if (isValidTeamNumber(t) && !seen.has(t)) {
      seen.add(t)
      result.push(t)
    }
  }
  return result
}

/**
 * Builds per-team strength distributions combining SP-NP OPR, valid non-broken scout averages,
 * Pit scouting fallback (x0.85), and event median fallback.
 */
export function buildTeamStrengthMap(
  rankings: RankingRow[],
  records: ScoutingRecord[],
  pitRecords: PitScoutingRecord[]
): Map<number, TeamStrength> {
  const result = new Map<number, TeamStrength>()
  const dedupedRecords = deduplicateRecords(records)

  const recordsByTeam = new Map<
    number,
    { total: number; broken: number; valid: ScoutingRecord[] }
  >()
  for (const rec of dedupedRecords) {
    let bucket = recordsByTeam.get(rec.teamNumber)
    if (!bucket) {
      bucket = { total: 0, broken: 0, valid: [] }
      recordsByTeam.set(rec.teamNumber, bucket)
    }
    bucket.total += 1
    if (rec.isBroken) {
      bucket.broken += 1
    } else {
      bucket.valid.push(rec)
    }
  }

  const rankingByTeam = new Map<number, RankingRow>()
  for (const row of rankings) {
    if (row && isValidTeamNumber(row.teamNumber)) {
      rankingByTeam.set(row.teamNumber, row)
    }
  }

  const pitByTeam = new Map<number, PitScoutingRecord>()
  for (const pit of pitRecords) {
    if (!pit || pit.isDeleted || !isValidTeamNumber(pit.teamNumber)) continue
    const existing = pitByTeam.get(pit.teamNumber)
    if (!existing) {
      pitByTeam.set(pit.teamNumber, pit)
      continue
    }
    const existingVer = existing.version ?? 0
    const nextVer = pit.version ?? 0
    const existingTime = Date.parse(existing.updatedAt || '') || 0
    const nextTime = Date.parse(pit.updatedAt || '') || 0
    if (nextVer > existingVer || (nextVer === existingVer && nextTime >= existingTime)) {
      pitByTeam.set(pit.teamNumber, pit)
    }
  }

  const allTeams = new Set<number>()
  for (const t of rankingByTeam.keys()) allTeams.add(t)
  for (const t of recordsByTeam.keys()) allTeams.add(t)
  for (const t of pitByTeam.keys()) allTeams.add(t)

  const preliminaryMeasuredMeans: number[] = []
  const preliminaryPitMeans: number[] = []

  interface DraftTeam {
    teamNumber: number
    meanScore: number | null
    autoMean: number
    teleopMean: number
    endgameMean: number
    avgMobilityRpPts: number
    brokenRate: number
    sampleCount: number
    totalMatchCount: number
    brokenCount: number
    spNpOpr: number | null
    avgRating: number | null
    pitClaimedScore: number | null
    sampleStdDev: number | null
    source: TeamStrengthSource | null
  }

  const drafts = new Map<number, DraftTeam>()

  for (const teamNumber of allTeams) {
    const row = rankingByTeam.get(teamNumber)
    const recStats = recordsByTeam.get(teamNumber)
    const pit = pitByTeam.get(teamNumber)

    const validRecs = recStats?.valid ?? []
    const recTotalCount = recStats?.total ?? 0
    const recBrokenCount = recStats?.broken ?? 0

    const rowMatchCount = row?.matchCount ?? 0
    const rowBrokenCount = row?.brokenCount ?? 0
    const validRowScoutCount = Math.max(0, rowMatchCount - rowBrokenCount)

    const totalMatchCount = Math.max(rowMatchCount, recTotalCount)
    const brokenCount = Math.max(rowBrokenCount, recBrokenCount)
    const sampleCount = Math.max(validRecs.length, validRowScoutCount)
    const brokenRate = totalMatchCount > 0 ? clamp01(brokenCount / totalMatchCount) : 0

    // Compute valid scouted average (never treat all-broken 0 as real capability)
    let avgRating: number | null = null
    let scoutAuto: number | null = null
    let scoutTeleop: number | null = null
    let scoutEndgame: number | null = null
    let mobilityRpPts = 0

    if (validRowScoutCount > 0 && row && Number.isFinite(row.avgRating)) {
      avgRating = Math.max(0, row.avgRating)
      scoutAuto = Number.isFinite(row.avgAutoScore) ? Math.max(0, row.avgAutoScore) : null
      scoutTeleop = Number.isFinite(row.avgTeleopScore) ? Math.max(0, row.avgTeleopScore) : null
      scoutEndgame = Number.isFinite(row.avgEndgameScore) ? Math.max(0, row.avgEndgameScore) : null
      mobilityRpPts =
        row.avgMobilityRpPts !== undefined && Number.isFinite(row.avgMobilityRpPts)
          ? Math.max(0, row.avgMobilityRpPts)
          : 0
    } else if (validRecs.length > 0) {
      const nValid = validRecs.length
      avgRating = validRecs.reduce((sum, r) => sum + (Number.isFinite(r.totalScore) ? r.totalScore : 0), 0) / nValid
      scoutAuto = validRecs.reduce((sum, r) => sum + (Number.isFinite(r.autoScore) ? r.autoScore : 0), 0) / nValid
      scoutTeleop = validRecs.reduce((sum, r) => sum + (Number.isFinite(r.teleopScore) ? r.teleopScore : 0), 0) / nValid
      scoutEndgame = validRecs.reduce((sum, r) => sum + (Number.isFinite(r.endgameScore) ? r.endgameScore : 0), 0) / nValid
      mobilityRpPts =
        validRecs.reduce((sum, r) => sum + parseMobilityRpFromRawData(r.rawData), 0) / nValid
    }

    // Valid SP-NP OPR check: ignore smoothed-0 artifacts for all-broken teams with 0 official matches
    const hasOfficialOpr = (row?.spNpOprOfficialMatches ?? 0) > 0
    const rawSpNpOpr = row?.spNpOpr
    const hasValidOpr =
      rawSpNpOpr !== undefined &&
      rawSpNpOpr !== null &&
      Number.isFinite(rawSpNpOpr) &&
      (hasOfficialOpr || sampleCount > 0 || (row?.spNpOprOfficialMatches === undefined && rawSpNpOpr > 0))
    const spNpOpr = hasValidOpr ? Math.max(0, rawSpNpOpr) : null

    const pitClaimedScore =
      pit && Number.isFinite(pit.claimedTotalScore) && pit.claimedTotalScore > 0
        ? pit.claimedTotalScore
        : null

    let meanScore: number | null = null
    let source: TeamStrengthSource | null = null
    let autoMean = 0
    let teleopMean = 0
    let endgameMean = 0

    if (spNpOpr !== null && avgRating !== null) {
      source = 'blended'
      meanScore = 0.65 * spNpOpr + 0.35 * avgRating
      preliminaryMeasuredMeans.push(meanScore)

      const oprHasStages =
        row?.spNpOprAuto !== undefined &&
        row.spNpOprAuto !== null &&
        row.spNpOprTeleop !== undefined &&
        row.spNpOprTeleop !== null &&
        row.spNpOprEndgame !== undefined &&
        row.spNpOprEndgame !== null

      if (oprHasStages && scoutAuto !== null && scoutTeleop !== null && scoutEndgame !== null) {
        autoMean = 0.65 * (row.spNpOprAuto ?? 0) + 0.35 * scoutAuto
        teleopMean = 0.65 * (row.spNpOprTeleop ?? 0) + 0.35 * scoutTeleop
        endgameMean = 0.65 * (row.spNpOprEndgame ?? 0) + 0.35 * scoutEndgame
      } else if (scoutAuto !== null && scoutTeleop !== null && scoutEndgame !== null) {
        const scoutSum = scoutAuto + scoutTeleop + scoutEndgame
        if (scoutSum > 0) {
          autoMean = meanScore * (scoutAuto / scoutSum)
          teleopMean = meanScore * (scoutTeleop / scoutSum)
          endgameMean = meanScore * (scoutEndgame / scoutSum)
        } else {
          const split = splitStagesByDefaultRatio(meanScore)
          autoMean = split.autoMean
          teleopMean = split.teleopMean
          endgameMean = split.endgameMean
        }
      } else {
        const split = splitStagesByDefaultRatio(meanScore)
        autoMean = split.autoMean
        teleopMean = split.teleopMean
        endgameMean = split.endgameMean
      }
    } else if (avgRating !== null) {
      source = 'scout_only'
      meanScore = avgRating
      preliminaryMeasuredMeans.push(meanScore)
      autoMean = scoutAuto ?? 0
      teleopMean = scoutTeleop ?? 0
      endgameMean = scoutEndgame ?? 0
      if (autoMean + teleopMean + endgameMean <= 0 && meanScore > 0) {
        const split = splitStagesByDefaultRatio(meanScore)
        autoMean = split.autoMean
        teleopMean = split.teleopMean
        endgameMean = split.endgameMean
      }
    } else if (spNpOpr !== null) {
      source = 'opr_only'
      meanScore = spNpOpr
      preliminaryMeasuredMeans.push(meanScore)
      if (
        row?.spNpOprAuto !== undefined &&
        row.spNpOprAuto !== null &&
        row.spNpOprTeleop !== undefined &&
        row.spNpOprTeleop !== null &&
        row.spNpOprEndgame !== undefined &&
        row.spNpOprEndgame !== null
      ) {
        autoMean = Math.max(0, row.spNpOprAuto)
        teleopMean = Math.max(0, row.spNpOprTeleop)
        endgameMean = Math.max(0, row.spNpOprEndgame)
      } else {
        const split = splitStagesByDefaultRatio(meanScore)
        autoMean = split.autoMean
        teleopMean = split.teleopMean
        endgameMean = split.endgameMean
      }
    } else if (pitClaimedScore !== null && pit) {
      source = 'pit_fallback'
      meanScore = pitClaimedScore * PIT_DISCOUNT_FACTOR
      preliminaryPitMeans.push(meanScore)
      const pitAuto = Number.isFinite(pit.claimedAutoScore) ? Math.max(0, pit.claimedAutoScore * PIT_DISCOUNT_FACTOR) : 0
      const pitTele = Number.isFinite(pit.claimedTeleopScore) ? Math.max(0, pit.claimedTeleopScore * PIT_DISCOUNT_FACTOR) : 0
      const pitEnd = Number.isFinite(pit.claimedEndgameScore) ? Math.max(0, pit.claimedEndgameScore * PIT_DISCOUNT_FACTOR) : 0
      if (pitAuto + pitTele + pitEnd > 0) {
        autoMean = pitAuto
        teleopMean = pitTele
        endgameMean = pitEnd
      } else {
        const split = splitStagesByDefaultRatio(meanScore)
        autoMean = split.autoMean
        teleopMean = split.teleopMean
        endgameMean = split.endgameMean
      }
      if (mobilityRpPts === 0 && pit.claimedTeleopPark) {
        mobilityRpPts = 5
      }
    }

    const sampleStdDev = computeSampleStdDev(
      validRecs.map((r) => (Number.isFinite(r.totalScore) ? r.totalScore : 0))
    )

    drafts.set(teamNumber, {
      teamNumber,
      meanScore,
      autoMean,
      teleopMean,
      endgameMean,
      avgMobilityRpPts: mobilityRpPts,
      brokenRate,
      sampleCount,
      totalMatchCount,
      brokenCount,
      spNpOpr,
      avgRating,
      pitClaimedScore,
      sampleStdDev,
      source
    })
  }

  const eventMedian =
    computeMedian(preliminaryMeasuredMeans) ??
    computeMedian(preliminaryPitMeans)

  for (const draft of drafts.values()) {
    let resolvedMean = draft.meanScore
    let resolvedSource: TeamStrengthSource = draft.source ?? 'default'
    let autoMean = draft.autoMean
    let teleopMean = draft.teleopMean
    let endgameMean = draft.endgameMean

    if (resolvedMean === null) {
      if (eventMedian !== null) {
        resolvedMean = eventMedian
        resolvedSource = 'event_median'
      } else {
        resolvedMean = DEFAULT_TEAM_SCORE
        resolvedSource = 'default'
      }
      const split = splitStagesByDefaultRatio(resolvedMean)
      autoMean = split.autoMean
      teleopMean = split.teleopMean
      endgameMean = split.endgameMean
    }

    const clampedMean = Math.max(0, resolvedMean)
    const floorStd = Math.max(8, 0.16 * clampedMean)
    const stdDev = draft.sampleStdDev !== null ? Math.max(floorStd, draft.sampleStdDev) : floorStd

    result.set(draft.teamNumber, {
      teamNumber: draft.teamNumber,
      meanScore: roundTo1(clampedMean),
      stdDev: roundTo1(stdDev),
      autoMean: roundTo1(autoMean),
      teleopMean: roundTo1(teleopMean),
      endgameMean: roundTo1(endgameMean),
      avgMobilityRpPts: roundTo1(draft.avgMobilityRpPts),
      brokenRate: roundTo4(draft.brokenRate),
      sampleCount: draft.sampleCount,
      totalMatchCount: draft.totalMatchCount,
      brokenCount: draft.brokenCount,
      spNpOpr: draft.spNpOpr !== null ? roundTo1(draft.spNpOpr) : null,
      avgRating: draft.avgRating !== null ? roundTo1(draft.avgRating) : null,
      pitClaimedScore: draft.pitClaimedScore !== null ? roundTo1(draft.pitClaimedScore) : null,
      source: resolvedSource
    })
  }

  return result
}

function getFallbackTeamStrength(teamNumber: number): TeamStrength {
  const split = splitStagesByDefaultRatio(DEFAULT_TEAM_SCORE)
  return {
    teamNumber,
    meanScore: DEFAULT_TEAM_SCORE,
    stdDev: Math.max(8, 0.16 * DEFAULT_TEAM_SCORE),
    autoMean: split.autoMean,
    teleopMean: split.teleopMean,
    endgameMean: split.endgameMean,
    avgMobilityRpPts: 0,
    brokenRate: 0,
    sampleCount: 0,
    totalMatchCount: 0,
    brokenCount: 0,
    spNpOpr: null,
    avgRating: null,
    pitClaimedScore: null,
    source: 'default'
  }
}

/**
 * Aggregates an alliance's active 2-robot starter pair into combined strength,
 * root-sum-square variance, stage breakdown, Swarm RP projection, and combined broken risk.
 */
export function evaluateAllianceStrength(
  alliance: PlayoffAlliance,
  teamStrengthMap: TeamStrengthInput
): AllianceStrength {
  const activeTeams = getActivePair(alliance)
  const rosterTeams = getRosterTeams(alliance)

  let meanScore = 0
  let varianceSum = 0
  let autoMean = 0
  let teleopMean = 0
  let endgameMean = 0
  let mobilityRpPts = 0
  let survivalProb = 1

  for (const teamNumber of activeTeams) {
    const strength = lookupTeamStrength(teamStrengthMap, teamNumber) ?? getFallbackTeamStrength(teamNumber)
    meanScore += strength.meanScore
    varianceSum += strength.stdDev * strength.stdDev
    autoMean += strength.autoMean
    teleopMean += strength.teleopMean
    endgameMean += strength.endgameMean
    mobilityRpPts += strength.avgMobilityRpPts
    survivalProb *= 1 - clamp01(strength.brokenRate)
  }

  return {
    allianceNumber: alliance.number,
    activeTeams,
    rosterTeams,
    meanScore: roundTo1(meanScore),
    stdDev: roundTo1(Math.sqrt(varianceSum)),
    autoMean: roundTo1(autoMean),
    teleopMean: roundTo1(teleopMean),
    endgameMean: roundTo1(endgameMean),
    mobilityRpPts: roundTo1(mobilityRpPts),
    hasSwarmRp: mobilityRpPts >= 16,
    combinedBrokenRisk: roundTo4(1 - survivalProb),
    isComplete: activeTeams.length >= 2
  }
}

export interface MatchupWinProbResult {
  redWinProb: number
  blueWinProb: number
  redExpectedScore: number
  blueExpectedScore: number
  predictedWinner: 'red' | 'blue'
}

/**
 * Computes head-to-head win probability using Normal CDF Phi((mu_R - mu_B) / sqrt(sigma_R^2 + sigma_B^2 + 6^2)).
 * Strictly symmetric: pRed(A, B) + pRed(B, A) === 1.
 */
export function calculateMatchupWinProb(
  redStrength: AllianceStrength,
  blueStrength: AllianceStrength
): MatchupWinProbResult {
  const diffMean = redStrength.meanScore - blueStrength.meanScore
  const combinedStd = Math.sqrt(
    redStrength.stdDev * redStrength.stdDev +
      blueStrength.stdDev * blueStrength.stdDev +
      MATCH_NOISE_STDDEV * MATCH_NOISE_STDDEV
  )
  const z = combinedStd > 0 ? diffMean / combinedStd : 0
  const redWinProb = normalCdf(z)
  const blueWinProb = 1 - redWinProb

  return {
    redWinProb,
    blueWinProb,
    redExpectedScore: redStrength.meanScore,
    blueExpectedScore: blueStrength.meanScore,
    predictedWinner: redWinProb >= 0.5 ? 'red' : 'blue'
  }
}

function extractOfficialAllianceTeams(
  match: OfficialMatch,
  side: 'red' | 'blue'
): { all: number[]; active: number[] } {
  const all: number[] = []
  const active: number[] = []
  for (const t of match.teams || []) {
    if (!t || !isValidTeamNumber(t.teamNumber)) continue
    const allianceStr = (t.alliance || '').trim().toLowerCase()
    const stationStr = (t.station || '').trim().toLowerCase()
    const matchesSide = allianceStr === side || stationStr.startsWith(side)
    if (!matchesSide) continue
    all.push(t.teamNumber)
    if (t.onField !== false) {
      active.push(t.teamNumber)
    }
  }
  return {
    all,
    active: active.length > 0 ? active : all
  }
}

function findMatchingAllianceNumber(
  teamNumbers: number[],
  rosterByAlliance: Map<number, Set<number>>,
  excludedAllianceNumber?: number
): number | null {
  if (teamNumbers.length === 0) return null
  let bestAlliance: number | null = null
  let bestOverlap = 0
  let tied = false

  for (const [allianceNumber, roster] of rosterByAlliance.entries()) {
    if (excludedAllianceNumber !== undefined && allianceNumber === excludedAllianceNumber) continue
    let overlap = 0
    for (const t of teamNumbers) {
      if (roster.has(t)) overlap += 1
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      bestAlliance = allianceNumber
      tied = false
    } else if (overlap > 0 && overlap === bestOverlap) {
      tied = true
    }
  }

  if (bestOverlap === 0 || tied) return null
  return bestAlliance
}

/**
 * Safely extracts an integer FTC team number from flat numbers or nested AllianceTeam objects.
 */
export function extractOfficialAllianceTeamNumber(ref: AllianceTeamRef): number | null {
  if (typeof ref === 'number') {
    return Number.isInteger(ref) && ref > 0 ? ref : null
  }
  if (ref && typeof ref === 'object') {
    const raw: unknown = ref.teamNumber ?? ref.TeamNumber ?? ref.team
    if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
      return raw
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Number(raw.trim())
      if (Number.isInteger(parsed) && parsed > 0) return parsed
    }
  }
  return null
}

function buildAllianceTeamClusters(officialMatches: OfficialMatch[]): number[][] {
  const parent = new Map<number, number>()
  const find = (x: number): number => {
    let cur = x
    while (parent.has(cur) && parent.get(cur) !== cur) {
      cur = parent.get(cur)!
    }
    let walk = x
    while (walk !== cur) {
      const nxt = parent.get(walk)
      parent.set(walk, cur)
      if (nxt === undefined) break
      walk = nxt
    }
    return cur
  }
  const union = (a: number, b: number) => {
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(rb, ra)
  }

  for (const m of officialMatches) {
    if (!m || normalizeTournamentLevel(m.tournamentLevel) !== 'PLAYOFF') continue
    for (const side of ['red', 'blue'] as const) {
      const extracted = extractOfficialAllianceTeams(m, side)
      const list = extracted.all.length > 0 ? extracted.all : extracted.active
      for (let i = 0; i < list.length; i++) {
        const t = list[i]!
        if (!parent.has(t)) parent.set(t, t)
        if (i > 0) union(list[0]!, t)
      }
    }
  }

  const groups = new Map<number, number[]>()
  for (const t of parent.keys()) {
    const root = find(t)
    const arr = groups.get(root) ?? []
    arr.push(t)
    groups.set(root, arr)
  }
  return Array.from(groups.values())
}

export interface InferredPlayoffFormat {
  bracketSize: BracketSize
  allianceSize: AllianceSize
  alliancesFromOfficial: PlayoffAlliance[]
  extraAllianceTeams: Record<number, number[]>
  hasOfficialAlliances: boolean
}

/**
 * Infers official Playoff bracketSize (4/6/8), allianceSize (2/3), and official rosters
 * from FTC official /alliances, PLAYOFF matches, and/or event team count (Table 13-2: <=20 -> 4, 21..40 -> 6, >=41 -> 8).
 */
export function inferPlayoffFormatFromOfficialData(params: {
  officialAlliances?: OfficialAlliance[]
  officialMatches?: OfficialMatch[]
  teamCount?: number | null
}): InferredPlayoffFormat {
  const officialAlliances = Array.isArray(params.officialAlliances) ? params.officialAlliances : []
  const officialMatches = Array.isArray(params.officialMatches) ? params.officialMatches : []
  const rawTeamCount = typeof params.teamCount === 'number' && Number.isFinite(params.teamCount)
    ? Math.max(0, Math.floor(params.teamCount))
    : 0

  const playoffMatches = officialMatches.filter(
    (m) => m && normalizeTournamentLevel(m.tournamentLevel) === 'PLAYOFF'
  )

  const clusters = buildAllianceTeamClusters(playoffMatches)
  const teamCountBracket: BracketSize =
    rawTeamCount >= 41 ? 8 : rawTeamCount >= 21 ? 6 : 4

  let bracketSize: BracketSize = teamCountBracket
  if (officialAlliances.length > 0) {
    let maxSeed = officialAlliances.length
    for (const a of officialAlliances) {
      if (a && typeof a.number === 'number' && Number.isFinite(a.number)) {
        maxSeed = Math.max(maxSeed, Math.floor(a.number))
      }
    }
    bracketSize = maxSeed >= 7 ? 8 : maxSeed >= 5 ? 6 : 4
  } else if (clusters.length > 0) {
    const clusterBracket: BracketSize =
      clusters.length >= 7 ? 8 : clusters.length >= 5 ? 6 : 4
    bracketSize = Math.max(clusterBracket, teamCountBracket) as BracketSize
  }

  let hasThirdSlot = false
  for (const a of officialAlliances) {
    if (!a) continue
    if (
      extractOfficialAllianceTeamNumber(a.round2) !== null ||
      extractOfficialAllianceTeamNumber(a.round3) !== null ||
      extractOfficialAllianceTeamNumber(a.backup) !== null
    ) {
      hasThirdSlot = true
      break
    }
  }
  if (!hasThirdSlot) {
    for (const m of playoffMatches) {
      const redCount = extractOfficialAllianceTeams(m, 'red').all.length
      const blueCount = extractOfficialAllianceTeams(m, 'blue').all.length
      if (redCount >= 3 || blueCount >= 3) {
        hasThirdSlot = true
        break
      }
    }
  }
  if (!hasThirdSlot && clusters.some((c) => c.length >= 3)) {
    hasThirdSlot = true
  }

  const allianceSize: AllianceSize = hasThirdSlot ? 3 : 2
  const extraAllianceTeams: Record<number, number[]> = {}
  const officialByNumber = new Map<number, OfficialAlliance>()
  for (const a of officialAlliances) {
    if (a && typeof a.number === 'number' && Number.isInteger(a.number) && a.number >= 1) {
      officialByNumber.set(a.number, a)
    }
  }

  const alliancesFromOfficial: PlayoffAlliance[] = Array.from({ length: bracketSize }, (_, idx) => {
    const num = idx + 1
    const src = officialByNumber.get(num)
    if (!src) {
      return allianceSize === 3
        ? { number: num, teams: [null, null, null], starterIndices: [0, 1] }
        : { number: num, teams: [null, null] }
    }
    const captain = extractOfficialAllianceTeamNumber(src.captain)
    const round1 = extractOfficialAllianceTeamNumber(src.round1)
    const round2 = extractOfficialAllianceTeamNumber(src.round2)
    const round3 = extractOfficialAllianceTeamNumber(src.round3)
    const backup = extractOfficialAllianceTeamNumber(src.backup)
    const thirdSlot = round2 ?? backup ?? round3 ?? null

    const allUnique: number[] = []
    for (const t of [captain, round1, round2, round3, backup]) {
      if (t !== null && !allUnique.includes(t)) {
        allUnique.push(t)
      }
    }
    if (allUnique.length > 0) {
      extraAllianceTeams[num] = allUnique
    }

    if (allianceSize === 3) {
      return {
        number: num,
        teams: [captain, round1, thirdSlot],
        starterIndices: [0, 1]
      }
    }
    return {
      number: num,
      teams: [captain, round1]
    }
  })

  return {
    bracketSize,
    allianceSize,
    alliancesFromOfficial,
    extraAllianceTeams,
    hasOfficialAlliances: officialAlliances.length > 0
  }
}

/**
 * Fallback helper when /alliances API is unavailable/empty yet official PLAYOFF matches already exist.
 * Reconstructs provisional alliance clusters from PLAYOFF matches and assigns seeds using Upper R1/R2 + rankings.
 */
export function inferProvisionalAlliancesFromMatches(
  bracketSize: BracketSize,
  allianceSize: AllianceSize,
  officialMatches: OfficialMatch[],
  rankings: Array<Pick<OfficialRanking, 'teamNumber' | 'rank'> | Pick<RankingRow, 'teamNumber' | 'advancementRank'>> = []
): PlayoffAlliance[] {
  const empty = (): PlayoffAlliance[] =>
    Array.from({ length: bracketSize }, (_, idx) =>
      allianceSize === 3
        ? { number: idx + 1, teams: [null, null, null], starterIndices: [0, 1] }
        : { number: idx + 1, teams: [null, null] }
    )

  const playoffMatches = officialMatches
    .filter((m) => m && normalizeTournamentLevel(m.tournamentLevel) === 'PLAYOFF')
    .slice()
    .sort((a, b) => {
      const sA = normalizeMatchSeries(a.series, 'PLAYOFF')
      const sB = normalizeMatchSeries(b.series, 'PLAYOFF')
      if (sA !== sB) return sA - sB
      return (a.matchNum ?? 0) - (b.matchNum ?? 0)
    })

  if (playoffMatches.length === 0) return empty()
  const clusters = buildAllianceTeamClusters(playoffMatches)
  if (clusters.length === 0) return empty()

  const rankByTeam = new Map<number, number>()
  rankings.forEach((r, idx) => {
    const t = r.teamNumber
    if (!isValidTeamNumber(t)) return
    const rk = 'rank' in r && typeof r.rank === 'number' && r.rank > 0
      ? r.rank
      : ('advancementRank' in r && typeof r.advancementRank === 'number' && r.advancementRank > 0
          ? r.advancementRank
          : idx + 1)
    if (!rankByTeam.has(t)) rankByTeam.set(t, rk)
  })

  const clusterByTeam = new Map<number, number>()
  clusters.forEach((teams, idx) => {
    teams.sort((a, b) => (rankByTeam.get(a) ?? 9999) - (rankByTeam.get(b) ?? 9999) || a - b)
    for (const t of teams) clusterByTeam.set(t, idx)
  })

  const bestRankOfCluster = (cIdx: number): number => {
    let best = 9999
    for (const t of clusters[cIdx] ?? []) {
      best = Math.min(best, rankByTeam.get(t) ?? 9999)
    }
    return best
  }

  const findClusterForSide = (m: OfficialMatch, side: 'red' | 'blue'): number | null => {
    const extracted = extractOfficialAllianceTeams(m, side)
    const list = extracted.all.length > 0 ? extracted.all : extracted.active
    for (const t of list) {
      const c = clusterByTeam.get(t)
      if (c !== undefined) return c
    }
    return null
  }

  const assignedClusterBySeed = new Map<number, number>()
  const usedClusters = new Set<number>()
  const assignSeed = (seed: number, cIdx: number | null) => {
    if (cIdx === null || seed < 1 || seed > bracketSize) return
    if (assignedClusterBySeed.has(seed) || usedClusters.has(cIdx)) return
    assignedClusterBySeed.set(seed, cIdx)
    usedClusters.add(cIdx)
  }

  const template = getPlayoffBracketTemplate(bracketSize)
  const r1Nodes = template.filter((n) => n.bracket === 'upper' && n.round === 1)
  const upperR1Matches = playoffMatches.filter((m) => {
    const d = (m.description || '').toLowerCase()
    return d.includes('upper') && (d.includes('round 1') || d.includes('r1'))
  })
  const candidateR1 = upperR1Matches.length > 0 ? upperR1Matches : playoffMatches.slice(0, r1Nodes.length)

  if (bracketSize === 6) {
    // Identify bye seeds (1 & 2) if Upper R2 matches exist, else fall back to rank order
    const r1Clusters = new Set<number>()
    for (const m of candidateR1.slice(0, 2)) {
      const rc = findClusterForSide(m, 'red')
      const bc = findClusterForSide(m, 'blue')
      if (rc !== null) r1Clusters.add(rc)
      if (bc !== null) r1Clusters.add(bc)
    }
    const byeClusters = clusters
      .map((_, i) => i)
      .filter((i) => !r1Clusters.has(i))
      .sort((a, b) => bestRankOfCluster(a) - bestRankOfCluster(b) || a - b)
    if (byeClusters.length >= 1) assignSeed(1, byeClusters[0]!)
    if (byeClusters.length >= 2) assignSeed(2, byeClusters[1]!)
  }

  r1Nodes.forEach((node, idx) => {
    const m = candidateR1[idx]
    if (!m || node.redSource.type !== 'seed' || node.blueSource.type !== 'seed') return
    const rc = findClusterForSide(m, 'red')
    const bc = findClusterForSide(m, 'blue')
    if (rc === null || bc === null || rc === bc) return
    const redSeed = node.redSource.seed
    const blueSeed = node.blueSource.seed
    const rRank = bestRankOfCluster(rc)
    const bRank = bestRankOfCluster(bc)
    const favorRedHigherSeed = rRank !== bRank ? rRank < bRank : true
    const highSeed = Math.min(redSeed, blueSeed)
    const lowSeed = Math.max(redSeed, blueSeed)
    assignSeed(highSeed, favorRedHigherSeed ? rc : bc)
    assignSeed(lowSeed, favorRedHigherSeed ? bc : rc)
  })

  // Fill any remaining clusters by best qual rank
  const remainingClusters = clusters
    .map((_, i) => i)
    .filter((i) => !usedClusters.has(i))
    .sort((a, b) => bestRankOfCluster(a) - bestRankOfCluster(b) || a - b)

  for (let seed = 1; seed <= bracketSize; seed++) {
    if (!assignedClusterBySeed.has(seed) && remainingClusters.length > 0) {
      assignSeed(seed, remainingClusters.shift()!)
    }
  }

  return Array.from({ length: bracketSize }, (_, idx) => {
    const num = idx + 1
    const cIdx = assignedClusterBySeed.get(num)
    const clusterTeams = cIdx !== undefined ? clusters[cIdx] ?? [] : []
    const teams: (number | null)[] = Array.from({ length: allianceSize }, (_, sIdx) =>
      clusterTeams[sIdx] ?? null
    )
    return allianceSize === 3
      ? { number: num, teams, starterIndices: [0, 1] }
      : { number: num, teams }
  })
}

function buildRosterLookupMap(
  alliances: PlayoffAlliance[],
  extraAllianceTeams?: Record<number, number[]>
): Map<number, Set<number>> {
  const rosterByAlliance = new Map<number, Set<number>>()
  for (const a of alliances) {
    const set = new Set<number>(getRosterTeams(a))
    const extras = extraAllianceTeams?.[a.number]
    if (Array.isArray(extras)) {
      for (const t of extras) {
        if (isValidTeamNumber(t)) set.add(t)
      }
    }
    if (set.size > 0) {
      rosterByAlliance.set(a.number, set)
    }
  }
  return rosterByAlliance
}

function resolveSlotAlliance(
  source: BracketSlotSource,
  winners: Map<string, number>,
  losers: Map<string, number>
): number | null {
  if (source.type === 'seed') return source.seed
  if (source.type === 'winner') return winners.get(source.matchId) ?? null
  return losers.get(source.matchId) ?? null
}

/**
 * Aligns official FTC PLAYOFF matches (scores !== null) sorted by (series ASC, matchNum ASC)
 * against the bracket template and 2- or 3-robot (or 4-robot backup) alliances.
 */
export function matchOfficialPlayoffResults(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  officialMatches: OfficialMatch[],
  extraAllianceTeams?: Record<number, number[]>
): Record<string, OfficialPlayoffMatchSync> {
  const results: Record<string, OfficialPlayoffMatchSync> = {}
  if (template.length === 0 || alliances.length === 0 || officialMatches.length === 0) {
    return results
  }

  const rosterByAlliance = buildRosterLookupMap(alliances, extraAllianceTeams)
  if (rosterByAlliance.size === 0) return results

  const playedOfficialMatches = officialMatches
    .filter((m) => {
      if (!m || normalizeTournamentLevel(m.tournamentLevel) !== 'PLAYOFF') return false
      if (!m.scores || !m.scores.red || !m.scores.blue) return false
      const rScore = m.scores.red.finalScore ?? m.scores.red.totalPointsNp
      const bScore = m.scores.blue.finalScore ?? m.scores.blue.totalPointsNp
      if (!Number.isFinite(rScore) || !Number.isFinite(bScore) || rScore < 0 || bScore < 0) {
        return false
      }
      // 0-0 placeholders in some schedule exports represent unplayed matches
      return rScore > 0 || bScore > 0
    })
    .slice()
    .sort((a, b) => {
      const sA = normalizeMatchSeries(a.series, 'PLAYOFF')
      const sB = normalizeMatchSeries(b.series, 'PLAYOFF')
      if (sA !== sB) return sA - sB
      return (a.matchNum ?? 0) - (b.matchNum ?? 0)
    })

  if (playedOfficialMatches.length === 0) return results

  const orderedNodes = template.slice().sort((a, b) => a.order - b.order)
  const final1Node = orderedNodes.find((n) => n.bracket === 'finals' && !n.isReset)

  const winners = new Map<string, number>()
  const losers = new Map<string, number>()
  const matchedIndices = new Set<number>()

  for (let pass = 0; pass < orderedNodes.length + 2; pass++) {
    let matchedInPass = false

    for (let i = 0; i < playedOfficialMatches.length; i++) {
      if (matchedIndices.has(i)) continue
      const official = playedOfficialMatches[i]
      if (!official || !official.scores) continue

      const rawRed = extractOfficialAllianceTeams(official, 'red')
      const rawBlue = extractOfficialAllianceTeams(official, 'blue')

      const officialRedAlliance =
        findMatchingAllianceNumber(rawRed.active, rosterByAlliance) ??
        findMatchingAllianceNumber(rawRed.all, rosterByAlliance)
      const officialBlueAlliance =
        findMatchingAllianceNumber(rawBlue.active, rosterByAlliance, officialRedAlliance ?? undefined) ??
        findMatchingAllianceNumber(rawBlue.all, rosterByAlliance, officialRedAlliance ?? undefined)

      if (officialRedAlliance === null || officialBlueAlliance === null) continue
      if (officialRedAlliance === officialBlueAlliance) continue

      const rawRedScore = official.scores.red.finalScore ?? official.scores.red.totalPointsNp
      const rawBlueScore = official.scores.blue.finalScore ?? official.scores.blue.totalPointsNp
      const rawWinner: 'red' | 'blue' | 'tie' =
        rawRedScore > rawBlueScore ? 'red' : rawBlueScore > rawRedScore ? 'blue' : 'tie'

      // Find the first unmatched ready node in schedule order whose participants match
      let matchedNode: PlayoffBracketNode | null = null
      let sidesSwapped = false

      for (const node of orderedNodes) {
        if (results[node.id] && results[node.id]!.winner !== 'tie') continue

        if (node.isReset) {
          if (!final1Node) continue
          const final1Sync = results[final1Node.id]
          // Bracket reset is only playable if Final 1 was won by the lower bracket champion ('blue' in template)
          if (!final1Sync || final1Sync.winner !== 'blue') continue
        }

        const expectedRed = resolveSlotAlliance(node.redSource, winners, losers)
        const expectedBlue = resolveSlotAlliance(node.blueSource, winners, losers)
        if (expectedRed === null || expectedBlue === null) continue

        if (expectedRed === officialRedAlliance && expectedBlue === officialBlueAlliance) {
          matchedNode = node
          sidesSwapped = false
          break
        }
        if (expectedRed === officialBlueAlliance && expectedBlue === officialRedAlliance) {
          matchedNode = node
          sidesSwapped = true
          break
        }
      }

      if (!matchedNode) continue

      matchedIndices.add(i)
      matchedInPass = true

      const normalizedWinner: 'red' | 'blue' | 'tie' =
        rawWinner === 'tie'
          ? 'tie'
          : sidesSwapped
            ? rawWinner === 'red'
              ? 'blue'
              : 'red'
            : rawWinner

      const syncEntry: OfficialPlayoffMatchSync = {
        matchId: matchedNode.id,
        matchNum: official.matchNum,
        series: normalizeMatchSeries(official.series, 'PLAYOFF'),
        description: official.description ?? null,
        startTime: official.startTime ?? null,
        redScore: sidesSwapped ? rawBlueScore : rawRedScore,
        blueScore: sidesSwapped ? rawRedScore : rawBlueScore,
        winner: normalizedWinner,
        sidesSwapped,
        redTeams: sidesSwapped ? rawBlue.active : rawRed.active,
        blueTeams: sidesSwapped ? rawRed.active : rawBlue.active
      }

      results[matchedNode.id] = syncEntry

      const nodeRedAlliance = sidesSwapped ? officialBlueAlliance : officialRedAlliance
      const nodeBlueAlliance = sidesSwapped ? officialRedAlliance : officialBlueAlliance
      if (normalizedWinner === 'red') {
        winners.set(matchedNode.id, nodeRedAlliance)
        losers.set(matchedNode.id, nodeBlueAlliance)
      } else if (normalizedWinner === 'blue') {
        winners.set(matchedNode.id, nodeBlueAlliance)
        losers.set(matchedNode.id, nodeRedAlliance)
      }
    }

    if (!matchedInPass) break
  }

  return results
}

/**
 * Aligns unplayed scheduled official FTC PLAYOFF matches (scores === null or 0-0 placeholder)
 * onto undecided bracket nodes so upcoming official matchups show P#-## badges and schedules.
 */
export function matchOfficialPlayoffSchedules(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  officialMatches: OfficialMatch[],
  officialResults: Record<string, OfficialPlayoffMatchSync>,
  extraAllianceTeams?: Record<number, number[]>
): Record<string, OfficialPlayoffScheduleHint> {
  const hints: Record<string, OfficialPlayoffScheduleHint> = {}
  if (template.length === 0 || alliances.length === 0 || officialMatches.length === 0) {
    return hints
  }

  const rosterByAlliance = buildRosterLookupMap(alliances, extraAllianceTeams)
  if (rosterByAlliance.size === 0) return hints

  const orderedNodes = template.slice().sort((a, b) => a.order - b.order)
  const winners = new Map<string, number>()
  const losers = new Map<string, number>()

  for (const node of orderedNodes) {
    const redA = resolveSlotAlliance(node.redSource, winners, losers)
    const blueA = resolveSlotAlliance(node.blueSource, winners, losers)
    const res = officialResults[node.id]
    if (redA !== null && blueA !== null && res && res.winner !== 'tie') {
      if (res.winner === 'red') {
        winners.set(node.id, redA)
        losers.set(node.id, blueA)
      } else {
        winners.set(node.id, blueA)
        losers.set(node.id, redA)
      }
    }
  }

  const unplayedMatches = officialMatches
    .filter((m) => {
      if (!m || normalizeTournamentLevel(m.tournamentLevel) !== 'PLAYOFF') return false
      if (!m.scores || !m.scores.red || !m.scores.blue) return true
      const rScore = m.scores.red.finalScore ?? m.scores.red.totalPointsNp
      const bScore = m.scores.blue.finalScore ?? m.scores.blue.totalPointsNp
      return rScore === 0 && bScore === 0
    })
    .slice()
    .sort((a, b) => {
      const sA = normalizeMatchSeries(a.series, 'PLAYOFF')
      const sB = normalizeMatchSeries(b.series, 'PLAYOFF')
      if (sA !== sB) return sA - sB
      return (a.matchNum ?? 0) - (b.matchNum ?? 0)
    })

  for (const official of unplayedMatches) {
    const rawRed = extractOfficialAllianceTeams(official, 'red')
    const rawBlue = extractOfficialAllianceTeams(official, 'blue')
    const officialRedAlliance =
      findMatchingAllianceNumber(rawRed.active, rosterByAlliance) ??
      findMatchingAllianceNumber(rawRed.all, rosterByAlliance)
    const officialBlueAlliance =
      findMatchingAllianceNumber(rawBlue.active, rosterByAlliance, officialRedAlliance ?? undefined) ??
      findMatchingAllianceNumber(rawBlue.all, rosterByAlliance, officialRedAlliance ?? undefined)

    if (officialRedAlliance === null || officialBlueAlliance === null) continue
    if (officialRedAlliance === officialBlueAlliance) continue

    for (const node of orderedNodes) {
      if (officialResults[node.id] && officialResults[node.id]!.winner !== 'tie') continue
      if (hints[node.id]) continue

      const expectedRed = resolveSlotAlliance(node.redSource, winners, losers)
      const expectedBlue = resolveSlotAlliance(node.blueSource, winners, losers)
      if (expectedRed === null || expectedBlue === null) continue

      if (expectedRed === officialRedAlliance && expectedBlue === officialBlueAlliance) {
        hints[node.id] = {
          matchId: node.id,
          matchNum: official.matchNum,
          series: normalizeMatchSeries(official.series, 'PLAYOFF'),
          description: official.description ?? null,
          startTime: official.startTime ?? null,
          sidesSwapped: false,
          redTeams: (rawRed.active.length > 0 ? rawRed.active : rawRed.all).slice(),
          blueTeams: (rawBlue.active.length > 0 ? rawBlue.active : rawBlue.all).slice()
        }
        break
      }
      if (expectedRed === officialBlueAlliance && expectedBlue === officialRedAlliance) {
        hints[node.id] = {
          matchId: node.id,
          matchNum: official.matchNum,
          series: normalizeMatchSeries(official.series, 'PLAYOFF'),
          description: official.description ?? null,
          startTime: official.startTime ?? null,
          sidesSwapped: true,
          redTeams: (rawBlue.active.length > 0 ? rawBlue.active : rawBlue.all).slice(),
          blueTeams: (rawRed.active.length > 0 ? rawRed.active : rawRed.all).slice()
        }
        break
      }
    }
  }

  return hints
}

function buildAllianceStrengthLookup(
  alliances: PlayoffAlliance[],
  teamStrengthMap: TeamStrengthInput
): Map<number, AllianceStrength> {
  const map = new Map<number, AllianceStrength>()
  for (const a of alliances) {
    map.set(a.number, evaluateAllianceStrength(a, teamStrengthMap))
  }
  return map
}

function getEmptyAllianceStrength(allianceNumber: number): AllianceStrength {
  return {
    allianceNumber,
    activeTeams: [],
    rosterTeams: [],
    meanScore: 0,
    stdDev: 0,
    autoMean: 0,
    teleopMean: 0,
    endgameMean: 0,
    mobilityRpPts: 0,
    hasSwarmRp: false,
    combinedBrokenRisk: 0,
    isComplete: false
  }
}

function teamsOverlapRoster(officialTeams: number[], rosterTeams: number[]): boolean {
  if (rosterTeams.length === 0 || officialTeams.length === 0) return true
  const rosterSet = new Set(rosterTeams)
  return officialTeams.some((t) => rosterSet.has(t))
}

/**
 * Resolves deterministic projected bracket applying strict precedence:
 * manualOverride > officialResult > predictedFavorite
 */
export function resolveProjectedBracket(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  overrides: Record<string, 'red' | 'blue'>,
  officialResults: Record<string, OfficialPlayoffMatchSync>,
  teamStrengthMap: TeamStrengthInput,
  officialSchedules?: Record<string, OfficialPlayoffScheduleHint>
): MatchProjection[] {
  const allianceStrengths = buildAllianceStrengthLookup(alliances, teamStrengthMap)
  const orderedNodes = template.slice().sort((a, b) => a.order - b.order)

  const winners = new Map<string, number>()
  const losers = new Map<string, number>()
  const projectionsById = new Map<string, MatchProjection>()
  const projections: MatchProjection[] = []

  const final1Node = orderedNodes.find((n) => n.bracket === 'finals' && !n.isReset)

  for (const node of orderedNodes) {
    const redAllianceNumber = resolveSlotAlliance(node.redSource, winners, losers)
    const blueAllianceNumber = resolveSlotAlliance(node.blueSource, winners, losers)

    const redStrength =
      redAllianceNumber !== null
        ? (allianceStrengths.get(redAllianceNumber) ?? getEmptyAllianceStrength(redAllianceNumber))
        : getEmptyAllianceStrength(0)
    const blueStrength =
      blueAllianceNumber !== null
        ? (allianceStrengths.get(blueAllianceNumber) ?? getEmptyAllianceStrength(blueAllianceNumber))
        : getEmptyAllianceStrength(0)

    const manualOverride = overrides[node.id]
    const rawOfficial = officialResults[node.id]
    const officialAppliesToMatchup = Boolean(
      rawOfficial &&
      (redAllianceNumber !== null &&
        blueAllianceNumber !== null &&
        teamsOverlapRoster(rawOfficial.redTeams, redStrength.rosterTeams) &&
        teamsOverlapRoster(rawOfficial.blueTeams, blueStrength.rosterTeams))
    )
    const officialResult = officialAppliesToMatchup ? rawOfficial : undefined
    const rawSchedule = officialSchedules?.[node.id]
    // Why: Guard officialSchedule with the same roster-overlap check as officialResult so
    // stale FTC schedule hints never attach to a projected matchup with different alliances.
    const officialSchedule =
      rawSchedule &&
      redAllianceNumber !== null &&
      blueAllianceNumber !== null &&
      (!rawSchedule.redTeams?.length || teamsOverlapRoster(rawSchedule.redTeams, redStrength.rosterTeams)) &&
      (!rawSchedule.blueTeams?.length || teamsOverlapRoster(rawSchedule.blueTeams, blueStrength.rosterTeams))
        ? rawSchedule
        : undefined

    const redTeams =
      officialResult && !manualOverride && officialResult.redTeams.length > 0
        ? officialResult.redTeams.slice()
        : redStrength.activeTeams.slice()
    const blueTeams =
      officialResult && !manualOverride && officialResult.blueTeams.length > 0
        ? officialResult.blueTeams.slice()
        : blueStrength.activeTeams.slice()

    if (node.isReset) {
      const final1Proj = final1Node ? projectionsById.get(final1Node.id) : undefined
      if (final1Proj?.effectiveWinner === 'red') {
        const skippedProj: MatchProjection = {
          matchId: node.id,
          node,
          redAllianceNumber,
          blueAllianceNumber,
          redTeams,
          blueTeams,
          redExpectedScore: redStrength.meanScore,
          blueExpectedScore: blueStrength.meanScore,
          redWinProb: 0.5,
          blueWinProb: 0.5,
          predictedWinner: null,
          effectiveWinner: null,
          sourceState: 'pending',
          officialResult,
          ...(officialSchedule ? { officialSchedule } : {}),
          manualOverride,
          isPlayable: false,
          isSkippedReset: true
        }
        projectionsById.set(node.id, skippedProj)
        projections.push(skippedProj)
        continue
      }
      if (!final1Proj || final1Proj.effectiveWinner === null) {
        const pendingResetProj: MatchProjection = {
          matchId: node.id,
          node,
          redAllianceNumber,
          blueAllianceNumber,
          redTeams,
          blueTeams,
          redExpectedScore: redStrength.meanScore,
          blueExpectedScore: blueStrength.meanScore,
          redWinProb: 0.5,
          blueWinProb: 0.5,
          predictedWinner: null,
          effectiveWinner: null,
          sourceState: 'pending',
          officialResult,
          ...(officialSchedule ? { officialSchedule } : {}),
          manualOverride,
          isPlayable: false,
          isSkippedReset: false
        }
        projectionsById.set(node.id, pendingResetProj)
        projections.push(pendingResetProj)
        continue
      }
    }

    const bothAlliancesResolved = redAllianceNumber !== null && blueAllianceNumber !== null
    const bothHaveTeams = redTeams.length > 0 && blueTeams.length > 0

    let redWinProb = 0.5
    let blueWinProb = 0.5
    let redExpectedScore = redStrength.meanScore
    let blueExpectedScore = blueStrength.meanScore
    let predictedWinner: 'red' | 'blue' | null = null

    if (bothAlliancesResolved && bothHaveTeams) {
      const matchup = calculateMatchupWinProb(redStrength, blueStrength)
      redWinProb = matchup.redWinProb
      blueWinProb = matchup.blueWinProb
      redExpectedScore = matchup.redExpectedScore
      blueExpectedScore = matchup.blueExpectedScore
      predictedWinner = matchup.predictedWinner
    }

    const hasDecisiveOfficial = Boolean(officialResult && officialResult.winner !== 'tie')
    const isPlayable = bothAlliancesResolved && (bothHaveTeams || Boolean(manualOverride) || hasDecisiveOfficial)

    let effectiveWinner: 'red' | 'blue' | null = null
    let sourceState: MatchProjection['sourceState'] = 'pending'

    if (bothAlliancesResolved) {
      if (manualOverride === 'red' || manualOverride === 'blue') {
        effectiveWinner = manualOverride
        sourceState = 'manual'
      } else if (officialResult && officialResult.winner !== 'tie') {
        effectiveWinner = officialResult.winner
        sourceState = 'official'
      } else if (bothHaveTeams && predictedWinner !== null) {
        effectiveWinner = predictedWinner
        sourceState = 'predicted'
      }
    }

    if (bothAlliancesResolved && effectiveWinner !== null) {
      if (effectiveWinner === 'red') {
        winners.set(node.id, redAllianceNumber)
        losers.set(node.id, blueAllianceNumber)
      } else {
        winners.set(node.id, blueAllianceNumber)
        losers.set(node.id, redAllianceNumber)
      }
    }

    const proj: MatchProjection = {
      matchId: node.id,
      node,
      redAllianceNumber,
      blueAllianceNumber,
      redTeams,
      blueTeams,
      redExpectedScore,
      blueExpectedScore,
      redWinProb,
      blueWinProb,
      predictedWinner,
      effectiveWinner,
      sourceState,
      officialResult,
      ...(officialSchedule ? { officialSchedule } : {}),
      manualOverride,
      isPlayable,
      isSkippedReset: false
    }
    projectionsById.set(node.id, proj)
    projections.push(proj)
  }

  return projections
}

/**
 * Resolves the tournament champion alliance number from deterministic projections, or null if undecided.
 */
export function getBracketChampion(
  template: PlayoffBracketNode[],
  projections: MatchProjection[]
): number | null {
  const byId = new Map<string, MatchProjection>()
  for (const p of projections) byId.set(p.matchId, p)

  const final1Node = template.find((n) => n.bracket === 'finals' && !n.isReset)
  const resetNode = template.find((n) => n.bracket === 'finals' && n.isReset)
  if (!final1Node) return null

  const final1 = byId.get(final1Node.id)
  if (!final1 || !final1.effectiveWinner) return null

  if (final1.effectiveWinner === 'red') {
    return final1.redAllianceNumber
  }

  if (!resetNode) return final1.blueAllianceNumber
  const reset = byId.get(resetNode.id)
  if (!reset || !reset.effectiveWinner) return null
  return reset.effectiveWinner === 'red' ? reset.redAllianceNumber : reset.blueAllianceNumber
}

/**
 * Returns all downstream match IDs affected by a change in `startMatchId`.
 * Useful for clearing stale manual overrides when an upstream match outcome changes.
 */
export function getDownstreamMatchIds(
  template: PlayoffBracketNode[],
  startMatchId: string
): string[] {
  const nodeById = new Map<string, PlayoffBracketNode>()
  for (const node of template) {
    nodeById.set(node.id, node)
  }

  const final1Node = template.find((n) => n.bracket === 'finals' && !n.isReset)
  const resetNode = template.find((n) => n.bracket === 'finals' && n.isReset)

  const visited = new Set<string>()
  const queue: string[] = []

  const startNode = nodeById.get(startMatchId)
  if (!startNode) return []

  const enqueue = (id: string | undefined | null) => {
    if (!id || visited.has(id) || id === startMatchId) return
    visited.add(id)
    queue.push(id)
  }

  enqueue(startNode.winnerTo?.matchId)
  enqueue(startNode.loserTo?.matchId)
  if (final1Node && startMatchId === final1Node.id && resetNode) {
    enqueue(resetNode.id)
  }

  while (queue.length > 0) {
    const currentId = queue.shift()
    if (!currentId) continue
    const current = nodeById.get(currentId)
    if (!current) continue
    enqueue(current.winnerTo?.matchId)
    enqueue(current.loserTo?.matchId)
    if (final1Node && currentId === final1Node.id && resetNode) {
      enqueue(resetNode.id)
    }
  }

  return template
    .filter((n) => visited.has(n.id))
    .sort((a, b) => a.order - b.order)
    .map((n) => n.id)
}

/**
 * Removes overrides pointing to non-existent nodes, skipped resets, or unresolvable matches.
 */
export function pruneStaleOverrides(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  overrides: Record<string, 'red' | 'blue'>,
  officialResults: Record<string, OfficialPlayoffMatchSync>,
  teamStrengthMap: TeamStrengthInput
): Record<string, 'red' | 'blue'> {
  const next: Record<string, 'red' | 'blue'> = { ...overrides }
  const validNodeIds = new Set(template.map((n) => n.id))
  for (const key of Object.keys(next)) {
    if (!validNodeIds.has(key)) {
      delete next[key]
    }
  }

  const projections = resolveProjectedBracket(
    template,
    alliances,
    next,
    officialResults,
    teamStrengthMap
  )

  for (const proj of projections) {
    if (next[proj.matchId] !== undefined) {
      if (proj.isSkippedReset || proj.redAllianceNumber === null || proj.blueAllianceNumber === null) {
        delete next[proj.matchId]
      }
    }
  }

  return next
}

export interface SimulatePlayoffOptions {
  iterations?: number
  seed?: number
  nowMs?: () => number
}

interface TeamMcProfile {
  meanScore: number
  stdDev: number
  brokenRate: number
}

function getPrecomputedPlacementRules(orderedNodes: PlayoffBracketNode[]): {
  final1Id: string
  resetId: string | null
  lowerFinalId: string | null
  fourthElimId: string | null
  fifthElimIds: string[]
  seventhElimIds: string[]
} {
  const final1Node = orderedNodes.find((n) => n.bracket === 'finals' && !n.isReset)
  const resetNode = orderedNodes.find((n) => n.bracket === 'finals' && n.isReset)
  const lowerElimNodes = orderedNodes
    .filter((n) => n.bracket === 'lower' && !n.loserTo)
    .sort((a, b) => b.round - a.round || b.order - a.order)

  const lowerFinalNode = lowerElimNodes[0] ?? null
  const fourthElimNode = lowerElimNodes[1] ?? null

  const deeperLowerElims = lowerElimNodes.slice(2)
  const fifthRound = deeperLowerElims[0]?.round
  const fifthElimIds =
    fifthRound !== undefined
      ? deeperLowerElims.filter((n) => n.round === fifthRound).map((n) => n.id)
      : []
  const seventhElimIds =
    fifthRound !== undefined
      ? deeperLowerElims.filter((n) => n.round < fifthRound).map((n) => n.id)
      : []

  return {
    final1Id: final1Node?.id ?? '',
    resetId: resetNode?.id ?? null,
    lowerFinalId: lowerFinalNode?.id ?? null,
    fourthElimId: fourthElimNode?.id ?? null,
    fifthElimIds,
    seventhElimIds
  }
}

function sampleAllianceMatchScore(
  teamProfiles: TeamMcProfile[],
  rng: () => number
): number {
  if (teamProfiles.length === 0) return 0
  let total = 0
  for (const tp of teamProfiles) {
    if (tp.brokenRate > 0 && rng() < tp.brokenRate) {
      // Malfunction shock: severe output drop
      total += Math.max(0, tp.meanScore * 0.1 + sampleStandardNormal(rng) * (tp.stdDev * 0.25))
    } else {
      total += Math.max(0, tp.meanScore + sampleStandardNormal(rng) * tp.stdDev)
    }
  }
  return total
}

/**
 * Runs Monte Carlo double-elimination simulation using Mulberry32 PRNG.
 * Respects locked outcomes (manualOverride > officialResult) and conditional Bracket Reset.
 */
export function simulatePlayoffMonteCarlo(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  overrides: Record<string, 'red' | 'blue'>,
  officialResults: Record<string, OfficialPlayoffMatchSync>,
  teamStrengthMap: TeamStrengthInput,
  options?: SimulatePlayoffOptions
): PlayoffSimulationSummary {
  const nowFn = options?.nowMs ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const startTime = nowFn()

  const iterations = Math.max(1, Math.floor(options?.iterations ?? 5000))
  const rng = mulberry32(options?.seed ?? DEFAULT_MC_SEED)
  const orderedNodes = template.slice().sort((a, b) => a.order - b.order)

  const allianceNumbers = alliances.map((a) => a.number).sort((a, b) => a - b)
  const allianceProfiles = new Map<number, TeamMcProfile[]>()
  const allianceRosters = new Map<number, number[]>()
  for (const a of alliances) {
    allianceRosters.set(a.number, getRosterTeams(a))
    const active = getActivePair(a)
    const profiles = active.map((teamNumber) => {
      const s = lookupTeamStrength(teamStrengthMap, teamNumber) ?? getFallbackTeamStrength(teamNumber)
      return {
        meanScore: s.meanScore,
        stdDev: s.stdDev,
        brokenRate: clamp01(s.brokenRate)
      }
    })
    allianceProfiles.set(a.number, profiles)
  }

  const titleCounts = new Map<number, number>()
  const finalsCounts = new Map<number, number>()
  const top3Counts = new Map<number, number>()
  const playoffPointsSum = new Map<number, number>()
  const rankSum = new Map<number, number>()
  const finalsMatchupCounts = new Map<string, number>()

  for (const num of allianceNumbers) {
    titleCounts.set(num, 0)
    finalsCounts.set(num, 0)
    top3Counts.set(num, 0)
    playoffPointsSum.set(num, 0)
    rankSum.set(num, 0)
  }

  // Why: Separate unconditional manual overrides from officialResults, which may only lock
  // outcomes when the simulated participants still match the official match's alliance rosters.
  const lockedOverrides = new Map<string, 'red' | 'blue'>()
  const officialByMatch = new Map<string, OfficialPlayoffMatchSync>()
  for (const node of orderedNodes) {
    const ov = overrides[node.id]
    if (ov === 'red' || ov === 'blue') {
      lockedOverrides.set(node.id, ov)
    } else {
      const off = officialResults[node.id]
      if (off && off.winner !== 'tie') {
        officialByMatch.set(node.id, off)
      }
    }
  }

  const placementRules = getPrecomputedPlacementRules(orderedNodes)

  for (let iter = 0; iter < iterations; iter++) {
    const winners = new Map<string, number>()
    const losers = new Map<string, number>()

    let final1Red: number | null = null
    let final1Blue: number | null = null
    let final1WinnerSide: 'red' | 'blue' | null = null

    for (const node of orderedNodes) {
      if (node.isReset) {
        if (final1WinnerSide !== 'blue') {
          continue
        }
      }

      const redAlliance = resolveSlotAlliance(node.redSource, winners, losers)
      const blueAlliance = resolveSlotAlliance(node.blueSource, winners, losers)
      if (redAlliance === null || blueAlliance === null) continue

      let sideWinner = lockedOverrides.get(node.id)
      if (!sideWinner) {
        const off = officialByMatch.get(node.id)
        if (
          off &&
          off.winner !== 'tie' &&
          teamsOverlapRoster(off.redTeams, allianceRosters.get(redAlliance) ?? []) &&
          teamsOverlapRoster(off.blueTeams, allianceRosters.get(blueAlliance) ?? [])
        ) {
          sideWinner = off.winner
        }
      }
      if (!sideWinner) {
        const redProf = allianceProfiles.get(redAlliance) ?? []
        const blueProf = allianceProfiles.get(blueAlliance) ?? []
        if (redProf.length === 0 && blueProf.length === 0) {
          sideWinner = rng() < 0.5 ? 'red' : 'blue'
        } else {
          const redScore = sampleAllianceMatchScore(redProf, rng)
          const blueScore = sampleAllianceMatchScore(blueProf, rng)
          const matchNoise = sampleStandardNormal(rng) * MATCH_NOISE_STDDEV
          sideWinner = redScore + matchNoise >= blueScore ? 'red' : 'blue'
        }
      }

      if (node.id === placementRules.final1Id) {
        final1Red = redAlliance
        final1Blue = blueAlliance
        final1WinnerSide = sideWinner
      }

      if (sideWinner === 'red') {
        winners.set(node.id, redAlliance)
        losers.set(node.id, blueAlliance)
      } else {
        winners.set(node.id, blueAlliance)
        losers.set(node.id, redAlliance)
      }
    }

    if (final1Red !== null && final1Blue !== null && final1WinnerSide !== null) {
      finalsCounts.set(final1Red, (finalsCounts.get(final1Red) ?? 0) + 1)
      finalsCounts.set(final1Blue, (finalsCounts.get(final1Blue) ?? 0) + 1)

      const pairA = Math.min(final1Red, final1Blue)
      const pairB = Math.max(final1Red, final1Blue)
      const pairKey = `${pairA}-${pairB}`
      finalsMatchupCounts.set(pairKey, (finalsMatchupCounts.get(pairKey) ?? 0) + 1)

      let champion: number | null = null
      let runnerUp: number | null = null

      if (final1WinnerSide === 'red') {
        champion = final1Red
        runnerUp = final1Blue
      } else if (placementRules.resetId && winners.has(placementRules.resetId)) {
        champion = winners.get(placementRules.resetId) ?? null
        runnerUp = losers.get(placementRules.resetId) ?? null
      } else {
        champion = final1Blue
        runnerUp = final1Red
      }

      if (champion !== null) {
        titleCounts.set(champion, (titleCounts.get(champion) ?? 0) + 1)
        top3Counts.set(champion, (top3Counts.get(champion) ?? 0) + 1)
        playoffPointsSum.set(champion, (playoffPointsSum.get(champion) ?? 0) + 40)
        rankSum.set(champion, (rankSum.get(champion) ?? 0) + 1)
      }
      if (runnerUp !== null) {
        top3Counts.set(runnerUp, (top3Counts.get(runnerUp) ?? 0) + 1)
        playoffPointsSum.set(runnerUp, (playoffPointsSum.get(runnerUp) ?? 0) + 20)
        rankSum.set(runnerUp, (rankSum.get(runnerUp) ?? 0) + 2)
      }
    }

    const thirdPlace = placementRules.lowerFinalId ? (losers.get(placementRules.lowerFinalId) ?? null) : null
    if (thirdPlace !== null) {
      top3Counts.set(thirdPlace, (top3Counts.get(thirdPlace) ?? 0) + 1)
      playoffPointsSum.set(thirdPlace, (playoffPointsSum.get(thirdPlace) ?? 0) + 10)
      rankSum.set(thirdPlace, (rankSum.get(thirdPlace) ?? 0) + 3)
    }

    const fourthPlace = placementRules.fourthElimId ? (losers.get(placementRules.fourthElimId) ?? null) : null
    if (fourthPlace !== null) {
      playoffPointsSum.set(fourthPlace, (playoffPointsSum.get(fourthPlace) ?? 0) + 5)
      rankSum.set(fourthPlace, (rankSum.get(fourthPlace) ?? 0) + 4)
    }

    for (const mId of placementRules.fifthElimIds) {
      const aNum = losers.get(mId)
      if (aNum !== undefined) {
        rankSum.set(aNum, (rankSum.get(aNum) ?? 0) + 5.5)
      }
    }

    for (const mId of placementRules.seventhElimIds) {
      const aNum = losers.get(mId)
      if (aNum !== undefined) {
        rankSum.set(aNum, (rankSum.get(aNum) ?? 0) + 7.5)
      }
    }
  }

  const allianceOdds: Record<number, AllianceOdds> = {}
  for (const num of allianceNumbers) {
    const tCount = titleCounts.get(num) ?? 0
    const fCount = finalsCounts.get(num) ?? 0
    const top3Count = top3Counts.get(num) ?? 0
    const ptsSum = playoffPointsSum.get(num) ?? 0
    const rSum = rankSum.get(num) ?? 0

    allianceOdds[num] = {
      allianceNumber: num,
      titleProb: tCount / iterations,
      finalsProb: fCount / iterations,
      top3Prob: top3Count / iterations,
      expectedPlayoffPoints: roundTo1(ptsSum / iterations),
      expectedRank: roundTo1(rSum / iterations)
    }
  }

  const topFinalsMatchups = Array.from(finalsMatchupCounts.entries())
    .map(([key, count]) => {
      const [aStr, bStr] = key.split('-')
      return {
        allianceA: Number(aStr),
        allianceB: Number(bStr),
        prob: roundTo4(count / iterations)
      }
    })
    .sort((a, b) => b.prob - a.prob || a.allianceA - b.allianceA || a.allianceB - b.allianceB)
    .slice(0, 3)

  const durationMs = Math.max(0, roundTo1(nowFn() - startTime))

  return {
    iterations,
    durationMs,
    allianceOdds,
    topFinalsMatchups
  }
}

export interface ComputeSwingMatchesOptions {
  iterations?: number
  seed?: number
}

/**
 * Evaluates undecided playable matches by conditional title probability sensitivity
 * for `targetAllianceNumber`, ranked descending by `swingDelta`.
 */
export function computeSwingMatches(
  template: PlayoffBracketNode[],
  alliances: PlayoffAlliance[],
  overrides: Record<string, 'red' | 'blue'>,
  officialResults: Record<string, OfficialPlayoffMatchSync>,
  teamStrengthMap: TeamStrengthInput,
  targetAllianceNumber: number,
  options?: ComputeSwingMatchesOptions
): SwingMatchImpact[] {
  if (!Number.isFinite(targetAllianceNumber) || targetAllianceNumber <= 0) return []
  const hasTargetAlliance = alliances.some((a) => a.number === targetAllianceNumber)
  if (!hasTargetAlliance) return []

  const projections = resolveProjectedBracket(
    template,
    alliances,
    overrides,
    officialResults,
    teamStrengthMap
  )

  const candidates = projections.filter(
    (p) => p.isPlayable && !p.isSkippedReset && p.sourceState === 'predicted'
  )
  if (candidates.length === 0) return []

  const iterations = Math.max(100, Math.floor(options?.iterations ?? 1000))
  const baseSeed = options?.seed ?? DEFAULT_MC_SEED

  const impacts: SwingMatchImpact[] = []
  for (const proj of candidates) {
    const redOverrides: Record<string, 'red' | 'blue'> = {
      ...overrides,
      [proj.matchId]: 'red'
    }
    const blueOverrides: Record<string, 'red' | 'blue'> = {
      ...overrides,
      [proj.matchId]: 'blue'
    }

    const redSim = simulatePlayoffMonteCarlo(
      template,
      alliances,
      redOverrides,
      officialResults,
      teamStrengthMap,
      { iterations, seed: baseSeed }
    )
    const blueSim = simulatePlayoffMonteCarlo(
      template,
      alliances,
      blueOverrides,
      officialResults,
      teamStrengthMap,
      { iterations, seed: baseSeed }
    )

    const titleProbIfRedWins = redSim.allianceOdds[targetAllianceNumber]?.titleProb ?? 0
    const titleProbIfBlueWins = blueSim.allianceOdds[targetAllianceNumber]?.titleProb ?? 0
    const swingDelta = roundTo4(Math.abs(titleProbIfRedWins - titleProbIfBlueWins))

    impacts.push({
      matchId: proj.matchId,
      label: proj.node.label,
      allianceNumber: targetAllianceNumber,
      redAllianceNumber: proj.redAllianceNumber,
      blueAllianceNumber: proj.blueAllianceNumber,
      titleProbIfRedWins,
      titleProbIfBlueWins,
      swingDelta
    })
  }

  const orderById = new Map<string, number>()
  for (const node of template) {
    orderById.set(node.id, node.order)
  }

  impacts.sort((a, b) => {
    if (b.swingDelta !== a.swingDelta) return b.swingDelta - a.swingDelta
    return (orderById.get(a.matchId) ?? 0) - (orderById.get(b.matchId) ?? 0)
  })

  return impacts
}
