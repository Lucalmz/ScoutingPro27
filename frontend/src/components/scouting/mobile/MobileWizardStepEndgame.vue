<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { hapticLight, hapticMedium, hapticSelection, hapticWarning } from '@/utils/haptics'
import { useBumpAnimation } from '@/composables/useBumpAnimation'
import DynamicFieldsRenderer from '@/components/customFields/DynamicFieldsRenderer.vue'
import TagPicker from '@/components/common/TagPicker.vue'
import type { CustomFieldDefinition } from '@/types'
import { buildMatchFormulaContext } from '@/utils/formula'
import { calcMatchAutoCycleTime, calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import { useCustomFieldsStore } from '@/stores/customFields'
import type { MobileTeamScoutData } from './useMobileWizardForm'

const props = defineProps<{
  eventId: string
  team: MobileTeamScoutData
  endgameScore: number
  quickNotesPresets: Array<{ key: string; label: string }>
  customDefinitions: CustomFieldDefinition[]
}>()

const emit = defineEmits<{
  toggleQuickNote: [noteText: string]
}>()

const { t } = useI18n()
const { bump, getBumpClass } = useBumpAnimation()

watch(
  () => props.endgameScore,
  (next, prev) => {
    if (prev !== undefined && next !== prev) {
      bump('score', next > prev ? 'up' : 'down')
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
  if (props.eventId && customFieldsStore) {
    return customFieldsStore.getActiveFields(props.eventId, 'MATCH')
  }
  return props.customDefinitions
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
      endgameScore: props.endgameScore,
      isBroken: props.team.isBroken
    },
    fieldDefinitions: allDefinitions.value
  })
)

type EndgameCounterField =
  | 'flowerNectars'
  | 'flowerBottomBonusCount'
  | 'flowerPollens'
  | 'gardenBalls'

function setCounter(field: EndgameCounterField, rawValue: number, source: 'step' | 'chip' = 'chip') {
  const prev = props.team[field] || 0
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 0
  if (field === 'flowerNectars') {
    const clamped = Math.max(0, Math.min(8, num))
    props.team.flowerNectars = clamped
    props.team.flowerBottomBonusCount = Math.min(props.team.flowerBottomBonusCount, clamped)
    props.team.flowerPlaced = clamped > 0
    props.team.flowerBottomBonus = props.team.flowerBottomBonusCount > 0
  } else if (field === 'flowerBottomBonusCount') {
    const cap = Math.min(4, props.team.flowerNectars)
    const clamped = Math.max(0, Math.min(cap, num))
    props.team.flowerBottomBonusCount = clamped
    props.team.flowerBottomBonus = clamped > 0
  } else if (field === 'flowerPollens') {
    props.team.flowerPollens = Math.max(0, Math.min(12, num))
  } else if (field === 'gardenBalls') {
    props.team.gardenBalls = Math.max(0, Math.min(12, num))
  }
  const next = props.team[field] || 0
  if (next !== prev) {
    bump(field, next > prev ? 'up' : 'down')
    if (source === 'chip') {
      hapticSelection()
    } else if (next > prev) {
      hapticMedium()
    } else {
      hapticLight()
    }
  } else {
    hapticWarning()
  }
}

function adjustCounter(field: EndgameCounterField, delta: number) {
  setCounter(field, (props.team[field] || 0) + delta, 'step')
}
</script>

