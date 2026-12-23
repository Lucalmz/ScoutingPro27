<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useConnectionStore } from '@/stores/connection'
import { useEventStore } from '@/stores/events'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidModal from '@/components/common/LiquidModal.vue'
import { EASE_BLOOM, INLINE_REVEAL } from '@/utils/motion'

const router = useRouter()
const conn = useConnectionStore()
const eventStore = useEventStore()
const { t } = useI18n()

const isHost = computed(() => Boolean(eventStore.isHost || (conn.rtcService as any)?.isHostMode?.()))
const remainingSeconds = ref(60)
const isTimedOut = ref(false)
const isRetrying = ref(false)
let timer: any = null

const pending = computed(() => conn.pendingSas)
const sasChars = computed(() => Array.from(pending.value?.fingerprint ?? ''))
const queueCount = computed(() => conn.pendingSasQueue.length)
const isOpen = computed(() => conn.isSasModalOpen && Boolean(conn.pendingSas))

function startTimer() {
  if (timer) clearInterval(timer)
  timer = setInterval(() => {
    if (remainingSeconds.value > 0) {
      remainingSeconds.value--
    } else {
      clearInterval(timer)
      timer = null
      isTimedOut.value = true
    }
  }, 1000)
}

watch(pending, (newVal) => {
  if (newVal) {
    remainingSeconds.value = 60
    isTimedOut.value = false
    startTimer()
  } else {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    isTimedOut.value = false
  }
}, { immediate: true })

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

function handleConfirm() {
  conn.confirmSas(pending.value?.peerId)
}

function handleReject() {
  conn.rejectSas(pending.value?.peerId, 'User manually rejected SAS security code')
}

async function handleRetry() {
  isRetrying.value = true
  try {
    remainingSeconds.value = 60
    isTimedOut.value = false
    startTimer()
    await conn.retrySas(pending.value?.peerId)
  } finally {
    isRetrying.value = false
  }
}

function handleDismiss() {
  conn.closeSasModal()
}

function handleLeaveEvent() {
  conn.rejectSas(pending.value?.peerId, 'User chose to leave event during SAS verification')
  conn.disconnect()
  router.push('/')
}
</script>

