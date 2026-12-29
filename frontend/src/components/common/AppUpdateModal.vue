<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import LiquidModal from '@/components/common/LiquidModal.vue'
import { useAppUpdater } from '@/composables/useAppUpdater'
import { openExternalUrl } from '@/services/api'
import { isAndroidShell } from '@/utils/androidBridge'

let t = (key: string, _params?: Record<string, unknown>): string => key
let locale: { value: string } = { value: 'zh' }
try {
  const i18nCtx = useI18n()
  t = i18nCtx.t
  if (i18nCtx.locale) locale = i18nCtx.locale
} catch {
  // Fallback for isolated unit tests mounting App without i18n plugin (matches InboxWidget.vue)
}
const {
  checking,
  result,
  modalOpen,
  hasUnreadUpdate,
  downloading,
  downloadProgressPct,
  downloadPhase,
  downloadBytes,
  downloadTotalBytes,
  downloadSource,
  restarting,
  isDesktopReadyToUpgrade,
  needsInstallPermission,
  downloadError,
  checkForUpdates,
  closeUpdateModal,
  dismissCurrentUpdate,
  restartToUpgrade,
  downloadLatestUpdate,
  openInstallPermissionSettings,
  openReleasePage,
  formatBytes
} = useAppUpdater()

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })

const statusBadge = computed(() => {
  if (isDesktopReadyToUpgrade.value) {
    return { tone: 'primary', label: t('app_update.status_ready') }
  }
  const s = result.value?.status
  if (checking.value && !result.value) {
    return { tone: 'neutral', label: t('app_update.status_checking') }
  }
  switch (s) {
    case 'update_available':
      return { tone: 'primary', label: t('app_update.status_available') }
    case 'up_to_date':
      return { tone: 'neutral', label: t('app_update.status_up_to_date') }
    case 'no_releases':
      return { tone: 'neutral', label: t('app_update.status_no_releases') }
    case 'rate_limited':
      return { tone: 'warn', label: t('app_update.status_rate_limited') }
    case 'offline':
      return { tone: 'warn', label: t('app_update.status_offline') }
    case 'error':
      return { tone: 'error', label: t('app_update.status_error') }
    default:
      return { tone: 'neutral', label: t('app_update.status_idle') }
  }
})

const progressPhaseLabel = computed(() => {
  const base = isAndroidShell()
    ? downloadPhase.value === 'verifying'
      ? t('app_update.phase_verifying')
      : t('app_update.phase_downloading')
    : downloadPhase.value === 'verifying'
      ? t('app_update.phase_verifying_desktop')
      : t('app_update.phase_downloading_desktop')
  return downloadSource.value && downloadSource.value !== 'github'
    ? `${base} · ${downloadSource.value}`
    : base
})

const progressBytesLabel = computed(() => {
  if (downloadTotalBytes.value > 0) {
    return `${formatBytes(downloadBytes.value)} / ${formatBytes(downloadTotalBytes.value)} · ${downloadProgressPct.value}%`
  }
  if (downloadBytes.value > 0) {
    return `${formatBytes(downloadBytes.value)}`
  }
  return `${downloadProgressPct.value}%`
})

const renderedReleaseNotes = computed(() => {
  const raw = result.value?.releaseNotes?.trim()
  if (!raw) return ''
  const html = md.render(raw)
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'a', 'blockquote'],
    ALLOWED_ATTR: ['href', 'title', 'target', 'rel']
  })
})

const formattedPublishedDate = computed(() => {
  const raw = result.value?.publishedAt
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const loc = String(locale?.value || 'zh').startsWith('zh') ? 'zh-CN' : 'en-US'
  return date.toLocaleDateString(loc, { year: 'numeric', month: 'short', day: 'numeric' })
})

const formattedAssetSize = computed(() => formatBytes(result.value?.assetSizeBytes))

function isAllowedGithubReleaseHref(href: string): boolean {
  try {
    const u = new URL(href)
    if (u.protocol !== 'https:' || u.username || u.password) return false
    const host = u.hostname.toLowerCase()
    if (host === 'objects.githubusercontent.com') return true
    if (host === 'github.com') {
      const p = u.pathname.toLowerCase()
      return p === '/lucalmz/scoutingpro27/releases' || p.startsWith('/lucalmz/scoutingpro27/releases/')
    }
    return false
  } catch {
    return false
  }
}

function handleReleaseNotesClick(e: MouseEvent): void {
  const target = (e.target as HTMLElement | null)?.closest('a')
  if (!target) return
  // Why: Never let clicking a release note link navigate the embedded JCEF main frame away from localhost.
  e.preventDefault()
  const href = target.getAttribute('href') || ''
  if (isAllowedGithubReleaseHref(href)) {
    void openExternalUrl(href)
  }
}
</script>

