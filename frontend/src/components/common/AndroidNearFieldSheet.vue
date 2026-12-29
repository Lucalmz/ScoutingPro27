<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { MODAL_BACKDROP, SHEET_BOTTOM } from '@/utils/motion'
import { useNearbyStore, isLanHostActiveFromState } from '@/stores/nearby'
import { useUserStore } from '@/stores/user'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { androidBridge, isAndroidShell, type NearFieldMode } from '@/utils/androidBridge'
import { getOrCreateDeviceIdentity } from '@/utils/identityStore'
import { hapticLight, hapticSelection } from '@/utils/haptics'

const props = defineProps<{
  visible: boolean
  eventId: string
  eventName?: string
  inviteCode?: string
  eventHostId?: string
  isHost?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const { t } = useI18n()
const nearbyStore = useNearbyStore()
const userStore = useUserStore()
const recordStore = useRecordStore()
const connStore = useConnectionStore()

const isToggling = ref(false)

const isLanConnected = computed(() =>
  isLanHostActiveFromState(connStore.status, connStore.transportInfo?.type)
)

const statusBadgeText = computed(() => {
  if (nearbyStore.status === 'starting') return t('nearby.status_starting')
  if (nearbyStore.pendingPeers.length > 0) {
    return t('nearby.status_verifying', { count: nearbyStore.pendingPeers.length })
  }
  if (nearbyStore.connectedPeers.length > 0) {
    return t('nearby.status_connected', { count: nearbyStore.connectedPeers.length })
  }
  if (nearbyStore.isActive) return t('nearby.status_scanning')
  return t('nearby.status_idle')
})

const statusBadgeClass = computed(() => {
  if (nearbyStore.pendingPeers.length > 0) return 'is-warning'
  if (nearbyStore.connectedPeers.length > 0) return 'is-connected'
  if (nearbyStore.isActive || nearbyStore.status === 'starting') return 'is-scanning'
  return 'is-idle'
})

const activeEngineLabel = computed(() => {
  if (nearbyStore.engineId === 'google_nearby') return t('nearby.engine_google')
  if (nearbyStore.engineId === 'aosp_wifi_direct_ble') return t('nearby.engine_aosp')
  if (nearbyStore.mode === 'aosp_compat') return t('nearby.engine_aosp')
  if (nearbyStore.systemInfo?.flavor === 'foss' || nearbyStore.systemInfo?.gmsAvailable === false) {
    return t('nearby.engine_aosp')
  }
  return t('nearby.engine_auto_label')
})

const activePolicyLabel = computed(() => {
  const effectivePolicy =
    nearbyStore.policy ?? (isLanConnected.value ? 'non_disruptive' : 'balanced')
  return effectivePolicy === 'non_disruptive'
    ? t('nearby.policy_non_disruptive')
    : t('nearby.policy_balanced')
})

const outboundSummary = computed(() => {
  const eventRecords = recordStore.records.filter((r) => r.eventId === props.eventId)
  const recordCount = props.isHost
    ? eventRecords.length
    : eventRecords.filter((r) => r.scoutId === userStore.userId).length
  const tagCount = props.isHost
    ? recordStore.teamTags.filter((tg) => !tg.eventId || tg.eventId === props.eventId).length
    : 0
  return { recordCount, tagCount }
})

const transferProgressRatio = computed(() => {
  const tx = nearbyStore.activeTransfer
  if (!tx || tx.totalBytes <= 0) return 0
  return Math.max(0, Math.min(1, tx.bytesTransferred / tx.totalBytes))
})

const transferProgressPct = computed(() => Math.round(transferProgressRatio.value * 100))

const visibleActivityLog = computed(() => nearbyStore.activityLog.slice(0, 5))

const showReadinessBanner = computed(
  () =>
    !nearbyStore.hasNearbyPermissions ||
    nearbyStore.isBluetoothDisabled ||
    nearbyStore.isWifiDisabled ||
    nearbyStore.needsLocationToggle ||
    Boolean(nearbyStore.radioWarning) ||
    Boolean(nearbyStore.lastError)
)

const oemPermissionPath = computed(() =>
  t(`nearby.oem_perm_path_${nearbyStore.oemGuidanceKey}`)
)

const isBleTransferBusy = computed(() =>
  Boolean(
    nearbyStore.bleInboxTransfer &&
      ['connecting', 'sas', 'progress'].includes(nearbyStore.bleInboxTransfer.state)
  )
)

const bleTransferRatio = computed(() => {
  const tx = nearbyStore.bleInboxTransfer
  if (!tx || tx.totalBytes <= 0) return 0
  return Math.max(0, Math.min(1, tx.bytesTransferred / tx.totalBytes))
})

const bleTransferPct = computed(() => Math.round(bleTransferRatio.value * 100))

const bleTransferStateLabel = computed(() => {
  const tx = nearbyStore.bleInboxTransfer
  if (!tx) return ''
  switch (tx.state) {
    case 'connecting':
      return t('nearby.ble_inbox_state_connecting')
    case 'sas':
      return t('nearby.ble_inbox_state_sas')
    case 'progress':
      return t('nearby.ble_inbox_state_progress')
    case 'rejected':
      return tx.message || t('nearby.ble_inbox_state_rejected')
    default:
      return tx.message || tx.state
  }
})

const isFossNoGms = computed(
  () =>
    nearbyStore.systemInfo?.flavor === 'foss' ||
    nearbyStore.systemInfo?.hasGmsNearby === false ||
    nearbyStore.systemInfo?.gmsAvailable === false
)

function closeSheet() {
  hapticLight()
  emit('update:visible', false)
}

async function resolveDeviceId(): Promise<string> {
  try {
    const id = await getOrCreateDeviceIdentity()
    return id.deviceId || userStore.userId || 'sp27-device'
  } catch {
    return userStore.userId || 'sp27-device'
  }
}

async function handleToggleRadio() {
  if (isToggling.value) return
  isToggling.value = true
  try {
    if (nearbyStore.isActive || nearbyStore.status === 'starting') {
      await nearbyStore.stop()
    } else {
      const deviceId = await resolveDeviceId()
      await nearbyStore.start({
        eventId: props.eventId,
        inviteCode: props.inviteCode || '',
        eventName: props.eventName || 'EVENT',
        eventHostId: props.eventHostId,
        deviceId,
        username: userStore.username || 'Scout',
        isHost: Boolean(props.isHost),
        isLanHostConnected: isLanConnected.value
      })
    }
  } finally {
    isToggling.value = false
  }
}

async function handleSelectMode(nextMode: NearFieldMode) {
  if (nearbyStore.mode === nextMode) return
  hapticSelection()
  await nearbyStore.setMode(nextMode, isLanConnected.value)
}

async function handleGrantPermissions() {
  hapticLight()
  await nearbyStore.requestPermissions()
}

async function handleOpenSettingsTarget(
  target: 'app_details' | 'app_permissions' | 'bluetooth' | 'wifi' | 'location'
) {
  hapticLight()
  await nearbyStore.openSettingsTarget(target)
}

async function handleAcceptPeer(endpointId: string) {
  await nearbyStore.acceptPeer(endpointId)
}

async function handleRejectPeer(endpointId: string) {
  await nearbyStore.rejectPeer(endpointId)
}

async function handleSendAll() {
  await nearbyStore.sendCurrentEventPackage()
}

async function handleSendToPeer(endpointId: string) {
  await nearbyStore.sendCurrentEventPackage(endpointId)
}

async function handleToggleBleInboxScan() {
  hapticLight()
  if (nearbyStore.bleInboxScanning) {
    await nearbyStore.stopBleInboxScan()
  } else {
    await nearbyStore.startBleInboxScan()
  }
}

async function handlePushToBleInbox(address: string) {
  hapticLight()
  await nearbyStore.sendCurrentEventToBleInbox(address, props.inviteCode)
}

function formatPeerEngine(engineId: string): string {
  return engineId === 'google_nearby'
    ? t('nearby.engine_google_short')
    : t('nearby.engine_aosp_short')
}

function formatActivityTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.visible) {
    closeSheet()
  }
}

