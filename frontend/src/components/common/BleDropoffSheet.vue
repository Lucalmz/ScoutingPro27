<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { MODAL_BACKDROP, SHEET_BOTTOM } from '@/utils/motion'
import { useUserStore } from '@/stores/user'
import { useRecordStore } from '@/stores/records'
import { useToastStore } from '@/stores/toast'
import { buildClientExportCrdtSnapshot, createSyncPackage } from '@/utils/offlineSync'
import { getExistingEventCrdt } from 'prometheus-sync/crdt'
import { hapticLight, hapticSuccess, hapticWarning } from '@/utils/haptics'
import {
  classifyWebBluetoothError,
  detectBleDropoffCapability,
  sendPackageViaWebBluetooth,
  type MinimalBluetoothApi,
  type WebBluetoothSendResult,
  type WebBluetoothStage
} from '@/services/scoutingSync/webBluetoothInbox'

const props = defineProps<{
  visible: boolean
  eventId: string
  eventName?: string
  inviteCode?: string
  isHost?: boolean
  bluetoothOverride?: MinimalBluetoothApi
  uaOverride?: string
  isSecureContextOverride?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'openOfflineSync'): void
}>()

const { t } = useI18n()
const userStore = useUserStore()
const recordStore = useRecordStore()
const toastStore = useToastStore()

const stage = ref<WebBluetoothStage | 'idle' | 'error'>('idle')
const liveSas = ref<string | null>(null)
const liveReceiverName = ref<string | null>(null)
const bytesTransferred = ref(0)
const totalBytes = ref(0)
const errorMessage = ref<string | null>(null)
const lastReceipt = ref<WebBluetoothSendResult | null>(null)

const capability = computed(() =>
  detectBleDropoffCapability({
    ua: props.uaOverride,
    isSecureContext: props.isSecureContextOverride,
    ...(props.bluetoothOverride ? { bluetooth: props.bluetoothOverride } : {})
  })
)

const isSending = computed(
  () =>
    stage.value === 'selecting' ||
    stage.value === 'connecting' ||
    stage.value === 'handshaking' ||
    stage.value === 'streaming' ||
    stage.value === 'awaiting_receipt'
)

const outboundRecords = computed(() => {
  const eventRecords = recordStore.records.filter((r) => r.eventId === props.eventId)
  return props.isHost
    ? eventRecords
    : eventRecords.filter((r) => r.scoutId === userStore.userId)
})

const progressRatio = computed(() => {
  if (totalBytes.value <= 0) return 0
  return Math.max(0, Math.min(1, bytesTransferred.value / totalBytes.value))
})

const progressPct = computed(() => Math.round(progressRatio.value * 100))

const stageLabel = computed(() => {
  switch (stage.value) {
    case 'selecting':
      return t('ble_dropoff.stage_selecting')
    case 'connecting':
      return t('ble_dropoff.stage_connecting')
    case 'handshaking':
      return t('ble_dropoff.stage_handshaking')
    case 'streaming':
      return t('ble_dropoff.stage_streaming')
    case 'awaiting_receipt':
      return t('ble_dropoff.stage_awaiting')
    case 'accepted':
      return t('ble_dropoff.stage_accepted')
    default:
      return ''
  }
})

function closeSheet() {
  hapticLight()
  emit('update:visible', false)
}

function switchToOfflineFile() {
  hapticLight()
  emit('update:visible', false)
  emit('openOfflineSync')
}

async function handleDropoff() {
  if (isSending.value || !props.inviteCode) return
  hapticLight()
  errorMessage.value = null
  lastReceipt.value = null
  liveSas.value = null
  liveReceiverName.value = null
  bytesTransferred.value = 0
  totalBytes.value = 0

  const eventTags = props.isHost
    ? recordStore.teamTags.filter((tg) => !tg.eventId || tg.eventId === props.eventId)
    : undefined
  const rawCrdt = getExistingEventCrdt(props.eventId)?.store.getMergeableContent()
  const crdtSnapshot = props.isHost
    ? rawCrdt
    : buildClientExportCrdtSnapshot(rawCrdt, userStore.userId, props.eventId)

  const pkgJson = createSyncPackage({
    packetType: props.isHost ? 'HOST_BROADCAST' : 'CLIENT_PUSH',
    eventId: props.eventId,
    eventName: props.eventName || 'EVENT',
    sender: {
      userId: userStore.userId,
      username: userStore.username,
      role: props.isHost ? 'HOST' : 'SCOUT'
    },
    target: {
      recipientType: props.isHost ? 'ALL_SCOUTS' : 'HOST'
    },
    records: outboundRecords.value,
    teamTags: eventTags,
    crdtSnapshot
  })

  try {
    const res = await sendPackageViaWebBluetooth({
      inviteCode: props.inviteCode,
      pkgJson,
      payloadType: 'sync_package',
      bluetooth: props.bluetoothOverride,
      onStage: (s) => {
        stage.value = s
      },
      onSasCode: (sas, name) => {
        liveSas.value = sas
        liveReceiverName.value = name
      },
      onProgress: (sent, total) => {
        bytesTransferred.value = sent
        totalBytes.value = total
      }
    })
    lastReceipt.value = res
    hapticSuccess()
    toastStore.showToast(
      t('ble_dropoff.toast_success', {
        name: res.receiverName,
        accepted: res.accepted
      }),
      'success'
    )
  } catch (err: unknown) {
    stage.value = 'error'
    const classified = classifyWebBluetoothError(err)
    switch (classified.code) {
      case 'cancelled':
        errorMessage.value = t('ble_dropoff.err_cancelled')
        break
      case 'permission_denied':
        errorMessage.value = t('ble_dropoff.err_permission_denied')
        break
      case 'adapter_unavailable':
        errorMessage.value = t('ble_dropoff.err_adapter_unavailable')
        break
      case 'room_mismatch':
        errorMessage.value = t('ble_dropoff.err_room_mismatch')
        break
      case 'payload_too_large':
        errorMessage.value = t('ble_dropoff.err_payload_too_large')
        break
      case 'timeout':
        errorMessage.value = t('ble_dropoff.err_timeout')
        break
      default:
        errorMessage.value = classified.rawMessage || t('ble_dropoff.err_generic')
    }
    hapticWarning()
  }
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.visible) {
    closeSheet()
  }
}

