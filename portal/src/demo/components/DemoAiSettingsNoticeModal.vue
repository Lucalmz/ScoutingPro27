<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAiStore } from '@/stores/ai';

const { locale } = useI18n();
const aiStore = useAiStore();

const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));

function onKeyDown(e: KeyboardEvent) {
  if (aiStore.settingsModalOpen && e.key === 'Escape') {
    aiStore.closeSettingsModal();
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <!-- Why: EventView latch-mounts this modal after the first click and expects the modal itself to toggle visibility. -->
    <div
      v-if="aiStore.settingsModalOpen"
      class="demo-modal-overlay"
      @click.self="aiStore.closeSettingsModal()"
    >
      <div class="demo-modal-card" role="dialog" aria-modal="true">
        <div class="demo-modal-header">
          <div class="demo-modal-title-row">
            <span class="material-icons" style="color: var(--status-ai); font-size: 20px;">tune</span>
            <h3>{{ isZh ? 'AI 模型配置说明 (BYOK)' : 'AI Provider Configuration (BYOK)' }}</h3>
          </div>
          <button type="button" class="demo-modal-close" @click="aiStore.closeSettingsModal()">
            <span class="material-icons">close</span>
          </button>
        </div>

        <div class="demo-modal-body">
          <p class="demo-modal-lead">
            {{
              isZh
                ? '在线 Demo 仅展示界面结构，不存储或代理外部大模型 API Key。在桌面完整版中，您可以配置多组模型档案并在侧栏一键热切换：'
                : 'The online Demo omits external LLM API proxying and key storage. In the full desktop deployment, you can configure encrypted multi-vendor profiles:'
            }}
          </p>

          <ul class="demo-modal-list">
            <li>
              <strong>OpenAI / DeepSeek / OpenRouter / Ollama:</strong>
              <span>
                {{
                  isZh
                    ? '支持自定义 Base URL、Reasoning Effort 与本地离线模型端点。'
                    : 'Custom Base URL, reasoning effort, and local offline endpoints.'
                }}
              </span>
            </li>
            <li>
              <strong>Google Gemini &amp; Live Voice:</strong>
              <span>
                {{
                  isZh
                    ? '原生接入 Gemini API 及低延迟双向全双工语音通道。'
                    : 'Native Gemini API + full-duplex real-time voice streaming.'
                }}
              </span>
            </li>
            <li>
              <strong>Anthropic Claude:</strong>
              <span>
                {{
                  isZh
                    ? '支持 Extended Thinking 思考预算与自定义系统提示词。'
                    : 'Supports Extended Thinking budget and custom tactical system prompts.'
                }}
              </span>
            </li>
          </ul>
        </div>

        <div class="demo-modal-footer">
          <button type="button" class="demo-btn-primary" @click="aiStore.closeSettingsModal()">
            {{ isZh ? '知道了' : 'Got it' }}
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
  border: 1px solid transparent;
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
  gap: 3px;
}

.demo-modal-list strong {
  color: var(--foreground);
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
