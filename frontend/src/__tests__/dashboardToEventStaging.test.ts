import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { i18n } from '@/i18n'
import { transitionState } from '@/utils/transitionState'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import { usePitScoutStore } from '@/stores/pitScout'
import { usePitBoxStore } from '@/stores/pitBox'
import { usePlayoffStore } from '@/stores/playoff'
import { useAiStore } from '@/stores/ai'

const bridgeSpies = {
  initEventCrdt: vi.fn(async () => {}),
  disposeEventCrdtSession: vi.fn(async () => {}),
  setupWebRTC: vi.fn(),
  cleanupWebRTC: vi.fn(),
  handleBeforeUnload: vi.fn()
}

vi.mock('@/views/useEventWebRtcBridge', () => ({
  useEventWebRtcBridge: () => bridgeSpies
}))

import EventView from '@/views/EventView.vue'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, '..')
const mountedWrappers: VueWrapper[] = []

function track<T extends VueWrapper>(wrapper: T): T {
  mountedWrappers.push(wrapper)
  return wrapper
}

function makeDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function resetTransitionState() {
  const epoch = transitionState.beginRouteTransition(undefined, { sharedDashboardEnter: false })
  transitionState.endRouteTransition(epoch)
  transitionState.sharedElementId = null
  transitionState.activeToken = null
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  resetTransitionState()
  bridgeSpies.initEventCrdt.mockClear()
  bridgeSpies.disposeEventCrdtSession.mockClear()
  bridgeSpies.setupWebRTC.mockClear()
  bridgeSpies.cleanupWebRTC.mockClear()
  bridgeSpies.handleBeforeUnload.mockClear()
})

const origProtoAnimate = HTMLElement.prototype.animate

afterEach(() => {
  HTMLElement.prototype.animate = origProtoAnimate
  while (mountedWrappers.length > 0) {
    mountedWrappers.pop()?.unmount()
  }
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetTransitionState()
})

async function setupAuthedEventContext(eventId = 'evt-stage-1') {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 })
  localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'Host', token: 'tok' }))
  useUserStore().$patch({ user: { id: 'u1', username: 'Host', token: 'tok' } })
  useEventStore().$patch({
    events: [{ id: eventId, name: 'Staging Championship', inviteCode: 'STG001', hostId: 'u1' }],
    currentEvent: { id: eventId, name: 'Staging Championship', inviteCode: 'STG001', hostId: 'u1' }
  })

  const recordStore = useRecordStore()
  const scheduleStore = useScheduleStore()
  const pitStore = usePitScoutStore()
  const pitBoxStore = usePitBoxStore()
  const playoffStore = usePlayoffStore()
  const aiStore = useAiStore()

  const spies = {
    fetchRecords: vi.spyOn(recordStore, 'fetchRecords').mockResolvedValue(),
    fetchTags: vi.spyOn(recordStore, 'fetchTags').mockResolvedValue(),
    loadSchedule: vi.spyOn(scheduleStore, 'loadSchedule').mockResolvedValue(),
    fetchPitData: vi.spyOn(pitStore, 'fetchPitData').mockResolvedValue(),
    flushPendingPit: vi.spyOn(pitStore, 'flushPendingPitRecords').mockResolvedValue(),
    loadPitBox: vi.spyOn(pitBoxStore, 'loadEventState').mockResolvedValue(),
    loadPlayoff: vi.spyOn(playoffStore, 'loadEventState').mockImplementation(() => {}),
    fetchAiProfiles: vi.spyOn(aiStore, 'fetchProfiles').mockResolvedValue([])
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'login', component: { template: '<div>login</div>' } },
      { path: '/dashboard', name: 'dashboard', component: { template: '<div>dash</div>' } },
      { path: '/event/:eventId', name: 'event', component: EventView, props: true }
    ]
  })
  await router.push(`/event/${eventId}`)
  await router.isReady()

  return { router, spies, aiStore }
}

function mountEventView(router: Awaited<ReturnType<typeof setupAuthedEventContext>>['router']) {
  return track(
    mount(EventView, {
      attachTo: document.body,
      global: {
        plugins: [router, i18n],
        stubs: {
          ScoutingForm: { template: '<div data-testid="stub-scout">Scout Form</div>' },
          RankingsTable: { template: '<div data-testid="stub-rankings">Rankings</div>' },
          AiCopilotDock: { template: '<div data-testid="stub-dock">Dock</div>' },
          AiSettingsModal: { template: '<div data-testid="stub-ai-settings" />' },
          SasVerificationModal: { template: '<div />' },
          SessionConflictModal: { template: '<div />' },
          TakeoverPromptModal: { template: '<div />' },
          RenameModal: { template: '<div />' },
          OfflineSyncModal: { template: '<div />' },
          MobileQrModal: { template: '<div />' },
          RouterView: { template: '<div />' }
        }
      }
    })
  )
}

