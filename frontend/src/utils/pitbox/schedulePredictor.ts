import type { MatchScheduleItem, OfficialMatch } from '@/types'
import {
  formatMatchBadge,
  getMatchCompositeKey,
  getTournamentLevelOrder,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'

export const SCHEDULED_BREAK_THRESHOLD_MIN = 25
export const MIN_VALID_MATCH_INTERVAL_MIN = 0.8
export const MAX_VALID_MATCH_INTERVAL_MIN = 180
export const MIN_PACE_RATIO = 0.65
export const MAX_PACE_RATIO = 2.25
export const RECENCY_DECAY_FACTOR = 0.85

export type PredictionConfidence = 'high' | 'medium' | 'low' | 'none'

export type IntervalOutlierReason =
  | 'spike_incident'
  | 'short_glitch'
  | 'scheduled_break'

export interface MatchIntervalSample {
  fromKey: string
  toKey: string
  fromBadge: string
  toBadge: string
  matchDelta: number
  scheduledIntervalMin: number | null
  actualIntervalMin: number
  paceRatio: number | null
  excessMin: number
  isOutlier: boolean
  outlierReason: IntervalOutlierReason | null
  weight: number
}

export interface PredictedMatchTiming {
  key: string
  badge: string
  matchNumber: number
  tournamentLevel: string
  series: number
  isPlayed: boolean
  scheduledStartMs: number | null
  actualStartMs: number | null
  predictedStartMs: number | null
  delayMin: number | null
  source: 'actual' | 'predicted_pace' | 'predicted_overdue' | 'scheduled' | 'none'
  incomingOutlier?: MatchIntervalSample | null
}

export interface LevelPaceStats {
  tournamentLevel: string
  hasActualTiming: boolean
  playedCount: number
  unplayedCount: number
  totalIntervalCount: number
  inlierIntervalCount: number
  outlierCount: number
  scheduledIntervalMin: number | null
  robustActualIntervalMin: number | null
  naiveActualIntervalMin: number | null
  paceRatio: number
  efficiencyPct: number | null
  currentDelayMin: number | null
  projectedEndDelayMin: number | null
  projectedFinishMs: number | null
  confidence: PredictionConfidence
  rejectedOutliers: MatchIntervalSample[]
  intervals: MatchIntervalSample[]
}

export interface EventSchedulePrediction {
  activeLevel: string | null
  activeStats: LevelPaceStats | null
  statsByLevel: Record<string, LevelPaceStats>
  matchTimingsByKey: Record<string, PredictedMatchTiming>
  upcomingForecast: PredictedMatchTiming[]
}

interface NormalizedEventMatch {
  key: string
  badge: string
  matchNumber: number
  tournamentLevel: string
  series: number
  isPlayed: boolean
  scheduledStartMs: number | null
  actualStartMs: number | null
}

function parseIsoMs(raw?: string | null): number | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? ms : null
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[mid]!
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function mergeEventMatches(
  officialMatches: OfficialMatch[],
  schedules: MatchScheduleItem[]
): NormalizedEventMatch[] {
  const merged = new Map<string, NormalizedEventMatch>()

  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i]
    if (!s || !s.matchNumber) continue
    const level = normalizeTournamentLevel(s.tournamentLevel)
    const series = normalizeMatchSeries(s.series, level)
    const key = getMatchCompositeKey(s.matchNumber, level, series)
    const isPlayed =
      s.scoreRedFinal !== null &&
      s.scoreRedFinal !== undefined &&
      s.scoreBlueFinal !== null &&
      s.scoreBlueFinal !== undefined
    merged.set(key, {
      key,
      badge: formatMatchBadge({ matchNumber: s.matchNumber, tournamentLevel: level, series }),
      matchNumber: Number(s.matchNumber),
      tournamentLevel: level,
      series,
      isPlayed,
      scheduledStartMs: null,
      actualStartMs: null
    })
  }

  for (let i = 0; i < officialMatches.length; i++) {
    const om = officialMatches[i]
    if (!om || !om.matchNum) continue
    const level = normalizeTournamentLevel(om.tournamentLevel)
    const series = normalizeMatchSeries(om.series, level)
    const key = getMatchCompositeKey(om.matchNum, level, series)
    const isPlayed = om.scores !== null && om.scores !== undefined
    const scheduledStartMs = parseIsoMs(om.startTime)
    const actualStartMs = parseIsoMs(om.actualStartTime)
    merged.set(key, {
      key,
      badge: formatMatchBadge({ matchNumber: om.matchNum, tournamentLevel: level, series }),
      matchNumber: Number(om.matchNum),
      tournamentLevel: level,
      series,
      isPlayed,
      scheduledStartMs,
      actualStartMs
    })
  }

  return Array.from(merged.values()).sort((a, b) => {
    const lvlDiff = getTournamentLevelOrder(a.tournamentLevel) - getTournamentLevelOrder(b.tournamentLevel)
    if (lvlDiff !== 0) return lvlDiff
    const seriesDiff = a.series - b.series
    if (seriesDiff !== 0) return seriesDiff
    return a.matchNumber - b.matchNumber
  })
}

