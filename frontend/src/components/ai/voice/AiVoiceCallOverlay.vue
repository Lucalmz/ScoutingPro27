<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import type { AiProviderProfile } from '@/types'
import { isZhLocale } from '@/components/ai/constants'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { BLUR_CROSSFADE, INLINE_REVEAL, SPRING_CRISP, SPRING_GENTLE, SPRING_SNAPPY } from '@/utils/motion'
import type { VoiceSessionStatus } from './useAiVoiceSession'
import {
  GEMINI_LIVE_THINKING_LEVELS,
  type GeminiLiveThinkingLevel,
  type VoiceCapability,
  type VoiceEngineKind,
  type VoiceInputMode,
  type VoiceModelOption,
  type VoiceSpeakerOption
} from './voiceCatalog'

const props = withDefaults(
  defineProps<{
    isActive: boolean
    isMinimized: boolean
    status: VoiceSessionStatus
    engine: VoiceEngineKind
    capability: VoiceCapability
    isNativeLive: boolean
    isFullDuplex?: boolean
    supportsMidCallText?: boolean
    supportsThinkingLevel?: boolean
    canResumeSession?: boolean
    thinkingLevel?: GeminiLiveThinkingLevel
    inputMode: VoiceInputMode
    isMuted: boolean
    isPttHolding: boolean
    inputLevel: number
    outputLevel: number
    elapsedSeconds: number
    selectedModel: string
    selectedVoice: string
    sttHelperProfileId: string
    sttHelpers: AiProviderProfile[]
    activeSttProfile: AiProviderProfile | null
    autoSpeakTurnVoice: boolean
    forceOpenAiRealtime: boolean
    canUseBrowserSpeechRec: boolean
    liveUserTranscript: string
    liveAssistantTranscript: string
    lastCompletedTurn: { user: string; assistant: string } | null
    errorMessage: string | null
    goAwayWarning: string | null
  }>(),
  {
    isFullDuplex: false,
    supportsMidCallText: true,
    supportsThinkingLevel: false,
    canResumeSession: false,
    thinkingLevel: 'minimal'
  }
)

const emit = defineEmits<{
  'update:isMinimized': [val: boolean]
  'update:inputMode': [val: VoiceInputMode]
  'update:selectedModel': [val: string]
  'update:selectedVoice': [val: string]
  'update:thinkingLevel': [val: GeminiLiveThinkingLevel]
  'update:sttHelperProfileId': [val: string]
  'update:autoSpeakTurnVoice': [val: boolean]
  toggleForceRealtime: [val: boolean]
  applyAndReconnect: []
  resume: []
  retry: []
  stop: []
  toggleMute: []
  beginPtt: []
  endPtt: []
  interrupt: []
  sendText: [text: string]
}>()

const { t, locale } = useI18n()
const isZh = computed(() => isZhLocale(locale.value))

type VoiceSelectKey = 'model' | 'voice' | 'thinking' | 'stt'

const showSettings = ref(false)
const quickText = ref('')
const customModelDraft = ref('')
const showCustomModelInput = ref(false)
const openSelect = ref<VoiceSelectKey | null>(null)
const modelTriggerRef = ref<HTMLButtonElement | null>(null)
const voiceTriggerRef = ref<HTMLButtonElement | null>(null)
const thinkingTriggerRef = ref<HTMLButtonElement | null>(null)
const sttTriggerRef = ref<HTMLButtonElement | null>(null)

const formattedTimer = computed(() => {
  const m = Math.floor(props.elapsedSeconds / 60)
  const s = props.elapsedSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})

const engineLabel = computed(() => {
  if (props.engine === 'gemini-live') {
    return props.isFullDuplex ? t('ai.voice.engine_gemini_duplex') : t('ai.voice.engine_gemini')
  }
  if (props.engine === 'openai-realtime') return t('ai.voice.engine_openai')
  return t('ai.voice.engine_turn')
})

const statusLabel = computed(() => {
  if (props.isMuted && props.status === 'listening') return t('ai.voice.status_muted')
  switch (props.status) {
    case 'connecting':
      return t('ai.voice.status_connecting')
    case 'recording':
      return t('ai.voice.status_recording')
    case 'transcribing':
      return t('ai.voice.status_transcribing')
    case 'thinking':
      return t('ai.voice.status_thinking')
    case 'speaking':
      return t('ai.voice.status_speaking')
    case 'error':
      return t('ai.voice.status_error')
    default:
      return props.inputMode === 'ptt'
        ? t('ai.voice.status_ready_ptt')
        : t('ai.voice.status_listening')
  }
})