watch(
  () => props.visible,
  (isOpen) => {
    nearbyStore.sheetOpen = isOpen
    if (isOpen && isAndroidShell()) {
      void nearbyStore.refreshEnvironment()
    }
  },
  { immediate: true }
)

let lifecycleUnsub: (() => void) | null = null

function onVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden && props.visible && isAndroidShell()) {
    void nearbyStore.refreshEnvironment()
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (isAndroidShell()) {
    // 用户从系统设置开启权限/蓝牙/定位后切回 App，自动复检状态并收起提示横幅。
    lifecycleUnsub = androidBridge.on<{ state?: string }>('system.lifecycle', (ev) => {
      if (ev?.state === 'resumed' && props.visible) {
        void nearbyStore.refreshEnvironment()
      }
    })
  }
})

onBeforeUnmount(() => {
  nearbyStore.sheetOpen = false
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
  lifecycleUnsub?.()
  lifecycleUnsub = null
})
</script>

<template>
  <Teleport to="body">
    <MotionPresence>
      <motion.div
        v-if="visible"
        :initial="MODAL_BACKDROP.initial"
        :animate="MODAL_BACKDROP.animate"
        :exit="MODAL_BACKDROP.exit"
        :transition="MODAL_BACKDROP.transition"
        class="near-field-backdrop"
        @click="closeSheet"
      />
    </MotionPresence>

    <MotionPresence>
      <motion.div
        v-if="visible"
        :initial="SHEET_BOTTOM.initial"
        :animate="SHEET_BOTTOM.animate"
        :exit="SHEET_BOTTOM.exit"
        :transition="SHEET_BOTTOM.transition"
        class="near-field-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="near-field-sheet-title"
      >
        <div class="nf-surface">
          <!-- Zone 1: Sticky Sheet Header -->
          <header class="nf-header">
            <div class="nf-handle" aria-hidden="true"></div>
            <div class="nf-header-row">
              <div class="nf-title-group">
                <span class="material-icons nf-title-icon" aria-hidden="true">wifi_tethering</span>
                <div class="nf-title-copy">
                  <h2 id="near-field-sheet-title" class="nf-title">{{ t('nearby.title') }}</h2>
                  <span class="nf-status-pill" :class="statusBadgeClass">
                    <span class="nf-status-dot" aria-hidden="true"></span>
                    <span>{{ statusBadgeText }}</span>
                  </span>
                </div>
              </div>
              <button
                type="button"
                class="nf-close-btn"
                :aria-label="t('common.close')"
                @click="closeSheet"
              >
                <span class="material-icons" aria-hidden="true">close</span>
              </button>
            </div>
          </header>

          <!-- Scrollable Content -->
          <div class="nf-scroll-body">
            <!-- Zone 2: Radio Control & Engine Card -->
            <section class="nf-card">
              <p class="nf-subtitle">{{ t('nearby.subtitle') }}</p>

              <div class="nf-meta-chips">
                <span class="nf-chip nf-chip-code">
                  <span class="material-icons nf-chip-icon" aria-hidden="true">tag</span>
                  <span>{{ inviteCode || 'SP27' }}</span>
                </span>
                <span class="nf-chip">
                  <span class="material-icons nf-chip-icon" aria-hidden="true">memory</span>
                  <span>{{ activeEngineLabel }}</span>
                </span>
                <span class="nf-chip" :class="{ 'nf-chip-info': isLanConnected }">
                  <span class="material-icons nf-chip-icon" aria-hidden="true">
                    {{ isLanConnected ? 'wifi_protected_setup' : 'sensors' }}
                  </span>
                  <span>{{ activePolicyLabel }}</span>
                </span>
                <span v-if="nearbyStore.bleInboxRunning" class="nf-chip nf-chip-ble-inbox">
                  <span class="material-icons nf-chip-icon" aria-hidden="true">bluetooth</span>
                  <span>{{ t('nearby.ble_inbox_active_badge') }}</span>
                </span>
              </div>

              <!-- Engine Mode Segmented Toggle -->
              <div class="nf-segmented" role="group" :aria-label="t('nearby.mode_label')">
                <button
                  type="button"
                  class="nf-seg-btn"
                  :class="{ 'is-active': nearbyStore.mode === 'auto' }"
                  :aria-pressed="nearbyStore.mode === 'auto'"
                  @click="handleSelectMode('auto')"
                >
                  <span>{{ t('nearby.mode_auto') }}</span>
                </button>
                <button
                  type="button"
                  class="nf-seg-btn"
                  :class="{ 'is-active': nearbyStore.mode === 'aosp_compat' }"
                  :aria-pressed="nearbyStore.mode === 'aosp_compat'"
                  @click="handleSelectMode('aosp_compat')"
                >
                  <span>{{ t('nearby.mode_aosp') }}</span>
                </button>
              </div>
              <p v-if="isFossNoGms" class="nf-inline-hint">
                <span class="material-icons nf-hint-icon" aria-hidden="true">info</span>
                <span>{{ t('nearby.foss_notice') }}</span>
              </p>

              <!-- Conditional Permission / Radio Readiness Banner -->
              <div
                v-if="showReadinessBanner"
                class="nf-alert-banner"
                :class="{
                  'is-error': !nearbyStore.hasNearbyPermissions || Boolean(nearbyStore.lastError),
                  'is-warning': nearbyStore.hasNearbyPermissions && !nearbyStore.lastError
                }"
                role="alert"
              >
                <div class="nf-alert-text">
                  <span class="material-icons nf-alert-icon" aria-hidden="true">
                    {{ !nearbyStore.hasNearbyPermissions || nearbyStore.lastError ? 'error_outline' : 'bluetooth_disabled' }}
                  </span>
                  <div class="nf-alert-copy">
                    <template v-if="!nearbyStore.hasNearbyPermissions">
                      <div>
                        {{
                          nearbyStore.permissionPermanentlyDenied
                            ? t('nearby.permissions_permanent_banner')
                            : t('nearby.permissions_banner')
                        }}
                      </div>
                      <div class="nf-oem-path">{{ oemPermissionPath }}</div>
                    </template>
                    <div v-if="nearbyStore.isBluetoothDisabled">
                      {{ t('nearby.warn_bluetooth_disabled') }}
                    </div>
                    <div v-if="nearbyStore.isWifiDisabled">
                      {{ t('nearby.warn_wifi_disabled') }}
                    </div>
                    <div v-if="nearbyStore.needsLocationToggle">
                      {{ t('nearby.warn_location_disabled') }}
                    </div>
                    <div v-if="nearbyStore.hasNearbyPermissions && nearbyStore.lastError">
                      {{ nearbyStore.lastError.message }}
                    </div>
                    <div
                      v-else-if="
                        nearbyStore.hasNearbyPermissions &&
                        !nearbyStore.isBluetoothDisabled &&
                        !nearbyStore.isWifiDisabled &&
                        !nearbyStore.needsLocationToggle &&
                        nearbyStore.radioWarning
                      "
                    >
                      {{ nearbyStore.radioWarning }}
                    </div>
                  </div>
                </div>
                <div
                  v-if="
                    !nearbyStore.hasNearbyPermissions ||
                    nearbyStore.isBluetoothDisabled ||
                    nearbyStore.isWifiDisabled ||
                    nearbyStore.needsLocationToggle ||
                    nearbyStore.lastError
                  "
                  class="nf-alert-actions"
                >
                  <button
                    v-if="!nearbyStore.hasNearbyPermissions"
                    type="button"
                    class="nf-btn-secondary nf-btn-sm"
                    :disabled="nearbyStore.isRequestingPermissions"
                    @click="handleGrantPermissions"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">verified_user</span>
                    <span>{{ t('nearby.btn_grant_permissions') }}</span>
                  </button>
                  <button
                    v-if="!nearbyStore.hasNearbyPermissions || nearbyStore.lastError"
                    type="button"
                    class="nf-btn-ghost nf-btn-sm nf-btn-open-app-settings"
                    @click="handleOpenSettingsTarget('app_details')"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">settings</span>
                    <span>{{ t('nearby.btn_open_settings') }}</span>
                  </button>
                  <button
                    v-if="nearbyStore.isBluetoothDisabled"
                    type="button"
                    class="nf-btn-secondary nf-btn-sm nf-btn-open-bt-settings"
                    @click="handleOpenSettingsTarget('bluetooth')"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">bluetooth</span>
                    <span>{{ t('nearby.btn_open_bluetooth_settings') }}</span>
                  </button>
                  <button
                    v-if="nearbyStore.isWifiDisabled"
                    type="button"
                    class="nf-btn-secondary nf-btn-sm nf-btn-open-wifi-settings"
                    @click="handleOpenSettingsTarget('wifi')"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">wifi</span>
                    <span>{{ t('nearby.btn_open_wifi_settings') }}</span>
                  </button>
                  <button
                    v-if="nearbyStore.needsLocationToggle"
                    type="button"
                    class="nf-btn-secondary nf-btn-sm nf-btn-open-location-settings"
                    @click="handleOpenSettingsTarget('location')"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">location_on</span>
                    <span>{{ t('nearby.btn_open_location_settings') }}</span>
                  </button>
                </div>
              </div>

              <!-- Primary Radio Toggle CTA -->
              <button
                type="button"
                class="nf-btn-primary-toggle"
                :class="{ 'is-active': nearbyStore.isActive }"
                :disabled="isToggling || nearbyStore.status === 'starting'"
                @click="handleToggleRadio"
              >
                <span
                  class="material-icons"
                  :class="{ 'nf-spinning': nearbyStore.status === 'starting' }"
                  aria-hidden="true"
                >
                  {{
                    nearbyStore.status === 'starting'
                      ? 'sync'
                      : nearbyStore.isActive
                        ? 'portable_wifi_off'
                        : 'wifi_tethering'
                  }}
                </span>
                <span>
                  {{
                    nearbyStore.status === 'starting'
                      ? t('nearby.status_starting')
                      : nearbyStore.isActive
                        ? t('nearby.btn_stop')
                        : t('nearby.btn_start')
                  }}
                </span>
              </button>
              <p v-if="nearbyStore.isActive" class="nf-idle-note">
                {{ t('nearby.idle_auto_stop_hint') }}
              </p>
            </section>

            <!-- Zone 3: Pending 4-Digit SAS Verification Cards -->
            <section
              v-if="nearbyStore.pendingPeers.length > 0"
              class="nf-section"
              aria-label="SAS Verification"
            >
              <div class="nf-section-title is-warning">
                <span class="material-icons nf-section-icon" aria-hidden="true">shield</span>
                <span>{{ t('nearby.section_pending_sas', { count: nearbyStore.pendingPeers.length }) }}</span>
              </div>

              <div
                v-for="peer in nearbyStore.pendingPeers"
                :key="peer.endpointId"
                class="nf-sas-card"
              >
                <div class="nf-sas-top">
                  <div class="nf-peer-meta">
                    <span class="nf-peer-name">{{ peer.displayName }}</span>
                    <span class="nf-peer-engine">{{ formatPeerEngine(peer.engineId) }}</span>
                  </div>
                  <span class="nf-sas-badge">{{ t('nearby.sas_verify_badge') }}</span>
                </div>
                <p class="nf-sas-prompt">{{ t('nearby.sas_prompt') }}</p>
                <div class="nf-sas-digits" :aria-label="peer.authDigits || ''">
                  <span
                    v-for="(ch, idx) in Array.from(peer.authDigits || '----')"
                    :key="`${peer.endpointId}-${idx}`"
                    class="nf-sas-digit-cell"
                  >{{ ch }}</span>
                </div>
                <div class="nf-sas-actions">
                  <button
                    type="button"
                    class="nf-btn-reject"
                    @click="handleRejectPeer(peer.endpointId)"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">block</span>
                    <span>{{ t('nearby.btn_reject') }}</span>
                  </button>
                  <button
                    type="button"
                    class="nf-btn-accept"
                    @click="handleAcceptPeer(peer.endpointId)"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">check</span>
                    <span>{{ t('nearby.btn_accept') }}</span>
                  </button>
                </div>
              </div>
            </section>

            <!-- Zone 4: Connected & Discovered Peers -->
            <section v-if="nearbyStore.connectedPeers.length > 0" class="nf-section">
              <div class="nf-section-title">
                <span class="material-icons nf-section-icon is-ok" aria-hidden="true">link</span>
                <span>{{ t('nearby.section_connected', { count: nearbyStore.connectedPeers.length }) }}</span>
              </div>
              <div class="nf-peer-list">
                <div
                  v-for="peer in nearbyStore.connectedPeers"
                  :key="peer.endpointId"
                  class="nf-peer-row"
                >
                  <div class="nf-peer-row-left">
                    <span class="nf-peer-dot is-connected" aria-hidden="true"></span>
                    <div class="nf-peer-meta">
                      <span class="nf-peer-name">{{ peer.displayName }}</span>
                      <span class="nf-peer-engine">{{ formatPeerEngine(peer.engineId) }}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="nf-btn-peer-send"
                    :disabled="nearbyStore.isSyncing"
                    @click="handleSendToPeer(peer.endpointId)"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">send</span>
                    <span>{{ t('nearby.btn_send_peer') }}</span>
                  </button>
                </div>
              </div>
            </section>

            <section v-if="nearbyStore.discoveredPeers.length > 0" class="nf-section">
              <div class="nf-section-title">
                <span class="material-icons nf-section-icon" aria-hidden="true">radar</span>
                <span>{{ t('nearby.section_discovered', { count: nearbyStore.discoveredPeers.length }) }}</span>
              </div>
              <div class="nf-peer-list">
                <div
                  v-for="peer in nearbyStore.discoveredPeers"
                  :key="peer.endpointId"
                  class="nf-peer-row is-discovered"
                >
                  <div class="nf-peer-row-left">
                    <span class="nf-peer-dot is-discovered" aria-hidden="true"></span>
                    <div class="nf-peer-meta">
                      <span class="nf-peer-name">{{ peer.displayName }}</span>
                      <span class="nf-peer-engine">{{ formatPeerEngine(peer.engineId) }}</span>
                    </div>
                  </div>
                  <span class="nf-peer-state-text">{{ t('nearby.peer_handshaking') }}</span>
                </div>
              </div>
            </section>

            <!-- Active Scanning Radar Empty State -->
            <div
              v-if="nearbyStore.isActive && nearbyStore.peerList.length === 0"
              class="nf-radar-empty"
            >
              <div class="nf-radar-ring-wrap" aria-hidden="true">
                <span class="nf-radar-ring"></span>
                <span class="nf-radar-ring nf-radar-ring-delay"></span>
                <span class="material-icons nf-radar-core">wifi_tethering</span>
              </div>
              <p class="nf-radar-title">{{ t('nearby.empty_scanning_title') }}</p>
              <p class="nf-radar-desc">{{ t('nearby.empty_scanning_desc') }}</p>
            </div>

            <!-- Active Transfer Progress -->
            <div v-if="nearbyStore.activeTransfer" class="nf-progress-card">
              <div class="nf-progress-header">
                <span>{{ t('nearby.transfer_progress') }}</span>
                <span class="nf-progress-pct">{{ transferProgressPct }}%</span>
              </div>
              <div class="nf-progress-track">
                <!-- motion-exempt: real-time transfer progress follow -->
                <div
                  class="nf-progress-fill"
                  :class="{
                    'is-error':
                      nearbyStore.activeTransfer.status === 'failure' ||
                      nearbyStore.activeTransfer.status === 'canceled'
                  }"
                  :style="{ transform: `scaleX(${transferProgressRatio})` }"
                ></div>
              </div>
            </div>

            <!-- Zone 4b: Unbonded BLE GATT Inbox Drop-off (to Desktop Helper or Android Ferry) -->
            <section class="nf-card nf-ble-dropoff-card">
              <div class="nf-ble-head">
                <div class="nf-ble-title-wrap">
                  <span class="material-icons nf-ble-icon" aria-hidden="true">bluetooth_searching</span>
                  <span class="nf-ble-title">{{ t('nearby.ble_inbox_section_title') }}</span>
                </div>
                <button
                  type="button"
                  class="nf-btn-secondary nf-btn-sm"
                  @click="handleToggleBleInboxScan"
                >
                  <span>
                    {{
                      nearbyStore.bleInboxScanning
                        ? t('nearby.ble_inbox_stop_scan')
                        : t('nearby.ble_inbox_scan_btn')
                    }}
                  </span>
                </button>
              </div>
              <p class="nf-subtitle">{{ t('nearby.ble_inbox_section_desc') }}</p>

              <div v-if="nearbyStore.bleInboxTransfer" class="nf-ble-tx-status-wrap">
                <div
                  class="nf-ble-tx-status"
                  :class="{ 'is-error': nearbyStore.bleInboxTransfer.state === 'rejected' }"
                >
                  <span v-if="nearbyStore.bleInboxTransfer.sasDigits" class="nf-ble-sas-pill">
                    SAS {{ nearbyStore.bleInboxTransfer.sasDigits }}
                  </span>
                  <span class="nf-ble-tx-msg">
                    {{ bleTransferStateLabel }}
                  </span>
                  <span v-if="nearbyStore.bleInboxTransfer.totalBytes > 0" class="nf-progress-pct">
                    {{ bleTransferPct }}%
                  </span>
                </div>
                <div v-if="nearbyStore.bleInboxTransfer.totalBytes > 0" class="nf-progress-track">
                  <!-- motion-exempt: real-time transfer progress follow -->
                  <div
                    class="nf-progress-fill"
                    :style="{ transform: `scaleX(${bleTransferRatio})` }"
                  ></div>
                </div>
              </div>
              <div v-else-if="nearbyStore.bleInboxLastReceipt" class="nf-ble-receipt-pill" role="status">
                <span class="material-icons nf-hint-icon" aria-hidden="true">check_circle</span>
                <span>
                  {{
                    t('nearby.ble_inbox_receipt_badge', {
                      accepted: nearbyStore.bleInboxLastReceipt.accepted,
                      sas: nearbyStore.bleInboxLastReceipt.sasDigits || '----'
                    })
                  }}
                </span>
              </div>

              <div v-if="nearbyStore.bleInboxDevices.length > 0" class="nf-peer-list">
                <div
                  v-for="dev in nearbyStore.bleInboxDevices"
                  :key="dev.address"
                  class="nf-peer-row nf-ble-device-row"
                >
                  <div class="nf-peer-row-left">
                    <span class="nf-peer-dot is-connected" aria-hidden="true"></span>
                    <div class="nf-peer-meta">
                      <span class="nf-peer-name">{{ dev.name }}</span>
                      <span class="nf-peer-engine">RSSI {{ dev.rssi }} dBm</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="nf-btn-peer-send nf-btn-ble-push"
                    :disabled="isBleTransferBusy"
                    @click="handlePushToBleInbox(dev.address)"
                  >
                    <span class="material-icons nf-btn-icon" aria-hidden="true">upload</span>
                    <span>{{ t('nearby.ble_inbox_push_btn') }}</span>
                  </button>
                </div>
              </div>
            </section>

            <!-- Compact Activity Log -->
            <section v-if="visibleActivityLog.length > 0" class="nf-section">
              <div class="nf-section-title">
                <span class="material-icons nf-section-icon" aria-hidden="true">history</span>
                <span>{{ t('nearby.section_activity') }}</span>
              </div>
              <ul class="nf-activity-list">
                <li
                  v-for="item in visibleActivityLog"
                  :key="item.id"
                  class="nf-activity-item"
                  :class="`is-${item.kind}`"
                >
                  <span class="nf-activity-time">{{ formatActivityTime(item.at) }}</span>
                  <span class="nf-activity-text">{{ item.text }}</span>
                </li>
              </ul>
            </section>
          </div>

          <!-- Sticky Thumb-Zone Sync Footer -->
          <footer v-if="nearbyStore.connectedPeers.length > 0" class="nf-sticky-footer">
            <div class="nf-footer-summary">
              <template v-if="isHost">
                {{
                  t('nearby.outbound_host_summary', {
                    records: outboundSummary.recordCount,
                    tags: outboundSummary.tagCount
                  })
                }}
              </template>
              <template v-else>
                {{ t('nearby.outbound_scout_summary', { records: outboundSummary.recordCount }) }}
              </template>
            </div>
            <button
              type="button"
              class="nf-btn-sync-all"
              :disabled="nearbyStore.isSyncing"
              @click="handleSendAll"
            >
              <span
                class="material-icons"
                :class="{ 'nf-spinning': nearbyStore.isSyncing }"
                aria-hidden="true"
              >
                {{ nearbyStore.isSyncing ? 'sync' : 'bolt' }}
              </span>
              <span>
                {{
                  nearbyStore.isSyncing
                    ? t('nearby.btn_syncing')
                    : t('nearby.btn_sync_all', { count: nearbyStore.connectedPeers.length })
                }}
              </span>
            </button>
          </footer>
        </div>
      </motion.div>
    </MotionPresence>
  </Teleport>
