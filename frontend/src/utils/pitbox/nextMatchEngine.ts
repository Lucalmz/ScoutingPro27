import type { MatchScheduleItem, OfficialMatch } from '@/types'
import type { BatteryAsset, PitOpsState } from '@/types/pitBox'
import {
  formatMatchBadge,
  getMatchCompositeKey,
  getTournamentLevelOrder,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { diagnoseBattery } from './batteryEngine'
import { predictEventSchedule, type EventSchedulePrediction } from './schedulePredictor'

export const QUEUEING_THRESHOLD_MS = 8 * 60_000
export const SWAP_WARNING_THRESHOLD_MS = 20 * 60_000

export type MatchPrepPhase = 'idle' | 'charging_window' | 'prep_warn' | 'queueing'
export type CountdownTimeSource = 'manual_timer' | 'auto_predicted' | 'official_time' | 'manual_pace' | 'none'

export interface TimelineMatchEntry {
  key: string
  badge: string
  matchNumber: number
  tournamentLevel: string
  series: number
  description: string | null
  startTime: string | null
  startTimeMs: number | null
  actualStartTime: string | null
  actualStartTimeMs: number | null
  isPlayed: boolean
  ourAlliance: 'red' | 'blue'
  redTeams: number[]
  blueTeams: number[]
  redScore: number | null
  blueScore: number | null
}

export interface TeamMatchTimeline {
  allMatches: TimelineMatchEntry[]
  playedMatches: TimelineMatchEntry[]
  upcomingMatches: TimelineMatchEntry[]
  nextMatch: TimelineMatchEntry | null
  onDeckMatch: TimelineMatchEntry | null
  playedMatchBadges: Set<string>
}

export interface NextMatchCountdownStatus {
  phase: MatchPrepPhase
  source: CountdownTimeSource
  effectiveStartMs: number | null
  remainingMs: number | null
  suggestedDelayMin: number | null
  needsBatterySwapWarning: boolean
  swapWarningReasonKey: string | null
  formattedCountdown: string
  prediction: EventSchedulePrediction
}

export function resolveTargetTeamNumber(
  opsState: Pick<PitOpsState, 'targetTeamNumber'>,
  eventId: string,
  aiMyTeamMap?: Record<string, number | null | undefined>
): number | null {
  if (opsState.targetTeamNumber > 0) {
    return opsState.targetTeamNumber
  }
  const fromAi = eventId && aiMyTeamMap ? aiMyTeamMap[eventId] : null
  if (typeof fromAi === 'number' && Number.isFinite(fromAi) && fromAi > 0) {
    return Math.floor(fromAi)
  }
  return null
}

export function parseStartTimeMs(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? ms : null
}

function sortEntriesChronologically(a: TimelineMatchEntry, b: TimelineMatchEntry): number {
  const lvlDiff = getTournamentLevelOrder(a.tournamentLevel) - getTournamentLevelOrder(b.tournamentLevel)
  if (lvlDiff !== 0) return lvlDiff
  const seriesDiff = a.series - b.series
  if (seriesDiff !== 0) return seriesDiff
  return a.matchNumber - b.matchNumber
}

function getOfficialRedBlue(match: OfficialMatch): { redTeams: number[]; blueTeams: number[] } {
  const redTeams: number[] = []
  const blueTeams: number[] = []
  const teams = Array.isArray(match.teams) ? match.teams : []
  for (let i = 0; i < teams.length; i++) {
    const t = teams[i]!
    if (!t || !t.teamNumber || t.onField === false) continue
    if (String(t.alliance || '').toLowerCase() === 'red') {
      redTeams.push(Number(t.teamNumber))
    } else if (String(t.alliance || '').toLowerCase() === 'blue') {
      blueTeams.push(Number(t.teamNumber))
    }
  }
  // Fallback if all entries had onField === false
  if (redTeams.length === 0 && blueTeams.length === 0) {
    for (let i = 0; i < teams.length; i++) {
      const t = teams[i]!
      if (!t || !t.teamNumber) continue
      if (String(t.alliance || '').toLowerCase() === 'red') {
        redTeams.push(Number(t.teamNumber))
      } else if (String(t.alliance || '').toLowerCase() === 'blue') {
        blueTeams.push(Number(t.teamNumber))
      }
    }
  }
  return { redTeams, blueTeams }
}

export function buildTeamMatchTimeline(
  teamNumber: number | null,
  officialMatches: OfficialMatch[],
  schedules: MatchScheduleItem[]
): TeamMatchTimeline {
  const merged = new Map<string, TimelineMatchEntry>()
  const target = teamNumber && teamNumber > 0 ? Number(teamNumber) : 0

  // 1. Seed from local schedules first
  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i]
    if (!s || !s.matchNumber) continue
    const level = normalizeTournamentLevel(s.tournamentLevel)
    const series = normalizeMatchSeries(s.series, level)
    const key = getMatchCompositeKey(s.matchNumber, level, series)
    const redTeams = [s.red1, s.red2].filter((n) => Number(n) > 0)
    const blueTeams = [s.blue1, s.blue2].filter((n) => Number(n) > 0)
    const isPlayed =
      s.scoreRedFinal !== null &&
      s.scoreRedFinal !== undefined &&
      s.scoreBlueFinal !== null &&
      s.scoreBlueFinal !== undefined
    const ourAlliance: 'red' | 'blue' = target && blueTeams.includes(target) ? 'blue' : 'red'

    if (target && !redTeams.includes(target) && !blueTeams.includes(target)) {
      continue
    }

    merged.set(key, {
      key,
      badge: formatMatchBadge({ matchNumber: s.matchNumber, tournamentLevel: level, series }),
      matchNumber: Number(s.matchNumber),
      tournamentLevel: level,
      series,
      description: s.description ?? null,
      startTime: null,
      startTimeMs: null,
      actualStartTime: null,
      actualStartTimeMs: null,
      isPlayed,
      ourAlliance,
      redTeams,
      blueTeams,
      redScore: isPlayed ? Number(s.scoreRedFinal) : null,
      blueScore: isPlayed ? Number(s.scoreBlueFinal) : null
    })
  }

  // 2. Overlay authoritative OfficialMatch entries (strict CONTRACT §11: scores === null means unplayed)
  for (let i = 0; i < officialMatches.length; i++) {
    const om = officialMatches[i]
    if (!om || !om.matchNum) continue
    const level = normalizeTournamentLevel(om.tournamentLevel)
    const series = normalizeMatchSeries(om.series, level)
    const key = getMatchCompositeKey(om.matchNum, level, series)
    const { redTeams, blueTeams } = getOfficialRedBlue(om)

    if (target && !redTeams.includes(target) && !blueTeams.includes(target)) {
      continue
    }

    const isPlayed = om.scores !== null && om.scores !== undefined
    const ourAlliance: 'red' | 'blue' = target && blueTeams.includes(target) ? 'blue' : 'red'
    const startTime = om.startTime ?? null
    const startTimeMs = parseStartTimeMs(startTime)
    const actualStartTime = om.actualStartTime ?? null
    const actualStartTimeMs = parseStartTimeMs(actualStartTime)

    const existing = merged.get(key)
    merged.set(key, {
      key,
      badge: formatMatchBadge({ matchNumber: om.matchNum, tournamentLevel: level, series }),
      matchNumber: Number(om.matchNum),
      tournamentLevel: level,
      series,
      description: om.description ?? existing?.description ?? null,
      startTime,
      startTimeMs,
      actualStartTime,
      actualStartTimeMs,
      isPlayed,
      ourAlliance,
      redTeams: redTeams.length > 0 ? redTeams : existing?.redTeams ?? [],
      blueTeams: blueTeams.length > 0 ? blueTeams : existing?.blueTeams ?? [],
      redScore: isPlayed ? Number(om.scores!.red.finalScore ?? om.scores!.red.totalPointsNp) : null,
      blueScore: isPlayed ? Number(om.scores!.blue.finalScore ?? om.scores!.blue.totalPointsNp) : null
    })
  }

  if (!target) {
    return {
      allMatches: [],
      playedMatches: [],
      upcomingMatches: [],
      nextMatch: null,
      onDeckMatch: null,
      playedMatchBadges: new Set<string>()
    }
  }

  const allMatches = Array.from(merged.values()).sort(sortEntriesChronologically)
  const playedMatches = allMatches.filter((m) => m.isPlayed)
  const upcomingMatches = allMatches.filter((m) => !m.isPlayed)
  const playedMatchBadges = new Set(playedMatches.map((m) => m.badge))

  return {
    allMatches,
    playedMatches,
    upcomingMatches,
    nextMatch: upcomingMatches[0] ?? null,
    onDeckMatch: upcomingMatches[1] ?? null,
    playedMatchBadges
  }
}

