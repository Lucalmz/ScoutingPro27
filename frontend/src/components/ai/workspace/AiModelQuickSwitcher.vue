<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import type { AiProviderProfile } from '@/types'
import { PROTOCOL_META } from '@/components/ai/presets'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import { SPRING_SNAPPY } from '@/utils/motion'

defineProps<{
  profiles: AiProviderProfile[]
  activeProfile: AiProviderProfile | null
}>()

const emit = defineEmits<{
  'activate-profile': [profileId: string]
  'switch-model': [profileId: string, model: string]
  'open-settings': []
}>()

const { t } = useI18n()
const open = ref(false)
const triggerBtnRef = ref<HTMLButtonElement | null>(null)

function toggleSwitcher() {
  open.value = !open.value
}

function onDocClickClose(e: MouseEvent) {
  if (!open.value) return
  const target = e.target as HTMLElement | null
  if (!target?.closest('.model-switcher-anchor')) {
    open.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClickClose)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClickClose)
})
</script>

<template>
  <div class="model-switcher-anchor">
    <button
      ref="triggerBtnRef"
      type="button"
      class="model-switcher-pill"
      :title="t('ai.quick_switch_model')"
      @click.stop="toggleSwitcher"
    >
      <span class="pill-proto-badge">
        {{ activeProfile ? PROTOCOL_META[activeProfile.protocol].badge : 'AI' }}
      </span>
      <span class="pill-model-text">
        {{ activeProfile ? (activeProfile.modelName || activeProfile.name) : t('ai.setup_model') }}
      </span>
      <span
        class="material-icons switcher-chevron"
        :class="{ rotated: open }"
        style="font-size: 15px;"
      >expand_more</span>
    </button>

    <LiquidMorphPopover
      :open="open"
      anchor="top-left"
      :trigger="triggerBtnRef"
      class="model-quick-popover"
    >
      <LayoutGroup id="ai-quick-switcher">
        <div class="quick-sec-title">{{ t('ai.saved_profiles') }}</div>
        <div v-if="profiles.length > 0" class="quick-profile-list">
          <button
            v-for="p in profiles"
            :key="p.id"
            type="button"
            class="quick-profile-btn"
            :class="{ active: p.id === activeProfile?.id }"
            @click="emit('activate-profile', p.id)"
          >
            <motion.span
              v-if="p.id === activeProfile?.id"
              layout-id="ai-quick-profile-pill"
              :transition="SPRING_SNAPPY"
              class="quick-active-bg"
              aria-hidden="true"
            />
            <span class="pill-proto-badge quick-content">{{ PROTOCOL_META[p.protocol].badge }}</span>
            <span class="qp-name quick-content">{{ p.name }}</span>
            <span class="qp-model quick-content">{{ p.modelName }}</span>
          </button>
        </div>

        <template v-if="activeProfile && activeProfile.customModels.length > 0">
          <div class="quick-sec-title">{{ t('ai.quick_models_in_profile') }}</div>
          <div class="quick-models-grid">
            <button
              v-for="cm in activeProfile.customModels"
              :key="cm"
              type="button"
              class="quick-model-chip"
              :class="{ active: activeProfile.modelName === cm }"
              @click="emit('switch-model', activeProfile.id, cm); open = false"
            >
              <motion.span
                v-if="activeProfile.modelName === cm"
                layout-id="ai-quick-model-pill"
                :transition="SPRING_SNAPPY"
                class="quick-model-active-bg"
                aria-hidden="true"
              />
              <span class="quick-content">{{ cm }}</span>
            </button>
          </div>
        </template>
      </LayoutGroup>

      <button
        type="button"
        class="quick-manage-btn"
        @click="open = false; emit('open-settings')"
      >
        <span class="material-icons" style="font-size: 15px;">tune</span>
        <span>{{ t('ai.manage_profiles') }}</span>
      </button>
    </LiquidMorphPopover>
  </div>
</template>

<style scoped>
.model-switcher-anchor {
  position: relative;
  min-width: 0;
}

.model-switcher-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.model-switcher-pill:hover {
  border-color: var(--status-ai);
}

.switcher-chevron {
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.switcher-chevron.rotated {
  transform: rotate(180deg);
}

.pill-proto-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--status-ai-bg);
  color: var(--status-ai);
  border: 1px solid var(--status-ai-border);
  flex-shrink: 0;
}

.pill-model-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.model-quick-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  width: min(310px, 82vw);
  max-height: 360px;
  overflow-y: auto;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: var(--shadow-3);
  padding: 8px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.quick-sec-title {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--muted-foreground);
  text-transform: uppercase;
  padding: 2px 4px;
}

.quick-profile-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.quick-profile-btn {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--surface-recessed);
  color: var(--foreground);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.quick-profile-btn:hover {
  border-color: var(--border-strong);
}

.quick-profile-btn.active {
  border-color: var(--status-ai);
  background: transparent;
}

.quick-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-ai-bg);
  pointer-events: none;
  z-index: 0;
}

.quick-content {
  position: relative;
  z-index: 1;
}

.qp-name {
  font-weight: 700;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qp-model {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--muted-foreground);
}

.quick-models-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.quick-model-chip {
  position: relative;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.quick-model-chip.active {
  border-color: var(--primary);
  background: transparent;
  color: var(--primary);
  font-weight: 700;
}

.quick-model-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-success-bg);
  pointer-events: none;
  z-index: 0;
}

.quick-manage-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 7px;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.model-quick-popover {
  transform-origin: top left;
}

@media (max-width: 768px), (pointer: coarse) {
  .model-switcher-pill {
    min-height: 44px;
    padding: 0 10px;
    font-size: 13px;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }
  .pill-proto-badge,
  .pill-model-text,
  .quick-sec-title,
  .qp-model {
    font-size: 12px;
  }
  .model-quick-popover {
    width: min(310px, calc(100cqi - 24px));
    max-height: min(360px, 50dvh);
    overscroll-behavior: contain;
  }
  .quick-profile-btn,
  .quick-model-chip,
  .quick-manage-btn {
    min-height: 44px;
    font-size: 12px;
    touch-action: manipulation;
  }
  .quick-models-grid {
    gap: 8px;
  }
}
</style>
