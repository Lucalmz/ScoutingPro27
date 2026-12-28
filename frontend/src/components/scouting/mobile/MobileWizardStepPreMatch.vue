<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import { useBumpAnimation } from '@/composables/useBumpAnimation'
import { SPRING_SNAPPY } from '@/utils/motion'
import { hapticLight, hapticSelection } from '@/utils/haptics'
import type { MobileTeamScoutData } from './useMobileWizardForm'

const props = defineProps<{
  isDraftRestored: boolean
  nextPendingAssignment: {
    matchNumber: number
    teamNumber: number
    allianceColor: 'red' | 'blue'
    station: string
    tournamentLevel?: string
    series?: number
  } | null
  allianceColor: 'none' | 'red' | 'blue'
  currentTournamentLevel: string
  matchSeries?: string
  matchNumber: string
  team: MobileTeamScoutData
  bannedTeams: number[]
  pitSummary: {
    drivetrain: string
    chassisSize?: string
    flowerMechanism?: string
    ballCompatibility: string
    autoScore: number
    teleopCycles: number
    claimedEndgameScore?: number
  } | null
}>()

const emit = defineEmits<{
  clearDraft: []
  applyTask: [task: { matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number }]
  'update:allianceColor': [color: 'none' | 'red' | 'blue']
  'update:currentTournamentLevel': [level: string]
  'update:matchSeries': [val: string]
  'update:matchNumber': [val: string]
  incrementMatch: []
  decrementMatch: []
}>()

const { t, te } = useI18n()
const { bump, getBumpClass } = useBumpAnimation()

watch(
  () => props.matchNumber,
  (next, prev) => {
    if (prev !== undefined && next !== prev) {
      bump('matchNo', Number(next) >= Number(prev) ? 'up' : 'down')
    }
  }
)

function formatChassisSize(val?: string) {
  if (!val) return ''
  const key = 'pit_scout.chassis_size_presets.' + val
  return te(key) ? t(key) : val
}

function formatFlowerMech(val?: string) {
  if (!val) return ''
  const key = 'pit_scout.flower_presets.' + val
  return te(key) ? t(key) : val
}

const LEVEL_PILL_TRANSITION = { type: 'spring' as const, visualDuration: 0.24, bounce: 0.04 }

function handleClearDraft() {
  hapticLight()
  emit('clearDraft')
}

function selectAlliance(color: 'red' | 'blue') {
  emit('update:allianceColor', color)
  hapticSelection()
}

function selectLevel(level: string) {
  emit('update:currentTournamentLevel', level)
  if (level !== 'PLAYOFF') {
    emit('update:matchSeries', '0')
  }
  hapticSelection()
}
</script>

