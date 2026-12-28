<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MobileTeamScoutData } from './useMobileWizardForm'
import { calcMatchAutoCycleTime, calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'

const props = defineProps<{
  matchNumber: string
  allianceColor: 'none' | 'red' | 'blue'
  team: MobileTeamScoutData
  autoScore: number
  teleopScore: number
  endgameScore: number
  totalScore: number
  teleopBallsTotal: number
  submitStatus: 'none' | 'success' | 'error'
  submitErrorMsg: string
}>()

const { t } = useI18n()

const autoCycleSec = computed(() =>
  calcMatchAutoCycleTime(props.team.autoCycles, props.team.autoCycleTimestamps)
)

const predictCycleSec = computed(() =>
  calcMatchPredictCycleTime(props.team.teleopCycles, props.team.teleopCycleTimestamps)
)
</script>

<template>
  <section class="step-pane step-summary">
    <div class="pane-header">
      <h2 class="pane-title">{{ t('scouting.total_score') }}</h2>
      <span class="pane-subtitle">{{ t('wizard.summary_sub') }}</span>
    </div>

    <!-- Grand Score Card -->
    <div class="summary-hero-card" :class="`alliance-${allianceColor}`">
      <div class="summary-hero-top">
        <span class="summary-match-badge">Match #{{ matchNumber }}</span>
        <span class="summary-alliance-badge" :class="allianceColor">
          <span class="alliance-dot mini" :class="allianceColor"></span>
          <span>{{ allianceColor === 'red' ? t('scouting.red') : t('scouting.blue') }}</span>
        </span>
        <span class="summary-team-badge">Team #{{ team.teamNumber }}</span>
      </div>

      <div class="summary-total-row">
        <div class="total-label-col">
          <span class="total-label-text">{{ t('wizard.total_predicted') }}</span>
          <span class="total-label-sub">{{ t('wizard.predicted_sub') }}</span>
        </div>
        <div class="total-score-val">{{ totalScore }}</div>
      </div>

      <div class="summary-breakdown-grid">
        <div class="breakdown-col">
          <span class="breakdown-label">{{ t('wizard.auto_stage') }}</span>
          <span class="breakdown-val">{{ autoScore }} {{ t('wizard.pts_unit') }}</span>
          <span class="breakdown-sub">{{ t('wizard.auto_summary_sub', { balls: team.autoBalls, leave: team.autoLeave ? '✓' : '✕' }) }}</span>
        </div>
        <div class="breakdown-col">
          <span class="breakdown-label">{{ t('wizard.teleop_stage') }}</span>
          <span class="breakdown-val">{{ teleopScore }} {{ t('wizard.pts_unit') }}</span>
          <span class="breakdown-sub">{{ t('wizard.teleop_summary_sub', { balls: teleopBallsTotal, cycles: team.teleopCycles.length }) }}</span>
        </div>
        <div class="breakdown-col">
          <span class="breakdown-label">{{ t('wizard.endgame_stage') }}</span>
          <span class="breakdown-val">{{ endgameScore }} {{ t('wizard.pts_unit') }}</span>
          <span class="breakdown-sub">{{ t('wizard.endgame_summary_v2', { nectars: team.flowerNectars, bottom: team.flowerBottomBonusCount, pollens: team.flowerPollens, garden: team.gardenBalls, park: team.teleopPark ? '✓' : '✕' }) }}</span>
        </div>
      </div>

      <div v-if="team.autoCycles.length > 0" class="predict-cycle-summary-row">
        <span>{{ t('scouting.auto_cycle_time') }}:</span>
        <strong>
          {{
            autoCycleSec !== null
              ? t('scouting.predict_cycle_value', { sec: autoCycleSec })
              : t('scouting.auto_cycle_insufficient')
          }}
        </strong>
      </div>

      <div v-if="team.teleopCycles.length > 0" class="predict-cycle-summary-row">
        <span>{{ t('scouting.predict_cycle_time') }}:</span>
        <strong>
          {{
            predictCycleSec !== null
              ? t('scouting.predict_cycle_value', { sec: predictCycleSec })
              : t('scouting.predict_cycle_insufficient')
          }}
        </strong>
      </div>

      <div v-if="team.isBroken" class="broken-alert-banner">
        <span class="material-icons" style="font-size: 18px;" aria-hidden="true">warning</span>
        <span>{{ t('wizard.broken_alert') }}</span>
      </div>

      <div v-if="team.notes" class="notes-preview-box">
        <span class="notes-preview-title">{{ t('wizard.notes_prefix') }}</span>
        <span>{{ team.notes }}</span>
      </div>
    </div>

    <!-- Error Feedback Banner -->
    <div v-if="submitStatus === 'error'" class="submit-error-banner" role="alert">
      <span class="material-icons" aria-hidden="true">error_outline</span>
      <span>{{ submitErrorMsg }}</span>
    </div>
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

.alliance-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.alliance-dot.red {
  background: var(--alliance-red);
  box-shadow: none;
}

.alliance-dot.blue {
  background: var(--alliance-blue);
  box-shadow: none;
}

.alliance-dot.mini {
  width: 6px;
  height: 6px;
  margin-right: 4px;
}

/* Summary Card */
.summary-hero-card {
  background: var(--card);
  border: 1.5px solid var(--border);
  border-radius: 14px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.summary-hero-card.alliance-red {
  border-color: var(--alliance-red-border);
  border-top: 3px solid var(--alliance-red);
  box-shadow: var(--shadow-2);
}

.summary-hero-card.alliance-blue {
  border-color: var(--alliance-blue-border);
  border-top: 3px solid var(--alliance-blue);
  box-shadow: var(--shadow-2);
}

.summary-hero-top {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.summary-match-badge,
.summary-team-badge {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  font-weight: 700;
  color: var(--foreground);
}

.summary-alliance-badge {
  font-size: 12px;
  font-weight: 800;
  padding: 2px 8px;
  border-radius: 6px;
}

.summary-alliance-badge.red {
  background: var(--alliance-red-bg);
  color: var(--red-300);
  border: 1px solid var(--alliance-red-border);
}

.summary-alliance-badge.blue {
  background: var(--alliance-blue-bg);
  color: var(--blue-300);
  border: 1px solid var(--alliance-blue-border);
}

.summary-total-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-left: 3px solid var(--primary);
  border-radius: 10px;
}

.total-label-text {
  font-size: 14px;
  font-weight: 700;
  color: var(--foreground);
  display: block;
}

.total-label-sub {
  font-size: 12px;
  color: var(--muted-foreground);
  letter-spacing: 0.3px;
}

.total-score-val {
  font-size: 2.2rem;
  font-weight: 900;
  color: var(--primary);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.summary-breakdown-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
}

.breakdown-col {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-rows: auto auto;
  align-items: center;
  column-gap: 12px;
  row-gap: 2px;
  padding: 12px 14px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 10px;
  text-align: left;
}

.breakdown-label {
  grid-column: 1;
  grid-row: 1;
  font-size: 13px;
  font-weight: 700;
  color: var(--foreground);
}

.breakdown-val {
  grid-column: 2;
  grid-row: 1 / span 2;
  font-size: 18px;
  font-weight: 800;
  color: var(--foreground);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.breakdown-sub {
  grid-column: 1;
  grid-row: 2;
  font-size: 12px;
  line-height: 1.4;
  color: var(--muted-foreground);
}

.broken-alert-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  border-radius: 10px;
  color: var(--status-error-text);
  font-size: 14px;
  line-height: 1.45;
  font-weight: 600;
}

.notes-preview-box {
  font-size: 14px;
  line-height: 1.45;
  color: var(--foreground);
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  padding: 10px 12px;
  border-radius: 10px;
}

.notes-preview-title {
  color: var(--muted-foreground);
  font-weight: 600;
}

.submit-error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  border-radius: 10px;
  color: var(--status-error-text);
  font-size: 14px;
  line-height: 1.45;
  font-weight: 600;
}

.predict-cycle-summary-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  font-size: 14px;
  color: var(--muted-foreground);
}

.predict-cycle-summary-row strong {
  color: var(--status-info);
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}
</style>