<template>
  <LiquidModal
    :open="isOpen"
    size="large"
    overlay-class="sas-modal-overlay"
    card-class="sas-modal-card"
    max-width="480px"
    :z-index="100000"
    border-radius="18px"
    :scrollable="true"
    @close="handleDismiss"
  >
    <template v-if="pending">
      <div class="sas-modal-header" data-bloom-item>
            <span class="material-icons header-icon">verified_user</span>
            <div class="header-title-box">
              <h3>
                {{ isHost ? t('connection.sas_modal_host_title', '节点接入安全核验 (SAS)') : t('connection.sas_modal_title', '端到端通信安全核验 (SAS)') }}
              </h3>
              <span v-if="queueCount > 1" class="queue-badge">
                {{ t('connection.sas_queue_hint', { current: 1, total: queueCount }) }}
              </span>
            </div>
            <button class="btn-close-sas" @click="handleDismiss" :title="t('common.close', '关闭')">
              <span class="material-icons">close</span>
            </button>
          </div>

          <div class="sas-modal-body">
            <div class="sas-warning-box" data-bloom-item>
              <span class="material-icons warning-icon">shield</span>
              <p>
                {{ isHost ? t('connection.sas_modal_host_desc', '检测到新设备请求接入赛事。为防范公网中间人攻击，核验完成前已拦截该节点数据传输。') : t('connection.sas_modal_desc', '为防范公网中间人攻击与会话劫持，在核验完成前，所有业务数据与侦察记录传输已强制挂起拦截。') }}
              </p>
            </div>

            <div class="sas-peer-info" data-bloom-item>
              <span class="peer-label">
                {{ isHost ? t('connection.sas_peer_host_label', '接入设备用户') : t('connection.sas_peer_label', '对端用户') }}:
              </span>
              <span class="peer-value">{{ pending.username }} ({{ pending.peerId }})</span>
            </div>

            <div class="sas-code-container">
              <div class="sas-code-label" data-bloom-item>
                {{ t('connection.sas_code_prompt') }}
              </div>
              <div class="sas-code-display" :aria-label="pending.fingerprint"><motion.span
                v-for="(ch, idx) in sasChars"
                :key="`${pending.fingerprint}-${idx}`"
                :initial="{ opacity: 0, y: -8 }"
                :animate="{ opacity: 1, y: 0 }"
                :transition="{ duration: 0.3, delay: idx * 0.05, ease: EASE_BLOOM }"
                class="sas-char-cell"
                :class="{ 'is-sep': ch === '-' || ch === ' ' }"
              >{{ ch }}</motion.span></div>

              <MotionPresence mode="popLayout">
                <motion.div
                  v-if="isTimedOut"
                  key="timed-out"
                  :initial="INLINE_REVEAL.initial"
                  :animate="INLINE_REVEAL.animate"
                  :exit="INLINE_REVEAL.exit"
                  :transition="INLINE_REVEAL.transition"
                  class="sas-timeout-banner"
                >
                  <span class="material-icons timeout-banner-icon">hourglass_empty</span>
                  <div class="timeout-banner-content">
                    <div class="timeout-banner-title">
                      {{ t('connection.sas_timed_out_title') }}
                    </div>
                    <div class="timeout-banner-desc">
                      {{ isHost ? t('connection.sas_timed_out_host_desc') : t('connection.sas_timed_out_client_desc') }}
                    </div>
                  </div>
                </motion.div>
                <motion.div
                  v-else
                  key="countdown"
                  :initial="INLINE_REVEAL.initial"
                  :animate="INLINE_REVEAL.animate"
                  :exit="INLINE_REVEAL.exit"
                  :transition="INLINE_REVEAL.transition"
                  class="sas-countdown"
                >
                  {{ t('connection.sas_countdown') }}: <strong>{{ remainingSeconds }}s</strong>
                </motion.div>
              </MotionPresence>
            </div>
          </div>

          <div class="sas-modal-footer" data-bloom-item>
            <template v-if="isHost">
              <button class="btn btn-secondary" @click="handleDismiss">
                <span class="material-icons">close</span>
                {{ t('common.dismiss', '忽略') }}
              </button>
              <button v-if="isTimedOut" class="btn btn-warning" :disabled="isRetrying" @click="handleRetry">
                <span class="material-icons">refresh</span>
                {{ t('connection.sas_btn_retry', '重新发起核验') }}
              </button>
              <button class="btn btn-danger" @click="handleReject">
                <span class="material-icons">block</span>
                {{ t('connection.sas_btn_reject_device', '拒绝接入') }}
              </button>
              <button class="btn btn-success" @click="handleConfirm">
                <span class="material-icons">check</span>
                {{ t('connection.sas_btn_confirm_device', '确认一致（允许接入）') }}
              </button>
            </template>
            <template v-else>
              <button class="btn btn-secondary" @click="handleLeaveEvent">
                <span class="material-icons">exit_to_app</span>
                {{ t('connection.sas_btn_leave', '离开赛事') }}
              </button>
              <button v-if="isTimedOut" class="btn btn-warning" :disabled="isRetrying" @click="handleRetry">
                <span class="material-icons">refresh</span>
                {{ t('connection.sas_btn_retry', '重新发起核验') }}
              </button>
              <button class="btn btn-danger" @click="handleReject">
                <span class="material-icons">link_off</span>
                {{ t('connection.sas_btn_reject', '不一致（立即断开）') }}
              </button>
              <button class="btn btn-success" @click="handleConfirm">
                <span class="material-icons">check</span>
                {{ t('connection.sas_btn_confirm', '确认一致') }}
              </button>
            </template>
          </div>
    </template>
  </LiquidModal>
</template>

<style scoped>
.sas-modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--g-950) 84%, transparent);
  z-index: 100000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  overflow-y: auto;
}

.sas-modal-card {
  background: var(--popover);
  color: var(--foreground);
  border-radius: 18px;
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-3);
  width: 100%;
  max-width: 480px;
  overflow-y: auto;
  max-height: 90vh;
  box-sizing: border-box;
}

