import { computed, ref } from 'vue'
import * as api from '@/services/api'
import type { AppUpdateCheckResult, DesktopUpdateDownloadState } from '@/services/api'
import { isDesktopHost } from '@/services/photoStorage'
import {
  androidBridge,
  isAndroidShell,
  type AndroidUpdateDownloadProgressEvent
} from '@/utils/androidBridge'

export const DISMISSED_UPDATE_KEY = 'sp27_dismissed_update_version'
export const DEFAULT_RELEASES_PAGE_URL = 'https://github.com/Lucalmz/ScoutingPro27/releases/latest'
const DESKTOP_POLL_INTERVAL_MS = 1000
const MAX_POLL_MISSES = 3

export interface BackgroundUpdateCallbacks {
  onAndroidUpdateAvailable?: (version: string) => void
  onDesktopUpdateReady?: (version: string) => void
  onDesktopUpdateFallback?: (version: string) => void
}

function readDismissedVersion(): string | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(DISMISSED_UPDATE_KEY)
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

function writeDismissedVersion(version: string | null): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (!version) {
      localStorage.removeItem(DISMISSED_UPDATE_KEY)
    } else {
      localStorage.setItem(DISMISSED_UPDATE_KEY, version)
    }
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

const checking = ref(false)
const result = ref<AppUpdateCheckResult | null>(null)
const modalOpen = ref(false)
const dismissedVersion = ref<string | null>(readDismissedVersion())
const hasCheckedThisSession = ref(false)
const downloading = ref(false)
const downloadProgressPct = ref(0)
const downloadPhase = ref<'idle' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'error'>('idle')
const downloadBytes = ref(0)
const downloadTotalBytes = ref(-1)
const downloadSource = ref<string | null>(null)
const readyVersion = ref<string | null>(null)
const restarting = ref(false)
const readyBannerDismissed = ref(false)
const needsInstallPermission = ref(false)
const downloadError = ref<string | null>(null)

let inFlightPromise: Promise<AppUpdateCheckResult | null> | null = null
let progressUnsub: (() => void) | null = null
let statusPollTimer: ReturnType<typeof setInterval> | null = null
let pollMissCount = 0
let backgroundCheckStarted = false
let readyNotifiedVersion: string | null = null
let activeSilentDownload = false
let onDesktopReadyCallback: ((version: string) => void) | null = null
let onFallbackAvailableCallback: ((version: string) => void) | null = null

function stopStatusPolling(): void {
  if (statusPollTimer !== null) {
    clearInterval(statusPollTimer)
    statusPollTimer = null
  }
  pollMissCount = 0
}

export function resetAppUpdaterStateForTest(): void {
  stopStatusPolling()
  checking.value = false
  result.value = null
  modalOpen.value = false
  dismissedVersion.value = readDismissedVersion()
  hasCheckedThisSession.value = false
  downloading.value = false
  downloadProgressPct.value = 0
  downloadPhase.value = 'idle'
  downloadBytes.value = 0
  downloadTotalBytes.value = -1
  downloadSource.value = null
  readyVersion.value = null
  restarting.value = false
  readyBannerDismissed.value = false
  needsInstallPermission.value = false
  downloadError.value = null
  inFlightPromise = null
  backgroundCheckStarted = false
  readyNotifiedVersion = null
  activeSilentDownload = false
  onDesktopReadyCallback = null
  onFallbackAvailableCallback = null
  if (progressUnsub) {
    progressUnsub()
    progressUnsub = null
  }
}

export function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

