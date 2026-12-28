<script setup lang="ts">
import { computed, ref, watch, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import { useToastStore } from '@/stores/toast'
import type { AiChatMessage } from '@/types'
import { renderMarkdown } from '@/utils/markdown'
import { applyTeamChipsToHtml } from '@/components/ai/teamMatcher'
import { stripTurboActionBlocks } from '@/components/ai/turboAgent'
import { StreamingSpeechSynthesizer } from '@/components/ai/voice/audioEngine'
import MotionPresence from '@/components/common/MotionPresence.vue'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import { BLUR_CROSSFADE, ICON_SWAP, INLINE_REVEAL } from '@/utils/motion'
import { hapticLight, hapticMedium, hapticWarning } from '@/utils/haptics'

const props = defineProps<{
  message: AiChatMessage
  isStreaming: boolean
  isLatestAssistant: boolean
  knownTeamRegex: RegExp | null
  followUpSuggestions?: Array<{ label: string; prompt: string }>
}>()

const emit = defineEmits<{
  teamClick: [teamNumber: number]
  teamHover: [payload: { teamNumber: number; anchorRect: DOMRect }]
  teamLeave: []
  regenerate: [messageId: string]
  editResend: [payload: { messageId: string; newContent: string }]
  deleteMessage: [messageId: string]
  sendFollowUp: [prompt: string]
}>()

const { t, locale } = useI18n()
const toastStore = useToastStore()

const isSpeakingAloud = ref(false)
const canSpeakAloud = computed(() => typeof window !== 'undefined' && 'speechSynthesis' in window)
const localTts = new StreamingSpeechSynthesizer({
  locale: locale.value,
  onSpeakingChange: val => {
    isSpeakingAloud.value = val
  }
})

const parsedAssistantDisplay = computed(() =>
  stripTurboActionBlocks(props.message.content || '')
)

const displayText = computed(() =>
  props.message.role === 'assistant'
    ? parsedAssistantDisplay.value.displayContent
    : (props.message.content || '')
)

const hasDisplayContent = computed(() => Boolean(displayText.value.trim()))

function toggleReadAloud() {
  if (isSpeakingAloud.value) {
    localTts.stop()
    return
  }
  if (!hasDisplayContent.value) return
  localTts.setLocale(locale.value)
  localTts.speakText(displayText.value)
}

// Thinking panel toggle + live elapsed timer while reasoning streams
const hasAutoCollapsed = ref(false)
const thinkingExpanded = ref(props.isStreaming && !hasDisplayContent.value)
const thinkingElapsedMs = ref(0)
let thinkingTimer: ReturnType<typeof setInterval> | null = null
let thinkingStartMs: number | null = null

watch(
  () => [props.isStreaming, props.message.reasoning, displayText.value] as const,
  ([streaming, reasoning, content]) => {
    if (streaming && reasoning && !content) {
      if (!thinkingStartMs) thinkingStartMs = Date.now()
      if (!thinkingExpanded.value && !hasAutoCollapsed.value) {
        thinkingExpanded.value = true
      }
      if (!thinkingTimer) {
        thinkingTimer = setInterval(() => {
          if (thinkingStartMs) {
            thinkingElapsedMs.value = Date.now() - thinkingStartMs
          }
        }, 200)
      }
    } else {
      if (thinkingTimer) {
        clearInterval(thinkingTimer)
        thinkingTimer = null
      }
      if (content && thinkingExpanded.value && !hasAutoCollapsed.value) {
        thinkingExpanded.value = false
        hasAutoCollapsed.value = true
      }
      if (!streaming && !hasAutoCollapsed.value && reasoning) {
        thinkingExpanded.value = false
        hasAutoCollapsed.value = true
      }
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  if (thinkingTimer) clearInterval(thinkingTimer)
  localTts.stop()
})

const displayThinkingSec = computed(() => {
  const ms = props.message.reasoningDurationMs ?? thinkingElapsedMs.value
  return (Math.max(100, ms) / 1000).toFixed(1)
})

const isReasoningPhase = computed(
  () => props.isStreaming && Boolean(props.message.reasoning) && !hasDisplayContent.value
)

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Render HTML safely: apply team chips immediately during and after streaming
const renderedAssistantHtml = computed(() => {
  const content = parsedAssistantDisplay.value.displayContent
  if (!content) return ''
  try {
    const html = renderMarkdown(content, { copyLabel: t('ai.btn_copy_code') })
    return applyTeamChipsToHtml(html, props.knownTeamRegex)
  } catch {
    return escapeHtml(content)
  }
})

const turboSuccessCount = computed(
  () => (props.message.turboActions || []).filter(a => a.status === 'success').length
)
const turboActingUser = computed(
  () => (props.message.turboActions || []).find(a => a.actedAsUsername)?.actedAsUsername || ''
)

const renderedUserHtml = computed(() => {
  const content = props.message.content || ''
  return applyTeamChipsToHtml(escapeHtml(content), props.knownTeamRegex)
})

// Copy message state
const copied = ref(false)
async function copyWholeMessage() {
  if (!hasDisplayContent.value) return
  try {
    await navigator.clipboard.writeText(displayText.value)
    copied.value = true
    toastStore.showToast(t('ai.msg_copied'), 'success')
    setTimeout(() => {
      copied.value = false
    }, 1800)
  } catch (e) {
    console.error('Copy failed', e)
  }
}

// Inline edit state
const isEditing = ref(false)
const editText = ref('')
const editTextareaRef = ref<HTMLTextAreaElement | null>(null)

function startEditing() {
  isEditing.value = true
  editText.value = props.message.content
  nextTick(() => editTextareaRef.value?.focus())
}

function cancelEditing() {
  isEditing.value = false
  editText.value = ''
}

function submitEdit() {
  const clean = editText.value.trim()
  if (!clean) return
  isEditing.value = false
  emit('editResend', { messageId: props.message.id, newContent: clean })
}

// Event delegation on message body: team chips & fenced code copy buttons
function onBubbleClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (!target) return

  const copyBtn = target.closest<HTMLButtonElement>('[data-code-copy]')
  if (copyBtn) {
    const block = copyBtn.closest('.md-code-block')
    const codeText = block?.querySelector('pre code')?.textContent || ''
    navigator.clipboard.writeText(codeText).then(() => {
      const orig = copyBtn.textContent || t('ai.btn_copy_code')
      copyBtn.textContent = t('ai.code_copied_short')
      toastStore.showToast(t('ai.code_copied'), 'success')
      setTimeout(() => {
        copyBtn.textContent = orig
      }, 1500)
    }).catch(() => {})
    return
  }

  const chip = target.closest<HTMLElement>('[data-team]')
  if (chip?.dataset['team']) {
    emit('teamClick', Number(chip.dataset['team']))
  }
}

function onBubbleKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  const target = e.target as HTMLElement | null
  const chip = target?.closest<HTMLElement>('[data-team]')
  if (chip?.dataset['team']) {
    e.preventDefault()
    emit('teamClick', Number(chip.dataset['team']))
  }
}

