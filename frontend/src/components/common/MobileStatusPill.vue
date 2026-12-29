<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useConnectionStore } from '@/stores/connection'
import { useEventStore } from '@/stores/events'
import { useToastStore } from '@/stores/toast'
import { useNearbyStore } from '@/stores/nearby'
import { canActAsHost } from '@/services/photoStorage'
import { hapticLight } from '@/utils/haptics'
import { androidBridge, isAndroidShell } from '@/utils/androidBridge'
import { isWebBluetoothAvailable } from '@/services/scoutingSync/webBluetoothInbox'
import { setMobileToastAnchor, clearMobileToastAnchor } from '@/utils/mobileToastAnchor'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  MODAL_BACKDROP,
  POPOVER_DROP
} from '@/utils/motion'
import { buildLiquidVtCloseFrames, buildLiquidVtOpenFrames } from '@/utils/liquidDetach'
import { animateVtPseudo, canUseViewTransition, runLocalViewTransition, VT_INSTANT_TRANSITION } from '@/utils/viewTransition'

const props = defineProps<{
  eventName?: string
  inviteCode?: string
  isHost?: boolean
}>()

const emit = defineEmits<{
  (e: 'openQr'): void
  (e: 'openNearField'): void
  (e: 'openBleDropoff'): void
}>()

const { t } = useI18n()
const connStore = useConnectionStore()
const eventStore = useEventStore()
const toastStore = useToastStore()
const nearbyStore = useNearbyStore()

const showAndroidNearby = computed(() => isAndroidShell())
const showWebBleDropoff = computed(() => !isAndroidShell() && isWebBluetoothAvailable())
const showNearbyPillBadge = computed(
  () =>
    showAndroidNearby.value &&
    (nearbyStore.isActive || nearbyStore.pendingPeers.length > 0)
)
const nearbyHudStatusText = computed(() => {
  if (nearbyStore.pendingPeers.length > 0) {
    return t('nearby.status_verifying', { count: nearbyStore.pendingPeers.length })
  }
  if (nearbyStore.connectedPeers.length > 0) {
    return t('nearby.status_connected', { count: nearbyStore.connectedPeers.length })
  }
  if (nearbyStore.isActive) return t('nearby.status_scanning')
  return t('nearby.status_idle')
})
const nearbyHudBtnLabel = computed(() => {
  if (nearbyStore.pendingPeers.length > 0) {
    return `${t('nearby.title')} · ${t('nearby.badge_verify')}`
  }
  if (nearbyStore.connectedPeers.length > 0) {
    return `${t('nearby.title')} · ${t('nearby.badge_connected', { count: nearbyStore.connectedPeers.length })}`
  }
  if (nearbyStore.isActive) {
    return `${t('nearby.title')} · ${t('nearby.status_scanning')}`
  }
  return t('nearby.hud_open_btn')
})

const effectiveIsHost = computed(() => canActAsHost() && Boolean(props.isHost ?? eventStore.isHost))
const isStandby = computed(() => canActAsHost() && connStore.isStandbyHost)
const isActiveHost = computed(() => effectiveIsHost.value && !isStandby.value)
const connectedScoutsCount = computed(() => connStore.connectedScouts.length)
const hasPendingSas = computed(() => connStore.pendingSasQueue.length > 0 && !connStore.isSasModalOpen)

const showHud = ref(false)
const liquidActive = ref(false)
// Why: Prevent an aborted/superseded HUD VT's onFinish from clearing liquidActive for a newer transition.
let hudTransitionEpoch = 0
const pillRef = ref<HTMLButtonElement | null>(null)
const hudRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)

function resolveEl(target: HTMLElement | { $el?: HTMLElement } | null): HTMLElement | null {
  if (!target) return null
  if (target instanceof HTMLElement) return target
  return target.$el instanceof HTMLElement ? target.$el : null
}

const statusStateClass = computed<'is-connected' | 'is-warning' | 'is-error'>(() => {
  if (connStore.isCongested) return 'is-warning'
  if (isActiveHost.value && connStore.status === 'waiting') return 'is-connected'
  switch (connStore.status) {
    case 'connected':
      return 'is-connected'
    case 'connecting':
    case 'waiting':
    case 'unstable':
    case 'degraded':
      return 'is-warning'
    case 'offline':
    case 'long_offline':
    default:
      return 'is-error'
  }
})