</template>

<style scoped>
.near-field-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 76%, transparent);
  z-index: 1210;
}

.near-field-sheet {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  margin: 0 auto;
  max-width: 540px;
  padding: 0 var(--sar, env(safe-area-inset-right, 0px)) 0 var(--sal, env(safe-area-inset-left, 0px));
  z-index: 1220;
}

.nf-surface {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--sat, env(safe-area-inset-top, 0px)) - 24px);
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-bottom: none;
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  box-shadow: 0 -12px 36px color-mix(in srgb, var(--g-950) 78%, transparent);
  color: var(--foreground);
  overflow: hidden;
}

.nf-header {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 16px 12px;
  border-bottom: 1px solid var(--border);
}

.nf-handle {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--g-50) 24%, transparent);
  margin: 0 auto;
}

.nf-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.nf-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.nf-title-icon {
  font-size: 24px;
  color: var(--primary);
  flex-shrink: 0;
}

.nf-title-copy {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.nf-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--foreground);
}

.nf-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  color: var(--muted-foreground);
  white-space: nowrap;
}

.nf-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.nf-status-pill.is-connected {
  background: var(--status-success-bg);
  border-color: var(--status-success-border);
  color: var(--status-success);
}

.nf-status-pill.is-warning {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.nf-status-pill.is-scanning {
  background: var(--status-info-bg);
  border-color: var(--status-info-border);
  color: var(--status-info);
}

.nf-close-btn {
  min-width: 44px;
  min-height: 44px;
  margin: -6px -6px -6px 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .nf-close-btn:hover {
    color: var(--foreground);
    background: var(--surface-hover);
  }
}

.nf-close-btn:active {
  transform: scale(0.94);
  background: var(--surface-hover);
}

.nf-scroll-body {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 14px 16px calc(16px + var(--sab, env(safe-area-inset-bottom, 0px)));
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.nf-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nf-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--muted-foreground);
}

