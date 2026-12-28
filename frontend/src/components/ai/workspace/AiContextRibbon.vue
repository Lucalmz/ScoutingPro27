<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LayoutGroup, motion } from 'motion-v'
import type { AiContextConfig, AiContextSections } from '@/types'
import { isZhLocale } from '@/components/ai/constants'
import { AI_PERSONAS } from '@/components/ai/personas'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import {
  SPRING_CRISP,
  SPRING_SNAPPY
} from '@/utils/motion'

const props = defineProps<{
  activePersonaId: string
  contextConfig: AiContextConfig
  myTeamInput: string
  contextBadgeLabel: string
}>()

const emit = defineEmits<{
  'update:myTeamInput': [value: string]
  'change-persona': [personaId: string]
  'toggle-context': []
  'toggle-section': [section: keyof AiContextSections]
  'remove-focus-team': [teamNum: number]
  'clear-focus-match': []
}>()

const { t, locale } = useI18n()
const isZh = computed(() => isZhLocale(locale.value))
const showContextDetails = ref(false)
const personaOpen = ref(false)
const personaTriggerRef = ref<HTMLButtonElement | null>(null)

const activePersona = computed(
  () => AI_PERSONAS.find((p) => p.id === props.activePersonaId) ?? AI_PERSONAS[0]
)

function togglePersona() {
  personaOpen.value = !personaOpen.value
}

function selectPersona(id: string) {
  emit('change-persona', id)
  if (personaOpen.value) {
    personaOpen.value = false
  }
}

function closePersona(refocus = false) {
  if (!personaOpen.value) return
  personaOpen.value = false
  if (refocus) {
    personaTriggerRef.value?.focus()
  }
}

function onDocClickClose(e: MouseEvent) {
  if (!personaOpen.value) return
  const target = e.target as HTMLElement | null
  if (!target?.closest('.persona-anchor')) {
    personaOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClickClose)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClickClose)
})