<template>
  <section class="step-pane step-pre-match">
    <!-- Draft Restored Banner -->
    <MotionCollapse :open="isDraftRestored">
      <div class="draft-restored-banner" role="status">
        <div class="draft-restored-content">
          <span class="material-icons" style="font-size: 16px;" aria-hidden="true">restore</span>
          <span>{{ t('scouting.draft_restored') }}</span>
        </div>
        <button type="button" class="btn-clear-draft" @click="handleClearDraft">
          <span class="material-icons" style="font-size: 14px;" aria-hidden="true">close</span>
          <span>{{ t('wizard.dismiss_draft') }}</span>
        </button>
      </div>
    </MotionCollapse>

    <div class="pane-header">
      <h2 class="pane-title">{{ t('wizard.pre_match') }}</h2>
      <span class="pane-subtitle">{{ t('wizard.pre_match_sub') }}</span>
    </div>

    <!-- Assigned Task Card (if available) -->
    <MotionCollapse :open="Boolean(nextPendingAssignment)">
      <div v-if="nextPendingAssignment" class="assigned-task-card" @click="emit('applyTask', nextPendingAssignment)">
        <div class="task-card-icon">
          <span class="material-icons" style="color: var(--primary);" aria-hidden="true">assignment_ind</span>
        </div>
        <div class="task-card-content">
          <div class="task-card-badge">{{ t('wizard.assigned_task') }}</div>
          <div class="task-card-title">
            Match #{{ nextPendingAssignment.matchNumber }} • Team #{{ nextPendingAssignment.teamNumber }}
            <span :class="nextPendingAssignment.allianceColor === 'red' ? 'text-red' : 'text-blue'">
              ({{ nextPendingAssignment.allianceColor === 'red' ? t('scouting.red') : t('scouting.blue') }})
            </span>
          </div>
        </div>
        <button type="button" class="btn-task-apply" @click.stop="emit('applyTask', nextPendingAssignment)">{{ t('wizard.apply_task') }}</button>
      </div>
    </MotionCollapse>

    <!-- Alliance Color Huge Selection Cards -->
    <div class="input-block">
      <span class="field-label">{{ t('scouting.alliance_color') }} *</span>
      <div class="alliance-grid">
        <button
          type="button"
          class="alliance-btn red-btn"
          :class="{ 'is-selected': allianceColor === 'red' }"
          :aria-pressed="allianceColor === 'red'"
          @click="selectAlliance('red')"
        >
          <div class="alliance-tag">{{ t('schedule.red_alliance') }}</div>
          <div class="alliance-label-row">
            <span class="alliance-dot red" aria-hidden="true"></span>
            <span class="alliance-name">{{ t('scouting.red') }}</span>
          </div>
          <span v-if="allianceColor === 'red'" class="material-icons check-mark" aria-hidden="true">check_circle</span>
        </button>

        <button
          type="button"
          class="alliance-btn blue-btn"
          :class="{ 'is-selected': allianceColor === 'blue' }"
          :aria-pressed="allianceColor === 'blue'"
          @click="selectAlliance('blue')"
        >
          <div class="alliance-tag">{{ t('schedule.blue_alliance') }}</div>
          <div class="alliance-label-row">
            <span class="alliance-dot blue" aria-hidden="true"></span>
            <span class="alliance-name">{{ t('scouting.blue') }}</span>
          </div>
          <span v-if="allianceColor === 'blue'" class="material-icons check-mark" aria-hidden="true">check_circle</span>
        </button>
      </div>
    </div>

    <!-- Tournament Level Switcher (Qual / Playoff) -->
    <div class="input-block">
      <span class="field-label">{{ t('wizard.tournament_level') }}</span>
      <LayoutGroup id="mobile-prematch-level">
        <div class="segmented-level-grid">
          <button
            type="button"
            class="btn-level-seg"
            :class="{ 'is-active': currentTournamentLevel === 'QUALIFICATION' }"
            :aria-pressed="currentTournamentLevel === 'QUALIFICATION'"
            @click="selectLevel('QUALIFICATION')"
          >
            <motion.span
              v-if="currentTournamentLevel === 'QUALIFICATION'"
              layout-id="mobile-prematch-level-pill"
              :transition="LEVEL_PILL_TRANSITION"
              class="seg-level-active-bg"
              aria-hidden="true"
            />
            <span class="seg-level-label">{{ t('wizard.level_qual') }}</span>
          </button>
          <button
            type="button"
            class="btn-level-seg"
            :class="{ 'is-active': currentTournamentLevel === 'PLAYOFF' }"
            :aria-pressed="currentTournamentLevel === 'PLAYOFF'"
            @click="selectLevel('PLAYOFF')"
          >
            <motion.span
              v-if="currentTournamentLevel === 'PLAYOFF'"
              layout-id="mobile-prematch-level-pill"
              :transition="LEVEL_PILL_TRANSITION"
              class="seg-level-active-bg is-playoff"
              aria-hidden="true"
            />
            <span class="seg-level-label">{{ t('wizard.level_playoff') }}</span>
          </button>
        </div>
      </LayoutGroup>
    </div>

    <MotionCollapse :open="currentTournamentLevel === 'PLAYOFF'">
      <div class="input-block">
        <label class="field-label" for="wizard-match-series">{{ t('scouting.match_series') }}</label>
        <div class="number-input-wrap">
          <input
            id="wizard-match-series"
            type="number"
            min="0"
            inputmode="numeric"
            :value="matchSeries ?? '0'"
            @input="emit('update:matchSeries', ($event.target as HTMLInputElement).value)"
            class="giant-num-input"
            placeholder="0"
          />
        </div>
      </div>
    </MotionCollapse>

    <!-- Match & Team Number Inputs -->
    <div class="input-row-grid">
      <div class="input-block">
        <label class="field-label" for="wizard-match-no">{{ t('wizard.match_no') }} *</label>
        <div class="number-stepper-wrap">
          <button
            type="button"
            class="btn-stepper btn-stepper-minus"
            :aria-label="`${t('wizard.match_no')} -1`"
            @click="emit('decrementMatch')"
            :disabled="parseInt(matchNumber) <= 1"
          >-</button>
          <input
            id="wizard-match-no"
            type="number"
            inputmode="numeric"
            :value="matchNumber"
            @input="emit('update:matchNumber', ($event.target as HTMLInputElement).value)"
            class="giant-num-input num-input-stepper"
            :class="getBumpClass('matchNo')"
            placeholder="1"
          />
          <button
            type="button"
            class="btn-stepper btn-stepper-plus"
            :aria-label="`${t('wizard.match_no')} +1`"
            @click="emit('incrementMatch')"
          >+</button>
        </div>
      </div>

      <div class="input-block">
        <label class="field-label" for="wizard-team-no">{{ t('wizard.team_no') }} *</label>
        <div class="number-input-wrap">
          <input
            id="wizard-team-no"
            type="number"
            inputmode="numeric"
            v-model="team.teamNumber"
            class="giant-num-input"
            placeholder=""
          />
        </div>
      </div>
    </div>

    <!-- Banned Team Warning (Weak Team) -->
    <MotionCollapse :open="bannedTeams.includes(parseInt(team.teamNumber))">
      <div class="banned-warning-card" role="alert">
        <span class="material-icons" style="font-size: 16px; color: var(--status-error);" aria-hidden="true">warning</span>
        <span>{{ t('scouting.banned_warning') }}</span>
      </div>
    </MotionCollapse>

    <!-- Pit Scout Preview Pill (if available) -->
    <MotionCollapse :open="Boolean(pitSummary)">
      <div v-if="pitSummary" class="pit-scout-pill">
        <span class="material-icons" style="font-size: 16px; color: var(--primary);" aria-hidden="true">inventory_2</span>
        <span>
          {{ t('wizard.pit_preview') }}:
          {{ t('wizard.drivetrain') }} <strong>{{ pitSummary.drivetrain }}</strong>
          <template v-if="pitSummary.chassisSize"> • <strong>{{ formatChassisSize(pitSummary.chassisSize) }}</strong></template>
          <template v-if="pitSummary.flowerMechanism"> • {{ t('wizard.flower_mech') }} <strong>{{ formatFlowerMech(pitSummary.flowerMechanism) }}</strong></template>
          • {{ t('wizard.claimed_auto') }} <strong>{{ pitSummary.autoScore }}</strong> {{ t('wizard.pts_unit') }}
          • {{ t('wizard.claimed_teleop') }} <strong>{{ pitSummary.teleopCycles }}</strong> {{ t('wizard.cycles_unit') }}
          <template v-if="pitSummary.claimedEndgameScore !== undefined"> • {{ t('wizard.claimed_endgame') }} <strong>{{ pitSummary.claimedEndgameScore }}</strong> {{ t('wizard.pts_unit') }}</template>
        </span>
      </div>
    </MotionCollapse>
  </section>