export function formatCountdownDuration(remainingMs: number | null): string {
  if (remainingMs === null || !Number.isFinite(remainingMs)) return '--:--'
  const negative = remainingMs < 0
  const totalSec = Math.floor(Math.abs(remainingMs) / 1000)
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const sign = negative ? '-' : ''
  if (hrs > 0) {
    return `${sign}${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${sign}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function computeNextMatchStatus(params: {
  nowMs: number
  timeline: TeamMatchTimeline
  opsState: PitOpsState
  activeInRobotBattery: BatteryAsset | null
  brokenMatchKeys?: Set<string>
  allEventOfficialMatches?: OfficialMatch[]
  allEventSchedules?: MatchScheduleItem[]
}): NextMatchCountdownStatus {
  const {
    nowMs,
    timeline,
    opsState,
    activeInRobotBattery,
    brokenMatchKeys,
    allEventOfficialMatches,
    allEventSchedules
  } = params
  const nextMatch = timeline.nextMatch

  const officialSource: OfficialMatch[] =
    allEventOfficialMatches && allEventOfficialMatches.length > 0
      ? allEventOfficialMatches
      : timeline.allMatches.map((m) => ({
          matchNum: m.matchNumber,
          tournamentLevel: m.tournamentLevel,
          series: m.series,
          description: m.description,
          startTime: m.startTime,
          actualStartTime: m.actualStartTime,
          scores: m.isPlayed
            ? {
                red: { penaltyPointsCommitted: 0, totalPointsNp: m.redScore ?? 0, finalScore: m.redScore ?? 0 },
                blue: { penaltyPointsCommitted: 0, totalPointsNp: m.blueScore ?? 0, finalScore: m.blueScore ?? 0 }
              }
            : null,
          teams: []
        }))

  const prediction = predictEventSchedule({
    officialMatches: officialSource,
    schedules: allEventSchedules,
    nowMs,
    fallbackIntervalMin: opsState.avgMatchIntervalMin || 7
  })

  // Compute suggested delay hint from actualStartTime or latest played official match
  let suggestedDelayMin: number | null = prediction.activeStats?.currentDelayMin ?? null
  const officialPool = allEventOfficialMatches && allEventOfficialMatches.length > 0 ? allEventOfficialMatches : []
  let latestPlayedMs: number | null = null
  for (let i = 0; i < officialPool.length; i++) {
    const om = officialPool[i]
    if (!om || om.scores === null) continue
    const ms = parseStartTimeMs(om.actualStartTime ?? om.startTime)
    if (ms !== null && (latestPlayedMs === null || ms > latestPlayedMs)) {
      latestPlayedMs = ms
    }
  }
  if (latestPlayedMs === null && timeline.playedMatches.length > 0) {
    for (let i = timeline.playedMatches.length - 1; i >= 0; i--) {
      const pm = timeline.playedMatches[i]!
      const pmMs = pm.actualStartTimeMs ?? pm.startTimeMs
      if (pmMs !== null) {
        latestPlayedMs = pmMs
        break
      }
    }
  }
  if (suggestedDelayMin === null && latestPlayedMs !== null && nowMs > latestPlayedMs) {
    const diffMin = Math.round((nowMs - latestPlayedMs) / 60_000)
    if (diffMin >= 1 && diffMin <= 180) {
      suggestedDelayMin = diffMin
    }
  }

  let source: CountdownTimeSource = 'none'
  let effectiveStartMs: number | null = null
  const autoPredict = opsState.autoPredictEnabled !== false
  const nextPred = nextMatch ? prediction.matchTimingsByKey[nextMatch.key] : undefined

  if (opsState.manualTargetEpochMs > 0) {
    source = 'manual_timer'
    effectiveStartMs = opsState.manualTargetEpochMs
  } else if (
    autoPredict &&
    nextPred &&
    nextPred.predictedStartMs !== null &&
    (nextPred.source === 'predicted_pace' || nextPred.source === 'predicted_overdue')
  ) {
    source = 'auto_predicted'
    effectiveStartMs = nextPred.predictedStartMs + opsState.delayOffsetMin * 60_000
  } else if (nextMatch && nextMatch.startTimeMs !== null) {
    source = 'official_time'
    effectiveStartMs = nextMatch.startTimeMs + opsState.delayOffsetMin * 60_000
  } else if (
    nextMatch &&
    opsState.manualCurrentMatchNum > 0 &&
    opsState.avgMatchIntervalMin > 0 &&
    nextMatch.matchNumber >= opsState.manualCurrentMatchNum
  ) {
    source = 'manual_pace'
    const deltaMatches = Math.max(0, nextMatch.matchNumber - opsState.manualCurrentMatchNum)
    effectiveStartMs =
      nowMs + deltaMatches * opsState.avgMatchIntervalMin * 60_000 + opsState.delayOffsetMin * 60_000
  }

  const remainingMs = effectiveStartMs !== null ? effectiveStartMs - nowMs : null

  let phase: MatchPrepPhase = 'idle'
  if (remainingMs !== null) {
    if (remainingMs < QUEUEING_THRESHOLD_MS) {
      phase = 'queueing'
    } else if (remainingMs < SWAP_WARNING_THRESHOLD_MS) {
      phase = 'prep_warn'
    } else {
      phase = 'charging_window'
    }
  }

  // Battery swap warning check when match is < 20 min away
  let needsBatterySwapWarning = false
  let swapWarningReasonKey: string | null = null
  if (remainingMs !== null && remainingMs < SWAP_WARNING_THRESHOLD_MS) {
    if (!activeInRobotBattery) {
      needsBatterySwapWarning = true
      swapWarningReasonKey = 'pitbox.warn_no_in_robot_battery'
    } else {
      const diag = diagnoseBattery(activeInRobotBattery, nowMs, brokenMatchKeys)
      if (diag.verdict === 'FALSE_CHARGE') {
        needsBatterySwapWarning = true
        swapWarningReasonKey = 'pitbox.warn_battery_false_charge'
      } else if (diag.healthGrade === 'WARN') {
        needsBatterySwapWarning = true
        swapWarningReasonKey = 'pitbox.warn_battery_health'
      } else if (
        activeInRobotBattery.lastMatchKey &&
        timeline.playedMatchBadges.has(activeInRobotBattery.lastMatchKey)
      ) {
        needsBatterySwapWarning = true
        swapWarningReasonKey = 'pitbox.warn_battery_not_swapped'
      } else if (
        latestPlayedMs !== null &&
        activeInRobotBattery.statusChangedAt > 0 &&
        latestPlayedMs > activeInRobotBattery.statusChangedAt
      ) {
        needsBatterySwapWarning = true
        swapWarningReasonKey = 'pitbox.warn_battery_not_swapped'
      }
    }
  }

  return {
    phase,
    source,
    effectiveStartMs,
    remainingMs,
    suggestedDelayMin,
    needsBatterySwapWarning,
    swapWarningReasonKey,
    formattedCountdown: formatCountdownDuration(remainingMs),
    prediction
  }
}

export { predictEventSchedule, type EventSchedulePrediction, type LevelPaceStats, type MatchIntervalSample, type PredictedMatchTiming } from './schedulePredictor'
