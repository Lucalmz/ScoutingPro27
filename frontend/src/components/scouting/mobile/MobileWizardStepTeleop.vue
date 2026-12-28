<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBumpAnimation } from '@/composables/useBumpAnimation'
import DynamicFieldsRenderer from '@/components/customFields/DynamicFieldsRenderer.vue'
import type { CustomFieldDefinition } from '@/types'
import { buildMatchFormulaContext } from '@/utils/formula'
import { calcMatchAutoCycleTime, calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import { useCustomFieldsStore } from '@/stores/customFields'
import type { MobileTeamScoutData } from './useMobileWizardForm'

const props = defineProps<{
  team: MobileTeamScoutData
  teleopScore: number
  teleopBallsTotal: number
  teleopMissedTotal: number
  teleopAccuracy: string
  lastTeleopCycleIndex: number
  currentTeleopHits: number
  currentTeleopMisses: number
  currentTeleopAttempts: number
  canStartNewTeleopCycle: boolean
  teleopPulsingGlow: boolean
  teleopCustomDefinitions: CustomFieldDefinition[]
}>()

const emit = defineEmits<{
  addTeleopCycleShot: []
  addTeleopMiss: []
  setTeleopPresetBalls: [val: number]
  handleNewTeleopCycle: []
  undoTeleop: []
  decrementCycleAtIndex: [idx: number]
  removeCycleAtIndex: [idx: number]
}>()

const { t } = useI18n()
const { bump, getBumpClass } = useBumpAnimation()

function onHitClick() {
  bump('hitBtn', 'up')
  emit('addTeleopCycleShot')
}

function onMissClick() {
  bump('missBtn', 'down')
  emit('addTeleopMiss')
}

function onPresetClick(k: number) {
  bump(`preset-${k}`, 'up')
  emit('setTeleopPresetBalls', k)
}

function onUndoClick() {
  bump('undoBtn', 'down')
  emit('undoTeleop')
}

function onNewCycleClick() {
  bump('newCycleBtn', 'up')
  emit('handleNewTeleopCycle')
}

watch(
  () => props.teleopScore,
  (next, prev) => {
    if (prev !== undefined && next !== prev) {
      bump('score', next > prev ? 'up' : 'down')
    }
  }
)

watch(
  () => props.currentTeleopHits,
  (next, prev) => {
    if (prev !== undefined && next !== prev) {
      bump('hits', next > prev ? 'up' : 'down')
    }
  }
)

watch(
  () => props.currentTeleopMisses,
  (next, prev) => {
    if (prev !== undefined && next !== prev) {
      bump('misses', next > prev ? 'up' : 'down')
    }
  }
)

let customFieldsStore: ReturnType<typeof useCustomFieldsStore> | null = null
try {
  customFieldsStore = useCustomFieldsStore()
} catch {
  // Ignore if Pinia not mounted
}

const allDefinitions = computed(() => {
  const evtId = props.teleopCustomDefinitions[0]?.eventId
  if (evtId && customFieldsStore) {
    return customFieldsStore.getActiveFields(evtId, 'MATCH')
  }
  return props.teleopCustomDefinitions
})

const formulaContext = computed(() =>
  buildMatchFormulaContext({
    formData: {
      ...props.team,
      teamNumber: parseInt(props.team.teamNumber) || 0,
      autoCycleTimeSec: calcMatchAutoCycleTime(props.team.autoCycles, props.team.autoCycleTimestamps),
      predictCycleTimeSec: calcMatchPredictCycleTime(props.team.teleopCycles, props.team.teleopCycleTimestamps)
    },
    record: {
      teleopScore: props.teleopScore,
      isBroken: props.team.isBroken
    },
    fieldDefinitions: allDefinitions.value
  })
)
</script>

<template>
  <section class="step-pane step-teleop">
    <div class="pane-header phase-teleop">
      <div class="pane-header-row">
        <div>
          <h2 class="pane-title">
            <span class="material-icons phase-title-icon" aria-hidden="true">sports_esports</span>
            <span>{{ t('scouting.teleop') }} (120s)</span>
          </h2>
          <span class="pane-subtitle">{{ t('wizard.teleop_sub') }}</span>
        </div>
        <div class="phase-score-badge">
          <span class="score-val" :class="getBumpClass('score')">{{ teleopScore }}</span>
          <span class="score-unit">{{ t('wizard.pts_unit') }}</span>
        </div>
      </div>
    </div>

    <!-- Live Cycles Ticker -->
    <div class="cycles-ticker-bar">
      <div class="ticker-stat">
        <span class="ticker-label">{{ t('wizard.total_scored') }}</span>
        <span class="ticker-val text-green" :class="getBumpClass('hits')">{{ teleopBallsTotal }}</span>
      </div>
      <div class="ticker-divider"></div>
      <div class="ticker-stat">
        <span class="ticker-label">{{ t('wizard.completed_cycles') }}</span>
        <span class="ticker-val">{{ team.teleopCycles.length }} {{ t('wizard.cycles_unit') }}</span>
      </div>
      <div class="ticker-divider"></div>
      <div class="ticker-stat">
        <span class="ticker-label">{{ t('wizard.missed_balls') }}</span>
        <span class="ticker-val text-red">{{ teleopMissedTotal }}</span>
      </div>
      <div class="ticker-divider"></div>
      <div class="ticker-stat">
        <span class="ticker-label">{{ t('wizard.accuracy') }}</span>
        <span class="ticker-val">{{ teleopAccuracy }}</span>
      </div>
    </div>

    <!-- Reserved-height Cycle History Chips Rail (prevents vertical shift on first HIT) -->
    <div class="cycle-chips-rail">
      <div v-if="team.teleopCycles.length > 0" class="cycle-chips-scroll">
        <div
          v-for="(balls, idx) in team.teleopCycles"
          :key="'c-' + idx"
          role="group"
          tabindex="0"
          class="cycle-chip"
          :class="{ 'is-current': idx === lastTeleopCycleIndex }"
          @click="emit('decrementCycleAtIndex', idx)"
          @keydown.enter.self="emit('decrementCycleAtIndex', idx)"
          :title="t('wizard.undo_btn')"
        >
          <span class="chip-idx">#{{ idx + 1 }}</span>
          <span class="chip-val">{{ balls }} {{ t('wizard.balls_unit') }}</span>
          <span v-if="(team.teleopMissedCycles[idx] || 0) > 0" class="chip-miss-val text-red">
            ({{ team.teleopMissedCycles[idx] }}{{ t('wizard.missed_short') }})
          </span>
          <button
            type="button"
            class="chip-remove-icon"
            :aria-label="t('tags.remove') || 'Remove'"
            @click.stop="emit('removeCycleAtIndex', idx)"
          >
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Tactical Thumb Cockpit Deck for TeleOp (presets + HIT/MISS + UNDO/NEXT CYCLE) -->
    <div class="mobile-tactical-deck">
      <div class="current-cycle-status-card">
        <div class="current-cycle-meta">
          <span class="cycle-badge">
            {{ t('wizard.cycle_in_progress', { cycle: team.teleopCycles.length || 1 }) }}
          </span>
          <div
            class="ball-slots-row"
            role="img"
            :aria-label="`${currentTeleopHits} hit, ${currentTeleopMisses} miss, 4 max`"
          >
            <span
              v-for="dotIdx in 4"
              :key="'dot-' + dotIdx"
              class="slot-dot"
              :class="{
                'is-hit': dotIdx <= currentTeleopHits,
                'is-miss': dotIdx > currentTeleopHits && dotIdx <= currentTeleopHits + currentTeleopMisses
              }"
            ></span>
          </div>
        </div>

        <!-- 4 Quick Preset Capsules with Safety Truncation -->
        <div class="preset-capsules-grid">
          <button
            v-for="k in [1, 2, 3, 4]"
            :key="'preset-' + k"
            type="button"
            class="btn-preset-capsule"
            :class="[{ 'is-active': currentTeleopHits === k }, getBumpClass(`preset-${k}`)]"
            :aria-pressed="currentTeleopHits === k"
            @click="onPresetClick(k)"
          >
            {{ t('wizard.preset_balls', { count: k }) }}
          </button>
        </div>
      </div>

      <div class="tactical-trigger-grid hero-button-wrap hero-teleop-wrap">
        <button
          type="button"
          class="btn-hero-hit teleop-hero-hit"
          :class="getBumpClass('hitBtn')"
          @click="onHitClick"
        >
          <div class="hero-card-top">
            <span class="material-icons hero-icon-giant" aria-hidden="true">gps_fixed</span>
            <span class="hero-readout-pill tabular-nums" :class="getBumpClass('hits')">{{ currentTeleopHits }}</span>
          </div>
          <div class="hero-text-col">
            <span class="hero-giant-title">{{ t('wizard.teleop_giant_hit') }}</span>
            <span class="hero-giant-subtitle">
              {{ currentTeleopAttempts >= 4 ? t('wizard.cap_reached_tip') : t('wizard.teleop_giant_sub') }}
            </span>
          </div>
        </button>

        <button
          type="button"
          class="btn-secondary-action btn-miss"
          :class="getBumpClass('missBtn')"
          @click="onMissClick"
        >
          <div class="hero-card-top">
            <span class="material-icons miss-icon" aria-hidden="true">close</span>
            <span class="miss-readout-pill tabular-nums" :class="getBumpClass('misses')">{{ currentTeleopMisses }}</span>
          </div>
          <div class="miss-card-bottom">
            <span class="miss-btn-label">{{ t('wizard.teleop_miss') }}</span>
            <span v-if="teleopMissedTotal > 0" class="mini-count-badge">{{ teleopMissedTotal }}</span>
          </div>
        </button>
      </div>

      <div class="tactical-cycle-control-row secondary-actions-grid next-cycle-action-row">
        <button
          type="button"
          class="btn-secondary-action btn-undo"
          :class="getBumpClass('undoBtn')"
          @click="onUndoClick"
        >
          <span class="material-icons" style="font-size: 18px;" aria-hidden="true">undo</span>
          <span>{{ t('wizard.teleop_undo') }}</span>
        </button>

        <button
          type="button"
          class="btn-new-cycle"
          :class="[
            {
              'pulsing-glow': teleopPulsingGlow,
              'is-disabled-soft': !canStartNewTeleopCycle
            },
            getBumpClass('newCycleBtn')
          ]"
          :aria-disabled="!canStartNewTeleopCycle ? 'true' : undefined"
          @click="onNewCycleClick"
        >
          <span class="new-cycle-top">
            <span class="material-icons" style="font-size: 18px;" aria-hidden="true">skip_next</span>
            <span class="new-cycle-text">{{ t('wizard.next_cycle_btn') }}</span>
          </span>
          <span class="new-cycle-hint">{{ t('wizard.next_cycle_sub') }}</span>
        </button>
      </div>
    </div>

    <!-- Custom Fields (TeleOp) -->
    <div v-if="teleopCustomDefinitions.length > 0" class="custom-fields-box">
      <DynamicFieldsRenderer
        :definitions="teleopCustomDefinitions"
        :all-definitions="allDefinitions"
        :formula-context="formulaContext"
        v-model="team.customFields"
      />
    </div>
  </section>