const orbScale = computed(() => {
  const activeLvl = props.status === 'speaking' ? props.outputLevel : props.inputLevel
  return (1 + Math.min(0.28, activeLvl * 0.28)).toFixed(3)
})

const modelOptions = computed<VoiceModelOption[]>(() => props.capability.models)
const voiceOptions = computed<VoiceSpeakerOption[]>(() => props.capability.voices)

const isPresetModel = computed(() =>
  modelOptions.value.some(m => m.id === props.selectedModel)
)

const isLegacyExtendedThinkingModel = computed(() =>
  /extended-thinking/i.test(props.selectedModel || '')
)

const isNoMinimalThinkingModel = computed(
  () => props.isFullDuplex || isLegacyExtendedThinkingModel.value
)

const effectiveThinkingLevel = computed<GeminiLiveThinkingLevel>(() => {
  // Duplex 1 defaults to `medium`; Gemini 3.8 Extended Thinking clamps `minimal` to `low`.
  if (props.isFullDuplex && props.thinkingLevel === 'minimal') {
    return 'medium'
  }
  if (isLegacyExtendedThinkingModel.value && props.thinkingLevel === 'minimal') {
    return 'low'
  }
  return props.thinkingLevel
})

const selectedModelLabel = computed(() => {
  if (isPresetModel.value && !showCustomModelInput.value) {
    const matched = modelOptions.value.find(m => m.id === props.selectedModel)
    if (matched) return isZh.value ? matched.labelZh : matched.labelEn
  }
  return t('ai.voice.custom_model_option')
})

const selectedVoiceLabel = computed(() => {
  const matched = voiceOptions.value.find(v => v.id === props.selectedVoice)
  return matched ? (isZh.value ? matched.labelZh : matched.labelEn) : props.selectedVoice
})

const selectedThinkingLabel = computed(() => {
  const matched = GEMINI_LIVE_THINKING_LEVELS.find(opt => opt.id === effectiveThinkingLevel.value)
  return matched ? (isZh.value ? matched.labelZh : matched.labelEn) : effectiveThinkingLevel.value
})

const selectedSttLabel = computed(() => {
  if (!props.sttHelperProfileId) {
    return props.activeSttProfile
      ? t('ai.voice.stt_auto_profile', { name: props.activeSttProfile.name })
      : t('ai.voice.stt_auto_browser')
  }
  if (props.sttHelperProfileId === 'browser') {
    return t('ai.voice.stt_browser_webspeech')
  }
  const matched = props.sttHelpers.find(h => h.id === props.sttHelperProfileId)
  return matched ? `${matched.name} (${matched.protocol})` : props.sttHelperProfileId
})

watch(
  () => [showSettings.value, props.isActive, props.isMinimized, props.isNativeLive],
  () => {
    openSelect.value = null
  }
)

function toggleSelect(key: VoiceSelectKey) {
  openSelect.value = openSelect.value === key ? null : key
}

function closeOpenSelect(refocus = false) {
  const current = openSelect.value
  if (!current) return
  openSelect.value = null
  if (!refocus) return
  const triggerMap: Record<VoiceSelectKey, HTMLButtonElement | null> = {
    model: modelTriggerRef.value,
    voice: voiceTriggerRef.value,
    thinking: thinkingTriggerRef.value,
    stt: sttTriggerRef.value
  }
  triggerMap[current]?.focus()
}

function onDocClickClose(e: MouseEvent) {
  if (!openSelect.value) return
  const target = e.target as HTMLElement | null
  if (!target?.closest('.voice-select-anchor')) {
    openSelect.value = null
  }
}

/** Switches preset voice model and triggers an immediate session reconnect with the new setup frame. */
function selectModelOption(val: string) {
  openSelect.value = null
  if (val === '__custom__') {
    showCustomModelInput.value = true
    customModelDraft.value = props.selectedModel
    return
  }
  showCustomModelInput.value = false
  emit('update:selectedModel', val)
  emit('applyAndReconnect')
}

function applyCustomModel() {
  const clean = customModelDraft.value.trim()
  if (!clean) return
  showCustomModelInput.value = false
  emit('update:selectedModel', clean)
  emit('applyAndReconnect')
}

