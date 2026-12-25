import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { i18n } from '@/i18n'
import * as api from '@/services/api'
import * as offlineSync from '@/utils/offlineSync'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { useNavigationStore } from '@/stores/navigation'
import { useAiStore, createDefaultContextConfig } from '@/stores/ai'
import {
  PLAYOFF_PACKAGE_FORMAT,
  PLAYOFF_PACKAGE_VERSION,
  PLAYOFF_STORAGE_PREFIX,
  usePlayoffStore
} from '@/stores/playoff'
import { getPlayoffBracketTemplate } from '@/utils/analytics/playoffBracketTemplates'
import { buildTeamStrengthMap } from '@/utils/analytics/playoffEngine'
import {
  createPlayoffAsyncRunner,
  getAdaptiveIterations,
  type PlayoffRunnerInput,
  type WorkerLike
} from '@/utils/analytics/playoffAsyncRunner'
import { buildContextPreviewStats, buildEventDataContext } from '@/components/ai/contextBuilder'
import {
  classifyToolBatch,
  executeReadTool,
  executeTurboActions,
  getToolsForMode
} from '@/components/ai/turboAgent'
import { buildStaticSystemPrefix } from '@/components/ai/personas'
import AiContextRibbon from '@/components/ai/workspace/AiContextRibbon.vue'
import AiCopilotWorkspace from '@/components/ai/AiCopilotWorkspace.vue'
import type {
  OfficialMatch,
  RankingRow,
  ScoutingEvent,
  ScoutingRecord
} from '@/types'
import type {
  PlayoffAlliance,
  PlayoffWorkerRequest,
  PlayoffWorkerResponse
} from '@/types/playoff'

const mockRouterPush = vi.fn()
const mockRoute = { query: { tab: 'playoff' as string } }
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockRouterPush }),
  useRoute: () => mockRoute
}))

function makeEvent(overrides: Partial<ScoutingEvent> = {}): ScoutingEvent {
  return {
    id: overrides.id ?? 'evt-playoff-1',
    name: overrides.name ?? 'CN Playoff Regional',
    inviteCode: overrides.inviteCode ?? 'PLY123',
    hostId: overrides.hostId ?? 'host-1',
    ftcYear: overrides.ftcYear ?? 2026,
    ftcEventCode: overrides.ftcEventCode ?? 'CNCMP'
  }
}

function makeAlliances4(): PlayoffAlliance[] {
  return [
    { number: 1, teams: [101, 102] },
    { number: 2, teams: [201, 202] },
    { number: 3, teams: [301, 302] },
    { number: 4, teams: [401, 402] }
  ]
}

function makeRunnerInput(overrides: Record<string, 'red' | 'blue'> = {}, iterations = 40): PlayoffRunnerInput {
  const rankings: RankingRow[] = [
    { teamNumber: 101, matchCount: 5, avgAutoScore: 30, avgTeleopScore: 60, avgEndgameScore: 20, maxScore: 120, avgRating: 110, brokenCount: 0, trend: 'up' },
    { teamNumber: 102, matchCount: 5, avgAutoScore: 25, avgTeleopScore: 55, avgEndgameScore: 18, maxScore: 110, avgRating: 98, brokenCount: 0, trend: 'stable' },
    { teamNumber: 201, matchCount: 5, avgAutoScore: 22, avgTeleopScore: 50, avgEndgameScore: 16, maxScore: 100, avgRating: 88, brokenCount: 0, trend: 'stable' },
    { teamNumber: 202, matchCount: 5, avgAutoScore: 20, avgTeleopScore: 45, avgEndgameScore: 15, maxScore: 92, avgRating: 80, brokenCount: 0, trend: 'stable' },
    { teamNumber: 301, matchCount: 5, avgAutoScore: 18, avgTeleopScore: 40, avgEndgameScore: 14, maxScore: 85, avgRating: 72, brokenCount: 0, trend: 'stable' },
    { teamNumber: 302, matchCount: 5, avgAutoScore: 16, avgTeleopScore: 38, avgEndgameScore: 12, maxScore: 78, avgRating: 66, brokenCount: 0, trend: 'stable' },
    { teamNumber: 401, matchCount: 5, avgAutoScore: 12, avgTeleopScore: 30, avgEndgameScore: 10, maxScore: 65, avgRating: 52, brokenCount: 0, trend: 'down' },
    { teamNumber: 402, matchCount: 5, avgAutoScore: 10, avgTeleopScore: 28, avgEndgameScore: 8, maxScore: 58, avgRating: 46, brokenCount: 0, trend: 'down' }
  ]
  return {
    template: getPlayoffBracketTemplate(4),
    alliances: makeAlliances4(),
    overrides,
    officialResults: {},
    teamStrengthMap: buildTeamStrengthMap(rankings, [], []),
    iterations,
    targetAllianceNumber: 1,
    seed: 12345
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
          red: { penaltyPointsCommitted: 0, totalPointsNp: params.scores.red, finalScore: params.scores.red },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: params.scores.blue, finalScore: params.scores.blue }
        }
      : null,
    teams: [
      ...params.redTeams.map(teamNumber => ({ teamNumber, alliance: 'Red', onField: true })),
      ...params.blueTeams.map(teamNumber => ({ teamNumber, alliance: 'Blue', onField: true }))
    ]
  }
}

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c))
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  })
}