function applyDesktopStatusSnapshot(
  st: DesktopUpdateDownloadState | null,
  silent = false,
  preserveError = false
): void {
  if (!st) return
  const prevReadyVersion = readyVersion.value
  downloadPhase.value = st.phase
  downloadBytes.value = Math.max(0, Number(st.bytesDownloaded || 0))
  downloadTotalBytes.value = Number.isFinite(st.totalBytes) ? st.totalBytes : -1
  downloadSource.value = st.source || null
  downloadProgressPct.value = Math.max(0, Math.min(100, Math.round(st.percent || 0)))
  downloading.value = st.phase === 'downloading' || st.phase === 'verifying'

  if (st.phase === 'ready' && st.readyToInstall && st.version) {
    stopStatusPolling()
    readyVersion.value = st.version
    if (st.error) {
      downloadError.value = st.error
    } else if (!preserveError) {
      downloadError.value = null
    }
    restarting.value = false
    if (st.version !== prevReadyVersion) {
      readyBannerDismissed.value = false
    }
    if (readyNotifiedVersion !== st.version && st.version !== dismissedVersion.value) {
      readyNotifiedVersion = st.version
      onDesktopReadyCallback?.(st.version)
    }
    return
  }

  if (st.phase === 'installing') {
    stopStatusPolling()
    restarting.value = true
    if (st.version) readyVersion.value = st.version
    return
  }

  if (st.phase === 'error') {
    stopStatusPolling()
    restarting.value = false
    readyVersion.value = null
    downloadError.value = st.error || st.errorCode || 'Update download failed'
    if (silent && st.version && st.version !== dismissedVersion.value) {
      onFallbackAvailableCallback?.(st.version)
    }
    return
  }

  if (st.phase === 'idle') {
    stopStatusPolling()
    readyVersion.value = null
    restarting.value = false
    downloadError.value = null
    return
  }

  // downloading or verifying
  downloadError.value = null
}

function startDesktopStatusPolling(silent: boolean): void {
  activeSilentDownload = silent
  if (statusPollTimer !== null) return
  pollMissCount = 0
  statusPollTimer = setInterval(() => {
    void (async () => {
      try {
        const st = await api.getDesktopUpdateStatus()
        pollMissCount = 0
        applyDesktopStatusSnapshot(st, activeSilentDownload)
      } catch {
        pollMissCount += 1
        if (pollMissCount >= MAX_POLL_MISSES) {
          stopStatusPolling()
          downloading.value = false
        }
      }
    })()
  }, DESKTOP_POLL_INTERVAL_MS)
}

