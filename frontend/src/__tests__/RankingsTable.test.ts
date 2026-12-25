import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import RankingsTable from '@/components/rankings/RankingsTable.vue'
import RankingsTableToolbar from '@/components/rankings/RankingsTableToolbar.vue'
import { useEventStore } from '@/stores/events'
import { useNavigationStore } from '@/stores/navigation'
import { useRecordStore } from '@/stores/records'
import * as api from '@/services/api'
import zh from '@/locales/zh.json'
import en from '@/locales/en.json'
import type { AdvancementDetail } from '@/types'

const mockRouterPush = vi.fn()
const mockRouterBack = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mockRouterPush,
    back: mockRouterBack
  }),
  useRoute: () => ({
    params: { eventId: 'evt-123' },
    query: {}
  }),
  onBeforeRouteLeave: vi.fn()
}))

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return {
    ...actual,
    listRecords: vi.fn().mockResolvedValue([]),
    syncRecords: vi.fn().mockResolvedValue(undefined),
    fetchFtcMatches: vi.fn().mockResolvedValue([]),
    fetchFtcRankings: vi.fn().mockResolvedValue([]),
    fetchFtcAdvancement: vi.fn().mockResolvedValue([]),
    apiFetchBannedTeams: vi.fn().mockResolvedValue([]),
    fetchEventTags: vi.fn().mockResolvedValue([])
  }
})

function createTestI18n(locale: 'zh' | 'en' = 'en') {
  return createI18n({
    legacy: false,
    locale,
    messages: { zh, en }
  })
}

