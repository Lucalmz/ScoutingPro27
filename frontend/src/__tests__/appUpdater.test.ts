import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import * as api from '@/services/api'
import type { AppUpdateCheckResult } from '@/services/api'
import {
  DISMISSED_UPDATE_KEY,
  formatBytes,
  resetAppUpdaterStateForTest,
  useAppUpdater
} from '@/composables/useAppUpdater'
import AppUpdateModal from '@/components/common/AppUpdateModal.vue'
import DashboardView from '@/views/DashboardView.vue'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { isDesktopHost } from '@/services/photoStorage'

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn()
  })
}))

vi.mock('@/i18n', () => ({
  switchLanguage: vi.fn(),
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

function makeUpdateResult(overrides: Partial<AppUpdateCheckResult> = {}): AppUpdateCheckResult {
  return {
    status: 'update_available',
    currentVersion: '1.3.4',
    latestVersion: '1.4.0',
    hasUpdate: true,
    os: 'windows',
    releaseName: 'ScoutingPro27 1.4.0',
    releaseNotes: '### Notes\n- Added update check\n<script>window.__xss=1</script>',
    publishedAt: '2026-12-20T10:00:00Z',
    releaseUrl: 'https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0',
    assetName: 'ScoutingPro27-windows-1.4.0.msi',
    assetDownloadUrl:
      'https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi',
    assetSizeBytes: 52 * 1024 * 1024,
    checkedAt: 1700000000000,
    cached: false,
    error: null,
    ...overrides
  }
}

describe('useAppUpdater, AppUpdateModal & DashboardView integration', () => {
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    resetAppUpdaterStateForTest()
    vi.clearAllMocks()
    vi.mocked(isDesktopHost).mockReturnValue(true)
    vi.spyOn(api, 'getNetworkInfo').mockResolvedValue(null)
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    vi.restoreAllMocks()
    localStorage.clear()
    resetAppUpdaterStateForTest()
  })

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB')
    expect(formatBytes(null)).toBe('')
  })

  it('handles update available, dismissal persistence, newer release re-alert, and offline fallback', async () => {
    const updater = useAppUpdater()
    const checkSpy = vi.spyOn(api, 'checkAppUpdate').mockResolvedValueOnce(makeUpdateResult())

    await updater.checkForUpdates()
    expect(checkSpy).toHaveBeenCalledWith(false)
    expect(updater.hasUnreadUpdate.value).toBe(true)

    updater.dismissCurrentUpdate()
    expect(localStorage.getItem(DISMISSED_UPDATE_KEY)).toBe('1.4.0')
    expect(updater.hasUnreadUpdate.value).toBe(false)

    // A newer version re-enables the unread dot
    checkSpy.mockResolvedValueOnce(makeUpdateResult({ latestVersion: '1.5.0' }))
    await updater.checkForUpdates({ force: true })
    expect(checkSpy).toHaveBeenLastCalledWith(true)
    expect(updater.hasUnreadUpdate.value).toBe(true)

    // Network failure degrades cleanly to offline state
    checkSpy.mockRejectedValueOnce(new Error('Connection refused'))
    const offline = await updater.checkForUpdates({ force: true })
    expect(offline?.status).toBe('offline')
    expect(offline?.hasUpdate).toBe(false)
    expect(updater.hasUnreadUpdate.value).toBe(false)
  })

  it('renders sanitized release notes and triggers download/skip actions in AppUpdateModal', async () => {
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(makeUpdateResult())
    const openSpy = vi.spyOn(api, 'openExternalUrl').mockResolvedValue(true)

    const updater = useAppUpdater()
    await updater.checkForUpdates()
    updater.openUpdateModal()

    const wrapper = track(mount(AppUpdateModal))
    await flushPromises()

    expect(wrapper.find('[data-testid="app-update-modal"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="update-current-version"]').text()).toBe('v1.3.4')
    expect(wrapper.find('[data-testid="update-latest-version"]').text()).toBe('v1.4.0')
    expect(wrapper.find('[data-testid="update-asset-name"]').text()).toBe('ScoutingPro27-windows-1.4.0.msi')

    const notesHtml = wrapper.find('[data-testid="update-release-notes"]').html()
    expect(notesHtml).toContain('Added update check')
    expect(notesHtml).not.toContain('<script')

    await wrapper.find('[data-testid="update-download-btn"]').trigger('click')
    expect(openSpy).toHaveBeenCalledWith(
      'https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi'
    )

    await wrapper.find('[data-testid="update-skip-btn"]').trigger('click')
    expect(localStorage.getItem(DISMISSED_UPDATE_KEY)).toBe('1.4.0')
    expect(updater.modalOpen.value).toBe(false)
  })

  it('shows check-update button on desktop host and hides it on non-desktop clients', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Tester', token: 'token' }
    const eventStore = useEventStore()
    eventStore.events = []
    vi.spyOn(eventStore, 'fetchEvents').mockResolvedValue(undefined)
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(makeUpdateResult())

    // Positive control: desktop host renders topbar + update button + unread dot
    vi.mocked(isDesktopHost).mockReturnValue(true)
    const updater = useAppUpdater()
    await updater.checkForUpdates()
    const desktopWrapper = track(mount(DashboardView))
    await flushPromises()
    expect(desktopWrapper.find('.lang-topbar-btn').exists()).toBe(true)
    expect(desktopWrapper.find('[data-testid="check-update-btn"]').exists()).toBe(true)
    expect(desktopWrapper.find('[data-testid="update-unread-dot"]').exists()).toBe(true)
    desktopWrapper.unmount()

    // Non-desktop, non-Android browser still renders topbar control but hides update button
    vi.mocked(isDesktopHost).mockReturnValue(false)
    const origShell = window.__SP27_ANDROID_SHELL__
    window.__SP27_ANDROID_SHELL__ = false
    const mobileWrapper = track(mount(DashboardView))
    await flushPromises()
    expect(mobileWrapper.find('.lang-topbar-btn').exists()).toBe(true)
    expect(mobileWrapper.find('[data-testid="check-update-btn"]').exists()).toBe(false)
    mobileWrapper.unmount()

    // Android shell shows update button even when isDesktopHost() is false
    window.__SP27_ANDROID_SHELL__ = true
    const androidWrapper = track(mount(DashboardView))
    await flushPromises()
    expect(androidWrapper.find('[data-testid="check-update-btn"]').exists()).toBe(true)
    if (origShell !== undefined) window.__SP27_ANDROID_SHELL__ = origShell
    else delete window.__SP27_ANDROID_SHELL__
  })
})
