<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { switchLanguage } from '@/i18n'
import { useUserStore } from '@/stores/user'
import { useEventStore, clearPendingHostPin, type RoomProbeResult } from '@/stores/events'
import { isLegacyInviteCode6, upgradeLegacyInviteCode, validateInviteCode } from '@/utils/inviteCode'
import { migrateEpochWitnessCode } from 'prometheus-sync/webrtc/epochStore'
import { parseEventPackage } from '@/utils/offlineSync'
import { useToastStore } from '@/stores/toast'
import { useInboxStore } from '@/stores/inbox'
import { useConfirm } from '@/composables/useConfirm'
import { canActAsHost, isDesktopHost } from '@/services/photoStorage'
import { useIsMobile } from '@/composables/useIsMobile'
import { useUserProfileTransition } from '@/composables/useUserProfileTransition'
import { hapticLight, hapticSuccess, hapticWarning } from '@/utils/haptics'
import { transitionState } from '@/utils/transitionState'
import { hasDesktopTitleBar } from '@/utils/desktopShell'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  BLUR_CROSSFADE,
  LIQUID_BUD,
  LIQUID_MS,
  EASE_BLOOM,
  isReducedMotionPreferred
} from '@/utils/motion'
import LiquidModal from '@/components/common/LiquidModal.vue'
import RenameModal from '@/components/common/RenameModal.vue'
import QrScannerModal from '@/components/common/QrScannerModal.vue'
import MobileQrModal from '@/components/common/MobileQrModal.vue'
import { useAppUpdater } from '@/composables/useAppUpdater'
import { isAndroidShell } from '@/utils/androidBridge'
import { setMobileToastAnchor, clearMobileToastAnchor } from '@/utils/mobileToastAnchor'

const topbarRef = ref<HTMLElement | null>(null)
let topbarResizeObserver: ResizeObserver | null = null

function updateDashboardToastAnchor() {
  const el = topbarRef.value
  if (!el || typeof el.getBoundingClientRect !== 'function') return
  const rect = el.getBoundingClientRect()
  if (rect.bottom > 0) {
    setMobileToastAnchor('dashboard-topbar', rect.bottom, 10)
  }
}

const { t, locale } = useI18n()

const isZh = computed(() => {
  const loc = (locale && (locale.value || locale)) || 'zh'
  return String(loc).startsWith('zh')
})

function toggleLang() {
  const current = (locale && (locale.value || locale)) || 'en'
  const newLang = String(current).startsWith('zh') ? 'en' : 'zh'
  switchLanguage(newLang)
  hapticLight()
}
const toastStore = useToastStore()
const router = useRouter()
const userStore = useUserStore()
const eventStore = useEventStore()
const inboxStore = useInboxStore()
const { showConfirm } = useConfirm()
const { isMobile } = useIsMobile()
const { openProfileModal, isProfileTransitioning } = useUserProfileTransition()
const inDesktopShell = hasDesktopTitleBar()
const isMobileClient = computed(() => isMobile.value && !isDesktopHost())
const {
  hasUnreadUpdate,
  isDesktopReadyToUpgrade,
  restarting: updateRestarting,
  openUpdateModal,
  restartToUpgrade,
  runSilentBackgroundUpdateCheck
} = useAppUpdater()

const showCreateModal = ref(false)
const showJoinModal = ref(false)
const showRenameModal = ref(false)
const showQrScannerModal = ref(false)
const showEventQrModal = ref(false)
const selectedQrInviteCode = ref('')
const eventFileInputRef = ref<HTMLInputElement | null>(null)
const newEventName = ref('')
const inviteCode = ref('')
const creating = ref(false)
const joining = ref(false)
const inviteInputBlurred = ref(false)
const probeResult = ref<RoomProbeResult | null>(null)
const enteringEventId = ref<string | null>(null)
const hasInitialListRendered = ref(false)
const newlyCreatedEventIds = new Set<string>()

