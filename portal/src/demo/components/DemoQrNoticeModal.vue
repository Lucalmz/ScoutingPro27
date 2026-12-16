<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps<{
  modelValue: boolean;
  inviteCode: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { locale } = useI18n();
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));

function close() {
  emit('update:modelValue', false);
}

function onKeyDown(e: KeyboardEvent) {
  if (props.modelValue && e.key === 'Escape') close();
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <div v-if="props.modelValue" class="demo-modal-overlay" @click.self="close">
      <div class="demo-modal-card" role="dialog" aria-modal="true">
        <div class="demo-modal-header">
          <div class="demo-modal-title-row">
            <span class="material-icons" style="color: var(--primary); font-size: 20px;">qr_code_2</span>
            <h3>{{ isZh ? '手机扫码入队说明 (QR + SAS)' : 'Mobile QR Pairing Overview' }}</h3>
          </div>
          <button type="button" class="demo-modal-close" @click="close">
            <span class="material-icons">close</span>
          </button>
        </div>

        <div class="demo-modal-body">
          <div class="demo-code-pill">
            <span>{{ isZh ? '示例邀请码' : 'Demo Event Code' }}</span>
            <strong>{{ props.inviteCode }}</strong>
          </div>
          <p class="demo-modal-lead">
            {{
              isZh
                ? '在线 Demo 已省略 WebRTC 信令与多机同步内核。在正式部署中，主机可生成两类零配置接入二维码：'
                : 'Live WebRTC signaling and multi-device pairing are omitted in the online Demo. In full deployments, Host generates two zero-config QR flows:'
            }}
          </p>
          <ul class="demo-modal-list">
            <li>
              <strong>{{ isZh ? '1. 局域网零外网直连 (LAN Direct)' : '1. Zero-Internet LAN Direct' }}</strong>
              <span>
                {{
                  isZh
                    ? '手机扫描主机局域网 IP 二维码，通过本地 Javalin 服务与内嵌信令完成直连，赛场断网仍毫秒级同步。'
                    : 'Phones scan the Host LAN URL to pair over local Wi-Fi/hotspot with zero internet access.'
                }}
              </span>
            </li>
            <li>
              <strong>{{ isZh ? '2. 云端 PWA + ECDH SAS 核验' : '2. Cloud PWA + ECDH P-256 SAS' }}</strong>
              <span>
                {{
                  isZh
                    ? '经 EMQX WSS 或 IPv6 P2P 打洞建立连接，双方屏幕比对 4 位 SAS 指纹后即可建立端到端 CRDT 通道。'
                    : 'Connects over EMQX WSS or IPv6 P2P with 4-digit ECDH SAS verification before syncing.'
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
  width: min(490px, 100%);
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

.demo-code-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-radius: 9px;
  border: 1px solid var(--status-success-border);
  background: var(--status-success-bg);
  font-size: 12.5px;
}

.demo-code-pill strong {
  font-family: var(--font-mono);
  font-size: 15px;
  color: var(--primary);
  letter-spacing: 1px;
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
