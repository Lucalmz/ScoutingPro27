<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { useAppUpdater } from '@/composables/useAppUpdater'
import { EASE_BLOOM, EASE_OUT } from '@/utils/motion'

let t = (key: string, _params?: Record<string, unknown>): string => key
try {
  const i18nCtx = useI18n()
  t = i18nCtx.t
} catch {
  // Fallback for isolated unit tests mounting App without i18n plugin (matches InboxWidget.vue)
}
const {
  modalOpen,
  readyVersion,
  restarting,
  readyBannerDismissed,
  isDesktopReadyToUpgrade,
  openUpdateModal,
  dismissReadyBanner,
  restartToUpgrade
} = useAppUpdater()

const isVisible = computed(
  () => isDesktopReadyToUpgrade.value && !readyBannerDismissed.value && !modalOpen.value
)
</script>

<template>
  <MotionPresence>
    <motion.div
      v-if="isVisible"
      class="update-ready-pill"
      data-testid="app-update-ready-pill"
      role="status"
      aria-live="polite"
      :initial="{ opacity: 0, y: 16, scale: 0.96 }"
      :animate="{
        opacity: 1,
        y: 0,
        scale: 1,
        transition: { duration: 0.32, ease: EASE_BLOOM }
      }"
      :exit="{
        opacity: 0,
        y: 12,
        scale: 0.96,
        transition: { duration: 0.22, ease: EASE_OUT }
      }"
    >
      <span class="pill-status-dot" aria-hidden="true" />
      <button
        type="button"
        class="pill-details-btn"
        data-testid="floating-ready-details-btn"
        :title="t('app_update.pill_view_notes')"
        @click="openUpdateModal"
      >
        {{ t('app_update.pill_ready', { version: readyVersion || '' }) }}
      </button>
      <button
        type="button"
        class="pill-restart-btn"
        data-testid="floating-restart-upgrade-btn"
        :disabled="restarting"
        @click="restartToUpgrade"
      >
        {{ restarting ? t('app_update.btn_restarting') : t('app_update.btn_restart_upgrade') }}
      </button>
      <button
        type="button"
        class="pill-dismiss-btn"
        data-testid="floating-restart-dismiss-btn"
        :aria-label="t('app_update.btn_close')"
        @click="dismissReadyBanner"
      >
        <span class="material-icons" style="font-size: 16px;" aria-hidden="true">close</span>
      </button>
    </motion.div>
  </MotionPresence>
</template>

<style scoped>
.update-ready-pill {
  position: fixed;
  left: 20px;
  bottom: 20px;
  z-index: 9990;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px 8px 14px;
  border-radius: 12px;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-2);
  color: var(--foreground);
  max-width: calc(100vw - 40px);
}

.pill-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--primary);
  flex-shrink: 0;
}

.pill-details-btn {
  border: none;
  background: transparent;
  padding: 2px 4px;
  color: var(--foreground);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: color 200ms var(--motion-ease-out);
}

.pill-details-btn:hover {
  color: var(--primary);
}

.pill-restart-btn {
  border: 1px solid var(--primary);
  background: var(--primary);
  color: var(--on-primary);
  border-radius: 8px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 200ms var(--motion-ease-out),
              border-color 200ms var(--motion-ease-out);
}

.pill-restart-btn:hover:not(:disabled) {
  background: var(--s-400);
  border-color: var(--s-400);
}

.pill-restart-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.pill-dismiss-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 200ms var(--motion-ease-out),
              color 200ms var(--motion-ease-out),
              border-color 200ms var(--motion-ease-out);
}

.pill-dismiss-btn:hover {
  background: var(--surface-elevated);
  border-color: var(--border);
  color: var(--foreground);
}
</style>