watch(
  () => props.visible,
  (isOpen) => {
    if (!isOpen && !isSending.value) {
      errorMessage.value = null
    }
  }
)

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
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
        class="ble-dropoff-backdrop"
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
        class="ble-dropoff-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ble-dropoff-title"
      >
        <div class="bd-surface">
          <header class="bd-header">
            <div class="bd-handle" aria-hidden="true"></div>
            <div class="bd-header-row">
              <div class="bd-title-group">
                <span class="material-icons bd-title-icon" aria-hidden="true">bluetooth</span>
                <h2 id="ble-dropoff-title" class="bd-title">{{ t('ble_dropoff.title') }}</h2>
              </div>
              <button
                type="button"
                class="bd-close-btn"
                :aria-label="t('common.close')"
                @click="closeSheet"
              >
                <span class="material-icons" aria-hidden="true">close</span>
              </button>
            </div>
          </header>

          <div class="bd-body">
            <!-- Web Bluetooth Supported Path (Android Chrome/Edge PWA & Desktop Chrome/Edge) -->
            <template v-if="capability === 'web_bluetooth'">
              <section class="bd-card">
                <p class="bd-desc">{{ t('ble_dropoff.subtitle') }}</p>
                <div class="bd-meta-row">
                  <span class="bd-chip bd-chip-code">{{ inviteCode || 'SP27' }}</span>
                  <span class="bd-chip">
                    {{ t('ble_dropoff.unbonded_badge') }}
                  </span>
                </div>
                <p class="bd-summary">
                  {{ t('ble_dropoff.outbound_summary', { count: outboundRecords.length }) }}
                </p>

                <button
                  type="button"
                  class="bd-btn-primary"
                  :disabled="isSending || !inviteCode"
                  @click="handleDropoff"
                >
                  <span class="material-icons" :class="{ 'bd-spin': isSending }" aria-hidden="true">
                    {{ isSending ? 'sync' : 'bluetooth_searching' }}
                  </span>
                  <span>
                    {{ isSending ? stageLabel : t('ble_dropoff.btn_start') }}
                  </span>
                </button>
              </section>

              <section v-if="liveSas" class="bd-sas-card">
                <div class="bd-sas-label">
                  {{ t('ble_dropoff.sas_label', { name: liveReceiverName || 'SP27 Inbox' }) }}
                </div>
                <div class="bd-sas-digits" :aria-label="liveSas">
                  <span
                    v-for="(ch, idx) in Array.from(liveSas)"
                    :key="`${liveSas}-${idx}`"
                    class="bd-sas-cell"
                  >{{ ch }}</span>
                </div>
              </section>

              <section v-if="isSending && totalBytes > 0" class="bd-progress-card">
                <div class="bd-progress-row">
                  <span>{{ stageLabel }}</span>
                  <span class="bd-progress-pct">{{ progressPct }}%</span>
                </div>
                <div class="bd-progress-track">
                  <!-- motion-exempt: real-time transfer progress follow -->
                  <div
                    class="bd-progress-fill"
                    :style="{ transform: `scaleX(${progressRatio})` }"
                  ></div>
                </div>
              </section>

              <div v-if="lastReceipt" class="bd-receipt-banner" role="status">
                <span class="material-icons bd-receipt-icon" aria-hidden="true">check_circle</span>
                <div class="bd-receipt-copy">
                  <strong>{{ t('ble_dropoff.receipt_title') }}</strong>
                  <span>
                    {{
                      t('ble_dropoff.receipt_desc', {
                        name: lastReceipt.receiverName,
                        accepted: lastReceipt.accepted,
                        dropped: lastReceipt.dropped,
                        sas: lastReceipt.sasDigits
                      })
                    }}
                  </span>
                </div>
              </div>

              <div v-if="errorMessage" class="bd-error-banner" role="alert">
                <span class="material-icons bd-error-icon" aria-hidden="true">error_outline</span>
                <span>{{ errorMessage }}</span>
              </div>
            </template>

            <!-- iOS Safari / Insecure Context / Unsupported Browser Graceful Degradation -->
            <template v-else>
              <section class="bd-fallback-card" role="status">
                <div class="bd-fallback-head">
                  <span class="material-icons bd-fallback-icon" aria-hidden="true">bluetooth_disabled</span>
                  <h3>
                    {{
                      capability === 'unsupported_ios'
                        ? t('ble_dropoff.ios_title')
                        : capability === 'unsupported_insecure_context'
                          ? t('ble_dropoff.insecure_title')
                          : t('ble_dropoff.unsupported_title')
                    }}
                  </h3>
                </div>
                <p class="bd-desc">
                  {{
                    capability === 'unsupported_ios'
                      ? t('ble_dropoff.ios_desc')
                      : capability === 'unsupported_insecure_context'
                        ? t('ble_dropoff.insecure_desc')
                        : t('ble_dropoff.unsupported_desc')
                  }}
                </p>
                <ul class="bd-fallback-steps">
                  <li>{{ t('ble_dropoff.fallback_hotspot') }}</li>
                  <li>{{ t('ble_dropoff.fallback_file') }}</li>
                </ul>
                <button
                  type="button"
                  class="bd-btn-secondary"
                  @click="switchToOfflineFile"
                >
                  <span class="material-icons" aria-hidden="true">usb</span>
                  <span>{{ t('ble_dropoff.btn_open_offline_file') }}</span>
                </button>
              </section>
            </template>
          </div>
        </div>
      </motion.div>
    </MotionPresence>
  </Teleport>