<template>
  <LiquidModal
    :open="modalOpen"
    size="large"
    max-width="480px"
    :z-index="1150"
    padding="24px"
    border-radius="18px"
    :teleport="true"
    :disable-teleport-in-test="true"
    aria-label="App Update"
    @close="closeUpdateModal"
  >
    <div class="update-modal-body" data-testid="app-update-modal">
      <div class="update-modal-header" data-bloom-item>
        <div class="update-title-wrap">
          <span class="material-icons update-header-icon">system_update_alt</span>
          <h3>{{ t('app_update.modal_title') }}</h3>
        </div>
        <button
          type="button"
          class="update-close-btn"
          :aria-label="t('app_update.btn_close')"
          @click="closeUpdateModal"
        >
          <span class="material-icons" style="font-size: 18px;">close</span>
        </button>
      </div>

      <div class="update-version-card" data-bloom-item>
        <div class="update-version-row">
          <div class="update-ver-block">
            <span class="update-ver-label">{{ t('app_update.current_version') }}</span>
            <span class="update-ver-value" data-testid="update-current-version">
              {{ result?.currentVersion ? `v${result.currentVersion}` : '—' }}
            </span>
          </div>
          <span v-if="result?.latestVersion" class="material-icons update-arrow">arrow_forward</span>
          <div v-if="result?.latestVersion" class="update-ver-block">
            <span class="update-ver-label">{{ t('app_update.latest_version') }}</span>
            <span
              class="update-ver-value"
              :class="{ 'is-highlight': result?.hasUpdate }"
              data-testid="update-latest-version"
            >
              v{{ result.latestVersion }}
            </span>
          </div>
        </div>
        <div class="update-status-row">
          <span class="update-status-pill" :class="`is-${statusBadge.tone}`" data-testid="update-status-pill">
            <span v-if="statusBadge.tone === 'primary'" class="update-status-dot" />
            {{ statusBadge.label }}
          </span>
          <span v-if="formattedPublishedDate" class="update-meta-text">{{ formattedPublishedDate }}</span>
        </div>
      </div>

      <div v-if="checking && !result" class="update-state-panel" data-bloom-item>
        {{ t('app_update.status_checking') }}
      </div>

      <div v-else-if="result?.status === 'offline'" class="update-state-panel is-warn" data-bloom-item>
        {{ t('app_update.desc_offline') }}
      </div>

      <div v-else-if="result?.status === 'rate_limited'" class="update-state-panel is-warn" data-bloom-item>
        {{ t('app_update.desc_rate_limited') }}
      </div>

      <div v-else-if="result?.status === 'no_releases'" class="update-state-panel" data-bloom-item>
        {{ t('app_update.desc_no_releases') }}
      </div>

      <div v-else-if="result?.status === 'error'" class="update-state-panel is-error" data-bloom-item>
        {{ result.error || t('app_update.desc_error') }}
      </div>

      <div v-if="result?.assetName && result?.hasUpdate" class="update-asset-card" data-bloom-item>
        <span class="material-icons update-asset-icon">inventory_2</span>
        <div class="update-asset-meta">
          <div class="update-asset-name" data-testid="update-asset-name">{{ result.assetName }}</div>
          <div v-if="formattedAssetSize" class="update-asset-size">{{ formattedAssetSize }}</div>
        </div>
      </div>

      <div v-if="isDesktopReadyToUpgrade" class="update-state-panel is-ready" data-testid="update-ready-panel" data-bloom-item>
        {{ t('app_update.desc_ready_to_restart') }}
      </div>

      <div v-if="downloading" class="update-progress-wrap" data-testid="update-download-progress">
        <div class="update-progress-meta">
          <span>{{ progressPhaseLabel }}</span>
          <span>{{ progressBytesLabel }}</span>
        </div>
        <div class="update-progress-track">
          <div
            class="update-progress-fill"
            :style="{ transform: `scaleX(${Math.max(0.02, downloadProgressPct / 100)})` }"
          />
        </div>
      </div>

      <div v-if="downloadError" class="update-state-panel is-error" data-testid="update-download-error">
        {{ downloadError }}
        <button
          v-if="needsInstallPermission && isAndroidShell()"
          type="button"
          class="update-btn update-btn-secondary update-perm-btn"
          data-testid="update-install-perm-btn"
          @click="openInstallPermissionSettings"
        >
          {{ t('app_update.btn_open_install_perm') }}
        </button>
      </div>

      <div
        v-if="renderedReleaseNotes"
        class="update-notes-box"
        data-testid="update-release-notes"
        data-bloom-item
        v-html="renderedReleaseNotes"
        @click="handleReleaseNotesClick"
      />

      <div class="update-actions" data-bloom-item>
        <button
          type="button"
          class="update-btn update-btn-ghost"
          :disabled="checking"
          data-testid="update-recheck-btn"
          @click="checkForUpdates({ force: true, silent: false })"
        >
          {{ checking ? t('app_update.btn_checking') : t('app_update.btn_recheck') }}
        </button>

        <div class="update-actions-right">
          <button
            v-if="result?.hasUpdate && hasUnreadUpdate"
            type="button"
            class="update-btn update-btn-secondary"
            data-testid="update-skip-btn"
            @click="dismissCurrentUpdate"
          >
            {{ t('app_update.btn_skip') }}
          </button>
          <button
            type="button"
            class="update-btn update-btn-secondary"
            data-testid="update-open-page-btn"
            @click="openReleasePage"
          >
            {{ t('app_update.btn_open_releases') }}
          </button>
          <button
            v-if="isDesktopReadyToUpgrade"
            type="button"
            class="update-btn update-btn-primary"
            :disabled="restarting"
            data-testid="update-restart-btn"
            @click="restartToUpgrade"
          >
            {{ restarting ? t('app_update.btn_restarting') : t('app_update.btn_restart_upgrade') }}
          </button>
          <button
            v-else-if="result?.hasUpdate"
            type="button"
            class="update-btn update-btn-primary"
            :disabled="downloading"
            data-testid="update-download-btn"
            @click="downloadLatestUpdate"
          >
            {{ downloading ? t('app_update.btn_downloading') : t('app_update.btn_download') }}
          </button>
        </div>
      </div>
    </div>
  </LiquidModal>
