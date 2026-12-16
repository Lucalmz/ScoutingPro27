<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { hapticLight } from '@sp27/utils/haptics';

const props = defineProps<{
  eventName?: string;
  inviteCode?: string;
}>();

const { locale } = useI18n();
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));
const showHud = ref(false);

function toggleHud() {
  hapticLight();
  showHud.value = !showHud.value;
}
</script>

<template>
  <div class="mobile-status-pill-wrap">
    <button type="button" class="status-pill" :class="{ 'is-active': showHud }" @click="toggleHud">
      <span class="status-indicator-dot is-connected"></span>
      <span class="pill-title">{{ props.inviteCode || 'SP27' }}</span>
      <span class="pill-transport-badge">
        <span class="material-icons pill-transport-icon">science</span>
        <span class="pill-transport-text">DEMO</span>
      </span>
      <span class="material-icons pill-arrow" :class="{ 'is-open': showHud }">expand_more</span>
    </button>

    <Teleport to="body">
      <Transition name="hud-fade">
        <div v-if="showHud" class="hud-backdrop" @click="showHud = false" />
      </Transition>
      <Transition name="hud-pop">
        <div v-if="showHud" class="hud-popover" role="dialog" aria-modal="true">
          <div class="hud-header">
            <div class="hud-header-left">
              <span class="status-indicator-dot is-connected"></span>
              <span class="hud-title">{{ props.eventName || 'ScoutingPro 27' }}</span>
            </div>
            <button type="button" class="btn-close-hud" @click="showHud = false">
              <span class="material-icons" style="font-size: 18px;">close</span>
            </button>
          </div>
          <div class="hud-body">
            <div class="hud-item">
              <span class="hud-label">{{ isZh ? '运行模式' : 'Mode' }}</span>
              <span class="hud-value" style="color: var(--status-success);">
                {{ isZh ? '本地预置演示数据' : 'Local Seed Demo' }}
              </span>
            </div>
            <p class="hud-note">
              {{
                isZh
                  ? '在线 Demo 已省略 WebRTC/CRDT 多机同步内核；正式现场可通过主机二维码快速接入采集阵列。'
                  : 'WebRTC/CRDT multi-device sync is omitted in this online Demo. Full deployments pair instantly via Host QR.'
              }}
            </p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.mobile-status-pill-wrap {
  position: fixed;
  top: max(8px, env(safe-area-inset-top, 8px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 99;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  max-width: calc(100vw - 24px);
  padding: 2px 10px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 9999px;
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--shadow-2);
  transition: transform 220ms ease, border-color 220ms ease;
}

.pill-transport-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 9999px;
  font-size: 10px;
  font-weight: 600;
  background: var(--status-success-bg);
  color: var(--status-success);
  border: 1px solid var(--status-success-border);
}

.pill-transport-icon {
  font-size: 12px;
}

.status-indicator-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--status-success);
  flex-shrink: 0;
}

.pill-title {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.pill-arrow {
  font-size: 14px;
  color: var(--text-muted);
  transition: transform 220ms ease;
}

.pill-arrow.is-open {
  transform: rotate(180deg);
}

.hud-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 72%, transparent);
  z-index: 1000;
}

.hud-popover {
  position: fixed;
  top: max(48px, calc(env(safe-area-inset-top, 8px) + 38px));
  left: 50%;
  transform: translateX(-50%);
  width: min(340px, 92vw);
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
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.hud-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hud-title {
  font-weight: 700;
  font-size: 14px;
}

.btn-close-hud {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  padding: 4px;
  display: flex;
}

.hud-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  font-size: 13px;
}

.hud-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.hud-label {
  color: var(--muted-foreground);
}

.hud-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}

.hud-fade-enter-active,
.hud-fade-leave-active {
  transition: opacity 220ms ease;
}

.hud-fade-enter-from,
.hud-fade-leave-to {
  opacity: 0;
}

.hud-pop-enter-active,
.hud-pop-leave-active {
  transition: transform 220ms ease, opacity 220ms ease;
}

.hud-pop-enter-from,
.hud-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px) scale(0.95);
}
</style>
