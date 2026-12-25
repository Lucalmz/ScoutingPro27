import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { fetchFtcAlliances, fetchFtcMatches, fetchFtcTeams, isStaticCloudHost } from '@/services/api'
import { useEventStore } from '@/stores/events'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import type { OfficialAlliance, OfficialMatch } from '@/types'
import type {
  AllianceSize,
  BracketSize,
  MatchProjection,
  OfficialPlayoffMatchSync,
  OfficialPlayoffScheduleHint,
  PlayoffAlliance,
  PlayoffBracketNode,
  PlayoffPackageFile,
  PlayoffScenario,
  PlayoffSimulationSummary,
  PlayoffSyncStatus,
  PlayoffViewMode,
  SwingMatchImpact,
  TeamStrength
} from '@/types/playoff'
import { getPlayoffBracketTemplate } from '@/utils/analytics/playoffBracketTemplates'
import {
  buildTeamStrengthMap,
  evaluateAllianceStrength,
  extractOfficialAllianceTeamNumber,
  getActivePair,
  getBracketChampion,
  getDownstreamMatchIds,
  getRosterTeams,
  inferPlayoffFormatFromOfficialData,
  inferProvisionalAlliancesFromMatches,
  matchOfficialPlayoffResults,
  matchOfficialPlayoffSchedules,
  pruneStaleOverrides,
  resolveProjectedBracket
} from '@/utils/analytics/playoffEngine'
import {
  runPlayoffSimulationAsync,
  terminatePlayoffWorker
} from '@/utils/analytics/playoffAsyncRunner'
import {
  formatDateTag,
  sanitizeFileSegment,
  triggerFileDownload
} from '@/utils/offlineSync'
import { normalizeMatchSeries, normalizeTournamentLevel } from '@/utils/tournament'

export const PLAYOFF_STORAGE_PREFIX = 'sp27_playoff_v1_'
export const PLAYOFF_PACKAGE_FORMAT = 'SCOUTING_PRO_27_PLAYOFF' as const
export const PLAYOFF_PACKAGE_VERSION = 1 as const

const VALID_BRACKET_SIZES: readonly BracketSize[] = [4, 6, 8]
const VALID_ALLIANCE_SIZES: readonly AllianceSize[] = [2, 3]
const VALID_VIEW_MODES: readonly PlayoffViewMode[] = ['bracket', 'matrix', 'schedule', 'path']

export interface PersistedPlayoffState {
  bracketSize: BracketSize
  allianceSize: AllianceSize
  alliances: PlayoffAlliance[]
  overrides: Record<string, 'red' | 'blue'>
  scenarios: PlayoffScenario[]
  lastOfficialSnapshot: OfficialMatch[]
  lastOfficialAlliances: OfficialAlliance[]
  lastOfficialTeamCount: number | null
  lastOfficialSyncAt: string | null
  cachedOfficialSnapshot: OfficialMatch[]
  cachedOfficialAlliances: OfficialAlliance[]
  cachedOfficialTeamCount: number | null
  cachedOfficialSyncAt: string | null
  hasCachedUpdate: boolean
  wasOfflineOrFailed: boolean
  viewMode: PlayoffViewMode
  highlightedAlliance: number | null
}

interface OfficialBundle {
  matches: OfficialMatch[]
  alliances: OfficialAlliance[]
  teamCount: number | null
  syncedAt: string | null
}

export interface PlayoffSyncResult {
  status: PlayoffSyncStatus
  matchesCount: number
  error: string | null
}

export interface PlayoffExportResult {
  filename: string
  packageData: PlayoffPackageFile
  json: string
}

export interface PlayoffImportResult {
  mode: 'replace' | 'as_scenario'
  scenario?: PlayoffScenario
}

function getStorageKey(eventId: string): string {
  return `${PLAYOFF_STORAGE_PREFIX}${eventId}`
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function normalizeTeamSlot(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const intVal = Math.floor(value)
  return intVal > 0 && intVal === value ? intVal : null
}

function normalizeStarterIndices(
  raw: unknown,
  allianceSize: AllianceSize
): [number, number] | undefined {
  if (allianceSize !== 3) return undefined
  if (Array.isArray(raw) && raw.length === 2) {
    const a = raw[0]
    const b = raw[1]
    if (
      typeof a === 'number' &&
      typeof b === 'number' &&
      Number.isInteger(a) &&
      Number.isInteger(b) &&
      a >= 0 &&
      a < 3 &&
      b >= 0 &&
      b < 3 &&
      a !== b
    ) {
      return [a, b]
    }
  }
  return [0, 1]
}

/**
 * Creates completely empty alliances with zero auto-picking or auto-seeding.
 */
function createEmptyAlliances(
  bracketSize: BracketSize,
  allianceSize: AllianceSize
): PlayoffAlliance[] {
  return Array.from({ length: bracketSize }, (_, idx) => {
    const base: PlayoffAlliance = {
      number: idx + 1,
      teams: Array.from({ length: allianceSize }, () => null)
    }
    if (allianceSize === 3) {
      base.starterIndices = [0, 1]
    }
    return base
  })
}

function normalizeAlliances(
  raw: unknown,
  bracketSize: BracketSize,
  allianceSize: AllianceSize
): PlayoffAlliance[] {
  const empty = createEmptyAlliances(bracketSize, allianceSize)
  if (!Array.isArray(raw)) return empty

  const byNumber = new Map<number, unknown>()
  for (const item of raw) {
    if (isPlainObject(item) && typeof item.number === 'number' && Number.isInteger(item.number)) {
      if (item.number >= 1 && item.number <= bracketSize && !byNumber.has(item.number)) {
        byNumber.set(item.number, item)
      }
    }
  }

  return empty.map((fallbackAlliance) => {
    const src = byNumber.get(fallbackAlliance.number)
    if (!isPlainObject(src)) return fallbackAlliance
    const rawTeams = Array.isArray(src.teams) ? src.teams : []
    const teams: (number | null)[] = Array.from({ length: allianceSize }, (_, slotIdx) =>
      normalizeTeamSlot(rawTeams[slotIdx])
    )
    const starterIndices = normalizeStarterIndices(src.starterIndices, allianceSize)
    return starterIndices
      ? { number: fallbackAlliance.number, teams, starterIndices }
      : { number: fallbackAlliance.number, teams }
  })
}

function cloneAlliances(alliances: PlayoffAlliance[]): PlayoffAlliance[] {
  return alliances.map((a) => ({
    number: a.number,
    teams: a.teams.slice(),
    ...(a.starterIndices ? { starterIndices: [a.starterIndices[0], a.starterIndices[1]] as [number, number] } : {})
  }))
}

function cloneOfficialMatches(matches: OfficialMatch[]): OfficialMatch[] {
  return matches.map((m) => ({
    ...m,
    scores: m.scores
      ? {
          red: { ...m.scores.red },
          blue: { ...m.scores.blue }
        }
      : null,
    teams: Array.isArray(m.teams) ? m.teams.map((t) => ({ ...t })) : []
  }))
}

function sanitizeOfficialAlliances(raw: unknown): OfficialAlliance[] {
  if (!Array.isArray(raw)) return []
  const out: OfficialAlliance[] = []
  const seenNumbers = new Set<number>()
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const num = typeof item.number === 'number' && Number.isInteger(item.number) ? item.number : 0
    if (num < 1 || num > 16 || seenNumbers.has(num)) continue
    const captain = extractOfficialAllianceTeamNumber(item.captain as any)
    const round1 = extractOfficialAllianceTeamNumber(item.round1 as any)
    if (captain === null && round1 === null) continue
    seenNumbers.add(num)
    const round2 = extractOfficialAllianceTeamNumber(item.round2 as any)
    const round3 = extractOfficialAllianceTeamNumber(item.round3 as any)
    const backup = extractOfficialAllianceTeamNumber(item.backup as any)
    out.push({
      number: num,
      captain: captain ?? 0,
      round1: round1 ?? 0,
      ...(round2 !== null ? { round2 } : {}),
      ...(round3 !== null ? { round3 } : {}),
      ...(backup !== null ? { backup } : {}),
      ...(typeof item.name === 'string' ? { name: item.name } : {})
    })
  }
  return out.sort((a, b) => a.number - b.number)
}

function cloneOfficialAlliances(alliances: OfficialAlliance[]): OfficialAlliance[] {
  return sanitizeOfficialAlliances(alliances)
}

function normalizeTeamCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const intVal = Math.floor(value)
  return intVal > 0 ? intVal : null
}

function computeOfficialBundleSignature(
  matches: OfficialMatch[],
  alliances: OfficialAlliance[],
  teamCount: number | null
): string {
  const mPart = matches
    .slice()
    .sort((a, b) => {
      const sA = normalizeMatchSeries(a.series, 'PLAYOFF')
      const sB = normalizeMatchSeries(b.series, 'PLAYOFF')
      if (sA !== sB) return sA - sB
      return (a.matchNum ?? 0) - (b.matchNum ?? 0)
    })
    .map((m) => {
      const rScore = m.scores?.red ? (m.scores.red.finalScore ?? m.scores.red.totalPointsNp ?? '') : ''
      const bScore = m.scores?.blue ? (m.scores.blue.finalScore ?? m.scores.blue.totalPointsNp ?? '') : ''
      const teamsSig = (m.teams || []).map((t) => `${t.alliance}:${t.teamNumber}:${t.onField !== false ? 1 : 0}`).join(',')
      return `${normalizeMatchSeries(m.series, 'PLAYOFF')}-${m.matchNum}:${rScore}-${bScore}:${teamsSig}`
    })
    .join('|')
  const aPart = sanitizeOfficialAlliances(alliances)
    .map((a) => `${a.number}:${a.captain},${a.round1},${a.round2 ?? ''},${a.round3 ?? ''},${a.backup ?? ''}`)
    .join('|')
  return `${teamCount ?? 0}::${aPart}::${mPart}`
}

function sanitizeOverrides(raw: unknown): Record<string, 'red' | 'blue'> {
  const out: Record<string, 'red' | 'blue'> = {}
  if (!isPlainObject(raw)) return out
  for (const [key, val] of Object.entries(raw)) {
    if (key.trim() && (val === 'red' || val === 'blue')) {
      out[key] = val
    }
  }
  return out
}

function sanitizeScenarios(raw: unknown): PlayoffScenario[] {
  if (!Array.isArray(raw)) return []
  const out: PlayoffScenario[] = []
  for (const item of raw) {
    if (!isPlainObject(item)) continue
    const bSize = VALID_BRACKET_SIZES.includes(item.bracketSize as BracketSize)
      ? (item.bracketSize as BracketSize)
      : null
    const aSize = VALID_ALLIANCE_SIZES.includes(item.allianceSize as AllianceSize)
      ? (item.allianceSize as AllianceSize)
      : null
    if (typeof item.id !== 'string' || !item.id.trim()) continue
    if (typeof item.name !== 'string' || !item.name.trim()) continue
    if (!bSize || !aSize) continue
    out.push({
      id: item.id,
      name: item.name,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      bracketSize: bSize,
      allianceSize: aSize,
      alliances: normalizeAlliances(item.alliances, bSize, aSize),
      overrides: sanitizeOverrides(item.overrides)
    })
  }
  return out
}

function filterPlayoffMatches(matches: unknown): OfficialMatch[] {
  if (!Array.isArray(matches)) return []
  const filtered: OfficialMatch[] = []
  for (const m of matches) {
    if (!isPlainObject(m)) continue
    if (typeof m.matchNum !== 'number' || !Number.isFinite(m.matchNum)) continue
    if (!Array.isArray(m.teams)) continue
    const lvl = normalizeTournamentLevel(
      typeof m.tournamentLevel === 'string' ? m.tournamentLevel : undefined
    )
    if (lvl !== 'PLAYOFF') continue
    filtered.push({
      ...(m as unknown as OfficialMatch),
      tournamentLevel: 'PLAYOFF',
      series: normalizeMatchSeries(m.series, 'PLAYOFF')
    })
  }
  return filtered
}

