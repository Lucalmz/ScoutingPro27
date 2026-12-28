import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import DashboardView from '../views/DashboardView.vue'
import { installLiquidOriginTracker, resetLiquidOriginTracker } from '@/utils/liquidOrigin'
import { useUserStore } from '../stores/user'
import { useEventStore } from '../stores/events'
import { useToastStore } from '../stores/toast'
import { isDesktopHost } from '@/services/photoStorage'
import * as api from '@/services/api'
import * as isMobileComposable from '@/composables/useIsMobile'
import { hasDesktopTitleBar } from '@/utils/desktopShell'

const mockPush = vi.fn()
const mockReplace = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace
  })
}))

const mockSwitchLanguage = vi.fn()
vi.mock('@/i18n', () => ({
  switchLanguage: (...args: any[]) => mockSwitchLanguage(...args),
  i18n: {
    global: {
      t: (key: string) => key,
      locale: { value: 'zh' }
    }
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: { value: 'zh' }
  }),
  createI18n: () => ({
    global: {
      t: (key: string) => key
    }
  })
}))

const mockIsDesktopHost = vi.hoisted(() => vi.fn(() => true))
vi.mock('@/services/photoStorage', () => ({
  isDesktopHost: mockIsDesktopHost,
  canActAsHost: () => mockIsDesktopHost() || (typeof window !== 'undefined' && window.__SP27_ANDROID_SHELL__ === true)
}))

import { transitionState } from '@/utils/transitionState'