.sas-modal-header {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 1.15rem 1.25rem;
  background: var(--surface-recessed);
  border-bottom: 1px solid var(--border);
}

.btn-close-sas {
  margin-left: auto;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  cursor: pointer;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-close-sas:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--g-50);
}

.header-title-box {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.queue-badge {
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--primary);
  padding: 2px 8px;
  border-radius: 9999px;
  letter-spacing: 0.02em;
}

.sas-modal-header h3 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--foreground);
}

.header-icon {
  color: var(--primary);
  font-size: 1.5rem;
}

.sas-modal-body {
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sas-warning-box {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  padding: 0.75rem 1rem;
  border-radius: 8px;
}

.sas-warning-box p {
  margin: 0;
  font-size: 0.85rem;
  line-height: 1.4;
  color: var(--g-200);
}

.warning-icon {
  color: var(--status-warning);
  font-size: 1.25rem;
  flex-shrink: 0;
  margin-top: 0.1rem;
}

.sas-peer-info {
  font-size: 0.9rem;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.peer-label {
  color: var(--muted-foreground);
}

.peer-value {
  font-weight: 600;
  color: var(--foreground);
}

.sas-code-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  padding: 1.25rem;
  border-radius: 10px;
  gap: 0.5rem;
}

.sas-code-label {
  font-size: 0.8rem;
  color: var(--muted-foreground);
  text-align: center;
}

.sas-code-display {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 12px;
  background: var(--g-950);
  border-radius: 10px;
  border: 1px solid var(--border-strong);
}

.sas-char-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 42px;
  padding: 0 4px;
  background: var(--g-950);
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--primary);
}

.sas-char-cell.is-sep {
  min-width: 12px;
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--muted-foreground);
}

.sas-countdown {
  font-size: 0.8rem;
  color: var(--muted-foreground);
}

.sas-countdown strong {
  color: var(--status-error);
  font-variant-numeric: tabular-nums;
}

.sas-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  background: var(--surface-recessed);
  border-top: 1px solid var(--border);
  flex-wrap: wrap;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  padding: 0.55rem 1rem;
  font-size: 0.9rem;
  font-weight: 700;
  border-radius: 8px;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-secondary {
  background: var(--surface-elevated);
  color: var(--foreground);
  border: 1px solid var(--border);
}

.btn-secondary:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--g-50);
}

.btn-danger {
  background: var(--status-error);
  color: var(--destructive-foreground);
}

.btn-danger:hover {
  background: color-mix(in srgb, var(--status-error) 85%, var(--g-950));
}

.btn-warning {
  background: var(--status-warning);
  color: var(--g-950);
  font-weight: 700;
}

.btn-warning:hover:not(:disabled) {
  background: color-mix(in srgb, var(--status-warning) 85%, var(--g-950));
  color: var(--g-950);
}

.btn-warning:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.sas-timeout-banner {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  border-radius: 8px;
  padding: 0.65rem 0.85rem;
  margin-top: 0.35rem;
  text-align: left;
  width: 100%;
  box-sizing: border-box;
}

.timeout-banner-icon {
  color: var(--status-warning);
  font-size: 1.3rem;
  flex-shrink: 0;
  margin-top: 0.1rem;
}

.timeout-banner-content {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.timeout-banner-title {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--status-warning);
}

.timeout-banner-desc {
  font-size: 0.78rem;
  line-height: 1.4;
  color: var(--g-200);
}

.btn-success {
  background: var(--primary);
  color: var(--on-primary);
}

.btn-success:hover {
  background: var(--s-300);
}

@media (max-width: 480px) {
  .sas-modal-overlay {
    padding: 0.75rem;
  }
  .sas-modal-card {
    max-height: 94vh;
  }
  .sas-modal-footer {
    flex-direction: column-reverse;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
  }
  .sas-modal-footer .btn {
    width: 100%;
  }
  .sas-code-display {
    gap: 4px;
    padding: 8px;
  }
  .sas-char-cell {
    min-width: 24px;
    height: 36px;
    font-size: 1.25rem;
  }
}
</style>