const statusLabel = computed(() => {
  if (connStore.isCongested) return t('connection.congested') || 'Congested'
  if (isActiveHost.value && connStore.status === 'waiting') {
    return t('connection.host_online') || 'Host Online'
  }
  switch (connStore.status) {
    case 'connected':
      return t('connection.connected') || 'Connected'
    case 'connecting':
    case 'waiting':
    case 'unstable':
    case 'degraded':
      return t('connection.connecting') || 'Connecting'
    case 'offline':
    case 'long_offline':
    default:
      return t('connection.offline') || 'Offline'
  }
})

const roleLabel = computed(() => {
  if (isStandby.value) return t('event.standby_role') || 'Standby Host'
  if (isActiveHost.value) return t('event.host')
  return t('event.client')
})

async function handleTakeoverHost() {
  hapticLight()
  try {
    await connStore.takeoverHost()
  } catch (e: any) {
    toastStore.showError(e?.message || t('event.takeover_failed'))
  }
}

function handleOpenQr() {
  hapticLight()
  void setHudOpen(false)
  emit('openQr')
}

function handleOpenSas() {
  hapticLight()
  void setHudOpen(false)
  connStore.openSasModal()
}

function handleOpenNearField() {
  hapticLight()
  void setHudOpen(false)
  emit('openNearField')
}

function handleOpenBleDropoff() {
  hapticLight()
  void setHudOpen(false)
  emit('openBleDropoff')
}

async function handleReconnect() {
  hapticLight()
  await connStore.reconnectNow()
}

const isVirtualTunnel = computed(() => {
  const info = connStore.transportInfo
  if (!info || info.type !== 'relay') return false
  return Boolean(
    info.isVirtualTunnel ||
    info.protocol === 'wss/tls' ||
    info.localCandidateType === 'virtual' ||
    info.label === 'ECDH Tunnel (TLS)'
  )
})

const transportIcon = computed(() => {
  if (!connStore.isConnected) {
    return connStore.status === 'connecting' ? 'sync' : 'link_off'
  }
  if (isVirtualTunnel.value) {
    return 'lock'
  }
  const type = connStore.transportInfo?.type
  switch (type) {
    case 'ipv6_p2p':
      return 'public'
    case 'lan_p2p':
      return 'router'
    case 'nat_p2p':
      return 'alt_route'
    case 'relay':
      return 'sync_alt'
    default:
      return 'link'
  }
})

const transportDisplayLabel = computed(() => {
  if (!connStore.isConnected) {
    if (connStore.status === 'connecting') {
      return t('connection.connecting') || '连接中...'
    }
    return t('connection.offline') || '已离线'
  }
  if (isVirtualTunnel.value) {
    return t('connection.transport_virtual_tunnel')
  }
  const type = connStore.transportInfo?.type
  if (!type || type === 'unknown') {
    return t('connection.transport_unknown') || 'P2P 通信'
  }
  switch (type) {
    case 'ipv6_p2p':
      return t('connection.transport_ipv6')
    case 'lan_p2p':
      return t('connection.transport_lan')
    case 'nat_p2p':
      return t('connection.transport_nat')
    case 'relay':
      return t('connection.transport_relay')
    default:
      return t('connection.transport_unknown')
  }
})

