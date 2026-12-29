import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import * as api from '@/services/api'
import type { AppUpdateCheckResult, DesktopUpdateDownloadState } from '@/services/api'
import {
  DISMISSED_UPDATE_KEY,
  formatBytes,
  resetAppUpdaterStateForTest,
  useAppUpdater
} from '@/composables/useAppUpdater'
import AppUpdateModal from '@/components/common/AppUpdateModal.vue'
import AppUpdateReadyPill from '@/components/common/AppUpdateReadyPill.vue'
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
  canActAsHost: () =>
    mockIsDesktopHost() || (typeof window !== 'undefined' && window.__SP27_ANDROID_SHELL__ === true)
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
    sha256SumsUrl: 'https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/SHA256SUMS.txt',
    checkedAt: 1700000000000,
    cached: false,
    error: null,
    ...overrides
  }
}

function makeDownloadState(
  overrides: Partial<DesktopUpdateDownloadState> = {}
): DesktopUpdateDownloadState {
  return {
    phase: 'idle',
    version: null,
    assetName: null,
    bytesDownloaded: 0,
    totalBytes: -1,
    percent: 0,
    readyToInstall: false,
    sha256: null,
    errorCode: null,
    error: null,
    ...overrides
  }
}

describe('useAppUpdater, AppUpdateModal, AppUpdateReadyPill & DashboardView integration', () => {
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
    vi.spyOn(api, 'getDesktopUpdateStatus').mockResolvedValue(makeDownloadState())
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    delete (window as unknown as { __sp27FlushAndDisconnect?: unknown }).__sp27FlushAndDisconnect
    delete window.__SP27_ANDROID_SHELL__
    vi.useRealTimers()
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

  it('renders sanitized release notes, starts desktop in-app download when asset exists, and falls back when missing', async () => {
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(makeUpdateResult())
    const startDlSpy = vi.spyOn(api, 'startDesktopUpdateDownload').mockResolvedValue(
      makeDownloadState({
        phase: 'downloading',
        version: '1.4.0',
        assetName: 'ScoutingPro27-windows-1.4.0.msi',
        bytesDownloaded: 1024,
        totalBytes: 4096,
        percent: 25
      })
    )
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
    expect(startDlSpy).toHaveBeenCalledWith(false)
    expect(openSpy).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="update-skip-btn"]').trigger('click')
    expect(localStorage.getItem(DISMISSED_UPDATE_KEY)).toBe('1.4.0')
    expect(updater.modalOpen.value).toBe(false)

    // Fallback when release has no matching platform asset
    resetAppUpdaterStateForTest()
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(
      makeUpdateResult({ assetName: null, assetDownloadUrl: null })
    )
    await updater.checkForUpdates()
    const opened = await updater.downloadLatestUpdate()
    expect(opened).toBe(true)
    expect(openSpy).toHaveBeenCalledWith('https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0')
  })

  it('silently downloads on desktop, polls to ready, renders Restart to Upgrade buttons, flushes CRDT before apply, and surfaces errors', async () => {
    vi.useFakeTimers()
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(makeUpdateResult())
    vi.spyOn(api, 'startDesktopUpdateDownload').mockResolvedValue(
      makeDownloadState({
        phase: 'downloading',
        version: '1.4.0',
        assetName: 'ScoutingPro27-windows-1.4.0.msi',
        bytesDownloaded: 2048,
        totalBytes: 4096,
        percent: 50
      })
    )
    const statusSpy = vi
      .spyOn(api, 'getDesktopUpdateStatus')
      .mockResolvedValueOnce(makeDownloadState())
      .mockResolvedValue(
        makeDownloadState({
          phase: 'ready',
          version: '1.4.0',
          assetName: 'ScoutingPro27-windows-1.4.0.msi',
          bytesDownloaded: 4096,
          totalBytes: 4096,
          percent: 100,
          readyToInstall: true,
          sha256: 'abc123'
        })
      )

    const onReady = vi.fn()
    const onFallback = vi.fn()
    const updater = useAppUpdater()

    await updater.runSilentBackgroundUpdateCheck({
      onDesktopUpdateReady: onReady,
      onDesktopUpdateFallback: onFallback
    })
    // Idempotent across App.vue + DashboardView.vue mounts
    await updater.runSilentBackgroundUpdateCheck({
      onDesktopUpdateReady: onReady,
      onDesktopUpdateFallback: onFallback
    })
    expect(api.checkAppUpdate).toHaveBeenCalledTimes(1)
    expect(api.startDesktopUpdateDownload).toHaveBeenCalledTimes(1)
    expect(onFallback).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1100)
    await flushPromises()
    expect(statusSpy).toHaveBeenCalledTimes(2)
    expect(updater.isDesktopReadyToUpgrade.value).toBe(true)
    expect(onReady).toHaveBeenCalledWith('1.4.0')

    // Floating pill renders Restart to Upgrade, dismiss hides pill without clearing ready state
    const pillWrapper = track(mount(AppUpdateReadyPill))
    await flushPromises()
    expect(pillWrapper.find('[data-testid="app-update-ready-pill"]').exists()).toBe(true)
    expect(pillWrapper.find('[data-testid="floating-restart-upgrade-btn"]').exists()).toBe(true)

    await pillWrapper.find('[data-testid="floating-restart-dismiss-btn"]').trigger('click')
    await flushPromises()
    expect(pillWrapper.find('[data-testid="app-update-ready-pill"]').exists()).toBe(false)
    expect(updater.isDesktopReadyToUpgrade.value).toBe(true)

    // Re-open details via modal and verify restart button calls flush BEFORE applyDesktopUpdate
    updater.openUpdateModal()
    const modalWrapper = track(mount(AppUpdateModal))
    await flushPromises()
    expect(modalWrapper.find('[data-testid="update-ready-panel"]').exists()).toBe(true)
    expect(modalWrapper.find('[data-testid="update-restart-btn"]').exists()).toBe(true)

    const callOrder: string[] = []
    ;(window as unknown as { __sp27FlushAndDisconnect: () => Promise<void> }).__sp27FlushAndDisconnect =
      vi.fn(async () => {
        callOrder.push('flush')
      })
    const applySpy = vi.spyOn(api, 'applyDesktopUpdate').mockImplementationOnce(async () => {
      callOrder.push('apply')
      return {
        ok: false,
        restarting: false,
        version: '1.4.0',
        assetName: 'ScoutingPro27-windows-1.4.0.msi',
        strategy: null,
        errorCode: 'INSTALL_LAUNCH_FAILED',
        error: 'Permission denied'
      }
    })

    await modalWrapper.find('[data-testid="update-restart-btn"]').trigger('click')
    await flushPromises()
    expect(callOrder).toEqual(['flush', 'apply'])
    expect(updater.restarting.value).toBe(false)
    expect(modalWrapper.find('[data-testid="update-download-error"]').text()).toContain('Permission denied')

    // Retry succeeds
    applySpy.mockResolvedValueOnce({
      ok: true,
      restarting: true,
      version: '1.4.0',
      assetName: 'ScoutingPro27-windows-1.4.0.msi',
      strategy: 'windows_msi_passive',
      errorCode: null,
      error: null
    })
    await modalWrapper.find('[data-testid="update-restart-btn"]').trigger('click')
    await flushPromises()
    expect(updater.restarting.value).toBe(true)

    // Discovering a newer release (1.5.0) invalidates ready state for stale staged version (1.4.0)
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValueOnce(
      makeUpdateResult({ latestVersion: '1.5.0' })
    )
    await updater.checkForUpdates({ force: true })
    expect(updater.isDesktopReadyToUpgrade.value).toBe(false)
  })

  it('triggers background check on Android shell without calling desktop download endpoints', async () => {
    vi.mocked(isDesktopHost).mockReturnValue(false)
    window.__SP27_ANDROID_SHELL__ = true
    vi.spyOn(api, 'checkAppUpdate').mockResolvedValue(
      makeUpdateResult({ os: 'android-full', assetName: 'ScoutingPro27-android-full-1.4.0.apk' })
    )
    const startDlSpy = vi.spyOn(api, 'startDesktopUpdateDownload')
    const onAndroidAvailable = vi.fn()

    const updater = useAppUpdater()
    await updater.runSilentBackgroundUpdateCheck({
      onAndroidUpdateAvailable: onAndroidAvailable
    })

    expect(onAndroidAvailable).toHaveBeenCalledWith('1.4.0')
    expect(startDlSpy).not.toHaveBeenCalled()
  })

  it('shows check-update button and restart button on desktop host, hides on non-desktop browser', async () => {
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
    expect(desktopWrapper.find('[data-testid="topbar-restart-upgrade-btn"]').exists()).toBe(false)

    // Transition desktop status to ready -> topbar restart button appears
    vi.spyOn(api, 'getDesktopUpdateStatus').mockResolvedValue(
      makeDownloadState({
        phase: 'ready',
        version: '1.4.0',
        assetName: 'ScoutingPro27-windows-1.4.0.msi',
        bytesDownloaded: 4096,
        totalBytes: 4096,
        percent: 100,
        readyToInstall: true,
        sha256: 'abc123'
      })
    )
    await updater.syncDesktopDownloadStatus()
    await flushPromises()
    expect(desktopWrapper.find('[data-testid="topbar-restart-upgrade-btn"]').exists()).toBe(true)
    desktopWrapper.unmount()

    // Non-desktop, non-Android browser still renders topbar control but hides update buttons
    vi.mocked(isDesktopHost).mockReturnValue(false)
    window.__SP27_ANDROID_SHELL__ = false
    const mobileWrapper = track(mount(DashboardView))
    await flushPromises()
    expect(mobileWrapper.find('.lang-topbar-btn').exists()).toBe(true)
    expect(mobileWrapper.find('[data-testid="check-update-btn"]').exists()).toBe(false)
    expect(mobileWrapper.find('[data-testid="topbar-restart-upgrade-btn"]').exists()).toBe(false)
    mobileWrapper.unmount()

    // Android shell shows update button even when isDesktopHost() is false
    window.__SP27_ANDROID_SHELL__ = true
    const androidWrapper = track(mount(DashboardView))
    await flushPromises()
    expect(androidWrapper.find('[data-testid="check-update-btn"]').exists()).toBe(true)
    expect(androidWrapper.find('[data-testid="topbar-restart-upgrade-btn"]').exists()).toBe(false)
  })
})
