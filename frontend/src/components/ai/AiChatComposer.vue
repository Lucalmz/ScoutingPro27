<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import type { AiAssistantMode, AiThinkingMode } from '@/types'
import { THINKING_MODE_CONFIG, THINKING_MODE_ORDER } from '@/components/ai/constants'
import { SLASH_COMMANDS, type SlashCommandItem } from '@/components/ai/personas'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  ICON_SWAP,
  SPRING_LINEAR_CARD,
  isReducedMotionPreferred
} from '@/utils/motion'
import { hapticMedium, hapticSelection } from '@/utils/haptics'

export interface KnownTeamOption {
  teamNumber: number
  name?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    isStreaming: boolean
    disabled?: boolean
    knownTeams: KnownTeamOption[]
    activeProfileLabel?: string
    aiMode?: AiAssistantMode
    thinkingMode?: AiThinkingMode
    voiceSupported?: boolean
    voiceActive?: boolean
    voiceTooltip?: string
  }>(),
  {
    aiMode: 'ask',
    thinkingMode: 'off'
  }
)

const emit = defineEmits<{
  'update:modelValue': [val: string]
  'update:aiMode': [mode: AiAssistantMode]
  'update:thinkingMode': [mode: AiThinkingMode]
  send: [text: string]
  stop: []
  addFocusTeam: [teamNumber: number]
  startVoice: []
}>()

const { t, locale } = useI18n()
const isZh = computed(() => (locale.value || 'zh').toLowerCase().startsWith('zh'))

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const isComposing = ref(false)
const activeSuggestionIndex = ref(0)

const thinkingAnchorRef = ref<HTMLElement | null>(null)
const thinkingTriggerRef = ref<HTMLButtonElement | null>(null)
const thinkingOpen = ref(false)
const thinkingHighlightIndex = ref(0)

function getThinkingLevelBars(mode: AiThinkingMode): number {
  switch (mode) {
    case 'low':
      return 1
    case 'medium':
      return 2
    case 'high':
      return 3
    case 'off':
    default:
      return 0
  }
}

function getThinkingBudgetBadge(mode: AiThinkingMode): string {
  const budget = THINKING_MODE_CONFIG[mode].thinkingBudget
  if (budget <= 0) return '—'
  return budget >= 1024 ? `${Math.round(budget / 1024)}k` : String(budget)
}

function toggleThinkingPopover() {
  if (props.disabled) return
  const next = !thinkingOpen.value
  thinkingOpen.value = next
  if (next) {
    const idx = THINKING_MODE_ORDER.indexOf(props.thinkingMode)
    thinkingHighlightIndex.value = idx >= 0 ? idx : 0
  }
}

function closeThinkingPopover(restoreFocus = false) {
  if (!thinkingOpen.value) return
  thinkingOpen.value = false
  if (restoreFocus) {
    nextTick(() => {
      thinkingTriggerRef.value?.focus({ preventScroll: true })
    })
  }
}

function selectThinkingMode(mode: AiThinkingMode) {
  emit('update:thinkingMode', mode)
  thinkingOpen.value = false
  nextTick(() => {
    thinkingTriggerRef.value?.focus({ preventScroll: true })
  })
}

function handleThinkingTriggerKeydown(e: KeyboardEvent) {
  if (props.disabled) return
  const len = THINKING_MODE_ORDER.length
  if (e.key === 'Escape') {
    if (thinkingOpen.value) {
      e.preventDefault()
      closeThinkingPopover(true)
    }
    return
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (!thinkingOpen.value) {
      const idx = THINKING_MODE_ORDER.indexOf(props.thinkingMode)
      thinkingHighlightIndex.value = idx >= 0 ? idx : 0
      thinkingOpen.value = true
    } else {
      thinkingHighlightIndex.value = (thinkingHighlightIndex.value + 1) % len
    }
    return
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (!thinkingOpen.value) {
      const idx = THINKING_MODE_ORDER.indexOf(props.thinkingMode)
      thinkingHighlightIndex.value = idx >= 0 ? idx : 0
      thinkingOpen.value = true
    } else {
      thinkingHighlightIndex.value = (thinkingHighlightIndex.value - 1 + len) % len
    }
    return
  }
  if ((e.key === 'Enter' || e.key === ' ') && thinkingOpen.value) {
    e.preventDefault()
    const hit = THINKING_MODE_ORDER[thinkingHighlightIndex.value]
    if (hit) selectThinkingMode(hit)
  }
}