</template>

<style scoped>
.ble-dropoff-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 76%, transparent);
  z-index: 1210;
}

.ble-dropoff-sheet {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  margin: 0 auto;
  max-width: 540px;
  padding: 0 var(--sar, env(safe-area-inset-right, 0px)) 0 var(--sal, env(safe-area-inset-left, 0px));
  z-index: 1220;
}

.bd-surface {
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

.bd-header {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 16px 12px;
  border-bottom: 1px solid var(--border);
}

.bd-handle {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--g-50) 24%, transparent);
  margin: 0 auto;
}

.bd-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.bd-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.bd-title-icon {
  font-size: 22px;
  color: var(--status-info);
}

.bd-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.bd-close-btn {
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
    background-color var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .bd-close-btn:hover {
    background: var(--surface-hover);
    color: var(--foreground);
  }
}

.bd-close-btn:active {
  transform: scale(0.94);
  background: var(--surface-hover);
}

.bd-body {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  padding: 14px 16px calc(18px + var(--sab, env(safe-area-inset-bottom, 0px)));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bd-card,
.bd-fallback-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bd-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted-foreground);
}

.bd-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.bd-chip {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--status-info-border);
  background: var(--status-info-bg);
  color: var(--status-info);
}

.bd-chip-code {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  border-color: var(--status-success-border);
  background: var(--status-success-bg);
}

.bd-summary {
  margin: 0;
  font-size: 13px;
  color: var(--foreground);
}

.bd-btn-primary,
.bd-btn-secondary {
  width: 100%;
  min-height: 48px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-family: inherit;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out),
    opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.bd-btn-primary {
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
}

.bd-btn-secondary {
  border: 1px solid var(--border-strong);
  background: var(--surface-elevated);
  color: var(--foreground);
}

.bd-btn-primary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.bd-btn-primary:active:not(:disabled),
.bd-btn-secondary:active {
  transform: scale(0.97);
}

.bd-sas-card {
  border-radius: 14px;
  padding: 12px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: center;
}

.bd-sas-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--status-warning);
}

.bd-sas-digits {
  display: flex;
  justify-content: center;
  gap: 10px;
}

.bd-sas-cell {
  min-width: 44px;
  height: 50px;
  border-radius: 10px;
  background: var(--surface-recessed);
  border: 1px solid var(--status-warning-border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 22px;
  font-weight: 700;
  color: var(--status-warning);
}

.bd-progress-card {
  border-radius: 12px;
  padding: 10px 12px;
  background: var(--card);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.bd-progress-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted-foreground);
}

.bd-progress-pct {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  font-weight: 700;
}

.bd-progress-track {
  height: 6px;
  border-radius: 999px;
  background: var(--surface-recessed);
  overflow: hidden;
}

.bd-progress-fill {
  width: 100%;
  height: 100%;
  background: var(--primary);
  transform-origin: left center;
  /* motion-exempt: real-time transfer progress follow */
  transition: transform 200ms var(--motion-ease-out);
}

.bd-receipt-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success);
  font-size: 13px;
}

.bd-receipt-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--foreground);
}

.bd-error-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  color: var(--status-error-text);
  font-size: 13px;
  word-break: break-word;
}

.bd-fallback-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.bd-fallback-head h3 {
  margin: 0;
  font-size: 15px;
}

.bd-fallback-icon {
  color: var(--status-warning);
  font-size: 22px;
}

.bd-fallback-steps {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--foreground);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bd-spin {
  animation: bd-rotate 1200ms linear infinite;
}

@keyframes bd-rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bd-spin {
    animation: none;
  }
}
</style>