async function setHudOpen(nextOpen: boolean) {
  if (showHud.value === nextOpen) return
  if (!canUseViewTransition()) {
    showHud.value = nextOpen
    return
  }

  const oldEl = nextOpen ? pillRef.value : resolveEl(hudRef.value)
  const oldRect = oldEl ? oldEl.getBoundingClientRect() : null
  if (!oldRect || oldRect.width === 0) {
    showHud.value = nextOpen
    return
  }

  const epoch = ++hudTransitionEpoch
  liquidActive.value = true
  await runLocalViewTransition({
    type: 'liquid-expand',
    update: () => {
      // Why: MotionPresence defers DOM removal while v-if unmounts without patching :style,
      // so clear status-island from the outgoing popover synchronously before pillRef claims it.
      if (!nextOpen) {
        const closingHudEl = resolveEl(hudRef.value)
        if (closingHudEl) closingHudEl.style.viewTransitionName = 'none'
      }
      showHud.value = nextOpen
    },
    onReady: () => {
      if (epoch !== hudTransitionEpoch) return
      const newEl = nextOpen ? resolveEl(hudRef.value) : pillRef.value
      const newRect = newEl ? newEl.getBoundingClientRect() : null
      if (newRect && newRect.width > 0) {
        if (nextOpen) {
          animateVtPseudo(
            '::view-transition-group(status-island)',
            buildLiquidVtOpenFrames(oldRect, newRect, '999px', '16px'),
            { duration: 480, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
          )
          animateVtPseudo(
            '::view-transition-old(status-island)',
            [{ offset: 0, opacity: 1 }, { offset: 0.32, opacity: 0 }, { offset: 1, opacity: 0 }],
            { duration: 480, easing: 'linear' }
          )
          animateVtPseudo(
            '::view-transition-new(status-island)',
            [
              { offset: 0, opacity: 0 },
              { offset: 0.24, opacity: 0 },
              { offset: 0.78, opacity: 1 },
              { offset: 1, opacity: 1 }
            ],
            { duration: 480, easing: 'linear' }
          )
        } else {
          animateVtPseudo(
            '::view-transition-group(status-island)',
            buildLiquidVtCloseFrames(oldRect, newRect, '16px', '999px'),
            { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
          )
          animateVtPseudo(
            '::view-transition-old(status-island)',
            [{ offset: 0, opacity: 1 }, { offset: 0.54, opacity: 0.12 }, { offset: 1, opacity: 0 }],
            { duration: 340, easing: 'linear' }
          )
          animateVtPseudo(
            '::view-transition-new(status-island)',
            [{ offset: 0, opacity: 0 }, { offset: 0.48, opacity: 0.16 }, { offset: 1, opacity: 1 }],
            { duration: 340, easing: 'linear' }
          )
        }
      }
    },
    onFinish: () => {
      if (epoch === hudTransitionEpoch) {
        liquidActive.value = false
      }
    }
  })
}

function toggleHud() {
  hapticLight()
  void setHudOpen(!showHud.value)
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && showHud.value) {
    hapticLight()
    void setHudOpen(false)
  }
}

let pillResizeObserver: ResizeObserver | null = null
let removeInsetsListener: (() => void) | null = null

function updateToastAnchor() {
  const el = pillRef.value
  if (!el || typeof el.getBoundingClientRect !== 'function') return
  const rect = el.getBoundingClientRect()
  if (rect.bottom > 0) {
    setMobileToastAnchor('mobile-status-pill', rect.bottom, 20)
  }
}

onMounted(() => {
  updateToastAnchor()
  void nextTick(() => updateToastAnchor())
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown)
    window.addEventListener('resize', updateToastAnchor, { passive: true })
  }
  if (typeof ResizeObserver !== 'undefined' && pillRef.value) {
    pillResizeObserver = new ResizeObserver(() => updateToastAnchor())
    pillResizeObserver.observe(pillRef.value)
  }
  if (isAndroidShell()) {
    removeInsetsListener = androidBridge.on('system.insetsChanged', () => {
      void nextTick(() => updateToastAnchor())
    })
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown)
    window.removeEventListener('resize', updateToastAnchor)
  }
  pillResizeObserver?.disconnect()
  pillResizeObserver = null
  removeInsetsListener?.()
  removeInsetsListener = null
  clearMobileToastAnchor('mobile-status-pill')
})
</script>

