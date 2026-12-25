import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/services/api'
import * as ftcApi from '@/services/ftcApi'
import { useEventStore } from '@/stores/events'
import { usePitScoutStore } from '@/stores/pitScout'
import {
  PLAYOFF_PACKAGE_FORMAT,
  PLAYOFF_PACKAGE_VERSION,
  PLAYOFF_STORAGE_PREFIX,
  usePlayoffStore
} from '@/stores/playoff'
import { useRecordStore } from '@/stores/records'
import type { OfficialAlliance, OfficialMatch, RankingRow, ScoutingEvent } from '@/types'
import * as offlineSync from '@/utils/offlineSync'

vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api')
  return {
    ...actual,
    fetchFtcMatches: vi.fn(),
    fetchFtcAlliances: vi.fn(async () => []),
    fetchFtcTeams: vi.fn(async () => []),
    isStaticCloudHost: vi.fn(() => false),
    listRecords: vi.fn(async () => []),
    saveRecord: vi.fn(),
    syncRecords: vi.fn(),
    fetchBannedTeams: vi.fn(async () => []),
    fetchEventTags: vi.fn(async () => [])
  }
})

vi.mock('@/services/ftcApi', () => ({
  fetchEventMatches: vi.fn(async () => []),
  fetchEventAdvancement: vi.fn(async () => [])
}))

function makeEvent(overrides: Partial<ScoutingEvent> = {}): ScoutingEvent {
  return {
    id: overrides.id ?? 'evt-1',
    name: overrides.name ?? 'CN Championship',
    inviteCode: overrides.inviteCode ?? 'CNCMP1',
    hostId: overrides.hostId ?? 'host-1',
    ftcYear: overrides.ftcYear ?? 2026,
    ftcEventCode: overrides.ftcEventCode ?? 'CNCMP'
  }
}

function makeRanking(teamNumber: number, avgRating: number): RankingRow {
  return {
    teamNumber,
    matchCount: 4,
    avgAutoScore: Math.round(avgRating * 0.25),
    avgTeleopScore: Math.round(avgRating * 0.55),
    avgEndgameScore: Math.round(avgRating * 0.2),
    avgMobilityRpPts: 8,
    maxScore: avgRating + 10,
    avgRating,
    brokenCount: 0,
    trend: 'stable'
  }
}

function makeOfficialMatch(params: {
  matchNum: number
  tournamentLevel: 'QUALIFICATION' | 'PLAYOFF'
  series?: number
  redTeams: number[]
  blueTeams: number[]
  scores: { red: number; blue: number } | null
}): OfficialMatch {
  return {
    matchNum: params.matchNum,
    tournamentLevel: params.tournamentLevel,
    series: params.series ?? (params.tournamentLevel === 'PLAYOFF' ? 1 : 0),
    scores: params.scores
      ? {
          red: {
            penaltyPointsCommitted: 0,
            totalPointsNp: params.scores.red,
            finalScore: params.scores.red
          },
          blue: {
            penaltyPointsCommitted: 0,
            totalPointsNp: params.scores.blue,
            finalScore: params.scores.blue
          }
        }
      : null,
    teams: [
      ...params.redTeams.map((teamNumber) => ({ teamNumber, alliance: 'Red', onField: true })),
      ...params.blueTeams.map((teamNumber) => ({ teamNumber, alliance: 'Blue', onField: true }))
    ]
  }
}

async function flushAsyncWork(): Promise<void> {
  await vi.advanceTimersByTimeAsync(120)
  await Promise.resolve()
  await Promise.resolve()
}

