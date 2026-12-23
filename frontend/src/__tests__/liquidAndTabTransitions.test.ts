import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n } from '@/i18n'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useConnectionStore } from '@/stores/connection'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import EventView from '@/views/EventView.vue'
import MobileStatusPill from '@/components/common/MobileStatusPill.vue'
import TagPicker from '@/components/common/TagPicker.vue'
import ConnectionStatus from '@/components/common/ConnectionStatus.vue'
import PlayoffAllianceEditor from '@/components/playoff/PlayoffAllianceEditor.vue'
import type { PlayoffAlliance, TeamStrength } from '@/types/playoff'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return {
    ...actual,
    listRecords: vi.fn().mockResolvedValue([]),
    fetchPitRecords: vi.fn().mockResolvedValue({ records: [], officialTeams: [] }),
    fetchEventTags: vi.fn().mockResolvedValue([]),
    fetchFtcMatches: vi.fn().mockResolvedValue([]),
    fetchFtcRankings: vi.fn().mockResolvedValue([]),
    fetchFtcAdvancement: vi.fn().mockResolvedValue([]),
    apiFetchBannedTeams: vi.fn().mockResolvedValue([]),
    fetchCustomFields: vi.fn().mockResolvedValue([])
  }
})

function mockRect(el: Element | null | undefined, rect: Partial<DOMRect> = {}) {
  if (!el) return
  const base: DOMRect = {
    left: 20,
    top: 30,
    width: 110,
    height: 36,
    right: 130,
    bottom: 66,
    x: 20,
    y: 30,
    toJSON: () => ({})
  }
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ ...base, ...rect } as DOMRect)
}

function setupMockVt() {
  const docAny = document as Document & { startViewTransition?: any }
  const deferreds: Array<{
    resolveReady: () => void
    resolveFinished: () => void
    skipTransition: ReturnType<typeof vi.fn>
  }> = []

  const spy = vi.fn((cb: () => Promise<void> | void) => {
    let resolveReady!: () => void
    let resolveFinished!: () => void
    const skipTransition = vi.fn()
    const ready = new Promise<void>((r) => { resolveReady = r })
    const finished = new Promise<void>((r) => { resolveFinished = r })
    deferreds.push({ resolveReady, resolveFinished, skipTransition })
    const updateCallbackDone = Promise.resolve(cb())
    return { ready, updateCallbackDone, finished, skipTransition }
  })

  docAny.startViewTransition = spy
  return { spy, deferreds }
}