function onDocClickClose(e: MouseEvent) {
  if (!thinkingOpen.value) return
  const target = e.target as HTMLElement | null
  if (!target || !thinkingAnchorRef.value?.contains(target)) {
    thinkingOpen.value = false
  }
}

watch(
  () => props.disabled,
  (isDisabled) => {
    if (isDisabled) thinkingOpen.value = false
  }
)

const modeSegRef = ref<HTMLElement | null>(null)
const modePillRef = ref<HTMLElement | null>(null)
const askBtnRef = ref<HTMLButtonElement | null>(null)
const turboBtnRef = ref<HTMLButtonElement | null>(null)
const modePillLayout = ref<{ left: number; width: number }>({ left: 0, width: 0 })
let activeModePillAnim: Animation | null = null
let modePillToken = 0
let modeSegResizeObserver: ResizeObserver | null = null
let composerMounted = false

const modePillStyle = computed(() => {
  if (modePillLayout.value.width <= 0) return undefined
  return {
    left: `${modePillLayout.value.left}px`,
    width: `${modePillLayout.value.width}px`
  }
})

function getModeButtonEl(mode: AiAssistantMode): HTMLButtonElement | null {
  return mode === 'turbo' ? turboBtnRef.value : askBtnRef.value
}

function measureButtonInTrack(btn: HTMLButtonElement | null): { left: number; width: number } | null {
  if (!btn) return null
  if (btn.offsetWidth > 0) {
    return {
      left: Math.round(btn.offsetLeft * 100) / 100,
      width: Math.round(btn.offsetWidth * 100) / 100
    }
  }
  const seg = modeSegRef.value
  if (seg && typeof btn.getBoundingClientRect === 'function' && typeof seg.getBoundingClientRect === 'function') {
    const bRect = btn.getBoundingClientRect()
    const sRect = seg.getBoundingClientRect()
    if (bRect.width > 0) {
      return {
        left: Math.round((bRect.left - sRect.left - (seg.clientLeft || 0)) * 100) / 100,
        width: Math.round(bRect.width * 100) / 100
      }
    }
  }
  return null
}

function syncModePillLayout(mode: AiAssistantMode = props.aiMode): { left: number; width: number } | null {
  const box = measureButtonInTrack(getModeButtonEl(mode))
  if (!box) return null
  modePillLayout.value = box
  return box
}

function cancelModePillAnimation() {
  if (activeModePillAnim && typeof activeModePillAnim.cancel === 'function') {
    activeModePillAnim.cancel()
  }
  activeModePillAnim = null
  modePillRef.value?.style.removeProperty('will-change')
}

function readMidflightPillBox(prevMode: AiAssistantMode): { left: number; width: number } | null {
  const segEl = modeSegRef.value
  const pillEl = modePillRef.value
  if (
    activeModePillAnim &&
    segEl &&
    pillEl &&
    typeof segEl.getBoundingClientRect === 'function' &&
    typeof pillEl.getBoundingClientRect === 'function'
  ) {
    const segRect = segEl.getBoundingClientRect()
    const pillRect = pillEl.getBoundingClientRect()
    const segOffsetW = segEl.offsetWidth
    const scaleX = segOffsetW > 0 && segRect.width > 0 ? segRect.width / segOffsetW : 1
    if (pillRect.width > 0 && scaleX > 0) {
      return {
        left: (pillRect.left - segRect.left) / scaleX - (segEl.clientLeft || 0),
        width: pillRect.width / scaleX
      }
    }
  }
  return measureButtonInTrack(getModeButtonEl(prevMode)) ?? (modePillLayout.value.width > 0 ? { ...modePillLayout.value } : null)
}