.nf-meta-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nf-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  font-size: 12px;
  font-weight: 600;
  color: var(--foreground);
}

.nf-chip-code {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  border-color: var(--status-success-border);
  background: var(--status-success-bg);
}

.nf-chip-info {
  color: var(--status-info);
  border-color: var(--status-info-border);
  background: var(--status-info-bg);
}

.nf-chip-ble-inbox {
  color: var(--primary);
  border-color: var(--status-success-border);
  background: var(--status-success-bg);
}

.nf-ble-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.nf-ble-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.nf-ble-icon {
  font-size: 18px;
  color: var(--status-info);
  flex-shrink: 0;
}

.nf-ble-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--foreground);
}

.nf-ble-tx-status-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nf-ble-tx-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  font-size: 12px;
  color: var(--foreground);
}

.nf-ble-tx-status.is-error {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.nf-ble-receipt-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success);
  font-size: 12px;
  font-weight: 600;
}

.nf-oem-path {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 600;
  opacity: 0.92;
  color: var(--foreground);
}

.nf-ble-sas-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-recessed);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.nf-ble-tx-msg {
  min-width: 0;
  word-break: break-word;
}

.nf-chip-icon {
  font-size: 14px;
}

.nf-segmented {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
}

.nf-seg-btn {
  min-height: 44px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--muted-foreground);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.nf-seg-btn.is-active {
  background: var(--surface-elevated);
  border-color: var(--border-strong);
  color: var(--foreground);
}

