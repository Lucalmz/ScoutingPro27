import { mount } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { KeepAlive, defineComponent, h, nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import HistoryList from '../components/history/HistoryList.vue'
import * as api from '../services/api'
import { useRecordStore } from '../stores/records'
import { useUserStore } from '../stores/user'
import { useEventStore } from '../stores/events'
import type { ScoutingRecord } from '../types'

const mockRoute = {
  params: { id: 'evt-1' },
  query: {} as Record<string, string>
}

vi.mock('vue-router', () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn()
  })
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key
    })
  }
})

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return {
    ...actual,
    markRecordsSynced: vi.fn().mockResolvedValue(undefined)
  }
})

function createRecord(overrides: Partial<ScoutingRecord> = {}): ScoutingRecord {
  return {
    id: 'rec-' + Math.random().toString(36).slice(2, 7),
    eventId: 'evt-1',
    scoutId: 'scout-1',
    scoutName: 'Tester',
    teamNumber: 27570,
    matchNumber: 1,
    autoScore: 30,
    teleopScore: 50,
    endgameScore: 20,
    totalScore: 100,
    syncStatus: 'SYNCED',
    isConflict: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    rawData: '{}',
    ...overrides
  } as ScoutingRecord
}

describe('HistoryList.vue Component & Animations', () => {
  const mountedWrappers: any[] = []
  const mountHistory = (options: any) => {
    const w = mount(HistoryList, options)
    mountedWrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    mockRoute.query = {}
    vi.clearAllMocks()
    vi.mocked(api.markRecordsSynced).mockResolvedValue(undefined)
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    vi.restoreAllMocks()
  })

  it('renders loading state when loading prop is true', () => {
    const wrapper = mountHistory({
      props: {
        records: [],
        loading: true
      }
    })
    expect(wrapper.find('.loading-msg').exists()).toBe(true)
    expect(wrapper.find('.loading-msg').text()).toBe('history.loading')
  })

  it('renders empty state when there are no records and not loading', () => {
    const wrapper = mountHistory({
      props: {
        records: [],
        loading: false
      }
    })
    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(wrapper.find('.empty-state').text()).toContain('history.no_data')
  })

  it('renders record list with scores and match information', () => {
    const records = [
      createRecord({ id: 'r1', matchNumber: 3, teamNumber: 27570, totalScore: 120 }),
      createRecord({ id: 'r2', matchNumber: 4, teamNumber: 27570, totalScore: 140 })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const cards = wrapper.findAll('.history-card')
    expect(cards.length).toBe(2)
    expect(wrapper.text()).toContain('120 history.pts')
    expect(wrapper.text()).toContain('140 history.pts')
    expect(wrapper.text()).toContain('Tester')
    expect(wrapper.text()).not.toContain('scout-1')
  })

  it('displays fallback username and never exposes raw scoutId when scoutName is absent', () => {
    const records = [
      createRecord({ id: 'r1', scoutId: 'usr_xyz999', scoutName: '' })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const scoutBadge = wrapper.find('.card-scout-id')
    expect(scoutBadge.exists()).toBe(true)
    expect(scoutBadge.text()).toContain('history.anonymous_scout')
    expect(scoutBadge.text()).not.toContain('usr_xyz999')
  })

  it('resolves current user username when scoutName is absent but scoutId matches currentUser', async () => {
    const { useUserStore } = await import('../stores/user')
    const userStore = useUserStore()
    userStore.user = { id: 'usr_me', username: 'MySpecialUsername', token: 'tok' } as any

    const records = [
      createRecord({ id: 'r1', scoutId: 'usr_me', scoutName: '' })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const scoutBadge = wrapper.find('.card-scout-id')
    expect(scoutBadge.exists()).toBe(true)
    expect(scoutBadge.text()).toContain('MySpecialUsername')
    expect(scoutBadge.text()).not.toContain('usr_me')
  })

  it('applies is-conflict-card class and displays conflict badge when isConflict is true', () => {
    const records = [
      createRecord({ id: 'r-normal', isConflict: false }),
      createRecord({ id: 'r-conflict', isConflict: true, syncStatus: 'SYNCED' })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const cards = wrapper.findAll('.history-card')
    expect(cards[0].classes()).not.toContain('is-conflict-card')
    expect(cards[1].classes()).toContain('is-conflict-card')

    const badge = cards[1].find('.conflict-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toContain('toast.conflict_badge')

    // Conflicted records allow editing even if syncStatus is SYNCED
    const editBtn = cards[1].find('.btn-edit')
    expect(editBtn.exists()).toBe(true)
    expect(editBtn.classes()).toContain('btn-edit-conflict')
  })

  it('highlights conflict when matching route query parameters', () => {
    mockRoute.query = { highlightMatch: '5', highlightTeam: '27570' }
    const records = [
      createRecord({ id: 'r-other', matchNumber: 2, teamNumber: 27570 }),
      createRecord({ id: 'r-target', matchNumber: 5, teamNumber: 27570 })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const cards = wrapper.findAll('.history-card')
    expect(cards[0].classes()).not.toContain('highlight-conflict')
    expect(cards[1].classes()).toContain('highlight-conflict')
  })

  it('emits editRecord event when edit button is clicked', async () => {
    const conflictRecord = createRecord({ id: 'r-edit', isConflict: true })
    const wrapper = mountHistory({
      props: {
        records: [conflictRecord],
        loading: false
      }
    })

    const editBtn = wrapper.find('.btn-edit')
    expect(editBtn.exists()).toBe(true)
    await editBtn.trigger('click')

    expect(wrapper.emitted('editRecord')).toBeTruthy()
    expect(wrapper.emitted('editRecord')![0]).toEqual([conflictRecord])
  })

  it('updates hover-highlight position on card mouseenter and hides on list mouseleave', async () => {
    const wrapper = mountHistory({
      props: {
        records: [createRecord({ id: 'r-hover' })],
        loading: false
      }
    })

    const highlightEl = wrapper.find('.hover-highlight')
    expect(highlightEl.exists()).toBe(true)
    expect((highlightEl.element as HTMLElement).style.opacity).toBe('0')

    const card = wrapper.find('.history-card')
    // Trigger mouseenter with mock offset properties
    Object.defineProperty(card.element, 'offsetTop', { value: 45, configurable: true })
    Object.defineProperty(card.element, 'offsetHeight', { value: 60, configurable: true })

    await card.trigger('mouseenter')

    expect((highlightEl.element as HTMLElement).style.opacity).toBe('1')
    expect((highlightEl.element as HTMLElement).style.transform).toBe('translate3d(0, 45px, 0)')
    expect((highlightEl.element as HTMLElement).style.height).toBe('60px')

    // Trigger mouseleave on list
    const list = wrapper.find('.history-list')
    await list.trigger('mouseleave')

    expect((highlightEl.element as HTMLElement).style.opacity).toBe('0')
  })

  it('correctly distinguishes synced records and pending records without legacy hostSeq', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const eventStore = useEventStore()
    const userStore = useUserStore()

    // Non-host scout viewing their own records (neither has hostSeq!)
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any
    userStore.user = { id: 'scout-1', username: 'Tester', token: 'tok' } as any

    const records = [
      createRecord({ id: 'r-synced', scoutId: 'scout-1', syncStatus: 'SYNCED' }),
      createRecord({ id: 'r-pending', scoutId: 'scout-1', syncStatus: 'PENDING' })
    ]
    const wrapper = mountHistory({
      props: {
        records,
        loading: false
      }
    })

    const cards = wrapper.findAll('.history-card')
    // First card is own SYNCED record without hostSeq -> MUST NOT show Resync button!
    expect(cards[0].find('.sync-badge').text()).toBe('check_circle')
    expect(cards[0].find('.sync-badge').classes()).toContain('is-synced')
    expect(cards[0].find('.btn-edit').exists()).toBe(true)
    expect(cards[0].find('.btn-resync').exists()).toBe(false)

    // Second card is own PENDING record -> rendered with pending icon, editable AND resyncable
    expect(cards[1].find('.sync-badge').text()).toBe('hourglass_empty')
    expect(cards[1].find('.sync-badge').classes()).toContain('is-pending')
    expect(cards[1].find('.btn-edit').exists()).toBe(true)
    expect(cards[1].find('.btn-resync').exists()).toBe(true)
  })

  it('triggers CRDT sync, marks SYNCED, and removes resync button when clicked online', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const { useConnectionStore } = await import('../stores/connection')
    const { useToastStore } = await import('../stores/toast')
    const { useRecordStore } = await import('../stores/records')
    const crdtMod = await import('prometheus-sync/crdt')
    const scoutingSyncMod = await import('../services/scoutingSync')
    await crdtMod.resetCrdtRegistryForTesting()

    const eventStore = useEventStore()
    const userStore = useUserStore()
    const recordStore = useRecordStore()
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any
    userStore.user = { id: 'scout-1', username: 'Tester', token: 'tok' } as any

    const handle = crdtMod.getOrCreateEventCrdt('evt-1', {
      deviceId: 'dev-scout-1',
      enableHttp: false,
      enableIndexedDb: false
    })

    const connStore = useConnectionStore()
    connStore.status = 'connected'
    const crdtSyncSpy = vi.fn().mockResolvedValue(true)
    connStore.setCrdtSyncTrigger(crdtSyncSpy)

    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')

    const unconfirmed = createRecord({ id: 'r-unconfirmed', scoutId: 'scout-1', syncStatus: 'PENDING' })
    recordStore.records = [unconfirmed]
    // Why: Pass the store's reactive array so markSynced() triggers re-render just like in production.
    const wrapper = mountHistory({
      props: {
        records: recordStore.records,
        loading: false
      }
    })

    const resyncBtn = wrapper.find('.btn-resync')
    expect(resyncBtn.exists()).toBe(true)
    await resyncBtn.trigger('click')
    await vi.waitFor(async () => {
      await nextTick()
      expect(crdtSyncSpy).toHaveBeenCalledWith('host')
      const crdtRec = scoutingSyncMod.readScoutingRecordsFromCrdt(handle.store, 'evt-1').find((r) => r.id === 'r-unconfirmed')
      expect(crdtRec).toBeDefined()
      expect(crdtRec?.authorPubKey).toBeTruthy()
      expect(crdtRec?.authorSig).toBeTruthy()
      expect(await scoutingSyncMod.verifyScoutingRecordSignature(crdtRec!)).toBe(true)
      expect(unconfirmed.syncStatus).toBe('SYNCED')
      expect(toastSpy).toHaveBeenCalledWith('history.resync_triggered', 'info')
      expect(wrapper.find('.btn-resync').exists()).toBe(false)
    }, { timeout: 1500 })

    await crdtMod.resetCrdtRegistryForTesting()
  })

  it('refuses to mark SYNCED and keeps resync button when device ECDSA signing fails online', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const { useConnectionStore } = await import('../stores/connection')
    const { useToastStore } = await import('../stores/toast')

    const eventStore = useEventStore()
    const userStore = useUserStore()
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any
    userStore.user = { id: 'scout-1', username: 'Tester', token: 'tok' } as any

    const connStore = useConnectionStore()
    connStore.status = 'connected'
    const crdtSyncSpy = vi.fn().mockResolvedValue(true)
    connStore.setCrdtSyncTrigger(crdtSyncSpy)

    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')
    vi.spyOn(globalThis.crypto.subtle, 'sign').mockRejectedValue(new Error('WebCrypto disabled'))

    const unconfirmed = createRecord({ id: 'r-unsigned-fail', scoutId: 'scout-1', syncStatus: 'PENDING' })
    const wrapper = mountHistory({
      props: {
        records: [unconfirmed],
        loading: false
      }
    })

    const resyncBtn = wrapper.find('.btn-resync')
    expect(resyncBtn.exists()).toBe(true)
    await resyncBtn.trigger('click')

    await vi.waitFor(async () => {
      await nextTick()
      expect(toastSpy).toHaveBeenCalledWith('history.resync_offline_queued', 'warning')
    }, { timeout: 1500 })

    expect(crdtSyncSpy).not.toHaveBeenCalled()
    expect(unconfirmed.syncStatus).toBe('PENDING')
    expect(wrapper.find('.btn-resync').exists()).toBe(true)
  })

  it('keeps PENDING status and shows warning toast when CRDT sync trigger fails online', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const { useConnectionStore } = await import('../stores/connection')
    const { useToastStore } = await import('../stores/toast')

    const eventStore = useEventStore()
    const userStore = useUserStore()
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any
    userStore.user = { id: 'scout-1', username: 'Tester', token: 'tok' } as any

    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setCrdtSyncTrigger(vi.fn().mockResolvedValue(false))

    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')

    const unconfirmed = createRecord({ id: 'r-unconfirmed-fail', scoutId: 'scout-1', syncStatus: 'PENDING' })
    const wrapper = mountHistory({
      props: {
        records: [unconfirmed],
        loading: false
      }
    })

    await wrapper.find('.btn-resync').trigger('click')
    await vi.waitFor(async () => {
      await nextTick()
      expect(unconfirmed.syncStatus).toBe('PENDING')
      expect(toastSpy).toHaveBeenCalledWith('history.resync_offline_queued', 'warning')
      expect(wrapper.find('.btn-resync').exists()).toBe(true)
    }, { timeout: 1500 })
  })

  it('shows offline queued toast when re-sync button is clicked while offline', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const { useConnectionStore } = await import('../stores/connection')
    const { useToastStore } = await import('../stores/toast')

    const eventStore = useEventStore()
    const userStore = useUserStore()
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any
    userStore.user = { id: 'scout-1', username: 'Tester', token: 'tok' } as any

    const connStore = useConnectionStore()
    connStore.status = 'offline'
    const crdtSyncSpy = vi.fn().mockResolvedValue(true)
    connStore.setCrdtSyncTrigger(crdtSyncSpy)

    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')

    const unconfirmed = createRecord({ id: 'r-unconfirmed-off', scoutId: 'scout-1', syncStatus: 'PENDING' })
    const wrapper = mountHistory({
      props: {
        records: [unconfirmed],
        loading: false
      }
    })

    const resyncBtn = wrapper.find('.btn-resync')
    expect(resyncBtn.exists()).toBe(true)
    await resyncBtn.trigger('click')
    await vi.waitFor(async () => {
      await nextTick()
      expect(crdtSyncSpy).not.toHaveBeenCalled()
      expect(unconfirmed.syncStatus).toBe('PENDING')
      expect(toastSpy).toHaveBeenCalledWith('history.resync_offline_queued', 'warning')
    }, { timeout: 1500 })
  })

  it('never renders resync button for active Host even if record is PENDING, but allows Standby Host for own PENDING records', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const { useConnectionStore } = await import('../stores/connection')
    const photoStorage = await import('../services/photoStorage')
    const mobileMod = await import('../composables/useIsMobile')
    vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)
    vi.spyOn(mobileMod, 'isMobileDevice').mockReturnValue(false)

    const eventStore = useEventStore()
    const userStore = useUserStore()
    const connStore = useConnectionStore()
    userStore.user = { id: 'host-user', username: 'Host', token: 'tok' } as any
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any

    const pendingOwn = createRecord({ id: 'r-host-pending', scoutId: 'host-user', syncStatus: 'PENDING' })
    const syncedOwn = createRecord({ id: 'r-host-synced', scoutId: 'host-user', syncStatus: 'SYNCED' })

    // 1. Active Host: cards & edit buttons render, but no resync button
    connStore.setStandbyHost(false)
    expect(eventStore.isHost).toBe(true)
    const activeHostWrapper = mountHistory({
      props: { records: [pendingOwn, syncedOwn], loading: false }
    })
    expect(activeHostWrapper.findAll('.history-card')).toHaveLength(2)
    expect(activeHostWrapper.findAll('.btn-edit')).toHaveLength(2)
    expect(activeHostWrapper.findAll('.btn-resync')).toHaveLength(0)

    // 2. Standby Host: resync button shown ONLY for own PENDING record, not SYNCED
    connStore.setStandbyHost(true, { hostSessionId: 'other-host-sess' })
    const standbyWrapper = mountHistory({
      props: { records: [pendingOwn, syncedOwn], loading: false }
    })
    const standbyCards = standbyWrapper.findAll('.history-card')
    expect(standbyCards[0].find('.btn-resync').exists()).toBe(true)
    expect(standbyCards[1].find('.btn-resync').exists()).toBe(false)
  })

  it('allows Host to edit any synced record regardless of ownership', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const photoStorage = await import('../services/photoStorage')
    vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)

    const eventStore = useEventStore()
    const userStore = useUserStore()
    userStore.user = { id: 'host-user', username: 'Host', token: 'tok' } as any
    eventStore.currentEvent = { id: 'evt-1', hostId: 'host-user' } as any

    const otherScoutRecord = createRecord({
      id: 'r-other-scout',
      scoutId: 'scout-different-user',
      syncStatus: 'SYNCED',
      isConflict: false
    })

    const wrapper = mountHistory({
      props: {
        records: [otherScoutRecord],
        loading: false
      }
    })

    const editBtn = wrapper.find('.btn-edit')
    expect(editBtn.exists()).toBe(true)
    await editBtn.trigger('click')
    expect(wrapper.emitted('editRecord')).toBeTruthy()
    expect(wrapper.emitted('editRecord')![0]).toEqual([otherScoutRecord])
  })

  it('allows normal scout to edit their own synced record without rendering resync button', async () => {
    const { useEventStore } = await import('../stores/events')
    const { useUserStore } = await import('../stores/user')
    const eventStore = useEventStore()
    const userStore = useUserStore()

    eventStore.currentEvent = { id: 'evt-1', hostId: 'someone-else' } as any
    userStore.user = { id: 'scout-alice', username: 'Alice', token: 'tok' } as any

    const myRecord = createRecord({
      id: 'r-my-synced',
      scoutId: 'scout-alice',
      syncStatus: 'SYNCED',
      isConflict: false
    })
    const otherRecord = createRecord({
      id: 'r-bob-synced',
      scoutId: 'scout-bob',
      syncStatus: 'SYNCED',
      isConflict: false
    })

    const wrapper = mountHistory({
      props: {
        records: [myRecord, otherRecord],
        loading: false
      }
    })

    const cards = wrapper.findAll('.history-card')
    // Alice can edit her own synced record and sees NO resync button
    expect(cards[0].find('.btn-edit').exists()).toBe(true)
    expect(cards[0].find('.btn-resync').exists()).toBe(false)
    // Alice cannot edit Bob's synced record and sees NO resync button
    expect(cards[1].find('.btn-edit').exists()).toBe(false)
    expect(cards[1].find('.btn-resync').exists()).toBe(false)
  })

  it('renders BIOBUZZ endgame summary pills and predict cycle badge when present in rawData', () => {
    const rec = createRecord({
      id: 'r-biobuzz',
      rawData: JSON.stringify({
        teleopPark: true,
        flowerNectars: 4,
        flowerBottomBonusCount: 2,
        flowerPollens: 3,
        gardenBalls: 1,
        flowerDescore: true,
        g410EarlyFlowerFoul: true,
        predictCycleTimeSec: 10.5
      })
    })
    const wrapper = mountHistory({
      props: {
        records: [rec],
        loading: false
      }
    })

    const strip = wrapper.find('.card-biobuzz-pills')
    expect(strip.exists()).toBe(true)
    expect(strip.find('.biobuzz-pill.is-park').exists()).toBe(true)
    expect(strip.find('.biobuzz-pill.is-descore').exists()).toBe(true)
    expect(strip.find('.biobuzz-pill.is-foul').exists()).toBe(true)
    expect(strip.find('.biobuzz-pill.is-cycle').text()).toContain('10.5s')
  })

  it('animates user-initiated delete via LIQUID_BUD.exit while skipping enter/exit/layout animations on CRDT sync refreshes', async () => {
    const origAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ el: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        const anim: any = { cancel: vi.fn(), onfinish: null, oncancel: null }
        animateCalls.push({ el: this, keyframes, options })
        setTimeout(() => anim.onfinish?.(), 0)
        return anim as Animation
      }
    })

    try {
      const recordStore = useRecordStore()
      const r1 = createRecord({ id: 'rec-local-1', matchNumber: 1 })
      const r2 = createRecord({ id: 'rec-peer-2', matchNumber: 2 })
      recordStore.records = [r1, r2]

      const wrapper = mountHistory({
        props: {
          records: recordStore.activeRecords,
          loading: false
        },
        global: {
          stubs: {
            'transition-group': false
          }
        }
      })
      await nextTick()

      // Positive precondition: both initial cards rendered
      expect(wrapper.findAll('.history-card')).toHaveLength(2)
      animateCalls.length = 0

      // 1. CRDT / peer sync refresh adding r3 and removing r2 without local deleteRecord: MUST NOT trigger animate()
      const r3 = createRecord({ id: 'rec-peer-3', matchNumber: 3 })
      recordStore.records = [r1, r3]
      await wrapper.setProps({ records: recordStore.activeRecords })
      await nextTick()

      expect(wrapper.findAll('.history-card')).toHaveLength(2)
      expect(animateCalls).toHaveLength(0)

      // 2. Local user deletion via recordStore.deleteRecord: MUST trigger LIQUID_BUD.exit droplet retract
      const deletePromise = recordStore.deleteRecord('rec-local-1')
      await wrapper.setProps({ records: recordStore.activeRecords })
      await deletePromise
      await nextTick()

      const exitCall = animateCalls.find((c) => c.el.dataset.recordId === 'rec-local-1')
      expect(exitCall).toBeDefined()
      expect(exitCall!.options.duration).toBe(340)
      expect(String(exitCall!.keyframes[1]?.clipPath)).toBe('inset(22% 78% 22% 0% round 999px)')
    } finally {
      if (origAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origAnimate)
      else delete (HTMLElement.prototype as { animate?: unknown }).animate
      window.matchMedia = origMatchMedia
    }
  })

  it('plays fixed-interval right-slide cascade on mount and KeepAlive re-activation without firing on CRDT updates or reduced motion', async () => {
    const origAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ id: string | undefined; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        if (this.classList.contains('history-card')) {
          animateCalls.push({ id: this.dataset.recordId, keyframes, options })
        }
        return { cancel: vi.fn(), finished: Promise.resolve(), onfinish: null, oncancel: null } as any
      }
    })

    try {
      const initialRecords = [
        createRecord({ id: 'h-1', matchNumber: 1 }),
        createRecord({ id: 'h-2', matchNumber: 2 }),
        createRecord({ id: 'h-3', matchNumber: 3 })
      ]
      const Host = defineComponent({
        props: ['show', 'records'],
        setup(props) {
          return () =>
            h(KeepAlive, { include: 'HistoryList' }, () =>
              props.show
                ? h(HistoryList, { records: props.records, loading: false })
                : h('div', { 'data-testid': 'other-tab' }, 'Other')
            )
        }
      })

      const hostWrapper = mount(Host, {
        attachTo: document.body,
        props: { show: true, records: initialRecords }
      })
      mountedWrappers.push(hostWrapper)
      await nextTick()
      await nextTick()

      // 1. Positive precondition & right-slide cascade with larger delay and fixed 85ms step
      expect(hostWrapper.findAll('.history-card')).toHaveLength(3)
      expect(animateCalls).toHaveLength(3)
      expect(animateCalls[0].keyframes[0]).toMatchObject({
        transform: 'translate3d(84px, -6px, 0) scaleY(0.94)',
        opacity: 0
      })
      expect(animateCalls[0].options.duration).toBe(540)
      expect(animateCalls[0].options.fill).toBe('backwards')
      expect(animateCalls.map((c) => c.options.delay)).toEqual([240, 325, 410])

      // 2. Background/CRDT update while active skips cascade completely
      animateCalls.length = 0
      await hostWrapper.setProps({
        show: true,
        records: [...initialRecords, createRecord({ id: 'h-4', matchNumber: 4 })]
      })
      await nextTick()
      await nextTick()
      expect(hostWrapper.findAll('.history-card')).toHaveLength(4)
      expect(animateCalls).toHaveLength(0)

      // 3. Switching away and returning via KeepAlive replays cascade across all cards with same fixed 85ms interval
      await hostWrapper.setProps({ show: false })
      await nextTick()
      expect(hostWrapper.find('[data-testid="other-tab"]').exists()).toBe(true)

      await hostWrapper.setProps({ show: true })
      await nextTick()
      await nextTick()
      expect(animateCalls).toHaveLength(4)
      expect(animateCalls.map((c) => c.options.delay)).toEqual([240, 325, 410, 495])

      // 4. Longer 12-item list retains identical 85ms per-card cadence without compressing or clamping
      animateCalls.length = 0
      const twelveRecords = Array.from({ length: 12 }, (_, idx) =>
        createRecord({ id: `h-many-${idx}`, matchNumber: idx + 1 })
      )
      const manyWrapper = mountHistory({
        attachTo: document.body,
        props: { records: twelveRecords, loading: false }
      })
      await nextTick()
      await nextTick()
      expect(manyWrapper.findAll('.history-card')).toHaveLength(12)
      expect(animateCalls).toHaveLength(12)
      for (let i = 1; i < animateCalls.length; i++) {
        expect((animateCalls[i].options.delay as number) - (animateCalls[i - 1].options.delay as number)).toBe(85)
      }

      // 5. Reduced motion renders cards synchronously without WAAPI calls
      animateCalls.length = 0
      window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: q.includes('prefers-reduced-motion'),
        media: q,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
      const reducedWrapper = mountHistory({
        attachTo: document.body,
        props: { records: twelveRecords, loading: false }
      })
      await nextTick()
      await nextTick()
      expect(reducedWrapper.findAll('.history-card')).toHaveLength(12)
      expect(animateCalls).toHaveLength(0)
    } finally {
      if (origAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origAnimate)
      else delete (HTMLElement.prototype as { animate?: unknown }).animate
      window.matchMedia = origMatchMedia
    }
  })

  it('shows .btn-delete strictly by author/Host ownership, honors confirm cancel, and deletes record + clears conflict on confirm', async () => {
    const userStore = useUserStore()
    const eventStore = useEventStore()
    const recordStore = useRecordStore()
    const origConfirm = window.confirm
    const confirmSpy = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    window.confirm = confirmSpy

    try {
      // Scout persona: own record has .btn-delete, peer record does NOT (same render positive control)
      userStore.$patch({ user: { id: 'scout-me', username: 'Me', token: 'tok-me' } })
      eventStore.$patch({
        events: [{ id: 'evt-1', name: 'E1', inviteCode: 'E1', hostId: 'host-other' }],
        currentEvent: { id: 'evt-1', name: 'E1', inviteCode: 'E1', hostId: 'host-other' }
      })
      const mine = createRecord({ id: 'r-mine', scoutId: 'scout-me', matchNumber: 3, teamNumber: 27570, isConflict: true })
      const peer = createRecord({ id: 'r-peer', scoutId: 'scout-peer', matchNumber: 3, teamNumber: 27570, isConflict: true })
      recordStore.records = [mine, peer]

      const scoutWrapper = mountHistory({ props: { records: [mine, peer], loading: false } })
      const ownCard = scoutWrapper.find('[data-record-id="r-mine"]')
      const peerCard = scoutWrapper.find('[data-record-id="r-peer"]')
      expect(ownCard.exists()).toBe(true)
      expect(peerCard.exists()).toBe(true)
      expect(ownCard.find('.btn-delete').exists()).toBe(true)
      expect(peerCard.find('.btn-delete').exists()).toBe(false)

      // Cancel confirmation leaves record untouched
      await ownCard.find('.btn-delete').trigger('click')
      await nextTick()
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(recordStore.records.find(r => r.id === 'r-mine')?.isDeleted).toBeFalsy()
      expect(scoutWrapper.emitted('deleteRecord')).toBeFalsy()

      // Confirm deletion soft-deletes record, emits deleteRecord, and clears peer's conflict flag
      await ownCard.find('.btn-delete').trigger('click')
      await vi.waitFor(() => {
        expect(scoutWrapper.emitted('deleteRecord')?.[0]).toEqual([mine])
      })
      expect(confirmSpy).toHaveBeenCalledTimes(2)
      expect(recordStore.records.find(r => r.id === 'r-mine')?.isDeleted).toBe(true)
      expect(recordStore.records.find(r => r.id === 'r-peer')?.isConflict).toBe(false)

      // Host persona sees .btn-delete on peer record as well
      userStore.$patch({ user: { id: 'host-other', username: 'Host', token: 'tok-h' } })
      vi.spyOn(eventStore, 'isHost', 'get').mockReturnValue(true)
      const hostWrapper = mountHistory({ props: { records: [peer], loading: false } })
      expect(hostWrapper.find('[data-record-id="r-peer"] .btn-delete').exists()).toBe(true)
    } finally {
      window.confirm = origConfirm
    }
  })
})