watch(
  () => props.aiMode,
  async (next, prev) => {
    if (!prev || next === prev) return
    const token = ++modePillToken
    const fromBox = readMidflightPillBox(prev)
    cancelModePillAnimation()
    // Commit resting box synchronously before DOM flush so class (.is-turbo) and target bounds settle in one commit.
    syncModePillLayout(next)

    await nextTick()
    if (!composerMounted || token !== modePillToken) return

    const toBox = syncModePillLayout(next)
    if (!fromBox || !toBox || isReducedMotionPreferred()) return

    const el = modePillRef.value
    if (!el || typeof el.animate !== 'function') return

    const dx = Math.round((fromBox.left - toBox.left) * 100) / 100
    const sx = Math.max(0.2, Math.min(4, Math.round((fromBox.width / toBox.width) * 1000) / 1000))
    if (Math.abs(dx) < 0.5 && Math.abs(sx - 1) < 0.01) return

    el.style.willChange = 'transform'
    const anim = el.animate(
      [
        { transform: `translate3d(${dx}px, 0, 0) scale(${sx}, 0.94)` },
        { transform: 'translate3d(0px, 0, 0) scale(1, 1)' }
      ],
      {
        duration: 280,
        easing: SPRING_LINEAR_CARD,
        fill: 'none'
      }
    )
    activeModePillAnim = anim
    void Promise.resolve(anim?.finished)
      .catch(() => {})
      .finally(() => {
        if (token === modePillToken && activeModePillAnim === anim) {
          activeModePillAnim = null
          el.style.removeProperty('will-change')
        }
      })
  },
  { flush: 'pre' }
)

watch(locale, () => {
  void nextTick(() => {
    if (!activeModePillAnim) syncModePillLayout()
  })
})

onMounted(() => {
  composerMounted = true
  if (typeof document !== 'undefined') {
    document.addEventListener('click', onDocClickClose)
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (composerMounted && !activeModePillAnim) {
          syncModePillLayout()
        }
      })
    }
  }
  syncModePillLayout()
  if (typeof ResizeObserver !== 'undefined' && modeSegRef.value) {
    modeSegResizeObserver = new ResizeObserver(() => {
      if (composerMounted && !activeModePillAnim) {
        syncModePillLayout()
      }
    })
    modeSegResizeObserver.observe(modeSegRef.value)
  }
})

onActivated(() => {
  composerMounted = true
  void nextTick(() => {
    if (composerMounted && !activeModePillAnim) {
      syncModePillLayout()
    }
  })
})

onDeactivated(() => {
  modePillToken++
  cancelModePillAnimation()
})

onUnmounted(() => {
  composerMounted = false
  modePillToken++
  cancelModePillAnimation()
  modeSegResizeObserver?.disconnect()
  modeSegResizeObserver = null
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', onDocClickClose)
  }
})

function resizeTextarea() {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  const maxHeight = 148
  el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
}

watch(
  () => props.modelValue,
  () => nextTick(resizeTextarea),
  { immediate: true }
)

// Detect `@team` autocomplete at tail or `/` slash command at start
const atMatch = computed(() => {
  const val = props.modelValue
  const m = val.match(/(?:^|\s)@(\d{0,6})$/)
  return m ? m[1] || '' : null
})

const slashMatch = computed(() => {
  const val = props.modelValue
  if (!val.startsWith('/') || val.includes(' ') || val.includes('\n')) return null
  return val.toLowerCase()
})

const teamSuggestions = computed(() => {
  if (atMatch.value === null) return []
  const q = atMatch.value
  const list = props.knownTeams.filter(tm =>
    !q ? true : String(tm.teamNumber).startsWith(q) || (tm.name || '').toLowerCase().includes(q.toLowerCase())
  )
  return list.slice(0, 8)
})

const slashSuggestions = computed<SlashCommandItem[]>(() => {
  if (slashMatch.value === null) return []
  return SLASH_COMMANDS.filter(cmd => cmd.command.startsWith(slashMatch.value!))
})

const showingPopover = computed<'at' | 'slash' | null>(() => {
  if (teamSuggestions.value.length > 0 && atMatch.value !== null) return 'at'
  if (slashSuggestions.value.length > 0 && slashMatch.value !== null) return 'slash'
  return null
})

const lastPopoverKind = ref<'at' | 'slash'>('at')

watch(showingPopover, (nextKind) => {
  activeSuggestionIndex.value = 0
  if (nextKind) {
    lastPopoverKind.value = nextKind
  }
})

function pickTeamSuggestion(opt: KnownTeamOption) {
  const replaced = props.modelValue.replace(/@(\d{0,6})$/, `#${opt.teamNumber} `)
  emit('update:modelValue', replaced)
  emit('addFocusTeam', opt.teamNumber)
  nextTick(() => {
    textareaRef.value?.focus()
    resizeTextarea()
  })
}

function pickSlashSuggestion(cmd: SlashCommandItem) {
  const text = isZh.value ? cmd.templateZh : cmd.templateEn
  emit('update:modelValue', text)
  nextTick(() => {
    textareaRef.value?.focus()
    resizeTextarea()
  })
}