const inviteCodeValidation = computed(() => validateInviteCode(inviteCode.value))
const liveInviteHint = computed(() => {
  const v = inviteCodeValidation.value
  if (v.status === 'EMPTY' || v.status === 'VALID_V2') return null
  // Why (Modern Web Guidance validate-input-after-interaction): Don't flash a premature red
  // length error while the user is still typing characters 1..5 of a 7-char code; still surface
  // ambiguous/illegal characters, 7-char checksum typos, and 6-char legacy warnings immediately.
  if (v.status === 'INVALID_LENGTH' && v.normalizedCode.length < 7 && !inviteInputBlurred.value) {
    return null
  }
  if (v.status === 'AMBIGUOUS_CHAR') {
    return {
      level: 'error' as const,
      text: t('dashboard.invite_err_ambiguous', { chars: v.ambiguousChars.join(', ') })
    }
  }
  if (v.status === 'INVALID_CHAR') {
    return { level: 'error' as const, text: t('dashboard.invite_err_invalid_char') }
  }
  if (v.status === 'CHECKSUM_MISMATCH') {
    return { level: 'error' as const, text: t('dashboard.invite_err_checksum') }
  }
  if (v.status === 'LEGACY_6') {
    return { level: 'warn' as const, text: t('dashboard.invite_warn_legacy6') }
  }
  return { level: 'error' as const, text: t('dashboard.invite_err_length') }
})

const canSubmitJoinProbe = computed(() => {
  const s = inviteCodeValidation.value.status
  return !joining.value && (s === 'VALID_V2' || s === 'LEGACY_6')
})

function onInviteInput() {
  // Why: Manual typing in Dashboard's Join input represents an explicit user override, so clear
  // any stale QR `&hp=` pin stored in sessionStorage for that room code while leaving programmatic
  // `pendingJoin` / QR scan flows pinned.
  if (inviteCode.value) {
    clearPendingHostPin(inviteCode.value)
  }
}

watch(inviteCode, () => {
  probeResult.value = null
})

watch(showJoinModal, (open) => {
  if (!open) {
    inviteInputBlurred.value = false
    probeResult.value = null
  }
})

function openCardQr(evt: { inviteCode: string }) {
  selectedQrInviteCode.value = evt.inviteCode
  showEventQrModal.value = true
}

async function handleQrScanned(code: string) {
  if (!code) return
  inviteCode.value = code
  showJoinModal.value = false
  await handleJoin()
}

async function onEventFileSelected(e: Event) {
  if (!canActAsHost()) return
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    const pkg = parseEventPackage(await file.text())
    const origCode = (pkg.event.inviteCode || '').trim().toUpperCase()
    const eventToImport = { ...pkg.event }
    let upgradedCode: string | null = null
    if (isLegacyInviteCode6(origCode)) {
      upgradedCode = upgradeLegacyInviteCode(origCode)
      eventToImport.inviteCode = upgradedCode
    }
    let targetEvent = eventToImport
    try {
      const synced = await eventStore.syncExternal(eventToImport)
      if (synced) {
        targetEvent = synced
      } else {
        const existing = eventStore.events.find((ev) => ev.id === eventToImport.id)
        if (!existing) eventStore.events.push(eventToImport)
        else Object.assign(existing, eventToImport)
      }
    } catch {
      const existing = eventStore.events.find((ev) => ev.id === eventToImport.id)
      if (!existing) eventStore.events.push(eventToImport)
      else Object.assign(existing, eventToImport)
    }
    if (upgradedCode && targetEvent.inviteCode === upgradedCode) {
      migrateEpochWitnessCode(origCode, upgradedCode)
    }
    toastStore.showToast(t('offline_sync.import_success_event'), 'info')
    enterEvent(targetEvent)
  } catch (err: any) {
    toastStore.showError(err, t('offline_sync.import_failed'))
  } finally {
    if (eventFileInputRef.value) eventFileInputRef.value.value = ''
  }
}

async function handleDeleteEvent(evt: { id: string; name?: string; inviteCode?: string }) {
  hapticLight()
  const name = evt.name || evt.inviteCode || 'Event'
  const confirmed = await showConfirm({
    title: t('dashboard.delete_event_title') || '删除比赛',
    message: t('dashboard.delete_event_confirm', { name }) || `确定从本地移除比赛 "${name}" 吗？`,
    type: 'danger',
    confirmText: t('common.delete') || '删除'
  })
  if (confirmed) {
    await eventStore.deleteEvent(evt.id)
    toastStore.showToast(t('dashboard.event_deleted_toast') || '已从本地移除比赛', 'info')
  }
}

