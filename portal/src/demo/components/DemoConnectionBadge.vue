<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

const { locale } = useI18n();
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));
const open = ref(false);
const wrapRef = ref<HTMLElement | null>(null);

function onDocClick(e: MouseEvent) {
  if (!open.value || !wrapRef.value) return;
  if (!wrapRef.value.contains(e.target as Node)) {
    open.value = false;
  }
}

onMounted(() => document.addEventListener('click', onDocClick));
onUnmounted(() => document.removeEventListener('click', onDocClick));
</script>

<template>
  <div ref="wrapRef" class="status-container">
    <button
      type="button"
      class="connection-status connected demo-status-btn"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="material-icons status-icon">science</span>
      <span class="status-label">{{ isZh ? 'Demo 本地数据' : 'Local Demo' }}</span>
    </button>

    <div v-if="open" class="demo-status-popover" role="dialog">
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
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: min(320px, 85vw);
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--popover);
  color: var(--foreground);
  box-shadow: var(--shadow-3);
  z-index: 120;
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