<template>
  <section class="step-pane step-endgame">
    <div class="pane-header phase-endgame">
      <div class="pane-header-row">
        <div>
          <h2 class="pane-title">
            <span class="material-icons phase-title-icon" aria-hidden="true">flag</span>
            <span>{{ t('scouting.endgame') }}</span>
          </h2>
          <span class="pane-subtitle">{{ t('wizard.endgame_header_tag') }}</span>
        </div>
        <div class="phase-score-badge">
          <span class="score-val" :class="getBumpClass('score')">{{ endgameScore }}</span>
          <span class="score-unit">{{ t('wizard.pts_unit') }}</span>
        </div>
      </div>
    </div>

    <!-- BIOBUZZ Flower & Garden Steppers -->
    <div class="mobile-endgame-steppers">
      <!-- Flower Nectars (0..8) -->
      <div class="mobile-stepper-card">
        <div class="stepper-header">
          <div class="stepper-title-wrap">
            <span class="material-icons toggle-icon icon-nectar" aria-hidden="true">local_florist</span>
            <div>
              <div class="toggle-title">{{ t('scouting.flower_nectars') }}</div>
              <div class="toggle-pts">{{ t('wizard.nectar_pts') }}</div>
            </div>
          </div>
          <div class="stepper-ctrl">
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_nectars')} -1`" :disabled="team.flowerNectars <= 0" @click="adjustCounter('flowerNectars', -1)">-</button>
            <span class="step-val" :class="getBumpClass('flowerNectars')">{{ team.flowerNectars }}</span>
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_nectars')} +1`" :disabled="team.flowerNectars >= 8" @click="adjustCounter('flowerNectars', 1)">+</button>
          </div>
        </div>
        <div class="chip-row">
          <button
            v-for="chip in [0, 1, 2, 4, 8]"
            :key="chip"
            type="button"
            class="chip-btn"
            :class="{ 'is-active': team.flowerNectars === chip }"
            :aria-pressed="team.flowerNectars === chip"
            @click="setCounter('flowerNectars', chip, 'chip')"
          >{{ chip }}</button>
        </div>
      </div>

      <!-- Bottom Nectar Bonus (0..4 <= Nectars) -->
      <div class="mobile-stepper-card">
        <div class="stepper-header">
          <div class="stepper-title-wrap">
            <span class="material-icons toggle-icon icon-bonus" aria-hidden="true">spa</span>
            <div>
              <div class="toggle-title">{{ t('scouting.flower_bottom_bonus_count') }}</div>
              <div class="toggle-pts">{{ t('wizard.bottom_bonus_pts') }}</div>
            </div>
          </div>
          <div class="stepper-ctrl">
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_bottom_bonus_count')} -1`" :disabled="team.flowerBottomBonusCount <= 0" @click="adjustCounter('flowerBottomBonusCount', -1)">-</button>
            <span class="step-val" :class="getBumpClass('flowerBottomBonusCount')">{{ team.flowerBottomBonusCount }}</span>
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_bottom_bonus_count')} +1`" :disabled="team.flowerBottomBonusCount >= Math.min(4, team.flowerNectars)" @click="adjustCounter('flowerBottomBonusCount', 1)">+</button>
          </div>
        </div>
        <div class="chip-row">
          <button
            v-for="chip in [0, 1, 2, 4]"
            :key="chip"
            type="button"
            class="chip-btn"
            :class="{ 'is-active': team.flowerBottomBonusCount === chip }"
            :aria-pressed="team.flowerBottomBonusCount === chip"
            :disabled="chip > team.flowerNectars"
            @click="setCounter('flowerBottomBonusCount', chip, 'chip')"
          >{{ chip }}</button>
        </div>
      </div>

      <!-- Flower Pollens (0..12) -->
      <div class="mobile-stepper-card">
        <div class="stepper-header">
          <div class="stepper-title-wrap">
            <span class="material-icons toggle-icon icon-pollen" aria-hidden="true">grain</span>
            <div>
              <div class="toggle-title">{{ t('scouting.flower_pollens') }}</div>
              <div class="toggle-pts">{{ t('wizard.pollen_pts') }}</div>
            </div>
          </div>
          <div class="stepper-ctrl">
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_pollens')} -1`" :disabled="team.flowerPollens <= 0" @click="adjustCounter('flowerPollens', -1)">-</button>
            <span class="step-val" :class="getBumpClass('flowerPollens')">{{ team.flowerPollens }}</span>
            <button type="button" class="btn-step" :aria-label="`${t('scouting.flower_pollens')} +1`" :disabled="team.flowerPollens >= 12" @click="adjustCounter('flowerPollens', 1)">+</button>
          </div>
        </div>
        <div class="chip-row">
          <button
            v-for="chip in [0, 2, 4, 6, 8]"
            :key="chip"
            type="button"
            class="chip-btn"
            :class="{ 'is-active': team.flowerPollens === chip }"
            :aria-pressed="team.flowerPollens === chip"
            @click="setCounter('flowerPollens', chip, 'chip')"
          >{{ chip }}</button>
        </div>
        <div v-if="team.flowerPollens > 0 && team.flowerNectars === 0" class="mobile-unowned-hint" role="status">
          <span class="material-icons" style="font-size: 16px;" aria-hidden="true">info</span>
          <span>{{ t('scouting.flower_pollen_unowned_hint') }}</span>
        </div>
      </div>

      <!-- Garden Balls (0..12) -->
      <div class="mobile-stepper-card">
        <div class="stepper-header">
          <div class="stepper-title-wrap">
            <span class="material-icons toggle-icon icon-garden" aria-hidden="true">yard</span>
            <div>
              <div class="toggle-title">{{ t('scouting.garden_balls') }}</div>
              <div class="toggle-pts">{{ t('wizard.garden_pts') }}</div>
            </div>
          </div>
          <div class="stepper-ctrl">
            <button type="button" class="btn-step" :aria-label="`${t('scouting.garden_balls')} -1`" :disabled="team.gardenBalls <= 0" @click="adjustCounter('gardenBalls', -1)">-</button>
            <span class="step-val" :class="getBumpClass('gardenBalls')">{{ team.gardenBalls }}</span>
            <button type="button" class="btn-step" :aria-label="`${t('scouting.garden_balls')} +1`" :disabled="team.gardenBalls >= 12" @click="adjustCounter('gardenBalls', 1)">+</button>
          </div>
        </div>
        <div class="chip-row">
          <button
            v-for="chip in [0, 2, 4, 6]"
            :key="chip"
            type="button"
            class="chip-btn"
            :class="{ 'is-active': team.gardenBalls === chip }"
            :aria-pressed="team.gardenBalls === chip"
            @click="setCounter('gardenBalls', chip, 'chip')"
          >{{ chip }}</button>
        </div>
      </div>
    </div>

    <!-- Toggle Group -->
    <div class="toggle-cards-group">
      <button
        type="button"
        class="toggle-card"
        :class="{ 'is-checked': team.teleopPark }"
        :aria-pressed="team.teleopPark"
        @click="team.teleopPark = !team.teleopPark; hapticSelection()"
      >
        <div class="toggle-card-left">
          <span class="material-icons toggle-icon icon-park" aria-hidden="true">local_parking</span>
          <div class="toggle-text-wrap">
            <span class="toggle-title">{{ t('scouting.teleop_park') }}</span>
            <span class="toggle-pts">{{ t('wizard.park_pts') }}</span>
          </div>
        </div>
        <div class="toggle-check-box" aria-hidden="true">
          <span v-if="team.teleopPark" class="material-icons">check</span>
        </div>
      </button>

      <button
        type="button"
        class="toggle-card"
        :class="{ 'is-checked': team.flowerDescore }"
        :aria-pressed="team.flowerDescore"
        @click="team.flowerDescore = !team.flowerDescore; hapticSelection()"
      >
        <div class="toggle-card-left">
          <span class="material-icons toggle-icon icon-descore" aria-hidden="true">cleaning_services</span>
          <div class="toggle-text-wrap">
            <span class="toggle-title">{{ t('scouting.flower_descore') }}</span>
            <span class="toggle-pts">{{ t('scouting.flower_descore_desc') }}</span>
          </div>
        </div>
        <div class="toggle-check-box" aria-hidden="true">
          <span v-if="team.flowerDescore" class="material-icons">check</span>
        </div>
      </button>

      <button
        type="button"
        class="toggle-card g410-toggle-card"
        :class="{ 'is-g410-checked': team.g410EarlyFlowerFoul }"
        :aria-pressed="team.g410EarlyFlowerFoul"
        @click="team.g410EarlyFlowerFoul = !team.g410EarlyFlowerFoul; hapticWarning()"
      >
        <div class="toggle-card-left">
          <span class="material-icons toggle-icon" aria-hidden="true">gavel</span>
          <div class="toggle-text-wrap">
            <span class="toggle-title">{{ t('scouting.g410_early_flower_foul') }}</span>
            <span class="toggle-pts">{{ t('scouting.g410_early_flower_foul_desc') }}</span>
          </div>
        </div>
        <div class="toggle-check-box g410-check" aria-hidden="true">
          <span v-if="team.g410EarlyFlowerFoul" class="material-icons">warning</span>
        </div>
      </button>

      <!-- Robot Broken Warning Switch -->
      <button
        type="button"
        class="toggle-card broken-toggle-card"
        :class="{ 'is-broken-checked': team.isBroken }"
        :aria-pressed="team.isBroken"
        @click="team.isBroken = !team.isBroken; hapticWarning()"
      >
        <div class="toggle-card-left">
          <span class="material-icons toggle-icon" aria-hidden="true">healing</span>
          <div class="toggle-text-wrap">
            <span class="toggle-title">{{ t('scouting.is_broken') }}</span>
            <span class="toggle-pts">{{ t('wizard.broken_sub') }}</span>
          </div>
        </div>
        <div class="toggle-check-box broken-check" aria-hidden="true">
          <span v-if="team.isBroken" class="material-icons">warning</span>
        </div>
      </button>
    </div>

    <!-- Quick Notes Chips -->
    <div class="notes-section">
      <label class="field-label" for="wizard-endgame-notes">{{ t('wizard.quick_notes') }}</label>
      <div class="quick-notes-grid">
        <button
          v-for="chip in quickNotesPresets"
          :key="chip.key"
          type="button"
          class="quick-note-chip"
          :class="{ 'is-active': team.notes.includes(chip.label) }"
          :aria-pressed="team.notes.includes(chip.label)"
          @click="emit('toggleQuickNote', chip.label)"
        >
          {{ chip.label }}
        </button>
      </div>

      <div class="textarea-wrap" style="margin-top: 10px;">
        <textarea
          id="wizard-endgame-notes"
          v-model="team.notes"
          class="notes-textarea"
          rows="3"
          :placeholder="t('scouting.notes_placeholder')"
        ></textarea>
      </div>
    </div>

    <!-- Team TagPicker (Shared Tags) -->
    <div v-if="parseInt(team.teamNumber) > 0" class="team-tags-container">
      <label class="field-label">{{ t('scouting.team_tags') }} (#{{ team.teamNumber }})</label>
      <TagPicker
        :event-id="eventId"
        :team-number="parseInt(team.teamNumber)"
      />
    </div>

    <!-- Custom Fields (if defined) -->
    <div v-if="customDefinitions.length > 0" class="custom-fields-box">
      <DynamicFieldsRenderer
        :definitions="customDefinitions"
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
  gap: 12px;
}

