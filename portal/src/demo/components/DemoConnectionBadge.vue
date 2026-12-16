<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

const { locale } = useI18n();
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));
const open = ref(false);
const wrapRef = ref<HTMLElement | null>(null);
const btnRef = ref<HTMLButtonElement | null>(null);
const popoverRef = ref<HTMLElement | null>(null);
const popoverPos = ref({ top: 56, right: 16 });

const popoverStyle = computed(() => ({
  top: `${popoverPos.value.top}px`,
  right: `${popoverPos.value.right}px`,
}));

function updatePopoverPos() {
  const btn = btnRef.value;
  if (!btn || typeof window === 'undefined') return;
  const rect = btn.getBoundingClientRect();
  popoverPos.value = {
    top: Math.round(rect.bottom + 8),
    right: Math.max(12, Math.round(window.innerWidth - rect.right)),
  };
}

function toggleOpen() {
  const next = !open.value;
  if (next) {
    updatePopoverPos();
  }
  open.value = next;
}

function onDocClick(e: MouseEvent) {
  if (!open.value) return;
  const target = e.target as Node;
  if (wrapRef.value?.contains(target) || popoverRef.value?.contains(target)) {
    return;
  }
  open.value = false;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) {
    open.value = false;
  }
}

function onViewportChange() {
  if (open.value) {
    updatePopoverPos();
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
});

onUnmounted(() => {
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
});
</script>

<template>
  <div ref="wrapRef" class="status-container">
    <button
      ref="btnRef"
      type="button"
      class="connection-status connected demo-status-btn"
      :aria-expanded="open"
      @click="toggleOpen"
    >
      <span class="material-icons status-icon">science</span>
      <span class="status-label">{{ isZh ? 'Demo 本地数据' : 'Local Demo' }}</span>
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="popoverRef"
        class="demo-status-popover"
        role="dialog"
        :style="popoverStyle"
      >
        <div class="demo-pop-title">
          <span class="material-icons" style="font-size: 16px; color: var(--primary);">dns</span>
          <span>{{ isZh ? '单机演示模式（无同步内核）' : 'Standalone Demo (No Sync Kernel)' }}</span>
        </div>
        <p class="demo-pop-desc">
          {{
            isZh
              ? '当前所有赛程、打分、排名与 3D 展台均运行于浏览器内存预置数据上。桌面完整版通过 WebRTC P2P + TinyBase CRDT/HLC 自动完成多机实时协同与加密传输。'
              : 'All schedules, scouting records, rankings, and Pit Hub 3D telemetry run on local seeded data. Full deployments connect devices automatically via WebRTC P2P + TinyBase CRDT/HLC.'
          }}
        </p>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.status-container {
  position: relative;
  display: flex;
  align-items: center;
}

.demo-status-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
  background: var(--card);
  color: var(--status-success);
  border: 1px solid var(--status-success-border);
  cursor: pointer;
  transition: background-color 220ms ease, border-color 220ms ease;
}

.demo-status-btn:hover {
  background: var(--status-success-bg);
  border-color: var(--primary);
}

.status-icon {
  font-size: 16px;
}

.demo-status-popover {
  position: fixed;
  width: min(320px, calc(100vw - 24px));
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--popover, #161b20);
  color: var(--foreground);
  box-shadow: var(--shadow-3);
  z-index: 2300;
}

.demo-pop-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 700;
  margin-bottom: 6px;
}

.demo-pop-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
}
</style>