function handleKeydown(e: KeyboardEvent) {
  if (isComposing.value || e.isComposing || e.keyCode === 229) return

  if (showingPopover.value === 'at') {
    const len = teamSuggestions.value.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      activeSuggestionIndex.value = (activeSuggestionIndex.value + 1) % len
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      activeSuggestionIndex.value = (activeSuggestionIndex.value - 1 + len) % len
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      const hit = teamSuggestions.value[activeSuggestionIndex.value]
      if (hit) pickTeamSuggestion(hit)
      return
    }
  } else if (showingPopover.value === 'slash') {
    const len = slashSuggestions.value.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      activeSuggestionIndex.value = (activeSuggestionIndex.value + 1) % len
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      activeSuggestionIndex.value = (activeSuggestionIndex.value - 1 + len) % len
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      const hit = slashSuggestions.value[activeSuggestionIndex.value]
      if (hit) pickSlashSuggestion(hit)
      return
    }
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    if (!props.isStreaming && props.modelValue.trim()) {
      emit('send', props.modelValue)
    }
  }
}

function handleSendClick() {
  hapticMedium()
  if (props.isStreaming) {
    emit('stop')
    return
  }
  if (props.modelValue.trim()) {
    emit('send', props.modelValue)
  }
}
</script>

<template>
  <div class="composer-wrap">
    <!-- @ Team / Slash Autocomplete Popovers -->
    <LiquidMorphPopover
      :open="showingPopover === 'at' || showingPopover === 'slash'"
      anchor="bottom-center"
      class="composer-popover"
    >
      <template v-if="(showingPopover ?? lastPopoverKind) === 'at'">
        <div class="popover-caption">{{ t('ai.composer_at_hint') }}</div>
        <button
          v-for="(tm, idx) in teamSuggestions"
          :key="tm.teamNumber"
          type="button"
          class="popover-item"
          :class="{ active: idx === activeSuggestionIndex }"
          @mousedown.prevent="pickTeamSuggestion(tm)"
        >
          <span class="pop-team-num">#{{ tm.teamNumber }}</span>
          <span class="pop-team-name">{{ tm.name || '' }}</span>
        </button>
      </template>

      <template v-else>
        <div class="popover-caption">{{ t('ai.composer_slash_hint') }}</div>
        <button
          v-for="(cmd, idx) in slashSuggestions"
          :key="cmd.command"
          type="button"
          class="popover-item"
          :class="{ active: idx === activeSuggestionIndex }"
          @mousedown.prevent="pickSlashSuggestion(cmd)"
        >
          <code class="pop-cmd">{{ cmd.command }}</code>
          <span class="pop-cmd-label">{{ isZh ? cmd.labelZh : cmd.labelEn }}</span>
          <span class="pop-cmd-desc">{{ isZh ? cmd.descZh : cmd.descEn }}</span>
        </button>
      </template>
    </LiquidMorphPopover>

    <div class="composer-box" :class="{ 'turbo-active': aiMode === 'turbo' }">
      <textarea
        ref="textareaRef"
        :value="modelValue"
        rows="1"
        enterkeyhint="send"
        :aria-label="aiMode === 'turbo' ? t('ai.input_placeholder_turbo') : t('ai.input_placeholder_v2')"
        :disabled="disabled"
        :placeholder="aiMode === 'turbo' ? t('ai.input_placeholder_turbo') : t('ai.input_placeholder_v2')"
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value); resizeTextarea()"
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
        @keydown="handleKeydown"
      ></textarea>

      <div class="composer-bottom">
        <div class="composer-controls-left">
          <div ref="modeSegRef" class="mode-segmented" role="group" :aria-label="t('ai.mode_switch_label')">
            <span
              ref="modePillRef"
              class="mode-seg-active-bg"
              :class="{ 'is-turbo': aiMode === 'turbo', 'is-positioned': modePillLayout.width > 0 }"
              :style="modePillStyle"
              aria-hidden="true"
            />
            <button
              ref="askBtnRef"
              type="button"
              class="mode-seg-btn"
              :class="{ active: aiMode === 'ask' }"
              :aria-pressed="aiMode === 'ask'"
              :title="t('ai.mode_ask_hint')"
              @click="hapticSelection(); emit('update:aiMode', 'ask')"
            >
              <span class="mode-seg-label">{{ t('ai.mode_ask') }}</span>
            </button>
            <button
              ref="turboBtnRef"
              type="button"
              class="mode-seg-btn turbo"
              :class="{ active: aiMode === 'turbo' }"
              :aria-pressed="aiMode === 'turbo'"
              :title="t('ai.mode_turbo_hint')"
              @click="hapticSelection(); emit('update:aiMode', 'turbo')"
            >
              <span class="material-icons mode-seg-label" aria-hidden="true">bolt</span>
              <span class="mode-seg-label">{{ t('ai.mode_turbo') }}</span>
            </button>
          </div>

          <div ref="thinkingAnchorRef" class="thinking-anchor">
            <button
              ref="thinkingTriggerRef"
              type="button"
              class="thinking-pill"
              :class="{ active: thinkingMode !== 'off', open: thinkingOpen }"
              :disabled="disabled"
              :title="t('ai.thinking_mode_hint')"
              :aria-label="t('ai.thinking_mode_hint')"
              aria-haspopup="listbox"
              :aria-expanded="thinkingOpen ? 'true' : 'false'"
              @click.stop="toggleThinkingPopover"
              @keydown="handleThinkingTriggerKeydown"
            >
              <span class="material-icons thinking-brain-icon" aria-hidden="true">psychology</span>
              <span class="thinking-pill-label">{{ t(`ai.thinking_${thinkingMode}`) }}</span>
              <span
                class="material-icons thinking-chevron"
                :class="{ rotated: thinkingOpen }"
                aria-hidden="true"
              >expand_more</span>
            </button>

            <LiquidMorphPopover
              :open="thinkingOpen"
              anchor="bottom-left"
              :trigger="thinkingTriggerRef"
              class="thinking-popover"
              role="listbox"
              :aria-label="t('ai.thinking_mode_hint')"
            >
              <div class="popover-caption">{{ t('ai.thinking_mode_hint') }}</div>
              <button
                v-for="(m, idx) in THINKING_MODE_ORDER"
                :key="m"
                type="button"
                role="option"
                class="thinking-option-btn"
                :class="{ active: thinkingMode === m, highlighted: idx === thinkingHighlightIndex }"
                :aria-selected="thinkingMode === m ? 'true' : 'false'"
                :data-thinking-mode="m"
                @click.stop="selectThinkingMode(m)"
                @mouseenter="thinkingHighlightIndex = idx"
              >
                <span class="thinking-level-bars" aria-hidden="true">
                  <span
                    v-for="bar in 3"
                    :key="bar"
                    class="thinking-bar"
                    :class="[`bar-${bar}`, { lit: bar <= getThinkingLevelBars(m) }]"
                  />
                </span>
                <span class="thinking-option-label">{{ t(`ai.thinking_${m}`) }}</span>
                <span class="thinking-option-budget">{{ getThinkingBudgetBadge(m) }}</span>
                <span
                  v-if="thinkingMode === m"
                  class="material-icons thinking-option-check"
                  aria-hidden="true"
                >check</span>
              </button>
            </LiquidMorphPopover>
          </div>

          <span class="composer-hints">
            <template v-if="activeProfileLabel">{{ activeProfileLabel }} · </template>
            {{ t('ai.composer_shortcut_hint') }}
          </span>
        </div>

        <div class="composer-actions">
          <button
            v-if="voiceSupported !== false"
            type="button"
            class="btn-voice-launch"
            :class="{ active: voiceActive }"
            :disabled="disabled"
            :aria-label="voiceTooltip || t('ai.voice.btn_start')"
            :title="voiceTooltip || t('ai.voice.btn_start')"
            @click="emit('startVoice')"
          >
            <span class="material-icons" aria-hidden="true">graphic_eq</span>
            <span>{{ voiceActive ? t('ai.voice.btn_live_active') : t('ai.voice.btn_short') }}</span>
          </button>

          <button
            type="button"
            class="btn-send-stop"
            :class="{ stop: isStreaming }"
            :disabled="!isStreaming && (!modelValue.trim() || disabled)"
            :aria-label="isStreaming ? t('ai.btn_stop') : t('ai.btn_send')"
            @click="handleSendClick"
            :title="isStreaming ? t('ai.btn_stop') : t('ai.btn_send')"
          >
            <span class="icon-swap-slot">
              <MotionPresence mode="popLayout">
                <motion.span
                  :key="isStreaming ? 'stop' : 'send'"
                  class="material-icons"
                  v-bind="ICON_SWAP"
                >
                  {{ isStreaming ? 'stop_circle' : 'arrow_upward' }}
                </motion.span>
              </MotionPresence>
            </span>
            <span>{{ isStreaming ? t('ai.btn_stop') : t('ai.btn_send') }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.composer-wrap {
  position: relative;
  padding: 8px 12px max(10px, var(--sab, env(safe-area-inset-bottom, 0px)));
  border-top: 1px solid var(--border);
  background: var(--popover);
  flex-shrink: 0;
}

.composer-popover {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: calc(100% + 4px);
  max-height: 220px;
  overflow-y: auto;
  background: var(--popover);
  border: 1px solid var(--status-ai-border);
  border-radius: 10px;
  box-shadow: var(--shadow-2);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 40;
  transform-origin: bottom center;
}

.popover-caption {
  font-size: 10.5px;
  color: var(--muted-foreground);
  padding: 2px 6px 4px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--foreground);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.popover-item:active {
  transform: scale(0.99);
}

.popover-item:hover,
.popover-item.active {
  background: var(--status-ai-bg);
}

.pop-team-num {
  font-family: var(--font-numeric);
  font-weight: 700;
  color: var(--status-ai);
}

.pop-team-name {
  color: var(--muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pop-cmd {
  font-family: var(--font-mono);
  font-weight: 700;
  color: var(--primary);
}

.pop-cmd-label {
  font-weight: 600;
}

.pop-cmd-desc {
  color: var(--muted-foreground);
  font-size: 11px;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.composer-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--input);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 8px 10px;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.composer-box:focus-within {
  border-color: var(--status-ai);
}

.composer-box.turbo-active {
  border-color: color-mix(in srgb, var(--status-warning) 58%, var(--border));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--status-warning) 18%, transparent);
}

.composer-box.turbo-active:focus-within {
  border-color: var(--status-warning);
}

.composer-box textarea {
  width: 100%;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--foreground);
  font-size: 13.5px;
  line-height: 1.45;
  font-family: inherit;
  resize: none;
  outline: none;
  min-height: 22px;
  max-height: 148px;
}