function selectVoiceOption(val: string) {
  openSelect.value = null
  emit('update:selectedVoice', val)
  emit('applyAndReconnect')
}

function selectThinkingOption(val: GeminiLiveThinkingLevel) {
  if (val === 'minimal' && isNoMinimalThinkingModel.value) return
  openSelect.value = null
  emit('update:thinkingLevel', val)
  emit('applyAndReconnect')
}

function selectSttOption(val: string) {
  openSelect.value = null
  emit('update:sttHelperProfileId', val)
}

function submitQuickText() {
  const clean = quickText.value.trim()
  if (!clean) return
  quickText.value = ''
  emit('sendText', clean)
}

function onPttPointerDown(e: PointerEvent) {
  e.preventDefault()
  emit('beginPtt')
}

function onPttPointerUp() {
  if (props.isPttHolding) {
    emit('endPtt')
  }
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (!props.isActive || props.isMinimized || props.inputMode !== 'ptt') return
  if (e.code !== 'Space' || e.repeat) return
  const activeTag = (document.activeElement?.tagName || '').toUpperCase()
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return
  if (activeTag === 'BUTTON' && !(document.activeElement as HTMLElement)?.classList.contains('btn-ptt-hold')) {
    return
  }
  e.preventDefault()
  emit('beginPtt')
}

function handleGlobalKeyup(e: KeyboardEvent) {
  if (!props.isActive || props.inputMode !== 'ptt') return
  if (e.code !== 'Space') return
  if (props.isPttHolding) {
    e.preventDefault()
    emit('endPtt')
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClickClose)
  window.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('keyup', handleGlobalKeyup)
  window.addEventListener('pointerup', onPttPointerUp)
  window.addEventListener('blur', onPttPointerUp)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClickClose)
  window.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('keyup', handleGlobalKeyup)
  window.removeEventListener('pointerup', onPttPointerUp)
  window.removeEventListener('blur', onPttPointerUp)
})

const miniSnippet = computed(() => {
  if (props.liveAssistantTranscript) return props.liveAssistantTranscript
  if (props.liveUserTranscript) return props.liveUserTranscript
  if (props.errorMessage) return props.errorMessage
  return statusLabel.value
})
</script>

