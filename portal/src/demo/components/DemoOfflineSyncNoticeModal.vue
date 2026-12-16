<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps<{
  visible: boolean;
  eventId?: string;
}>();

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void;
  (e: 'eventImported', eventId: string): void;
}>();

const { locale } = useI18n();
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));

function close() {
  emit('update:visible', false);
}

function onKeyDown(e: KeyboardEvent) {
  if (props.visible && e.key === 'Escape') close();
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <div v-if="props.visible" class="demo-modal-overlay" @click.self="close">
      <div class="demo-modal-card" role="dialog" aria-modal="true">
        <div class="demo-modal-header">
          <div class="demo-modal-title-row">
            <span class="material-icons" style="color: var(--primary); font-size: 20px;">usb</span>
            <h3>{{ isZh ? '离线 U 盘冷备同步说明 (.sp27event / .sp27info)' : 'Air-Gapped USB Sync Overview' }}</h3>
          </div>
          <button type="button" class="demo-modal-close" @click="close">
            <span class="material-icons">close</span>
          </button>
        </div>

        <div class="demo-modal-body">
          <p class="demo-modal-lead">
            {{
              isZh
                ? '在线 Demo 未包含 CRDT 离线包导入导出内核。在无 Wi-Fi、无手机信号的物理隔离赛场，桌面端与手机端支持 3 步 U 盘灾备协同：'
                : 'The online Demo omits the CRDT packet import/export kernel. In completely air-gapped venues, ScoutingPro27 syncs via signed USB packets:'
            }}
          </p>
          <ul class="demo-modal-list">
            <li>
              <strong>.sp27event · {{ isZh ? '赛程底座包' : 'Event Bootstrap Package' }}</strong>
              <span>
                {{
                  isZh
                    ? '主机导出赛事元数据、赛程表与排班任务，离线设备导入后即可脱机打分。'
                    : 'Host exports event metadata, match schedule, and scout assignments for offline devices.'
                }}
              </span>
            </li>
            <li>
              <strong>.sp27info · {{ isZh ? 'ECDSA P-256 验签回传包' : 'ECDSA P-256 Signed Sync Packet' }}</strong>
              <span>
                {{
                  isZh
                    ? '每位侦察员提交的数据均附带设备私钥 ECDSA-SHA256 签名与 HLC 时钟锚点校验；即使经队友 U 盘代传，任何篡改记录均会被主机自动拦截。'
                    : 'Every scouting record carries an ECDSA P-256 author signature + HLC skew check so tampered records are rejected even when relayed by teammates.'
                }}
              </span>
            </li>
          </ul>
        </div>

        <div class="demo-modal-footer">
          <button type="button" class="demo-btn-primary" @click="close">
            {{ isZh ? '关闭' : 'Close' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.demo-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 2200;
  background: color-mix(in srgb, var(--g-950) 76%, transparent);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.demo-modal-card {
  width: min(500px, 100%);
  border-radius: 14px;
  border: 1px solid var(--border-strong);
  background: var(--popover);
  color: var(--foreground);
  box-shadow: var(--shadow-3);
  overflow: hidden;
}

.demo-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
}

.demo-modal-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.demo-modal-title-row h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
}

.demo-modal-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition: color 220ms ease, background-color 220ms ease;
}

.demo-modal-close:hover {
  color: var(--foreground);
  background: var(--surface-hover);
}

.demo-modal-body {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.demo-modal-lead {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-muted);
}

.demo-modal-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-modal-list li {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--border);
  background: var(--card);
  font-size: 12.5px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.demo-modal-list span {
  color: var(--text-muted);
}

.demo-modal-footer {
  display: flex;
  justify-content: flex-end;
  padding: 12px 18px;
  border-top: 1px solid var(--border);
  background: var(--card);
}

.demo-btn-primary {
  padding: 8px 18px;
  border-radius: 8px;
  border: none;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: opacity 220ms ease;
}

.demo-btn-primary:hover {
  opacity: 0.9;
}
</style>