describe('Dashboard -> EventView 4-beat staging, latched mounting & animation overhead gates', () => {
  it('transitionState gates waitForRouteTransition on active epoch and respects timeout failsafe', async () => {
    vi.useFakeTimers()

    await expect(transitionState.waitForRouteTransition(50)).resolves.toBeUndefined()

    const d1 = makeDeferred()
    const epoch1 = transitionState.beginRouteTransition(d1.promise, { sharedDashboardEnter: true })
    expect(transitionState.isSharedDashboardEnter).toBe(true)

    let resolved = false
    const waitP = transitionState.waitForRouteTransition(500).then(() => {
      resolved = true
    })
    await Promise.resolve()
    expect(resolved).toBe(false)

    const d2 = makeDeferred()
    const epoch2 = transitionState.beginRouteTransition(d2.promise, { sharedDashboardEnter: true })
    transitionState.endRouteTransition(epoch1)
    expect(transitionState.isSharedDashboardEnter).toBe(true)

    d1.resolve()
    await waitP
    expect(resolved).toBe(true)

    let timedOut = false
    const waitTimeout = transitionState.waitForRouteTransition(40).then(() => {
      timedOut = true
    })
    await vi.advanceTimersByTimeAsync(45)
    await waitTimeout
    expect(timedOut).toBe(true)

    transitionState.endRouteTransition(epoch2)
    expect(transitionState.isSharedDashboardEnter).toBe(false)
  })

  it('executes 4 non-overlapping beats (flight -> 80ms shell settle -> active tab reveal -> post-reveal 2-tier hydration) and latches unopened overlays', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return setTimeout(() => cb(performance.now()), 16) as unknown as number
    })

    const { router, spies, aiStore } = await setupAuthedEventContext('evt-stage-1')

    const flight = makeDeferred()
    const epoch = transitionState.beginRouteTransition(flight.promise, { sharedDashboardEnter: true })

    const wrapper = mountEventView(router)
    await nextTick()

    // Beat 1 (during title flight): only lightweight shell + placeholder; zero tab content, zero overlays, zero data calls
    expect(wrapper.find('.event-name').text()).toBe('Staging Championship')
    expect(wrapper.find('.tab-bar').exists()).toBe(true)
    expect(wrapper.find('.stage-flight-placeholder').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-scout"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-dock"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-ai-settings"]').exists()).toBe(false)
    expect(spies.fetchRecords).not.toHaveBeenCalled()

    // Beat 2 (flight just landed, after 2 rAF=32ms + 0ms tick, before 80ms shell settle buffer elapses): shell stabilizes first
    flight.resolve()
    transitionState.endRouteTransition(epoch)
    await flushPromises()
    await vi.advanceTimersByTimeAsync(40)
    await flushPromises()
    expect(wrapper.find('.stage-flight-placeholder').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-scout"]').exists()).toBe(false)

    // Beat 3 (after 80ms settle buffer): active tab mounts, unopened dock/modals stay unmounted, and Tier 1 waits for 440ms reveal
    await vi.advanceTimersByTimeAsync(80)
    await flushPromises()
    await nextTick()

    expect(wrapper.find('.stage-flight-placeholder').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-scout"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="stub-dock"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="stub-ai-settings"]').exists()).toBe(false)

    // Mid-reveal (+200ms of 440ms): Tier 1 must still not preempt entrance reveal animation
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    expect(spies.fetchRecords).not.toHaveBeenCalled()
    expect(spies.loadSchedule).not.toHaveBeenCalled()

    // Beat 4 (+260ms, past 440ms reveal window): Tier 1 fires while Tier 2 still yields for 160ms
    await vi.advanceTimersByTimeAsync(260)
    await flushPromises()
    expect(spies.fetchRecords).toHaveBeenCalledTimes(1)
    expect(spies.fetchTags).toHaveBeenCalledTimes(1)
    expect(spies.loadSchedule).toHaveBeenCalledTimes(1)
    expect(spies.fetchPitData).toHaveBeenCalledTimes(1)
    expect(spies.loadPitBox).not.toHaveBeenCalled()
    expect(spies.loadPlayoff).not.toHaveBeenCalled()
    expect(bridgeSpies.initEventCrdt).not.toHaveBeenCalled()
    expect(bridgeSpies.setupWebRTC).not.toHaveBeenCalled()

    // Past +160ms Tier 2 yield: secondary stores, CRDT, WebRTC, and AI profiles hydrate
    await vi.advanceTimersByTimeAsync(170)
    await flushPromises()
    expect(spies.loadPitBox).toHaveBeenCalledWith('evt-stage-1', { loadCadBinary: false })
    expect(spies.loadPlayoff).toHaveBeenCalledWith('evt-stage-1')
    expect(bridgeSpies.initEventCrdt).toHaveBeenCalledTimes(1)
    expect(bridgeSpies.setupWebRTC).toHaveBeenCalledTimes(1)
    expect(spies.fetchAiProfiles).toHaveBeenCalledTimes(1)

    // Latched on-demand mounting: opening Dock mounts it, closing Dock keeps it latched for exit animation
    aiStore.setDockOpen(true)
    await nextTick()
    expect(wrapper.find('[data-testid="stub-dock"]').exists()).toBe(true)
    aiStore.setDockOpen(false)
    await nextTick()
    expect(wrapper.find('[data-testid="stub-dock"]').exists()).toBe(true)
  })

  it('plays 420ms compositor reveal on non-scout tab after shell settle buffer completes', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      return setTimeout(() => cb(performance.now()), 16) as unknown as number
    })

    const { router } = await setupAuthedEventContext('evt-stage-rank')
    await router.push('/event/evt-stage-rank?tab=rankings')
    await router.isReady()

    const flight = makeDeferred()
    const epoch = transitionState.beginRouteTransition(flight.promise, { sharedDashboardEnter: true })

    const animateSpy = vi.fn(() => ({
      finished: Promise.resolve(),
      cancel: vi.fn()
    }) as unknown as Animation)
    HTMLElement.prototype.animate = animateSpy

    const wrapper = mountEventView(router)
    await nextTick()
    expect(wrapper.find('.stage-flight-placeholder').exists()).toBe(true)
    expect(animateSpy).not.toHaveBeenCalled()

    flight.resolve()
    transitionState.endRouteTransition(epoch)
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120)
    await flushPromises()
    await nextTick()

    expect(wrapper.find('[data-testid="stub-rankings"]').exists()).toBe(true)
    expect(animateSpy).toHaveBeenCalledWith(
      [
        { opacity: 0, transform: 'translate3d(0, 18px, 0) scale(0.988)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
      ],
      expect.objectContaining({ duration: 420, fill: 'none' })
    )
  })

  it('cancels all deferred hydration and timers if unmounted mid-flight before transition finishes', async () => {
    vi.useFakeTimers()

    const { router, spies } = await setupAuthedEventContext('evt-stage-abort')
    const flight = makeDeferred()
    const epoch = transitionState.beginRouteTransition(flight.promise, { sharedDashboardEnter: true })

    const wrapper = mountEventView(router)
    await nextTick()
    expect(wrapper.find('.stage-flight-placeholder').exists()).toBe(true)

    wrapper.unmount()
    flight.resolve()
    transitionState.endRouteTransition(epoch)
    await flushPromises()
    await vi.advanceTimersByTimeAsync(800)
    await flushPromises()

    expect(spies.fetchRecords).not.toHaveBeenCalled()
    expect(spies.loadSchedule).not.toHaveBeenCalled()
    expect(spies.loadPitBox).not.toHaveBeenCalled()
    expect(bridgeSpies.initEventCrdt).not.toHaveBeenCalled()
    expect(bridgeSpies.setupWebRTC).not.toHaveBeenCalled()
  })

  it('static performance gates: no layout width/padding transitions on bracket/aside, no idle breathing, and no box-shadow rasterization', () => {
    const playoffCss = fs.readFileSync(
      path.resolve(SRC_ROOT, 'components/playoff/PlayoffSimulatorView.css'),
      'utf-8'
    )
    const bracketRule = playoffCss.match(/\.po-bracket-canvas\s*\{[^}]*transition:[^}]*\}/)
    expect(bracketRule).not.toBeNull()
    expect(bracketRule![0]).not.toMatch(/\bwidth\b/)

    const asideRule = playoffCss.match(/\.po-editor-aside\s*\{[^}]*grid-template-rows:[^}]*transition:[^}]*\}/)
    expect(asideRule).not.toBeNull()
    const asideTransition = asideRule![0].match(/transition:\s*[^;]+;/)
    expect(asideTransition).not.toBeNull()
    expect(asideTransition![0]).not.toMatch(/\bpadding\b/)

    const aiEmptySrc = fs.readFileSync(path.resolve(SRC_ROOT, 'components/ai/AiEmptyState.vue'), 'utf-8')
    expect(aiEmptySrc).not.toContain('ai-badge-breath')

    const eventCss = fs.readFileSync(path.resolve(SRC_ROOT, 'views/EventView.css'), 'utf-8')
    const dotRule = eventCss.match(/\.copilot-stream-dot\s*\{[^}]*\}/)
    expect(dotRule).not.toBeNull()
    expect(dotRule![0]).not.toContain('box-shadow')

    const dashCss = fs.readFileSync(path.resolve(SRC_ROOT, 'views/DashboardView.css'), 'utf-8')
    const cardRule = dashCss.match(/\.event-card\s*\{[^}]*\}/)
    expect(cardRule).not.toBeNull()
    expect(cardRule![0]).not.toContain('box-shadow')
  })
})