async function handleClearAllCache() {
  const confirmed = await showConfirm({
    title: t('dashboard.clear_cache_title') || '清空离线缓存',
    message:
      t('dashboard.clear_cache_confirm') ||
      '此操作将清空本地保存的所有赛事、打分暂存及离线缓存。确定要清空吗？',
    type: 'danger',
    confirmText: t('dashboard.clear_cache_confirm_btn') || '确认清空'
  })
  if (confirmed) {
    eventStore.clearAllLocalCache()
    toastStore.showToast(t('dashboard.cache_cleared_toast') || '本地离线缓存已全部清空', 'success')
  }
}

let prewarmCleanup: (() => void) | null = null
let updateCheckTimer: ReturnType<typeof setTimeout> | null = null

onMounted(async () => {
  if (!userStore.isLoggedIn) {
    router.replace('/')
    return
  }
  const routeQuery = router.currentRoute?.value?.query
  const pendingJoin = typeof routeQuery?.pendingJoin === 'string' ? routeQuery.pendingJoin.trim().toUpperCase() : ''
  const shouldOpenJoin = routeQuery?.openJoin === '1'
  if (routeQuery?.join || routeQuery?.code || pendingJoin || shouldOpenJoin) {
    router.replace({ path: '/dashboard', query: {} })
  }
  eventStore.restoreFromCache()
  updateDashboardToastAnchor()
  void nextTick(() => updateDashboardToastAnchor())
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', updateDashboardToastAnchor, { passive: true })
  }
  if (typeof ResizeObserver !== 'undefined' && topbarRef.value) {
    topbarResizeObserver = new ResizeObserver(() => updateDashboardToastAnchor())
    topbarResizeObserver.observe(topbarRef.value)
  }
  await eventStore.fetchEvents(userStore.userId)
  if (pendingJoin) {
    inviteCode.value = pendingJoin
    showJoinModal.value = true
    await handleJoin()
  } else if (shouldOpenJoin) {
    showJoinModal.value = true
  }

  if (import.meta.env.MODE !== 'test' && typeof window !== 'undefined') {
    if (isDesktopHost() || isAndroidShell()) {
      updateCheckTimer = setTimeout(() => {
        updateCheckTimer = null
        void runSilentBackgroundUpdateCheck({
          onAndroidUpdateAvailable: (version) => {
            toastStore.showToast(
              t('app_update.toast_available', { version }),
              'info'
            )
          },
          onDesktopUpdateReady: (version) => {
            toastStore.showToast(
              t('app_update.toast_ready', { version }),
              'info',
              4500
            )
          },
          onDesktopUpdateFallback: (version) => {
            toastStore.showToast(
              t('app_update.toast_available', { version }),
              'info'
            )
          }
        })
      }, 1500)
    }

    // Why: 在 Dashboard 空闲期提前把轻量化 EventView 壳层 chunk 预热进内存，
    // 让点击赛事卡片触发 startViewTransition 时跳过模块拉取等待。
    const prewarm = () => {
      prewarmCleanup = null
      void import('@/views/EventView.vue')
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(prewarm, { timeout: 1200 })
      prewarmCleanup = () => win.cancelIdleCallback?.(idleId)
    } else {
      const timerId = setTimeout(prewarm, 1200)
      prewarmCleanup = () => clearTimeout(timerId)
    }
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', updateDashboardToastAnchor)
  }
  topbarResizeObserver?.disconnect()
  topbarResizeObserver = null
  clearMobileToastAnchor('dashboard-topbar')
  prewarmCleanup?.()
  prewarmCleanup = null
  if (updateCheckTimer !== null) {
    clearTimeout(updateCheckTimer)
    updateCheckTimer = null
  }
})

async function handleCreate() {
  if (!canActAsHost() || !newEventName.value.trim() || creating.value) return
  creating.value = true
  const evt = await eventStore.create(newEventName.value.trim())
  creating.value = false
  if (evt) {
    hapticSuccess()
    newlyCreatedEventIds.add(evt.id)
    showCreateModal.value = false
    newEventName.value = ''
    router.push(`/event/${evt.id}`)
  }
}