export function useAppUpdater() {
  const hasUnreadUpdate = computed(() => {
    const latest = result.value?.latestVersion
    return Boolean(result.value?.hasUpdate && latest && latest !== dismissedVersion.value)
  })

  const isDesktopReadyToUpgrade = computed(
    () =>
      isDesktopHost() &&
      !isAndroidShell() &&
      downloadPhase.value === 'ready' &&
      Boolean(readyVersion.value) &&
      (!result.value?.latestVersion || readyVersion.value === result.value.latestVersion)
  )

  const isBackgroundDownloading = computed(
    () =>
      isDesktopHost() &&
      !isAndroidShell() &&
      (downloadPhase.value === 'downloading' || downloadPhase.value === 'verifying')
  )

  async function checkForUpdates(
    options: { force?: boolean; silent?: boolean } = {}
  ): Promise<AppUpdateCheckResult | null> {
    const { force = false } = options
    if (inFlightPromise && !force) {
      return inFlightPromise
    }
    checking.value = true
    const req = (async () => {
      try {
        const resp = await api.checkAppUpdate(force)
        if (resp) {
          result.value = resp
        }
        hasCheckedThisSession.value = true
        return resp
      } catch (err: any) {
        const fallback: AppUpdateCheckResult = {
          status: 'offline',
          currentVersion: result.value?.currentVersion || '',
          latestVersion: null,
          hasUpdate: false,
          os: result.value?.os || 'unknown',
          releaseName: null,
          releaseNotes: null,
          publishedAt: null,
          releaseUrl: DEFAULT_RELEASES_PAGE_URL,
          assetName: null,
          assetDownloadUrl: null,
          assetSizeBytes: null,
          checkedAt: Date.now(),
          cached: false,
          error: err?.message ? String(err.message) : 'Network error'
        }
        result.value = fallback
        hasCheckedThisSession.value = true
        return fallback
      } finally {
        checking.value = false
        inFlightPromise = null
      }
    })()
    inFlightPromise = req
    return req
  }

  async function syncDesktopDownloadStatus(
    options: { preserveError?: boolean } = {}
  ): Promise<DesktopUpdateDownloadState | null> {
    if (isAndroidShell() || !isDesktopHost()) return null
    try {
      const st = await api.getDesktopUpdateStatus()
      applyDesktopStatusSnapshot(st, activeSilentDownload, Boolean(options.preserveError))
      if (st && (st.phase === 'downloading' || st.phase === 'verifying')) {
        startDesktopStatusPolling(activeSilentDownload)
      }
      return st
    } catch {
      return null
    }
  }

  async function startDesktopInAppDownload(
    options: { force?: boolean; silent?: boolean } = {}
  ): Promise<boolean> {
    const { force = false, silent = false } = options
    activeSilentDownload = silent
    downloadError.value = null
    try {
      const st = await api.startDesktopUpdateDownload(force)
      if (!st) return false
      applyDesktopStatusSnapshot(st, silent)
      if (st.phase === 'downloading' || st.phase === 'verifying') {
        startDesktopStatusPolling(silent)
        return true
      }
      return st.phase === 'ready'
    } catch (err: any) {
      downloadError.value = err?.message ? String(err.message) : 'Update download failed'
      downloading.value = false
      if (silent && result.value?.latestVersion && hasUnreadUpdate.value) {
        onFallbackAvailableCallback?.(result.value.latestVersion)
      }
      return false
    }
  }

  async function runSilentBackgroundUpdateCheck(
    callbacks: BackgroundUpdateCallbacks = {}
  ): Promise<void> {
    if (callbacks.onDesktopUpdateReady) {
      onDesktopReadyCallback = callbacks.onDesktopUpdateReady
    }
    if (callbacks.onDesktopUpdateFallback) {
      onFallbackAvailableCallback = callbacks.onDesktopUpdateFallback
    }
    // Why: Prevent duplicate checks/downloads when both App.vue and DashboardView.vue mount.
    if (backgroundCheckStarted) return
    backgroundCheckStarted = true

    if (isAndroidShell()) {
      const res = await checkForUpdates({ force: false, silent: true })
      if (res?.hasUpdate && res.latestVersion && hasUnreadUpdate.value) {
        callbacks.onAndroidUpdateAvailable?.(res.latestVersion)
      }
      return
    }

    if (!isDesktopHost()) return

    await syncDesktopDownloadStatus()
    const res = await checkForUpdates({ force: false, silent: true })
    if (!res?.hasUpdate || !res.latestVersion || !hasUnreadUpdate.value) {
      return
    }

    if (isDesktopReadyToUpgrade.value && readyVersion.value === res.latestVersion) {
      if (readyNotifiedVersion !== res.latestVersion) {
        readyNotifiedVersion = res.latestVersion
        onDesktopReadyCallback?.(res.latestVersion)
      }
      return
    }

    if (res.assetDownloadUrl) {
      await startDesktopInAppDownload({ force: false, silent: true })
    } else {
      onFallbackAvailableCallback?.(res.latestVersion)
    }
  }

  function openUpdateModal(): void {
    modalOpen.value = true
    if (!isAndroidShell() && isDesktopHost()) {
      void syncDesktopDownloadStatus()
    }
    if (!hasCheckedThisSession.value) {
      void checkForUpdates({ force: false, silent: false })
    }
  }

  function closeUpdateModal(): void {
    modalOpen.value = false
  }

  function dismissReadyBanner(): void {
    readyBannerDismissed.value = true
  }

  function dismissCurrentUpdate(): void {
    const latest = result.value?.latestVersion || readyVersion.value
    if (latest) {
      dismissedVersion.value = latest
      writeDismissedVersion(latest)
    }
    readyBannerDismissed.value = true
    modalOpen.value = false
  }

  async function restartToUpgrade(): Promise<boolean> {
    if (restarting.value || !isDesktopReadyToUpgrade.value) return false
    restarting.value = true
    downloadError.value = null

    if (
      typeof window !== 'undefined' &&
      typeof (window as unknown as { __sp27FlushAndDisconnect?: () => Promise<void> })
        .__sp27FlushAndDisconnect === 'function'
    ) {
      let timeoutId: ReturnType<typeof setTimeout> | null = null
      try {
        await Promise.race([
          (
            window as unknown as { __sp27FlushAndDisconnect: () => Promise<void> }
          ).__sp27FlushAndDisconnect(),
          new Promise<void>((resolve) => {
            timeoutId = setTimeout(resolve, 2500)
          })
        ])
      } catch {
        // Proceed with upgrade launch even if CRDT flush encountered a transient error.
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId)
      }
    }

    try {
      const res = await api.applyDesktopUpdate()
      if (!res?.ok) {
        restarting.value = false
        downloadError.value = res?.error || res?.errorCode || 'Failed to start upgrade'
        void syncDesktopDownloadStatus({ preserveError: true })
        return false
      }
      return true
    } catch (err: any) {
      restarting.value = false
      downloadError.value = err?.message ? String(err.message) : 'Failed to start upgrade'
      void syncDesktopDownloadStatus({ preserveError: true })
      return false
    }
  }

  async function downloadLatestUpdate(): Promise<boolean> {
    if (isAndroidShell()) {
      downloading.value = true
      downloadError.value = null
      needsInstallPermission.value = false
      downloadProgressPct.value = 0
      downloadPhase.value = 'downloading'
      if (!progressUnsub) {
        progressUnsub = androidBridge.on<AndroidUpdateDownloadProgressEvent>(
          'update.downloadProgress',
          (ev) => {
            if (!ev) return
            downloadPhase.value = ev.phase === 'verifying' ? 'verifying' : 'downloading'
            downloadProgressPct.value = Math.max(0, Math.min(100, Math.round(ev.percent || 0)))
            if (ev.source) downloadSource.value = ev.source
          }
        )
      }
      try {
        const res = await androidBridge.update.downloadAndInstall(false)
        if (res.needsInstallPermission) {
          needsInstallPermission.value = true
          downloadError.value = res.message || null
          return false
        }
        if (!res.ok) {
          downloadError.value = res.message || res.errorCode || 'Update failed'
          return false
        }
        return true
      } catch (err: any) {
        downloadError.value = err?.message ? String(err.message) : 'Update failed'
        return false
      } finally {
        downloading.value = false
        downloadPhase.value = 'idle'
      }
    }

    if (isDesktopReadyToUpgrade.value) {
      return await restartToUpgrade()
    }
    if (result.value?.assetDownloadUrl) {
      return await startDesktopInAppDownload({ force: false, silent: false })
    }
    const target = result.value?.releaseUrl || DEFAULT_RELEASES_PAGE_URL
    return await api.openExternalUrl(target)
  }

  async function openInstallPermissionSettings(): Promise<boolean> {
    if (!isAndroidShell()) return false
    try {
      const res = await androidBridge.update.openInstallPermissionSettings()
      return Boolean(res?.opened)
    } catch {
      return false
    }
  }

  async function openReleasePage(): Promise<boolean> {
    if (isAndroidShell()) {
      try {
        const res = await androidBridge.update.openReleasesPage(result.value?.releaseUrl)
        return Boolean(res?.opened)
      } catch {
        // Fall through to browser open helper
      }
    }
    const target = result.value?.releaseUrl || DEFAULT_RELEASES_PAGE_URL
    return await api.openExternalUrl(target)
  }

  return {
    checking,
    result,
    modalOpen,
    dismissedVersion,
    hasCheckedThisSession,
    hasUnreadUpdate,
    downloading,
    downloadProgressPct,
    downloadPhase,
    downloadBytes,
    downloadTotalBytes,
    downloadSource,
    readyVersion,
    restarting,
    readyBannerDismissed,
    isDesktopReadyToUpgrade,
    isBackgroundDownloading,
    needsInstallPermission,
    downloadError,
    checkForUpdates,
    syncDesktopDownloadStatus,
    startDesktopInAppDownload,
    runSilentBackgroundUpdateCheck,
    openUpdateModal,
    closeUpdateModal,
    dismissReadyBanner,
    dismissCurrentUpdate,
    restartToUpgrade,
    downloadLatestUpdate,
    openInstallPermissionSettings,
    openReleasePage,
    formatBytes
  }
}