</template>

<style scoped>
.step-pane {
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
}

.step-teleop {
  --phase-color: var(--phase-teleop);
}

.pane-header {
  margin-bottom: 2px;
  background: var(--card);
  border: 1px solid var(--border);
  border-left: 3px solid var(--phase-color);
  border-radius: 12px;
  padding: 10px 12px;
}

.pane-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pane-header-row > div:first-child {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pane-title {
  font-size: 1.1rem;
  font-weight: 800;
  color: var(--foreground);
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.phase-title-icon {
  font-size: 18px;
  color: var(--phase-color);
  flex-shrink: 0;
}

.pane-subtitle {
  display: block;
  font-size: 13px;
  line-height: 1.3;
  color: var(--muted-foreground);
}

.phase-score-badge {
  display: flex;
  align-items: baseline;
  flex-shrink: 0;
  gap: 3px;
  background: var(--surface-recessed);
  border: 1px solid color-mix(in srgb, var(--phase-color) 35%, var(--border));
  padding: 4px 12px;
  border-radius: 10px;
}

.score-val {
  font-size: 1.25rem;
  font-weight: 800;
  color: var(--phase-color);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.score-unit {
  font-size: 12px;
  color: var(--muted-foreground);
}

/* Ticker & Chips */
.cycles-ticker-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 8px 4px;
}

.ticker-stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  padding: 0 2px;
}

.ticker-label {
  font-size: 12px;
  color: var(--muted-foreground);
  text-align: center;
  line-height: 1.2;
}

.ticker-val {
  font-size: 14px;
  font-weight: 800;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.ticker-divider {
  width: 1px;
  height: 24px;
  background: var(--border-subtle);
}

.cycle-chips-rail {
  min-height: 50px;
  display: flex;
  align-items: center;
}

.cycle-chips-scroll {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x proximity;
  padding: 2px 2px;
  width: 100%;
  scrollbar-width: none;
}

.cycle-chips-scroll::-webkit-scrollbar {
  display: none;
}

.cycle-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  scroll-snap-align: start;
  background: var(--card);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 0 4px 0 12px;
  font-size: 13px;
  white-space: nowrap;
  color: var(--foreground);
  cursor: pointer;
  flex-shrink: 0;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.cycle-chip:active {
  transform: scale(0.95);
  background: var(--status-error-bg);
  border-color: var(--status-error);
}

.cycle-chip.is-current {
  border-color: color-mix(in srgb, var(--phase-color) 45%, var(--border));
  background: color-mix(in srgb, var(--phase-color) 9%, var(--surface-recessed));
}

.chip-idx {
  color: var(--muted-foreground);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}

.chip-val {
  color: var(--primary);
  font-weight: 700;
}

.chip-miss-val {
  font-size: 12px;
  font-weight: 600;
}

.chip-remove-icon {
  min-width: 36px;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  padding: 0;
  border-radius: 8px;
}

.chip-remove-icon .material-icons {
  font-size: 16px;
}

/* Current Cycle Status Card & Preset Capsules */
.current-cycle-status-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px;
}

.current-cycle-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.cycle-badge {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 700;
  color: var(--phase-color);
}

.ball-slots-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 999px;
}