describe('DashboardView.vue & desktopShell', () => {
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    transitionState.sharedElementId = null
    transitionState.activeToken = null
    mockPush.mockClear()
    mockReplace.mockClear()
    vi.clearAllMocks()
    vi.mocked(isDesktopHost).mockReturnValue(true)
    // Why: Happy DOM 21 executes real TCP fetches for unmocked relative /api calls, causing
    // ECONNREFUSED localhost:3000 noise whenever MobileQrModal mounts inside DashboardView.
    vi.spyOn(api, 'getNetworkInfo').mockResolvedValue(null)
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    vi.restoreAllMocks()
    localStorage.clear()
    window.history.replaceState({}, '', '/')
  })

  it('hasDesktopTitleBar detects ?shell=desktop accurately', () => {
    window.history.replaceState({}, '', '/index.html?shell=desktop#/dashboard')
    expect(hasDesktopTitleBar()).toBe(true)

    window.history.replaceState({}, '', '/index.html#/dashboard')
    expect(hasDesktopTitleBar()).toBe(false)

    window.history.replaceState({}, '', '/index.html?join=ABC123&shell=web#/')
    expect(hasDesktopTitleBar()).toBe(false)
  })

  it('redirects to / when user is not logged in', async () => {
    const userStore = useUserStore()
    userStore.user = null

    track(mount(DashboardView))
    await flushPromises()

    expect(mockReplace).toHaveBeenCalledWith('/')
  })

  it('renders empty state when user is logged in but has no events', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.text()).toContain('dashboard.no_events')
  })

  it('renders event list and navigates on event card click', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = [
      { id: 'evt-1', name: 'FTC Championship', inviteCode: 'ABCDEF', hostId: 'u1', ftcEventCode: 'CMP2026' }
    ]
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.text()).toContain('FTC Championship')
    expect(wrapper.text()).toContain('ABCDEF')
    expect(wrapper.text()).toContain('CMP2026')

    const card = wrapper.find('.event-card')
    expect(card.exists()).toBe(true)
    await card.trigger('click')
    expect(card.classes()).toContain('slide-out-right')
    await flushPromises()

    expect(mockPush).toHaveBeenCalledWith('/event/evt-1')
  })

  it('creates an event and navigates to the new event view', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'HostUser', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    vi.spyOn(eventStore, 'create').mockResolvedValue({
      id: 'new-evt-123',
      name: 'Super Regional',
      inviteCode: 'SUPER1',
      hostId: 'u1'
    })

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const createBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.create_event'))
    expect(createBtn).toBeDefined()
    await createBtn!.trigger('click')

    const input = wrapper.find('.modal-card input')
    expect(input.exists()).toBe(true)
    await input.setValue('Super Regional')

    await wrapper.find('.btn-confirm').trigger('click')
    await flushPromises()

    expect(eventStore.create).toHaveBeenCalledWith('Super Regional')
    expect(mockPush).toHaveBeenCalledWith('/event/new-evt-123')
  })

  it('joins an event via probeRoom with uppercase normalized 7-char invite code and navigates', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u2', username: 'ScoutUser', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const probeSpy = vi.spyOn(eventStore, 'probeRoom').mockResolvedValue({
      status: 'live_host',
      normalizedCode: 'ABCDEFJ',
      validationReason: 'VALID_V2',
      event: {
        id: 'joined-evt-456',
        name: 'Joined Event',
        inviteCode: 'ABCDEFJ',
        hostId: 'host-1'
      },
      canForceOfflineStub: false
    })
    const confirmSpy = vi.spyOn(eventStore, 'confirmJoinProbedRoom').mockResolvedValue({
      id: 'joined-evt-456',
      name: 'Joined Event',
      inviteCode: 'ABCDEFJ',
      hostId: 'host-1'
    })

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
    expect(joinBtn).toBeDefined()
    await joinBtn!.trigger('click')

    const input = wrapper.find('.modal-card input')
    expect(input.exists()).toBe(true)
    await input.setValue('abcdefj')

    await wrapper.find('.btn-confirm').trigger('click')
    await flushPromises()

    expect(probeSpy).toHaveBeenCalledWith('ABCDEFJ', { eventName: 'Joined Event' })
    expect(confirmSpy).toHaveBeenCalled()
    expect(mockPush).toHaveBeenCalledWith('/event/joined-evt-456')
  })

  it('blocks ambiguous/mistyped invite codes inline and renders pin mismatch alert without offline bypass', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u2', username: 'ScoutUser', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const probeSpy = vi.spyOn(eventStore, 'probeRoom').mockResolvedValue({
      status: 'pin_mismatch',
      normalizedCode: 'ABCDEFJ',
      validationReason: 'VALID_V2',
      discoveredName: 'Spoofed Room',
      canForceOfflineStub: false
    })

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
    await joinBtn!.trigger('click')

    const input = wrapper.find('.modal-card input')
    // Why (Modern Web Guidance validate-input-after-interaction): short partial input <7 chars
    // must NOT flash a premature length error before blur, and aria-invalid must remain 'false'.
    await input.setValue('ABC')
    await flushPromises()
    expect(wrapper.find('#join-invite-hint').exists()).toBe(false)
    expect(input.attributes('aria-invalid')).toBe('false')
    expect(input.attributes('aria-describedby')).toBeUndefined()

    // Triggering blur surfaces the length error and links aria-describedby to #join-invite-hint
    await input.trigger('blur')
    await flushPromises()
    expect(wrapper.find('#join-invite-hint').text()).toContain('dashboard.invite_err_length')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(input.attributes('aria-describedby')).toBe('join-invite-hint')

    await input.setValue('AB01IOX')
    await flushPromises()
    expect(wrapper.text()).toContain('dashboard.invite_err_ambiguous')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect((wrapper.find('.btn-confirm').element as HTMLButtonElement).disabled).toBe(true)

    await input.setValue('ABCDEFK')
    await flushPromises()
    expect(wrapper.text()).toContain('dashboard.invite_err_checksum')
    expect((wrapper.find('.btn-confirm').element as HTMLButtonElement).disabled).toBe(true)

    await input.setValue('ABCDEF')
    await flushPromises()
    expect(wrapper.text()).toContain('dashboard.invite_warn_legacy6')
    expect(input.attributes('aria-invalid')).toBe('false')
    expect((wrapper.find('.btn-confirm').element as HTMLButtonElement).disabled).toBe(false)

    await input.setValue('ABCDEFJ')
    await flushPromises()
    expect((wrapper.find('.btn-confirm').element as HTMLButtonElement).disabled).toBe(false)
    await wrapper.find('.btn-confirm').trigger('click')
    await flushPromises()

    expect(probeSpy).toHaveBeenCalledWith('ABCDEFJ', { eventName: 'Joined Event' })
    expect(wrapper.text()).toContain('dashboard.probe_pin_mismatch_title')
    expect(wrapper.find('.btn-offline-stub-link').exists()).toBe(false)
  })

  it('clears a stale sessionStorage host pin when user manually types in the Join input', async () => {
    const { setPendingHostPin, getPendingHostPin } = await import('@/stores/events')
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'HostUser', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    setPendingHostPin('ABCDEFJ', '000000000000dead')
    expect(getPendingHostPin('ABCDEFJ')).toBe('000000000000dead')

    const probeSpy = vi.spyOn(eventStore, 'probeRoom').mockImplementation(async (code) => {
      if (getPendingHostPin(code)) {
        return {
          status: 'pin_mismatch',
          normalizedCode: code,
          canForceOfflineStub: false
        }
      }
      return {
        status: 'local_hit',
        normalizedCode: code,
        event: { id: 'evt-manual-ok', name: 'Recovered Arena', inviteCode: code, hostId: 'real-host' },
        canForceOfflineStub: false
      }
    })
    vi.spyOn(eventStore, 'confirmJoinProbedRoom').mockResolvedValue({
      id: 'evt-manual-ok',
      name: 'Recovered Arena',
      inviteCode: 'ABCDEFJ',
      hostId: 'real-host'
    })

    const wrapper = track(mount(DashboardView))
    await flushPromises()
    const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
    await joinBtn!.trigger('click')
    await flushPromises()

    const input = wrapper.find('.dashboard-modal-body input')
    await input.setValue('ABCDEFJ')
    await flushPromises()
    // Manual typing fired `input`, clearing the stale pin so join succeeds
    expect(getPendingHostPin('ABCDEFJ')).toBeUndefined()
    await wrapper.find('.btn-confirm').trigger('click')
    await flushPromises()
    expect(probeSpy).toHaveBeenCalledWith('ABCDEFJ', { eventName: 'Joined Event' })
    expect(mockPush).toHaveBeenCalledWith('/event/evt-manual-ok')
  })

  it('imports offline event package and navigates into imported event', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'HostUser', token: 'token' }

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const syncExternalSpy = vi.spyOn(eventStore, 'syncExternal').mockImplementation(async (evt) => {
      eventStore.events.push(evt)
      return evt
    })

    const toastStore = useToastStore()
    const toastSpy = vi.spyOn(toastStore, 'showToast')

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const samplePackage = JSON.stringify({
      format: 'SCOUTING_PRO_27_EVENT',
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: { userId: 'u1', username: 'HostUser', role: 'HOST' },
      event: {
        id: 'pkg-evt-789',
        name: 'Offline Championship',
        inviteCode: 'OFFPKG',
        hostId: 'u1'
      }
    })

    const file = new File([samplePackage], 'event.json', { type: 'application/json' })
    file.text = vi.fn().mockResolvedValue(samplePackage)
    const fileInput = wrapper.find('input[type="file"]')
    expect(fileInput.exists()).toBe(true)

    Object.defineProperty(fileInput.element, 'files', {
      value: [file],
      writable: true
    })
    await fileInput.trigger('change')
    await flushPromises()

    expect(syncExternalSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'pkg-evt-789' }))
    expect(eventStore.events.some((e) => e.id === 'pkg-evt-789')).toBe(true)
    expect(toastSpy).toHaveBeenCalledWith('offline_sync.import_success_event', 'info')
    expect(mockPush).toHaveBeenCalledWith('/event/pkg-evt-789')
  })

  it('upgrades legacy 6-char .event package to 7-char checksummed code and migrates epoch witness', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'HostUser', token: 'token' }
    localStorage.setItem(
      'sp27_epoch_ABCDEF',
      JSON.stringify({
        inviteCode: 'ABCDEF',
        authoritativeEventId: 'pkg-legacy-1',
        eventName: 'Legacy Pkg',
        hostUserId: 'u1',
        highestSeenEpoch: 5,
        updatedAt: Date.now()
      })
    )

    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const syncExternalSpy = vi.spyOn(eventStore, 'syncExternal').mockImplementation(async (evt) => {
      eventStore.events.push(evt)
      return evt
    })

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const legacyPackage = JSON.stringify({
      format: 'SCOUTING_PRO_27_EVENT',
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: { userId: 'u1', username: 'HostUser', role: 'HOST' },
      event: {
        id: 'pkg-legacy-1',
        name: 'Legacy Pkg',
        inviteCode: 'ABCDEF',
        hostId: 'u1'
      }
    })
    const file = new File([legacyPackage], 'legacy.event', { type: 'application/json' })
    file.text = vi.fn().mockResolvedValue(legacyPackage)
    const fileInput = wrapper.find('input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', { value: [file], writable: true })
    await fileInput.trigger('change')
    await flushPromises()

    expect(syncExternalSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'pkg-legacy-1', inviteCode: 'ABCDEFJ' })
    )
    expect(localStorage.getItem('sp27_epoch_ABCDEF')).toBeNull()
    expect(JSON.parse(localStorage.getItem('sp27_epoch_ABCDEFJ') || '{}').highestSeenEpoch).toBe(5)
    localStorage.removeItem('sp27_epoch_ABCDEFJ')
  })

  it('does NOT render persistent account-merge-btn in topbar', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.dashboard').exists()).toBe(true)
    expect(wrapper.find('.btn-logout').exists()).toBe(true)
    expect(wrapper.find('.account-merge-btn').exists()).toBe(false)
  })

  it('renders delete button on event card and deletes event upon confirmation', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = [
      { id: 'evt-ghost-1', name: 'Ghost Event', inviteCode: 'SPWNSH', hostId: 'u1' }
    ]
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const deleteSpy = vi.spyOn(eventStore, 'deleteEvent').mockResolvedValue(undefined)
    // Why: Happy DOM 21 no longer defines window.confirm, so assign/restore instead of vi.spyOn.
    const origConfirm = window.confirm
    const confirmSpy = vi.fn().mockReturnValue(true)
    window.confirm = confirmSpy
    try {
      const wrapper = track(mount(DashboardView))
      await flushPromises()

      const deleteBtn = wrapper.find('.btn-card-delete')
      expect(deleteBtn.exists()).toBe(true)

      await deleteBtn.trigger('click')
      await flushPromises()

      expect(confirmSpy).toHaveBeenCalled()
      expect(deleteSpy).toHaveBeenCalledWith('evt-ghost-1')
    } finally {
      window.confirm = origConfirm
    }
  })

  it('does NOT render clear cache button on desktop host', async () => {
    vi.mocked(isDesktopHost).mockReturnValue(true)

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.dashboard').exists()).toBe(true)
    expect(wrapper.find('.btn-logout').exists()).toBe(true)
    expect(wrapper.find('.clear-cache-btn').exists()).toBe(false)
  })

  it('renders clear cache button on mobile client and clears all offline cache upon confirmation', async () => {
    vi.mocked(isDesktopHost).mockReturnValue(false)

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    const clearSpy = vi.spyOn(eventStore, 'clearAllLocalCache')
    // Why: Happy DOM 21 no longer defines window.confirm, so assign/restore instead of vi.spyOn.
    const origConfirm = window.confirm
    const confirmSpy = vi.fn().mockReturnValue(true)
    window.confirm = confirmSpy
    try {
      const wrapper = track(mount(DashboardView))
      await flushPromises()

      const clearBtn = wrapper.find('.clear-cache-btn')
      expect(clearBtn.exists()).toBe(true)

      await clearBtn.trigger('click')
      await flushPromises()

      expect(confirmSpy).toHaveBeenCalled()
      expect(clearSpy).toHaveBeenCalled()
    } finally {
      window.confirm = origConfirm
    }
  })

  it('does NOT render scan-to-join button or modal scan icon on desktop host even on narrow viewport', async () => {
    vi.mocked(isDesktopHost).mockReturnValue(true)
    vi.spyOn(isMobileComposable, 'useIsMobile').mockReturnValue({ isMobile: ref(true) } as any)

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.dashboard').exists()).toBe(true)
    expect(wrapper.find('.action-buttons').exists()).toBe(true)
    expect(wrapper.find('.btn-logout').exists()).toBe(true)
    expect(wrapper.find('.scan-btn').exists()).toBe(false)

    const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
    expect(joinBtn).toBeDefined()
    await joinBtn!.trigger('click')
    expect(wrapper.find('.modal-card .join-input-group input').exists()).toBe(true)
    expect(wrapper.find('.btn-scan-input').exists()).toBe(false)
  })

  it('renders scan-to-join button and modal scan icon on mobile client', async () => {
    vi.mocked(isDesktopHost).mockReturnValue(false)
    vi.spyOn(isMobileComposable, 'useIsMobile').mockReturnValue({ isMobile: ref(true) } as any)

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.scan-btn').exists()).toBe(true)
    const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
    expect(joinBtn).toBeDefined()
    await joinBtn!.trigger('click')
    expect(wrapper.find('.modal-card .join-input-group input').exists()).toBe(true)
    expect(wrapper.find('.btn-scan-input').exists()).toBe(true)
  })

  it('hides Create/Import on mobile browser/PWA (client-only) and shows them on Android App', async () => {
    localStorage.clear()
    vi.mocked(isDesktopHost).mockReturnValue(false)
    vi.spyOn(isMobileComposable, 'useIsMobile').mockReturnValue({ isMobile: ref(true) } as any)
    delete window.__SP27_ANDROID_SHELL__

    const userStore = useUserStore()
    userStore.user = { id: 'u-pwa-scout', username: 'PwaScout', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    try {
      // 1. Mobile browser / PWA: strictly client-only (only Join Event primary + Scan to Join)
      const pwaWrapper = track(mount(DashboardView))
      await flushPromises()
      const pwaBtns = pwaWrapper.findAll('.action-btn')
      expect(pwaBtns.some((b) => b.text().includes('dashboard.create_event'))).toBe(false)
      expect(pwaBtns.some((b) => b.text().includes('offline_sync.import_event_btn'))).toBe(false)
      const pwaJoin = pwaBtns.find((b) => b.text().includes('dashboard.join_event'))!
      expect(pwaJoin.classes()).toContain('primary')
      expect(pwaBtns.some((b) => b.text().includes('dashboard.scan_to_join'))).toBe(true)
      expect(pwaWrapper.find('.mobile-tip').text()).toBe('dashboard.mobile_no_events_tip')
      pwaWrapper.unmount()

      // 2. Android App (__SP27_ANDROID_SHELL__ = true): Create/Import unlocked + android tip
      localStorage.clear()
      eventStore.events = []
      window.__SP27_ANDROID_SHELL__ = true
      const createSpy = vi.spyOn(eventStore, 'create').mockResolvedValue({
        id: '11111111-2222-4333-8444-555555555555',
        name: 'Android Arena',
        inviteCode: 'ABCDEFJ',
        hostId: 'u-pwa-scout'
      })

      const androidWrapper = track(mount(DashboardView))
      await flushPromises()
      const actionBtns = androidWrapper.findAll('.action-btn')
      expect(actionBtns.some((b) => b.text().includes('dashboard.create_event'))).toBe(true)
      expect(actionBtns.some((b) => b.text().includes('dashboard.join_event'))).toBe(true)
      expect(actionBtns.some((b) => b.text().includes('dashboard.scan_to_join'))).toBe(true)
      expect(actionBtns.some((b) => b.text().includes('offline_sync.import_event_btn'))).toBe(true)
      expect(androidWrapper.find('.mobile-tip').text()).toBe('dashboard.android_no_events_tip')

      const createBtn = actionBtns.find((b) => b.text().includes('dashboard.create_event'))!
      await createBtn.trigger('click')
      await androidWrapper.find('#create-event-name-input').setValue('Android Arena')
      await androidWrapper.find('.modal-actions .btn-confirm').trigger('click')
      await flushPromises()

      expect(createSpy).toHaveBeenCalledWith('Android Arena')
      expect(mockPush).toHaveBeenCalledWith('/event/11111111-2222-4333-8444-555555555555')
    } finally {
      delete window.__SP27_ANDROID_SHELL__
    }
  })

  it('renders language toggle button and toggles language on click', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    const langBtn = wrapper.find('.lang-topbar-btn')
    expect(langBtn.exists()).toBe(true)
    await langBtn.trigger('click')
    expect(mockSwitchLanguage).toHaveBeenCalledWith('en')
  })

  it('renders contextual page heading instead of duplicate brand inside desktop titlebar shell', async () => {
    window.history.replaceState({}, '', '/index.html?shell=desktop#/dashboard')

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = [
      { id: 'evt-1', name: 'FTC Championship', inviteCode: 'ABCDEF', hostId: 'u1' },
      { id: 'evt-2', name: 'Scrimmage', inviteCode: 'SCRIM2', hostId: 'u1' }
    ]
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.topbar').classes()).toContain('is-desktop-shell')
    expect(wrapper.find('.page-heading').exists()).toBe(true)
    expect(wrapper.find('.page-heading-title').text()).toBe('dashboard.title')
    expect(wrapper.find('.page-heading-count').text()).toBe('2')
    expect(wrapper.find('.brand').exists()).toBe(false)
    expect(wrapper.find('.brand-logo').exists()).toBe(false)
  })

  it('renders ScoutingPro 27 brand logo and title in standalone web/browser mode', async () => {
    window.history.replaceState({}, '', '/index.html#/dashboard')

    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

    const wrapper = track(mount(DashboardView))
    await flushPromises()

    expect(wrapper.find('.topbar').classes()).not.toContain('is-desktop-shell')
    expect(wrapper.find('.brand').exists()).toBe(true)
    expect(wrapper.find('.brand-logo').exists()).toBe(true)
    expect(wrapper.find('.brand').text()).toContain('ScoutingPro 27')
    expect(wrapper.find('.page-heading').exists()).toBe(false)
  })

  it('applies v-liquid-bloom and [data-bloom-item] stagger to Create & Join modals and retires mouse spotlight glow', async () => {
    const origAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origGetRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ el: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    installLiquidOriginTracker()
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
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: () => ({ x: 100, y: 100, left: 100, top: 100, width: 400, height: 260, right: 500, bottom: 360, toJSON: () => ({}) } as DOMRect)
    })
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        animateCalls.push({ el: this, keyframes, options })
        return { cancel: vi.fn() } as unknown as Animation
      }
    })

    try {
      const userStore = useUserStore()
      userStore.user = { id: 'u1', username: 'HostUser', token: 'token' }
      const eventStore = useEventStore()
      eventStore.events = [{ id: 'evt-1', name: 'Event 1', inviteCode: 'CODE01', hostId: 'u1' }]
      vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)

      const wrapper = track(mount(DashboardView, { attachTo: document.body }))
      await flushPromises()

      // Positive precondition: event card renders cleanly
      expect(wrapper.find('.event-card').exists()).toBe(true)

      // Open Create Event modal after pointerdown
      const EvtCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
      document.dispatchEvent(new EvtCtor('pointerdown', { bubbles: true, clientX: 120, clientY: 80 }))
      const createBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.create_event'))
      expect(createBtn).toBeDefined()
      await createBtn!.trigger('click')
      await flushPromises()

      const createModalCard = wrapper.find('.modal-card')
      expect(createModalCard.exists()).toBe(true)
      expect(createModalCard.findAll('[data-bloom-item]').length).toBe(3)

      const createCardCall = animateCalls.find((c) => c.el === createModalCard.element)
      expect(createCardCall).toBeDefined()
      expect(createCardCall!.options.duration).toBe(700)
      expect(String(createCardCall!.keyframes[0]?.transform)).toContain('translate3d(')

      const itemCalls = animateCalls.filter((c) => c.el.hasAttribute('data-bloom-item'))
      expect(itemCalls).toHaveLength(3)
      expect(itemCalls[0]!.options.delay).toBe(140)
      expect(itemCalls[1]!.options.delay).toBe(195)
      expect(itemCalls[2]!.options.delay).toBe(250)

      // Switch to Join Event modal and verify bloom applies there too
      await wrapper.find('.btn-cancel').trigger('click')
      await flushPromises()
      animateCalls.length = 0

      document.dispatchEvent(new EvtCtor('pointerdown', { bubbles: true, clientX: 250, clientY: 200 }))
      const joinBtn = wrapper.findAll('.action-btn').find((b) => b.text().includes('dashboard.join_event'))
      await joinBtn!.trigger('click')
      await flushPromises()

      const joinModalCard = wrapper.find('.modal-card')
      expect(joinModalCard.exists()).toBe(true)
      expect(joinModalCard.findAll('[data-bloom-item]').length).toBe(3)
      expect(animateCalls.find((c) => c.el === joinModalCard.element)?.options.duration).toBe(700)

      // Polish #1: retired mouse-follow spotlight glow in DashboardView.css, uses opacity breath on loading
      const dir = path.dirname(fileURLToPath(import.meta.url))
      const css = fs.readFileSync(path.resolve(dir, '../views/DashboardView.css'), 'utf-8')
      expect(css).not.toContain('.event-card::before')
      expect(css).not.toContain('--mouse-x')
      expect(css).toContain('sp-loading-breath 1.2s')
    } finally {
      resetLiquidOriginTracker()
      if (origAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origAnimate)
      else delete (HTMLElement.prototype as { animate?: unknown }).animate
      if (origGetRect) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRect)
      else delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
      window.matchMedia = origMatchMedia
    }
  })
})