.step-endgame {
  --phase-color: var(--phase-endgame);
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

.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-bottom: 6px;
}

/* Toggle Cards Group */
.toggle-cards-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.toggle-card {
  width: 100%;
  min-height: 60px;
  height: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  cursor: pointer;
  text-align: left;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
  box-sizing: border-box;
}

.toggle-card:active {
  transform: scale(0.975);
}

.toggle-card-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
}

.toggle-icon {
  font-size: 24px;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.icon-nectar { color: var(--phase-endgame); }
.icon-bonus { color: var(--s-400); }
.icon-pollen { color: var(--status-warning); }
.icon-garden { color: var(--s-300); }
.icon-park { color: var(--status-info); }
.icon-descore { color: var(--status-ai); }

.toggle-text-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}

.toggle-title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
  color: var(--foreground);
}

.toggle-pts {
  font-size: 12px;
  line-height: 1.35;
  color: var(--muted-foreground);
}

.toggle-check-box {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 6px;
  border: 1.5px solid var(--border-strong);
  background: var(--surface-recessed);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--on-primary);
}

.toggle-card.is-checked {
  background: var(--status-success-bg);
  border-color: var(--primary);
}

.toggle-card.is-checked .toggle-icon {
  color: var(--primary);
}

.toggle-card.is-checked .toggle-pts {
  color: var(--primary);
}