describe('EventView tab transitions & liquid morph components', () => {
  const docAny = document as Document & { startViewTransition?: any }
  const origStartVT = docAny.startViewTransition
  const origMatchMedia = window.matchMedia
  const origAnimate = document.documentElement.animate
  const wrappers: VueWrapper<any>[] = []

  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    delete document.documentElement.dataset.tabDirection
    i18n.global.locale.value = 'en'

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    document.documentElement.animate = vi.fn().mockReturnValue({} as Animation)
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('[]', { status: 200 })))
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    document.body.innerHTML = ''
    if (origStartVT === undefined) delete docAny.startViewTransition
    else docAny.startViewTransition = origStartVT
    window.matchMedia = origMatchMedia
    document.documentElement.animate = origAnimate
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    delete document.documentElement.dataset.tabDirection
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('EventView uses restored full-width .tab-indicator highlight bar + KeepAlive cache without startViewTransition or pill glider residue', async () => {
    const { spy } = setupMockVt()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 })

    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'Host', token: 'tok' }))
    useUserStore().$patch({ user: { id: 'u1', username: 'Host', token: 'tok' } })
    useEventStore().$patch({
      events: [{ id: 'evt-vt-1', name: 'VT Event', inviteCode: 'VT0001', hostId: 'u1' }],
      currentEvent: { id: 'evt-vt-1', name: 'VT Event', inviteCode: 'VT0001', hostId: 'u1' }
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'login', component: { template: '<div>login</div>' } },
        { path: '/event/:eventId', name: 'event', component: EventView, props: true }
      ]
    })

    await router.push('/event/evt-vt-1')
    await router.isReady()

    let scoutMountCount = 0
    const wrapper = track(
      mount(EventView, {
        attachTo: document.body,
        global: {
          plugins: [router, i18n],
          stubs: {
            ScoutingForm: {
              name: 'ScoutingForm',
              mounted() {
                scoutMountCount++
              },
              template: '<div data-testid="stub-scout">Scout</div>'
            },
            RankingsTable: { name: 'RankingsTable', template: '<div data-testid="stub-rankings">Rankings</div>' },
            HistoryList: { name: 'HistoryList', template: '<div data-testid="stub-history">History</div>' },
            AiCopilotDock: { template: '<div />' },
            RouterView: { template: '<div />' }
          }
        }
      })
    )
    await flushPromises()
    await nextTick()

    // Positive preconditions: tab bar, full-width bottom .tab-indicator highlight bar, and active scout button exist
    const tabBar = wrapper.find('.tab-bar')
    expect(tabBar.exists()).toBe(true)
    const indicator = tabBar.find('.tab-indicator')
    expect(indicator.exists()).toBe(true)
    expect((indicator.element as HTMLElement).style.getPropertyValue('--tab-index')).toBe('0')
    expect(Number((indicator.element as HTMLElement).style.getPropertyValue('--tab-count'))).toBeGreaterThanOrEqual(8)
    const scoutBtn = wrapper.find('.tab-btn[data-tab="scout"]')
    expect(scoutBtn.classes()).toContain('active')
    expect(scoutMountCount).toBe(1)

    // True retirement assertions: zero tab-pill-glider / tab-btn-label / event-tab-underline / tab-active-bg
    expect(wrapper.findAll('.tab-pill-glider')).toHaveLength(0)
    expect(wrapper.findAll('.tab-btn-label')).toHaveLength(0)
    expect(wrapper.findAll('.tab-active-bg')).toHaveLength(0)
    expect(wrapper.html()).not.toContain('event-tab-underline')
    expect(wrapper.html()).not.toContain('tab-active-bg')

    // Forward switch: scout -> rankings never invokes startViewTransition and advances --tab-index
    const rankingsBtn = wrapper.find('.tab-btn[data-tab="rankings"]')
    await rankingsBtn.trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
    expect(rankingsBtn.classes()).toContain('active')
    expect((indicator.element as HTMLElement).style.getPropertyValue('--tab-index')).toBe('5')
    expect(wrapper.find('[data-testid="stub-rankings"]').exists()).toBe(true)

    // Round-trip back to scout reuses KeepAlive instance (mounted count remains 1)
    await scoutBtn.trigger('click')
    await flushPromises()
    await nextTick()
    expect((indicator.element as HTMLElement).style.getPropertyValue('--tab-index')).toBe('0')
    expect(wrapper.find('[data-testid="stub-scout"]').exists()).toBe(true)
    expect(scoutMountCount).toBe(1)

    // Route query update works cleanly
    await router.replace({ query: { tab: 'history' } })
    await flushPromises()
    await nextTick()
    expect(wrapper.find('[data-testid="stub-history"]').exists()).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })

  it('handles rapid 3-tab clicks cleanly without VT freeze and applies mobile slot-aware directions', async () => {
    const { spy } = setupMockVt()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 })

    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'Host', token: 'tok' }))
    useUserStore().$patch({ user: { id: 'u1', username: 'Host', token: 'tok' } })
    useEventStore().$patch({
      events: [{ id: 'evt-vt-fast', name: 'Fast Mob', inviteCode: 'FAST01', hostId: 'u1' }],
      currentEvent: { id: 'evt-vt-fast', name: 'Fast Mob', inviteCode: 'FAST01', hostId: 'u1' }
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'login', component: { template: '<div>login</div>' } },
        { path: '/event/:eventId', name: 'event', component: EventView, props: true }
      ]
    })

    await router.push('/event/evt-vt-fast')
    await router.isReady()

    const wrapper = track(
      mount(EventView, {
        attachTo: document.body,
        global: {
          plugins: [router, i18n],
          stubs: {
            MobilePhaseWizardForm: { template: '<div data-testid="stub-mob-scout">MobScout</div>' },
            PitScoutView: { name: 'PitScoutView', template: '<div data-testid="stub-pit">Pit</div>' },
            RankingsTable: { name: 'RankingsTable', template: '<div data-testid="stub-rankings">Rankings</div>' },
            PlayoffSimulatorView: { template: '<div data-testid="stub-playoff">Playoff</div>' },
            HistoryList: { name: 'HistoryList', template: '<div data-testid="stub-history">History</div>' },
            AiCopilotDock: { template: '<div />' },
            RouterView: { template: '<div />' }
          }
        }
      })
    )
    await flushPromises()
    await nextTick()

    await wrapper.find('.tab-btn[data-tab="pit"]').trigger('click')
    await wrapper.find('.tab-btn[data-tab="rankings"]').trigger('click')
    await wrapper.find('.tab-btn[data-tab="history"]').trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('.tab-btn[data-tab="history"]').classes()).toContain('active')
    expect(wrapper.find('[data-testid="stub-history"]').exists()).toBe(true)
    expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)

    // Secondary slot 4 -> secondary slot 4 transition stays clean on mobile
    await wrapper.find('.tab-btn[data-tab="playoff"]').trigger('click')
    await flushPromises()
    await nextTick()
    expect(wrapper.find('[data-testid="stub-playoff"]').exists()).toBe(true)
  })

  it('A. MobileStatusPill toggles status-island mutually exclusively with liquid-expand VT and fallback', async () => {
    const { spy, deferreds } = setupMockVt()
    useConnectionStore().status = 'connected'

    const wrapper = track(
      mount(MobileStatusPill, {
        attachTo: document.body,
        global: { plugins: [i18n] },
        props: { eventName: 'FTC State', inviteCode: 'STATE1' }
      })
    )
    await nextTick()

    const pillBtn = wrapper.find('.status-pill')
    expect(pillBtn.exists()).toBe(true)
    mockRect(pillBtn.element, { left: 120, top: 8, width: 100, height: 28 })
    expect((pillBtn.element as HTMLElement).style.viewTransitionName).toBe('status-island')

    await pillBtn.trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.transitionType).toBe('liquid-expand')
    const hud = document.body.querySelector('.hud-popover') as HTMLElement | null
    expect(hud).not.toBeNull()
    expect(hud!.style.viewTransitionName).toBe('status-island')
    expect((pillBtn.element as HTMLElement).style.viewTransitionName).toBe('none')

    deferreds[0].resolveReady()
    deferreds[0].resolveFinished()
    await flushPromises()

    // Fallback when VT API is absent
    delete docAny.startViewTransition
    const closeBtn = document.body.querySelector('.btn-close-hud') as HTMLButtonElement
    closeBtn.click()
    await flushPromises()
    await nextTick()
    expect(document.body.querySelector('.hud-popover')).toBeNull()
    expect((pillBtn.element as HTMLElement).style.viewTransitionName).toBe('status-island')
  })

  it('A2. MobileStatusPill clears outgoing popover status-island synchronously on mid-open interrupt', async () => {
    const { spy, deferreds } = setupMockVt()
    useConnectionStore().status = 'connected'

    const wrapper = track(
      mount(MobileStatusPill, {
        attachTo: document.body,
        global: { plugins: [i18n] },
        props: { eventName: 'FTC State', inviteCode: 'STATE1' }
      })
    )
    await nextTick()

    const pillBtn = wrapper.find('.status-pill')
    mockRect(pillBtn.element, { left: 120, top: 8, width: 100, height: 28 })
    await pillBtn.trigger('click')
    await flushPromises()
    await nextTick()

    const hud = document.body.querySelector('.hud-popover') as HTMLElement
    expect(hud).not.toBeNull()
    expect(hud.style.viewTransitionName).toBe('status-island')
    mockRect(hud, { left: 80, top: 48, width: 340, height: 190 })

    // Interrupt mid-open before deferreds[0] finishes
    await pillBtn.trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).toHaveBeenCalledTimes(2)
    expect(deferreds[0].skipTransition).toHaveBeenCalledTimes(1)
    // Outgoing HUD DOM node must have status-island cleared synchronously even if MotionPresence defers DOM removal
    expect(hud.style.viewTransitionName).toBe('none')
    expect((pillBtn.element as HTMLElement).style.viewTransitionName).toBe('status-island')
    const activeIslands = [...document.body.querySelectorAll<HTMLElement>('*')].filter(
      (el) => el.style.viewTransitionName === 'status-island'
    )
    expect(activeIslands).toHaveLength(1)

    // Late settlement of superseded open VT must not break active close VT
    deferreds[0].resolveReady()
    deferreds[0].resolveFinished()
    await flushPromises()
    deferreds[1].resolveReady()
    deferreds[1].resolveFinished()
    await flushPromises()
    expect((pillBtn.element as HTMLElement).style.viewTransitionName).toBe('status-island')
  })

  it('B. TagPicker splits + button into tag-input + color dots and merges back on cancel', async () => {
    const { spy, deferreds } = setupMockVt()
    const wrapper = track(
      mount(TagPicker, {
        attachTo: document.body,
        global: { plugins: [i18n] },
        props: { eventId: 'evt-1', teamNumber: 27570 }
      })
    )
    await nextTick()

    const addBtn = wrapper.find('.btn-add-tag')
    expect(addBtn.exists()).toBe(true)
    mockRect(addBtn.element, { left: 10, top: 10, width: 80, height: 24 })
    expect((addBtn.element as HTMLElement).style.viewTransitionName).toBe('tag-add-27570')

    await addBtn.trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.transitionType).toBe('liquid-split')
    expect(wrapper.find('.btn-add-tag').exists()).toBe(false)

    const input = wrapper.find('.tag-input')
    expect(input.exists()).toBe(true)
    expect((input.element as HTMLElement).style.viewTransitionName).toBe('tag-add-27570')
    const dots = wrapper.findAll('.color-dot')
    expect(dots).toHaveLength(7)
    dots.forEach((dot, idx) => {
      mockRect(dot.element, { left: 100 + idx * 20, top: 40, width: 16, height: 16 })
      expect((dot.element as HTMLElement).style.viewTransitionName).toBe(`tag-dot-27570-${idx}`)
    })
    mockRect(input.element, { left: 10, top: 40, width: 140, height: 28 })

    deferreds[0].resolveReady()
    deferreds[0].resolveFinished()
    await flushPromises()

    await wrapper.find('.btn-cancel-add').trigger('click')
    await flushPromises()
    await nextTick()

    expect(spy).toHaveBeenCalledTimes(2)
    expect(document.documentElement.dataset.transitionType).toBe('liquid-merge')
    expect(wrapper.find('.btn-add-tag').exists()).toBe(true)
    expect((wrapper.find('.btn-add-tag').element as HTMLElement).style.viewTransitionName).toBe('tag-add-27570')
    deferreds[1].resolveReady()
    deferreds[1].resolveFinished()
    await flushPromises()
  })

  it('C. ConnectionStatus buds reconnect button without calling startViewTransition', async () => {
    const { spy } = setupMockVt()
    const conn = useConnectionStore()
    conn.status = 'connected'

    const wrapper = track(
      mount(ConnectionStatus, {
        global: { plugins: [i18n] }
      })
    )
    await nextTick()

    expect(wrapper.find('.connection-status').exists()).toBe(true)
    expect(wrapper.find('.reconnect-btn').exists()).toBe(false)

    conn.status = 'offline'
    await flushPromises()
    await nextTick()

    const reconnectBtn = wrapper.find('.reconnect-btn')
    expect(reconnectBtn.exists()).toBe(true)
    expect((reconnectBtn.element as HTMLElement).style.transformOrigin).toBe('left center')
    expect(spy).not.toHaveBeenCalled()
  })

  it('D. PlayoffAllianceEditor flies alliance-pick-flight from option to slot on merge VT and supports fallback', async () => {
    const { spy, deferreds } = setupMockVt()

    const pitStore = usePitScoutStore()
    pitStore.currentEventId = 'evt-1'
    pitStore.officialTeams = [
      { eventId: 'evt-1', teamNumber: 27570, nameFull: 'FTC Lions' } as any
    ]
    useRecordStore().records = [
      {
        id: 'rec-27570',
        eventId: 'evt-1',
        scoutId: 's1',
        scoutName: 'S1',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 50,
        teleopScore: 60,
        endgameScore: 10.5,
        totalScore: 120.5,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        isBroken: false,
        version: 1
      }
    ]

    const alliances: PlayoffAlliance[] = [
      { number: 1, teams: [null, null], starterIndices: [0, 1] }
    ]

    const wrapper = track(
      mount(PlayoffAllianceEditor, {
        attachTo: document.body,
        global: { plugins: [i18n] },
        props: {
          eventId: 'evt-1',
          alliances,
          allianceSize: 2,
          teamStrengthMap: new Map<number, TeamStrength>(),
          duplicateTeams: [],
          bannedTeams: [],
          highlightedAlliance: null
        }
      })
    )
    await nextTick()

    const slotInput = wrapper.find('[data-testid="alliance-1-slot-0-input"]')
    expect(slotInput.exists()).toBe(true)
    mockRect(slotInput.element, { left: 20, top: 20, width: 100, height: 32 })

    await slotInput.trigger('focus')
    await nextTick()

    const optionBtn = wrapper.find('.po-autocomplete-item')
    expect(optionBtn.exists()).toBe(true)
    mockRect(optionBtn.element, { left: 20, top: 64, width: 180, height: 30 })

    await optionBtn.trigger('mousedown')
    await flushPromises()
    await nextTick()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(document.documentElement.dataset.transitionType).toBe('liquid-merge')
    expect((slotInput.element as HTMLElement).style.viewTransitionName).toBe('alliance-pick-flight')
    expect(wrapper.emitted('setTeam')?.[0]).toEqual([1, 0, 27570])

    deferreds[0].resolveReady()
    deferreds[0].resolveFinished()
    await flushPromises()
    await nextTick()

    expect((slotInput.element as HTMLElement).style.viewTransitionName).toBe('none')

    // Fallback when VT API is absent
    delete docAny.startViewTransition
    await slotInput.trigger('focus')
    await nextTick()
    await wrapper.find('.po-autocomplete-item').trigger('mousedown')
    await flushPromises()
    expect(wrapper.emitted('setTeam')).toHaveLength(2)
  })

  it('E. EventView uses 100% horizontal workbench panning CSS and anchors scrolled leaving tab position', async () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url))
    const cssSrc = fs.readFileSync(path.resolve(testDir, '../views/EventView.css'), 'utf-8')
    const vueSrc = fs.readFileSync(path.resolve(testDir, '../views/EventView.vue'), 'utf-8')

    // Positive preconditions + continuous 100% workbench pan rules on desktop & mobile
    expect(cssSrc).toContain('.tab-t2-forward-enter-from')
    expect(cssSrc).toContain('.tab-t2-forward-leave-active')
    expect(cssSrc).toContain('transform: translate3d(100%, 0, 0);')
    expect(cssSrc).toContain('transform: translate3d(-100%, 0, 0);')
    expect(cssSrc).toContain('.tab-mob-forward-enter-from')
    expect(cssSrc).toContain('.tab-mob-forward-leave-active')
    expect(vueSrc).toContain('@before-leave="onTabBeforeLeave"')
    expect(vueSrc).toContain('@after-leave="onTabAfterLeave"')

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 })
    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'Host', token: 'tok' }))
    useUserStore().$patch({ user: { id: 'u1', username: 'Host', token: 'tok' } })
    useEventStore().$patch({
      events: [{ id: 'evt-pan-1', name: 'Pan Event', inviteCode: 'PAN001', hostId: 'u1' }],
      currentEvent: { id: 'evt-pan-1', name: 'Pan Event', inviteCode: 'PAN001', hostId: 'u1' }
    })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'login', component: { template: '<div>login</div>' } },
        { path: '/event/:eventId', name: 'event', component: EventView, props: true }
      ]
    })
    await router.push('/event/evt-pan-1')
    await router.isReady()

    const wrapper = track(
      mount(EventView, {
        attachTo: document.body,
        global: {
          plugins: [router, i18n],
          stubs: {
            Transition: false,
            transition: false,
            ScoutingForm: { name: 'ScoutingForm', template: '<div data-testid="stub-scout" style="height: 1200px;">Scout</div>' },
            RankingsTable: { name: 'RankingsTable', template: '<div data-testid="stub-rankings">Rankings</div>' },
            AiCopilotDock: { template: '<div />' },
            RouterView: { template: '<div />' }
          }
        }
      })
    )
    await flushPromises()
    await nextTick()

    const scroller = wrapper.find('.tab-content').element as HTMLElement
    const leavingEl = wrapper.find('[data-testid="stub-scout"]').element as HTMLElement
    expect(scroller).toBeTruthy()
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 180 })
    const origGetComputedStyle = window.getComputedStyle.bind(window)
    const gcsSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const base = origGetComputedStyle(el, pseudo)
      const wrap = (overrides: Record<string, string>) =>
        new Proxy(base, {
          get(target, prop) {
            if (typeof prop === 'string' && prop in overrides) return overrides[prop]
            if (prop === 'getPropertyValue') {
              return (name: string) => {
                const camel = name.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
                if (camel in overrides) return overrides[camel]
                return target.getPropertyValue(name)
              }
            }
            const val = Reflect.get(target, prop, target)
            return typeof val === 'function' ? val.bind(target) : val
          }
        })
      if (el === scroller) return wrap({ paddingTop: '24px' })
      if (el === leavingEl) {
        return wrap({
          transitionProperty: 'transform, opacity',
          transitionDuration: '0.6s, 0.46s',
          transitionDelay: '0s, 0s',
          animationDuration: '0s',
          animationDelay: '0s'
        })
      }
      return base
    })

    await wrapper.find('.tab-btn[data-tab="rankings"]').trigger('click')
    await flushPromises()
    await nextTick()

    // onTabBeforeLeave pins scrolled visual top (-156px) and resets container scrollTop to 0 while leaving
    expect(leavingEl.style.top).toBe('-156px')
    expect(scroller.scrollTop).toBe(0)

    // Real Transition expects one transitionend per declared property (transform + opacity)
    leavingEl.dispatchEvent(new Event('transitionend'))
    leavingEl.dispatchEvent(new Event('transitionend'))
    await flushPromises()
    await nextTick()
    expect(leavingEl.style.top).toBe('')
    gcsSpy.mockRestore()
  })
})