.slot-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1px solid var(--border-strong);
  background: var(--g-750);
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.slot-dot.is-hit {
  background: var(--primary);
  border-color: var(--primary);
  animation: slot-pop 220ms var(--motion-ease-out);
}

.slot-dot.is-miss {
  background: var(--status-error);
  border-color: var(--status-error);
  animation: slot-pop 220ms var(--motion-ease-out);
}

@keyframes slot-pop {
  0% { transform: scale(0.75); }
  45% { transform: scale(1.28); }
  100% { transform: scale(1); }
}

.preset-capsules-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.btn-preset-capsule {
  min-height: 44px;
  border-radius: 10px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn-preset-capsule:active {
  transform: scale(0.95);
}

.btn-preset-capsule.is-active {
  background: var(--status-success-bg);
  border-color: var(--primary);
  color: var(--primary);
  box-shadow: none;
}

/* Tactical Deck (anchored in bottom thumb zone) */
.mobile-tactical-deck {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: auto;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 10px;
}

.tactical-trigger-grid {
  display: grid;
  grid-template-columns: 1.55fr 1fr;
  gap: 10px;
  width: 100%;
}

.btn-hero-hit {
  position: relative;
  width: 100%;
  min-height: 108px;
  border-radius: 12px;
  border: 1.5px solid var(--status-success-border);
  background: var(--status-success-bg);
  color: var(--primary);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 6px;
  box-shadow: var(--shadow-1);
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
  box-sizing: border-box;
  padding: 12px 14px 12px 16px;
  overflow: hidden;
}

.btn-hero-hit::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--primary);
}