<template>
  <div class="mobile-status-pill-wrap">
    <!-- Floating Minimal Pill (Height 28px) -->
    <button
      ref="pillRef"
      type="button"
      class="status-pill"
      :class="{ 'is-active': showHud }"
      :style="{ viewTransitionName: !showHud ? 'status-island' : 'none' }"
      :aria-expanded="showHud"
      aria-haspopup="dialog"
      @click="toggleHud"
      :title="statusLabel"
    >
      <span class="status-indicator-dot" :class="statusStateClass" aria-hidden="true"></span>
      <span class="pill-title">{{ inviteCode || 'SP27' }}</span>
      <span v-if="isStandby" class="pill-standby-badge">
        <span class="material-icons pill-role-icon" aria-hidden="true">sensors</span>
        <span>{{ t('event.standby_short') || 'STANDBY' }}</span>
      </span>
      <span v-else-if="isActiveHost" class="pill-host-badge">
        <span class="material-icons pill-role-icon" aria-hidden="true">dns</span>
        <span>{{ t('event.host_short') || 'HOST' }}</span>
        <span v-if="connectedScoutsCount > 0" class="pill-peer-count">· {{ connectedScoutsCount }}</span>
      </span>
      <span
        v-else-if="connStore.isConnected && connStore.transportInfo && connStore.transportInfo.type !== 'unknown'"
        class="pill-transport-badge"
        :class="[connStore.transportInfo.type, { 'virtual-tunnel': isVirtualTunnel }]"
      >
        <span class="material-icons pill-transport-icon" aria-hidden="true">{{ transportIcon }}</span>
        <span class="pill-transport-text">{{ transportDisplayLabel }}</span>
        <span
          v-if="connStore.transportInfo.rttMs !== null && connStore.transportInfo.rttMs !== undefined"
          class="pill-transport-rtt"
        >
          {{ connStore.transportInfo.rttMs }}ms
        </span>
      </span>
      <span
        v-if="showNearbyPillBadge"
        class="pill-nearby-badge"
        :class="{ 'is-warning': nearbyStore.pendingPeers.length > 0 }"
      >
        <span class="material-icons pill-role-icon" aria-hidden="true">sensors</span>
        <span v-if="nearbyStore.pendingPeers.length > 0" class="pill-peer-count">!</span>
        <span v-else-if="nearbyStore.connectedPeers.length > 0" class="pill-peer-count">· {{ nearbyStore.connectedPeers.length }}</span>
      </span>
      <span
        v-if="hasPendingSas"
        class="pill-sas-dot"
        :title="t('connection.sas_pending_badge', { count: connStore.pendingSasQueue.length })"
        aria-hidden="true"
      ></span>
      <span class="material-icons pill-arrow" :class="{ 'is-open': showHud }" aria-hidden="true">expand_more</span>
    </button>

    <!-- Quick HUD Popover Dialog -->
    <Teleport to="body">
      <MotionPresence>
        <motion.div
          v-if="showHud"
          :initial="MODAL_BACKDROP.initial"
          :animate="MODAL_BACKDROP.animate"
          :exit="MODAL_BACKDROP.exit"
          :transition="MODAL_BACKDROP.transition"
          class="hud-backdrop"
          @click="setHudOpen(false)"
        />
      </MotionPresence>

      <MotionPresence>
        <motion.div
          v-if="showHud"
          ref="hudRef"
          :initial="liquidActive ? false : { opacity: 0, x: '-50%', y: POPOVER_DROP.initial.y, scale: POPOVER_DROP.initial.scale, clipPath: POPOVER_DROP.initial.clipPath }"
          :animate="liquidActive ? { opacity: 1, x: '-50%', y: 0, scale: 1 } : { ...POPOVER_DROP.animate, x: '-50%' }"
          :exit="liquidActive ? undefined : { opacity: 0, x: '-50%', y: POPOVER_DROP.exit.y, scale: POPOVER_DROP.exit.scale, clipPath: POPOVER_DROP.exit.clipPath, transition: POPOVER_DROP.exit.transition }"
          :transition="liquidActive ? VT_INSTANT_TRANSITION : POPOVER_DROP.transition"
          :style="{ viewTransitionName: showHud ? 'status-island' : 'none', transformOrigin: 'top center' }"
          class="hud-popover"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-hud-title"
        >
          <div class="hud-header">
            <div class="hud-header-left">
              <span class="status-indicator-dot" :class="statusStateClass" aria-hidden="true"></span>
              <span id="mobile-hud-title" class="hud-title">{{ eventName || 'ScoutingPro 27' }}</span>
            </div>
            <button
              type="button"
              class="btn-close-hud"
              :aria-label="t('common.close') || 'Close'"
              @click="setHudOpen(false)"
            >
              <span class="material-icons" style="font-size: 20px;" aria-hidden="true">close</span>
            </button>
          </div>

          <div class="hud-body">
            <div v-if="connStore.isCongested" class="hud-congestion-alert" role="status">
              <span class="material-icons" style="font-size: 18px;" aria-hidden="true">warning</span>
              <span>{{ t('connection.congested_banner') || t('connection.congested') }}</span>
            </div>
            <div class="hud-item">
              <span class="hud-label">{{ t('event.code') }}</span>
              <span class="hud-value hud-code">{{ inviteCode }}</span>
            </div>
            <div class="hud-item">
              <span class="hud-label">{{ t('connection.status') }}</span>
              <span class="hud-value hud-status-value" :class="statusStateClass">{{ statusLabel }} (WebRTC P2P)</span>
            </div>
            <div v-if="isActiveHost" class="hud-item">
              <span class="hud-label">{{ t('event.connected_scouts_label') }}</span>
              <span class="hud-value hud-peer-count">{{ t('event.connected_scouts_count', { count: connectedScoutsCount }) }}</span>
            </div>
            <div v-else class="hud-item hud-transport-item">
              <span class="hud-label">{{ t('connection.transport_type') }}</span>
              <span class="hud-value hud-transport">
                <span class="material-icons hud-transport-icon" :class="{ spinning: connStore.status === 'connecting' }" aria-hidden="true">{{ transportIcon }}</span>
                <span class="hud-transport-label">{{ transportDisplayLabel }}</span>
                <span v-if="connStore.isConnected && connStore.transportInfo?.rttMs !== null && connStore.transportInfo?.rttMs !== undefined" class="hud-rtt">
                  ({{ connStore.transportInfo.rttMs }}ms)
                </span>
              </span>
            </div>
            <div class="hud-item">
              <span class="hud-label">{{ t('event.role') }}</span>
              <span class="hud-value" :class="{ 'is-host-role': isActiveHost, 'is-standby-role': isStandby }">{{ roleLabel }}</span>
            </div>
            <div v-if="showAndroidNearby && nearbyStore.isActive" class="hud-item">
              <span class="hud-label">{{ t('nearby.title') }}</span>
              <span
                class="hud-value"
                :class="{
                  'is-host-role': nearbyStore.connectedPeers.length > 0,
                  'is-standby-role': nearbyStore.pendingPeers.length > 0
                }"
              >{{ nearbyHudStatusText }}</span>
            </div>

            <div v-if="isStandby" class="hud-standby-card">
              <div class="hud-standby-text">{{ t('event.standby_banner_desc') }}</div>
              <button
                type="button"
                class="btn-hud-action btn-hud-takeover"
                :disabled="connStore.isTakingOver"
                @click="handleTakeoverHost"
              >
                <span class="material-icons" style="font-size: 18px;" aria-hidden="true">offline_bolt</span>
                <span>{{ connStore.isTakingOver ? t('event.taking_over') : t('event.takeover_as_host') }}</span>
              </button>
            </div>

            <div v-if="isActiveHost || hasPendingSas || connStore.isOffline || connStore.isLongOffline || showAndroidNearby || showWebBleDropoff" class="hud-actions">
              <button
                v-if="showAndroidNearby"
                type="button"
                class="btn-hud-action btn-hud-nearby"
                :class="{ 'is-warning': nearbyStore.pendingPeers.length > 0, 'is-active': nearbyStore.isActive }"
                @click="handleOpenNearField"
              >
                <span class="material-icons" style="font-size: 18px;" aria-hidden="true">wifi_tethering</span>
                <span>{{ nearbyHudBtnLabel }}</span>
              </button>
              <button
                v-else-if="showWebBleDropoff"
                type="button"
                class="btn-hud-action btn-hud-nearby btn-hud-ble-dropoff"
                @click="handleOpenBleDropoff"
              >
                <span class="material-icons" style="font-size: 18px;" aria-hidden="true">bluetooth</span>
                <span>{{ t('ble_dropoff.title') }}</span>
              </button>
              <button
                v-if="isActiveHost"
                type="button"
                class="btn-hud-action btn-hud-qr"
                @click="handleOpenQr"
              >
                <span class="material-icons" style="font-size: 18px;" aria-hidden="true">qr_code_2</span>
                <span>{{ t('event.mobile_qr_btn') }}</span>
              </button>
              <button
                v-if="hasPendingSas"
                type="button"
                class="btn-hud-action btn-hud-sas"
                @click="handleOpenSas"
              >
                <span class="material-icons" style="font-size: 18px;" aria-hidden="true">shield</span>
                <span>{{ t('connection.sas_pending_badge', { count: connStore.pendingSasQueue.length }) }}</span>
              </button>
              <button
                v-if="connStore.isOffline || connStore.isLongOffline"
                type="button"
                class="btn-hud-action btn-hud-reconnect"
                :disabled="connStore.isReconnecting"
                @click="handleReconnect"
              >
                <span class="material-icons" :class="{ spinning: connStore.isReconnecting }" style="font-size: 18px;" aria-hidden="true">
                  {{ connStore.isReconnecting ? 'sync' : 'refresh' }}
                </span>
                <span>{{ t('connection.reconnect_now') }}</span>
              </button>
            </div>
          </div>
        </motion.div>
      </MotionPresence>
    </Teleport>
  </div>