.nf-seg-btn:active {
  transform: scale(0.97);
}

.nf-inline-hint {
  margin: -4px 0 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted-foreground);
}

.nf-hint-icon {
  font-size: 15px;
  color: var(--status-info);
  flex-shrink: 0;
  margin-top: 1px;
}

.nf-alert-banner {
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
  line-height: 1.45;
  border: 1px solid var(--border);
}

.nf-alert-banner.is-error {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.nf-alert-banner.is-warning {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.nf-alert-text {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.nf-alert-icon {
  font-size: 18px;
  flex-shrink: 0;
}

.nf-alert-copy {
  min-width: 0;
  word-break: break-word;
}

.nf-alert-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nf-btn-sm,
.nf-btn-secondary,
.nf-btn-ghost,
.nf-btn-primary-toggle,
.nf-btn-accept,
.nf-btn-reject,
.nf-btn-peer-send,
.nf-btn-sync-all {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: inherit;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.nf-btn-icon {
  font-size: 18px;
}

.nf-btn-secondary {
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--surface-elevated);
  color: var(--foreground);
  font-size: 13px;
}

.nf-btn-ghost {
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  font-size: 13px;
}

.nf-btn-primary-toggle {
  width: 100%;
  min-height: 48px;
  padding: 0 16px;
  border-radius: 12px;
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  font-size: 15px;
  font-weight: 700;
}

.nf-btn-primary-toggle.is-active {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.nf-btn-primary-toggle:disabled,
.nf-btn-secondary:disabled,
.nf-btn-peer-send:disabled,
.nf-btn-sync-all:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.nf-btn-primary-toggle:active:not(:disabled),
.nf-btn-secondary:active:not(:disabled),
.nf-btn-ghost:active,
.nf-btn-accept:active,
.nf-btn-reject:active,
.nf-btn-peer-send:active:not(:disabled),
.nf-btn-sync-all:active:not(:disabled) {
  transform: scale(0.97);
}

.nf-idle-note {
  margin: -4px 0 0;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
}

.nf-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nf-section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 700;
  color: var(--muted-foreground);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.nf-section-title.is-warning {
  color: var(--status-warning);
}

.nf-section-icon {
  font-size: 16px;
}

.nf-section-icon.is-ok {
  color: var(--status-success);
}

/* Zone 3: 4-Digit SAS Card */
.nf-sas-card {
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nf-sas-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.nf-sas-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-recessed);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.nf-sas-prompt {
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
  color: var(--foreground);
}

.nf-sas-digits {
  display: flex;
  justify-content: center;
  gap: 10px;
  padding: 8px 0;
}

.nf-sas-digit-cell {
  min-width: 48px;
  height: 54px;
  border-radius: 10px;
  background: var(--surface-recessed);
  border: 1px solid var(--status-warning-border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 24px;
  font-weight: 700;
  color: var(--status-warning);
}

.nf-sas-actions {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}

.nf-btn-reject {
  min-height: 44px;
  border-radius: 10px;
  border: 1px solid var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error-text);
  font-size: 14px;
}

.nf-btn-accept {
  min-height: 44px;
  border-radius: 10px;
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  font-size: 14px;
  font-weight: 700;
}

/* Zone 4: Peer Lists */
.nf-peer-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nf-peer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--card);
  border: 1px solid var(--border);
}

.nf-peer-row-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.nf-peer-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.nf-peer-dot.is-connected {
  background: var(--status-success);
}

.nf-peer-dot.is-discovered {
  background: var(--status-info);
}

.nf-peer-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nf-peer-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nf-peer-engine {
  font-size: 12px;
  color: var(--muted-foreground);
}

.nf-btn-peer-send {
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid var(--status-success-border);
  background: var(--status-success-bg);
  color: var(--primary);
  font-size: 13px;
  flex-shrink: 0;
}

.nf-peer-state-text {
  font-size: 12px;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

/* Radar Scanning Empty State */
.nf-radar-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 20px 16px;
  border-radius: 14px;
  border: 1px dashed var(--border);
  background: var(--surface-recessed);
}

.nf-radar-ring-wrap {
  position: relative;
  width: 64px;
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
}

.nf-radar-core {
  position: relative;
  z-index: 1;
  font-size: 28px;
  color: var(--primary);
}

.nf-radar-ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--primary) 55%, transparent);
  opacity: 0;
  animation: nf-radar-pulse 2400ms var(--motion-ease-out) infinite;
}