.btn-hero-hit:active {
  transform: scale(0.96);
  background: var(--s-800);
  border-color: var(--primary);
}

.hero-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.hero-icon-giant {
  font-size: 28px;
  color: var(--primary);
  flex-shrink: 0;
}

.miss-icon {
  font-size: 24px;
  color: var(--status-error);
  flex-shrink: 0;
}

.hero-text-col {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  min-width: 0;
}

.hero-giant-title {
  font-size: 17px;
  font-weight: 900;
  letter-spacing: 0.02em;
  color: var(--s-200);
  line-height: 1.2;
}

.hero-giant-subtitle {
  font-size: 12px;
  color: var(--muted-foreground);
  margin-top: 2px;
  line-height: 1.3;
}

.hero-readout-pill {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 26px;
  font-weight: 900;
  color: var(--primary);
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px 12px;
  min-width: 44px;
  text-align: center;
  flex-shrink: 0;
}

.btn-secondary-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--foreground);
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-secondary-action:active {
  transform: scale(0.96);
}

.btn-miss {
  position: relative;
  min-height: 108px;
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 6px;
  padding: 12px 12px 12px 16px;
  background: var(--status-error-bg);
  border: 1.5px solid var(--status-error-border);
  color: var(--status-error-text);
  overflow: hidden;
  box-shadow: var(--shadow-1);
}

.btn-miss::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--status-error);
}

.btn-miss:active {
  background: color-mix(in srgb, var(--status-error) 22%, var(--status-error-bg));
  border-color: var(--status-error);
}