</template>

<style scoped>
.update-modal-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  color: var(--foreground);
}

.update-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.update-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.update-title-wrap h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.update-header-icon {
  font-size: 20px;
  color: var(--primary);
}

.update-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background-color 200ms var(--motion-ease-out),
              color 200ms var(--motion-ease-out),
              border-color 200ms var(--motion-ease-out);
}

.update-close-btn:hover {
  background: var(--surface-elevated);
  border-color: var(--border);
  color: var(--foreground);
}

.update-version-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
}

.update-version-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.update-ver-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.update-ver-label {
  font-size: 11px;
  color: var(--muted-foreground);
}

.update-ver-value {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 700;
  color: var(--foreground);
}

.update-ver-value.is-highlight {
  color: var(--primary);
}

.update-arrow {
  font-size: 18px;
  color: var(--muted-foreground);
}

.update-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.update-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--muted-foreground);
}

.update-status-pill.is-primary {
  border-color: var(--status-success-border);
  background: var(--status-success-bg);
  color: var(--primary);
}

.update-status-pill.is-warn {
  border-color: var(--status-warning-border);
  background: var(--status-warning-bg);
  color: var(--status-warning);
}

.update-status-pill.is-error {
  border-color: var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error-text);
}

.update-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary);
}

.update-meta-text {
  font-size: 11px;
  color: var(--muted-foreground);
}

.update-state-panel {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted-foreground);
}

.update-state-panel.is-warn {
  border-color: var(--status-warning-border);
  background: var(--status-warning-bg);
  color: var(--status-warning);
}

.update-state-panel.is-error {
  border-color: var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error-text);
}

.update-state-panel.is-ready {
  border-color: var(--status-success-border);
  background: var(--status-success-bg);
  color: var(--foreground);
}

.update-asset-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
}

.update-asset-icon {
  font-size: 20px;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.update-asset-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.update-asset-name {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.update-asset-size {
  font-size: 11px;
  color: var(--muted-foreground);
}

.update-notes-box {
  max-height: 180px;
  overflow-y: auto;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--g-200);
}

.update-notes-box :deep(p),
.update-notes-box :deep(ul),
.update-notes-box :deep(ol) {
  margin: 0 0 8px;
}

.update-notes-box :deep(h1),
.update-notes-box :deep(h2),
.update-notes-box :deep(h3),
.update-notes-box :deep(h4) {
  margin: 8px 0 4px;
  font-size: 13px;
  color: var(--foreground);
}

.update-notes-box :deep(a) {
  color: var(--status-info);
}

.update-notes-box :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--surface-elevated);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.update-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 2px;
}

.update-actions-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.update-btn {
  padding: 7px 12px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--border);
  transition: background-color 200ms var(--motion-ease-out),
              border-color 200ms var(--motion-ease-out),
              color 200ms var(--motion-ease-out);
}

.update-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.update-btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--muted-foreground);
  padding-left: 6px;
  padding-right: 6px;
}

.update-btn-ghost:hover:not(:disabled) {
  color: var(--foreground);
}

.update-btn-secondary {
  background: var(--surface-recessed);
  color: var(--foreground);
}

.update-btn-secondary:hover:not(:disabled) {
  background: var(--surface-elevated);
  border-color: var(--border-strong);
}

.update-btn-primary {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}

.update-btn-primary:hover:not(:disabled) {
  background: var(--s-400);
  border-color: var(--s-400);
}

.update-progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.update-progress-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.update-progress-track {
  height: 6px;
  border-radius: 9999px;
  background: var(--surface-recessed);
  overflow: hidden;
}

.update-progress-fill {
  height: 100%;
  width: 100%;
  transform-origin: left center;
  background: var(--primary);
  transition: transform 220ms var(--motion-ease-out);
}

.update-perm-btn {
  margin-top: 8px;
  display: inline-flex;
}

@media (prefers-reduced-motion: reduce) {
  .update-progress-fill {
    transition-duration: 0ms;
  }
}
</style>