</template>

<style scoped>
.mobile-status-pill-wrap {
  position: fixed;
  top: calc(var(--sat, env(safe-area-inset-top, 0px)) + 8px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 99;
  pointer-events: auto;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  max-width: calc(100vw - 24px - var(--sal, 0px) - var(--sar, 0px));
  padding: 6px 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 9999px;
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--shadow-2);
  transition: transform var(--motion-duration-moderate) var(--motion-ease-out), border-color var(--motion-duration-moderate) var(--motion-ease-out), background-color var(--motion-duration-moderate) var(--motion-ease-out);
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.pill-transport-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  min-width: 0;
  max-width: 170px;
  overflow: hidden;
}

.pill-transport-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pill-transport-icon {
  font-size: 13px;
  flex-shrink: 0;
}

.pill-transport-rtt {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  opacity: 0.9;
  flex-shrink: 0;
}

.pill-transport-badge.ipv6_p2p {
  background: var(--status-info-bg);
  color: var(--status-info);
  border: 1px solid var(--status-info-border);
}

.pill-transport-badge.lan_p2p {
  background: var(--blue-900);
  color: var(--blue-400);
  border: 1px solid var(--blue-700);
}

.pill-transport-badge.nat_p2p {
  background: var(--status-success-bg);
  color: var(--status-success);
  border: 1px solid var(--status-success-border);
}