.composer-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.composer-controls-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.mode-segmented {
  position: relative;
  display: inline-flex;
  align-items: stretch;
  padding: 2px;
  border-radius: 8px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  flex-shrink: 0;
}

.mode-seg-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 7px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.mode-seg-btn:hover:not(:disabled) {
  background: transparent;
}

.mode-seg-btn:not(.active):hover:not(:disabled) {
  color: var(--foreground);
}

.mode-seg-btn:active {
  transform: scale(0.97);
  scale: 1;
}

/* Single persistent sliding pill eliminates v-if layout-id handoff asymmetry between ask and turbo */
.mode-seg-active-bg {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 2px;
  border-radius: 6px;
  background: var(--surface-hover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-1);
  transform-origin: left center;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transition:
    background-color var(--motion-duration-moderate) var(--motion-ease-out),
    border-color var(--motion-duration-moderate) var(--motion-ease-out),
    opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.mode-seg-active-bg.is-positioned {
  opacity: 1;
}

.mode-seg-active-bg.is-turbo {
  background: color-mix(in srgb, var(--status-warning) 20%, var(--surface-elevated));
  border-color: color-mix(in srgb, var(--status-warning) 48%, var(--border-strong));
}

.mode-seg-label {
  position: relative;
  z-index: 1;
}

.mode-seg-btn .material-icons {
  font-size: 13px;
}

.mode-seg-btn.active {
  color: var(--foreground);
}

.mode-seg-btn.turbo.active {
  color: var(--status-warning);
}

.thinking-anchor {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

.thinking-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 7px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  font-family: inherit;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.thinking-pill:hover:not(:disabled),
.thinking-pill.open {
  border-color: var(--status-ai-border);
  color: var(--foreground);
}

.thinking-pill.active {
  background: var(--status-ai-bg);
  border-color: var(--status-ai-border);
  color: var(--status-ai);
}

.thinking-pill:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.thinking-brain-icon {
  font-size: 13px;
}

.thinking-pill-label {
  white-space: nowrap;
}

.thinking-chevron {
  font-size: 14px;
  opacity: 0.8;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.thinking-chevron.rotated {
  transform: rotate(180deg);
}

.thinking-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  width: 236px;
  padding: 6px;
  border-radius: 10px;
  background: var(--popover);
  border: 1px solid var(--status-ai-border);
  box-shadow: var(--shadow-2);
  display: flex;
  flex-direction: column;
  gap: 3px;
  z-index: 55;
  transform-origin: bottom left;
}

.thinking-option-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.thinking-option-btn:hover,
.thinking-option-btn.highlighted {
  background: var(--surface-hover);
}

.thinking-option-btn.active {
  background: var(--status-ai-bg);
  border-color: var(--status-ai-border);
  color: var(--status-ai);
}

.thinking-level-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  width: 14px;
  height: 12px;
  flex-shrink: 0;
}

.thinking-bar {
  width: 3px;
  border-radius: 1.5px;
  background: var(--border-strong);
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.thinking-bar.bar-1 { height: 4px; }
.thinking-bar.bar-2 { height: 8px; }
.thinking-bar.bar-3 { height: 12px; }

.thinking-bar.lit {
  background: var(--status-ai);
}

.thinking-option-label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.thinking-option-budget {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--surface-recessed);
  border: 1px solid var(--border-subtle);
  color: var(--muted-foreground);
}

.thinking-option-btn.active .thinking-option-budget {
  color: var(--status-ai);
  border-color: var(--status-ai-border);
}

.thinking-option-check {
  font-size: 14px;
  color: var(--status-ai);
  flex-shrink: 0;
}

.composer-hints {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@container ai-dock (max-width: 500px) {
  .composer-hints {
    display: none;
  }
}

.composer-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.btn-voice-launch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--status-ai-bg);
  color: var(--status-ai);
  border: 1px solid var(--status-ai-border);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-voice-launch:active:not(:disabled) {
  transform: scale(0.96);
}

.btn-voice-launch:hover:not(:disabled),
.btn-voice-launch.active {
  border-color: var(--status-ai);
  background: color-mix(in srgb, var(--status-ai) 22%, var(--surface-elevated));
}

.btn-voice-launch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-voice-launch .material-icons {
  font-size: 16px;
}

.btn-send-stop {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px;
  border-radius: 8px;
  background: var(--primary);
  color: var(--primary-foreground);
  border: none;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out),
    opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-send-stop:active:not(:disabled) {
  transform: scale(0.95);
}

.btn-send-stop.stop {
  background: var(--status-error);
  color: var(--destructive-foreground);
}

.btn-send-stop:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-send-stop .material-icons {
  font-size: 16px;
}

.icon-swap-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}