.nf-radar-ring-delay {
  animation-delay: 1200ms;
}

@keyframes nf-radar-pulse {
  0% {
    transform: scale(0.55);
    opacity: 0.7;
  }
  100% {
    transform: scale(1.25);
    opacity: 0;
  }
}

.nf-radar-title {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--foreground);
}

.nf-radar-desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted-foreground);
}

/* Transfer Progress */
.nf-progress-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nf-progress-header {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted-foreground);
}

.nf-progress-pct {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  font-weight: 700;
}

.nf-progress-track {
  height: 6px;
  border-radius: 999px;
  background: var(--surface-recessed);
  overflow: hidden;
}

.nf-progress-fill {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: var(--primary);
  transform-origin: left center;
  /* motion-exempt: real-time transfer progress follow */
  transition: transform 200ms var(--motion-ease-out);
}

.nf-progress-fill.is-error {
  background: var(--status-error);
}

/* Activity Log */
.nf-activity-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nf-activity-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  font-size: 12px;
  line-height: 1.4;
  color: var(--foreground);
}

.nf-activity-item.is-warning {
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.nf-activity-item.is-error {
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.nf-activity-item.is-received,
.nf-activity-item.is-sent {
  border-color: var(--status-success-border);
}

.nf-activity-time {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.nf-activity-text {
  min-width: 0;
  word-break: break-word;
}

/* Sticky Footer */
.nf-sticky-footer {
  flex-shrink: 0;
  padding: 12px 16px calc(14px + var(--sab, env(safe-area-inset-bottom, 0px)));
  background: var(--card);
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nf-footer-summary {
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
}

.nf-btn-sync-all {
  width: 100%;
  min-height: 48px;
  border-radius: 12px;
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  font-size: 15px;
  font-weight: 700;
}

.nf-spinning {
  animation: nf-spin 1200ms linear infinite;
}

@keyframes nf-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .nf-radar-ring,
  .nf-spinning {
    animation: none;
  }
}
</style>