.toggle-card.is-checked .toggle-check-box {
  background: var(--primary);
  border-color: var(--primary);
}

.broken-toggle-card .toggle-icon {
  color: var(--status-error);
}

.broken-toggle-card .toggle-pts {
  color: var(--status-error-text);
}

.broken-toggle-card.is-broken-checked {
  background: var(--status-error-bg);
  border-color: var(--status-error);
}

.broken-check {
  border-color: var(--status-error-border);
  color: var(--status-error);
}

.broken-toggle-card.is-broken-checked .broken-check {
  background: var(--status-error);
  color: var(--destructive-foreground);
}

/* Notes & TagPicker */
.quick-notes-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.quick-note-chip {
  min-height: 44px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 8px 14px;
  font-size: 14px;
  color: var(--foreground);
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.quick-note-chip:active {
  transform: scale(0.94);
}

.quick-note-chip.is-active {
  background: var(--status-success-bg);
  border-color: var(--primary);
  color: var(--primary);
  font-weight: 700;
}

.notes-textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 96px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 12px;
  color: var(--foreground);
  padding: 12px 14px;
  font-size: 16px;
  line-height: 1.5;
  resize: vertical;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.notes-textarea:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: var(--focus-ring-sm);
}

.team-tags-container {
  margin-top: 6px;
  padding: 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
}