</template>

<style scoped>
.step-pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pane-header {
  margin-bottom: 2px;
}

.pane-title {
  font-size: 1.1rem;
  font-weight: 800;
  color: var(--foreground);
  margin: 0;
}

.pane-subtitle {
  font-size: 13px;
  color: var(--muted-foreground);
}

/* Draft Restored Banner */
.draft-restored-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  border-radius: 10px;
  margin-bottom: 12px;
  color: var(--status-info);
  font-size: 13px;
  font-weight: 600;
}

.draft-restored-content {
  display: flex;
  align-items: center;
  gap: 6px;
}

.btn-clear-draft {
  min-height: 44px;
  background: var(--surface-elevated);
  border: 1px solid var(--status-info-border);
  color: var(--status-info);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  padding: 8px 12px;
  border-radius: 8px;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-clear-draft:active {
  transform: scale(0.96);
}

/* Assigned Task Card */
.assigned-task-card {
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  border-left: 3px solid var(--primary);
  border-radius: 12px;
  padding: 10px 12px;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.assigned-task-card:active {
  transform: scale(0.975);
}

.task-card-content {
  flex: 1;
}

.task-card-badge {
  font-size: 12px;
  font-weight: 700;
  color: var(--primary);
  letter-spacing: 0.4px;
}

.task-card-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}

.btn-task-apply {
  min-height: 44px;
  background: var(--card);
  border: 1px solid var(--primary);
  color: var(--primary);
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-task-apply:active {
  transform: scale(0.96);
}

/* Inputs & Form controls */
.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-bottom: 6px;
}

.alliance-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.alliance-btn {
  min-height: 72px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  border-radius: 12px;
  border: 1.5px solid var(--border);
  background: var(--card);
  cursor: pointer;
  position: relative;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.alliance-btn:active {
  transform: scale(0.96);
}

.alliance-tag {
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.4px;
  opacity: 0.85;
}

.alliance-label-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.alliance-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.alliance-dot.red {
  background: var(--alliance-red);
  box-shadow: none;
}

.alliance-dot.blue {
  background: var(--alliance-blue);
  box-shadow: none;
}

.alliance-name {
  font-size: 17px;
  font-weight: 800;
}

.alliance-btn.red-btn {
  color: var(--red-300);
}

.alliance-btn.blue-btn {
  color: var(--alliance-blue);
}

.alliance-btn.red-btn.is-selected {
  background: var(--alliance-red-bg);
  border-color: var(--alliance-red);
  border-top: 3px solid var(--alliance-red);
  color: var(--g-50);
  box-shadow: var(--shadow-1);
}

.alliance-btn.blue-btn.is-selected {
  background: var(--alliance-blue-bg);
  border-color: var(--alliance-blue);
  border-top: 3px solid var(--alliance-blue);
  color: var(--g-50);
  box-shadow: var(--shadow-1);
}

.check-mark {
  position: absolute;
  top: 6px;
  right: 6px;
  font-size: 16px;
}

/* Tournament Level Switcher */
.segmented-level-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.btn-level-seg {
  position: relative;
  min-height: 48px;
  border-radius: 10px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-level-seg:active {
  transform: scale(0.96);
}

.btn-level-seg.is-active {
  background: transparent;
  border-color: var(--primary);
  color: var(--primary);
  font-weight: 700;
}

.seg-level-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-success-bg);
  pointer-events: none;
  z-index: 0;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.seg-level-active-bg.is-playoff {
  background: color-mix(in srgb, var(--status-ai) 18%, transparent);
}

.seg-level-label {
  position: relative;
  z-index: 1;
}

/* Stepper Input Wrap */
.number-stepper-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-stepper {
  width: 48px;
  height: 52px;
  border-radius: 10px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 22px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-stepper:active:not(:disabled) {
  transform: scale(0.92);
  background: var(--surface-hover);
  border-color: var(--primary);
  color: var(--primary);
}

.btn-stepper:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.num-input-stepper {
  flex: 1;
  min-width: 0;
}

.input-row-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}

@media (min-width: 420px) {
  .input-row-grid {
    grid-template-columns: 1.35fr 1fr;
    gap: 10px;
  }
}

.giant-num-input {
  width: 100%;
  box-sizing: border-box;
  height: 52px;
  background: var(--surface-recessed);
  border: 1.5px solid var(--border);
  border-radius: 10px;
  color: var(--foreground);
  font-size: 22px;
  font-weight: 800;
  text-align: center;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.giant-num-input:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: var(--focus-ring-sm);
}

.bump-up-a {
  animation: pm-bump-up-a 220ms var(--motion-ease-out);
}

.bump-up-b {
  animation: pm-bump-up-b 220ms var(--motion-ease-out);
}

.bump-down-a {
  animation: pm-bump-down-a 220ms var(--motion-ease-out);
}

.bump-down-b {
  animation: pm-bump-down-b 220ms var(--motion-ease-out);
}

@keyframes pm-bump-up-a {
  0% { transform: scale(1); }
  35% { transform: scale(1.08); }
  100% { transform: scale(1); }
}

@keyframes pm-bump-up-b {
  0% { transform: scale(1); }
  35% { transform: scale(1.08); }
  100% { transform: scale(1); }
}

@keyframes pm-bump-down-a {
  0% { transform: scale(1); }
  35% { transform: scale(0.94); }
  100% { transform: scale(1); }
}

@keyframes pm-bump-down-b {
  0% { transform: scale(1); }
  35% { transform: scale(0.94); }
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

.banned-warning-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  border-radius: 10px;
  color: var(--status-error-text);
  font-size: 12px;
  font-weight: 600;
}

.pit-scout-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--muted-foreground);
}

.pit-scout-pill strong {
  font-variant-numeric: tabular-nums;
}

.text-red { color: var(--alliance-red); }
.text-blue { color: var(--alliance-blue); }
</style>