function estimateBaselineScheduledIntervalMin(
  levelMatches: NormalizedEventMatch[],
  fallbackIntervalMin: number
): number | null {
  const gaps: number[] = []
  for (let i = 1; i < levelMatches.length; i++) {
    const prev = levelMatches[i - 1]!
    const curr = levelMatches[i]!
    if (prev.scheduledStartMs === null || curr.scheduledStartMs === null) continue
    const deltaMin = (curr.scheduledStartMs - prev.scheduledStartMs) / 60_000
    if (deltaMin > 0.5 && deltaMin <= SCHEDULED_BREAK_THRESHOLD_MIN) {
      gaps.push(deltaMin)
    }
  }
  if (gaps.length > 0) {
    return median(gaps)
  }
  return fallbackIntervalMin > 0 ? fallbackIntervalMin : null
}

/**
 * Flags anomalous intervals (e.g., field crash / battery acid cleanup / scoring outage)
 * using 50%-breakdown Median + MAD so a sudden huge gap between two matches does NOT
 * corrupt the estimated operating efficiency of normal matches.
 */
function classifyAndWeightIntervals(rawSamples: MatchIntervalSample[]): {
  samples: MatchIntervalSample[]
  cleanSamples: MatchIntervalSample[]
  rejectedOutliers: MatchIntervalSample[]
} {
  const nonBreakIndices: number[] = []
  for (let i = 0; i < rawSamples.length; i++) {
    const s = rawSamples[i]!
    if (s.outlierReason === 'scheduled_break') continue
    if (s.actualIntervalMin < MIN_VALID_MATCH_INTERVAL_MIN) {
      s.isOutlier = true
      s.outlierReason = 'short_glitch'
      continue
    }
    if (s.actualIntervalMin > MAX_VALID_MATCH_INTERVAL_MIN) {
      s.isOutlier = true
      s.outlierReason = 'spike_incident'
      continue
    }
    nonBreakIndices.push(i)
  }

  if (nonBreakIndices.length === 2) {
    const a = rawSamples[nonBreakIndices[0]!]!
    const b = rawSamples[nonBreakIndices[1]!]!
    const shorter = Math.min(a.actualIntervalMin, b.actualIntervalMin)
    const longer = Math.max(a.actualIntervalMin, b.actualIntervalMin)
    if (longer >= shorter * 2.0 && longer - shorter >= 6.0) {
      const target = a.actualIntervalMin > b.actualIntervalMin ? a : b
      target.isOutlier = true
      target.outlierReason = 'spike_incident'
    }
  } else if (nonBreakIndices.length >= 3) {
    const candidates = nonBreakIndices.map((idx) => rawSamples[idx]!)
    const allHaveSched = candidates.every((s) => s.paceRatio !== null && s.paceRatio > 0)
    const metrics = candidates.map((s) => (allHaveSched ? s.paceRatio! : s.actualIntervalMin))
    const actualMins = candidates.map((s) => s.actualIntervalMin)

    const medMetric = median(metrics)
    const medActual = median(actualMins)
    const absDevs = metrics.map((m) => Math.abs(m - medMetric))
    const mad = median(absDevs)
    const floorScale = allHaveSched ? 0.15 : 0.75
    const robustScale = Math.max(mad * 1.4826, 0.12 * medMetric, floorScale)

    const upperThreshold = Math.max(medMetric + 2.6 * robustScale, medMetric * 1.65)
    const lowerThreshold = Math.min(medMetric - 2.6 * robustScale, medMetric * 0.5)

    for (let i = 0; i < candidates.length; i++) {
      const s = candidates[i]!
      const metric = metrics[i]!
      const excessOverMedian = s.actualIntervalMin - medActual
      if (metric > upperThreshold && excessOverMedian >= 3.5) {
        s.isOutlier = true
        s.outlierReason = 'spike_incident'
      } else if (metric < lowerThreshold && medActual - s.actualIntervalMin >= 2.0) {
        s.isOutlier = true
        s.outlierReason = 'short_glitch'
      }
    }
  }

  // Fallback median for excessMin when scheduled interval wasn't present
  const remainingActuals = rawSamples
    .filter((s) => !s.isOutlier)
    .map((s) => s.actualIntervalMin)
  const refMedianActual =
    remainingActuals.length > 0
      ? median(remainingActuals)
      : median(rawSamples.map((s) => s.actualIntervalMin))

  const cleanSamples: MatchIntervalSample[] = []
  const rejectedOutliers: MatchIntervalSample[] = []

  for (let i = 0; i < rawSamples.length; i++) {
    const s = rawSamples[i]!
    if (s.scheduledIntervalMin === null) {
      s.excessMin = Number((s.actualIntervalMin - refMedianActual).toFixed(2))
    }
    if (s.isOutlier) {
      s.weight = 0
      if (s.outlierReason !== 'scheduled_break') {
        rejectedOutliers.push(s)
      }
    } else {
      cleanSamples.push(s)
    }
  }

  // Assign exponential recency weights to clean inliers
  for (let i = 0; i < cleanSamples.length; i++) {
    const age = cleanSamples.length - 1 - i
    cleanSamples[i]!.weight = Number(Math.pow(RECENCY_DECAY_FACTOR, age).toFixed(4))
  }

  return { samples: rawSamples, cleanSamples, rejectedOutliers }
}