function readPersistedState(eventId: string): PersistedPlayoffState | null {
  if (typeof localStorage === 'undefined' || !eventId) return null
  try {
    const raw = localStorage.getItem(getStorageKey(eventId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!isPlainObject(parsed)) return null

    const bracketSize: BracketSize = VALID_BRACKET_SIZES.includes(parsed.bracketSize as BracketSize)
      ? (parsed.bracketSize as BracketSize)
      : 4
    const allianceSize: AllianceSize = VALID_ALLIANCE_SIZES.includes(parsed.allianceSize as AllianceSize)
      ? (parsed.allianceSize as AllianceSize)
      : 2
    const viewMode: PlayoffViewMode = VALID_VIEW_MODES.includes(parsed.viewMode as PlayoffViewMode)
      ? (parsed.viewMode as PlayoffViewMode)
      : 'bracket'
    const highlightedAlliance =
      typeof parsed.highlightedAlliance === 'number' &&
      Number.isInteger(parsed.highlightedAlliance) &&
      parsed.highlightedAlliance >= 1 &&
      parsed.highlightedAlliance <= bracketSize
        ? parsed.highlightedAlliance
        : null

    const lastOfficialSnapshot = filterPlayoffMatches(parsed.lastOfficialSnapshot)
    const lastOfficialAlliances = sanitizeOfficialAlliances(parsed.lastOfficialAlliances)
    const lastOfficialTeamCount = normalizeTeamCount(parsed.lastOfficialTeamCount)
    const lastOfficialSyncAt =
      typeof parsed.lastOfficialSyncAt === 'string' ? parsed.lastOfficialSyncAt : null

    const hasExplicitCache =
      parsed.cachedOfficialSnapshot !== undefined ||
      parsed.cachedOfficialAlliances !== undefined ||
      parsed.cachedOfficialTeamCount !== undefined

    const cachedOfficialSnapshot = hasExplicitCache
      ? filterPlayoffMatches(parsed.cachedOfficialSnapshot)
      : cloneOfficialMatches(lastOfficialSnapshot)
    const cachedOfficialAlliances = hasExplicitCache
      ? sanitizeOfficialAlliances(parsed.cachedOfficialAlliances)
      : cloneOfficialAlliances(lastOfficialAlliances)
    const cachedOfficialTeamCount = hasExplicitCache
      ? normalizeTeamCount(parsed.cachedOfficialTeamCount)
      : lastOfficialTeamCount
    const cachedOfficialSyncAt =
      typeof parsed.cachedOfficialSyncAt === 'string'
        ? parsed.cachedOfficialSyncAt
        : (!hasExplicitCache ? lastOfficialSyncAt : null)

    return {
      bracketSize,
      allianceSize,
      alliances: normalizeAlliances(parsed.alliances, bracketSize, allianceSize),
      overrides: sanitizeOverrides(parsed.overrides),
      scenarios: sanitizeScenarios(parsed.scenarios),
      lastOfficialSnapshot,
      lastOfficialAlliances,
      lastOfficialTeamCount,
      lastOfficialSyncAt,
      cachedOfficialSnapshot,
      cachedOfficialAlliances,
      cachedOfficialTeamCount,
      cachedOfficialSyncAt,
      hasCachedUpdate: Boolean(parsed.hasCachedUpdate),
      wasOfflineOrFailed: Boolean(parsed.wasOfflineOrFailed),
      viewMode,
      highlightedAlliance
    }
  } catch {
    return null
  }
}

function validateAlliancesSchema(
  raw: unknown,
  bracketSize: BracketSize,
  fieldLabel: string
): PlayoffAlliance[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > bracketSize) {
    throw new Error(`Invalid ${fieldLabel}: expected 1..${bracketSize} alliances`)
  }
  const seenNumbers = new Set<number>()
  const normalized: PlayoffAlliance[] = []

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (!isPlainObject(item)) {
      throw new Error(`Invalid ${fieldLabel}[${i}]: alliance must be an object`)
    }
    const num = item.number
    if (typeof num !== 'number' || !Number.isInteger(num) || num < 1 || num > bracketSize) {
      throw new Error(`Invalid ${fieldLabel}[${i}].number: out of range 1..${bracketSize}`)
    }
    if (seenNumbers.has(num)) {
      throw new Error(`Invalid ${fieldLabel}: duplicate alliance number ${num}`)
    }
    seenNumbers.add(num)

    if (!Array.isArray(item.teams) || item.teams.length < 2 || item.teams.length > 3) {
      throw new Error(`Invalid ${fieldLabel}[${i}].teams: expected 2 or 3 slots`)
    }
    const teams: (number | null)[] = []
    for (let s = 0; s < item.teams.length; s++) {
      const slot = item.teams[s]
      if (slot === null) {
        teams.push(null)
      } else if (typeof slot === 'number' && Number.isInteger(slot) && slot > 0) {
        teams.push(slot)
      } else {
        throw new Error(`Invalid ${fieldLabel}[${i}].teams[${s}]: expected positive integer or null`)
      }
    }

    let starterIndices: [number, number] | undefined
    if (item.starterIndices !== undefined) {
      if (!Array.isArray(item.starterIndices) || item.starterIndices.length !== 2) {
        throw new Error(`Invalid ${fieldLabel}[${i}].starterIndices: expected [idx0, idx1]`)
      }
      const s0 = item.starterIndices[0]
      const s1 = item.starterIndices[1]
      if (
        typeof s0 !== 'number' ||
        typeof s1 !== 'number' ||
        !Number.isInteger(s0) ||
        !Number.isInteger(s1) ||
        s0 < 0 ||
        s1 < 0 ||
        s0 >= teams.length ||
        s1 >= teams.length ||
        s0 === s1
      ) {
        throw new Error(`Invalid ${fieldLabel}[${i}].starterIndices: invalid indices`)
      }
      starterIndices = [s0, s1]
    }

    normalized.push(
      starterIndices ? { number: num, teams, starterIndices } : { number: num, teams }
    )
  }

  return normalized
}

