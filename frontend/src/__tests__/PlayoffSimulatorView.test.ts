import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import enLocale from '@/locales/en.json'
import zhLocale from '@/locales/zh.json'
import * as api from '@/services/api'
import * as offlineSync from '@/utils/offlineSync'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useAiStore } from '@/stores/ai'
import { PLAYOFF_PACKAGE_FORMAT, PLAYOFF_PACKAGE_VERSION, usePlayoffStore } from '@/stores/playoff'
import PlayoffSimulatorView from '@/components/playoff/PlayoffSimulatorView.vue'
import { installLiquidOriginTracker, resetLiquidOriginTracker } from '@/utils/liquidOrigin'
import type { OfficialMatch } from '@/types'

const mockPush = vi.fn()
const mockReplace = vi.fn()
const mockRouteState = {
  params: { eventId: 'evt-po-1' } as Record<string, string>,
  query: { tab: 'playoff' } as Record<string, string>
}

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace
  }),
  useRoute: () => mockRouteState
}))

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return {
    ...actual,
    fetchFtcMatches: vi.fn(async () => []),
    fetchFtcAlliances: vi.fn(async () => []),
    fetchFtcTeams: vi.fn(async () => []),
    isStaticCloudHost: vi.fn(() => false),
    listRecords: vi.fn(async () => []),
    fetchEventTags: vi.fn(async () => []),
    fetchBannedTeams: vi.fn(async () => [])
  }
})

function makeOfficialPlayoffMatch(params: {
  matchNum: number
  series?: number
  redTeams: number[]
  blueTeams: number[]
  scores: { red: number; blue: number } | null
}): OfficialMatch {
  return {
    matchNum: params.matchNum,
    tournamentLevel: 'PLAYOFF',
    series: params.series ?? params.matchNum,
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

async function waitForUiAndSim(): Promise<void> {
  await flushPromises()
  const store = usePlayoffStore()
  const deadline = Date.now() + 600
  await new Promise((r) => setTimeout(r, 100))
  await flushPromises()
  while (store.isSimulating && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 25))
    await flushPromises()
  }
  await new Promise((r) => setTimeout(r, 30))
  await flushPromises()
}