function onMyTeamFieldInput(e: Event) {
  emit('update:myTeamInput', (e.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="context-ribbon">
    <div class="ribbon-top">
      <!-- Why: 替换原生 <select> 为液滴 listbox 浮层（系统原生下拉列表无法附加液滴动画），与同栏 AiModelQuickSwitcher 保持同一交互与视觉基线。 -->
      <div class="persona-anchor">
        <button
          ref="personaTriggerRef"
          type="button"
          class="persona-select"
          :class="{ open: personaOpen }"
          :title="t('ai.persona_select_title')"
          aria-haspopup="listbox"
          :aria-expanded="personaOpen ? 'true' : 'false'"
          @click.stop="togglePersona"
          @keydown.esc.prevent="closePersona(true)"
        >
          <span class="persona-select-label">{{
            isZh ? (activePersona?.nameZh ?? '') : (activePersona?.nameEn ?? '')
          }}</span>
          <span class="material-icons persona-chevron" :class="{ rotated: personaOpen }">expand_more</span>
        </button>

        <LiquidMorphPopover
          :open="personaOpen"
          anchor="top-left"
          :trigger="personaTriggerRef"
          class="persona-popover"
          role="listbox"
          @keydown.esc.prevent="closePersona(true)"
        >
          <LayoutGroup id="ai-persona-picker">
            <button
              v-for="p in AI_PERSONAS"
              :key="p.id"
              type="button"
              role="option"
              class="persona-option"
              :class="{ active: p.id === activePersonaId }"
              :aria-selected="p.id === activePersonaId ? 'true' : 'false'"
              :data-persona="p.id"
              @click="selectPersona(p.id)"
            >
              <motion.span
                v-if="p.id === activePersonaId"
                layout-id="ai-persona-active-pill"
                :transition="SPRING_SNAPPY"
                class="persona-option-active-bg"
                aria-hidden="true"
              />
              <span class="material-icons persona-option-icon">{{ p.icon }}</span>
              <span class="persona-option-name">{{ isZh ? p.nameZh : p.nameEn }}</span>
            </button>
          </LayoutGroup>
        </LiquidMorphPopover>
      </div>

      <button
        type="button"
        class="ctx-toggle-pill"
        :class="{ active: contextConfig.enabled }"
        :aria-pressed="contextConfig.enabled"
        :title="t('ai.include_data_label')"
        @click="emit('toggle-context')"
      >
        <span class="material-icons" aria-hidden="true">analytics</span>
        <span>{{ contextConfig.enabled ? t('ai.ctx_on') : t('ai.ctx_off') }}</span>
      </button>

      <label class="my-team-box" :title="t('ai.my_team_hint')">
        <span>#</span>
        <input
          :value="myTeamInput"
          type="text"
          inputmode="numeric"
          :aria-label="t('ai.my_team_hint')"
          :placeholder="t('ai.my_team_placeholder')"
          @input="onMyTeamFieldInput"
        />
      </label>

      <span class="token-meter" :title="t('ai.token_meter_hint')">{{ contextBadgeLabel }}</span>

      <button
        type="button"
        class="btn-ctx-expand"
        :aria-label="t('ai.ctx_sections_toggle')"
        :aria-expanded="showContextDetails"
        :title="t('ai.ctx_sections_toggle')"
        @click="showContextDetails = !showContextDetails"
      >
        <span class="material-icons" aria-hidden="true">{{ showContextDetails ? 'expand_less' : 'tune' }}</span>
      </button>
    </div>

    <div v-if="contextConfig.focusTeams.length > 0 || contextConfig.focusMatch" class="focus-chips-bar">
      <MotionPresence>
        <motion.span
          v-if="contextConfig.focusMatch"
          key="focus-match"
          layout
          :initial="{ opacity: 0, scale: 0.9 }"
          :animate="{ opacity: 1, scale: 1 }"
          :exit="{ opacity: 0, scale: 0.9 }"
          :transition="SPRING_CRISP"
          class="focus-chip"
        >
          {{ (contextConfig.focusMatch.tournamentLevel || '').toUpperCase() === 'PLAYOFF' ? 'P' : 'Q'
          }}{{ contextConfig.focusMatch.matchNumber }}
          <button type="button" :aria-label="t('tags.remove') || 'Remove'" @click="emit('clear-focus-match')">×</button>
        </motion.span>
        <motion.span
          v-for="ft in contextConfig.focusTeams"
          :key="ft"
          layout
          :initial="{ opacity: 0, scale: 0.9 }"
          :animate="{ opacity: 1, scale: 1 }"
          :exit="{ opacity: 0, scale: 0.9 }"
          :transition="SPRING_CRISP"
          class="focus-chip"
        >
          #{{ ft }}
          <button type="button" :aria-label="t('tags.remove') || 'Remove'" @click="emit('remove-focus-team', ft)">×</button>
        </motion.span>
      </MotionPresence>
    </div>

    <MotionCollapse :open="showContextDetails">
      <div class="section-toggles-bar">
        <button
          v-for="sec in (['rankings', 'schedule', 'pit', 'matches', 'tags', 'playoff'] as const)"
          :key="sec"
          type="button"
          class="sec-pill"
          :class="{ active: contextConfig.sections[sec] !== false }"
          :aria-pressed="contextConfig.sections[sec] !== false"
          @click="emit('toggle-section', sec)"
        >
          {{ t(`ai.ctx_sec_${sec}`) }}
        </button>
      </div>
    </MotionCollapse>
  </div>
</template>

<style scoped>
.context-ribbon {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.ribbon-top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.persona-anchor {
  position: relative;
  min-width: 0;
}

.persona-select {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 7px;
  background: var(--input);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 11.5px;
  font-weight: 600;
  max-width: 150px;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.persona-select:hover,
.persona-select.open {
  border-color: var(--status-ai);
}

.persona-select-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.persona-chevron {
  font-size: 15px;
  flex-shrink: 0;
  color: var(--muted-foreground);
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.persona-chevron.rotated {
  transform: rotate(180deg);
  color: var(--status-ai);
}

.persona-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 200px;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: var(--shadow-3);
  padding: 6px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.persona-option {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.persona-option:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.persona-option.active {
  border-color: var(--status-ai);
  background: transparent;
  font-weight: 700;
}

.persona-option-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-ai-bg);
  pointer-events: none;
  z-index: 0;
}

.persona-option-icon {
  position: relative;
  z-index: 1;
  font-size: 15px;
  color: var(--status-ai);
  flex-shrink: 0;
}

.persona-option-name {
  position: relative;
  z-index: 1;
  white-space: nowrap;
}

.ctx-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.ctx-toggle-pill.active {
  border-color: var(--status-info-border);
  background: var(--status-info-bg);
  color: var(--status-info);
}

.ctx-toggle-pill .material-icons {
  font-size: 13px;
}

.my-team-box {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 7px;
  background: var(--input);
  border: 1px solid var(--border);
  font-size: 11px;
  color: var(--muted-foreground);
}

.my-team-box input {
  width: 54px;
  background: transparent;
  border: none;
  color: var(--foreground);
  font-family: var(--font-numeric);
  font-size: 11.5px;
  font-weight: 700;
  outline: none;
}

.token-meter {
  margin-left: auto;
  font-size: 10.5px;
  font-family: var(--font-numeric);
  color: var(--muted-foreground);
  white-space: nowrap;
}

.btn-ctx-expand {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  padding: 2px;
  cursor: pointer;
  display: inline-flex;
}

.btn-ctx-expand .material-icons {
  font-size: 16px;
}

.focus-chips-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.focus-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--status-ai-bg);
  border: 1px solid var(--status-ai-border);
  color: var(--status-ai);
  font-size: 11px;
  font-weight: 700;
}

.focus-chip button {
  background: transparent;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 0 2px;
  font-size: 12px;
  line-height: 1;
}

.section-toggles-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding-top: 2px;
}

.sec-pill {
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  color: var(--muted-foreground);
  font-size: 11px;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.sec-pill.active {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--status-success-bg);
}

@media (max-width: 768px), (pointer: coarse) {
  .ribbon-top {
    flex-wrap: wrap;
    gap: 6px;
  }
  .persona-anchor,
  .ctx-toggle-pill,
  .my-team-box,
  .btn-ctx-expand {
    flex-shrink: 0;
  }
  .persona-select {
    max-width: 148px;
    padding: 0 8px;
  }
  .persona-select,
  .ctx-toggle-pill,
  .sec-pill,
  .persona-option {
    min-height: 44px;
    font-size: 12px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .ctx-toggle-pill {
    padding: 0 10px;
  }
  .my-team-box {
    min-height: 44px;
    font-size: 12px;
    padding: 0 6px;
  }
  .my-team-box input {
    width: 56px;
    font-size: 16px;
  }
  .token-meter,
  .focus-chip {
    font-size: 12px;
  }
  .btn-ctx-expand {
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    touch-action: manipulation;
  }
  .section-toggles-bar {
    gap: 8px;
  }
}
</style>