.pill-transport-badge.relay {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border: 1px solid var(--status-warning-border);
}

.pill-transport-badge.relay.virtual-tunnel {
  background: color-mix(in srgb, var(--status-info-bg) 70%, var(--status-success-bg));
  color: color-mix(in srgb, var(--status-info) 65%, var(--status-success));
  border: 1px solid color-mix(in srgb, var(--status-info-border) 65%, var(--status-success-border));
}

.status-pill:active,
.status-pill.is-active {
  transform: scale(0.96);
  border-color: color-mix(in srgb, var(--primary) 45%, transparent);
}

.status-indicator-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.status-indicator-dot.is-warning,
.status-indicator-dot.is-error {
  animation: pill-pulse 2.4s ease-in-out infinite;
}

.status-indicator-dot.is-connected {
  background-color: var(--status-success);
  box-shadow: none;
}

.status-indicator-dot.is-warning {
  background-color: var(--status-warning);
  box-shadow: none;
}

.status-indicator-dot.is-error {
  background-color: var(--status-error);
  box-shadow: none;
}

@keyframes pill-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.65; transform: scale(0.9); }
}

.pill-title {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.5px;
}

.pill-arrow {
  font-size: 14px;
  color: var(--text-muted);
  transition: transform var(--motion-duration-moderate) var(--motion-ease-out);
  margin-left: -2px;
}

