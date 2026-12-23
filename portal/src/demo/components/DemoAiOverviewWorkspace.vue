<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAiStore } from '@/stores/ai';

const props = withDefaults(
  defineProps<{
    eventId: string;
    mode?: 'dock' | 'mobile';
  }>(),
  {
    mode: 'dock',
  },
);

const { locale } = useI18n();
const aiStore = useAiStore();

const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'));

const featureCards = computed(() =>
  isZh.value
    ? [
        {
          icon: 'hub',
          title: '多协议自带密钥 (BYOK)',
          desc: '支持 OpenAI、Anthropic Claude、Google Gemini、DeepSeek 及本地 Ollama；API Key 由 Java 后端 AES-256-GCM 加密托管，AiUrlGuard 对 HTTP/WS/代理统一拦截 SSRF。',
        },
        {
          icon: 'data_object',
          title: '28K 字符赛事上下文注入',
          desc: '自动聚合赛事 SP-NP OPR 榜单、Cycle 耗时、Pit 展位硬件与 Brag 吹牛审计指数，一键锁定单队、单场或季后赛推演提问。',
        },
        {
          icon: 'bolt',
          title: 'Ask 只读 / ⚡ 25 原生工具 Turbo',
          desc: 'Ask 模式严格只读；Turbo 提供 25 个原生工具（ReAct 最多 5 步），带批次预检暂存、高危动作二次确认卡与一键 LWW 逆序回滚（支持重创建字段 ID 重映射）。',
        },
        {
          icon: 'graphic_eq',
          title: '全双工实时语音与原生工具调用',
          desc: '支持 Gemini Live Duplex 1（Live Interactions API）、Gemini Live 1 与 OpenAI Realtime 双向语音，具备 200ms 静音保活、自动 VAD 打断与语音中原生工具调用。',
        },
      ]
    : [
        {
          icon: 'hub',
          title: 'Multi-Protocol BYOK Vault',
          desc: 'Supports OpenAI, Anthropic Claude, Google Gemini, DeepSeek, and local Ollama. Keys are AES-256-GCM encrypted in Java with AiUrlGuard SSRF checks across HTTP/WS/proxies.',
        },
        {
          icon: 'data_object',
          title: '28K Grounded Tournament Context',
          desc: 'Injects live SP-NP OPR rankings, Cycle Pace, Pit specs, and Brag Index into prompts—or scope directly to a team, match, or playoff bracket.',
        },
        {
          icon: 'bolt',
          title: 'Ask Read-Only vs ⚡ 25 Native Tools',
          desc: 'Ask mode stays strictly read-only; Turbo exposes 25 native tools (ReAct max 5 steps) with preflight batch staging, risk-tiered confirmation cards, and one-click LWW undo.',
        },
        {
          icon: 'graphic_eq',
          title: 'Full-Duplex Voice & Live Tool Calls',
          desc: 'Connects to Gemini Live Duplex 1 (Live Interactions API), Gemini Live 1, or OpenAI Realtime with 200ms silence keepalive, VAD barge-in, and native voice tool calling.',
        },
      ],
);
</script>

<template>
  <div class="demo-ai-workspace">
    <header class="demo-ai-header">
      <div class="demo-ai-title-wrap">
        <span class="material-icons demo-ai-icon">auto_awesome</span>
        <div>
          <h3 class="demo-ai-title">AI Copilot</h3>
          <span class="demo-ai-subtitle">
            {{ isZh ? '在线 Demo · 基础功能说明' : 'Online Demo · Feature Overview' }}
          </span>
        </div>
      </div>

      <div v-if="props.mode === 'dock'" class="demo-ai-actions">
        <button
          type="button"
          class="demo-ai-icon-btn"
          :title="aiStore.isDockExpanded ? (isZh ? '收窄侧栏' : 'Restore width') : isZh ? '展开侧栏' : 'Expand dock'"
          @click="aiStore.toggleDockExpanded()"
        >
          <span class="material-icons">{{ aiStore.isDockExpanded ? 'close_fullscreen' : 'open_in_full' }}</span>
        </button>
        <button
          type="button"
          class="demo-ai-icon-btn"
          :title="isZh ? '关闭 AI 侧栏' : 'Close AI Dock'"
          @click="aiStore.setDockOpen(false)"
        >
          <span class="material-icons">close</span>
        </button>
      </div>
    </header>

    <div class="demo-ai-body">
      <div class="demo-ai-banner">
        <span class="material-icons demo-ai-banner-icon">info</span>
        <p class="demo-ai-banner-text">
          {{
            isZh
              ? '当前为纯静态在线体验 Demo，未连接本地后端密钥代理与 AI 推理接口，AI 对话与实时语音已替换为功能说明。下载桌面完整版并配置自有 API Key 后即可启用全部 AI Copilot 能力。'
              : 'Live LLM streaming, API key proxy, and voice WebSockets are disabled in the static online Demo. Install the desktop host and bring your own API key to unlock full AI Copilot features.'
          }}
        </p>
      </div>

      <div v-if="aiStore.demoContextHint" class="demo-ai-context-hint">
        <div class="demo-ai-context-badge">
          <span class="material-icons" style="font-size: 14px;">gps_fixed</span>
          <span>{{ aiStore.demoContextHint.label }}</span>
        </div>
        <p class="demo-ai-context-text">{{ aiStore.demoContextHint.detail }}</p>
      </div>

      <div class="demo-ai-cards">
        <article v-for="card in featureCards" :key="card.title" class="demo-ai-card">
          <div class="demo-ai-card-head">
            <span class="material-icons demo-ai-card-icon">{{ card.icon }}</span>
            <h4 class="demo-ai-card-title">{{ card.title }}</h4>
          </div>
          <p class="demo-ai-card-desc">{{ card.desc }}</p>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
.demo-ai-workspace {
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 100%;
  background: var(--surface);
  color: var(--foreground);
}

.demo-ai-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  flex-shrink: 0;
}

.demo-ai-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.demo-ai-icon {
  font-size: 20px;
  color: var(--status-ai);
}

.demo-ai-title {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--foreground);
  line-height: 1.2;
}

.demo-ai-subtitle {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
}

.demo-ai-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.demo-ai-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--muted-foreground);
  cursor: pointer;
  transition: color 220ms ease, border-color 220ms ease, background-color 220ms ease;
}

.demo-ai-icon-btn:hover {
  color: var(--foreground);
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.demo-ai-icon-btn .material-icons {
  font-size: 16px;
}

.demo-ai-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.demo-ai-banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--status-ai-border);
  background: var(--status-ai-bg);
}

.demo-ai-banner-icon {
  font-size: 18px;
  color: var(--status-ai);
  flex-shrink: 0;
  margin-top: 1px;
}

.demo-ai-banner-text {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--foreground);
}

.demo-ai-context-hint {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid var(--status-success-border);
  background: var(--status-success-bg);
}

.demo-ai-context-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 700;
  font-family: var(--font-mono);
  color: var(--primary);
}

.demo-ai-context-text {
  margin: 5px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--foreground);
}

.demo-ai-cards {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-ai-card {
  padding: 12px 13px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--card);
}

.demo-ai-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.demo-ai-card-icon {
  font-size: 17px;
  color: var(--primary);
}

.demo-ai-card-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}

.demo-ai-card-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
}
</style>