<template>
  <!-- Expanded Full Voice Stage inside Copilot Workspace -->
  <MotionPresence>
    <motion.section
      v-if="isActive && !isMinimized"
      key="voice-stage-overlay"
      class="voice-stage-overlay"
      role="dialog"
      aria-modal="false"
      :aria-label="t('ai.voice.stage_title')"
      :initial="{ opacity: 0, scale: 0.95, y: 12 }"
      :animate="{ opacity: 1, scale: 1, y: 0 }"
      :exit="{ opacity: 0, scale: 0.95, y: 12 }"
      :transition="SPRING_GENTLE"
    >
      <header class="voice-stage-header">
        <div class="voice-hdr-meta">
          <span class="voice-engine-badge" :class="engine">
            <span class="engine-dot" aria-hidden="true"></span>
            <span>{{ engineLabel }}</span>
          </span>
          <span class="voice-timer" aria-label="Call duration">{{ formattedTimer }}</span>
        </div>

        <div class="voice-hdr-actions">
          <button
            type="button"
            class="voice-hdr-btn"
            :class="{ active: showSettings }"
            :aria-expanded="showSettings"
            :aria-label="t('ai.voice.settings_title')"
            :title="t('ai.voice.settings_title')"
            @click="showSettings = !showSettings"
          >
            <span class="material-icons" aria-hidden="true">tune</span>
          </button>
          <button
            type="button"
            class="voice-hdr-btn"
            :aria-label="t('ai.voice.minimize')"
            :title="t('ai.voice.minimize')"
            @click="emit('update:isMinimized', true)"
          >
            <span class="material-icons" aria-hidden="true">close_fullscreen</span>
          </button>
        </div>
      </header>

      <!-- Voice Configuration Drawer -->
      <MotionCollapse
        :open="showSettings"
        :allow-overflow-when-open="true"
        :force-overflow="openSelect !== null"
      >
        <div class="voice-settings-panel">
        <template v-if="isNativeLive">
          <div class="voice-setting-row">
            <label for="voice-model-select">{{ t('ai.voice.model_label') }}</label>
            <div class="voice-select-anchor" :class="{ 'is-open': openSelect === 'model' }">
              <button
                id="voice-model-select"
                ref="modelTriggerRef"
                type="button"
                class="voice-select-trigger"
                :class="{ open: openSelect === 'model' }"
                data-select-name="voiceModel"
                aria-haspopup="listbox"
                :aria-expanded="openSelect === 'model' ? 'true' : 'false'"
                @click.stop="toggleSelect('model')"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <span class="voice-select-label">{{ selectedModelLabel }}</span>
                <span
                  class="material-icons voice-select-chevron"
                  :class="{ rotated: openSelect === 'model' }"
                  aria-hidden="true"
                >expand_more</span>
              </button>

              <LiquidMorphPopover
                :open="openSelect === 'model'"
                anchor="top-left"
                :trigger="modelTriggerRef"
                class="voice-select-popover"
                role="listbox"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <LayoutGroup id="voice-select-model">
                  <button
                    v-for="m in modelOptions"
                    :key="m.id"
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: isPresetModel && !showCustomModelInput && m.id === selectedModel }"
                    :aria-selected="isPresetModel && !showCustomModelInput && m.id === selectedModel ? 'true' : 'false'"
                    :data-value="m.id"
                    @click="selectModelOption(m.id)"
                  >
                    <motion.span
                      v-if="isPresetModel && !showCustomModelInput && m.id === selectedModel"
                      layout-id="voice-select-pill-model"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">{{ isZh ? m.labelZh : m.labelEn }}</span>
                  </button>
                  <button
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: !isPresetModel || showCustomModelInput }"
                    :aria-selected="!isPresetModel || showCustomModelInput ? 'true' : 'false'"
                    data-value="__custom__"
                    @click="selectModelOption('__custom__')"
                  >
                    <motion.span
                      v-if="!isPresetModel || showCustomModelInput"
                      layout-id="voice-select-pill-model"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">{{ t('ai.voice.custom_model_option') }}</span>
                  </button>
                </LayoutGroup>
              </LiquidMorphPopover>
            </div>
          </div>

          <div v-if="showCustomModelInput || !isPresetModel" class="voice-custom-model-row">
            <input
              v-model="customModelDraft"
              type="text"
              name="customVoiceModel"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
              :placeholder="selectedModel"
              :aria-label="t('ai.voice.custom_model_option')"
              @keydown.enter.prevent="applyCustomModel"
            />
            <button type="button" class="btn-voice-apply" @click="applyCustomModel">
              {{ t('ai.voice.apply_reconnect') }}
            </button>
          </div>

          <div class="voice-setting-row">
            <label for="voice-speaker-select">{{ t('ai.voice.voice_label') }}</label>
            <div class="voice-select-anchor" :class="{ 'is-open': openSelect === 'voice' }">
              <button
                id="voice-speaker-select"
                ref="voiceTriggerRef"
                type="button"
                class="voice-select-trigger"
                :class="{ open: openSelect === 'voice' }"
                data-select-name="voiceSpeaker"
                aria-haspopup="listbox"
                :aria-expanded="openSelect === 'voice' ? 'true' : 'false'"
                @click.stop="toggleSelect('voice')"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <span class="voice-select-label">{{ selectedVoiceLabel }}</span>
                <span
                  class="material-icons voice-select-chevron"
                  :class="{ rotated: openSelect === 'voice' }"
                  aria-hidden="true"
                >expand_more</span>
              </button>

              <LiquidMorphPopover
                :open="openSelect === 'voice'"
                anchor="top-left"
                :trigger="voiceTriggerRef"
                class="voice-select-popover"
                role="listbox"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <LayoutGroup id="voice-select-voice">
                  <button
                    v-for="v in voiceOptions"
                    :key="v.id"
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: v.id === selectedVoice }"
                    :aria-selected="v.id === selectedVoice ? 'true' : 'false'"
                    :data-value="v.id"
                    @click="selectVoiceOption(v.id)"
                  >
                    <motion.span
                      v-if="v.id === selectedVoice"
                      layout-id="voice-select-pill-voice"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">{{ isZh ? v.labelZh : v.labelEn }}</span>
                  </button>
                </LayoutGroup>
              </LiquidMorphPopover>
            </div>
          </div>

          <div v-if="supportsThinkingLevel" class="voice-setting-field">
            <div class="voice-setting-row">
              <label for="voice-thinking-select">{{ t('ai.voice.thinking_level_label') }}</label>
              <div class="voice-select-anchor" :class="{ 'is-open': openSelect === 'thinking' }">
                <button
                  id="voice-thinking-select"
                  ref="thinkingTriggerRef"
                  type="button"
                  class="voice-select-trigger"
                  :class="{ open: openSelect === 'thinking' }"
                  data-select-name="geminiThinkingLevel"
                  aria-haspopup="listbox"
                  :aria-expanded="openSelect === 'thinking' ? 'true' : 'false'"
                  aria-describedby="voice-thinking-hint"
                  @click.stop="toggleSelect('thinking')"
                  @keydown.esc.prevent="closeOpenSelect(true)"
                >
                  <span class="voice-select-label">{{ selectedThinkingLabel }}</span>
                  <span
                    class="material-icons voice-select-chevron"
                    :class="{ rotated: openSelect === 'thinking' }"
                    aria-hidden="true"
                  >expand_more</span>
                </button>

                <LiquidMorphPopover
                  :open="openSelect === 'thinking'"
                  anchor="top-left"
                  :trigger="thinkingTriggerRef"
                  class="voice-select-popover"
                  role="listbox"
                  @keydown.esc.prevent="closeOpenSelect(true)"
                >
                  <LayoutGroup id="voice-select-thinking">
                    <button
                      v-for="opt in GEMINI_LIVE_THINKING_LEVELS"
                      :key="opt.id"
                      type="button"
                      role="option"
                      class="voice-select-option"
                      :class="{
                        active: opt.id === effectiveThinkingLevel,
                        disabled: opt.id === 'minimal' && isNoMinimalThinkingModel
                      }"
                      :aria-selected="opt.id === effectiveThinkingLevel ? 'true' : 'false'"
                      :data-value="opt.id"
                      :disabled="opt.id === 'minimal' && isNoMinimalThinkingModel"
                      @click="selectThinkingOption(opt.id)"
                    >
                      <motion.span
                        v-if="opt.id === effectiveThinkingLevel"
                        layout-id="voice-select-pill-thinking"
                        :transition="SPRING_SNAPPY"
                        class="voice-select-option-active-bg"
                        aria-hidden="true"
                      />
                      <span class="voice-select-option-text">{{ isZh ? opt.labelZh : opt.labelEn }}</span>
                    </button>
                  </LayoutGroup>
                </LiquidMorphPopover>
              </div>
            </div>
            <p id="voice-thinking-hint" class="voice-setting-hint">
              {{ t('ai.voice.thinking_level_hint') }}
            </p>
          </div>
        </template>

        <template v-else>
          <div class="voice-setting-row">
            <label for="voice-stt-select">{{ t('ai.voice.stt_source_label') }}</label>
            <div class="voice-select-anchor" :class="{ 'is-open': openSelect === 'stt' }">
              <button
                id="voice-stt-select"
                ref="sttTriggerRef"
                type="button"
                class="voice-select-trigger"
                :class="{ open: openSelect === 'stt' }"
                data-select-name="voiceSttSource"
                aria-haspopup="listbox"
                :aria-expanded="openSelect === 'stt' ? 'true' : 'false'"
                @click.stop="toggleSelect('stt')"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <span class="voice-select-label">{{ selectedSttLabel }}</span>
                <span
                  class="material-icons voice-select-chevron"
                  :class="{ rotated: openSelect === 'stt' }"
                  aria-hidden="true"
                >expand_more</span>
              </button>

              <LiquidMorphPopover
                :open="openSelect === 'stt'"
                anchor="top-left"
                :trigger="sttTriggerRef"
                class="voice-select-popover"
                role="listbox"
                @keydown.esc.prevent="closeOpenSelect(true)"
              >
                <LayoutGroup id="voice-select-stt">
                  <button
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: sttHelperProfileId === '' }"
                    :aria-selected="sttHelperProfileId === '' ? 'true' : 'false'"
                    data-value=""
                    @click="selectSttOption('')"
                  >
                    <motion.span
                      v-if="sttHelperProfileId === ''"
                      layout-id="voice-select-pill-stt"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">
                      {{
                        activeSttProfile
                          ? t('ai.voice.stt_auto_profile', { name: activeSttProfile.name })
                          : t('ai.voice.stt_auto_browser')
                      }}
                    </span>
                  </button>
                  <button
                    v-for="h in sttHelpers"
                    :key="h.id"
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: sttHelperProfileId === h.id }"
                    :aria-selected="sttHelperProfileId === h.id ? 'true' : 'false'"
                    :data-value="h.id"
                    @click="selectSttOption(h.id)"
                  >
                    <motion.span
                      v-if="sttHelperProfileId === h.id"
                      layout-id="voice-select-pill-stt"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">{{ h.name }} ({{ h.protocol }})</span>
                  </button>
                  <button
                    v-if="canUseBrowserSpeechRec"
                    type="button"
                    role="option"
                    class="voice-select-option"
                    :class="{ active: sttHelperProfileId === 'browser' }"
                    :aria-selected="sttHelperProfileId === 'browser' ? 'true' : 'false'"
                    data-value="browser"
                    @click="selectSttOption('browser')"
                  >
                    <motion.span
                      v-if="sttHelperProfileId === 'browser'"
                      layout-id="voice-select-pill-stt"
                      :transition="SPRING_SNAPPY"
                      class="voice-select-option-active-bg"
                      aria-hidden="true"
                    />
                    <span class="voice-select-option-text">{{ t('ai.voice.stt_browser_webspeech') }}</span>
                  </button>
                </LayoutGroup>
              </LiquidMorphPopover>
            </div>
          </div>

          <label class="voice-setting-toggle">
            <input
              type="checkbox"
              :checked="autoSpeakTurnVoice"
              @change="emit('update:autoSpeakTurnVoice', ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ t('ai.voice.auto_speak_replies') }}</span>
          </label>
        </template>

        <label v-if="capability.canForceOpenAiRealtime" class="voice-setting-toggle">
          <input
            type="checkbox"
            :checked="forceOpenAiRealtime"
            @change="
              emit('toggleForceRealtime', ($event.target as HTMLInputElement).checked);
              emit('applyAndReconnect')
            "
          />
          <span>{{ t('ai.voice.force_openai_realtime') }}</span>
        </label>
        </div>
      </MotionCollapse>

      <MotionPresence>
        <motion.div
          v-if="goAwayWarning"
          key="voice-banner-warn"
          class="voice-banner-warn"
          role="status"
          v-bind="INLINE_REVEAL"
        >
          <span class="material-icons" aria-hidden="true">schedule</span>
          <span class="warn-msg-text">{{ goAwayWarning }}</span>
          <button
            v-if="canResumeSession"
            type="button"
            class="btn-resume-inline"
            @click="emit('resume')"
          >
            {{ t('ai.voice.resume_now') }}
          </button>
        </motion.div>
      </MotionPresence>

      <MotionPresence>
        <motion.div
          v-if="errorMessage"
          key="voice-banner-error"
          class="voice-banner-error"
          role="alert"
          v-bind="INLINE_REVEAL"
        >
          <span class="material-icons" aria-hidden="true">error_outline</span>
          <span class="err-msg-text">{{ errorMessage }}</span>
          <button type="button" class="btn-retry-inline" @click="emit('retry')">
            {{ t('ai.voice.retry') }}
          </button>
        </motion.div>
      </MotionPresence>

      <!-- Centerpiece Reactive Voice Orb -->
      <div class="voice-stage-center">
        <div
          class="voice-orb-shell"
          :class="[`state-${status}`, { 'is-muted': isMuted && status === 'listening' }]"
          :style="{ '--orb-scale': orbScale }"
          aria-hidden="true"
        >
          <div class="voice-orb-ring"></div>
          <div class="voice-orb-core">
            <span class="material-icons voice-orb-icon">
              {{
                status === 'speaking'
                  ? 'graphic_eq'
                  : status === 'thinking' || status === 'transcribing'
                    ? 'psychology'
                    : isMuted
                      ? 'mic_off'
                      : 'mic'
              }}
            </span>
          </div>
        </div>

        <div class="voice-status-text" aria-live="polite">
          {{ statusLabel }}
        </div>
        <div class="voice-sub-hint">
          <template v-if="isNativeLive">
            {{
              isFullDuplex
                ? t('ai.voice.hint_duplex')
                : inputMode === 'vad'
                  ? t('ai.voice.hint_vad')
                  : t('ai.voice.hint_ptt')
            }}
          </template>
          <template v-else>
            {{
              activeSttProfile
                ? t('ai.voice.hint_turn_stt', { name: activeSttProfile.name })
                : t('ai.voice.hint_turn_browser')
            }}
          </template>
        </div>

        <!-- Live Subtitle / Caption Stream -->
        <div class="voice-captions-box">
          <MotionPresence mode="popLayout">
            <motion.div
              v-if="liveUserTranscript || liveAssistantTranscript"
              key="caption-live"
              class="caption-turn"
              v-bind="BLUR_CROSSFADE"
            >
              <div v-if="liveUserTranscript" class="caption-line is-user">
                <span class="cap-tag">{{ t('ai.role_you') }}</span>
                <span>{{ liveUserTranscript }}</span>
              </div>
              <div v-if="liveAssistantTranscript" class="caption-line is-ai">
                <span class="cap-tag">{{ t('ai.role_copilot') }}</span>
                <span>{{ liveAssistantTranscript }}</span>
              </div>
            </motion.div>
            <motion.div
              v-else-if="lastCompletedTurn"
              key="caption-past"
              class="caption-turn is-past"
              v-bind="BLUR_CROSSFADE"
            >
              <div v-if="lastCompletedTurn.user" class="caption-line is-user">
                <span class="cap-tag">{{ t('ai.role_you') }}</span>
                <span>{{ lastCompletedTurn.user }}</span>
              </div>
              <div v-if="lastCompletedTurn.assistant" class="caption-line is-ai">
                <span class="cap-tag">{{ t('ai.role_copilot') }}</span>
                <span>{{ lastCompletedTurn.assistant }}</span>
              </div>
            </motion.div>
            <motion.div
              v-else
              key="caption-placeholder"
              class="caption-placeholder"
              v-bind="BLUR_CROSSFADE"
            >
              {{ t('ai.voice.caption_placeholder') }}
            </motion.div>
          </MotionPresence>
        </div>
      </div>

      <!-- Mid-call silent text input (hidden on full-duplex models that prohibit mid-session text turns) -->
      <form v-if="supportsMidCallText" class="voice-text-inject" @submit.prevent="submitQuickText">
        <input
          v-model="quickText"
          type="text"
          name="quickText"
          enterkeyhint="send"
          :placeholder="t('ai.voice.text_inject_placeholder')"
          :aria-label="t('ai.voice.text_inject_placeholder')"
        />
        <button
          type="submit"
          class="btn-voice-send-text"
          :disabled="!quickText.trim()"
          :aria-label="t('ai.btn_send')"
        >
          <span class="material-icons" aria-hidden="true">send</span>
        </button>
      </form>

      <!-- Bottom Call Controls -->
      <footer class="voice-controls-footer">
        <LayoutGroup id="ai-voice-mode">
          <div v-if="isNativeLive && !isFullDuplex" class="voice-mode-pills" role="group" :aria-label="t('ai.voice.input_mode_label')">
            <button
              type="button"
              class="mode-pill"
              :class="{ active: inputMode === 'vad' }"
              :aria-pressed="inputMode === 'vad'"
              @click="emit('update:inputMode', 'vad')"
            >
              <motion.span
                v-if="inputMode === 'vad'"
                layout-id="ai-voice-mode-pill"
                :transition="SPRING_SNAPPY"
                class="mode-pill-active-bg"
                aria-hidden="true"
              />
              <span class="mode-pill-label">{{ t('ai.voice.mode_vad') }}</span>
            </button>
            <button
              type="button"
              class="mode-pill"
              :class="{ active: inputMode === 'ptt' }"
              :aria-pressed="inputMode === 'ptt'"
              @click="emit('update:inputMode', 'ptt')"
            >
              <motion.span
                v-if="inputMode === 'ptt'"
                layout-id="ai-voice-mode-pill"
                :transition="SPRING_SNAPPY"
                class="mode-pill-active-bg"
                aria-hidden="true"
              />
              <span class="mode-pill-label">{{ t('ai.voice.mode_ptt') }}</span>
            </button>
          </div>
        </LayoutGroup>

        <div class="voice-action-dock">
          <button
            v-if="isNativeLive && (isFullDuplex || inputMode === 'vad')"
            type="button"
            class="voice-ctrl-btn"
            :class="{ muted: isMuted }"
            :aria-pressed="isMuted"
            :aria-label="isMuted ? t('ai.voice.unmute') : t('ai.voice.mute')"
            :title="isMuted ? t('ai.voice.unmute') : t('ai.voice.mute')"
            @click="emit('toggleMute')"
          >
            <span class="material-icons" aria-hidden="true">{{ isMuted ? 'mic_off' : 'mic' }}</span>
          </button>

          <button
            v-else
            type="button"
            class="btn-ptt-hold"
            :class="{ holding: isPttHolding }"
            :aria-pressed="isPttHolding"
            @pointerdown="onPttPointerDown"
            @pointerup="onPttPointerUp"
            @pointercancel="onPttPointerUp"
            @pointerleave="onPttPointerUp"
          >
            <span class="material-icons" aria-hidden="true">{{ isPttHolding ? 'graphic_eq' : 'mic' }}</span>
            <span>{{ isPttHolding ? t('ai.voice.ptt_release') : t('ai.voice.ptt_hold') }}</span>
          </button>

          <button
            v-if="status === 'speaking' || status === 'thinking'"
            type="button"
            class="voice-ctrl-btn interrupt"
            :aria-label="t('ai.voice.interrupt')"
            :title="t('ai.voice.interrupt')"
            @click="emit('interrupt')"
          >
            <span class="material-icons" aria-hidden="true">front_hand</span>
          </button>

          <button
            type="button"
            class="voice-ctrl-btn hangup"
            :aria-label="t('ai.voice.hangup')"
            :title="t('ai.voice.hangup')"
            @click="emit('stop')"
          >
            <span class="material-icons" aria-hidden="true">call_end</span>
          </button>
        </div>
      </footer>
    </motion.section>
  </MotionPresence>

  <!-- Minimized Floating Bar docked above Composer -->
  <MotionPresence>
    <motion.div
      v-if="isActive && isMinimized"
      key="voice-mini-bar"
      class="voice-mini-bar"
      role="region"
      :aria-label="t('ai.voice.mini_bar_label')"
      :initial="{ y: '100%', opacity: 0 }"
      :animate="{ y: 0, opacity: 1 }"
      :exit="{ y: '100%', opacity: 0 }"
      :transition="SPRING_CRISP"
    >
      <div
        class="mini-left"
        role="button"
        tabindex="0"
        :aria-label="t('ai.voice.expand')"
        @click="emit('update:isMinimized', false)"
        @keydown.enter.prevent="emit('update:isMinimized', false)"
      >
        <span class="mini-status-dot" :class="`state-${status}`" aria-hidden="true"></span>
        <div class="mini-copy">
          <span class="mini-title">{{ engineLabel }} · {{ formattedTimer }}</span>
          <span class="mini-sub">{{ miniSnippet }}</span>
        </div>
      </div>

      <div class="mini-actions">
        <button
          v-if="isNativeLive && (isFullDuplex || inputMode === 'vad')"
          type="button"
          class="mini-btn"
          :class="{ muted: isMuted }"
          :aria-pressed="isMuted"
          :aria-label="isMuted ? t('ai.voice.unmute') : t('ai.voice.mute')"
          @click="emit('toggleMute')"
        >
          <span class="material-icons" aria-hidden="true">{{ isMuted ? 'mic_off' : 'mic' }}</span>
        </button>

        <button
          v-else
          type="button"
          class="mini-btn ptt"
          :class="{ holding: isPttHolding }"
          :aria-pressed="isPttHolding"
          :aria-label="t('ai.voice.ptt_hold')"
          @pointerdown="onPttPointerDown"
          @pointerup="onPttPointerUp"
          @pointercancel="onPttPointerUp"
          @pointerleave="onPttPointerUp"
        >
          <span class="material-icons" aria-hidden="true">mic</span>
        </button>

        <button
          v-if="status === 'speaking' || status === 'thinking'"
          type="button"
          class="mini-btn"
          :aria-label="t('ai.voice.interrupt')"
          @click="emit('interrupt')"
        >
          <span class="material-icons" aria-hidden="true">front_hand</span>
        </button>

        <button
          type="button"
          class="mini-btn"
          :aria-label="t('ai.voice.expand')"
          @click="emit('update:isMinimized', false)"
        >
          <span class="material-icons" aria-hidden="true">open_in_full</span>
        </button>

        <button
          type="button"
          class="mini-btn hangup"
          :aria-label="t('ai.voice.hangup')"
          @click="emit('stop')"
        >
          <span class="material-icons" aria-hidden="true">call_end</span>
        </button>
      </div>
    </motion.div>
  </MotionPresence>
</template>

<style scoped src="./AiVoiceCallOverlay.css"></style>