.mobile-endgame-steppers {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mobile-stepper-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.stepper-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: nowrap;
}

.stepper-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.stepper-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.btn-step {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--surface-hover);
  color: var(--foreground);
  font-size: 22px;
  font-weight: 700;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-step:active:not(:disabled) {
  transform: scale(0.92);
  border-color: var(--primary);
}

.btn-step:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.step-val {
  min-width: 28px;
  text-align: center;
  font-size: 20px;
  font-weight: 800;
  color: var(--foreground);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.chip-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(44px, 1fr));
  gap: 8px;
}

.chip-btn {
  min-width: 44px;
  min-height: 44px;
  padding: 8px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
  color: var(--muted-foreground);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.chip-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.chip-btn.is-active {
  background: var(--status-success-bg);
  border-color: var(--primary);
  color: var(--primary);
}

.chip-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.mobile-unowned-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 13px;
  line-height: 1.4;
}

.team-tags-container :deep(input),
.team-tags-container :deep(textarea),
.team-tags-container :deep(select),
.custom-fields-box :deep(input),
.custom-fields-box :deep(textarea),
.custom-fields-box :deep(select) {
  font-size: 16px;
  min-height: 44px;
}

.team-tags-container :deep(.btn-add-tag),
.team-tags-container :deep(.preset-chip),
.team-tags-container :deep(.sugg-chip),
.team-tags-container :deep(.btn-confirm-add),
.team-tags-container :deep(.btn-cancel-add),
.custom-fields-box :deep(.timer-btn),
.custom-fields-box :deep(.quick-step-btn),
.custom-fields-box :deep(.capsule-chip),
.custom-fields-box :deep(.tag-flow-badge) {
  min-height: 44px;
  padding-top: 8px;
  padding-bottom: 8px;
  font-size: 13px;
}

.team-tags-container :deep(.color-picker) {
  gap: 10px;
}

.team-tags-container :deep(.color-dot) {
  width: 28px;
  height: 28px;
}

.g410-toggle-card .toggle-icon,
.g410-toggle-card .toggle-pts {
  color: var(--status-warning);
}

.g410-toggle-card.is-g410-checked {
  background: var(--status-warning-bg);
  border-color: var(--status-warning);
}

.g410-check {
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.g410-toggle-card.is-g410-checked .g410-check {
  background: var(--status-warning);
  color: var(--on-primary);
}

.bump-up-a {
  animation: endgame-bump-up-a 220ms var(--motion-ease-out);
}

.bump-up-b {
  animation: endgame-bump-up-b 220ms var(--motion-ease-out);
}

.bump-down-a {
  animation: endgame-bump-down-a 220ms var(--motion-ease-out);
}

.bump-down-b {
  animation: endgame-bump-down-b 220ms var(--motion-ease-out);
}

@keyframes endgame-bump-up-a {
  0% { transform: scale(1); }
  35% { transform: scale(1.18); }
  100% { transform: scale(1); }
}

@keyframes endgame-bump-up-b {
  0% { transform: scale(1); }
  35% { transform: scale(1.18); }
  100% { transform: scale(1); }
}

@keyframes endgame-bump-down-a {
  0% { transform: scale(1); }
  35% { transform: scale(0.88); }
  100% { transform: scale(1); }
}

@keyframes endgame-bump-down-b {
  0% { transform: scale(1); }
  35% { transform: scale(0.88); }
  100% { transform: scale(1); }
}

@media (prefers-reduced-motion: reduce) {
  .bump-up-a,
  .bump-up-b,
  .bump-down-a,
  .bump-down-b {
    animation: none;
  }
}
</style>