:global(.copilot-workspace.mobile-mode) .composer-wrap {
  padding: 8px 10px 10px;
}

@media (max-width: 768px), (pointer: coarse) {
  .composer-box {
    padding: 10px 10px 8px;
    border-radius: 14px;
    gap: 8px;
  }
  .composer-box textarea {
    font-size: 16px;
    line-height: 1.45;
    min-height: 26px;
  }
  .composer-bottom {
    gap: 8px;
    flex-wrap: wrap;
    justify-content: space-between;
  }
  .composer-controls-left {
    flex: 0 1 auto;
    flex-wrap: wrap;
    gap: 6px;
  }
  .composer-actions {
    gap: 6px;
    margin-left: auto;
    flex-shrink: 0;
  }
  .mode-seg-btn {
    min-height: 40px;
    padding: 0 10px;
    font-size: 12px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .thinking-pill {
    min-height: 44px;
    padding: 0 10px;
    font-size: 12px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .btn-voice-launch {
    min-width: 44px;
    min-height: 44px;
    padding: 0 12px;
    font-size: 12px;
    border-radius: 10px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .btn-send-stop {
    min-width: 48px;
    min-height: 44px;
    padding: 0 14px;
    font-size: 13px;
    border-radius: 10px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .popover-item,
  .thinking-option-btn {
    min-height: 44px;
    padding: 10px 12px;
    font-size: 13.5px;
    touch-action: manipulation;
  }
  .popover-caption,
  .pop-cmd-desc,
  .thinking-option-budget {
    font-size: 12px;
  }
  .composer-popover,
  .thinking-popover {
    overscroll-behavior: contain;
    max-height: 240px;
  }
}

@container ai-dock (max-width: 460px) {
  .btn-voice-launch > span:not(.material-icons),
  .btn-send-stop > span:not(.icon-swap-slot) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
  .btn-voice-launch,
  .btn-send-stop {
    padding: 0;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
  }
  .btn-send-stop {
    min-width: 48px;
  }
}
</style>
