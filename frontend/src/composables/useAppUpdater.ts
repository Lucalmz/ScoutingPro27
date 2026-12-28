import { computed, ref } from 'vue'
import * as api from '@/services/api'
import type { AppUpdateCheckResult } from '@/services/api'
import {
  androidBridge,
  isAndroidShell,
  type AndroidUpdateDownloadProgressEvent
} from '@/utils/androidBridge'

export const DISMISSED_UPDATE_KEY = 'sp27_dismissed_update_version'
export const DEFAULT_RELEASES_PAGE_URL = 'https://github.com/Lucalmz/ScoutingPro27/releases/latest'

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
const downloadPhase = ref<'idle' | 'downloading' | 'verifying'>('idle')
const needsInstallPermission = ref(false)
const downloadError = ref<string | null>(null)

let inFlightPromise: Promise<AppUpdateCheckResult | null> | null = null
let progressUnsub: (() => void) | null = null

export function resetAppUpdaterStateForTest(): void {
  checking.value = false
  result.value = null
  modalOpen.value = false
  dismissedVersion.value = readDismissedVersion()
  hasCheckedThisSession.value = false
  downloading.value = false
  downloadProgressPct.value = 0
  downloadPhase.value = 'idle'
  needsInstallPermission.value = false
  downloadError.value = null
  inFlightPromise = null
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

export function useAppUpdater() {
  const hasUnreadUpdate = computed(() => {
    const latest = result.value?.latestVersion
    return Boolean(result.value?.hasUpdate && latest && latest !== dismissedVersion.value)
  })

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

  function openUpdateModal(): void {
    modalOpen.value = true
    if (!hasCheckedThisSession.value) {
      void checkForUpdates({ force: false, silent: false })
    }
  }

  function closeUpdateModal(): void {
    modalOpen.value = false
  }

  function dismissCurrentUpdate(): void {
    const latest = result.value?.latestVersion
    if (latest) {
      dismissedVersion.value = latest
      writeDismissedVersion(latest)
    }
    modalOpen.value = false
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
    const target = result.value?.assetDownloadUrl || result.value?.releaseUrl || DEFAULT_RELEASES_PAGE_URL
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
    needsInstallPermission,
    downloadError,
    checkForUpdates,
    openUpdateModal,
    closeUpdateModal,
    dismissCurrentUpdate,
    downloadLatestUpdate,
    openInstallPermissionSettings,
    openReleasePage,
    formatBytes
  }
}