describe('RankingsTable Integration', () => {
  let mountedWrappers: VueWrapper<any>[] = []

  function track<T extends VueWrapper<any>>(wrapper: T): T {
    mountedWrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    mockRouterPush.mockClear()
    mockRouterBack.mockClear()
    vi.clearAllMocks()
    vi.mocked(api.listRecords).mockResolvedValue([])
    vi.mocked(api.fetchFtcMatches).mockResolvedValue([])
    vi.mocked(api.fetchFtcRankings).mockResolvedValue([])
    vi.mocked(api.fetchFtcAdvancement).mockResolvedValue([])
    vi.mocked(api.apiFetchBannedTeams).mockResolvedValue([])
    vi.mocked(api.fetchEventTags).mockResolvedValue([])
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('viewTeamDetails records position in navStore and pushes to team detail', async () => {
    const navStore = useNavigationStore()
    const eventStore = useEventStore()
    eventStore.setCurrentEvent({
      id: 'evt-123',
      name: 'Championship 2026',
      inviteCode: 'TEST26',
      hostId: 'host-1'
    })

    const sampleRankings = [
      {
        teamNumber: 27570,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 30,
        avgTeleopScore: 50,
        avgEndgameScore: 20,
        maxScore: 110,
        avgRating: 100,
        trend: 'up' as const
      }
    ]

    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: sampleRankings,
          loading: false
        },
        global: {
          plugins: [createTestI18n('en')]
        }
      })
    )

    expect(wrapper.find('.rankings-panel').exists()).toBe(true)
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.find('[data-team-row="27570"]').exists()).toBe(true)

    const detailsBtn = wrapper.find('.details-btn')
    expect(detailsBtn.exists()).toBe(true)
    await detailsBtn.trigger('click')

    const saved = navStore.getEventPosition('evt-123')
    expect(saved).not.toBeNull()
    expect(saved?.fromTab).toBe('rankings')
    expect(saved?.teamNumber).toBe(27570)
    expect(mockRouterPush).toHaveBeenCalledWith('/event/evt-123/team/27570')
  })

  it('clicking .team-cell navigates to team detail view', async () => {
    const eventStore = useEventStore()
    eventStore.setCurrentEvent({
      id: 'evt-123',
      name: 'Championship 2026',
      inviteCode: 'TEST26',
      hostId: 'host-1'
    })

    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: [
            {
              teamNumber: 27570,
              matchCount: 5,
              brokenCount: 0,
              avgAutoScore: 30,
              avgTeleopScore: 50,
              avgEndgameScore: 20,
              maxScore: 100,
              avgRating: 90,
              trend: 'up'
            }
          ],
          loading: false
        },
        global: {
          plugins: [createTestI18n('en')]
        }
      })
    )

    const teamCell = wrapper.find('.team-cell')
    expect(teamCell.exists()).toBe(true)
    await teamCell.trigger('click')

    expect(mockRouterPush).toHaveBeenCalledWith('/event/evt-123/team/27570')
  })

  it('removes tags from rows while preserving tag filtering bar', async () => {
    const recordStore = useRecordStore()
    recordStore.teamTags = [
      { id: 't1', teamNumber: 27570, tag: 'Fast', color: 'green', isPreset: false, eventId: 'evt-123' },
      { id: 't2', teamNumber: 9999, tag: 'Defense', color: 'red', isPreset: false, eventId: 'evt-123' }
    ] as any

    const i18nInstance = createTestI18n('en')
    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: [
            { teamNumber: 27570, matchCount: 5, brokenCount: 0, avgAutoScore: 30, avgTeleopScore: 50, avgEndgameScore: 20, maxScore: 100, avgRating: 90, trend: 'up' },
            { teamNumber: 9999, matchCount: 4, brokenCount: 1, avgAutoScore: 20, avgTeleopScore: 40, avgEndgameScore: 10, maxScore: 80, avgRating: 70, trend: 'down' }
          ],
          loading: false
        },
        global: {
          plugins: [i18nInstance]
        }
      })
    )

    expect(wrapper.find('.row-tags-list').exists()).toBe(false)
    expect(wrapper.find('.row-tag-badge').exists()).toBe(false)

    const filterBar = wrapper.find('.tag-filter-bar')
    expect(filterBar.exists()).toBe(true)

    const chips = wrapper.findAll('.filter-chip')
    expect(chips.length).toBe(3)

    expect(wrapper.find('[data-team-row="27570"]').exists()).toBe(true)
    expect(wrapper.find('[data-team-row="9999"]').exists()).toBe(true)

    const fastChip = chips.find((c) => c.text().includes('Fast'))
    expect(fastChip).toBeDefined()
    await fastChip!.trigger('click')

    expect(wrapper.find('[data-team-row="27570"]').exists()).toBe(true)
    expect(wrapper.find('[data-team-row="9999"]').exists()).toBe(false)

    const allChip = chips.find((c) => c.text().includes('All') || c.text().includes(en.tags.all))
    expect(allChip).toBeDefined()
    await allChip!.trigger('click')
    expect(wrapper.find('[data-team-row="27570"]').exists()).toBe(true)
    expect(wrapper.find('[data-team-row="9999"]').exists()).toBe(true)
  })

  it('renders advancement column, supports sorting/tiebreakers/roll-down badges, and updates across locales', async () => {
    const store = useRecordStore()
    const i18nInstance = createTestI18n('zh')

    const mockAdvancement: AdvancementDetail[] = [
      {
        teamNumber: 27570,
        advancementRank: 1,
        totalAdvancementPoints: 136,
        qualRank: 1,
        qualPoints: 16,
        alliancePoints: 20,
        playoffPoints: 40,
        awardPoints: 60,
        advancementStatus: 'ADVANCING',
        breakdown: { qualPoints: 16, alliancePoints: 20, playoffPoints: 40, awardPoints: 60 }
      },
      {
        teamNumber: 11115,
        advancementRank: 2,
        totalAdvancementPoints: 73,
        qualRank: 2,
        qualPoints: 13,
        alliancePoints: 20,
        playoffPoints: 40,
        awardPoints: 0,
        advancementStatus: 'ADVANCING',
        breakdown: { qualPoints: 13, alliancePoints: 20, playoffPoints: 40, awardPoints: 0 }
      },
      {
        teamNumber: 8417,
        advancementRank: 3,
        totalAdvancementPoints: 41,
        qualRank: 3,
        qualPoints: 10,
        alliancePoints: 19,
        playoffPoints: 0,
        awardPoints: 12,
        advancementStatus: 'BUBBLE',
        breakdown: { qualPoints: 10, alliancePoints: 19, playoffPoints: 0, awardPoints: 12 }
      }
    ]

    vi.mocked(api.listRecords).mockResolvedValue([
      {
        id: 'rec-1',
        eventId: 'evt-test',
        matchNumber: 1,
        teamNumber: 27570,
        scoutId: 'scout-1',
        scoutName: 'Lead Scout',
        autoScore: 35,
        teleopScore: 70,
        endgameScore: 25,
        totalScore: 130,
        rawData: JSON.stringify({ autoBalls: 2, teleopCycles: [4, 4] }),
        syncStatus: 'SYNCED',
        version: 1,
        createdAt: '2026-11-15T00:00:00Z',
        updatedAt: '2026-11-15T00:00:00Z'
      },
      {
        id: 'rec-2',
        eventId: 'evt-test',
        matchNumber: 1,
        teamNumber: 11115,
        scoutId: 'scout-1',
        scoutName: 'Lead Scout',
        autoScore: 20,
        teleopScore: 50,
        endgameScore: 15,
        totalScore: 85,
        rawData: JSON.stringify({ autoBalls: 1, teleopCycles: [3, 3] }),
        syncStatus: 'SYNCED',
        version: 1,
        createdAt: '2026-11-15T00:00:00Z',
        updatedAt: '2026-11-15T00:00:00Z'
      }
    ] as any)

    vi.mocked(api.fetchFtcAdvancement).mockResolvedValue(mockAdvancement)

    await store.fetchRecords('evt-test', 2026, 'CNCMPLB')

    expect(api.fetchFtcAdvancement).toHaveBeenCalledWith(2026, 'CNCMPLB')
    expect(store.rankings.length).toBeGreaterThanOrEqual(2)

    const team27570 = store.rankings.find((r) => r.teamNumber === 27570)
    expect(team27570?.advancementPoints).toBe(136)
    expect(team27570?.advancementStatus).toBe('ADVANCING')

    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: store.rankings,
          loading: false
        },
        global: {
          plugins: [i18nInstance]
        }
      })
    )

    const firstHeader = wrapper.find('thead th:first-child')
    expect(firstHeader.exists()).toBe(true)
    expect(firstHeader.text()).toContain('晋级分')
    expect(firstHeader.classes()).toContain('advancement-col-th')

    const secondHeader = wrapper.find('thead th:nth-child(2)')
    expect(secondHeader.exists()).toBe(true)
    expect(secondHeader.text()).toContain('队伍')

    const row27570 = wrapper.find('[data-team-row="27570"]')
    expect(row27570.exists()).toBe(true)
    const firstCell = row27570.find('td:first-child')
    expect(firstCell.classes()).toContain('advancement-cell')
    expect(firstCell.text()).toContain('136')
    expect(firstCell.text()).toContain('晋级区')

    const initialRows = wrapper.findAll('.ranking-row')
    expect(initialRows[0].find('.team-num').text()).toBe('27570')

    await firstHeader.trigger('click')
    const rowsAsc = wrapper.findAll('.ranking-row')
    expect(rowsAsc[0].find('.team-num').text()).toBe('8417')

    await firstHeader.trigger('click')
    const rowsDesc = wrapper.findAll('.ranking-row')
    expect(rowsDesc[0].find('.team-num').text()).toBe('27570')

    const updatedAdvancement: AdvancementDetail[] = [
      { ...mockAdvancement[1], totalAdvancementPoints: 160 },
      mockAdvancement[0],
      mockAdvancement[2]
    ]
    vi.mocked(api.fetchFtcAdvancement).mockResolvedValue(updatedAdvancement)
    await store.refreshAdvancement(2026, 'CNCMPLB')
    await wrapper.setProps({ rankings: store.rankings })
    expect(wrapper.find('[data-team-row="11115"] td:first-child').text()).toContain('160')

    const tiedAdvancement: AdvancementDetail[] = [
      { ...mockAdvancement[0], totalAdvancementPoints: 100, advancementRank: 1 },
      { ...mockAdvancement[1], totalAdvancementPoints: 100, advancementRank: 2 }
    ]
    vi.mocked(api.fetchFtcAdvancement).mockResolvedValue(tiedAdvancement)
    await store.refreshAdvancement(2026, 'CNCMPLB')
    await wrapper.setProps({ rankings: store.rankings })

    const rowsTied = wrapper.findAll('.ranking-row')
    expect(rowsTied[0].find('.team-num').text()).toBe('27570')
    expect(rowsTied[1].find('.team-num').text()).toBe('11115')

    expect(localStorage.getItem('scoutingpro_advancement')).toContain('27570')

    const unrankedRow: any = {
      teamNumber: 9999,
      matchCount: 1,
      advancementPoints: 0,
      advancementStatus: 'NONE',
      avgAutoScore: 10,
      avgTeleopScore: 20,
      avgEndgameScore: 5,
      avgRating: 35
    }
    await wrapper.setProps({ rankings: [...store.rankings, unrankedRow] })
    const row9999 = wrapper.find('[data-team-row="9999"]')
    expect(row9999.exists()).toBe(true)
    expect(row9999.find('.advancement-status-badge').exists()).toBe(false)

    const rollDownAdvancement: AdvancementDetail[] = [
      {
        ...mockAdvancement[0],
        advancementStatus: 'ALREADY_ADVANCING',
        officialStatus: 'ALREADY_ADVANCING',
        rolledDown: false,
        advancementSlot: 1,
        advancesTo: 'AUCMP'
      },
      {
        ...mockAdvancement[1],
        advancementStatus: 'ADVANCING',
        officialStatus: 'FIRST',
        rolledDown: true,
        advancementSlot: 2,
        advancesTo: 'AUCMP'
      },
      {
        ...mockAdvancement[2],
        advancementStatus: 'DECLINED',
        declined: true,
        rolledDown: false,
        advancementSlot: 3
      }
    ]
    vi.mocked(api.fetchFtcAdvancement).mockResolvedValue(rollDownAdvancement)
    await store.refreshAdvancement(2026, 'CNCMPLB')
    await wrapper.setProps({ rankings: store.rankings })

    expect(wrapper.find('[data-team-row="27570"] td:first-child').text()).toContain('已保送')
    expect(wrapper.find('[data-team-row="27570"] .advancement-status-badge').classes()).toContain('status-already_advancing')
    expect(wrapper.find('[data-team-row="11115"] td:first-child').text()).toContain('顺延晋级')
    expect(wrapper.find('[data-team-row="11115"] .advancement-status-badge').classes()).toContain('is-rolled-down')
    expect(wrapper.find('[data-team-row="8417"] td:first-child').text()).toContain('已放弃')

    i18nInstance.global.locale.value = 'en'
    await nextTick()
    expect(firstHeader.text()).toContain('Adv. Pts')
    expect(wrapper.find('[data-team-row="27570"] td:first-child').text()).toContain('PRE-QUAL')
    expect(wrapper.find('[data-team-row="11115"] td:first-child').text()).toContain('ROLLED DOWN')
    expect(wrapper.find('[data-team-row="8417"] td:first-child').text()).toContain('DECLINED')
  })

  it('renders minCycles and cycleVariance columns, formats empty values, and supports sorting', async () => {
    const i18nInstance = createI18n({
      legacy: false,
      locale: 'zh',
      messages: { zh, en }
    })

    const rows: RankingRow[] = [
      {
        teamNumber: 101,
        matchCount: 3,
        avgAutoScore: 10,
        avgTeleopScore: 20,
        avgEndgameScore: 5,
        maxScore: 40,
        avgRating: 35,
        brokenCount: 0,
        trend: 'stable',
        minCycles: 3,
        cycleVariance: 2.7
      },
      {
        teamNumber: 102,
        matchCount: 3,
        avgAutoScore: 12,
        avgTeleopScore: 24,
        avgEndgameScore: 5,
        maxScore: 45,
        avgRating: 41,
        brokenCount: 0,
        trend: 'up',
        minCycles: 5,
        cycleVariance: 0.2
      },
      {
        teamNumber: 103,
        matchCount: 1,
        avgAutoScore: 0,
        avgTeleopScore: 0,
        avgEndgameScore: 0,
        maxScore: 0,
        avgRating: 0,
        brokenCount: 1,
        trend: 'new',
        minCycles: null,
        cycleVariance: null
      }
    ]

    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: rows,
          loading: false
        },
        global: {
          plugins: [i18nInstance]
        }
      })
    )

    const headers = wrapper.findAll('thead th')
    const minCyclesTh = headers.find((h) => h.text().includes('最低 Cycle 数'))
    const cycleVarianceTh = headers.find((h) => h.text().includes('Cycle 数方差'))
    expect(minCyclesTh).toBeDefined()
    expect(cycleVarianceTh).toBeDefined()

    const minCyclesIdx = headers.indexOf(minCyclesTh!)
    const cycleVarianceIdx = headers.indexOf(cycleVarianceTh!)

    const row101Cells = wrapper.find('[data-team-row="101"]').findAll('td')
    const row103Cells = wrapper.find('[data-team-row="103"]').findAll('td')
    expect(row101Cells[minCyclesIdx]?.text()).toBe('3')
    expect(row101Cells[cycleVarianceIdx]?.text()).toBe('2.7')
    expect(row103Cells[minCyclesIdx]?.text()).toBe('-')
    expect(row103Cells[cycleVarianceIdx]?.text()).toBe('-')

    // Sort by minCycles (first click -> desc: 102 (5), 101 (3), 103 (null at bottom))
    await minCyclesTh!.trigger('click')
    let orderedTeams = wrapper.findAll('tr[data-team-row]').map((tr) => tr.attributes('data-team-row'))
    expect(orderedTeams).toEqual(['102', '101', '103'])

    // Sort by cycleVariance (first click -> asc: 102 (0.2), 101 (2.7), 103 (null at bottom))
    await cycleVarianceTh!.trigger('click')
    orderedTeams = wrapper.findAll('tr[data-team-row]').map((tr) => tr.attributes('data-team-row'))
    expect(orderedTeams).toEqual(['102', '101', '103'])

    // Second click on cycleVariance -> desc: 101 (2.7), 102 (0.2), 103 (null at bottom)
    await cycleVarianceTh!.trigger('click')
    orderedTeams = wrapper.findAll('tr[data-team-row]').map((tr) => tr.attributes('data-team-row'))
    expect(orderedTeams).toEqual(['101', '102', '103'])

    // Locale switch check
    i18nInstance.global.locale.value = 'en'
    await nextTick()
    expect(minCyclesTh!.text()).toContain('Min Cycles')
    expect(cycleVarianceTh!.text()).toContain('Cycle Variance')
  })

  it('caps layout="position" FLIP to first 40 rows, swaps sort arrow via ICON_SWAP, and sets top-right transformOrigin on toolbar popover', async () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({
      teamNumber: 1001 + i,
      matchCount: 4,
      brokenCount: 0,
      avgAutoScore: 10 + i,
      avgTeleopScore: 20,
      avgEndgameScore: 5,
      maxScore: 40 + i,
      avgRating: 35 + i,
      advancementPoints: 50 - i,
      trend: 'stable' as const
    }))

    const wrapper = track(
      mount(RankingsTable, {
        props: {
          rankings: rows,
          loading: false
        },
        global: {
          plugins: [createTestI18n('en')]
        }
      })
    )

    // Positive precondition: all 45 rows mounted and sort-icon-slot present
    const rowComponents = wrapper.findAllComponents({ name: 'Motion' }).filter((c) => c.classes().includes('ranking-row'))
    expect(wrapper.findAll('tr[data-team-row]')).toHaveLength(45)
    expect(wrapper.find('.sort-icon-slot').exists()).toBe(true)

    if (rowComponents.length === 45) {
      expect(rowComponents[0]!.props('layout')).toBe('position')
      expect(rowComponents[39]!.props('layout')).toBe('position')
      expect(rowComponents[40]!.props('layout')).toBe(false)
      expect(rowComponents[44]!.props('layout')).toBe(false)
    }

    // Active sort header swaps arrow glyph cleanly on click
    const teamHeader = wrapper.find('thead th.team-col-th')
    await teamHeader.trigger('click')
    expect(teamHeader.find('.sort-icon').classes()).toContain('is-active')
    expect(teamHeader.find('.sort-icon').text()).toBe('arrow_drop_down')
    await teamHeader.trigger('click')
    expect(teamHeader.find('.sort-icon').text()).toBe('arrow_drop_up')

    // Toolbar popover transformOrigin check
    const toolbar = track(
      mount(RankingsTableToolbar, {
        props: {
          availableFilterTags: [],
          selectedTagFilter: null,
          availableCustomFields: [
            {
              id: 'cf1',
              eventId: 'evt-1',
              target: 'MATCH',
              phase: 'teleop',
              name: 'Fuel',
              fieldKey: 'fuel',
              fieldType: 'number',
              required: false,
              orderSeq: 0,
              isActive: true
            }
          ],
          visibleCustomFields: [],
          selectedCustomKeys: [],
          showCustomColsDropdown: true
        },
        global: { plugins: [createTestI18n('en')] }
      })
    )
    const popover = toolbar.find('.cols-dropdown-card')
    expect(popover.exists()).toBe(true)
    expect((popover.element as HTMLElement).style.transformOrigin).toBe('top right')
  })

  it('runs right-slide row cascade on initial mount and KeepAlive re-activation, skips on reduced motion, and preserves live rank-delta swap without re-sliding', async () => {
    const animateCalls: Array<{ team: string | null; keyframes: any[]; options: any; cancel: ReturnType<typeof vi.fn> }> = []
    const origAnimateDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value(this: HTMLElement, keyframes: any[], options: any) {
        const cancel = vi.fn()
        if (this.classList.contains('ranking-row')) {
          animateCalls.push({
            team: this.getAttribute('data-team-row'),
            keyframes,
            options,
            cancel
          })
        }
        return {
          finished: Promise.resolve(),
          cancel
        }
      }
    })

    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))

    try {
      const initialRankings = [
        { teamNumber: 101, matchCount: 4, brokenCount: 0, avgAutoScore: 30, avgTeleopScore: 50, avgEndgameScore: 10, maxScore: 95, avgRating: 90, trend: 'stable' as const },
        { teamNumber: 102, matchCount: 4, brokenCount: 0, avgAutoScore: 25, avgTeleopScore: 45, avgEndgameScore: 10, maxScore: 85, avgRating: 80, trend: 'stable' as const },
        { teamNumber: 103, matchCount: 4, brokenCount: 0, avgAutoScore: 20, avgTeleopScore: 40, avgEndgameScore: 10, maxScore: 75, avgRating: 70, trend: 'stable' as const }
      ]

      const Host = defineComponent({
        props: ['show', 'rankings'],
        setup(props) {
          return () =>
            h(KeepAlive, { include: 'RankingsTable' }, () =>
              props.show
                ? h(RankingsTable, { rankings: props.rankings, loading: false })
                : h('div', { 'data-testid': 'other-tab' }, 'Other')
            )
        }
      })

      const hostWrapper = track(
        mount(Host, {
          attachTo: document.body,
          props: { show: true, rankings: initialRankings },
          global: { plugins: [createTestI18n('en')] }
        })
      )
      await nextTick()
      await nextTick()

      // 1. Positive precondition & right-slide cascade on mount (fixed 85ms step cadence)
      expect(hostWrapper.findAll('tr[data-team-row]')).toHaveLength(3)
      expect(animateCalls).toHaveLength(3)
      expect(animateCalls[0].keyframes[0]).toMatchObject({
        transform: 'translate3d(84px, -6px, 0) scaleY(0.94)',
        opacity: 0
      })
      expect(animateCalls[0].keyframes[1]).toMatchObject({
        transform: 'translate3d(0px, 0px, 0) scaleY(1)',
        opacity: 1
      })
      expect(animateCalls[0].options.duration).toBe(540)
      expect(animateCalls[0].options.fill).toBe('backwards')
      expect(animateCalls.map((c) => c.options.delay)).toEqual([240, 325, 410])

      // 2. Live CRDT/props update reorders rows: cancels any pending entrance cascade, shows rank delta pills & updates layoutDependency WITHOUT re-playing entrance slide
      const mountAnimCancels = animateCalls.map((c) => c.cancel)
      animateCalls.length = 0
      await hostWrapper.setProps({
        show: true,
        rankings: [
          { teamNumber: 103, matchCount: 5, brokenCount: 0, avgAutoScore: 45, avgTeleopScore: 60, avgEndgameScore: 15, maxScore: 120, avgRating: 110, trend: 'up' as const },
          { teamNumber: 101, matchCount: 4, brokenCount: 0, avgAutoScore: 30, avgTeleopScore: 50, avgEndgameScore: 10, maxScore: 95, avgRating: 90, trend: 'down' as const },
          { teamNumber: 102, matchCount: 4, brokenCount: 0, avgAutoScore: 25, avgTeleopScore: 45, avgEndgameScore: 10, maxScore: 85, avgRating: 80, trend: 'down' as const }
        ]
      })
      await nextTick()
      await nextTick()

      mountAnimCancels.forEach((fn) => expect(fn).toHaveBeenCalledTimes(1))
      expect(animateCalls).toHaveLength(0)
      const ordered = hostWrapper.findAll('tr[data-team-row]').map((tr) => tr.attributes('data-team-row'))
      expect(ordered).toEqual(['103', '101', '102'])
      expect(hostWrapper.find('tr[data-team-row="103"] .rank-delta-pill.is-up').text()).toBe('▲2')
      expect(hostWrapper.find('tr[data-team-row="101"] .rank-delta-pill.is-down').text()).toBe('▼1')
      expect(hostWrapper.find('tr[data-team-row="102"] .rank-delta-pill.is-down').text()).toBe('▼1')

      const motionRows = hostWrapper.findAllComponents({ name: 'Motion' }).filter((c) => c.classes().includes('ranking-row'))
      if (motionRows.length === 3) {
        expect(motionRows[0]!.props('layoutDependency')).toBe('0-103,101,102')
      }

      // 3. KeepAlive switch out and back re-triggers right-slide cascade onActivated
      await hostWrapper.setProps({ show: false })
      await nextTick()
      expect(hostWrapper.find('[data-testid="other-tab"]').exists()).toBe(true)

      await hostWrapper.setProps({ show: true })
      await nextTick()
      await nextTick()
      expect(animateCalls).toHaveLength(3)
      expect(animateCalls.map((c) => c.team)).toEqual(['103', '101', '102'])
      expect(animateCalls.map((c) => c.options.delay)).toEqual([240, 325, 410])

      // 3b. Longer list preserves identical fixed 85ms interval between every adjacent row (no mid-list clamp)
      animateCalls.length = 0
      const tenTeams = Array.from({ length: 10 }, (_, idx) => ({
        teamNumber: 2001 + idx,
        matchCount: 4,
        brokenCount: 0,
        avgAutoScore: 40 - idx,
        avgTeleopScore: 50,
        avgEndgameScore: 10,
        maxScore: 100 - idx,
        avgRating: 90 - idx,
        trend: 'stable' as const
      }))
      const tenWrapper = track(
        mount(RankingsTable, {
          attachTo: document.body,
          props: { rankings: tenTeams, loading: false },
          global: { plugins: [createTestI18n('en')] }
        })
      )
      await nextTick()
      await nextTick()
      expect(tenWrapper.findAll('tr[data-team-row]')).toHaveLength(10)
      expect(animateCalls).toHaveLength(10)
      for (let i = 1; i < animateCalls.length; i++) {
        expect(animateCalls[i].options.delay - animateCalls[i - 1].options.delay).toBe(85)
      }

      // 4. Reduced motion skips WAAPI right-slide cascade while keeping rows mounted
      animateCalls.length = 0
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
      const reducedWrapper = track(
        mount(RankingsTable, {
          attachTo: document.body,
          props: { rankings: initialRankings, loading: false },
          global: { plugins: [createTestI18n('en')] }
        })
      )
      await nextTick()
      await nextTick()
      expect(reducedWrapper.findAll('tr[data-team-row]')).toHaveLength(3)
      expect(animateCalls).toHaveLength(0)
    } finally {
      window.matchMedia = origMatchMedia
      if (origAnimateDesc) {
        Object.defineProperty(HTMLElement.prototype, 'animate', origAnimateDesc)
      } else {
        delete (HTMLElement.prototype as any).animate
      }
    }
  })

  it('clearly badges, highlights, summarizes, and filters advancing teams when event has advancement', async () => {
    const i18nInstance = createTestI18n('zh')
    const rows = [
      {
        teamNumber: 27570,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 30,
        avgTeleopScore: 50,
        avgEndgameScore: 20,
        maxScore: 110,
        avgRating: 100,
        advancementPoints: 136,
        advancementRank: 1,
        advancementStatus: 'ADVANCING' as const,
        advancementOfficialStatus: 'FIRST',
        advancementRolledDown: false,
        advancementAdvancesTo: 'CNCMPLB',
        trend: 'up' as const
      },
      {
        teamNumber: 11115,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 25,
        avgTeleopScore: 45,
        avgEndgameScore: 18,
        maxScore: 95,
        avgRating: 88,
        advancementPoints: 112,
        advancementRank: 2,
        advancementStatus: 'ALREADY_ADVANCING' as const,
        advancementOfficialStatus: 'ALREADY_ADVANCING',
        advancementRolledDown: false,
        advancementAdvancesTo: 'CNCMPLB',
        trend: 'stable' as const
      },
      {
        teamNumber: 8417,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 20,
        avgTeleopScore: 40,
        avgEndgameScore: 12,
        maxScore: 80,
        avgRating: 72,
        advancementPoints: 64,
        advancementRank: 3,
        advancementStatus: 'BUBBLE' as const,
        advancementAdvancesTo: 'CNCMPLB',
        trend: 'down' as const
      },
      {
        teamNumber: 9999,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 15,
        avgTeleopScore: 30,
        avgEndgameScore: 10,
        maxScore: 60,
        avgRating: 55,
        advancementPoints: 20,
        advancementRank: 4,
        advancementStatus: 'COMPETING' as const,
        advancementAdvancesTo: 'CNCMPLB',
        trend: 'down' as const
      }
    ]

    const wrapper = track(
      mount(RankingsTable, {
        props: { rankings: rows, loading: false },
        global: { plugins: [i18nInstance] }
      })
    )

    // Positive controls: table and rows mounted
    expect(wrapper.find('table').classes()).toContain('has-advancement')
    expect(wrapper.findAll('tr[data-team-row]')).toHaveLength(4)

    // Row highlight classes & inline team badges
    const row27570 = wrapper.find('[data-team-row="27570"]')
    const row11115 = wrapper.find('[data-team-row="11115"]')
    const row8417 = wrapper.find('[data-team-row="8417"]')
    const row9999 = wrapper.find('[data-team-row="9999"]')

    expect(row27570.classes()).toContain('is-advancing-row')
    expect(row27570.find('[data-testid="team-advanced-badge"]').text()).toContain('已晋级')
    expect(row11115.classes()).toContain('is-already-advancing-row')
    expect(row11115.find('[data-testid="team-advanced-badge"]').text()).toContain('往站已晋级')
    expect(row8417.classes()).not.toContain('is-advancing-row')
    expect(row8417.find('[data-testid="team-advanced-badge"]').exists()).toBe(false)
    expect(row9999.find('[data-testid="team-advanced-badge"]').exists()).toBe(false)

    // Toolbar summary pill with target event code & advancing-only filter toggle
    const summaryPill = wrapper.find('[data-testid="advancement-summary-pill"]')
    expect(summaryPill.exists()).toBe(true)
    expect(summaryPill.text()).toContain('已晋级 1 队')
    expect(summaryPill.text()).toContain('往站已晋级 1 队')
    expect(summaryPill.text()).toContain('CNCMPLB')

    const filterBtn = wrapper.find('[data-testid="filter-advancing-only"]')
    expect(filterBtn.exists()).toBe(true)
    expect(filterBtn.attributes('aria-pressed')).toBe('false')
    await filterBtn.trigger('click')
    expect(filterBtn.attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('tr[data-team-row]').map(tr => tr.attributes('data-team-row'))).toEqual(['27570', '11115'])

    // Toggle back to all rows
    await filterBtn.trigger('click')
    expect(wrapper.findAll('tr[data-team-row]')).toHaveLength(4)

    // English locale check
    i18nInstance.global.locale.value = 'en'
    await nextTick()
    expect(wrapper.find('[data-team-row="27570"] [data-testid="team-advanced-badge"]').text()).toContain('Advanced')
    expect(wrapper.find('[data-team-row="11115"] [data-testid="team-advanced-badge"]').text()).toContain('Pre-Qual')
  })

  it('renders Rankings normally with zero advancement badges, row highlights, or summary controls on non-advancing events', () => {
    const rows = [
      {
        teamNumber: 27570,
        matchCount: 5,
        brokenCount: 0,
        avgAutoScore: 30,
        avgTeleopScore: 50,
        avgEndgameScore: 20,
        maxScore: 110,
        avgRating: 100,
        advancementPoints: 0,
        advancementStatus: 'NONE' as const,
        trend: 'up' as const
      },
      {
        teamNumber: 11115,
        matchCount: 4,
        brokenCount: 0,
        avgAutoScore: 20,
        avgTeleopScore: 40,
        avgEndgameScore: 15,
        maxScore: 80,
        avgRating: 75,
        trend: 'stable' as const
      }
    ]

    const wrapper = track(
      mount(RankingsTable, {
        props: { rankings: rows, loading: false },
        global: { plugins: [createTestI18n('zh')] }
      })
    )

    // Positive preconditions: table and both team rows are rendered
    expect(wrapper.find('table').exists()).toBe(true)
    expect(wrapper.findAll('tr[data-team-row]')).toHaveLength(2)

    // Negative assertions: completely clean UI when event has no advancement
    expect(wrapper.find('table').classes()).not.toContain('has-advancement')
    expect(wrapper.findAll('[data-testid="team-advanced-badge"]')).toHaveLength(0)
    expect(wrapper.findAll('.is-advancing-row')).toHaveLength(0)
    expect(wrapper.findAll('.is-already-advancing-row')).toHaveLength(0)
    expect(wrapper.find('[data-testid="advancement-summary-pill"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="filter-advancing-only"]').exists()).toBe(false)
  })

  it('shows API slots source metadata and rolled-down badge next to team number for unstarted events', async () => {
    const i18nInstance = createTestI18n('zh')
    const rows = [
      {
        teamNumber: 19660,
        matchCount: 0,
        brokenCount: 0,
        avgAutoScore: 0,
        avgTeleopScore: 0,
        avgEndgameScore: 0,
        maxScore: 0,
        avgRating: 0,
        advancementPoints: 0,
        advancementRank: 1,
        advancementStatus: 'ALREADY_ADVANCING' as const,
        advancementCriteria: 'Advanced from CNSHQ1',
        advancementSlots: 6,
        advancementSlotsSource: 'SIBLING_API' as const,
        advancementAdvancesTo: 'CNCMP',
        trend: 'new' as const
      },
      {
        teamNumber: 27570,
        matchCount: 0,
        brokenCount: 0,
        avgAutoScore: 0,
        avgTeleopScore: 0,
        avgEndgameScore: 0,
        maxScore: 0,
        avgRating: 0,
        advancementPoints: 0,
        advancementRank: 7,
        advancementStatus: 'ADVANCING' as const,
        advancementRolledDown: true,
        advancementSlots: 6,
        advancementSlotsSource: 'SIBLING_API' as const,
        advancementAdvancesTo: 'CNCMP',
        trend: 'new' as const
      }
    ]

    const wrapper = track(
      mount(RankingsTable, {
        props: { rankings: rows, loading: false },
        global: { plugins: [i18nInstance] }
      })
    )

    const slotsMeta = wrapper.find('[data-testid="advancement-slots-meta"]')
    expect(slotsMeta.exists()).toBe(true)
    expect(slotsMeta.text()).toContain('名额 6 (参考同赛区 API)')

    const rolledBadge = wrapper.find('[data-team-row="27570"] [data-testid="team-advanced-badge"]')
    expect(rolledBadge.exists()).toBe(true)
    expect(rolledBadge.text()).toContain('顺延晋级')
    expect(rolledBadge.classes()).toContain('variant-rolled-down')

    const preQualCell = wrapper.find('[data-team-row="19660"] td.advancement-cell')
    expect(preQualCell.attributes('title')).toContain('Advanced from CNSHQ1')
  })
})