async function handleJoin() {
  inviteInputBlurred.value = true
  const clean = inviteCode.value.trim().toUpperCase()
  if (!clean || joining.value) return
  joining.value = true
  probeResult.value = null
  try {
    const res = await eventStore.probeRoom(clean, { eventName: 'Joined Event' })
    if (res.status === 'local_hit' || res.status === 'live_host') {
      const evt = await eventStore.confirmJoinProbedRoom(res)
      if (evt) {
        hapticSuccess()
        showJoinModal.value = false
        inviteCode.value = ''
        probeResult.value = null
        router.push(`/event/${evt.id}`)
        return
      }
    }
    probeResult.value = res
    if (res.status === 'pin_mismatch' || res.status === 'not_found_online' || res.status === 'offline_unverified') {
      hapticWarning()
    }
    showJoinModal.value = true
  } finally {
    joining.value = false
  }
}

async function handleConfirmBeaconJoin() {
  if (!probeResult.value || joining.value) return
  joining.value = true
  try {
    const evt = await eventStore.confirmJoinProbedRoom(probeResult.value)
    if (evt) {
      showJoinModal.value = false
      inviteCode.value = ''
      probeResult.value = null
      router.push(`/event/${evt.id}`)
    }
  } finally {
    joining.value = false
  }
}

async function handleForceOfflineStubJoin() {
  if (!probeResult.value || !probeResult.value.canForceOfflineStub || joining.value) return
  joining.value = true
  try {
    const evt = await eventStore.confirmJoinProbedRoom(probeResult.value, { forceOfflineStub: true })
    if (evt) {
      showJoinModal.value = false
      inviteCode.value = ''
      probeResult.value = null
      router.push(`/event/${evt.id}`)
    } else if (eventStore.error) {
      toastStore.showError(eventStore.error)
    }
  } finally {
    joining.value = false
  }
}

watch(
  () => eventStore.events.length,
  (len) => {
    if (len > 0 && !hasInitialListRendered.value) {
      nextTick(() => {
        hasInitialListRendered.value = true
      })
    }
  },
  { immediate: true }
)

function beforeEnter(el: Element) {
  if (transitionState.sharedElementId || isReducedMotionPreferred()) return
  const htmlEl = el as HTMLElement
  const eventId = htmlEl.dataset.eventId || ''
  if (eventId && newlyCreatedEventIds.has(eventId)) {
    htmlEl.style.opacity = String(LIQUID_BUD.initial.opacity)
    htmlEl.style.transform = `translateX(${LIQUID_BUD.initial.x}px) scale(${LIQUID_BUD.initial.scaleX}, ${LIQUID_BUD.initial.scaleY})`
    return
  }
  htmlEl.style.opacity = '0'
  htmlEl.style.transform = 'translateY(12px)'
}

function enter(el: Element, done: () => void) {
  const htmlEl = el as HTMLElement
  const clearInline = () => {
    htmlEl.style.removeProperty('transition')
    htmlEl.style.removeProperty('opacity')
    htmlEl.style.removeProperty('transform')
    done()
  }

  if (transitionState.sharedElementId || isReducedMotionPreferred()) {
    clearInline()
    return
  }

  const eventId = htmlEl.dataset.eventId || ''
  if (eventId && (newlyCreatedEventIds.has(eventId) || hasInitialListRendered.value)) {
    newlyCreatedEventIds.delete(eventId)
    if (typeof htmlEl.animate === 'function') {
      htmlEl.style.removeProperty('opacity')
      htmlEl.style.removeProperty('transform')
      const anim = htmlEl.animate(
        [
          {
            opacity: LIQUID_BUD.initial.opacity,
            transform: `translateX(${LIQUID_BUD.initial.x}px) scale(${LIQUID_BUD.initial.scaleX}, ${LIQUID_BUD.initial.scaleY})`
          },
          {
            opacity: LIQUID_BUD.animate.opacity,
            transform: 'translateX(0px) scale(1, 1)'
          }
        ],
        {
          duration: 480,
          easing: `cubic-bezier(${EASE_BLOOM.join(', ')})`,
          fill: 'none'
        }
      )
      if (anim) {
        let finished = false
        const finish = () => {
          if (finished) return
          finished = true
          clearInline()
        }
        anim.onfinish = finish
        anim.oncancel = finish
        setTimeout(finish, 360)
        return
      }
    }
  }

  const index = parseInt(htmlEl.dataset.index || '0', 10)
  const delay = Math.min(index, LIQUID_MS.listStaggerMax) * LIQUID_MS.listStagger

  requestAnimationFrame(() => {
    setTimeout(() => {
      htmlEl.style.transition =
        'transform 280ms var(--motion-ease-bloom), opacity 260ms var(--motion-ease-out)'
      htmlEl.style.opacity = '1'
      htmlEl.style.transform = 'translateY(0)'

      setTimeout(clearInline, 300)
    }, delay)
  })
}