function analyzeAndPredictLevel(
  level: string,
  levelMatches: NormalizedEventMatch[],
  nowMs: number,
  fallbackIntervalMin: number
): {
  stats: LevelPaceStats
  timings: PredictedMatchTiming[]
} {
  const scheduledIntervalMin = estimateBaselineScheduledIntervalMin(levelMatches, fallbackIntervalMin)
  const playedIndices: number[] = []
  let unplayedCount = 0
  for (let i = 0; i < levelMatches.length; i++) {
    if (levelMatches[i]!.isPlayed) {
      playedIndices.push(i)
    } else {
      unplayedCount++
    }
  }

  // Collect consecutive played intervals
  const rawSamples: MatchIntervalSample[] = []
  const incomingOutlierByKey = new Map<string, MatchIntervalSample>()

  for (let k = 1; k < playedIndices.length; k++) {
    const prevIdx = playedIndices[k - 1]!
    const currIdx = playedIndices[k]!
    const slotDelta = currIdx - prevIdx
    if (slotDelta <= 0 || slotDelta > 3) continue

    const prev = levelMatches[prevIdx]!
    const curr = levelMatches[currIdx]!
    if (prev.actualStartMs === null || curr.actualStartMs === null) continue
    if (curr.actualStartMs <= prev.actualStartMs) continue

    const totalActualMin = (curr.actualStartMs - prev.actualStartMs) / 60_000
    const actualPerSlotMin = totalActualMin / slotDelta

    let schedPerSlotMin: number | null = null
    let isScheduledBreak = false
    if (prev.scheduledStartMs !== null && curr.scheduledStartMs !== null && curr.scheduledStartMs > prev.scheduledStartMs) {
      const totalSchedMin = (curr.scheduledStartMs - prev.scheduledStartMs) / 60_000
      schedPerSlotMin = totalSchedMin / slotDelta
      if (totalSchedMin > SCHEDULED_BREAK_THRESHOLD_MIN || schedPerSlotMin > 20) {
        isScheduledBreak = true
      }
    }

    const paceRatio =
      schedPerSlotMin !== null && schedPerSlotMin > 0.5
        ? actualPerSlotMin / schedPerSlotMin
        : null
    const excessMin =
      schedPerSlotMin !== null
        ? Number((actualPerSlotMin - schedPerSlotMin).toFixed(2))
        : 0

    rawSamples.push({
      fromKey: prev.key,
      toKey: curr.key,
      fromBadge: prev.badge,
      toBadge: curr.badge,
      matchDelta: slotDelta,
      scheduledIntervalMin: schedPerSlotMin !== null ? Number(schedPerSlotMin.toFixed(2)) : null,
      actualIntervalMin: Number(actualPerSlotMin.toFixed(2)),
      paceRatio: paceRatio !== null ? paceRatio : null,
      excessMin,
      isOutlier: isScheduledBreak,
      outlierReason: isScheduledBreak ? 'scheduled_break' : null,
      weight: 0
    })
  }

  const { samples, cleanSamples, rejectedOutliers } = classifyAndWeightIntervals(rawSamples)
  for (let i = 0; i < rejectedOutliers.length; i++) {
    const out = rejectedOutliers[i]!
    incomingOutlierByKey.set(out.toKey, out)
  }

  const nonBreakSamples = samples.filter((s) => s.outlierReason !== 'scheduled_break')
  const allNonBreakHaveRatio =
    nonBreakSamples.length > 0 &&
    scheduledIntervalMin !== null &&
    scheduledIntervalMin > 0.5 &&
    nonBreakSamples.every((s) => s.paceRatio !== null && s.paceRatio > 0)
  const naiveActualIntervalMin =
    nonBreakSamples.length > 0
      ? Number(
          (
            allNonBreakHaveRatio
              ? scheduledIntervalMin! *
                (nonBreakSamples.reduce((acc, s) => acc + s.paceRatio!, 0) / nonBreakSamples.length)
              : nonBreakSamples.reduce((acc, s) => acc + s.actualIntervalMin, 0) /
                nonBreakSamples.length
          ).toFixed(2)
        )
      : null

  let robustActualIntervalMin: number | null = null
  let paceRatio = 1.0

  if (cleanSamples.length > 0) {
    let wSum = 0
    let actualSum = 0
    let ratioWSum = 0
    let ratioSum = 0
    for (let i = 0; i < cleanSamples.length; i++) {
      const s = cleanSamples[i]!
      const w = s.weight > 0 ? s.weight : 1
      wSum += w
      actualSum += s.actualIntervalMin * w
      if (s.paceRatio !== null && s.paceRatio > 0) {
        ratioWSum += w
        ratioSum += s.paceRatio * w
      }
    }
    robustActualIntervalMin = wSum > 0 ? Number((actualSum / wSum).toFixed(2)) : null
    if (ratioWSum > 0) {
      paceRatio = clamp(ratioSum / ratioWSum, MIN_PACE_RATIO, MAX_PACE_RATIO)
      // Normalize effective match pace to baseline scheduledIntervalMin when slots vary (e.g. 6m Playoff vs 18m Finals timeout)
      if (scheduledIntervalMin !== null && scheduledIntervalMin > 0.5) {
        robustActualIntervalMin = Number((scheduledIntervalMin * paceRatio).toFixed(2))
      }
    } else if (robustActualIntervalMin !== null && scheduledIntervalMin && scheduledIntervalMin > 0.5) {
      paceRatio = clamp(robustActualIntervalMin / scheduledIntervalMin, MIN_PACE_RATIO, MAX_PACE_RATIO)
    }
    // Single interval with extreme spike (>2.2x) shrinks cautiously toward 1.0
    if (nonBreakSamples.length === 1 && cleanSamples.length === 1 && paceRatio > 2.0) {
      paceRatio = clamp(1.0 + (paceRatio - 1.0) * 0.4, MIN_PACE_RATIO, 1.8)
      if (scheduledIntervalMin !== null && scheduledIntervalMin > 0.5) {
        robustActualIntervalMin = Number((scheduledIntervalMin * paceRatio).toFixed(2))
      }
    }
  } else if (scheduledIntervalMin !== null) {
    robustActualIntervalMin = Number(scheduledIntervalMin.toFixed(2))
  }

  const hasActualTiming = levelMatches.some((m) => m.isPlayed && m.actualStartMs !== null)
  const efficiencyPct =
    cleanSamples.length > 0 && (scheduledIntervalMin !== null || cleanSamples.some((s) => s.paceRatio !== null))
      ? Math.round((1 / paceRatio) * 100)
      : null

  let confidence: PredictionConfidence = 'none'
  if (cleanSamples.length >= 5) {
    confidence = 'high'
  } else if (cleanSamples.length >= 2) {
    confidence = 'medium'
  } else if (cleanSamples.length === 1 || hasActualTiming) {
    confidence = 'low'
  }

  // Project upcoming match times
  const timings: PredictedMatchTiming[] = new Array(levelMatches.length)
  const lastPlayedIdx = playedIndices.length > 0 ? playedIndices[playedIndices.length - 1]! : -1
  const lastPlayed = lastPlayedIdx >= 0 ? levelMatches[lastPlayedIdx]! : null
  const firstUnplayedIdx = levelMatches.findIndex((m) => !m.isPlayed)
  const firstUnplayed = firstUnplayedIdx >= 0 ? levelMatches[firstUnplayedIdx]! : null

  const defaultSlotMin = robustActualIntervalMin ?? scheduledIntervalMin ?? fallbackIntervalMin
  const defaultSlotMs = Math.max(60_000, defaultSlotMin * 60_000)

  let currentDelayMin: number | null = null
  if (lastPlayed && lastPlayed.actualStartMs !== null && lastPlayed.scheduledStartMs !== null) {
    currentDelayMin = Math.round((lastPlayed.actualStartMs - lastPlayed.scheduledStartMs) / 60_000)
  }

  // Fill played matches first
  for (let i = 0; i < levelMatches.length; i++) {
    const m = levelMatches[i]!
    if (!m.isPlayed) continue
    const delayMin =
      m.actualStartMs !== null && m.scheduledStartMs !== null
        ? Math.round((m.actualStartMs - m.scheduledStartMs) / 60_000)
        : null
    timings[i] = {
      key: m.key,
      badge: m.badge,
      matchNumber: m.matchNumber,
      tournamentLevel: m.tournamentLevel,
      series: m.series,
      isPlayed: true,
      scheduledStartMs: m.scheduledStartMs,
      actualStartMs: m.actualStartMs,
      predictedStartMs: m.actualStartMs ?? m.scheduledStartMs,
      delayMin,
      source: m.actualStartMs !== null ? 'actual' : m.scheduledStartMs !== null ? 'scheduled' : 'none',
      incomingOutlier: incomingOutlierByKey.get(m.key) ?? null
    }
  }

  // Determine whether we have live overdue even without actualStartTime
  let overdueShiftMs = 0
  let hasLiveOverdue = false
  if (lastPlayed && lastPlayed.actualStartMs === null && firstUnplayed && firstUnplayed.scheduledStartMs !== null) {
    if (nowMs > firstUnplayed.scheduledStartMs) {
      overdueShiftMs = nowMs - firstUnplayed.scheduledStartMs
      hasLiveOverdue = true
      currentDelayMin = Math.round(overdueShiftMs / 60_000)
      if (confidence === 'none') confidence = 'low'
    }
  } else if (!lastPlayed && firstUnplayed && firstUnplayed.scheduledStartMs !== null && nowMs > firstUnplayed.scheduledStartMs) {
    overdueShiftMs = nowMs - firstUnplayed.scheduledStartMs
    hasLiveOverdue = true
    currentDelayMin = Math.round(overdueShiftMs / 60_000)
    if (confidence === 'none') confidence = 'low'
  }

  // Walk unplayed matches chronologically from anchor
  let prevUnplayedMatch: NormalizedEventMatch | null = null
  let prevUnplayedPredMs: number | null = null

  for (let i = 0; i < levelMatches.length; i++) {
    const m = levelMatches[i]!
    if (m.isPlayed) continue

    let predMs: number | null = null
    let source: PredictedMatchTiming['source'] = 'none'

    if (lastPlayed && lastPlayed.actualStartMs !== null) {
      if (prevUnplayedMatch === null || prevUnplayedPredMs === null) {
        // First unplayed match anchored from latest played actualStartMs
        if (i < lastPlayedIdx) {
          // Skipped/deferred match ahead of latestPlayed -> cannot happen in the past
          const baseMs =
            m.scheduledStartMs !== null && lastPlayed.scheduledStartMs !== null
              ? m.scheduledStartMs + (lastPlayed.actualStartMs - lastPlayed.scheduledStartMs)
              : lastPlayed.actualStartMs + defaultSlotMs
          predMs = Math.max(baseMs, nowMs)
        } else if (m.scheduledStartMs !== null && lastPlayed.scheduledStartMs !== null) {
          const rawSchedGapMs = Math.max(0, m.scheduledStartMs - lastPlayed.scheduledStartMs)
          let expectedMs: number
          if (rawSchedGapMs > SCHEDULED_BREAK_THRESHOLD_MIN * 60_000) {
            expectedMs = Math.max(
              m.scheduledStartMs,
              lastPlayed.actualStartMs + SCHEDULED_BREAK_THRESHOLD_MIN * 60_000
            )
          } else {
            expectedMs = lastPlayed.actualStartMs + rawSchedGapMs * paceRatio
          }
          predMs = Math.max(expectedMs, nowMs)
        } else {
          const slotGap = Math.max(1, i - lastPlayedIdx)
          predMs = Math.max(lastPlayed.actualStartMs + slotGap * defaultSlotMs, nowMs)
        }
        source = 'predicted_pace'

        // Update currentDelayMin if live clock already ran past expected start of next match
        if (m.scheduledStartMs !== null && predMs > m.scheduledStartMs) {
          const liveDeltaMin = Math.round((predMs - m.scheduledStartMs) / 60_000)
          if (currentDelayMin === null || nowMs >= m.scheduledStartMs + (currentDelayMin * 60_000)) {
            currentDelayMin = Math.max(currentDelayMin ?? liveDeltaMin, liveDeltaMin)
          }
        }
      } else {
        // Subsequent unplayed match chained from previous predicted match
        if (m.scheduledStartMs !== null && prevUnplayedMatch.scheduledStartMs !== null && m.scheduledStartMs > prevUnplayedMatch.scheduledStartMs) {
          const schedGapMs = m.scheduledStartMs - prevUnplayedMatch.scheduledStartMs
          if (schedGapMs > SCHEDULED_BREAK_THRESHOLD_MIN * 60_000) {
            predMs = Math.max(
              m.scheduledStartMs,
              prevUnplayedPredMs + SCHEDULED_BREAK_THRESHOLD_MIN * 60_000
            )
          } else {
            predMs = prevUnplayedPredMs + schedGapMs * paceRatio
          }
        } else {
          predMs = prevUnplayedPredMs + defaultSlotMs
        }
        source = 'predicted_pace'
      }
    } else if (hasLiveOverdue) {
      if (m.scheduledStartMs !== null) {
        predMs = m.scheduledStartMs + overdueShiftMs
        if (prevUnplayedPredMs !== null && predMs < prevUnplayedPredMs) {
          predMs = prevUnplayedPredMs + defaultSlotMs
        }
        source = 'predicted_overdue'
      } else if (prevUnplayedPredMs !== null) {
        predMs = prevUnplayedPredMs + defaultSlotMs
        source = 'predicted_overdue'
      }
    } else if (m.scheduledStartMs !== null) {
      predMs = m.scheduledStartMs
      source = 'scheduled'
    }

    if (predMs !== null) {
      predMs = Math.round(predMs)
      prevUnplayedMatch = m
      prevUnplayedPredMs = predMs
    }

    const delayMin =
      predMs !== null && m.scheduledStartMs !== null
        ? Math.round((predMs - m.scheduledStartMs) / 60_000)
        : null

    timings[i] = {
      key: m.key,
      badge: m.badge,
      matchNumber: m.matchNumber,
      tournamentLevel: m.tournamentLevel,
      series: m.series,
      isPlayed: false,
      scheduledStartMs: m.scheduledStartMs,
      actualStartMs: null,
      predictedStartMs: predMs,
      delayMin,
      source,
      incomingOutlier: null
    }
  }

  const lastTiming = timings.length > 0 ? timings[timings.length - 1]! : null
  const projectedFinishMs = lastTiming ? lastTiming.predictedStartMs : null
  const projectedEndDelayMin =
    lastTiming && lastTiming.delayMin !== null ? lastTiming.delayMin : currentDelayMin

  return {
    stats: {
      tournamentLevel: level,
      hasActualTiming,
      playedCount: playedIndices.length,
      unplayedCount,
      totalIntervalCount: nonBreakSamples.length,
      inlierIntervalCount: cleanSamples.length,
      outlierCount: rejectedOutliers.length,
      scheduledIntervalMin: scheduledIntervalMin !== null ? Number(scheduledIntervalMin.toFixed(2)) : null,
      robustActualIntervalMin,
      naiveActualIntervalMin,
      paceRatio: Number(paceRatio.toFixed(3)),
      efficiencyPct,
      currentDelayMin,
      projectedEndDelayMin,
      projectedFinishMs,
      confidence,
      rejectedOutliers,
      intervals: samples
    },
    timings
  }
}

