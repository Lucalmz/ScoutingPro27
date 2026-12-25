import type { ScoutingRecord } from '@/types'

/**
 * Parses ISO-8601 UTC strings (`2026-03-15T10:00:00.000Z`) and H2 space-separated timestamps
 * (`2026-03-15 10:00:00.0`) into comparable epoch milliseconds without `'T'` vs `' '` ASCII bugs.
 */
export function parseTimestampMs(raw?: string | null): number {
  if (!raw || typeof raw !== 'string') return 0
  const trimmed = raw.trim()
  if (!trimmed) return 0
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T')
  const parsed = Date.parse(normalized)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Normalizes raw FTC / user tournamentLevel values into canonical buckets:
 * QUALIFICATION, PLAYOFF, PRACTICE, or OTHER.
 */
export function normalizeTournamentLevel(level?: string | null): string {
  const upper = (level || '').trim().toUpperCase()
  if (!upper || upper === 'QUAL' || upper === 'QUALIFICATION') {
    return 'QUALIFICATION'
  }
  if (
    upper === 'PLAYOFF' ||
    upper === 'SEMIFINAL' ||
    upper === 'FINAL' ||
    upper === 'ELIM' ||
    upper === 'ELIMINATION'
  ) {
    return 'PLAYOFF'
  }
  return upper
}

/**
 * Normalizes Playoff series number (>= 0). Non-PLAYOFF levels always return 0.
 */
export function normalizeMatchSeries(series?: unknown, tournamentLevel?: string | null): number {
  if (normalizeTournamentLevel(tournamentLevel) !== 'PLAYOFF') {
    return 0
  }
  const n = Number(series)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

/**
 * Extracts and normalizes tournamentLevel from a ScoutingRecord's rawData.
 * Defaults to 'QUALIFICATION' if not present or corrupted.
 */
export function getRecordTournamentLevel(r: ScoutingRecord): string {
  try {
    if ((r as any)?.tournamentLevel) {
      return normalizeTournamentLevel(String((r as any).tournamentLevel))
    }
    if (!r.rawData) return 'QUALIFICATION'
    const parsed = typeof r.rawData === 'string' ? JSON.parse(r.rawData) : r.rawData
    return normalizeTournamentLevel(parsed.tournamentLevel)
  } catch {
    return 'QUALIFICATION'
  }
}

/**
 * Extracts and normalizes Playoff series index from a ScoutingRecord's rawData (0 if absent/qual).
 */
export function getRecordMatchSeries(r?: Pick<ScoutingRecord, 'rawData'> | null): number {
  if (!r) return 0
  try {
    if ((r as any)?.matchSeries !== undefined || (r as any)?.series !== undefined) {
      return normalizeMatchSeries(
        (r as any).matchSeries ?? (r as any).series,
        getRecordTournamentLevel(r as ScoutingRecord)
      )
    }
    if (!r.rawData) return 0
    const parsed = typeof r.rawData === 'string' ? JSON.parse(r.rawData) : r.rawData
    const level = normalizeTournamentLevel(parsed?.tournamentLevel)
    return normalizeMatchSeries(parsed?.matchSeries ?? parsed?.series, level)
  } catch {
    return 0
  }
}

/**
 * Canonical match composite key `(LEVEL_SERIES_MATCH)`.
 */
export function getMatchCompositeKey(
  matchNumber: number,
  tournamentLevel?: string | null,
  series?: number | null
): string {
  const lvl = normalizeTournamentLevel(tournamentLevel)
  const s = normalizeMatchSeries(series, lvl)
  return `${lvl}_${s}_${Number(matchNumber)}`
}

/**
 * Returns numeric sorting priority for tournament levels:
 * QUALIFICATION (1) -> PLAYOFF (2) -> OTHER (3)
 */
export function getTournamentLevelOrder(lvl?: string | null): number {
  const l = normalizeTournamentLevel(lvl)
  if (l === 'QUALIFICATION') return 1
  if (l === 'PLAYOFF') return 2
  return 3
}

/**
 * Sorts scouting records chronologically by tournament level progression
 * (QUALIFICATION -> PLAYOFF), series ascending, and matchNumber ascending.
 */
export function sortRecordsChronologically(records: ScoutingRecord[]): ScoutingRecord[] {
  return records.slice().sort((a, b) => {
    const diffLevel = getTournamentLevelOrder(getRecordTournamentLevel(a)) - getTournamentLevelOrder(getRecordTournamentLevel(b))
    if (diffLevel !== 0) return diffLevel
    const diffSeries = getRecordMatchSeries(a) - getRecordMatchSeries(b)
    if (diffSeries !== 0) return diffSeries
    return a.matchNumber - b.matchNumber
  })
}

/**
 * Returns match level prefix: 'Q' for qualification, 'P' for playoff.
 */
export function getMatchLevelPrefix(recordOrLevel?: ScoutingRecord | string): 'Q' | 'P' {
  const level = typeof recordOrLevel === 'string'
    ? normalizeTournamentLevel(recordOrLevel)
    : (recordOrLevel ? getRecordTournamentLevel(recordOrLevel) : 'QUALIFICATION')
  return level === 'PLAYOFF' ? 'P' : 'Q'
}

/**
 * Formats concise match badge such as Q1, P2 (legacy no-series), or P1-1 / P14-2 (with Playoff series).
 */
export function formatMatchBadge(input: {
  matchNumber: number
  tournamentLevel?: string | null
  series?: number | null
  matchSeries?: number | null
  rawData?: string | null
}): string {
  const lvl = input.rawData && !input.tournamentLevel
    ? getRecordTournamentLevel(input as ScoutingRecord)
    : normalizeTournamentLevel(input.tournamentLevel)
  if (lvl === 'PRACTICE') {
    return `PR${Number(input.matchNumber)}`
  }
  if (lvl === 'PLAYOFF') {
    const resolvedSeries =
      input.series !== undefined && input.series !== null
        ? normalizeMatchSeries(input.series, lvl)
        : input.matchSeries !== undefined && input.matchSeries !== null
          ? normalizeMatchSeries(input.matchSeries, lvl)
          : input.rawData
            ? getRecordMatchSeries({ rawData: input.rawData })
            : 0
    return resolvedSeries > 0
      ? `P${resolvedSeries}-${Number(input.matchNumber)}`
      : `P${Number(input.matchNumber)}`
  }
  return `Q${Number(input.matchNumber)}`
}

/**
 * Checks if a scout assignment task has been completed by an active record.
 * Matches (scoutId, matchNumber, teamNumber, tournamentLevel, series).
 * If options.matchAnyScout is true, checks whether the assigned team in the match, level & series
 * has been covered by any active record (e.g. teammate covering the assignment).
 */
export function isAssignmentCompleted(
  task: { matchNumber: number; teamNumber: number; tournamentLevel?: string; series?: number },
  scoutId: string,
  records: ScoutingRecord[],
  options?: { matchAnyScout?: boolean }
): boolean {
  const taskLevel = normalizeTournamentLevel(task.tournamentLevel)
  const taskSeries = normalizeMatchSeries(task.series, taskLevel)
  const matchAnyScout = options?.matchAnyScout ?? false
  return records.some((r) => {
    if (r.isDeleted) return false
    if (!matchAnyScout && r.scoutId !== scoutId) {
      return false
    }
    if (Number(r.matchNumber) !== Number(task.matchNumber) || Number(r.teamNumber) !== Number(task.teamNumber)) {
      return false
    }
    const recLevel = getRecordTournamentLevel(r)
    if (recLevel !== taskLevel) return false
    const recSeries = getRecordMatchSeries(r)
    return recSeries === taskSeries
  })
}