function onBubbleMouseOver(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  const chip = target?.closest<HTMLElement>('[data-team]')
  if (chip?.dataset['team']) {
    emit('teamHover', {
      teamNumber: Number(chip.dataset['team']),
      anchorRect: chip.getBoundingClientRect()
    })
  }
}

function onBubbleMouseOut(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (target?.closest('[data-team]')) {
    emit('teamLeave')
  }
}

const durationText = computed(() => {
  if (!props.message.durationMs) return ''
  return `${(props.message.durationMs / 1000).toFixed(1)}s`
})
</script>

<template>
  <article
    class="copilot-message"
    :class="message.role === 'user' ? 'is-user' : 'is-assistant'"
  >
    <!-- Role & Model Meta Header -->
    <div class="msg-role-bar">
      <span class="msg-role-dot"></span>
      <span class="msg-role-label">
        {{ message.role === 'user' ? t('ai.role_you') : (message.profileName || t('ai.role_copilot')) }}
      </span>
      <span v-if="message.role === 'assistant' && message.modelName" class="msg-model-pill">
        {{ message.modelName }}
      </span>
      <span v-if="message.role === 'assistant' && message.aiMode === 'turbo'" class="msg-turbo-pill">
        <span class="material-icons" aria-hidden="true">bolt</span>
        <span>{{ t('ai.mode_turbo') }}</span>
      </span>
      <span v-if="message.viaVoice" class="msg-voice-pill">
        <span class="material-icons" aria-hidden="true">mic</span>
        <span>{{ t('ai.voice.badge_voice') }}</span>
      </span>
      <span v-if="message.contextSummary && message.role === 'assistant'" class="msg-ctx-pill">
        · {{ message.contextSummary }}
      </span>
    </div>

    <!-- Main Bubble -->
    <div
      class="msg-bubble"
      @click="onBubbleClick"
      @keydown="onBubbleKeydown"
      @mouseover="onBubbleMouseOver"
      @mouseout="onBubbleMouseOut"
    >
      <!-- Inline Edit Mode (User) / Message Content -->
      <MotionPresence mode="popLayout">
        <motion.div
          v-if="isEditing"
          key="msg-edit-box"
          class="inline-edit-box"
          v-bind="BLUR_CROSSFADE"
        >
          <textarea
            ref="editTextareaRef"
            v-model="editText"
            class="inline-edit-textarea"
            rows="3"
            @keydown.ctrl.enter.prevent="submitEdit"
            @keydown.meta.enter.prevent="submitEdit"
            @keydown.esc="cancelEditing"
          ></textarea>
          <div class="inline-edit-actions">
            <button type="button" class="btn-edit-cancel" @click="cancelEditing">{{ t('ai.btn_cancel_edit') }}</button>
            <button type="button" class="btn-edit-resend" @click="submitEdit">{{ t('ai.btn_submit_edit') }}</button>
          </div>
        </motion.div>

        <!-- User Message -->
        <motion.div
          v-else-if="message.role === 'user'"
          key="msg-user-text"
          class="user-text"
          v-bind="BLUR_CROSSFADE"
          v-html="renderedUserHtml"
        />

        <!-- Assistant Message -->
        <motion.div
          v-else
          key="msg-assistant-content"
          class="assistant-content-wrap"
          v-bind="BLUR_CROSSFADE"
        >
          <!-- Deep Thinking Accordion -->
          <div v-if="message.reasoning" class="thinking-accordion">
            <button
              type="button"
              class="thinking-toggle"
              :aria-expanded="thinkingExpanded"
              @click="thinkingExpanded = !thinkingExpanded"
            >
              <span v-if="isReasoningPhase" class="thinking-pulse"></span>
              <span class="material-icons" style="font-size: 14px;">psychology</span>
              <span>
                {{
                  isReasoningPhase
                    ? t('ai.thinking_live', { sec: displayThinkingSec })
                    : t('ai.thinking_done', { sec: displayThinkingSec })
                }}
              </span>
              <span
                class="material-icons thinking-chevron"
                :class="{ rotated: thinkingExpanded }"
              >
                expand_more
              </span>
            </button>
            <MotionCollapse :open="thinkingExpanded">
              <div class="thinking-body">{{ message.reasoning }}</div>
            </MotionCollapse>
          </div>

          <!-- Waiting indicator before first token -->
          <div v-if="isStreaming && !hasDisplayContent && !parsedAssistantDisplay.hasPendingBlock && !message.reasoning" class="thinking-toggle" style="padding: 2px 0;">
            <span class="thinking-pulse"></span>
            <span>{{ t('ai.generating') }}</span>
          </div>

          <!-- Rendered Markdown Answer -->
          <div v-if="parsedAssistantDisplay.displayContent" class="markdown-body" v-html="renderedAssistantHtml"></div>
          <span v-if="isStreaming && parsedAssistantDisplay.displayContent && !parsedAssistantDisplay.hasPendingBlock" class="streaming-caret" aria-hidden="true"></span>

          <MotionPresence>
            <motion.div
              v-if="isStreaming && parsedAssistantDisplay.hasPendingBlock"
              key="turbo-pending-chip"
              class="turbo-pending-chip"
              v-bind="INLINE_REVEAL"
            >
              <span class="thinking-pulse"></span>
              <span class="material-icons" aria-hidden="true">bolt</span>
              <span>{{ t('ai.turbo_preparing_actions') }}</span>
            </motion.div>
          </MotionPresence>

          <MotionPresence>
            <motion.div
              v-if="message.turboActions && message.turboActions.length > 0"
              key="turbo-receipt-card"
              class="turbo-receipt-card"
              v-bind="INLINE_REVEAL"
            >
              <div class="turbo-receipt-header">
                <span class="material-icons" aria-hidden="true">bolt</span>
                <span class="turbo-receipt-title">
                  {{ t('ai.turbo_receipt_title', { ok: turboSuccessCount, total: message.turboActions.length }) }}
                </span>
                <span v-if="turboActingUser" class="turbo-receipt-actor">
                  {{ t('ai.turbo_acted_as', { user: turboActingUser }) }}
                </span>
              </div>
              <ul class="turbo-receipt-list">
                <li
                  v-for="act in message.turboActions"
                  :key="act.id"
                  class="turbo-receipt-item"
                  :class="`is-${act.status}`"
                >
                  <span class="material-icons turbo-act-icon" aria-hidden="true">
                    {{ act.status === 'success' ? 'check_circle' : act.status === 'error' ? 'error' : 'hourglass_top' }}
                  </span>
                  <div class="turbo-act-body">
                    <div class="turbo-act-summary">{{ act.summary }}</div>
                    <div v-if="act.detail" class="turbo-act-detail">{{ act.detail }}</div>
                    <div v-if="act.error" class="turbo-act-error">{{ act.error }}</div>
                  </div>
                </li>
              </ul>
            </motion.div>
          </MotionPresence>

          <MotionPresence>
            <motion.div
              v-if="message.stopped"
              key="msg-stopped-note"
              class="msg-stopped-note"
              v-bind="INLINE_REVEAL"
            >{{ t('ai.stopped_by_user') }}</motion.div>
          </MotionPresence>

          <MotionPresence>
            <motion.div
              v-if="message.error"
              key="msg-error-banner"
              class="msg-error-banner"
              v-bind="INLINE_REVEAL"
            >
              <span class="material-icons" style="font-size: 15px;">error_outline</span>
              <span>{{ message.error }}</span>
            </motion.div>
          </MotionPresence>
        </motion.div>
      </MotionPresence>
    </div>

    <!-- Bottom Action Bar & Usage Stats -->
    <div v-if="!isEditing" class="msg-footer-bar">
      <div v-if="message.role === 'assistant' && !isStreaming" class="msg-meta-stats">
        <span v-if="durationText">{{ durationText }}</span>
        <span
          v-if="message.usage && (message.usage.totalTokens || message.usage.promptTokens)"
          :title="message.usage.thoughtsTokens ? t('ai.usage_thinking_tokens', { tokens: message.usage.thoughtsTokens }) : undefined"
        >
          {{ t('ai.usage_io', { in: message.usage.promptTokens || 0, out: message.usage.completionTokens || 0 }) }}
        </span>
      </div>

      <div v-if="!isStreaming" class="msg-actions-row">
        <button
          v-if="message.role === 'user'"
          type="button"
          class="btn-msg-act"
          :title="t('ai.btn_edit_prompt')"
          :aria-label="t('ai.btn_edit_prompt')"
          @click="hapticLight(); startEditing()"
        >
          <span class="material-icons" aria-hidden="true">edit</span>
        </button>
        <button
          v-if="hasDisplayContent"
          type="button"
          class="btn-msg-act"
          :class="{ copied }"
          :title="t('ai.btn_copy')"
          :aria-label="t('ai.btn_copy')"
          @click="hapticLight(); copyWholeMessage()"
        >
          <span class="icon-swap-slot">
            <MotionPresence mode="popLayout">
              <motion.span
                :key="copied ? 'check' : 'copy'"
                class="material-icons"
                aria-hidden="true"
                v-bind="ICON_SWAP"
              >
                {{ copied ? 'check' : 'content_copy' }}
              </motion.span>
            </MotionPresence>
          </span>
        </button>
        <button
          v-if="canSpeakAloud && message.role === 'assistant' && hasDisplayContent"
          type="button"
          class="btn-msg-act"
          :class="{ speaking: isSpeakingAloud }"
          :aria-pressed="isSpeakingAloud"
          :aria-label="isSpeakingAloud ? t('ai.voice.read_aloud_stop') : t('ai.voice.read_aloud')"
          :title="isSpeakingAloud ? t('ai.voice.read_aloud_stop') : t('ai.voice.read_aloud')"
          @click="hapticLight(); toggleReadAloud()"
        >
          <span class="material-icons" aria-hidden="true">{{ isSpeakingAloud ? 'stop_circle' : 'volume_up' }}</span>
        </button>
        <button
          v-if="message.role === 'assistant'"
          type="button"
          class="btn-msg-act"
          :title="t('ai.btn_regenerate')"
          :aria-label="t('ai.btn_regenerate')"
          @click="hapticMedium(); emit('regenerate', message.id)"
        >
          <span class="material-icons" aria-hidden="true">refresh</span>
        </button>
        <button
          type="button"
          class="btn-msg-act"
          :title="t('ai.btn_delete')"
          :aria-label="t('ai.btn_delete')"
          @click="hapticWarning(); emit('deleteMessage', message.id)"
        >
          <span class="material-icons" aria-hidden="true">delete_outline</span>
        </button>
      </div>
    </div>

    <!-- Instant Contextual Follow-Up Chips -->
    <MotionPresence>
      <motion.div
        v-if="isLatestAssistant && !isStreaming && followUpSuggestions && followUpSuggestions.length > 0"
        key="followup-chips"
        class="followup-chips"
        v-bind="INLINE_REVEAL"
      >
        <button
          v-for="s in followUpSuggestions"
          :key="s.label"
          type="button"
          class="followup-chip"
          @click="hapticLight(); emit('sendFollowUp', s.prompt)"
        >
          <span class="material-icons" aria-hidden="true">subdirectory_arrow_right</span>
          <span>{{ s.label }}</span>
        </button>
      </motion.div>
    </MotionPresence>
  </article>
</template>

<style scoped src="./AiMessageItem.css"></style>
<style scoped>
/* Why: bounded position: relative slot keeps popLayout exiting icons anchored inside the button */
.icon-swap-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
}

.btn-edit-cancel,
.btn-edit-resend,
.thinking-toggle {
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-edit-cancel:active:not(:disabled),
.btn-edit-resend:active:not(:disabled) {
  transform: scale(0.96);
}
</style>