describe('PlayoffSimulatorView & Playoff Workbench Components', () => {
  const originalLocale = i18n.global.locale.value
  const originalInnerWidth = window.innerWidth
  const wrappers: VueWrapper<any>[] = []

  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  function seedEventAndTeams(): void {
    const eventStore = useEventStore()
    eventStore.setCurrentEvent({
      id: 'evt-po-1',
      name: 'Playoff Test Regional',
      inviteCode: 'POTST1',
      hostId: 'host-1',
      ftcYear: 2026,
      ftcEventCode: 'TESTEVT'
    })

    const recordStore = useRecordStore()
    recordStore.currentEventId = 'evt-po-1'
    recordStore.records = [
      {
        id: 'r-101',
        eventId: 'evt-po-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 101,
        autoScore: 20,
        teleopScore: 50,
        endgameScore: 20,
        totalScore: 90,
        notes: '',
        rawData: JSON.stringify({ autoLeave: true, autoPark: true, teleopPark: true }),
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      },
      {
        id: 'r-102',
        eventId: 'evt-po-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 102,
        autoScore: 18,
        teleopScore: 44,
        endgameScore: 18,
        totalScore: 80,
        notes: '',
        rawData: JSON.stringify({ autoLeave: true, teleopPark: true }),
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      },
      {
        id: 'r-201',
        eventId: 'evt-po-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 2,
        teamNumber: 201,
        autoScore: 16,
        teleopScore: 40,
        endgameScore: 14,
        totalScore: 70,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      },
      {
        id: 'r-401',
        eventId: 'evt-po-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 2,
        teamNumber: 401,
        autoScore: 10,
        teleopScore: 25,
        endgameScore: 10,
        totalScore: 45,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
    ]
    recordStore.officialMatches = [
      makeOfficialPlayoffMatch({
        matchNum: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: null
      })
    ]

    const pitStore = usePitScoutStore()
    pitStore.currentEventId = 'evt-po-1'
    pitStore.officialTeams = [
      { eventId: 'evt-po-1', teamNumber: 101, nameFull: 'Alpha Bots' },
      { eventId: 'evt-po-1', teamNumber: 102, nameFull: 'Beta Gears' },
      { eventId: 'evt-po-1', teamNumber: 201, nameFull: 'Gamma Tech' },
      { eventId: 'evt-po-1', teamNumber: 202, nameFull: 'Delta Core' },
      { eventId: 'evt-po-1', teamNumber: 301, nameFull: 'Epsilon' },
      { eventId: 'evt-po-1', teamNumber: 302, nameFull: 'Zeta' },
      { eventId: 'evt-po-1', teamNumber: 401, nameFull: 'Eta' },
      { eventId: 'evt-po-1', teamNumber: 402, nameFull: 'Theta' }
    ]
  }

  function enterFourAlliances(store: ReturnType<typeof usePlayoffStore>): void {
    store.setAllianceRoster(1, [101, 102])
    store.setAllianceRoster(2, [201, 202])
    store.setAllianceRoster(3, [301, 302])
    store.setAllianceRoster(4, [401, 402])
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    mockPush.mockClear()
    mockReplace.mockClear()
    i18n.global.locale.value = 'en'
    vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
    vi.mocked(api.fetchFtcMatches).mockResolvedValue([])
    vi.stubGlobal('navigator', { onLine: true, hardwareConcurrency: 4 })
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    const store = usePlayoffStore()
    store.resetMemoryState()
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth
    })
    i18n.global.locale.value = originalLocale
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('maintains 1:1 playoff i18n key parity between en.json and zh.json', () => {
    const enKeys = Object.keys((enLocale as any).playoff || {}).sort()
    const zhKeys = Object.keys((zhLocale as any).playoff || {}).sort()
    expect(enKeys.length).toBeGreaterThan(50)
    expect(enKeys).toEqual(zhKeys)
  })

  it('enforces manual-only alliance entry (no auto-pick/auto-seed), duplicate warnings, my-team & banned badges', async () => {
    seedEventAndTeams()
    const recordStore = useRecordStore()
    recordStore.bannedTeams = [202]
    const aiStore = useAiStore()
    aiStore.setMyTeamNumber('evt-po-1', 101)

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    // Positive precondition: editor & controls are rendered
    const editor = wrapper.find('[data-testid="playoff-alliance-editor"]')
    expect(editor.exists()).toBe(true)
    expect(wrapper.find('[data-testid="alliance-1-slot-0-input"]').exists()).toBe(true)

    // Strictly NO auto-pick or auto-seed controls
    const lowerText = wrapper.text().toLowerCase()
    expect(lowerText).not.toContain('auto-pick')
    expect(lowerText).not.toContain('auto pick')
    expect(lowerText).not.toContain('auto-seed')
    expect(lowerText).not.toContain('自动选联盟')
    expect(lowerText).not.toContain('自动排种子')

    // All slots start empty
    const a1s0 = wrapper.find('[data-testid="alliance-1-slot-0-input"]')
    expect((a1s0.element as HTMLInputElement).value).toBe('')
    expect(wrapper.find('[data-testid="duplicate-team-warning"]').exists()).toBe(false)

    // Typing intermediate digits (`input` alone) must NOT commit bogus partial team numbers until change/Enter/blur
    ;(a1s0.element as HTMLInputElement).value = '27'
    await a1s0.trigger('input')
    await flushPromises()
    expect(usePlayoffStore().alliances[0]?.teams[0]).toBeNull()

    // Manually enter 101 in Alliance 1 slot 0 & 102 in slot 1 (`setValue` fires input + change)
    await a1s0.setValue('101')
    await wrapper.find('[data-testid="alliance-1-slot-1-input"]').setValue('102')
    await flushPromises()
    expect(editor.text()).toContain('MY TEAM')

    // Enter 202 in Alliance 2 -> triggers banned warning
    await wrapper.find('[data-testid="alliance-2-slot-1-input"]').setValue('202')
    await flushPromises()
    expect(wrapper.find('[data-testid="banned-team-warning"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="banned-team-warning"]').text()).toContain('#202')

    // Enter duplicate 101 in Alliance 2 slot 0 -> triggers duplicate team alert
    await wrapper.find('[data-testid="alliance-2-slot-0-input"]').setValue('101')
    await flushPromises()
    const dupBanner = wrapper.find('[data-testid="duplicate-team-warning"]')
    expect(dupBanner.exists()).toBe(true)
    expect(dupBanner.text()).toContain('#101')

    // Switch to 3-robot roster and toggle starters
    await wrapper.find('[data-testid="alliance-size-3"]').trigger('click')
    await flushPromises()
    const starterBtn2 = wrapper.find('[data-testid="alliance-1-starter-2"]')
    expect(starterBtn2.exists()).toBe(true)
    await starterBtn2.trigger('click')
    await flushPromises()
    expect(usePlayoffStore().alliances[0]?.starterIndices).toContain(2)
  })

  it('syncs official format & scores on single Sync click, shows P#-##/Scheduled badges, overwrites diagram, and recovers silently cached updates offline', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    vi.mocked(api.fetchFtcAlliances).mockResolvedValue([
      { number: 1, captain: 101, round1: 102 },
      { number: 2, captain: 201, round1: 202 },
      { number: 3, captain: 301, round1: 302 },
      { number: 4, captain: 401, round1: 402 }
    ])
    vi.mocked(api.fetchFtcTeams).mockResolvedValue(
      Array.from({ length: 16 }, (_, idx) => ({ teamNumber: idx + 1 })) as any
    )
    vi.mocked(api.fetchFtcMatches).mockResolvedValue([
      makeOfficialPlayoffMatch({
        matchNum: 1,
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 98, blue: 62 }
      }),
      makeOfficialPlayoffMatch({
        matchNum: 2,
        series: 2,
        redTeams: [201, 202],
        blueTeams: [301, 302],
        scores: null
      })
    ])

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    // Click single Sync Official & Overwrite button
    await wrapper.find('[data-testid="playoff-auto-sync-btn"]').trigger('click')
    await waitForUiAndSim()

    expect(api.fetchFtcMatches).toHaveBeenCalledWith(2026, 'TESTEVT', 'playoff')
    expect(api.fetchFtcAlliances).toHaveBeenCalledWith(2026, 'TESTEVT')
    const statusPill = wrapper.find('[data-testid="playoff-sync-status-pill"]')
    expect(statusPill.classes()).toContain('status-live')
    expect(statusPill.text()).toContain('1/6')

    const m1OfficialBadge = wrapper.find('[data-testid="match-badge-official-M1"]')
    expect(m1OfficialBadge.exists()).toBe(true)
    expect(m1OfficialBadge.text()).toBe('OFFICIAL')
    expect(wrapper.find('[data-testid="match-official-code-M1"]').text()).toBe('P1-1')
    expect(wrapper.find('[data-testid="match-official-code-M2"]').text()).toBe('P2-2')
    expect(wrapper.find('[data-testid="match-badge-scheduled-M2"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="match-red-row-M1"]').text()).toContain('98')
    expect(wrapper.find('[data-testid="match-blue-row-M1"]').text()).toContain('62')

    // User clicks Blue row of M1 for What-If override -> shows What-If & Official compare
    await wrapper.find('[data-testid="match-blue-row-M1"]').trigger('click')
    await waitForUiAndSim()
    expect(wrapper.find('[data-testid="match-badge-whatif-M1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="official-compare-M1"]').text()).toContain('98 - 62')
    expect(playoffStore.overrides.M1).toBe('blue')

    // Restore official for single match M1
    await wrapper.find('[data-testid="restore-match-M1"]').trigger('click')
    await waitForUiAndSim()
    expect(playoffStore.overrides.M1).toBeUndefined()
    expect(wrapper.find('[data-testid="match-badge-official-M1"]').exists()).toBe(true)

    // Set What-If override again, then simulate offline -> online silent background cache update
    await wrapper.find('[data-testid="match-blue-row-M1"]').trigger('click')
    await waitForUiAndSim()
    expect(playoffStore.overrides.M1).toBe('blue')

    vi.mocked(api.fetchFtcMatches).mockResolvedValue([
      makeOfficialPlayoffMatch({
        matchNum: 1,
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 98, blue: 62 }
      }),
      makeOfficialPlayoffMatch({
        matchNum: 2,
        series: 2,
        redTeams: [201, 202],
        blueTeams: [301, 302],
        scores: { red: 112, blue: 88 }
      })
    ])

    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    await waitForUiAndSim()

    // Cached update badge appears silently without wiping current M1 What-If override
    expect(wrapper.find('[data-testid="playoff-cached-update-badge"]').exists()).toBe(true)
    expect(playoffStore.overrides.M1).toBe('blue')

    // Simulate going offline and clicking Sync -> applies latest cached snapshot and overwrites diagram!
    vi.stubGlobal('navigator', { onLine: false, hardwareConcurrency: 4 })
    await wrapper.find('[data-testid="playoff-auto-sync-btn"]').trigger('click')
    await waitForUiAndSim()

    const offlinePill = wrapper.find('[data-testid="playoff-sync-status-pill"]')
    expect(offlinePill.classes()).toContain('status-offline_cached')
    expect(offlinePill.text()).toMatch(/Offline.*\d{2}:\d{2}/)
    expect(playoffStore.overrides).toEqual({})
    expect(wrapper.find('[data-testid="match-badge-official-M1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="match-badge-official-M2"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="playoff-cached-update-badge"]').exists()).toBe(false)
  })

  it('shows empty-alliances official hint banner when Schedule synced Playoff matches before Playoff setup', async () => {
    seedEventAndTeams()
    const recordStore = useRecordStore()
    recordStore.officialMatches = [
      makeOfficialPlayoffMatch({
        matchNum: 1,
        series: 1,
        redTeams: [101, 102],
        blueTeams: [401, 402],
        scores: { red: 125, blue: 90 }
      })
    ]

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    expect(wrapper.find('[data-testid="playoff-empty-alliances-sync-hint"]').exists()).toBe(true)
  })

  it('switches all 4 visualization views, opens Match Inspector Modal, emits whiteboard handoff & triggers AI Copilot', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const aiStore = useAiStore()
    const copilotSpy = vi.spyOn(aiStore, 'openCopilotForPlayoff').mockResolvedValue(undefined)

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    // 1. Bracket view active initially
    const bracketEl = wrapper.find('[data-testid="playoff-bracket-tree"]')
    expect(bracketEl.exists()).toBe(true)
    expect(bracketEl.classes()).toContain('po-stage-view')
    expect(wrapper.find('[data-testid="bracket-champion-card"]').exists()).toBe(true)

    // Zoom controls update canvas transform smoothly
    await wrapper.find('[data-testid="bracket-zoom-in"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('.po-bracket-canvas').attributes('style')).toContain('scale(1.1)')
    await wrapper.find('[data-testid="bracket-zoom-reset"]').trigger('click')
    await flushPromises()

    // 2. Matrix view
    await wrapper.find('[data-testid="playoff-view-tab-matrix"]').trigger('click')
    await flushPromises()
    const matrixEl = wrapper.find('[data-testid="playoff-probability-matrix"]')
    expect(matrixEl.exists()).toBe(true)
    expect(matrixEl.classes()).toContain('po-stage-view')
    expect(wrapper.find('[data-testid="matrix-row-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="matrix-row-4"]').exists()).toBe(true)

    // 3. Schedule view + Whiteboard handoff + Pre-match brief
    await wrapper.find('[data-testid="playoff-view-tab-schedule"]').trigger('click')
    await flushPromises()
    const scheduleEl = wrapper.find('[data-testid="playoff-schedule-timeline"]')
    expect(scheduleEl.exists()).toBe(true)
    expect(scheduleEl.classes()).toContain('po-stage-view')
    expect(wrapper.find('[data-testid="schedule-card-M1"]').exists()).toBe(true)

    await wrapper.find('[data-testid="schedule-whiteboard-M1"]').trigger('click')
    const emitted = wrapper.emitted('openWhiteboard')
    expect(emitted).toBeTruthy()
    expect(emitted![0]?.[0]).toEqual({
      matchNumber: 1,
      tournamentLevel: 'PLAYOFF',
      series: 1,
      teams: {
        red1: 101,
        red2: 102,
        blue1: 401,
        blue2: 402
      }
    })

    await wrapper.find('[data-testid="schedule-brief-M1"]').trigger('click')
    await flushPromises()
    expect(copilotSpy).toHaveBeenCalledWith(
      'evt-po-1',
      expect.stringContaining('#101'),
      expect.objectContaining({
        focusTeams: expect.arrayContaining([101, 102, 401, 402]),
        focusMatch: expect.objectContaining({ tournamentLevel: 'PLAYOFF' })
      })
    )

    // 4. Path view
    await wrapper.find('[data-testid="playoff-view-tab-path"]').trigger('click')
    await flushPromises()
    const pathEl = wrapper.find('[data-testid="playoff-alliance-path-view"]')
    expect(pathEl.exists()).toBe(true)
    expect(pathEl.classes()).toContain('po-stage-view')
    expect(wrapper.find('[data-testid="path-win-branch"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="path-lose-branch"]').exists()).toBe(true)

    // Switch back to Bracket and open Match Inspector Modal
    await wrapper.find('[data-testid="playoff-view-tab-bracket"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="inspect-match-M1"]').trigger('click')
    await flushPromises()

    const modal = wrapper.find('[data-testid="playoff-match-inspector-modal"]')
    expect(modal.exists()).toBe(true)
    expect(modal.text()).toContain('M1')
    expect(modal.text()).toContain('#101')

    await wrapper.find('[data-testid="inspector-override-blue"]').trigger('click')
    await flushPromises()
    expect(playoffStore.overrides.M1).toBe('blue')

    await wrapper.find('[data-testid="inspector-restore"]').trigger('click')
    await flushPromises()
    expect(playoffStore.overrides.M1).toBeUndefined()

    await wrapper.find('[data-testid="inspector-close-btn"]').trigger('click')
    await flushPromises()

    // Mobile Ask AI Strategist also navigates to ?tab=ai
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375
    })
    await wrapper.find('[data-testid="playoff-ask-ai-btn"]').trigger('click')
    await flushPromises()
    expect(copilotSpy).toHaveBeenCalled()
    expect(mockReplace).toHaveBeenCalledWith({
      query: expect.objectContaining({ tab: 'ai' })
    })
  })

  it('exports .playoff.json and handles import modal (as_scenario, replace, and invalid JSON error)', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const downloadSpy = vi.spyOn(offlineSync, 'triggerFileDownload').mockImplementation(() => {})

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    // Export
    await wrapper.find('[data-testid="playoff-export-btn"]').trigger('click')
    expect(downloadSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\.playoff\.json$/),
      expect.stringContaining(PLAYOFF_PACKAGE_FORMAT),
      'application/json'
    )

    // Helper to trigger file selection in JSDOM
    async function triggerFileUpload(filename: string, content: string): Promise<void> {
      const inputEl = wrapper.find('[data-testid="playoff-import-file-input"]').element as HTMLInputElement
      const file = {
        name: filename,
        type: 'application/json',
        text: async () => content
      } as unknown as File
      Object.defineProperty(inputEl, 'files', {
        configurable: true,
        value: [file]
      })
      await wrapper.find('[data-testid="playoff-import-file-input"]').trigger('change')
      await flushPromises()
    }

    // 1. Invalid JSON shows error banner and keeps current alliances intact
    await triggerFileUpload('broken.playoff.json', '{ invalid json')
    expect(wrapper.find('[data-testid="playoff-import-modal"]').exists()).toBe(true)
    await wrapper.find('[data-testid="import-confirm-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="import-error-banner"]').exists()).toBe(true)
    expect(playoffStore.alliances[0]?.teams).toEqual([101, 102])
    await wrapper.find('[data-testid="import-cancel-btn"]').trigger('click')
    await flushPromises()

    // 2. Valid package imported 'as_scenario'
    const validPkg = JSON.stringify({
      format: PLAYOFF_PACKAGE_FORMAT,
      version: PLAYOFF_PACKAGE_VERSION,
      exportedAt: '2026-04-01T12:00:00.000Z',
      bracketSize: 4,
      allianceSize: 2,
      alliances: [
        { number: 1, teams: [501, 502] },
        { number: 2, teams: [601, 602] },
        { number: 3, teams: [701, 702] },
        { number: 4, teams: [801, 802] }
      ],
      overrides: { M1: 'blue' },
      scenarios: []
    })

    await triggerFileUpload('scouting-plan.playoff.json', validPkg)
    await wrapper.find('[data-testid="import-mode-scenario"]').setValue(true)
    await wrapper.find('[data-testid="import-scenario-name"]').setValue('Plan B Upsets')
    await wrapper.find('[data-testid="import-confirm-btn"]').trigger('click')
    await flushPromises()

    expect(playoffStore.scenarios.some((s) => s.name === 'Plan B Upsets')).toBe(true)
    // Active alliances unchanged
    expect(playoffStore.alliances[0]?.teams).toEqual([101, 102])

    // 3. Valid package imported with 'replace'
    await triggerFileUpload('replace-plan.playoff.json', validPkg)
    await wrapper.find('[data-testid="import-mode-replace"]').setValue(true)
    await wrapper.find('[data-testid="import-confirm-btn"]').trigger('click')
    await waitForUiAndSim()

    expect(playoffStore.alliances[0]?.teams).toEqual([501, 502])
    expect(playoffStore.overrides.M1).toBe('blue')
  })

  it('supports 6/8 alliance topology switching, scenario CRUD, back-to-back rest warnings & autocomplete fill', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    // Schedule Timeline shows back-to-back rest warning on M5 (winner of M4 plays M5 consecutively)
    await wrapper.find('[data-testid="playoff-view-tab-schedule"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="rest-warning-M5"]').exists()).toBe(true)

    // Save scenario with an override, clear overrides, then load scenario back
    await wrapper.find('[data-testid="playoff-view-tab-bracket"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="match-blue-row-M1"]').trigger('click')
    await waitForUiAndSim()
    expect(playoffStore.overrides.M1).toBe('blue')

    await wrapper.find('[data-testid="scenario-name-input"]').setValue('Upset Scenario')
    await wrapper.find('[data-testid="scenario-save-btn"]').trigger('click')
    await flushPromises()
    expect(playoffStore.scenarios.length).toBe(1)

    await wrapper.find('[data-testid="playoff-clear-overrides-btn"]').trigger('click')
    await waitForUiAndSim()
    expect(playoffStore.overrides.M1).toBeUndefined()

    await wrapper.find('[data-testid="scenario-load-btn"]').trigger('click')
    await waitForUiAndSim()
    expect(playoffStore.overrides.M1).toBe('blue')

    await wrapper.find('[data-testid="scenario-delete-btn"]').trigger('click')
    await flushPromises()
    expect(playoffStore.scenarios.length).toBe(0)

    // Switch to 6 alliances & 8 alliances
    await wrapper.find('[data-testid="bracket-size-6"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="bracket-match-M11"]').exists()).toBe(true)

    await wrapper.find('[data-testid="bracket-size-8"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="bracket-match-M15"]').exists()).toBe(true)

    // Autocomplete on Alliance 5 slot 0 fills only that single slot
    const a5Input = wrapper.find('[data-testid="alliance-5-slot-0-input"]')
    await a5Input.trigger('focus')
    await flushPromises()
    const firstOpt = wrapper.find('.po-autocomplete-item')
    expect(firstOpt.exists()).toBe(true)
    await firstOpt.trigger('mousedown')
    await flushPromises()
    expect(playoffStore.alliances[4]?.teams[0]).toBeGreaterThan(0)
  })

  it('keeps SVG bracket connectors aligned under zoom and toggles active/muted classes on alliance highlight', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await waitForUiAndSim()

    const canvas = wrapper.find('.po-bracket-canvas').element as HTMLElement
    Object.defineProperty(canvas, 'offsetWidth', { configurable: true, value: 900 })
    Object.defineProperty(canvas, 'scrollWidth', { configurable: true, value: 900 })
    Object.defineProperty(canvas, 'scrollHeight', { configurable: true, value: 500 })
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 900,
      bottom: 500,
      width: 900,
      height: 500,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })

    const cards = wrapper.findAll('[data-testid^="bracket-match-M"]')
    cards.forEach((card, idx) => {
      const el = card.element as HTMLElement
      const left = idx * 180 + 20
      const top = (idx % 2) * 140 + 20
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        left,
        top,
        right: left + 160,
        bottom: top + 90,
        width: 160,
        height: 90,
        x: left,
        y: top,
        toJSON: () => ({})
      })
    })

    // Trigger connector rebuild via alliance highlight toggle
    await wrapper.find('[data-testid="bracket-highlight-1"]').trigger('click')
    await waitForUiAndSim()

    const activePaths = wrapper.findAll('.po-bracket-connector.is-active')
    const mutedPaths = wrapper.findAll('.po-bracket-connector.is-muted')
    expect(activePaths.length).toBeGreaterThan(0)
    expect(mutedPaths.length).toBeGreaterThan(0)

    // Clear highlight -> no muted or active paths remain
    await wrapper.find('[data-testid="bracket-highlight-1"]').trigger('click')
    await waitForUiAndSim()
    expect(wrapper.findAll('.po-bracket-connector.is-muted').length).toBe(0)
  })

  it('retires po-seg-active-bg across all sub-tabs while keeping po-seg-indicator active (§2.5 & §6.1)', async () => {
    seedEventAndTeams()
    const wrapper = track(
      mount(PlayoffSimulatorView, {
        props: { eventId: 'evt-po-1' },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    // Positive precondition: sub-tab list, active tab, and indicator are mounted
    const tablist = wrapper.find('[role="tablist"]')
    expect(tablist.exists()).toBe(true)
    const tabKeys = ['bracket', 'matrix', 'schedule', 'path'] as const
    for (const key of tabKeys) {
      expect(wrapper.find(`[data-testid="playoff-view-tab-${key}"]`).exists()).toBe(true)
    }

    const initialTab = wrapper.find('[data-testid="playoff-view-tab-bracket"]')
    expect(initialTab.attributes('aria-selected')).toBe('true')
    expect(initialTab.classes()).toContain('active')
    expect(initialTab.find('.po-seg-indicator').exists()).toBe(true)

    // Negative assertion: retired active-bg pill must not exist anywhere
    expect(wrapper.findAll('.po-seg-active-bg')).toHaveLength(0)

    // Switch through remaining sub-tabs and verify indicator moves without any active-bg pill
    for (const key of ['matrix', 'schedule', 'path'] as const) {
      await wrapper.find(`[data-testid="playoff-view-tab-${key}"]`).trigger('click')
      await flushPromises()

      const activeTab = wrapper.find(`[data-testid="playoff-view-tab-${key}"]`)
      expect(activeTab.attributes('aria-selected')).toBe('true')
      expect(activeTab.find('.po-seg-indicator').exists()).toBe(true)
      expect(wrapper.findAll('.po-seg-indicator')).toHaveLength(1)
      expect(wrapper.findAll('.po-seg-active-bg')).toHaveLength(0)
    }
  })

  it('blooms Match Inspector & Import native dialogs from click origin and cleans up on exit (§4.1)', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const origAnimateDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origGetRectDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ el: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    try {
      installLiquidOriginTracker()
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))

      Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
        configurable: true,
        writable: true,
        value: function (this: HTMLElement): DOMRect {
          if (this.classList?.contains('po-dialog-inner')) {
            return {
              x: 100,
              y: 80,
              left: 100,
              top: 80,
              width: 560,
              height: 420,
              right: 660,
              bottom: 500,
              toJSON: () => ({})
            } as DOMRect
          }
          return {
            x: 0,
            y: 0,
            left: 0,
            top: 0,
            width: 120,
            height: 40,
            right: 120,
            bottom: 40,
            toJSON: () => ({})
          } as DOMRect
        }
      })

      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        writable: true,
        value: function (
          this: HTMLElement,
          keyframes: Keyframe[],
          options: KeyframeAnimationOptions
        ): Animation {
          animateCalls.push({ el: this, keyframes, options })
          return { cancel: vi.fn() } as unknown as Animation
        }
      })

      const wrapper = track(
        mount(PlayoffSimulatorView, {
          props: { eventId: 'evt-po-1' },
          global: { plugins: [i18n] }
        })
      )
      await waitForUiAndSim()
      animateCalls.length = 0

      // Simulate click pointer origin and open Match Inspector Modal
      const EvtCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
      document.dispatchEvent(new EvtCtor('pointerdown', { bubbles: true, clientX: 180, clientY: 140 }))
      await wrapper.find('[data-testid="inspect-match-M1"]').trigger('click')
      await flushPromises()

      const inspectorDialog = wrapper.find('[data-testid="playoff-match-inspector-modal"]')
      expect(inspectorDialog.exists()).toBe(true)
      expect(inspectorDialog.element.tagName).toBe('DIALOG')
      expect(inspectorDialog.element.hasAttribute('open')).toBe(true)

      const inspectorInner = inspectorDialog.find('.po-dialog-inner')
      expect(inspectorInner.exists()).toBe(true)

      const cardBloom = animateCalls.find((c) => c.el === inspectorInner.element)
      expect(cardBloom).toBeDefined()
      expect(cardBloom!.options.duration).toBe(700)
      expect((inspectorInner.element as HTMLElement).style.transformOrigin).toBe('80px 60px')
      expect(String(cardBloom!.keyframes[0]?.transform)).toContain('scale(0.88)')

      const bloomItemCalls = animateCalls.filter((c) => c.el.hasAttribute('data-bloom-item'))
      expect(bloomItemCalls.length).toBeGreaterThanOrEqual(4)
      expect(bloomItemCalls[0]!.options.duration).toBe(400)
      expect(bloomItemCalls[0]!.options.delay).toBe(140)
      expect(bloomItemCalls[1]!.options.delay).toBe(195)

      // Close inspector modal -> native <dialog> closes immediately and inner cleans up after transitionend
      await wrapper.find('[data-testid="inspector-close-btn"]').trigger('click')
      await flushPromises()
      expect(inspectorDialog.element.hasAttribute('open')).toBe(false)

      const transEnd = new Event('transitionend')
      Object.defineProperty(transEnd, 'propertyName', { value: 'opacity' })
      inspectorDialog.element.dispatchEvent(transEnd)
      await flushPromises()
      expect(inspectorDialog.find('.po-dialog-inner').exists()).toBe(false)

      // Open Import modal -> native <dialog> opens with v-liquid-bloom="'large'"
      animateCalls.length = 0
      const inputEl = wrapper.find('[data-testid="playoff-import-file-input"]').element as HTMLInputElement
      Object.defineProperty(inputEl, 'files', {
        configurable: true,
        value: [{ name: 'test.playoff.json', type: 'application/json', text: async () => '{ bad' }]
      })
      await wrapper.find('[data-testid="playoff-import-file-input"]').trigger('change')
      await flushPromises()

      const importDialog = wrapper.find('[data-testid="playoff-import-modal"]')
      expect(importDialog.element.tagName).toBe('DIALOG')
      expect(importDialog.element.hasAttribute('open')).toBe(true)
      const importInner = importDialog.find('.po-dialog-inner')
      expect(importInner.exists()).toBe(true)
      const importBloom = animateCalls.find((c) => c.el === importInner.element)
      expect(importBloom).toBeDefined()
      expect(importBloom!.options.duration).toBe(700)

      // Cancel event on Import dialog must be prevented and close the dialog cleanly
      const importCancelEvt = new Event('cancel', { cancelable: true })
      importDialog.element.dispatchEvent(importCancelEvt)
      await flushPromises()
      expect(importCancelEvt.defaultPrevented).toBe(true)
      expect(importDialog.element.hasAttribute('open')).toBe(false)

      // Reopen Inspector dialog to verify cancel interception & paired pointerdown/pointerup backdrop guard
      await wrapper.find('[data-testid="inspect-match-M1"]').trigger('click')
      await flushPromises()
      expect(inspectorDialog.element.hasAttribute('open')).toBe(true)

      const EvtCtor2 = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
      // Dragging from inside the dialog and releasing outside (mock dialog rect is 0..120 x 0..40) must NOT close it
      inspectorInner.element.dispatchEvent(
        new EvtCtor2('pointerdown', { bubbles: true, cancelable: true, clientX: 60, clientY: 20 })
      )
      inspectorDialog.element.dispatchEvent(
        new EvtCtor2('pointerup', { bubbles: true, cancelable: true, clientX: 900, clientY: 900 })
      )
      await flushPromises()
      expect(inspectorDialog.element.hasAttribute('open')).toBe(true)

      // Both pointerdown and pointerup outside the dialog rect DO close it
      inspectorDialog.element.dispatchEvent(
        new EvtCtor2('pointerdown', { bubbles: true, cancelable: true, clientX: 900, clientY: 900 })
      )
      inspectorDialog.element.dispatchEvent(
        new EvtCtor2('pointerup', { bubbles: true, cancelable: true, clientX: 900, clientY: 900 })
      )
      await flushPromises()
      expect(inspectorDialog.element.hasAttribute('open')).toBe(false)

      // Cancel event on Inspector dialog must be prevented and close it
      await wrapper.find('[data-testid="inspect-match-M1"]').trigger('click')
      await flushPromises()
      expect(inspectorDialog.element.hasAttribute('open')).toBe(true)
      const inspectorCancelEvt = new Event('cancel', { cancelable: true })
      inspectorDialog.element.dispatchEvent(inspectorCancelEvt)
      await flushPromises()
      expect(inspectorCancelEvt.defaultPrevented).toBe(true)
      expect(inspectorDialog.element.hasAttribute('open')).toBe(false)
    } finally {
      resetLiquidOriginTracker()
      if (origAnimateDesc) {
        Object.defineProperty(HTMLElement.prototype, 'animate', origAnimateDesc)
      } else {
        delete (HTMLElement.prototype as { animate?: unknown }).animate
      }
      if (origGetRectDesc) {
        Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRectDesc)
      } else {
        delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
      }
      window.matchMedia = origMatchMedia
    }
  })

  it('animates bracket columns, matrix diagonal vs crossfade, schedule/path staggers, ATE transform bar, and respects reduced motion (§5.2 & Polish #5)', async () => {
    seedEventAndTeams()
    const playoffStore = usePlayoffStore()
    playoffStore.loadEventState('evt-po-1')
    enterFourAlliances(playoffStore)

    const origAnimateDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origSvgAnimateDesc = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'animate')
    const origGetRectDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    try {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))

      Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
        configurable: true,
        writable: true,
        value: function (this: HTMLElement): DOMRect {
          if (this.classList?.contains('po-bracket-canvas')) {
            return {
              left: 0,
              top: 0,
              right: 900,
              bottom: 500,
              width: 900,
              height: 500,
              x: 0,
              y: 0,
              toJSON: () => ({})
            } as DOMRect
          }
          if (this.classList?.contains('po-match-card')) {
            const idx = Array.from(this.parentElement?.children ?? []).indexOf(this)
            const left = Math.max(0, idx) * 180 + 20
            const top = (Math.max(0, idx) % 2) * 140 + 20
            return {
              left,
              top,
              right: left + 160,
              bottom: top + 90,
              width: 160,
              height: 90,
              x: left,
              y: top,
              toJSON: () => ({})
            } as DOMRect
          }
          return {
            left: 0,
            top: 0,
            right: 200,
            bottom: 80,
            width: 200,
            height: 80,
            x: 0,
            y: 0,
            toJSON: () => ({})
          } as DOMRect
        }
      })

      const mockAnimate = function (
        this: Element,
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions
      ): Animation {
        animateCalls.push({ el: this, keyframes, options })
        return { cancel: vi.fn() } as unknown as Animation
      }

      Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        writable: true,
        value: mockAnimate
      })
      Object.defineProperty(SVGElement.prototype, 'animate', {
        configurable: true,
        writable: true,
        value: mockAnimate
      })

      const wrapper = track(
        mount(PlayoffSimulatorView, {
          props: { eventId: 'evt-po-1' },
          global: { plugins: [i18n] }
        })
      )
      await waitForUiAndSim()

      // 1. PlayoffAllianceEditor ATE bar uses compositor transform scaleX (no width style)
      const ateAuto = wrapper.find('.po-ate-auto')
      expect(ateAuto.exists()).toBe(true)
      expect(ateAuto.attributes('style')).toContain('scaleX(')
      expect(ateAuto.attributes('style')).not.toContain('width:')

      // 2. Bracket round columns reveal sequentially via pure compositor transform + opacity with 70ms stagger
      const colCalls = animateCalls.filter(
        (c) => c.el.classList.contains('po-round-col') || c.el.classList.contains('po-finals-col')
      )
      expect(colCalls.length).toBeGreaterThanOrEqual(3)
      expect(Number(colCalls[0]!.options.duration)).toBeGreaterThanOrEqual(200)
      expect(colCalls[0]!.keyframes[0]?.transform).toBe('translate3d(-18px, 0, 0) scaleX(0.97)')
      expect(colCalls[0]!.keyframes[1]?.transform).toBe('translate3d(0px, 0, 0) scaleX(1)')
      const delays = colCalls.map((c) => Number(c.options.delay ?? 0))
      expect(delays).toContain(0)
      expect(delays).toContain(70)

      // 2b. Re-simulating / overriding winner path connectors reveals smoothly via transform + opacity
      animateCalls.length = 0
      await wrapper.find('[data-testid="match-blue-row-M1"]').trigger('click')
      await waitForUiAndSim()
      const connectorCalls = animateCalls.filter((c) =>
        c.el.classList.contains('po-bracket-svg-winners')
      )
      expect(connectorCalls.length).toBeGreaterThanOrEqual(1)
      expect(Number(connectorCalls[0]!.options.duration)).toBeGreaterThanOrEqual(200)
      expect(connectorCalls[0]!.keyframes[0]?.transform).toBe('translate3d(-12px, 0, 0)')
      expect(connectorCalls[0]!.keyframes[1]?.transform).toBe('translate3d(0px, 0, 0)')

      // 3. Matrix view: first render lightweight row-level stagger (<= 10 rows instead of 80 cells), then crossfade on recalculation
      animateCalls.length = 0
      await wrapper.find('[data-testid="playoff-view-tab-matrix"]').trigger('click')
      await flushPromises()

      const rowCalls = animateCalls.filter(
        (c) => c.el.tagName === 'TR' && c.el.closest('.po-matrix-table tbody')
      )
      expect(rowCalls.length).toBeGreaterThanOrEqual(4)
      expect(Number(rowCalls[0]!.options.duration)).toBeGreaterThanOrEqual(240)
      expect(rowCalls[0]!.keyframes[0]).toMatchObject({ opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.985)' })
      expect(rowCalls[1]!.options.delay).toBe(45)

      animateCalls.length = 0
      playoffStore.setMatchOverride('M1', 'red')
      await waitForUiAndSim()

      const recalcCrossfade = animateCalls.find((c) => c.el.classList.contains('po-table-region'))
      expect(recalcCrossfade).toBeDefined()
      expect(Number(recalcCrossfade!.options.duration)).toBeGreaterThanOrEqual(240)
      const recalcCellStagger = animateCalls.filter(
        (c) => (c.el.tagName === 'TD' || c.el.tagName === 'TH') && c.el.closest('.po-matrix-table')
      )
      expect(recalcCellStagger).toHaveLength(0)

      // 4. Schedule view: initial mount stagger (40ms capped, >=240ms)
      animateCalls.length = 0
      await wrapper.find('[data-testid="playoff-view-tab-schedule"]').trigger('click')
      await flushPromises()
      const scheduleCalls = animateCalls.filter((c) => c.el.classList.contains('po-schedule-card'))
      expect(scheduleCalls.length).toBeGreaterThanOrEqual(4)
      expect(Number(scheduleCalls[0]!.options.duration)).toBeGreaterThanOrEqual(240)
      expect(scheduleCalls[0]!.options.delay).toBe(0)
      expect(scheduleCalls[1]!.options.delay).toBe(40)

      // 5. Path view: initial mount stagger (40ms, >=240ms)
      animateCalls.length = 0
      await wrapper.find('[data-testid="playoff-view-tab-path"]').trigger('click')
      await flushPromises()
      const pathCalls = animateCalls.filter((c) => c.el.hasAttribute('data-path-stagger'))
      expect(pathCalls.length).toBeGreaterThanOrEqual(3)
      expect(Number(pathCalls[0]!.options.duration)).toBeGreaterThanOrEqual(240)
      expect(pathCalls[1]!.options.delay).toBe(40)

      // 6. Reduced motion skips JS/WAAPI staggers cleanly
      playoffStore.setViewMode('bracket')
      await flushPromises()
      animateCalls.length = 0
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
      const reducedWrapper = track(
        mount(PlayoffSimulatorView, {
          props: { eventId: 'evt-po-1' },
          global: { plugins: [i18n] }
        })
      )
      await waitForUiAndSim()
      expect(reducedWrapper.find('[data-testid="playoff-bracket-tree"]').exists()).toBe(true)
      expect(animateCalls).toHaveLength(0)
    } finally {
      if (origAnimateDesc) {
        Object.defineProperty(HTMLElement.prototype, 'animate', origAnimateDesc)
      } else {
        delete (HTMLElement.prototype as { animate?: unknown }).animate
      }
      if (origSvgAnimateDesc) {
        Object.defineProperty(SVGElement.prototype, 'animate', origSvgAnimateDesc)
      } else {
        delete (SVGElement.prototype as { animate?: unknown }).animate
      }
      if (origGetRectDesc) {
        Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRectDesc)
      } else {
        delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
      }
      window.matchMedia = origMatchMedia
    }
  })
})