.miss-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.miss-btn-label {
  font-weight: 800;
  font-size: 14px;
  text-align: left;
  line-height: 1.2;
}

.miss-readout-pill {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 22px;
  font-weight: 900;
  color: var(--status-error);
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px 10px;
  min-width: 38px;
  text-align: center;
}

.mini-count-badge {
  position: static;
  flex-shrink: 0;
  background: var(--status-error);
  color: var(--destructive-foreground);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 800;
  border-radius: 9999px;
  padding: 1px 7px;
  line-height: 1.3;
}

.tactical-cycle-control-row {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 10px;
  margin-top: 0;
}

.btn-undo {
  min-height: 52px;
  height: auto;
  padding: 8px 10px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  color: var(--foreground);
  border-radius: 12px;
  white-space: normal;
  text-align: center;
}

.btn-undo:active {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.btn-new-cycle {
  width: 100%;
  min-height: 52px;
  height: auto;
  padding: 8px 12px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 12px;
  background: var(--card);
  border: 1.5px solid var(--primary);
  color: var(--primary);
  font-size: 14px;
  font-weight: 800;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.new-cycle-top {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.btn-new-cycle:active {
  transform: scale(0.97);
}

.btn-new-cycle .new-cycle-hint {
  font-size: 12px;
  font-weight: 500;
  color: var(--muted-foreground);
  line-height: 1.2;
}

.btn-new-cycle.is-disabled-soft {
  opacity: 0.45;
  border-color: var(--border-strong);
  color: var(--muted-foreground);
}

@keyframes pulsing-glow {
  0%, 100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.85;
    transform: scale(1.02);
  }
}

.btn-new-cycle.pulsing-glow {
  animation: pulsing-glow 1.2s var(--motion-ease-in-out) infinite;
  border-color: var(--primary);
  background: var(--status-success-bg);
  color: var(--primary);
}

.btn-new-cycle.pulsing-glow .new-cycle-hint {
  color: var(--s-200);
}

@media (prefers-reduced-motion: reduce) {
  .btn-new-cycle.pulsing-glow {
    animation: none;
  }
}

.bump-up-a {
  animation: teleop-tap-up-a 220ms var(--motion-ease-out);
}

.bump-up-b {
  animation: teleop-tap-up-b 220ms var(--motion-ease-out);
}

.bump-down-a {
  animation: teleop-tap-down-a 220ms var(--motion-ease-out);
}

.bump-down-b {
  animation: teleop-tap-down-b 220ms var(--motion-ease-out);
}

@keyframes teleop-tap-up-a {
  0% { transform: scale(1); }
  30% { transform: scale(0.955); opacity: 0.9; }
  65% { transform: scale(1.04); opacity: 1; }
  100% { transform: scale(1); }
}

@keyframes teleop-tap-up-b {
  0% { transform: scale(1); }
  30% { transform: scale(0.955); opacity: 0.9; }
  65% { transform: scale(1.04); opacity: 1; }
  100% { transform: scale(1); }
}

@keyframes teleop-tap-down-a {
  0% { transform: scale(1); }
  35% { transform: scale(0.94); opacity: 0.88; }
  100% { transform: scale(1); }
}

@keyframes teleop-tap-down-b {
  0% { transform: scale(1); }
  35% { transform: scale(0.94); opacity: 0.88; }
  100% { transform: scale(1); }
}

@media (max-height: 500px) and (pointer: coarse) {
  .btn-hero-hit,
  .btn-miss {
    min-height: 76px;
  }
}

.custom-fields-box :deep(input),
.custom-fields-box :deep(textarea),
.custom-fields-box :deep(select) {
  font-size: 16px;
  min-height: 44px;
}

.custom-fields-box :deep(.timer-btn),
.custom-fields-box :deep(.quick-step-btn),
.custom-fields-box :deep(.capsule-chip),
.custom-fields-box :deep(.tag-flow-badge) {
  min-height: 44px;
  font-size: 13px;
}

@media (prefers-reduced-motion: reduce) {
  .btn-new-cycle.pulsing-glow,
  .slot-dot.is-hit,
  .slot-dot.is-miss,
  .bump-up-a,
  .bump-up-b,
  .bump-down-a,
  .bump-down-b {
    animation: none;
  }
}

.text-red { color: var(--status-error-text); }
.text-green { color: var(--primary); }
</style>