function validateOverridesSchema(
  raw: unknown,
  fieldLabel: string
): Record<string, 'red' | 'blue'> {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${fieldLabel}: overrides must be a plain object`)
  }
  const out: Record<string, 'red' | 'blue'> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!k.trim()) {
      throw new Error(`Invalid ${fieldLabel}: empty match override key`)
    }
    if (v !== 'red' && v !== 'blue') {
      throw new Error(`Invalid ${fieldLabel}.${k}: expected 'red' | 'blue'`)
    }
    out[k] = v
  }
  return out
}

function validatePlayoffPackageJson(rawJson: string): PlayoffPackageFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new Error('Invalid playoff file: malformed JSON')
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Invalid playoff file: top-level JSON must be an object')
  }
  if (parsed.format !== PLAYOFF_PACKAGE_FORMAT) {
    throw new Error(`Invalid playoff file format: expected ${PLAYOFF_PACKAGE_FORMAT}`)
  }
  if (parsed.version !== PLAYOFF_PACKAGE_VERSION) {
    throw new Error(`Unsupported playoff file version: expected ${PLAYOFF_PACKAGE_VERSION}`)
  }
  if (!VALID_BRACKET_SIZES.includes(parsed.bracketSize as BracketSize)) {
    throw new Error('Invalid bracketSize: expected 4, 6, or 8')
  }
  if (!VALID_ALLIANCE_SIZES.includes(parsed.allianceSize as AllianceSize)) {
    throw new Error('Invalid allianceSize: expected 2 or 3')
  }

  const bSize = parsed.bracketSize as BracketSize
  const aSize = parsed.allianceSize as AllianceSize

  const validatedAlliances = validateAlliancesSchema(parsed.alliances, bSize, 'alliances')
  const normalizedAlliances = normalizeAlliances(validatedAlliances, bSize, aSize)
  const validatedOverrides = validateOverridesSchema(parsed.overrides, 'overrides')

  if (!Array.isArray(parsed.scenarios)) {
    throw new Error('Invalid scenarios: expected an array')
  }
  const validatedScenarios: PlayoffScenario[] = []
  for (let i = 0; i < parsed.scenarios.length; i++) {
    const scn = parsed.scenarios[i]
    if (!isPlainObject(scn)) {
      throw new Error(`Invalid scenarios[${i}]: expected object`)
    }
    if (typeof scn.id !== 'string' || !scn.id.trim()) {
      throw new Error(`Invalid scenarios[${i}].id: expected non-empty string`)
    }
    if (typeof scn.name !== 'string' || !scn.name.trim()) {
      throw new Error(`Invalid scenarios[${i}].name: expected non-empty string`)
    }
    if (!VALID_BRACKET_SIZES.includes(scn.bracketSize as BracketSize)) {
      throw new Error(`Invalid scenarios[${i}].bracketSize: expected 4, 6, or 8`)
    }
    if (!VALID_ALLIANCE_SIZES.includes(scn.allianceSize as AllianceSize)) {
      throw new Error(`Invalid scenarios[${i}].allianceSize: expected 2 or 3`)
    }
    const sb = scn.bracketSize as BracketSize
    const sa = scn.allianceSize as AllianceSize
    const sAlliances = normalizeAlliances(
      validateAlliancesSchema(scn.alliances, sb, `scenarios[${i}].alliances`),
      sb,
      sa
    )
    const sOverrides = validateOverridesSchema(scn.overrides, `scenarios[${i}].overrides`)
    validatedScenarios.push({
      id: scn.id,
      name: scn.name,
      createdAt: typeof scn.createdAt === 'string' ? scn.createdAt : new Date().toISOString(),
      updatedAt: typeof scn.updatedAt === 'string' ? scn.updatedAt : new Date().toISOString(),
      bracketSize: sb,
      allianceSize: sa,
      alliances: sAlliances,
      overrides: sOverrides
    })
  }

  let validatedSnapshot: OfficialMatch[] | undefined
  if (parsed.lastOfficialSnapshot !== undefined) {
    if (!Array.isArray(parsed.lastOfficialSnapshot)) {
      throw new Error('Invalid lastOfficialSnapshot: expected an array')
    }
    for (let i = 0; i < parsed.lastOfficialSnapshot.length; i++) {
      const m = parsed.lastOfficialSnapshot[i]
      if (
        !isPlainObject(m) ||
        typeof m.matchNum !== 'number' ||
        !Number.isFinite(m.matchNum) ||
        !Array.isArray(m.teams)
      ) {
        throw new Error(`Invalid lastOfficialSnapshot[${i}]: malformed official match`)
      }
    }
    validatedSnapshot = filterPlayoffMatches(parsed.lastOfficialSnapshot)
  }

  let validatedOfficialAlliances: OfficialAlliance[] | undefined
  if (parsed.lastOfficialAlliances !== undefined) {
    if (!Array.isArray(parsed.lastOfficialAlliances)) {
      throw new Error('Invalid lastOfficialAlliances: expected an array')
    }
    validatedOfficialAlliances = sanitizeOfficialAlliances(parsed.lastOfficialAlliances)
  }

  let validatedTeamCount: number | null | undefined
  if (parsed.lastOfficialTeamCount !== undefined) {
    if (
      parsed.lastOfficialTeamCount !== null &&
      (typeof parsed.lastOfficialTeamCount !== 'number' || !Number.isFinite(parsed.lastOfficialTeamCount))
    ) {
      throw new Error('Invalid lastOfficialTeamCount: expected finite number or null')
    }
    validatedTeamCount = normalizeTeamCount(parsed.lastOfficialTeamCount)
  }

  if (
    parsed.lastOfficialSyncAt !== undefined &&
    parsed.lastOfficialSyncAt !== null &&
    typeof parsed.lastOfficialSyncAt !== 'string'
  ) {
    throw new Error('Invalid lastOfficialSyncAt: expected string or null')
  }

  let validatedEventMeta: PlayoffPackageFile['eventMeta']
  if (parsed.eventMeta !== undefined) {
    if (!isPlainObject(parsed.eventMeta)) {
      throw new Error('Invalid eventMeta: expected object')
    }
    validatedEventMeta = {
      ...(typeof parsed.eventMeta.eventId === 'string' ? { eventId: parsed.eventMeta.eventId } : {}),
      ...(typeof parsed.eventMeta.eventName === 'string' ? { eventName: parsed.eventMeta.eventName } : {}),
      ...(parsed.eventMeta.ftcYear === null || typeof parsed.eventMeta.ftcYear === 'number'
        ? { ftcYear: parsed.eventMeta.ftcYear }
        : {}),
      ...(parsed.eventMeta.ftcEventCode === null || typeof parsed.eventMeta.ftcEventCode === 'string'
        ? { ftcEventCode: parsed.eventMeta.ftcEventCode }
        : {})
    }
  }

  return {
    format: PLAYOFF_PACKAGE_FORMAT,
    version: PLAYOFF_PACKAGE_VERSION,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    ...(validatedEventMeta ? { eventMeta: validatedEventMeta } : {}),
    bracketSize: bSize,
    allianceSize: aSize,
    alliances: normalizedAlliances,
    overrides: validatedOverrides,
    scenarios: validatedScenarios,
    ...(validatedSnapshot !== undefined ? { lastOfficialSnapshot: validatedSnapshot } : {}),
    ...(validatedOfficialAlliances !== undefined
      ? { lastOfficialAlliances: validatedOfficialAlliances }
      : {}),
    ...(validatedTeamCount !== undefined ? { lastOfficialTeamCount: validatedTeamCount } : {}),
    ...(parsed.lastOfficialSyncAt !== undefined
      ? { lastOfficialSyncAt: parsed.lastOfficialSyncAt as string | null }
      : {})
  }
}

function captureParticipantPairs(
  projs: MatchProjection[]
): Map<string, { red: number | null; blue: number | null }> {
  const map = new Map<string, { red: number | null; blue: number | null }>()
  for (const p of projs) {
    map.set(p.matchId, { red: p.redAllianceNumber, blue: p.blueAllianceNumber })
  }
  return map
}

export const usePlayoffStore = defineStore('playoff', () => {
  const recordStore = useRecordStore()
  const pitStore = usePitScoutStore()
  const eventStore = useEventStore()

  // --- State ---
  const currentEventId = ref<string | null>(null)
  const bracketSize = ref<BracketSize>(4)
  const allianceSize = ref<AllianceSize>(2)
  const alliances = ref<PlayoffAlliance[]>(createEmptyAlliances(4, 2))
  const overrides = ref<Record<string, 'red' | 'blue'>>({})
  const scenarios = ref<PlayoffScenario[]>([])
  const viewMode = ref<PlayoffViewMode>('bracket')
  const highlightedAlliance = ref<number | null>(null)
  const lastOfficialSnapshot = ref<OfficialMatch[]>([])
  const lastOfficialAlliances = ref<OfficialAlliance[]>([])
  const lastOfficialTeamCount = ref<number | null>(null)
  const lastOfficialSyncAt = ref<string | null>(null)
  const cachedOfficialSnapshot = ref<OfficialMatch[]>([])
  const cachedOfficialAlliances = ref<OfficialAlliance[]>([])
  const cachedOfficialTeamCount = ref<number | null>(null)
  const cachedOfficialSyncAt = ref<string | null>(null)
  const hasCachedUpdate = ref<boolean>(false)
  const wasOfflineOrFailed = ref<boolean>(false)
  const officialSyncStatus = ref<PlayoffSyncStatus>('idle')
  const officialSyncError = ref<string | null>(null)
  const simulation = ref<PlayoffSimulationSummary | null>(null)
  const swingMatches = ref<SwingMatchImpact[]>([])
  const isSimulating = ref<boolean>(false)
  const focusTabSignal = ref<number>(0)

  let officialSyncSeq = 0
  let simRequestSeq = 0
  let silentRefreshInFlight = false
  let onlineListenerRegistered = false

  // --- Computed ---
  const template = computed<PlayoffBracketNode[]>(() =>
    getPlayoffBracketTemplate(bracketSize.value)
  )

  const isRecordStoreAlignedWithEvent = computed<boolean>(() => {
    const eid = currentEventId.value
    if (!eid) return true
    return !recordStore.currentEventId || recordStore.currentEventId === eid
  })

  const scopedRecords = computed(() => {
    const eid = currentEventId.value
    if (!eid) return recordStore.currentRecords
    if (!isRecordStoreAlignedWithEvent.value) {
      return recordStore.records.filter((r) => r.eventId === eid)
    }
    return recordStore.currentRecords.filter((r) => !r.eventId || r.eventId === eid)
  })

  const scopedRankings = computed(() => {
    if (!isRecordStoreAlignedWithEvent.value) return []
    return recordStore.rankings
  })

  const scopedPitRecords = computed(() => {
    const eid = currentEventId.value
    if (!eid) return pitStore.activeRecords
    return pitStore.activeRecords.filter((p) => !p.eventId || p.eventId === eid)
  })

  const teamStrengthMap = computed<Map<number, TeamStrength>>(() =>
    buildTeamStrengthMap(scopedRankings.value, scopedRecords.value, scopedPitRecords.value)
  )

  const effectiveOfficialMatches = computed<OfficialMatch[]>(() => {
    if (lastOfficialSnapshot.value.length > 0) {
      return lastOfficialSnapshot.value
    }
    if (!isRecordStoreAlignedWithEvent.value) return []
    return recordStore.officialMatches.filter(
      (m) => m && normalizeTournamentLevel(m.tournamentLevel) === 'PLAYOFF'
    )
  })

  const appliedExtraAllianceTeams = computed<Record<number, number[]>>(() => {
    const map: Record<number, number[]> = {}
    if (lastOfficialAlliances.value.length === 0) return map
    const activeByNumber = new Map<number, PlayoffAlliance>()
    for (const a of alliances.value) {
      activeByNumber.set(a.number, a)
    }
    for (const off of lastOfficialAlliances.value) {
      const active = activeByNumber.get(off.number)
      if (!active) continue
      const activeRoster = getRosterTeams(active)
      if (activeRoster.length === 0) continue
      const baseNums = [
        extractOfficialAllianceTeamNumber(off.captain as any),
        extractOfficialAllianceTeamNumber(off.round1 as any),
        extractOfficialAllianceTeamNumber(off.round2 as any)
      ].filter((n): n is number => n !== null)
      // Only attach official backup/round3 robots when active alliance still reflects the official alliance
      if (!activeRoster.some((t) => baseNums.includes(t))) continue
      const extras = [
        extractOfficialAllianceTeamNumber(off.round3 as any),
        extractOfficialAllianceTeamNumber(off.backup as any)
      ].filter((n): n is number => n !== null && !activeRoster.includes(n))
      if (extras.length > 0) {
        map[off.number] = extras
      }
    }
    return map
  })

  const officialResultsByMatch = computed<Record<string, OfficialPlayoffMatchSync>>(() =>
    matchOfficialPlayoffResults(
      template.value,
      alliances.value,
      effectiveOfficialMatches.value,
      appliedExtraAllianceTeams.value
    )
  )

  const officialSchedulesByMatch = computed<Record<string, OfficialPlayoffScheduleHint>>(() =>
    matchOfficialPlayoffSchedules(
      template.value,
      alliances.value,
      effectiveOfficialMatches.value,
      officialResultsByMatch.value,
      appliedExtraAllianceTeams.value
    )
  )

  const projections = computed<MatchProjection[]>(() =>
    resolveProjectedBracket(
      template.value,
      alliances.value,
      overrides.value,
      officialResultsByMatch.value,
      teamStrengthMap.value,
      officialSchedulesByMatch.value
    )
  )

  const championAllianceNumber = computed<number | null>(() =>
    getBracketChampion(template.value, projections.value)
  )

  const duplicateTeams = computed<number[]>(() => {
    const counts = new Map<number, number>()
    for (const alliance of alliances.value) {
      for (const team of alliance.teams) {
        if (typeof team === 'number' && Number.isFinite(team) && team > 0) {
          counts.set(team, (counts.get(team) ?? 0) + 1)
        }
      }
    }
    const dups: number[] = []
    for (const [team, count] of counts.entries()) {
      if (count > 1) dups.push(team)
    }
    return dups.sort((a, b) => a - b)
  })

  const bannedTeamsInRoster = computed<number[]>(() => {
    if (!isRecordStoreAlignedWithEvent.value) return []
    const bannedSet = new Set(recordStore.bannedTeams)
    if (bannedSet.size === 0) return []
    const found = new Set<number>()
    for (const alliance of alliances.value) {
      for (const team of alliance.teams) {
        if (typeof team === 'number' && bannedSet.has(team)) {
          found.add(team)
        }
      }
    }
    return Array.from(found).sort((a, b) => a - b)
  })

  // --- Internal Helpers ---
  function handleWindowOffline(): void {
    wasOfflineOrFailed.value = true
    if (currentEventId.value) {
      saveEventState(currentEventId.value)
    }
  }

  function handleWindowOnline(): void {
    if (currentEventId.value) {
      void silentRefreshOfficialCache(currentEventId.value)
    }
  }

  function registerNetworkListeners(): void {
    if (typeof window === 'undefined' || onlineListenerRegistered) return
    window.addEventListener('online', handleWindowOnline)
    window.addEventListener('offline', handleWindowOffline)
    onlineListenerRegistered = true
  }

  function unregisterNetworkListeners(): void {
    if (typeof window === 'undefined' || !onlineListenerRegistered) return
    window.removeEventListener('online', handleWindowOnline)
    window.removeEventListener('offline', handleWindowOffline)
    onlineListenerRegistered = false
  }

  function resolveKnownLocalTeamCount(eventId?: string): number | null {
    const eid = eventId ?? currentEventId.value
    const aligned = !eid ? true : recordStore.currentEventId === eid
    const candidates: number[] = []
    if (eid === currentEventId.value) {
      if (lastOfficialTeamCount.value !== null && lastOfficialTeamCount.value > 0) {
        candidates.push(lastOfficialTeamCount.value)
      }
      if (cachedOfficialTeamCount.value !== null && cachedOfficialTeamCount.value > 0) {
        candidates.push(cachedOfficialTeamCount.value)
      }
    }
    if (aligned) {
      const teamSet = new Set<number>()
      for (const r of recordStore.rankings) {
        if (typeof r.teamNumber === 'number' && r.teamNumber > 0) teamSet.add(r.teamNumber)
      }
      for (const m of recordStore.officialMatches) {
        if (!m || !Array.isArray(m.teams)) continue
        for (const t of m.teams) {
          if (typeof t.teamNumber === 'number' && t.teamNumber > 0) teamSet.add(t.teamNumber)
        }
      }
      if (teamSet.size > 0) candidates.push(teamSet.size)
    }
    return candidates.length > 0 ? Math.max(...candidates) : null
  }

  function resolveSimulationTargetAlliance(): number | null {
    if (
      highlightedAlliance.value !== null &&
      highlightedAlliance.value >= 1 &&
      highlightedAlliance.value <= bracketSize.value
    ) {
      return highlightedAlliance.value
    }
    return 1
  }

  function scheduleSimulation(): void {
    const hasAnyTeam = alliances.value.some((a) => getRosterTeams(a).length > 0)
    if (!hasAnyTeam) {
      simRequestSeq += 1
      simulation.value = null
      swingMatches.value = []
      isSimulating.value = false
      return
    }

    const mySeq = ++simRequestSeq
    const targetEid = currentEventId.value
    isSimulating.value = true

    const snapshotTemplate = template.value.map((n) => ({ ...n }))
    const snapshotAlliances = cloneAlliances(alliances.value)
    const snapshotOverrides = { ...overrides.value }
    const snapshotOfficial: Record<string, OfficialPlayoffMatchSync> = {}
    for (const [k, v] of Object.entries(officialResultsByMatch.value)) {
      snapshotOfficial[k] = {
        ...v,
        redTeams: v.redTeams.slice(),
        blueTeams: v.blueTeams.slice()
      }
    }
    const snapshotStrength = new Map(teamStrengthMap.value)
    const targetAlliance = resolveSimulationTargetAlliance()

    void runPlayoffSimulationAsync({
      template: snapshotTemplate,
      alliances: snapshotAlliances,
      overrides: snapshotOverrides,
      officialResults: snapshotOfficial,
      teamStrengthMap: snapshotStrength,
      targetAllianceNumber: targetAlliance
    })
      .then((res) => {
        if (mySeq !== simRequestSeq || currentEventId.value !== targetEid) return
        if (res && !res.error) {
          simulation.value = res.simulation
          swingMatches.value = res.swingMatches
        }
        isSimulating.value = false
      })
      .catch(() => {
        if (mySeq === simRequestSeq && currentEventId.value === targetEid) {
          isSimulating.value = false
        }
      })
  }

  function saveEventState(eventId?: string): void {
    const eid = eventId || currentEventId.value
    if (!eid || typeof localStorage === 'undefined') return
    const payload: PersistedPlayoffState = {
      bracketSize: bracketSize.value,
      allianceSize: allianceSize.value,
      alliances: cloneAlliances(alliances.value),
      overrides: { ...overrides.value },
      scenarios: scenarios.value.map((s) => ({
        ...s,
        alliances: cloneAlliances(s.alliances),
        overrides: { ...s.overrides }
      })),
      lastOfficialSnapshot: cloneOfficialMatches(lastOfficialSnapshot.value),
      lastOfficialAlliances: cloneOfficialAlliances(lastOfficialAlliances.value),
      lastOfficialTeamCount: lastOfficialTeamCount.value,
      lastOfficialSyncAt: lastOfficialSyncAt.value,
      cachedOfficialSnapshot: cloneOfficialMatches(cachedOfficialSnapshot.value),
      cachedOfficialAlliances: cloneOfficialAlliances(cachedOfficialAlliances.value),
      cachedOfficialTeamCount: cachedOfficialTeamCount.value,
      cachedOfficialSyncAt: cachedOfficialSyncAt.value,
      hasCachedUpdate: hasCachedUpdate.value,
      wasOfflineOrFailed: wasOfflineOrFailed.value,
      viewMode: viewMode.value,
      highlightedAlliance: highlightedAlliance.value
    }
    try {
      localStorage.setItem(getStorageKey(eid), JSON.stringify(payload))
    } catch (e) {
      console.warn('[PlayoffStore] Failed to persist state to localStorage:', e)
    }
  }

  function cleanDownstreamStaleOverrides(
    beforeParticipants: Map<string, { red: number | null; blue: number | null }>,
    candidateMatchIds?: Set<string>
  ): void {
    let working = pruneStaleOverrides(
      template.value,
      alliances.value,
      overrides.value,
      officialResultsByMatch.value,
      teamStrengthMap.value
    )

    let changed = true
    let guard = 0
    while (changed && guard < 20) {
      changed = false
      guard += 1
      const currentProjs = resolveProjectedBracket(
        template.value,
        alliances.value,
        working,
        officialResultsByMatch.value,
        teamStrengthMap.value
      )
      for (const proj of currentProjs) {
        if (working[proj.matchId] === undefined) continue
        if (candidateMatchIds && !candidateMatchIds.has(proj.matchId)) continue
        const prev = beforeParticipants.get(proj.matchId)
        if (!prev || prev.red === null || prev.blue === null) continue
        if (proj.redAllianceNumber !== prev.red || proj.blueAllianceNumber !== prev.blue) {
          delete working[proj.matchId]
          changed = true
        }
      }
      if (changed) {
        working = pruneStaleOverrides(
          template.value,
          alliances.value,
          working,
          officialResultsByMatch.value,
          teamStrengthMap.value
        )
      }
    }

    overrides.value = working
  }

  function commitTopologyOrRosterChange(
    beforeParticipants: Map<string, { red: number | null; blue: number | null }>,
    candidateMatchIds?: Set<string>
  ): void {
    cleanDownstreamStaleOverrides(beforeParticipants, candidateMatchIds)
    saveEventState()
    scheduleSimulation()
  }

  function mergePlayoffMatchesIntoRecordStore(
    playoffMatches: OfficialMatch[],
    eventId: string
  ): void {
    if (recordStore.currentEventId && recordStore.currentEventId !== eventId) {
      return
    }
    const merged = new Map<string, OfficialMatch>()
    for (const existing of recordStore.officialMatches) {
      if (!existing) continue
      const lvl = normalizeTournamentLevel(existing.tournamentLevel)
      const ser = normalizeMatchSeries(existing.series, lvl)
      const key = `${lvl}_${ser}_${existing.matchNum}`
      merged.set(key, existing)
    }
    for (const incoming of playoffMatches) {
      const lvl = normalizeTournamentLevel(incoming.tournamentLevel)
      const ser = normalizeMatchSeries(incoming.series, lvl)
      const key = `${lvl}_${ser}_${incoming.matchNum}`
      merged.set(key, {
        ...incoming,
        tournamentLevel: lvl,
        series: ser
      })
    }
    recordStore.officialMatches = Array.from(merged.values())
  }

  // --- Lifecycle & Persistence Actions ---
  function loadEventState(eventId: string): void {
    if (!eventId) return
    registerNetworkListeners()
    const isSwitching = currentEventId.value !== eventId
    if (isSwitching) {
      officialSyncSeq += 1
      simRequestSeq += 1
      silentRefreshInFlight = false
      isSimulating.value = false
    }

    currentEventId.value = eventId
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
    const stored = readPersistedState(eventId)
    if (stored) {
      bracketSize.value = stored.bracketSize
      allianceSize.value = stored.allianceSize
      alliances.value = stored.alliances
      overrides.value = stored.overrides
      scenarios.value = stored.scenarios
      viewMode.value = stored.viewMode
      highlightedAlliance.value = stored.highlightedAlliance
      lastOfficialSnapshot.value = stored.lastOfficialSnapshot
      lastOfficialAlliances.value = stored.lastOfficialAlliances
      lastOfficialTeamCount.value = stored.lastOfficialTeamCount
      lastOfficialSyncAt.value = stored.lastOfficialSyncAt
      cachedOfficialSnapshot.value = stored.cachedOfficialSnapshot
      cachedOfficialAlliances.value = stored.cachedOfficialAlliances
      cachedOfficialTeamCount.value = stored.cachedOfficialTeamCount
      cachedOfficialSyncAt.value = stored.cachedOfficialSyncAt
      hasCachedUpdate.value = stored.hasCachedUpdate
      wasOfflineOrFailed.value = stored.wasOfflineOrFailed || isOffline
      const hasAnyCachedOfficial =
        stored.lastOfficialSnapshot.length > 0 ||
        stored.lastOfficialAlliances.length > 0 ||
        stored.cachedOfficialSnapshot.length > 0 ||
        stored.cachedOfficialAlliances.length > 0
      officialSyncStatus.value =
        isOffline && hasAnyCachedOfficial ? 'offline_cached' : 'idle'
      officialSyncError.value = null
    } else {
      lastOfficialSnapshot.value = []
      lastOfficialAlliances.value = []
      lastOfficialTeamCount.value = null
      lastOfficialSyncAt.value = null
      cachedOfficialSnapshot.value = []
      cachedOfficialAlliances.value = []
      cachedOfficialTeamCount.value = null
      cachedOfficialSyncAt.value = null
      hasCachedUpdate.value = false
      wasOfflineOrFailed.value = isOffline
      officialSyncStatus.value = 'idle'
      officialSyncError.value = null

      const knownTeamCount = resolveKnownLocalTeamCount(eventId)
      const initialSize: BracketSize =
        knownTeamCount !== null
          ? inferPlayoffFormatFromOfficialData({ teamCount: knownTeamCount }).bracketSize
          : 4
      bracketSize.value = initialSize
      allianceSize.value = 2
      alliances.value = createEmptyAlliances(initialSize, 2)
      overrides.value = {}
      scenarios.value = []
      viewMode.value = 'bracket'
      highlightedAlliance.value = null
    }

    overrides.value = pruneStaleOverrides(
      template.value,
      alliances.value,
      overrides.value,
      officialResultsByMatch.value,
      teamStrengthMap.value
    )
    simulation.value = null
    swingMatches.value = []
    scheduleSimulation()
  }

  // --- Manual Editing & Override Actions ---
  function setBracketSize(size: BracketSize): void {
    if (!VALID_BRACKET_SIZES.includes(size)) return
    if (bracketSize.value === size && alliances.value.length === size) return

    const before = captureParticipantPairs(projections.value)
    const oldByNum = new Map<number, PlayoffAlliance>()
    for (const a of alliances.value) {
      oldByNum.set(a.number, a)
    }

    bracketSize.value = size
    alliances.value = Array.from({ length: size }, (_, idx) => {
      const num = idx + 1
      const existing = oldByNum.get(num)
      if (!existing) {
        const empty: PlayoffAlliance = {
          number: num,
          teams: Array.from({ length: allianceSize.value }, () => null)
        }
        if (allianceSize.value === 3) {
          empty.starterIndices = [0, 1]
        }
        return empty
      }
      const teams = Array.from({ length: allianceSize.value }, (_, slotIdx) =>
        normalizeTeamSlot(existing.teams[slotIdx])
      )
      const starterIndices = normalizeStarterIndices(existing.starterIndices, allianceSize.value)
      return starterIndices ? { number: num, teams, starterIndices } : { number: num, teams }
    })

    if (highlightedAlliance.value !== null && highlightedAlliance.value > size) {
      highlightedAlliance.value = null
    }

    commitTopologyOrRosterChange(before)
  }

  function setAllianceSize(size: AllianceSize): void {
    if (!VALID_ALLIANCE_SIZES.includes(size)) return
    if (allianceSize.value === size) return

    const before = captureParticipantPairs(projections.value)
    allianceSize.value = size
    alliances.value = alliances.value.map((alliance) => {
      const teams = Array.from({ length: size }, (_, slotIdx) =>
        normalizeTeamSlot(alliance.teams[slotIdx])
      )
      const starterIndices = normalizeStarterIndices(alliance.starterIndices, size)
      return starterIndices
        ? { number: alliance.number, teams, starterIndices }
        : { number: alliance.number, teams }
    })

    commitTopologyOrRosterChange(before)
  }

  function setAllianceTeam(
    allianceNum: number,
    slotIdx: number,
    teamNum: number | null
  ): void {
    const idx = alliances.value.findIndex((a) => a.number === allianceNum)
    if (idx < 0) return
    const target = alliances.value[idx]
    if (!target) return
    if (slotIdx < 0 || slotIdx >= allianceSize.value) return

    const before = captureParticipantPairs(projections.value)
    const normalized = teamNum === null ? null : normalizeTeamSlot(teamNum)
    const nextTeams = target.teams.slice()
    while (nextTeams.length < allianceSize.value) nextTeams.push(null)
    nextTeams[slotIdx] = normalized

    alliances.value[idx] = {
      ...target,
      teams: nextTeams.slice(0, allianceSize.value)
    }

    commitTopologyOrRosterChange(before)
  }

  function setAllianceRoster(
    allianceNum: number,
    teams: (number | null)[],
    starterIndices?: [number, number]
  ): void {
    const idx = alliances.value.findIndex((a) => a.number === allianceNum)
    if (idx < 0) return
    const target = alliances.value[idx]
    if (!target) return

    const before = captureParticipantPairs(projections.value)
    const nextTeams = Array.from({ length: allianceSize.value }, (_, slotIdx) =>
      normalizeTeamSlot(teams[slotIdx])
    )
    const nextStarters = normalizeStarterIndices(
      starterIndices ?? target.starterIndices,
      allianceSize.value
    )

    alliances.value[idx] = nextStarters
      ? { number: allianceNum, teams: nextTeams, starterIndices: nextStarters }
      : { number: allianceNum, teams: nextTeams }

    commitTopologyOrRosterChange(before)
  }

  function setAllianceStarters(
    allianceNum: number,
    starterIndices: [number, number]
  ): void {
    const idx = alliances.value.findIndex((a) => a.number === allianceNum)
    if (idx < 0) return
    const target = alliances.value[idx]
    if (!target) return

    const maxLen = Math.min(allianceSize.value, target.teams.length)
    const s0 = starterIndices[0]
    const s1 = starterIndices[1]
    if (
      !Number.isInteger(s0) ||
      !Number.isInteger(s1) ||
      s0 < 0 ||
      s1 < 0 ||
      s0 >= maxLen ||
      s1 >= maxLen ||
      s0 === s1
    ) {
      return
    }

    const before = captureParticipantPairs(projections.value)
    alliances.value[idx] = {
      ...target,
      starterIndices: [s0, s1]
    }

    commitTopologyOrRosterChange(before)
  }

  function setMatchOverride(matchId: string, winner: 'red' | 'blue' | null): void {
    const nodeExists = template.value.some((n) => n.id === matchId)
    if (!nodeExists) return

    const before = captureParticipantPairs(projections.value)
    const downstream = new Set(getDownstreamMatchIds(template.value, matchId))

    const next = { ...overrides.value }
    if (winner === null) {
      delete next[matchId]
    } else {
      next[matchId] = winner
    }
    overrides.value = next

    commitTopologyOrRosterChange(before, downstream)
  }

  function clearAllOverrides(): void {
    if (Object.keys(overrides.value).length === 0) return
    overrides.value = {}
    saveEventState()
    scheduleSimulation()
  }

  function restoreOfficialForMatch(matchId: string): void {
    if (overrides.value[matchId] === undefined) return
    setMatchOverride(matchId, null)
  }

  // --- Official Sync, Full Overwrite & Offline Cache ---
  async function fetchOfficialBundleFromApi(
    year: number,
    code: string,
    existingTeamCount: number | null
  ): Promise<{
    bundle: OfficialBundle | null
    error: string | null
  }> {
    const teamPromise =
      existingTeamCount !== null
        ? Promise.resolve(null)
        : fetchFtcTeams(year, code)

    const [matchesRes, alliancesRes, teamsRes] = await Promise.allSettled([
      fetchFtcMatches(year, code, 'playoff'),
      fetchFtcAlliances(year, code),
      teamPromise
    ])

    if (matchesRes.status === 'rejected') {
      const reason = matchesRes.reason
      const message =
        reason instanceof Error ? reason.message : String(reason || 'Official sync failed')
      return { bundle: null, error: message }
    }

    const playoffMatches = filterPlayoffMatches(matchesRes.value)
    const fetchedAlliances =
      alliancesRes.status === 'fulfilled' ? sanitizeOfficialAlliances(alliancesRes.value) : []

    let resolvedTeamCount: number | null = existingTeamCount
    if (teamsRes.status === 'fulfilled' && Array.isArray(teamsRes.value) && teamsRes.value.length > 0) {
      const uniqueTeams = new Set<number>()
      for (const t of teamsRes.value) {
        if (t && typeof t.teamNumber === 'number' && t.teamNumber > 0) {
          uniqueTeams.add(t.teamNumber)
        }
      }
      if (uniqueTeams.size > 0) {
        resolvedTeamCount = uniqueTeams.size
      }
    }

    return {
      bundle: {
        matches: playoffMatches,
        alliances: fetchedAlliances,
        teamCount: resolvedTeamCount,
        syncedAt: new Date().toISOString()
      },
      error: null
    }
  }

  function applyOfficialBundleAndOverwriteDiagram(
    eventId: string,
    bundle: OfficialBundle,
    status: 'live' | 'offline_cached',
    errorMsg: string | null = null
  ): void {
    const cleanMatches = filterPlayoffMatches(bundle.matches)
    const cleanAlliances = sanitizeOfficialAlliances(bundle.alliances)
    const resolvedTeamCount =
      normalizeTeamCount(bundle.teamCount) ?? resolveKnownLocalTeamCount(eventId)
    const hasAnyManualTeam = alliances.value.some((a) => getRosterTeams(a).length > 0)

    const inferred = inferPlayoffFormatFromOfficialData({
      officialAlliances: cleanAlliances,
      officialMatches: cleanMatches,
      teamCount: resolvedTeamCount
    })

    let targetBracketSize: BracketSize = bracketSize.value
    let targetAllianceSize: AllianceSize = allianceSize.value

    if (inferred.hasOfficialAlliances) {
      targetBracketSize = inferred.bracketSize
      targetAllianceSize = inferred.allianceSize
    } else if (resolvedTeamCount !== null && resolvedTeamCount > 0) {
      targetBracketSize = inferred.bracketSize
      if (inferred.allianceSize === 3) {
        targetAllianceSize = 3
      }
    } else if (inferred.bracketSize > bracketSize.value) {
      targetBracketSize = inferred.bracketSize
      if (inferred.allianceSize === 3) {
        targetAllianceSize = 3
      }
    }

    let nextAlliances: PlayoffAlliance[]
    if (inferred.hasOfficialAlliances) {
      nextAlliances = normalizeAlliances(
        inferred.alliancesFromOfficial,
        targetBracketSize,
        targetAllianceSize
      )
    } else if (!hasAnyManualTeam && cleanMatches.length > 0) {
      nextAlliances = inferProvisionalAlliancesFromMatches(
        targetBracketSize,
        targetAllianceSize,
        cleanMatches,
        scopedRankings.value
      )
    } else {
      nextAlliances = normalizeAlliances(alliances.value, targetBracketSize, targetAllianceSize)
    }

    bracketSize.value = targetBracketSize
    allianceSize.value = targetAllianceSize
    alliances.value = nextAlliances
    overrides.value = {}
    if (highlightedAlliance.value !== null && highlightedAlliance.value > targetBracketSize) {
      highlightedAlliance.value = null
    }

    const syncTimestamp = bundle.syncedAt ?? new Date().toISOString()
    lastOfficialSnapshot.value = cloneOfficialMatches(cleanMatches)
    lastOfficialAlliances.value = cloneOfficialAlliances(cleanAlliances)
    lastOfficialTeamCount.value = resolvedTeamCount
    lastOfficialSyncAt.value = syncTimestamp

    cachedOfficialSnapshot.value = cloneOfficialMatches(cleanMatches)
    cachedOfficialAlliances.value = cloneOfficialAlliances(cleanAlliances)
    cachedOfficialTeamCount.value = resolvedTeamCount
    cachedOfficialSyncAt.value = syncTimestamp
    hasCachedUpdate.value = false

    officialSyncStatus.value = status
    officialSyncError.value = errorMsg

    if (cleanMatches.length > 0) {
      mergePlayoffMatchesIntoRecordStore(cleanMatches, eventId)
    }
    saveEventState(eventId)
    scheduleSimulation()
  }

  function resolveBestCachedBundle(eventId: string): OfficialBundle | null {
    const hasMemoryCache =
      cachedOfficialSnapshot.value.length > 0 ||
      cachedOfficialAlliances.value.length > 0 ||
      cachedOfficialTeamCount.value !== null
    if (hasMemoryCache) {
      return {
        matches: cloneOfficialMatches(cachedOfficialSnapshot.value),
        alliances: cloneOfficialAlliances(cachedOfficialAlliances.value),
        teamCount: cachedOfficialTeamCount.value,
        syncedAt: cachedOfficialSyncAt.value ?? lastOfficialSyncAt.value
      }
    }

    const hasActiveOfficial =
      lastOfficialSnapshot.value.length > 0 ||
      lastOfficialAlliances.value.length > 0 ||
      lastOfficialTeamCount.value !== null
    if (hasActiveOfficial) {
      return {
        matches: cloneOfficialMatches(lastOfficialSnapshot.value),
        alliances: cloneOfficialAlliances(lastOfficialAlliances.value),
        teamCount: lastOfficialTeamCount.value,
        syncedAt: lastOfficialSyncAt.value
      }
    }

    const persisted = readPersistedState(eventId)
    if (persisted) {
      const hasPersistedCache =
        persisted.cachedOfficialSnapshot.length > 0 ||
        persisted.cachedOfficialAlliances.length > 0 ||
        persisted.cachedOfficialTeamCount !== null
      if (hasPersistedCache) {
        return {
          matches: persisted.cachedOfficialSnapshot,
          alliances: persisted.cachedOfficialAlliances,
          teamCount: persisted.cachedOfficialTeamCount,
          syncedAt: persisted.cachedOfficialSyncAt ?? persisted.lastOfficialSyncAt
        }
      }
      const hasPersistedLast =
        persisted.lastOfficialSnapshot.length > 0 ||
        persisted.lastOfficialAlliances.length > 0 ||
        persisted.lastOfficialTeamCount !== null
      if (hasPersistedLast) {
        return {
          matches: persisted.lastOfficialSnapshot,
          alliances: persisted.lastOfficialAlliances,
          teamCount: persisted.lastOfficialTeamCount,
          syncedAt: persisted.lastOfficialSyncAt
        }
      }
    }

    const aligned = recordStore.currentEventId === eventId
    if (aligned) {
      const storePlayoffs = filterPlayoffMatches(recordStore.officialMatches)
      const localCount = resolveKnownLocalTeamCount(eventId)
      if (storePlayoffs.length > 0 || localCount !== null) {
        return {
          matches: storePlayoffs,
          alliances: [],
          teamCount: localCount,
          syncedAt: lastOfficialSyncAt.value
        }
      }
    }

    return null
  }

  async function syncOfficialNow(
    eventId: string,
    ftcYear?: number,
    ftcEventCode?: string
  ): Promise<PlayoffSyncResult> {
    if (!eventId) {
      return { status: 'error', matchesCount: 0, error: 'Missing eventId' }
    }
    if (currentEventId.value !== eventId) {
      loadEventState(eventId)
    }

    const evt =
      eventStore.events.find((e) => e.id === eventId) ??
      (eventStore.currentEvent?.id === eventId ? eventStore.currentEvent : null)

    const resolvedYear = ftcYear ?? evt?.ftcYear
    const resolvedCode = (ftcEventCode ?? evt?.ftcEventCode ?? '').trim()

    const applyOfflineRecovery = (errMsg: string | null): PlayoffSyncResult => {
      wasOfflineOrFailed.value = true
      const cachedBundle = resolveBestCachedBundle(eventId)
      if (
        cachedBundle &&
        (cachedBundle.matches.length > 0 ||
          cachedBundle.alliances.length > 0 ||
          cachedBundle.teamCount !== null)
      ) {
        const cachedSig = computeOfficialBundleSignature(
          cachedBundle.matches,
          cachedBundle.alliances,
          cachedBundle.teamCount
        )
        const activeSig = computeOfficialBundleSignature(
          lastOfficialSnapshot.value,
          lastOfficialAlliances.value,
          lastOfficialTeamCount.value
        )
        const hasActiveTeams = alliances.value.some((a) => getRosterTeams(a).length > 0)
        // Why: On offline recovery, if the cached bundle is identical to what is already active,
        // keep manual What-If overrides and custom alliances instead of wiping user work.
        if (cachedSig === activeSig && hasActiveTeams) {
          officialSyncStatus.value = 'offline_cached'
          officialSyncError.value = errMsg
          hasCachedUpdate.value = false
          if (cachedBundle.matches.length > 0) {
            mergePlayoffMatchesIntoRecordStore(cachedBundle.matches, eventId)
          }
          saveEventState(eventId)
        } else {
          applyOfficialBundleAndOverwriteDiagram(eventId, cachedBundle, 'offline_cached', errMsg)
        }
        return {
          status: 'offline_cached',
          matchesCount: cachedBundle.matches.length,
          error: errMsg
        }
      }
      officialSyncStatus.value = 'error'
      officialSyncError.value = errMsg ?? 'No cached official playoff snapshot available'
      saveEventState(eventId)
      return {
        status: 'error',
        matchesCount: 0,
        error: officialSyncError.value
      }
    }

    if (!resolvedYear || !resolvedCode) {
      return applyOfflineRecovery('Missing FTC season or event code')
    }

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
    if (isOffline) {
      return applyOfflineRecovery('Network offline')
    }

    const mySyncSeq = ++officialSyncSeq
    officialSyncStatus.value = 'syncing'
    officialSyncError.value = null

    try {
      const existingOfficialCount = lastOfficialTeamCount.value ?? cachedOfficialTeamCount.value
      const { bundle, error } = await fetchOfficialBundleFromApi(
        resolvedYear,
        resolvedCode,
        existingOfficialCount
      )

      if (mySyncSeq !== officialSyncSeq || currentEventId.value !== eventId) {
        return {
          status: officialSyncStatus.value,
          matchesCount: lastOfficialSnapshot.value.length,
          error: officialSyncError.value
        }
      }

      if (!bundle) {
        return applyOfflineRecovery(error ?? 'Official sync failed')
      }

      // On static cloud hosts (e.g. GitHub Pages), api.ts returns synthetic [].
      // Never overwrite a cached snapshot with synthetic empty [].
      if (
        isStaticCloudHost() &&
        bundle.matches.length === 0 &&
        bundle.alliances.length === 0
      ) {
        return applyOfflineRecovery('Static host has no FTC proxy backend')
      }

      wasOfflineOrFailed.value = false
      applyOfficialBundleAndOverwriteDiagram(eventId, bundle, 'live', null)

      return {
        status: 'live',
        matchesCount: bundle.matches.length,
        error: null
      }
    } catch (err: unknown) {
      if (mySyncSeq !== officialSyncSeq || currentEventId.value !== eventId) {
        return {
          status: officialSyncStatus.value,
          matchesCount: lastOfficialSnapshot.value.length,
          error: officialSyncError.value
        }
      }
      const message = err instanceof Error ? err.message : String(err || 'Official sync failed')
      return applyOfflineRecovery(message)
    }
  }

  /**
   * Silently refreshes only the background official cache on offline -> online recovery.
   * Never modifies active alliances, bracketSize, overrides, or on-screen projections.
   */
  async function silentRefreshOfficialCache(
    eventId: string,
    ftcYear?: number,
    ftcEventCode?: string
  ): Promise<boolean> {
    if (!eventId || currentEventId.value !== eventId) return false
    if (silentRefreshInFlight) return false
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      wasOfflineOrFailed.value = true
      return false
    }
    if (isStaticCloudHost()) return false

    const evt =
      eventStore.events.find((e) => e.id === eventId) ??
      (eventStore.currentEvent?.id === eventId ? eventStore.currentEvent : null)

    const resolvedYear = ftcYear ?? evt?.ftcYear
    const resolvedCode = (ftcEventCode ?? evt?.ftcEventCode ?? '').trim()
    if (!resolvedYear || !resolvedCode) return false

    silentRefreshInFlight = true
    try {
      const existingOfficialCount =
        lastOfficialTeamCount.value ?? cachedOfficialTeamCount.value
      const { bundle } = await fetchOfficialBundleFromApi(
        resolvedYear,
        resolvedCode,
        existingOfficialCount
      )
      if (currentEventId.value !== eventId) return false
      if (!bundle) {
        wasOfflineOrFailed.value = true
        return false
      }

      wasOfflineOrFailed.value = false
      if (
        bundle.matches.length === 0 &&
        bundle.alliances.length === 0 &&
        bundle.teamCount === null
      ) {
        return false
      }

      const nextMatches =
        bundle.matches.length > 0 ? bundle.matches : cachedOfficialSnapshot.value
      const nextAlliances =
        bundle.alliances.length > 0 ? bundle.alliances : cachedOfficialAlliances.value
      const nextTeamCount =
        bundle.teamCount ?? cachedOfficialTeamCount.value ?? lastOfficialTeamCount.value

      const newSig = computeOfficialBundleSignature(nextMatches, nextAlliances, nextTeamCount)
      const activeSig = computeOfficialBundleSignature(
        lastOfficialSnapshot.value,
        lastOfficialAlliances.value,
        lastOfficialTeamCount.value
      )

      cachedOfficialSnapshot.value = cloneOfficialMatches(nextMatches)
      cachedOfficialAlliances.value = cloneOfficialAlliances(nextAlliances)
      cachedOfficialTeamCount.value = nextTeamCount
      cachedOfficialSyncAt.value = bundle.syncedAt ?? new Date().toISOString()
      hasCachedUpdate.value = newSig !== activeSig
      saveEventState(eventId)
      return hasCachedUpdate.value
    } catch {
      wasOfflineOrFailed.value = true
      return false
    } finally {
      silentRefreshInFlight = false
    }
  }

  /**
   * Accepts official data fetched elsewhere (e.g. Schedule FTC import) and updates
   * Playoff's background cache silently without mutating active manual Workspaces.
   */
  function ingestOfficialDataIntoCache(
    eventId: string,
    payload: {
      matches?: OfficialMatch[]
      alliances?: OfficialAlliance[]
      teamCount?: number | null
    }
  ): void {
    if (!eventId) return
    const allMatches = Array.isArray(payload.matches) ? payload.matches : []
    const incomingPlayoffMatches = filterPlayoffMatches(allMatches)
    const incomingAlliances = payload.alliances ? sanitizeOfficialAlliances(payload.alliances) : []

    let derivedTeamCount = normalizeTeamCount(payload.teamCount)
    if (derivedTeamCount === null && allMatches.length > 0) {
      const teamSet = new Set<number>()
      for (const m of allMatches) {
        if (!m || !Array.isArray(m.teams)) continue
        for (const t of m.teams) {
          if (typeof t.teamNumber === 'number' && t.teamNumber > 0) {
            teamSet.add(t.teamNumber)
          }
        }
      }
      if (teamSet.size > 0) derivedTeamCount = teamSet.size
    }

    if (
      incomingPlayoffMatches.length === 0 &&
      incomingAlliances.length === 0 &&
      derivedTeamCount === null
    ) {
      return
    }

    const nowIso = new Date().toISOString()

    if (currentEventId.value === eventId) {
      const nextMatches =
        incomingPlayoffMatches.length > 0 ? incomingPlayoffMatches : cachedOfficialSnapshot.value
      const nextAlliances =
        incomingAlliances.length > 0 ? incomingAlliances : cachedOfficialAlliances.value
      const nextTeamCount =
        derivedTeamCount ?? cachedOfficialTeamCount.value ?? lastOfficialTeamCount.value

      const newSig = computeOfficialBundleSignature(nextMatches, nextAlliances, nextTeamCount)
      const activeSig = computeOfficialBundleSignature(
        lastOfficialSnapshot.value,
        lastOfficialAlliances.value,
        lastOfficialTeamCount.value
      )

      cachedOfficialSnapshot.value = cloneOfficialMatches(nextMatches)
      cachedOfficialAlliances.value = cloneOfficialAlliances(nextAlliances)
      cachedOfficialTeamCount.value = nextTeamCount
      cachedOfficialSyncAt.value = nowIso
      if (newSig !== activeSig) {
        hasCachedUpdate.value = true
      }
      saveEventState(eventId)
      return
    }

    if (typeof localStorage === 'undefined') return
    const existing = readPersistedState(eventId)
    const initialSize: BracketSize =
      existing?.bracketSize ??
      (derivedTeamCount !== null
        ? inferPlayoffFormatFromOfficialData({ teamCount: derivedTeamCount }).bracketSize
        : 4)
    const baseState: PersistedPlayoffState = existing ?? {
      bracketSize: initialSize,
      allianceSize: 2,
      alliances: createEmptyAlliances(initialSize, 2),
      overrides: {},
      scenarios: [],
      lastOfficialSnapshot: [],
      lastOfficialAlliances: [],
      lastOfficialTeamCount: derivedTeamCount,
      lastOfficialSyncAt: null,
      cachedOfficialSnapshot: [],
      cachedOfficialAlliances: [],
      cachedOfficialTeamCount: null,
      cachedOfficialSyncAt: null,
      hasCachedUpdate: false,
      wasOfflineOrFailed: false,
      viewMode: 'bracket',
      highlightedAlliance: null
    }

    const nextMatches =
      incomingPlayoffMatches.length > 0 ? incomingPlayoffMatches : baseState.cachedOfficialSnapshot
    const nextAlliances =
      incomingAlliances.length > 0 ? incomingAlliances : baseState.cachedOfficialAlliances
    const nextTeamCount =
      derivedTeamCount ?? baseState.cachedOfficialTeamCount ?? baseState.lastOfficialTeamCount

    const newSig = computeOfficialBundleSignature(nextMatches, nextAlliances, nextTeamCount)
    const activeSig = computeOfficialBundleSignature(
      baseState.lastOfficialSnapshot,
      baseState.lastOfficialAlliances,
      baseState.lastOfficialTeamCount
    )

    const updatedPayload: PersistedPlayoffState = {
      ...baseState,
      cachedOfficialSnapshot: cloneOfficialMatches(nextMatches),
      cachedOfficialAlliances: cloneOfficialAlliances(nextAlliances),
      cachedOfficialTeamCount: nextTeamCount,
      cachedOfficialSyncAt: nowIso,
      hasCachedUpdate: baseState.hasCachedUpdate || newSig !== activeSig
    }
    try {
      localStorage.setItem(getStorageKey(eventId), JSON.stringify(updatedPayload))
    } catch (e) {
      console.warn('[PlayoffStore] Failed to persist ingested cache:', e)
    }
  }

  // --- Scenarios & File Export / Import ---
  function saveScenario(name: string): PlayoffScenario {
    const trimmed = name.trim() || `Scenario ${scenarios.value.length + 1}`
    const now = new Date().toISOString()
    const scenario: PlayoffScenario = {
      id: `scn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      createdAt: now,
      updatedAt: now,
      bracketSize: bracketSize.value,
      allianceSize: allianceSize.value,
      alliances: cloneAlliances(alliances.value),
      overrides: { ...overrides.value }
    }
    scenarios.value = [...scenarios.value, scenario]
    saveEventState()
    return scenario
  }

  function loadScenario(id: string): boolean {
    const found = scenarios.value.find((s) => s.id === id)
    if (!found) return false

    const before = captureParticipantPairs(projections.value)
    bracketSize.value = found.bracketSize
    allianceSize.value = found.allianceSize
    alliances.value = normalizeAlliances(found.alliances, found.bracketSize, found.allianceSize)
    overrides.value = { ...found.overrides }

    if (highlightedAlliance.value !== null && highlightedAlliance.value > found.bracketSize) {
      highlightedAlliance.value = null
    }

    commitTopologyOrRosterChange(before)
    return true
  }

  function deleteScenario(id: string): boolean {
    const next = scenarios.value.filter((s) => s.id !== id)
    if (next.length === scenarios.value.length) return false
    scenarios.value = next
    saveEventState()
    return true
  }

  function buildPlayoffPackageFile(eventId?: string): PlayoffPackageFile {
    const eid = eventId || currentEventId.value || undefined
    const evt = eid
      ? (eventStore.events.find((e) => e.id === eid) ??
        (eventStore.currentEvent?.id === eid ? eventStore.currentEvent : null))
      : null

    return {
      format: PLAYOFF_PACKAGE_FORMAT,
      version: PLAYOFF_PACKAGE_VERSION,
      exportedAt: new Date().toISOString(),
      eventMeta: {
        ...(eid ? { eventId: eid } : {}),
        ...(evt?.name ? { eventName: evt.name } : {}),
        ftcYear: evt?.ftcYear ?? null,
        ftcEventCode: evt?.ftcEventCode ?? null
      },
      bracketSize: bracketSize.value,
      allianceSize: allianceSize.value,
      alliances: cloneAlliances(alliances.value),
      overrides: { ...overrides.value },
      scenarios: scenarios.value.map((s) => ({
        ...s,
        alliances: cloneAlliances(s.alliances),
        overrides: { ...s.overrides }
      })),
      ...(lastOfficialSnapshot.value.length > 0
        ? { lastOfficialSnapshot: cloneOfficialMatches(lastOfficialSnapshot.value) }
        : {}),
      ...(lastOfficialAlliances.value.length > 0
        ? { lastOfficialAlliances: cloneOfficialAlliances(lastOfficialAlliances.value) }
        : {}),
      ...(lastOfficialTeamCount.value !== null
        ? { lastOfficialTeamCount: lastOfficialTeamCount.value }
        : {}),
      lastOfficialSyncAt: lastOfficialSyncAt.value
    }
  }

  function exportPlayoffFile(eventId?: string): PlayoffExportResult {
    const pkg = buildPlayoffPackageFile(eventId)
    const rawBase =
      pkg.eventMeta?.ftcEventCode ||
      pkg.eventMeta?.eventName ||
      pkg.eventMeta?.eventId ||
      'Playoff'
    const baseSegment = sanitizeFileSegment(rawBase)
    const dateTag = formatDateTag(new Date(), true)
    const filename = `${baseSegment}_playoff_${dateTag}.playoff.json`
    const json = JSON.stringify(pkg, null, 2)
    triggerFileDownload(filename, json, 'application/json')
    return {
      filename,
      packageData: pkg,
      json
    }
  }

  function importPlayoffFile(
    eventId: string,
    rawJson: string,
    mode: 'replace' | 'as_scenario',
    scenarioName?: string
  ): PlayoffImportResult {
    const pkg = validatePlayoffPackageJson(rawJson)
    if (!eventId) {
      throw new Error('Target eventId is required to import playoff package')
    }
    if (currentEventId.value !== eventId) {
      loadEventState(eventId)
    }

    if (mode === 'as_scenario') {
      const now = new Date().toISOString()
      const resolvedName =
        scenarioName?.trim() ||
        pkg.eventMeta?.eventName?.trim() ||
        pkg.eventMeta?.ftcEventCode?.trim() ||
        `Imported Scenario ${scenarios.value.length + 1}`

      const importedScenario: PlayoffScenario = {
        id: `scn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        name: resolvedName,
        createdAt: now,
        updatedAt: now,
        bracketSize: pkg.bracketSize,
        allianceSize: pkg.allianceSize,
        alliances: cloneAlliances(pkg.alliances),
        overrides: { ...pkg.overrides }
      }
      scenarios.value = [...scenarios.value, importedScenario]
      saveEventState(eventId)
      return {
        mode: 'as_scenario',
        scenario: importedScenario
      }
    }

    // mode === 'replace'
    bracketSize.value = pkg.bracketSize
    allianceSize.value = pkg.allianceSize
    alliances.value = normalizeAlliances(pkg.alliances, pkg.bracketSize, pkg.allianceSize)
    overrides.value = { ...pkg.overrides }
    scenarios.value = pkg.scenarios.map((s) => ({
      ...s,
      alliances: cloneAlliances(s.alliances),
      overrides: { ...s.overrides }
    }))

    if (highlightedAlliance.value !== null && highlightedAlliance.value > pkg.bracketSize) {
      highlightedAlliance.value = null
    }

    if (pkg.lastOfficialSnapshot && pkg.lastOfficialSnapshot.length > 0) {
      lastOfficialSnapshot.value = cloneOfficialMatches(pkg.lastOfficialSnapshot)
      cachedOfficialSnapshot.value = cloneOfficialMatches(pkg.lastOfficialSnapshot)
      lastOfficialSyncAt.value = pkg.lastOfficialSyncAt ?? null
      cachedOfficialSyncAt.value = pkg.lastOfficialSyncAt ?? null
      officialSyncStatus.value = 'offline_cached'
      officialSyncError.value = null
      mergePlayoffMatchesIntoRecordStore(lastOfficialSnapshot.value, eventId)
    } else {
      lastOfficialSnapshot.value = []
      cachedOfficialSnapshot.value = []
      lastOfficialSyncAt.value = null
      cachedOfficialSyncAt.value = null
      officialSyncStatus.value = 'idle'
      officialSyncError.value = null
    }

    lastOfficialAlliances.value = pkg.lastOfficialAlliances
      ? cloneOfficialAlliances(pkg.lastOfficialAlliances)
      : []
    cachedOfficialAlliances.value = cloneOfficialAlliances(lastOfficialAlliances.value)
    lastOfficialTeamCount.value = pkg.lastOfficialTeamCount ?? null
    cachedOfficialTeamCount.value = lastOfficialTeamCount.value
    hasCachedUpdate.value = false
    wasOfflineOrFailed.value = false

    overrides.value = pruneStaleOverrides(
      template.value,
      alliances.value,
      overrides.value,
      officialResultsByMatch.value,
      teamStrengthMap.value
    )
    saveEventState(eventId)
    scheduleSimulation()

    return {
      mode: 'replace'
    }
  }

  // --- Navigation & AI Context Helpers ---
  function setViewMode(mode: PlayoffViewMode): void {
    if (!VALID_VIEW_MODES.includes(mode)) return
    viewMode.value = mode
    saveEventState()
  }

  function setHighlightedAlliance(num: number | null): void {
    if (
      num !== null &&
      (!Number.isInteger(num) || num < 1 || num > bracketSize.value)
    ) {
      return
    }
    if (highlightedAlliance.value === num) return
    highlightedAlliance.value = num
    saveEventState()
    scheduleSimulation()
  }

  function requestPlayoffTabFocus(): void {
    focusTabSignal.value += 1
  }

  function buildAiContextText(eventId?: string): string {
    const targetEid = eventId || currentEventId.value
    const useActive = !targetEid || targetEid === currentEventId.value

    let bSize = bracketSize.value
    let aSize = allianceSize.value
    let currentAlliances = alliances.value
    let currentOverrides = overrides.value
    let currentOfficialMatches = effectiveOfficialMatches.value
    let currentSyncStatus = officialSyncStatus.value
    let currentSyncAt = lastOfficialSyncAt.value
    let currentSim = simulation.value
    let currentSwings = swingMatches.value
    let currentTargetAlliance = resolveSimulationTargetAlliance()

    if (!useActive && targetEid) {
      const stored = readPersistedState(targetEid)
      if (!stored) return ''
      bSize = stored.bracketSize
      aSize = stored.allianceSize
      currentAlliances = stored.alliances
      currentOverrides = stored.overrides
      currentOfficialMatches = stored.lastOfficialSnapshot
      currentSyncStatus = stored.lastOfficialSnapshot.length > 0 ? 'offline_cached' : 'idle'
      currentSyncAt = stored.lastOfficialSyncAt
      currentSim = null
      currentSwings = []
      currentTargetAlliance = stored.highlightedAlliance ?? 1
    }

    const hasAnyTeam = currentAlliances.some((a) => getRosterTeams(a).length > 0)
    const hasOverrides = Object.keys(currentOverrides).length > 0
    const hasOfficial = currentOfficialMatches.length > 0
    if (!hasAnyTeam && !hasOverrides && !hasOfficial) {
      return ''
    }

    const activeTemplate = getPlayoffBracketTemplate(bSize)
    const strengthMap = useActive
      ? teamStrengthMap.value
      : buildTeamStrengthMap(
          [],
          recordStore.records.filter((r) => !r.eventId || r.eventId === targetEid),
          pitStore.activeRecords.filter((p) => !p.eventId || p.eventId === targetEid)
        )
    const officialResults = useActive
      ? officialResultsByMatch.value
      : matchOfficialPlayoffResults(activeTemplate, currentAlliances, currentOfficialMatches)
    const activeProjections = useActive
      ? projections.value
      : resolveProjectedBracket(
          activeTemplate,
          currentAlliances,
          currentOverrides,
          officialResults,
          strengthMap
        )
    const champ = getBracketChampion(activeTemplate, activeProjections)

    const lines: string[] = []
    lines.push('[Playoff Bracket & Simulation Snapshot]')
    lines.push(
      `Format: ${bSize}-Alliance Double Elimination (${aSize}-Robot) | Sync: ${currentSyncStatus}${currentSyncAt ? ` (${currentSyncAt})` : ''}`
    )

    if (useActive && duplicateTeams.value.length > 0) {
      lines.push(`Duplicate Team Warning: ${duplicateTeams.value.map((t) => `#${t}`).join(', ')}`)
    }
    if (useActive && bannedTeamsInRoster.value.length > 0) {
      lines.push(`Banned Team Alert: ${bannedTeamsInRoster.value.map((t) => `#${t}`).join(', ')}`)
    }

    lines.push('Alliances:')
    for (const alliance of currentAlliances) {
      const teamsStr = alliance.teams
        .map((t) => (t !== null ? `#${t}` : 'TBD'))
        .join(', ')
      const activePair = getActivePair(alliance)
      const evalStrength = evaluateAllianceStrength(alliance, strengthMap)
      const starterNote =
        aSize === 3 && activePair.length > 0
          ? ` [Starters: ${activePair.map((t) => `#${t}`).join(', ')}]`
          : ''
      lines.push(
        `- A${alliance.number}: ${teamsStr}${starterNote} | Exp ${evalStrength.meanScore} pts (A:${evalStrength.autoMean}/T:${evalStrength.teleopMean}/E:${evalStrength.endgameMean}, SwarmRP:${evalStrength.hasSwarmRp ? 'Yes' : 'No'}, Risk:${Math.round(evalStrength.combinedBrokenRisk * 100)}%)`
      )
    }

    const overrideEntries = Object.entries(currentOverrides)
    lines.push(
      `Manual Overrides: ${overrideEntries.length > 0 ? overrideEntries.map(([mId, w]) => `${mId}=${w}`).join(', ') : 'None'}`
    )
    lines.push(`Projected Champion: ${champ !== null ? `Alliance ${champ}` : 'TBD'}`)

    lines.push('Projected Bracket:')
    for (const p of activeProjections) {
      if (p.isSkippedReset) {
        lines.push(`- ${p.matchId} (${p.node.roundLabel}): Skipped (Upper champion won Final 1)`)
        continue
      }
      const redLabel = p.redAllianceNumber !== null ? `A${p.redAllianceNumber}` : 'TBD'
      const blueLabel = p.blueAllianceNumber !== null ? `A${p.blueAllianceNumber}` : 'TBD'
      const winnerLabel =
        p.effectiveWinner === 'red'
          ? redLabel
          : p.effectiveWinner === 'blue'
            ? blueLabel
            : 'TBD'

      let statusTag = 'PENDING'
      if (p.sourceState === 'manual') {
        statusTag = p.officialResult
          ? `MANUAL OVERRIDE (Official ${p.officialResult.redScore}-${p.officialResult.blueScore})`
          : 'MANUAL OVERRIDE'
      } else if (p.sourceState === 'official' && p.officialResult) {
        statusTag = `OFFICIAL ${p.officialResult.redScore}-${p.officialResult.blueScore}`
      } else if (p.sourceState === 'predicted') {
        statusTag = `PREDICTED ${Math.round(p.redWinProb * 100)}%/${Math.round(p.blueWinProb * 100)}%`
      }

      lines.push(
        `- ${p.matchId} (${p.node.roundLabel}): ${redLabel} vs ${blueLabel} -> ${winnerLabel} [${statusTag}]`
      )
    }

    if (currentSim) {
      const sortedOdds = Object.values(currentSim.allianceOdds).sort(
        (a, b) => b.titleProb - a.titleProb || a.allianceNumber - b.allianceNumber
      )
      lines.push(`Simulation Odds (${currentSim.iterations} iterations):`)
      for (const odd of sortedOdds) {
        lines.push(
          `- A${odd.allianceNumber}: Title ${(odd.titleProb * 100).toFixed(1)}%, Finals ${(odd.finalsProb * 100).toFixed(1)}%, Top3 ${(odd.top3Prob * 100).toFixed(1)}%, ExpPts ${odd.expectedPlayoffPoints}`
        )
      }
      if (currentSim.topFinalsMatchups.length > 0) {
        const matchupsStr = currentSim.topFinalsMatchups
          .map((m) => `A${m.allianceA} vs A${m.allianceB} (${(m.prob * 100).toFixed(1)}%)`)
          .join(', ')
        lines.push(`Top Finals Matchups: ${matchupsStr}`)
      }
    }

    if (currentSwings.length > 0) {
      lines.push(`Top Swing Matches (Focus A${currentTargetAlliance ?? 1}):`)
      for (const s of currentSwings.slice(0, 3)) {
        const rLbl = s.redAllianceNumber !== null ? `A${s.redAllianceNumber}` : 'TBD'
        const bLbl = s.blueAllianceNumber !== null ? `A${s.blueAllianceNumber}` : 'TBD'
        lines.push(
          `- ${s.matchId} (${rLbl} vs ${bLbl}): ${(s.swingDelta * 100).toFixed(1)}% title swing (Red win: ${(s.titleProbIfRedWins * 100).toFixed(1)}%, Blue win: ${(s.titleProbIfBlueWins * 100).toFixed(1)}%)`
        )
      }
    }

    return lines.join('\n')
  }

  function captureSnapshot(eventId?: string): PersistedPlayoffState {
    const eid = eventId || currentEventId.value
    if (eid && currentEventId.value !== eid) {
      loadEventState(eid)
    }
    return {
      bracketSize: bracketSize.value,
      allianceSize: allianceSize.value,
      alliances: cloneAlliances(alliances.value),
      overrides: { ...overrides.value },
      scenarios: scenarios.value.map((s) => ({
        ...s,
        alliances: cloneAlliances(s.alliances),
        overrides: { ...s.overrides }
      })),
      lastOfficialSnapshot: cloneOfficialMatches(lastOfficialSnapshot.value),
      lastOfficialAlliances: cloneOfficialAlliances(lastOfficialAlliances.value),
      lastOfficialTeamCount: lastOfficialTeamCount.value,
      lastOfficialSyncAt: lastOfficialSyncAt.value,
      cachedOfficialSnapshot: cloneOfficialMatches(cachedOfficialSnapshot.value),
      cachedOfficialAlliances: cloneOfficialAlliances(cachedOfficialAlliances.value),
      cachedOfficialTeamCount: cachedOfficialTeamCount.value,
      cachedOfficialSyncAt: cachedOfficialSyncAt.value,
      hasCachedUpdate: hasCachedUpdate.value,
      wasOfflineOrFailed: wasOfflineOrFailed.value,
      viewMode: viewMode.value,
      highlightedAlliance: highlightedAlliance.value
    }
  }

  function restoreSnapshot(eventId: string, snapshot: PersistedPlayoffState): void {
    if (!eventId || !snapshot) return
    registerNetworkListeners()
    officialSyncSeq += 1
    currentEventId.value = eventId

    const nextBracketSize: BracketSize = VALID_BRACKET_SIZES.includes(snapshot.bracketSize)
      ? snapshot.bracketSize
      : 4
    const nextAllianceSize: AllianceSize = VALID_ALLIANCE_SIZES.includes(snapshot.allianceSize)
      ? snapshot.allianceSize
      : 2

    bracketSize.value = nextBracketSize
    allianceSize.value = nextAllianceSize
    alliances.value = normalizeAlliances(snapshot.alliances, nextBracketSize, nextAllianceSize)
    overrides.value = sanitizeOverrides(snapshot.overrides)
    scenarios.value = sanitizeScenarios(snapshot.scenarios)
    viewMode.value = VALID_VIEW_MODES.includes(snapshot.viewMode) ? snapshot.viewMode : 'bracket'
    highlightedAlliance.value =
      typeof snapshot.highlightedAlliance === 'number' &&
      Number.isInteger(snapshot.highlightedAlliance) &&
      snapshot.highlightedAlliance >= 1 &&
      snapshot.highlightedAlliance <= nextBracketSize
        ? snapshot.highlightedAlliance
        : null

    lastOfficialSnapshot.value = cloneOfficialMatches(filterPlayoffMatches(snapshot.lastOfficialSnapshot))
    lastOfficialAlliances.value = cloneOfficialAlliances(snapshot.lastOfficialAlliances)
    lastOfficialTeamCount.value = normalizeTeamCount(snapshot.lastOfficialTeamCount)
    lastOfficialSyncAt.value = typeof snapshot.lastOfficialSyncAt === 'string' ? snapshot.lastOfficialSyncAt : null

    cachedOfficialSnapshot.value = cloneOfficialMatches(filterPlayoffMatches(snapshot.cachedOfficialSnapshot))
    cachedOfficialAlliances.value = cloneOfficialAlliances(snapshot.cachedOfficialAlliances)
    cachedOfficialTeamCount.value = normalizeTeamCount(snapshot.cachedOfficialTeamCount)
    cachedOfficialSyncAt.value = typeof snapshot.cachedOfficialSyncAt === 'string' ? snapshot.cachedOfficialSyncAt : null

    hasCachedUpdate.value = Boolean(snapshot.hasCachedUpdate)
    wasOfflineOrFailed.value = Boolean(snapshot.wasOfflineOrFailed)
    officialSyncStatus.value =
      lastOfficialSnapshot.value.length > 0 || lastOfficialAlliances.value.length > 0
        ? (wasOfflineOrFailed.value ? 'offline_cached' : 'live')
        : 'idle'
    officialSyncError.value = null

    saveEventState(eventId)
    scheduleSimulation()
  }

  function resetMemoryState(): void {
    unregisterNetworkListeners()
    officialSyncSeq += 1
    simRequestSeq += 1
    silentRefreshInFlight = false
    terminatePlayoffWorker()

    currentEventId.value = null
    bracketSize.value = 4
    allianceSize.value = 2
    alliances.value = createEmptyAlliances(4, 2)
    overrides.value = {}
    scenarios.value = []
    viewMode.value = 'bracket'
    highlightedAlliance.value = null
    lastOfficialSnapshot.value = []
    lastOfficialAlliances.value = []
    lastOfficialTeamCount.value = null
    lastOfficialSyncAt.value = null
    cachedOfficialSnapshot.value = []
    cachedOfficialAlliances.value = []
    cachedOfficialTeamCount.value = null
    cachedOfficialSyncAt.value = null
    hasCachedUpdate.value = false
    wasOfflineOrFailed.value = false
    officialSyncStatus.value = 'idle'
    officialSyncError.value = null
    simulation.value = null
    swingMatches.value = []
    isSimulating.value = false
  }

  // Why: Re-run Monte Carlo when incoming scouting/pit/official scores shift team strength
  // or official playoff outcomes while alliances are populated, using a lightweight string signature.
  const reactiveSimInputSig = computed<string>(() => {
    if (!currentEventId.value) return ''
    if (!alliances.value.some((a) => getRosterTeams(a).length > 0)) return ''
    const strengthParts: string[] = []
    for (const [teamNum, s] of teamStrengthMap.value.entries()) {
      strengthParts.push(`${teamNum}:${s.meanScore.toFixed(1)}:${s.stdDev.toFixed(1)}:${s.brokenRate.toFixed(2)}`)
    }
    strengthParts.sort()
    const officialParts = Object.entries(officialResultsByMatch.value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, r]) => `${id}:${r.winner}:${r.redScore}-${r.blueScore}`)
    return `${currentEventId.value}|${strengthParts.join(',')}|${officialParts.join(',')}`
  })

  watch(reactiveSimInputSig, (nextSig, prevSig) => {
    if (!nextSig || nextSig === prevSig) return
    scheduleSimulation()
  })

  return {
    // State
    currentEventId,
    bracketSize,
    allianceSize,
    alliances,
    overrides,
    scenarios,
    viewMode,
    highlightedAlliance,
    lastOfficialSnapshot,
    lastOfficialAlliances,
    lastOfficialTeamCount,
    lastOfficialSyncAt,
    cachedOfficialSnapshot,
    cachedOfficialAlliances,
    cachedOfficialTeamCount,
    cachedOfficialSyncAt,
    hasCachedUpdate,
    wasOfflineOrFailed,
    officialSyncStatus,
    officialSyncError,
    simulation,
    swingMatches,
    isSimulating,
    focusTabSignal,
    // Computed
    template,
    teamStrengthMap,
    officialResultsByMatch,
    officialSchedulesByMatch,
    projections,
    championAllianceNumber,
    duplicateTeams,
    bannedTeamsInRoster,
    effectiveOfficialMatches,
    // Actions
    loadEventState,
    saveEventState,
    captureSnapshot,
    restoreSnapshot,
    setBracketSize,
    setAllianceSize,
    setAllianceTeam,
    setAllianceRoster,
    setAllianceStarters,
    setMatchOverride,
    clearAllOverrides,
    restoreOfficialForMatch,
    syncOfficialNow,
    silentRefreshOfficialCache,
    ingestOfficialDataIntoCache,
    saveScenario,
    loadScenario,
    deleteScenario,
    buildPlayoffPackageFile,
    exportPlayoffFile,
    importPlayoffFile,
    setViewMode,
    setHighlightedAlliance,
    requestPlayoffTabFocus,
    buildAiContextText,
    scheduleSimulation,
    resetMemoryState
  }
})