function enterEvent(evt: { id: string }) {
  hapticLight()
  enteringEventId.value = evt.id
  transitionState.startSharedTransition(`event-card-${evt.id}`)

  const fullEvt = eventStore.events.find((e) => e.id === evt.id)
  if (fullEvt) {
    eventStore.setCurrentEvent(fullEvt)
  }

  nextTick(() => {
    // Navigate immediately after the DOM has the inline style
    router.push(`/event/${evt.id}`)
  })
}

async function handleLogout() {
  await userStore.logout()
  router.replace('/')
}

function handleOpenRenameModal(e?: MouseEvent) {
  const triggerEl = (e?.currentTarget as HTMLElement | null) ?? null
  openProfileModal((val) => {
    showRenameModal.value = val
  }, triggerEl)
}
</script>

<template>
  <div class="dashboard">
    <header ref="topbarRef" class="topbar" :class="{ 'is-desktop-shell': inDesktopShell }">
      <div class="topbar-left">
        <span v-if="inDesktopShell" class="page-heading">
          <svg class="page-heading-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="5.25" height="5.25" rx="1.25" stroke="currentColor" stroke-width="1.5" />
            <rect x="9.25" y="1.5" width="5.25" height="5.25" rx="1.25" stroke="currentColor" stroke-width="1.5" />
            <rect x="1.5" y="9.25" width="5.25" height="5.25" rx="1.25" stroke="currentColor" stroke-width="1.5" />
            <rect x="9.25" y="9.25" width="5.25" height="5.25" rx="1.25" stroke="currentColor" stroke-width="1.5" />
          </svg>
          <span class="page-heading-title">{{ t('dashboard.title') }}</span>
          <span v-if="eventStore.events.length > 0" class="page-heading-count">{{ eventStore.events.length }}</span>
        </span>
        <span v-else class="brand">
          <img src="/logo_60.png" srcset="/logo_30.png 1x, /logo_60.png 2x" alt="SP27" class="brand-logo" />
          <span>ScoutingPro 27</span>
        </span>
      </div>
      <div class="topbar-right">
        <div class="topbar-primary-actions">
          <button
            class="topbar-btn lang-topbar-btn"
            type="button"
            @click="toggleLang"
            :title="t('dashboard.lang_btn_title')"
            :aria-label="t('dashboard.lang_btn_title')"
          >
            <span class="material-icons" style="font-size: 18px; margin-right: 4px;" aria-hidden="true">language</span>
            <span class="topbar-btn-text">{{ isZh ? t('login.lang_en') : t('login.lang_zh') }}</span>
          </button>
          <button
            type="button"
            class="topbar-btn inbox-topbar-btn"
            @click="inboxStore.toggleOpen()"
            :title="t('inbox.title')"
            :aria-label="t('inbox.title')"
          >
            <span class="material-icons" style="font-size: 18px; margin-right: 4px;" aria-hidden="true">inbox</span>
            <span class="topbar-btn-text">{{ t('inbox.title') }}</span>
            <span v-if="inboxStore.unreadCount > 0" class="topbar-unread-badge">{{ inboxStore.unreadCount }}</span>
          </button>
          <button
            type="button"
            class="user-tag-btn user-profile-btn"
            @click="handleOpenRenameModal"
            :title="t('user.edit_nickname')"
            :aria-label="t('user.edit_nickname')"
            :style="{ viewTransitionName: isProfileTransitioning && !showRenameModal ? 'user-profile-box' : 'none' }"
          >
            <span class="material-icons" style="font-size: 18px; margin-right: 4px;" aria-hidden="true">account_circle</span>
            <span
              class="username-text"
              :style="{ viewTransitionName: isProfileTransitioning && !showRenameModal ? 'user-profile-text' : 'none' }"
            >{{ userStore.username }}</span>
            <span class="material-icons edit-icon" style="font-size: 14px; margin-left: 4px;" aria-hidden="true">edit</span>
          </button>
        </div>
        <div class="topbar-secondary-actions">
          <button
            v-if="isDesktopReadyToUpgrade"
            type="button"
            class="topbar-btn update-restart-topbar-btn"
            data-testid="topbar-restart-upgrade-btn"
            :disabled="updateRestarting"
            @click="restartToUpgrade"
            :title="t('app_update.desc_ready_to_restart')"
            :aria-label="t('app_update.btn_restart_upgrade')"
          >
            <span class="material-icons" style="font-size: 17px; margin-right: 4px;" aria-hidden="true">restart_alt</span>
            <span class="topbar-btn-text">{{ updateRestarting ? t('app_update.btn_restarting') : t('app_update.btn_restart_upgrade') }}</span>
          </button>
          <button
            v-if="isDesktopHost() || isAndroidShell()"
            type="button"
            class="topbar-btn update-topbar-btn"
            data-testid="check-update-btn"
            @click="openUpdateModal"
            :title="t('app_update.btn_title')"
            :aria-label="t('app_update.btn_title')"
          >
            <span class="material-icons" style="font-size: 17px; margin-right: 4px;" aria-hidden="true">system_update_alt</span>
            <span class="topbar-btn-text">{{ t('app_update.btn_label') }}</span>
            <span v-if="hasUnreadUpdate" class="update-unread-dot" data-testid="update-unread-dot" />
          </button>
          <button
            v-if="!isDesktopHost()"
            type="button"
            class="topbar-btn clear-cache-btn"
            @click="handleClearAllCache"
            :title="t('dashboard.clear_cache_title')"
            :aria-label="t('dashboard.clear_cache_title')"
          >
            <span class="material-icons" style="font-size: 16px; margin-right: 4px;" aria-hidden="true">cleaning_services</span>
            <span class="topbar-btn-text">{{ t('dashboard.clear_cache_btn') }}</span>
          </button>
          <button type="button" class="btn-logout" @click="handleLogout">{{ t('dashboard.logout') }}</button>
        </div>
      </div>
    </header>

    <main class="main-content">
      <h2>{{ t('dashboard.welcome') }} {{ userStore.username }}</h2>

      <div class="action-buttons">
        <button v-if="canActAsHost()" class="action-btn primary" @click="showCreateModal = true">
          <span class="action-btn-label">{{ t('dashboard.create_event') }}</span>
        </button>
        <button class="action-btn" :class="canActAsHost() ? 'secondary' : 'primary'" @click="showJoinModal = true">
          <span class="action-btn-label">{{ t('dashboard.join_event') }}</span>
        </button>
        <button v-if="isMobileClient" class="action-btn scan-btn secondary" @click="showQrScannerModal = true">
          <span class="material-icons" style="font-size: 18px;" aria-hidden="true">qr_code_scanner</span>
          <span class="action-btn-label">{{ t('dashboard.scan_to_join') }}</span>
        </button>
        <button v-if="canActAsHost()" class="action-btn secondary" @click="eventFileInputRef?.click()">
          <span class="material-icons" style="font-size: 18px;" aria-hidden="true">file_download</span>
          <span class="action-btn-label">{{ t('offline_sync.import_event_btn') }}</span>
        </button>
        <input
          ref="eventFileInputRef"
          type="file"
          accept=".event,.json"
          style="display: none;"
          @change="onEventFileSelected"
        />
      </div>

      <!-- Event List -->
      <MotionPresence mode="popLayout">
        <motion.div
          v-if="eventStore.loading && eventStore.events.length === 0"
          key="dash-loading"
          class="loading-msg"
          v-bind="BLUR_CROSSFADE"
        >{{ t('dashboard.loading') }}</motion.div>
        <motion.p
          v-else-if="eventStore.error && eventStore.events.length === 0"
          key="dash-error"
          class="error-msg"
          v-bind="BLUR_CROSSFADE"
        >{{ eventStore.error }}</motion.p>
        <motion.div
          v-else-if="eventStore.events.length === 0"
          key="dash-empty"
          class="empty-state"
          v-bind="BLUR_CROSSFADE"
        >
          <p>{{ t('dashboard.no_events') }}</p>
          <p v-if="!isDesktopHost()" class="mobile-tip">
            {{ isAndroidShell() ? t('dashboard.android_no_events_tip') : t('dashboard.mobile_no_events_tip') }}
          </p>
        </motion.div>
        <transition-group
          v-else
          key="dash-list"
          class="event-list"
          tag="div"
          appear
          :css="false"
          @before-enter="beforeEnter"
          @enter="enter"
          @before-appear="beforeEnter"
          @appear="enter"
        >
          <div
            v-for="(evt, index) in eventStore.events"
            :key="evt.id"
            :data-index="index"
            :data-event-id="evt.id"
            class="event-card"
            :class="{ 'slide-out-right': enteringEventId === evt.id }"
            :style="{ viewTransitionName: transitionState.sharedElementId === `event-card-${evt.id}` ? 'event-card-shell' : 'none' }"
            tabindex="0"
            @click="enterEvent(evt)"
            @keydown.enter.self="enterEvent(evt)"
          >
          <div class="event-info">
            <span class="event-name" :style="{ viewTransitionName: transitionState.sharedElementId === `event-card-${evt.id}` ? 'event-card-title' : 'none' }">{{ evt.name }}</span>
            <span class="event-meta">
              {{ t('event.code') }} <strong>{{ evt.inviteCode }}</strong>
              <span class="event-meta-sep">- {{ evt.hostId === userStore.userId ? t('event.host') : t('event.client') }}</span>
              <span v-if="evt.ftcEventCode" style="margin-left: 8px; color: var(--primary); font-weight: 500;">
                • FTC: {{ evt.ftcEventCode }}
              </span>
            </span>
          </div>
          <div class="event-card-actions">
            <button
              type="button"
              class="btn-card-qr"
              @click.stop="hapticLight(); openCardQr(evt)"
              :title="t('dashboard.view_qr_code')"
              :aria-label="t('dashboard.view_qr_code')"
            >
              <span class="material-icons" style="font-size: 18px;" aria-hidden="true">qr_code_2</span>
            </button>
            <button
              type="button"
              class="btn-card-delete"
              @click.stop="handleDeleteEvent(evt)"
              :title="t('dashboard.delete_event_title')"
              :aria-label="t('dashboard.delete_event_title')"
            >
              <span class="material-icons" style="font-size: 18px;" aria-hidden="true">delete_outline</span>
            </button>
            <span class="event-arrow material-icons" style="font-size: 20px;" aria-hidden="true">arrow_forward</span>
          </div>
        </div>
        </transition-group>
      </MotionPresence>
    </main>

    <!-- Create Event Modal -->
    <LiquidModal
      :open="showCreateModal"
      size="large"
      max-width="400px"
      :z-index="1100"
      padding="28px"
      border-radius="18px"
      aria-labelledby="create-event-modal-title"
      :teleport="true"
      :disable-teleport-in-test="true"
      @close="showCreateModal = false"
    >
      <div class="dashboard-modal-body">
        <h3 id="create-event-modal-title" data-bloom-item>{{ t('dashboard.modal_create_title') }}</h3>
        <div class="modal-field" data-bloom-item>
          <label for="create-event-name-input">{{ t('dashboard.modal_create_name') }}</label>
          <input
            id="create-event-name-input"
            v-model="newEventName"
            type="text"
            :placeholder="t('dashboard.modal_create_placeholder')"
            :disabled="creating"
            @keyup.enter="handleCreate"
          />
        </div>
        <div class="modal-actions" data-bloom-item>
          <button class="btn-cancel" @click="showCreateModal = false">{{ t('dashboard.btn_cancel') }}</button>
          <button class="btn-confirm" :disabled="creating || !newEventName.trim()" @click="handleCreate">
            {{ creating ? t('dashboard.btn_creating') : t('dashboard.btn_create') }}
          </button>
        </div>
      </div>
    </LiquidModal>

    <!-- Join Event Modal -->
    <LiquidModal
      :open="showJoinModal"
      size="large"
      max-width="400px"
      :z-index="1100"
      padding="28px"
      border-radius="18px"
      aria-labelledby="join-event-modal-title"
      :teleport="true"
      :disable-teleport-in-test="true"
      @close="showJoinModal = false"
    >
      <div class="dashboard-modal-body">
        <h3 id="join-event-modal-title" data-bloom-item>{{ t('dashboard.modal_join_title') }}</h3>
        <div class="modal-field" data-bloom-item>
          <label for="join-invite-code-input">{{ t('dashboard.modal_join_code') }}</label>
          <div class="join-input-group">
            <input
              id="join-invite-code-input"
              v-model="inviteCode"
              type="text"
              maxlength="12"
              :placeholder="t('dashboard.modal_join_placeholder')"
              :disabled="joining"
              :aria-invalid="liveInviteHint?.level === 'error' ? 'true' : 'false'"
              :aria-describedby="liveInviteHint ? 'join-invite-hint' : undefined"
              @input="onInviteInput"
              @blur="inviteInputBlurred = true"
              @keyup.enter="canSubmitJoinProbe && handleJoin()"
              style="text-transform: uppercase;"
            />
            <button v-if="isMobileClient" type="button" class="btn-scan-input" @click="hapticLight(); showQrScannerModal = true" :title="t('dashboard.scan_qr_btn')" :aria-label="t('dashboard.scan_qr_btn')">
              <span class="material-icons" aria-hidden="true">qr_code_scanner</span>
            </button>
          </div>
          <p v-if="liveInviteHint" id="join-invite-hint" class="join-inline-hint" :class="`is-${liveInviteHint.level}`">
            {{ liveInviteHint.text }}
          </p>
        </div>

        <div v-if="probeResult && probeResult.status === 'beacon_only'" class="join-probe-card is-warn">
          <div class="join-probe-title">{{ t('dashboard.probe_beacon_only_title') }}</div>
          <p class="join-probe-desc">
            {{ t('dashboard.probe_beacon_only_desc', { name: probeResult.discoveredName || probeResult.normalizedCode }) }}
          </p>
          <div class="join-probe-actions">
            <button type="button" class="btn-confirm" :disabled="joining" @click="handleConfirmBeaconJoin">
              {{ t('dashboard.probe_beacon_confirm_btn') }}
            </button>
          </div>
        </div>

        <div v-else-if="probeResult && probeResult.status === 'pin_mismatch'" class="join-probe-card is-error">
          <div class="join-probe-title">{{ t('dashboard.probe_pin_mismatch_title') }}</div>
          <p class="join-probe-desc">
            {{ t('dashboard.probe_pin_mismatch_desc', { name: probeResult.discoveredName || probeResult.normalizedCode }) }}
          </p>
        </div>

        <div v-else-if="probeResult && probeResult.status === 'not_found_online'" class="join-probe-card is-error">
          <div class="join-probe-title">{{ t('dashboard.probe_not_found_title', { code: probeResult.normalizedCode }) }}</div>
          <p class="join-probe-desc">{{ t('dashboard.probe_not_found_desc') }}</p>
          <button
            v-if="probeResult.canForceOfflineStub"
            type="button"
            class="btn-offline-stub-link"
            :disabled="joining"
            @click="handleForceOfflineStubJoin"
          >
            {{ t('dashboard.probe_force_offline_link') }}
          </button>
        </div>

        <div v-else-if="probeResult && probeResult.status === 'offline_unverified'" class="join-probe-card is-warn">
          <div class="join-probe-title">{{ t('dashboard.probe_offline_title') }}</div>
          <p class="join-probe-desc">{{ t('dashboard.probe_offline_desc') }}</p>
          <button
            v-if="probeResult.canForceOfflineStub"
            type="button"
            class="btn-offline-stub-link"
            :disabled="joining"
            @click="handleForceOfflineStubJoin"
          >
            {{ t('dashboard.probe_offline_confirm_btn') }}
          </button>
        </div>

        <div v-else-if="probeResult && probeResult.status === 'legacy_code'" class="join-probe-card is-warn">
          <div class="join-probe-title">{{ t('dashboard.probe_legacy_title') }}</div>
          <p class="join-probe-desc">{{ t('dashboard.probe_legacy_desc') }}</p>
        </div>

        <div class="modal-actions" data-bloom-item>
          <button class="btn-cancel" @click="showJoinModal = false">{{ t('dashboard.btn_cancel') }}</button>
          <button class="btn-confirm" :disabled="!canSubmitJoinProbe" @click="handleJoin">
            {{ joining ? t('dashboard.btn_probing') : t('dashboard.btn_join') }}
          </button>
        </div>
      </div>
    </LiquidModal>

    <!-- Rename User Modal -->
    <RenameModal v-model:visible="showRenameModal" />

    <!-- QR Scanner Modal -->
    <QrScannerModal v-model="showQrScannerModal" @scan="handleQrScanned" />

    <!-- Provide Event QR Modal for Mobile to Scan -->
    <MobileQrModal v-model="showEventQrModal" :invite-code="selectedQrInviteCode" />
  </div>
</template>

<style scoped src="./DashboardView.css"></style>