export function predictEventSchedule(params: {
  officialMatches: OfficialMatch[]
  schedules?: MatchScheduleItem[]
  nowMs: number
  fallbackIntervalMin?: number
}): EventSchedulePrediction {
  const { officialMatches, schedules = [], nowMs, fallbackIntervalMin = 7 } = params
  const all = mergeEventMatches(officialMatches, schedules)
  if (all.length === 0) {
    return {
      activeLevel: null,
      activeStats: null,
      statsByLevel: {},
      matchTimingsByKey: {},
      upcomingForecast: []
    }
  }

  const byLevel = new Map<string, NormalizedEventMatch[]>()
  for (let i = 0; i < all.length; i++) {
    const m = all[i]!
    const bucket = byLevel.get(m.tournamentLevel)
    if (bucket) {
      bucket.push(m)
    } else {
      byLevel.set(m.tournamentLevel, [m])
    }
  }

  const statsByLevel: Record<string, LevelPaceStats> = {}
  const matchTimingsByKey: Record<string, PredictedMatchTiming> = {}
  const upcomingForecast: PredictedMatchTiming[] = []

  const levels = Array.from(byLevel.keys()).sort(
    (a, b) => getTournamentLevelOrder(a) - getTournamentLevelOrder(b)
  )

  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i]!
    const { stats, timings } = analyzeAndPredictLevel(lvl, byLevel.get(lvl)!, nowMs, fallbackIntervalMin)
    statsByLevel[lvl] = stats
    for (let j = 0; j < timings.length; j++) {
      const t = timings[j]!
      matchTimingsByKey[t.key] = t
      if (!t.isPlayed) {
        upcomingForecast.push(t)
      }
    }
  }

  // Active level: first level that still has unplayed matches, else the latest level with matches
  let activeLevel: string | null = null
  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i]!
    const st = statsByLevel[lvl]!
    if (st.unplayedCount > 0) {
      activeLevel = lvl
      break
    }
  }
  if (!activeLevel && levels.length > 0) {
    activeLevel = levels[levels.length - 1]!
  }

  return {
    activeLevel,
    activeStats: activeLevel ? statsByLevel[activeLevel] ?? null : null,
    statsByLevel,
    matchTimingsByKey,
    upcomingForecast
  }
}