describe('Playoff Async Runner, Store Sync/Persistence, Context Builder & Turbo Agent', () => {
  const originalLocale = i18n.global.locale.value
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    mockRouterPush.mockClear()
    mockRoute.query.tab = 'playoff'
    i18n.global.locale.value = 'en'
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    i18n.global.locale.value = originalLocale
  })

  describe('playoffAsyncRunner: seq race discard, 60ms debounce & no-Worker Promise fallback', () => {
    it('discards out-of-order stale seq worker responses and resolves only the latest seq', async () => {
      const posted: PlayoffWorkerRequest[] = []
      const fakeWorker: WorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage: vi.fn((req: PlayoffWorkerRequest) => {
          posted.push(req)
        }),
        terminate: vi.fn()
      }

      const runner = createPlayoffAsyncRunner({
        debounceMs: 0,
        workerFactory: () => fakeWorker
      })

      const p1 = runner.run(makeRunnerInput({}))
      const p2 = runner.run(makeRunnerInput({ M1: 'blue' }))

      expect(posted).toHaveLength(2)
      expect(posted[0]!.seq).toBe(1)
      expect(posted[1]!.seq).toBe(2)
      expect(runner.getLatestSeq()).toBe(2)

      // Deliver stale seq=1 AFTER seq=2 was issued
      const dummySim = {
        iterations: 40,
        durationMs: 1,
        allianceOdds: {},
        topFinalsMatchups: []
      }
      fakeWorker.onmessage?.(
        new MessageEvent<PlayoffWorkerResponse>('message', {
          data: { seq: 1, simulation: dummySim, swingMatches: [], durationMs: 1 }
        })
      )

      expect(await p1).toBeNull()

      // Deliver latest seq=2
      fakeWorker.onmessage?.(
        new MessageEvent<PlayoffWorkerResponse>('message', {
          data: { seq: 2, simulation: { ...dummySim, iterations: 99 }, swingMatches: [], durationMs: 2 }
        })
      )

      const res2 = await p2
      expect(res2).not.toBeNull()
      expect(res2?.seq).toBe(2)
      expect(res2?.simulation.iterations).toBe(99)

      runner.terminate()
      expect(fakeWorker.terminate).toHaveBeenCalledTimes(1)
    })

    it('coalesces rapid bursts within 60ms debounce window into a single worker dispatch', async () => {
      vi.useFakeTimers()
      const posted: PlayoffWorkerRequest[] = []
      const fakeWorker: WorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage: vi.fn((req: PlayoffWorkerRequest) => {
          posted.push(req)
        }),
        terminate: vi.fn()
      }

      const runner = createPlayoffAsyncRunner({
        debounceMs: 60,
        workerFactory: () => fakeWorker
      })

      const p1 = runner.run(makeRunnerInput({}))
      vi.advanceTimersByTime(20)
      const p2 = runner.run(makeRunnerInput({ M1: 'red' }))
      vi.advanceTimersByTime(20)
      const p3 = runner.run(makeRunnerInput({ M1: 'blue' }))

      // Before 60ms after final call, nothing should have been dispatched yet
      vi.advanceTimersByTime(59)
      expect(posted).toHaveLength(0)

      // At 60ms after final call, only seq=3 is posted
      vi.advanceTimersByTime(1)
      expect(posted).toHaveLength(1)
      expect(posted[0]!.seq).toBe(3)
      expect(posted[0]!.overrides).toEqual({ M1: 'blue' })

      expect(await p1).toBeNull()
      expect(await p2).toBeNull()

      fakeWorker.onmessage?.(
        new MessageEvent<PlayoffWorkerResponse>('message', {
          data: {
            seq: 3,
            simulation: { iterations: 40, durationMs: 1, allianceOdds: {}, topFinalsMatchups: [] },
            swingMatches: [],
            durationMs: 1
          }
        })
      )

      const res3 = await p3
      expect(res3?.seq).toBe(3)
      runner.terminate()
    })

    it('falls back to async Promise simulation when Worker is unavailable and adapts iterations to hardwareConcurrency', async () => {
      vi.stubGlobal('Worker', undefined)
      vi.stubGlobal('navigator', { hardwareConcurrency: 4 })
      expect(getAdaptiveIterations()).toBe(3000)

      vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
      expect(getAdaptiveIterations()).toBe(5000)

      const runner = createPlayoffAsyncRunner({ debounceMs: 0 })
      const pStale = runner.run(makeRunnerInput({}, 50))
      const pLatest = runner.run(makeRunnerInput({ M1: 'red' }, 60))

      const [staleRes, latestRes] = await Promise.all([pStale, pLatest])
      expect(staleRes).toBeNull()
      expect(latestRes).not.toBeNull()
      expect(latestRes!.seq).toBe(2)
      expect(latestRes!.simulation.iterations).toBe(60)
      const totalTitleProb = Object.values(latestRes!.simulation.allianceOdds).reduce(
        (sum, o) => sum + o.titleProb,
        0
      )
      expect(totalTitleProb).toBeCloseTo(1, 3)
      expect(latestRes!.swingMatches.length).toBeGreaterThan(0)
      runner.terminate()
    })
  })

  describe('usePlayoffStore: local isolation, official sync, offline recovery, pruning & .playoff.json', () => {
    it('persists strictly per-event in localStorage, never auto-picks, deletes on event removal, and triggers zero WebRTC/CRDT sync', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
      vi.stubGlobal('fetch', fetchMock)
      vi.spyOn(api, 'saveRecord')
      vi.spyOn(api, 'syncRecords')

      const eventStore = useEventStore()
      eventStore.events = [makeEvent({ id: 'evt-A' }), makeEvent({ id: 'evt-B' })]
      const recordStore = useRecordStore()
      recordStore.currentEventId = 'evt-A'
      recordStore.records = [
        {
          id: 'rec-rank-1',
          eventId: 'evt-A',
          scoutId: 's1',
          scoutName: 'Scout',
          matchNumber: 1,
          teamNumber: 27570,
          autoScore: 40,
          teleopScore: 80,
          endgameScore: 30,
          totalScore: 150,
          notes: '',
          rawData: '{}',
          syncStatus: 'SYNCED',
          createdAt: '',
          updatedAt: '',
          isBroken: false,
          version: 1
        }
      ]

      const store = usePlayoffStore()
      store.loadEventState('evt-A')
      expect(store.alliances.every(a => a.teams.every(t => t === null))).toBe(true)

      store.setAllianceRoster(1, [27570, 19600])
      expect(localStorage.getItem(`${PLAYOFF_STORAGE_PREFIX}evt-A`)).not.toBeNull()
      expect(localStorage.getItem(`${PLAYOFF_STORAGE_PREFIX}evt-B`)).toBeNull()

      await eventStore.deleteEvent('evt-A')
      expect(localStorage.getItem(`${PLAYOFF_STORAGE_PREFIX}evt-A`)).toBeNull()
      expect(api.saveRecord).not.toHaveBeenCalled()
      expect(api.syncRecords).not.toHaveBeenCalled()
    })

    it('updates official snapshot without overwriting manual overrides, recovers cached snapshot offline, and prunes stale downstream locks', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('navigator', { onLine: true, hardwareConcurrency: 4 })
      const fetchFtcSpy = vi.spyOn(api, 'fetchFtcMatches')
      vi.spyOn(api, 'isStaticCloudHost').mockReturnValue(false)

      const eventStore = useEventStore()
      eventStore.events = [makeEvent({ id: 'evt-sync', ftcYear: 2026, ftcEventCode: 'CNCMP' })]

      const store = usePlayoffStore()
      store.loadEventState('evt-sync')
      store.setAllianceRoster(1, [101, 102])
      store.setAllianceRoster(2, [201, 202])
      store.setAllianceRoster(3, [301, 302])
      store.setAllianceRoster(4, [401, 402])

      // Lock M1=red (A1 advances to M3) and downstream M3=red
      store.setMatchOverride('M1', 'red')
      store.setMatchOverride('M2', 'red')
      store.setMatchOverride('M3', 'red')
      expect(store.overrides.M3).toBe('red')

      // Flipping M1 to blue changes M3 participants -> stale M3 override pruned automatically
      store.setMatchOverride('M1', 'blue')
      expect(store.overrides.M3).toBeUndefined()
      expect(store.overrides.M1).toBe('blue')

      // Official sync returns Red winning M1 (130-90) and overwrites manual override M1='blue'
      fetchFtcSpy.mockResolvedValueOnce([
        makeOfficialMatch({
          matchNum: 1,
          tournamentLevel: 'PLAYOFF',
          series: 1,
          redTeams: [101, 102],
          blueTeams: [401, 402],
          scores: { red: 130, blue: 90 }
        })
      ])
      const liveRes = await store.syncOfficialNow('evt-sync', 2026, 'CNCMP')
      expect(liveRes.status).toBe('live')
      expect(store.overrides).toEqual({})
      expect(store.projections.find(p => p.matchId === 'M1')?.sourceState).toBe('official')
      expect(store.projections.find(p => p.matchId === 'M1')?.officialResult?.winner).toBe('red')

      // Post-sync What-If override works cleanly without wiping officialResult, then offline sync overwrites from cache
      store.setMatchOverride('M1', 'blue')
      expect(store.projections.find(p => p.matchId === 'M1')?.sourceState).toBe('manual')
      expect(store.projections.find(p => p.matchId === 'M1')?.officialResult?.winner).toBe('red')

      // Offline / network error recovers cached snapshot; when signature matches active official bundle,
      // manual What-If overrides are preserved instead of wiping user work.
      vi.stubGlobal('navigator', { onLine: false, hardwareConcurrency: 4 })
      const offlineRes = await store.syncOfficialNow('evt-sync', 2026, 'CNCMP')
      expect(offlineRes.status).toBe('offline_cached')
      expect(store.officialSyncStatus).toBe('offline_cached')
      expect(store.lastOfficialSnapshot).toHaveLength(1)
      expect(store.overrides).toEqual({ M1: 'blue' })

      vi.stubGlobal('navigator', { onLine: true, hardwareConcurrency: 4 })
      fetchFtcSpy.mockRejectedValueOnce(new api.LocalApiTimeoutError('/ftc/2026/matches/CNCMP', 8000))
      const timeoutRes = await store.syncOfficialNow('evt-sync', 2026, 'CNCMP')
      expect(timeoutRes.status).toBe('offline_cached')
      expect(store.lastOfficialSnapshot).toHaveLength(1)
    })

    it('exports and imports .playoff.json in replace & as_scenario modes and rejects malformed payloads', () => {
      vi.spyOn(offlineSync, 'triggerFileDownload').mockImplementation(() => {})
      const eventStore = useEventStore()
      eventStore.events = [makeEvent({ id: 'evt-pkg', ftcEventCode: 'PKGCMP' })]

      const store = usePlayoffStore()
      store.loadEventState('evt-pkg')
      store.setBracketSize(6)
      store.setAllianceSize(3)
      store.setAllianceRoster(1, [101, 102, 103], [0, 2])
      store.setMatchOverride('M1', 'red')
      store.saveScenario('Upper Chalk')

      const exported = store.exportPlayoffFile('evt-pkg')
      expect(exported.filename.endsWith('.playoff.json')).toBe(true)
      expect(exported.packageData.format).toBe(PLAYOFF_PACKAGE_FORMAT)
      expect(exported.packageData.version).toBe(PLAYOFF_PACKAGE_VERSION)

      // Import into fresh event in as_scenario mode
      store.loadEventState('evt-other')
      const asScenario = store.importPlayoffFile('evt-other', exported.json, 'as_scenario', 'Imported Plan')
      expect(asScenario.mode).toBe('as_scenario')
      expect(asScenario.scenario?.name).toBe('Imported Plan')
      expect(store.bracketSize).toBe(4) // untouched in as_scenario mode

      // Import in replace mode
      const replaced = store.importPlayoffFile('evt-other', exported.json, 'replace')
      expect(replaced.mode).toBe('replace')
      expect(store.bracketSize).toBe(6)
      expect(store.allianceSize).toBe(3)
      expect(store.alliances[0]?.teams).toEqual([101, 102, 103])
      expect(store.alliances[0]?.starterIndices).toEqual([0, 2])
      expect(store.overrides.M1).toBe('red')

      // Invalid JSON / schema rejections
      expect(() => store.importPlayoffFile('evt-other', '{bad-json', 'replace')).toThrow()
      expect(() =>
        store.importPlayoffFile('evt-other', JSON.stringify({ ...exported.packageData, format: 'WRONG' }), 'replace')
      ).toThrow()
      expect(() =>
        store.importPlayoffFile('evt-other', JSON.stringify({ ...exported.packageData, version: 99 }), 'replace')
      ).toThrow()
      expect(() =>
        store.importPlayoffFile('evt-other', JSON.stringify({ ...exported.packageData, alliances: [] }), 'replace')
      ).toThrow()
    })
  })

  describe('contextBuilder.ts, AiContextRibbon.vue & AiCopilotWorkspace.vue Playoff integration', () => {
    it('injects playoffContextText even when all 5 base scouting arrays are empty, and suppresses it when sections.playoff === false', () => {
      const playoffSnapshot = [
        '[Playoff Bracket & Simulation Snapshot]',
        'Format: 4-Alliance Double Elimination (2-Robot) | Sync: live',
        'Alliances:',
        '- A1: #27570, #19600 | Exp 160 pts'
      ].join('\n')

      // Empty base arrays + secPlayoff enabled -> must NOT return empty notice
      const withPlayoff = buildEventDataContext({
        event: makeEvent(),
        rankings: [],
        records: [],
        pitRecords: [],
        schedules: [],
        tags: [],
        playoffContextText: playoffSnapshot
      })
      expect(withPlayoff).not.toContain('No scouting records or match data have been recorded yet')
      expect(withPlayoff).toContain('[Playoff Bracket & Simulation Snapshot]')
      expect(withPlayoff).toContain('A1: #27570, #19600')
      expect(withPlayoff).toContain('=== END OF EVENT DATA ===')

      // Empty base arrays + sections.playoff === false -> suppressed -> empty notice
      const suppressedEmpty = buildEventDataContext({
        event: makeEvent(),
        rankings: [],
        records: [],
        pitRecords: [],
        schedules: [],
        tags: [],
        playoffContextText: playoffSnapshot,
        sections: { playoff: false }
      })
      expect(suppressedEmpty).toContain('No scouting records or match data have been recorded yet')
      expect(suppressedEmpty).not.toContain('[Playoff Bracket & Simulation Snapshot]')

      // Non-empty base records + sections.playoff === false -> keeps matches, suppresses playoff
      const rec: ScoutingRecord = {
        id: 'r1',
        eventId: 'evt-playoff-1',
        scoutId: 's1',
        scoutName: 'Alice',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 20,
        teleopScore: 50,
        endgameScore: 10,
        totalScore: 80,
        notes: 'Solid',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
      const suppressedWithRecords = buildEventDataContext({
        event: makeEvent(),
        rankings: [],
        records: [rec],
        playoffContextText: playoffSnapshot,
        sections: { playoff: false }
      })
      expect(suppressedWithRecords).toContain('Team 27570')
      expect(suppressedWithRecords).not.toContain('[Playoff Bracket & Simulation Snapshot]')

      // Section ordering: Schedule -> Playoff -> Tags
      const ordered = buildEventDataContext({
        event: makeEvent(),
        rankings: [],
        records: [],
        schedules: [{ id: 's1', eventId: 'evt-playoff-1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 1, red2: 2, blue1: 3, blue2: 4 }],
        tags: [{ id: 't1', eventId: 'evt-playoff-1', teamNumber: 27570, tag: 'fast', color: 'green', isPreset: false }],
        playoffContextText: playoffSnapshot
      })
      expect(ordered.indexOf('[Match Schedule]')).toBeLessThan(ordered.indexOf('[Playoff Bracket & Simulation Snapshot]'))
      expect(ordered.indexOf('[Playoff Bracket & Simulation Snapshot]')).toBeLessThan(ordered.indexOf('[Scouter Tactical Observation Tags'))
    })

    it('clamps large playoffContextText (20k+ chars) and 100 match records within maxCharsBudget without crashing', () => {
      const largePlayoffLines = [
        '[Playoff Bracket & Simulation Snapshot]',
        'Format: 8-Alliance Double Elimination (3-Robot) | Sync: live'
      ]
      for (let i = 0; i < 240; i++) {
        largePlayoffLines.push(
          `- Line ${i + 1}: A1 (#101, #102) vs A8 (#801, #802) simulation probability breakdown and margin notes 0.72`
        )
      }
      const largePlayoffText = largePlayoffLines.join('\n')
      expect(largePlayoffText.length).toBeGreaterThan(20000)

      const hundredRecords: ScoutingRecord[] = Array.from({ length: 100 }, (_, idx) => ({
        id: `rec-budget-${idx}`,
        eventId: 'evt-playoff-1',
        scoutId: 's1',
        scoutName: 'Scout',
        matchNumber: idx + 1,
        teamNumber: 1000 + idx,
        autoScore: 20,
        teleopScore: 50,
        endgameScore: 15,
        totalScore: 85,
        notes: 'Steady qualification cycle performance across field',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }))

      const stats = buildContextPreviewStats({
        event: makeEvent(),
        rankings: [],
        records: hundredRecords,
        playoffContextText: largePlayoffText,
        maxCharsBudget: 5000
      })

      expect(stats.chars).toBeLessThanOrEqual(5000)
      expect(stats.text).toContain('[Playoff Bracket & Simulation Snapshot]')
      expect(stats.text).toContain('Playoff context truncated')
      expect(stats.text).toContain('[Detailed Match Scouting Records]')
      expect(stats.text).toContain('=== END OF EVENT DATA ===')
      expect(stats.truncatedMatchesCount).toBeGreaterThan(0)

      // Edge case: single unbroken 20k-char line in playoffContextText with 0 match records
      const singleLinePlayoff = `[Playoff Bracket & Simulation Snapshot] ${'X'.repeat(20000)}`
      const singleLineOut = buildEventDataContext({
        event: makeEvent(),
        rankings: [],
        records: [],
        playoffContextText: singleLinePlayoff,
        maxCharsBudget: 5000
      })
      expect(singleLineOut.length).toBeLessThanOrEqual(5000)
      expect(singleLineOut).toContain('[Playoff Bracket & Simulation Snapshot]')
      expect(singleLineOut).toContain('Playoff context truncated')
      expect(singleLineOut).toContain('=== END OF EVENT DATA ===')
    })

    it('renders playoff section toggle in AiContextRibbon and wires Playoff context + valid playoff tab in AiCopilotWorkspace', async () => {
      const cfg = createDefaultContextConfig()
      expect(cfg.sections.playoff).toBe(true)

      const ribbon = track(
        mount(AiContextRibbon, {
          props: {
            activePersonaId: 'strategist',
            contextConfig: cfg,
            myTeamInput: '',
            contextBadgeLabel: '~100 tok · 0T/0M'
          },
          global: { plugins: [i18n] }
        })
      )
      await ribbon.find('.btn-ctx-expand').trigger('click')
      const secPills = ribbon.findAll('.sec-pill')
      const playoffPill = secPills.find(p => p.text().trim() === i18n.global.t('ai.ctx_sec_playoff'))
      expect(playoffPill).toBeDefined()
      expect(playoffPill!.classes()).toContain('active')
      await playoffPill!.trigger('click')
      expect(ribbon.emitted('toggle-section')?.[0]).toEqual(['playoff'])

      // Now mount AiCopilotWorkspace with Playoff rosters populated and zero scouting records
      const userStore = useUserStore()
      userStore.$patch({ user: { id: 'u-ws', username: 'coach', token: 'jwt-ws' } })
      const eventStore = useEventStore()
      eventStore.setCurrentEvent(makeEvent({ id: 'evt-ws' }))
      const playoffStore = usePlayoffStore()
      playoffStore.loadEventState('evt-ws')
      playoffStore.setAllianceRoster(1, [27570, 19600])

      let capturedStreamBody: any = null
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url === '/api/users/u-ws/ai-profiles') {
            return new Response(
              JSON.stringify([
                {
                  id: 'p-ws',
                  name: 'OpenAI',
                  protocol: 'OPENAI',
                  baseUrl: 'https://api.openai.com/v1',
                  modelName: 'gpt-4o',
                  hasApiKey: true,
                  isActive: true
                }
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          }
          if (url === '/api/events/evt-ws/ai-threads' && (!init?.method || init.method === 'GET')) {
            return new Response(
              JSON.stringify([
                { id: 'th-ws', eventId: 'evt-ws', title: 'Playoff', personaId: 'strategist', pinned: false, messageCount: 0, lastMessagePreview: '' }
              ]),
              { status: 200 }
            )
          }
          if (url === '/api/events/evt-ws/ai-threads/th-ws' && (!init?.method || init.method === 'GET')) {
            return new Response(
              JSON.stringify({ id: 'th-ws', eventId: 'evt-ws', title: 'Playoff', personaId: 'strategist', pinned: false, messages: [] }),
              { status: 200 }
            )
          }
          if (url === '/api/ai/chat/stream') {
            capturedStreamBody = JSON.parse(String(init?.body || '{}'))
            return makeSseResponse(['data: {"text":"Alliance 1 #27570 looks strong."}\n\ndata: [DONE]\n\n'])
          }
          return new Response(JSON.stringify({ id: 'th-ws' }), { status: 200 })
        })
      )

      const aiStore = useAiStore()
      aiStore.setAiMode('turbo')
      const ws = track(
        mount(AiCopilotWorkspace, {
          props: { eventId: 'evt-ws', mode: 'dock' },
          global: { plugins: [i18n] }
        })
      )
      await flushPromises()

      // Context badge reflects non-zero tokens from Playoff snapshot even with 0T/0M
      expect(ws.find('.token-meter').text()).not.toContain('~0 tok')

      // Send a message -> dynamicContext contains [Playoff Bracket & Simulation Snapshot], staticSystemPrefix is cache-stable, tools are attached
      await ws.find('textarea').setValue('Analyze Alliance 1')
      await ws.find('.btn-send-stop').trigger('click')
      await flushPromises()

      expect(capturedStreamBody?.dynamicContext).toContain('[Playoff Bracket & Simulation Snapshot]')
      expect(capturedStreamBody?.dynamicContext).toContain('A1: #27570, #19600')
      expect(capturedStreamBody?.staticSystemPrefix).not.toContain('A1: #27570, #19600')
      expect(capturedStreamBody?.tools?.some((t: any) => t.name === 'playoff_set_alliance')).toBe(true)

      // Team chip click while route.query.tab === 'playoff' preserves fromTab: 'playoff'
      const navStore = useNavigationStore()
      const chip = ws.find('.team-chip[data-team="27570"]')
      expect(chip.exists()).toBe(true)
      await chip.trigger('click')
      expect(navStore.getEventPosition('evt-ws')?.fromTab).toBe('playoff')
      expect(mockRouterPush).toHaveBeenCalledWith('/event/evt-ws/team/27570')
    })
  })

  describe('turboAgent.ts: 7 Playoff actions, strict no-auto-pick validation & ask mode isolation', () => {
    it('executes all 7 playoff_* actions for non-host members, increments focusTabSignal, and rejects invalid/auto-pick inputs', async () => {
      const eventStore = useEventStore()
      eventStore.events = [makeEvent({ id: 'evt-turbo-ply', ftcYear: 2026, ftcEventCode: 'TRBCMP' })]

      const fetchFtcSpy = vi.spyOn(api, 'fetchFtcMatches').mockResolvedValueOnce([
        makeOfficialMatch({
          matchNum: 1,
          tournamentLevel: 'PLAYOFF',
          series: 1,
          redTeams: [27570, 19600],
          blueTeams: [11111, 22222],
          scores: { red: 140, blue: 95 }
        })
      ])
      vi.spyOn(api, 'isStaticCloudHost').mockReturnValue(false)

      const playoffStore = usePlayoffStore()

      // Non-host scout executes all 7 playoff_* actions
      const res = await executeTurboActions({
        eventId: 'evt-turbo-ply',
        userId: 'u-scout-nonhost',
        username: 'scout_bob',
        isHost: false,
        locale: 'en',
        actions: [
          { type: 'playoff_configure', bracketSize: 6, allianceSize: 3 },
          { type: 'playoff_set_alliance', allianceNumber: 1, teams: [27570, 19600, 12345], starterIndices: [0, 2] },
          { type: 'playoff_set_alliance', allianceNumber: 4, teams: [11111, 22222] },
          { type: 'playoff_set_alliance', allianceNumber: 5, teams: [33333, 44444] },
          { type: 'playoff_set_match_winner', matchId: 'M1', winner: 'blue' },
          { type: 'playoff_save_scenario', name: 'Upset Path' },
          { type: 'playoff_set_match_winner', matchId: 'M1', winner: 'auto' },
          { type: 'playoff_set_match_winner', matchId: 'M2', winner: 'red' },
          { type: 'playoff_clear_overrides' },
          { type: 'playoff_sync_official' },
          { type: 'playoff_switch_view', viewMode: 'path', highlightedAlliance: 1 }
        ]
      })

      expect(res.every(r => r.status === 'success')).toBe(true)
      expect(playoffStore.currentEventId).toBe('evt-turbo-ply')
      expect(playoffStore.bracketSize).toBe(6)
      expect(playoffStore.allianceSize).toBe(3)
      expect(playoffStore.alliances[0]?.teams).toEqual([27570, 19600, 12345])
      expect(playoffStore.alliances[0]?.starterIndices).toEqual([0, 2])
      expect(playoffStore.overrides).toEqual({})
      expect(playoffStore.scenarios.map(s => s.name)).toEqual(['Upset Path'])
      expect(playoffStore.viewMode).toBe('path')
      expect(playoffStore.highlightedAlliance).toBe(1)
      expect(playoffStore.officialSyncStatus).toBe('live')
      expect(fetchFtcSpy).toHaveBeenCalledWith(2026, 'TRBCMP', 'playoff')
      expect(playoffStore.focusTabSignal).toBeGreaterThanOrEqual(11)

      // Also test 'official' and null clearing on playoff_set_match_winner
      const clearRes = await executeTurboActions({
        eventId: 'evt-turbo-ply',
        userId: 'u-scout-nonhost',
        username: 'scout_bob',
        isHost: false,
        locale: 'en',
        actions: [
          { type: 'playoff_set_match_winner', matchId: 'M1', winner: 'red' },
          { type: 'playoff_set_match_winner', matchId: 'M1', winner: 'official' },
          { type: 'playoff_set_match_winner', matchId: 'M2', winner: 'blue' },
          { type: 'playoff_set_match_winner', matchId: 'M2', winner: null }
        ]
      })
      expect(clearRes.every(r => r.status === 'success')).toBe(true)
      expect(playoffStore.overrides).toEqual({})

      // Verify invalid inputs & auto-pick / auto-seed attempts return status: 'error'
      const focusBeforeErr = playoffStore.focusTabSignal
      const alliancesBeforeErr = JSON.stringify(playoffStore.alliances)
      const invalidActions = [
        { type: 'playoff_configure' },
        { type: 'playoff_configure', bracketSize: 16 },
        { type: 'playoff_configure', allianceSize: 5 },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: [] },
        { type: 'playoff_set_alliance', allianceNumber: 1 },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: [27570, 19600], autoPick: true },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: ['27570' as any] },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: [-5, 100] },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: [27570, 27570] },
        { type: 'playoff_set_alliance', allianceNumber: 9, teams: [27570] },
        { type: 'playoff_set_alliance', allianceNumber: 1, teams: [27570, 19600], starterIndices: [0, 2] },
        { type: 'playoff_set_match_winner', matchId: 'M99', winner: 'red' },
        { type: 'playoff_set_match_winner', matchId: 'M1', winner: 'purple' },
        { type: 'playoff_set_match_winner', matchId: 'M1' },
        { type: 'playoff_switch_view', viewMode: 'invalid_view' },
        { type: 'playoff_switch_view', viewMode: 'bracket', highlightedAlliance: 99 },
        { type: 'playoff_save_scenario', name: '   ' }
      ]
      for (const act of invalidActions) {
        const resSingle = await executeTurboActions({
          eventId: 'evt-turbo-ply',
          userId: 'u-scout-nonhost',
          username: 'scout_bob',
          isHost: false,
          locale: 'en',
          actions: [act]
        })
        expect(resSingle[0]?.status).toBe('error')
      }
      expect(JSON.stringify(playoffStore.alliances)).toBe(alliancesBeforeErr)
      expect(playoffStore.focusTabSignal).toBe(focusBeforeErr)
    })

    it('documents all 7 playoff_* tools with anti-auto-pick rules in tool schemas/prompts and returns M1..M15 nodes via get_playoff_state', () => {
      const enPrompt = buildStaticSystemPrefix({ personaId: 'strategist', aiMode: 'turbo', isHost: false, locale: 'en' })
      const zhPrompt = buildStaticSystemPrefix({ personaId: 'strategist', aiMode: 'turbo', isHost: false, locale: 'zh' })
      const enTools = getToolsForMode('turbo', false, 'en')
      const zhTools = getToolsForMode('turbo', false, 'zh')

      for (const actionName of [
        'playoff_configure',
        'playoff_set_alliance',
        'playoff_set_match_winner',
        'playoff_clear_overrides',
        'playoff_sync_official',
        'playoff_switch_view',
        'playoff_save_scenario'
      ]) {
        expect(enTools.some(t => t.name === actionName)).toBe(true)
        expect(zhTools.some(t => t.name === actionName)).toBe(true)
      }
      expect(enPrompt).toContain('NEVER auto-pick')
      expect(zhPrompt).toContain('自动选联盟')
      expect(zhPrompt).toContain('严禁')

      const playoffStore = usePlayoffStore()
      playoffStore.loadEventState('evt-snap')
      playoffStore.setBracketSize(8)
      playoffStore.setAllianceRoster(1, [101, 102])
      playoffStore.setAllianceRoster(8, [801, 802])

      const stateRes = executeReadTool({ eventId: 'evt-snap', name: 'get_playoff_state', args: {} })
      expect(stateRes.ok).toBe(true)
      const data = stateRes.data as any
      expect(data.bracketSize).toBe(8)
      expect(data.allianceSize).toBe(2)
      expect(data.projections.some((p: any) => p.matchId === 'M1')).toBe(true)
      expect(data.projections.some((p: any) => p.matchId === 'M15')).toBe(true)
    })

    it('blocks playoff_* execution in Ask mode, supports chained ReAct workflow & playoff.restoreSnapshot Undo in Turbo mode', async () => {
      const userStore = useUserStore()
      userStore.$patch({ user: { id: 'u-scout-2', username: 'scout_amy', token: 'jwt-amy' } })

      const eventStore = useEventStore()
      eventStore.setCurrentEvent(makeEvent({ id: 'evt-iso-mode', hostId: 'different-host', ftcYear: 2026, ftcEventCode: 'ISOCMP' }))
      expect(eventStore.isHost).toBe(false)

      vi.spyOn(api, 'fetchFtcMatches').mockResolvedValueOnce([
        makeOfficialMatch({
          matchNum: 1,
          tournamentLevel: 'PLAYOFF',
          series: 1,
          redTeams: [27570, 19600],
          blueTeams: [11111, 22222],
          scores: { red: 150, blue: 100 }
        })
      ])
      vi.spyOn(api, 'isStaticCloudHost').mockReturnValue(false)

      const aiStore = useAiStore()
      const playoffStore = usePlayoffStore()
      playoffStore.loadEventState('evt-iso-mode')

      let modeCase: 'ask' | 'turbo_chain' | 'clear_confirm' = 'ask'
      let step = 0

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url === '/api/users/u-scout-2/ai-profiles') {
            return new Response(
              JSON.stringify([
                {
                  id: 'p-1',
                  name: 'Test AI',
                  protocol: 'OPENAI',
                  baseUrl: 'https://api.openai.com/v1',
                  modelName: 'gpt-4o',
                  hasApiKey: true,
                  isActive: true
                }
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          }
          if (url === '/api/events/evt-iso-mode/ai-threads' && init?.method === 'POST') {
            return new Response(
              JSON.stringify({
                id: 'th-iso',
                eventId: 'evt-iso-mode',
                title: 'Playoff Iso',
                personaId: 'strategist',
                pinned: false,
                messages: []
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
          }
          if (url === '/api/ai/chat/stream') {
            step++
            if (modeCase === 'ask') {
              if (step === 1) {
                return makeSseResponse([
                  `data: ${JSON.stringify({
                    tool_calls: [{ id: 'c_ask_ply', name: 'playoff_configure', arguments: '{"bracketSize":6,"allianceSize":2}' }]
                  })}\n\n`,
                  'data: [DONE]\n\n'
                ])
              }
              return makeSseResponse(['data: {"text":"Ask mode is read-only."}\n\ndata: [DONE]\n\n'])
            }
            if (modeCase === 'turbo_chain') {
              // Step 1: playoff_sync_official
              if (step === 1) {
                return makeSseResponse([
                  `data: ${JSON.stringify({
                    tool_calls: [{ id: 'c_sync', name: 'playoff_sync_official', arguments: '{}' }]
                  })}\n\n`,
                  'data: [DONE]\n\n'
                ])
              }
              // Step 2: inspect + configure & set alliance + save scenario
              if (step === 2) {
                return makeSseResponse([
                  `data: ${JSON.stringify({
                    tool_calls: [
                      { id: 'c_cfg', name: 'playoff_configure', arguments: '{"bracketSize":6,"allianceSize":2}' },
                      { id: 'c_a1', name: 'playoff_set_alliance', arguments: '{"allianceNumber":1,"teams":[27570,19600]}' },
                      { id: 'c_scn', name: 'playoff_save_scenario', arguments: '{"name":"Synced Chalk"}' }
                    ]
                  })}\n\n`,
                  'data: [DONE]\n\n'
                ])
              }
              return makeSseResponse(['data: {"text":"Synced official results and saved Synced Chalk scenario."}\n\ndata: [DONE]\n\n'])
            }
            // clear_confirm
            if (step === 1) {
              return makeSseResponse([
                `data: ${JSON.stringify({
                  tool_calls: [{ id: 'c_clr', name: 'playoff_clear_overrides', arguments: '{}' }]
                })}\n\n`,
                'data: [DONE]\n\n'
              ])
            }
            return makeSseResponse(['data: {"text":"Overrides cleared."}\n\ndata: [DONE]\n\n'])
          }
          return new Response(JSON.stringify({ id: 'th-iso' }), { status: 200 })
        })
      )

      await aiStore.fetchProfiles()
      await aiStore.createThread('evt-iso-mode')

      // 1. Ask mode: strictly read-only, rejects playoff_* tool_calls
      modeCase = 'ask'
      step = 0
      aiStore.setAiMode('ask')
      await aiStore.sendChatMessage({
        eventId: 'evt-iso-mode',
        prompt: 'Set 6 alliances',
        effectiveSystemPrompt: 'sys'
      })
      expect(playoffStore.bracketSize).toBe(4)

      // 2. Turbo chained ReAct workflow: playoff_sync_official -> playoff_configure + set_alliance + save_scenario
      modeCase = 'turbo_chain'
      step = 0
      aiStore.setAiMode('turbo')
      await aiStore.sendChatMessage({
        eventId: 'evt-iso-mode',
        prompt: 'Sync official results, set A1=[27570,19600], and save scenario',
        effectiveSystemPrompt: 'sys'
      })
      expect(playoffStore.bracketSize).toBe(6)
      expect(playoffStore.alliances[0]?.teams).toEqual([27570, 19600])
      expect(playoffStore.scenarios.map(s => s.name)).toEqual(['Synced Chalk'])
      const chainReply = aiStore.getActiveThread('evt-iso-mode')?.messages.at(-1)!
      expect(chainReply.undoAvailable).toBe(true)

      // Undo entire chained turn via playoff.restoreSnapshot
      await aiStore.undoTurboTurn({ eventId: 'evt-iso-mode', messageId: chainReply.id })
      expect(playoffStore.bracketSize).toBe(4)
      expect(playoffStore.alliances[0]?.teams).toEqual([null, null])
      expect(playoffStore.scenarios).toHaveLength(0)

      // 3. playoff_clear_overrides requires confirmation gate
      expect(classifyToolBatch([{ callId: 'x', name: 'playoff_clear_overrides', arguments: {} }]).reason).toBe('destructive')
      playoffStore.setAllianceRoster(1, [27570, 19600])
      playoffStore.setAllianceRoster(4, [11111, 22222])
      playoffStore.setMatchOverride('M1', 'red')
      modeCase = 'clear_confirm'
      step = 0
      await aiStore.sendChatMessage({
        eventId: 'evt-iso-mode',
        prompt: 'Clear overrides',
        effectiveSystemPrompt: 'sys'
      })
      const clearMsg = aiStore.getActiveThread('evt-iso-mode')?.messages.at(-1)!
      expect(clearMsg.pendingConfirmation?.status).toBe('pending')
      expect(playoffStore.overrides.M1).toBe('red')
      await aiStore.confirmPendingToolTurn({ eventId: 'evt-iso-mode', messageId: clearMsg.id })
      expect(playoffStore.overrides).toEqual({})
    })

    it('returns status: error when playoff_set_match_winner targets a skipped or unplayable Bracket Reset', async () => {
      const eventStore = useEventStore()
      eventStore.events = [makeEvent({ id: 'evt-reset-err' })]

      const playoffStore = usePlayoffStore()
      playoffStore.loadEventState('evt-reset-err')
      playoffStore.setBracketSize(4)
      playoffStore.setAllianceRoster(1, [101, 102])
      playoffStore.setAllianceRoster(2, [201, 202])
      playoffStore.setAllianceRoster(3, [301, 302])
      playoffStore.setAllianceRoster(4, [401, 402])

      // Lock Final 1 (M6) to 'red' (Upper bracket champion wins -> M7 Bracket Reset is skipped)
      const setupRes = await executeTurboActions({
        eventId: 'evt-reset-err',
        userId: 'u-scout',
        username: 'scout_bob',
        isHost: false,
        locale: 'en',
        actions: [{ type: 'playoff_set_match_winner', matchId: 'M6', winner: 'red' }]
      })
      expect(setupRes[0]?.status).toBe('success')
      expect(playoffStore.overrides.M6).toBe('red')
      expect(playoffStore.projections.find(p => p.matchId === 'M7')?.isSkippedReset).toBe(true)

      const focusBeforeSkipped = playoffStore.focusTabSignal
      const skippedRes = await executeTurboActions({
        eventId: 'evt-reset-err',
        userId: 'u-scout',
        username: 'scout_bob',
        isHost: false,
        locale: 'en',
        actions: [
          { type: 'playoff_set_match_winner', matchId: 'M7', winner: 'red' },
          { type: 'playoff_set_match_winner', matchId: 'M7', winner: 'blue' }
        ]
      })

      expect(skippedRes).toHaveLength(2)
      expect(skippedRes.every(r => r.status === 'error')).toBe(true)
      expect(skippedRes[0]?.error).toMatch(/skipped|Reset/i)
      expect(skippedRes[1]?.error).toMatch(/skipped|Reset/i)
      expect(playoffStore.overrides.M7).toBeUndefined()
      expect(playoffStore.focusTabSignal).toBe(focusBeforeSkipped)

      // Positive control: flip Final 1 (M6) to 'blue' so Bracket Reset (M7) becomes playable -> M7 override succeeds
      const playableRes = await executeTurboActions({
        eventId: 'evt-reset-err',
        userId: 'u-scout',
        username: 'scout_bob',
        isHost: false,
        locale: 'en',
        actions: [
          { type: 'playoff_set_match_winner', matchId: 'M6', winner: 'blue' },
          { type: 'playoff_set_match_winner', matchId: 'M7', winner: 'blue' }
        ]
      })
      expect(playableRes.every(r => r.status === 'success')).toBe(true)
      expect(playoffStore.projections.find(p => p.matchId === 'M7')?.isSkippedReset).toBe(false)
      expect(playoffStore.overrides.M7).toBe('blue')
    })
  })
})