.pill-arrow.is-open {
  transform: rotate(180deg);
}

/* HUD Modal / Dropdown */
.hud-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 72%, transparent);
  z-index: 1000;
}

.hud-popover {
  position: fixed;
  top: calc(var(--sat, env(safe-area-inset-top, 0px)) + var(--mobile-pill-clearance, 58px));
  left: 50%;
  width: min(360px, calc(100vw - 24px - var(--sal, 0px) - var(--sar, 0px)));
  max-height: calc(100dvh - var(--sat, 0px) - var(--sab, 0px) - 76px);
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: var(--shadow-3);
  z-index: 1001;
  color: var(--foreground);
}

.hud-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.hud-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.hud-title {
  font-weight: 700;
  font-size: 16px;
}

.btn-close-hud {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  min-width: 44px;
  min-height: 44px;
  margin: -8px -8px -8px 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), background-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .btn-close-hud:hover {
    color: var(--foreground);
    background: var(--surface-hover);
  }
}

.btn-close-hud:active {
  transform: scale(0.94);
  background: var(--surface-hover);
}

.hud-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 12px;
  font-size: 15px;
}

.hud-congestion-alert {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 13px;
  font-weight: 600;
}

.hud-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.hud-label {
  color: var(--muted-foreground);
}

.hud-value {
  font-weight: 500;
}

.hud-status-value.is-connected {
  color: var(--status-success);
}

.hud-status-value.is-warning {
  color: var(--status-warning);
}

.hud-status-value.is-error {
  color: var(--status-error);
}

.hud-transport {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.hud-transport-icon {
  font-size: 16px;
  color: var(--primary);
}

.hud-transport-icon.spinning {
  animation: hud-spin 1.5s linear infinite;
}

@keyframes hud-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.hud-rtt {
  font-size: 12px;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  margin-left: 2px;
}

.hud-code {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  background: var(--surface-recessed);
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--border);
  color: var(--primary);
}

.pill-host-badge,
.pill-standby-badge,
.pill-nearby-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  flex-shrink: 0;
}

.pill-nearby-badge {
  background: var(--status-info-bg);
  color: var(--status-info);
  border: 1px solid var(--status-info-border);
}

.pill-nearby-badge.is-warning {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border: 1px solid var(--status-warning-border);
}

.pill-host-badge {
  background: var(--status-success-bg);
  color: var(--primary);
  border: 1px solid var(--status-success-border);
}

.pill-standby-badge {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border: 1px solid var(--status-warning-border);
}

.pill-role-icon {
  font-size: 13px;
  flex-shrink: 0;
}

.pill-peer-count {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.pill-sas-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--status-warning);
  flex-shrink: 0;
}

.hud-peer-count {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  color: var(--foreground);
}

.hud-value.is-host-role {
  color: var(--primary);
  font-weight: 700;
}

.hud-value.is-standby-role {
  color: var(--status-warning);
  font-weight: 700;
}

.hud-standby-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
}

.hud-standby-text {
  font-size: 13px;
  line-height: 1.45;
  color: var(--foreground);
}

.hud-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
}

.btn-hud-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: 10px;
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--border);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out),
              background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-hud-action:active:not(:disabled) {
  transform: scale(0.97);
}

.btn-hud-action:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-hud-qr {
  background: var(--status-success-bg);
  border-color: var(--status-success-border);
  color: var(--primary);
}

.btn-hud-nearby {
  background: var(--surface-recessed);
  border-color: var(--border-strong);
  color: var(--foreground);
}

.btn-hud-nearby.is-active {
  background: var(--status-info-bg);
  border-color: var(--status-info-border);
  color: var(--status-info);
}

.btn-hud-nearby.is-warning {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.btn-hud-takeover {
  background: var(--status-warning);
  border-color: var(--status-warning);
  color: var(--on-primary);
}

.btn-hud-sas {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.btn-hud-reconnect {
  background: var(--surface-recessed);
  border-color: var(--border-strong);
  color: var(--foreground);
}

.btn-hud-action .spinning {
  animation: hud-spin 1.5s linear infinite;
}

/* HUD backdrop & popover spring transitions handled by MotionPresence */
</style>