describe('usePlayoffStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
    vi.stubGlobal('navigator', { onLine: true, hardwareConcurrency: 4 })
  })

  afterEach(() => {
    const store = usePlayoffStore()
    store.resetMemoryState()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('starts strictly empty with zero auto-picking even when rankings exist, and isolates persistence per event', () => {
    const recordStore = useRecordStore()
    recordStore.currentEventId = 'evt-A'
    recordStore.records = [
      {
        id: 'r1',
        eventId: 'evt-A',
        scoutId: 's1',
        scoutName: 'Scout',
        matchNumber: 1,
        teamNumber: 101,
        autoScore: 20,
        teleopScore: 50,
        endgameScore: 20,
        totalScore: 90,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
        isBroken: false,
        version: 1
      }
    ]

    const store = usePlayoffStore()
    store.loadEventState('evt-A')

    expect(store.bracketSize).toBe(4)
    expect(store.allianceSize).toBe(2)
    expect(store.alliances).toEqual([
      { number: 1, teams: [null, null] },
      { number: 2, teams: [null, null] },
      { number: 3, teams: [null, null] },
      { number: 4, teams: [null, null] }
    ])
    expect(store.simulation).toBeNull()

    store.setAllianceRoster(1, [101, 102])
    store.setMatchOverride('M1', 'red')
    expect(localStorage.getItem(`${PLAYOFF_STORAGE_PREFIX}evt-A`)).not.toBeNull()

    // Switch to evt-B: must be empty and isolated from evt-A
    store.loadEventState('evt-B')
    expect(store.currentEventId).toBe('evt-B')
    expect(store.alliances[0].teams).toEqual([null, null])
    expect(store.overrides).toEqual({})

    // Reload evt-A from localStorage
    setActivePinia(createPinia())
    const reloaded = usePlayoffStore()
    reloaded.loadEventState('evt-A')
    expect(reloaded.alliances[0].teams).toEqual([101, 102])
    expect(reloaded.overrides).toEqual({ M1: 'red' })

    // Zero backend mutations called
    expect(api.saveRecord).not.toHaveBeenCalled()
    expect(api.syncRecords).not.toHaveBeenCalled()
  })

  it('supports manual roster editing, duplicate/banned alerts, 2/3-robot resizing, stale downstream pruning, and async simulation', async () => {
    const recordStore = useRecordStore()
    recordStore.currentEventId = 'evt-1'
    recordStore.bannedTeams = [402]
    recordStore.records = [
      {
        id: 'r-101',
        eventId: 'evt-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 101,
        autoScore: 30,
        teleopScore: 60,
        endgameScore: 20,
        totalScore: 110,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
        isBroken: false,
        version: 1
      },
      {
        id: 'r-401',
        eventId: 'evt-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 401,
        autoScore: 5,
        teleopScore: 10,
        endgameScore: 5,
        totalScore: 20,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
        isBroken: false,
        version: 1
      }
    ]

    const store = usePlayoffStore()
    store.loadEventState('evt-1')

    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(2, [201, 202])
    store.setAllianceRoster(3, [301, 302])
    store.setAllianceRoster(4, [401, 402])

    expect(store.bannedTeamsInRoster).toEqual([402])
    expect(store.duplicateTeams).toEqual([])

    store.setAllianceTeam(2, 1, 101)
    expect(store.duplicateTeams).toEqual([101])
    store.setAllianceTeam(2, 1, 202)
    expect(store.duplicateTeams).toEqual([])

    // Resize to 3-robot and set custom starters, then back to 2-robot
    store.setAllianceSize(3)
    expect(store.alliances[0].teams).toEqual([101, 102, null])
    store.setAllianceTeam(1, 2, 103)
    store.setAllianceStarters(1, [0, 2])
    expect(store.alliances[0].starterIndices).toEqual([0, 2])

    store.setAllianceSize(2)
    expect(store.alliances[0].teams).toEqual([101, 102])
    expect(store.alliances[0].starterIndices).toBeUndefined()

    // Lock M1 = red (A1 advances to M3), lock M3 = red (picking A1 vs A2), lock M6 = red, M7 = blue
    store.setMatchOverride('M1', 'red')
    store.setMatchOverride('M2', 'red')
    store.setMatchOverride('M3', 'red')
    store.setMatchOverride('M6', 'red')
    expect(store.overrides.M3).toBe('red')

    // Flipping M1 to blue changes M3 participants (from 1v2 to 4v2) -> stale downstream M3 override must be pruned!
    store.setMatchOverride('M1', 'blue')
    expect(store.overrides.M3).toBeUndefined()
    expect(store.overrides.M1).toBe('blue')
    expect(store.overrides.M2).toBe('red')

    await flushAsyncWork()
    expect(store.isSimulating).toBe(false)
    expect(store.simulation).not.toBeNull()
    expect(store.simulation?.allianceOdds[1]).toBeDefined()
    expect(store.swingMatches.length).toBeGreaterThan(0)

    // Clear all overrides
    store.clearAllOverrides()
    expect(store.overrides).toEqual({})
  })

  it('overwrites bracket size, alliances, and overrides on single Sync click, and silently caches updates on offline -> online recovery', async () => {
    const eventStore = useEventStore()
    eventStore.events = [makeEvent({ id: 'evt-1', ftcYear: 2026, ftcEventCode: 'CNCMP' })]

    const recordStore = useRecordStore()
    recordStore.currentEventId = 'evt-1'
    recordStore.officialMatches = [
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'QUALIFICATION',
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 88, blue: 66 }
      })
    ]

    const store = usePlayoffStore()
    store.loadEventState('evt-1')
    expect(store.bracketSize).toBe(4)

    // Enter wrong manual 4-alliance lineup + manual override BEFORE official sync
    store.setAllianceRoster(1, [901, 902])
    store.setMatchOverride('M1', 'blue')

    // Official API returns 28 teams -> 6 alliances (3-robot via round2) + PLAYOFF matches
    const sixAlliances: OfficialAlliance[] = Array.from({ length: 6 }, (_, i) => {
      const seed = i + 1
      return {
        number: seed,
        captain: seed * 100 + 1,
        round1: seed * 100 + 2,
        round2: seed * 100 + 3
      }
    })
    const teams28 = Array.from({ length: 28 }, (_, i) => ({ teamNumber: 1000 + i }))

    vi.mocked(api.fetchFtcAlliances).mockResolvedValueOnce(sixAlliances)
    vi.mocked(api.fetchFtcTeams).mockResolvedValueOnce(teams28 as any)
    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [301, 302],
        blueTeams: [601, 602],
        scores: { red: 130, blue: 90 }
      }),
      makeOfficialMatch({
        matchNum: 2,
        tournamentLevel: 'PLAYOFF',
        series: 2,
        redTeams: [401, 402],
        blueTeams: [501, 502],
        scores: { red: 120, blue: 100 }
      })
    ])

    const res = await store.syncOfficialNow('evt-1')
    expect(res.status).toBe('live')
    expect(store.officialSyncStatus).toBe('live')
    expect(store.lastOfficialSyncAt).not.toBeNull()
    expect(store.hasCachedUpdate).toBe(false)

    // Must call api.fetchFtcMatches(..., 'playoff') + fetchFtcAlliances + fetchFtcTeams, NOT ftcApi.fetchEventMatches
    expect(api.fetchFtcMatches).toHaveBeenCalledWith(2026, 'CNCMP', 'playoff')
    expect(api.fetchFtcAlliances).toHaveBeenCalledWith(2026, 'CNCMP')
    expect(api.fetchFtcTeams).toHaveBeenCalledWith(2026, 'CNCMP')
    expect(ftcApi.fetchEventMatches).not.toHaveBeenCalled()

    // Full diagram overwrite: jumped to 6 alliances & 3-robot, replaced manual [901, 902], cleared overrides
    expect(store.bracketSize).toBe(6)
    expect(store.allianceSize).toBe(3)
    expect(store.alliances).toHaveLength(6)
    expect(store.alliances[0]?.teams).toEqual([101, 102, 103])
    expect(store.alliances[5]?.teams).toEqual([601, 602, 603])
    expect(store.overrides).toEqual({})
    expect(store.projections.find((p) => p.matchId === 'M1')?.sourceState).toBe('official')

    // Must preserve QUALIFICATION matches in recordStore.officialMatches
    expect(recordStore.officialMatches.filter((m) => m.tournamentLevel === 'QUALIFICATION')).toHaveLength(1)
    expect(recordStore.officialMatches.filter((m) => m.tournamentLevel === 'PLAYOFF')).toHaveLength(2)

    // Now test What-If override -> offline -> online transition silently caches update without touching active diagram
    store.setMatchOverride('M1', 'blue')
    window.dispatchEvent(new Event('offline'))

    vi.mocked(api.fetchFtcAlliances).mockResolvedValueOnce(sixAlliances)
    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [301, 302],
        blueTeams: [601, 602],
        scores: { red: 130, blue: 90 }
      }),
      makeOfficialMatch({
        matchNum: 2,
        tournamentLevel: 'PLAYOFF',
        series: 2,
        redTeams: [401, 402],
        blueTeams: [501, 502],
        scores: { red: 120, blue: 100 }
      }),
      makeOfficialMatch({
        matchNum: 3,
        tournamentLevel: 'PLAYOFF',
        series: 3,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 155, blue: 115 }
      })
    ])

    window.dispatchEvent(new Event('online'))
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    // Active screen stays untouched during silent cache refresh
    expect(store.hasCachedUpdate).toBe(true)
    expect(store.overrides.M1).toBe('blue')
    expect(store.lastOfficialSnapshot).toHaveLength(2)
    expect(store.cachedOfficialSnapshot).toHaveLength(3)

    // Going offline and clicking Sync pulls the latest silently cached bundle and overwrites entire diagram
    vi.stubGlobal('navigator', { onLine: false, hardwareConcurrency: 4 })
    const offlineSyncRes = await store.syncOfficialNow('evt-1')
    expect(offlineSyncRes.status).toBe('offline_cached')
    expect(offlineSyncRes.matchesCount).toBe(3)
    expect(store.hasCachedUpdate).toBe(false)
    expect(store.overrides).toEqual({})
    expect(store.lastOfficialSnapshot).toHaveLength(3)
    expect(store.projections.find((p) => p.matchId === 'M3')?.sourceState).toBe('official')
  })

  it('ingests official matches silently from Schedule sync before Playoff tab loads', () => {
    const store = usePlayoffStore()
    const qualAndPlayoffMatches: OfficialMatch[] = [
      ...Array.from({ length: 24 }, (_, idx) =>
        makeOfficialMatch({
          matchNum: idx + 1,
          tournamentLevel: 'QUALIFICATION',
          redTeams: [100 + idx, 200 + idx],
          blueTeams: [300 + idx, 400 + idx],
          scores: { red: 100, blue: 80 }
        })
      ),
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [100, 200],
        blueTeams: [300, 400],
        scores: { red: 145, blue: 99 }
      })
    ]

    store.ingestOfficialDataIntoCache('evt-sched-first', { matches: qualAndPlayoffMatches })
    store.loadEventState('evt-sched-first')
    expect(store.hasCachedUpdate).toBe(true)
    expect(store.cachedOfficialSnapshot).toHaveLength(1)
    expect(store.cachedOfficialTeamCount).toBeGreaterThanOrEqual(21)
  })

  it('recovers cached official snapshot on offline, network error/timeout, and static cloud host without wiping lastOfficialSnapshot', async () => {
    const store = usePlayoffStore()
    store.loadEventState('evt-offline')
    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(4, [401, 402])

    // 1. Live sync populates cache
    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 140, blue: 80 }
      })
    ])
    const liveRes = await store.syncOfficialNow('evt-offline', 2026, 'OFFCODE')
    expect(liveRes.status).toBe('live')
    const savedSyncAt = store.lastOfficialSyncAt
    expect(savedSyncAt).not.toBeNull()

    // 2. Simulate cold reload while navigator.onLine === false
    setActivePinia(createPinia())
    vi.stubGlobal('navigator', { onLine: false, hardwareConcurrency: 4 })
    const offlineStore = usePlayoffStore()
    const recordStore = useRecordStore()
    vi.mocked(api.fetchFtcMatches).mockClear()

    const offlineRes = await offlineStore.syncOfficialNow('evt-offline', 2026, 'OFFCODE')
    expect(api.fetchFtcMatches).not.toHaveBeenCalled()
    expect(offlineRes.status).toBe('offline_cached')
    expect(offlineStore.officialSyncStatus).toBe('offline_cached')
    expect(offlineStore.lastOfficialSnapshot).toHaveLength(1)
    expect(offlineStore.lastOfficialSyncAt).toBe(savedSyncAt)
    expect(recordStore.officialMatches.some((m) => m.tournamentLevel === 'PLAYOFF')).toBe(true)

    // 3. Simulate online but timeout / LocalApiTimeoutError
    vi.stubGlobal('navigator', { onLine: true, hardwareConcurrency: 4 })
    vi.mocked(api.fetchFtcMatches).mockRejectedValueOnce(
      new api.LocalApiTimeoutError('/ftc/2026/matches/OFFCODE', 8000)
    )
    const timeoutRes = await offlineStore.syncOfficialNow('evt-offline', 2026, 'OFFCODE')
    expect(timeoutRes.status).toBe('offline_cached')
    expect(offlineStore.lastOfficialSnapshot).toHaveLength(1)
    expect(offlineStore.lastOfficialSyncAt).toBe(savedSyncAt)

    // 4. Simulate static cloud host returning synthetic [] -> must NOT overwrite cached snapshot!
    vi.mocked(api.isStaticCloudHost).mockReturnValue(true)
    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([])
    const staticRes = await offlineStore.syncOfficialNow('evt-offline', 2026, 'OFFCODE')
    expect(staticRes.status).toBe('offline_cached')
    expect(offlineStore.lastOfficialSnapshot).toHaveLength(1)
    expect(offlineStore.lastOfficialSyncAt).toBe(savedSyncAt)

    // 5. Event with zero cached snapshot on error -> sets 'error'
    vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
    vi.mocked(api.fetchFtcMatches).mockRejectedValueOnce(new api.ApiError(500, '/ftc', 'GET', 'Boom'))
    const noCacheRes = await offlineStore.syncOfficialNow('evt-empty', 2026, 'NOCACHE')
    expect(noCacheRes.status).toBe('error')
    expect(offlineStore.officialSyncStatus).toBe('error')
    expect(offlineStore.officialSyncError).toContain('Boom')
  })

  it('manages scenarios and validates .playoff.json export/import round-trips in replace and as_scenario modes', async () => {
    const downloadSpy = vi.spyOn(offlineSync, 'triggerFileDownload').mockImplementation(() => {})
    const eventStore = useEventStore()
    eventStore.events = [makeEvent({ id: 'evt-pkg', name: 'Worlds Playoff', ftcEventCode: 'FTCCMP' })]

    const store = usePlayoffStore()
    store.loadEventState('evt-pkg')
    store.setBracketSize(4)
    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(2, [201, 202])
    store.setAllianceRoster(3, [301, 302])
    store.setAllianceRoster(4, [401, 402])
    store.setMatchOverride('M1', 'red')
    const scn = store.saveScenario('Baseline Plan')
    expect(store.scenarios).toHaveLength(1)

    vi.mocked(api.fetchFtcAlliances).mockResolvedValueOnce([
      { number: 1, captain: 101, round1: 102 },
      { number: 2, captain: 201, round1: 202 },
      { number: 3, captain: 301, round1: 302 },
      { number: 4, captain: 401, round1: 402 }
    ])
    vi.mocked(api.fetchFtcTeams).mockResolvedValueOnce(
      Array.from({ length: 16 }, (_, idx) => ({ teamNumber: idx + 1 })) as any
    )
    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 135, blue: 95 }
      })
    ])
    await store.syncOfficialNow('evt-pkg')
    // Sync overwrites live What-If overrides while saved Baseline Plan scenario stays intact
    expect(store.overrides).toEqual({})

    // Set a fresh post-sync What-If override before exporting
    store.setMatchOverride('M1', 'red')

    const exported = store.exportPlayoffFile('evt-pkg')
    expect(exported.filename).toMatch(/^FTCCMP_playoff_\d{8}_\d{4}\.playoff\.json$/)
    expect(exported.packageData.format).toBe(PLAYOFF_PACKAGE_FORMAT)
    expect(exported.packageData.version).toBe(PLAYOFF_PACKAGE_VERSION)
    expect(exported.packageData.lastOfficialAlliances).toHaveLength(4)
    expect(exported.packageData.lastOfficialTeamCount).toBe(16)
    expect(downloadSpy).toHaveBeenCalledWith(
      exported.filename,
      exported.json,
      'application/json'
    )

    // Test 'as_scenario' on another event preserves existing active setup
    store.loadEventState('evt-target')
    store.setAllianceRoster(1, [901, 902])
    store.setMatchOverride('M2', 'blue')
    const asScenarioRes = store.importPlayoffFile(
      'evt-target',
      exported.json,
      'as_scenario',
      'Coach Plan'
    )
    expect(asScenarioRes.mode).toBe('as_scenario')
    expect(asScenarioRes.scenario?.name).toBe('Coach Plan')
    expect(store.alliances[0].teams).toEqual([901, 902])
    expect(store.overrides).toEqual({ M2: 'blue' })
    expect(store.scenarios).toHaveLength(1)

    // Load & delete scenario
    expect(store.loadScenario(scn.id)).toBe(false) // scn belongs to evt-pkg, not evt-target
    expect(store.loadScenario(asScenarioRes.scenario!.id)).toBe(true)
    expect(store.alliances[0].teams).toEqual([101, 102])
    expect(store.deleteScenario(asScenarioRes.scenario!.id)).toBe(true)
    expect(store.scenarios).toHaveLength(0)

    // Test 'replace' restores alliances, overrides, scenarios, official snapshot, and official alliances
    store.loadEventState('evt-replace')
    const replaceRes = store.importPlayoffFile('evt-replace', exported.json, 'replace')
    expect(replaceRes.mode).toBe('replace')
    expect(store.alliances[0].teams).toEqual([101, 102])
    expect(store.overrides).toEqual({ M1: 'red' })
    expect(store.scenarios).toHaveLength(1)
    expect(store.lastOfficialSnapshot).toHaveLength(1)
    expect(store.lastOfficialAlliances).toHaveLength(4)
    expect(store.lastOfficialTeamCount).toBe(16)
    expect(store.officialSyncStatus).toBe('offline_cached')

    // Strict schema validation rejects malformed / invalid payloads without mutating store
    const invalidPayloads = [
      '{not-json',
      'null',
      JSON.stringify({ ...exported.packageData, format: 'SCOUTING_PRO_27_EVENT' }),
      JSON.stringify({ ...exported.packageData, version: 2 }),
      JSON.stringify({ ...exported.packageData, bracketSize: 5 }),
      JSON.stringify({ ...exported.packageData, allianceSize: 4 }),
      JSON.stringify({ ...exported.packageData, overrides: { M1: 'green' } }),
      JSON.stringify({
        ...exported.packageData,
        alliances: [{ number: 1, teams: [-5, 102] }]
      }),
      JSON.stringify({
        ...exported.packageData,
        alliances: [{ number: 99, teams: [101, 102] }]
      }),
      JSON.stringify({
        ...exported.packageData,
        scenarios: [{ id: '', name: 'bad', bracketSize: 4, allianceSize: 2, alliances: [], overrides: {} }]
      })
    ]
    for (const bad of invalidPayloads) {
      expect(() => store.importPlayoffFile('evt-replace', bad, 'replace')).toThrow()
    }
    expect(store.alliances[0].teams).toEqual([101, 102])
  })

  it('builds AI context text, updates view/highlight/focus signals, and computes teamStrengthMap scoped to event', async () => {
    const recordStore = useRecordStore()
    recordStore.currentEventId = 'evt-ai'
    recordStore.records = [
      {
        id: 'r1',
        eventId: 'evt-ai',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 101,
        autoScore: 25,
        teleopScore: 55,
        endgameScore: 20,
        totalScore: 100,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
        isBroken: false,
        version: 1
      },
      {
        id: 'r-other',
        eventId: 'evt-other',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 8888,
        autoScore: 50,
        teleopScore: 50,
        endgameScore: 50,
        totalScore: 150,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-02-01T10:00:00Z',
        updatedAt: '2026-02-01T10:00:00Z',
        isBroken: false,
        version: 1
      }
    ]
    const pitStore = usePitScoutStore()
    pitStore.currentEventId = 'evt-ai'
    pitStore.records = [
      {
        id: 'pit-201',
        eventId: 'evt-ai',
        teamNumber: 201,
        scoutId: 's1',
        scoutName: 'S1',
        drivetrainType: 'mecanum',
        weightLbs: 28,
        ballCompatibility: 'universal',
        launcherType: 'flywheel',
        flowerMechanism: 'claw',
        hasColorSensor: true,
        odometryType: 'three_wheel',
        claimedAutoScore: 20,
        claimedTeleopCycles: 8,
        claimedTeleopScore: 50,
        claimedTeleopPark: true,
        claimedEndgameScore: 10,
        claimedTotalScore: 80,
        version: 1,
        isDeleted: false
      }
    ]
    expect(recordStore.rankings.some((r) => r.teamNumber === 101)).toBe(true)

    const store = usePlayoffStore()
    store.loadEventState('evt-ai')
    expect(store.buildAiContextText('evt-ai')).toBe('')

    store.setViewMode('path')
    expect(store.viewMode).toBe('path')

    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(2, [201, 202])
    store.setAllianceRoster(3, [301, 302])
    store.setAllianceRoster(4, [401, 402])
    store.setHighlightedAlliance(2)
    store.requestPlayoffTabFocus()
    expect(store.focusTabSignal).toBe(1)

    // Scoped teamStrengthMap must include 101 & 201, and must NOT leak evt-other's 8888
    expect(store.teamStrengthMap.get(101)?.meanScore).toBe(100)
    expect(store.teamStrengthMap.get(201)?.source).toBe('pit_fallback')
    expect(store.teamStrengthMap.has(8888)).toBe(false)

    await flushAsyncWork()

    const ctx = store.buildAiContextText('evt-ai')
    expect(ctx).toContain('[Playoff Bracket & Simulation Snapshot]')
    expect(ctx).toContain('4-Alliance Double Elimination')
    expect(ctx).toContain('#101')
    expect(ctx).toContain('Simulation Odds')
    expect(ctx).toContain('Top Swing Matches (Focus A2)')

    // Helper check for rankings sanity
    const dummyRanking: RankingRow = makeRanking(101, 100)
    expect(dummyRanking.teamNumber).toBe(101)
  })

  it('preserves manual overrides on offline recovery when cached bundle matches active snapshot, and resets memory on logout', async () => {
    const store = usePlayoffStore()
    store.loadEventState('evt-offline-ov')
    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(4, [401, 402])

    vi.mocked(api.fetchFtcMatches).mockResolvedValueOnce([
      makeOfficialMatch({
        matchNum: 1,
        tournamentLevel: 'PLAYOFF',
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 140, blue: 80 }
      })
    ])
    const liveRes = await store.syncOfficialNow('evt-offline-ov', 2026, 'OFFOV')
    expect(liveRes.status).toBe('live')

    // User applies a manual What-If override after live sync
    store.setMatchOverride('M1', 'blue')
    expect(store.overrides.M1).toBe('blue')

    // Simulate network failure where cached bundle signature matches active official snapshot
    vi.stubGlobal('navigator', { onLine: false, hardwareConcurrency: 4 })
    const offlineRes = await store.syncOfficialNow('evt-offline-ov', 2026, 'OFFOV')
    expect(offlineRes.status).toBe('offline_cached')
    expect(store.officialSyncStatus).toBe('offline_cached')
    expect(store.overrides.M1).toBe('blue')

    // Verify userStore.logout() resets playoff store memory state
    const { useUserStore } = await import('@/stores/user')
    const userStore = useUserStore()
    await userStore.logout()
    expect(store.currentEventId).toBeNull()
    expect(store.overrides).toEqual({})
    expect(store.lastOfficialSnapshot).toEqual([])
  })
})
