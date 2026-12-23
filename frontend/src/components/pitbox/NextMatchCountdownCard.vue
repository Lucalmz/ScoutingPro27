<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePitBoxStore } from '@/stores/pitBox'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import { getCalibratedClockForEvent } from 'prometheus-sync/clock'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
import type { TimelineMatchEntry } from '@/utils/pitbox/nextMatchEngine'

const props = defineProps<{
  eventId: string
}>()

const emit = defineEmits<{
  (e: 'openWhiteboard', match: WhiteboardInitialMatch): void
}>()

const { t } = useI18n()
const pitBoxStore = usePitBoxStore()

const nowMs = ref(Date.now())
const showManualFallback = ref(false)
const showOutlierDetails = ref(false)
const showForecastList = ref(false)
const manualMinutesInput = ref(15)
const manualCurrMatchInput = ref(1)
const manualIntervalInput = ref(7)
let tickTimer: ReturnType<typeof setInterval> | null = null

function refreshNow() {
  try {
    nowMs.value = props.eventId ? getCalibratedClockForEvent(props.eventId).now() : Date.now()
  } catch {
    nowMs.value = Date.now()
  }
}

onMounted(() => {
  refreshNow()
  manualCurrMatchInput.value = pitBoxStore.opsState.manualCurrentMatchNum || 1
  manualIntervalInput.value = pitBoxStore.opsState.avgMatchIntervalMin || 7
  tickTimer = setInterval(refreshNow, 1000)
})

onBeforeUnmount(() => {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
})

const snapshot = computed(() => pitBoxStore.getMatchAndBatterySnapshot(nowMs.value))
const nextMatch = computed(() => snapshot.value.timeline.nextMatch)
const onDeckMatch = computed(() => snapshot.value.timeline.onDeckMatch)
const countdown = computed(() => snapshot.value.countdown)
const recommended = computed(() => snapshot.value.recommendation)
const activeStats = computed(() => countdown.value.prediction.activeStats)
const isAutoPredict = computed(() => pitBoxStore.opsState.autoPredictEnabled !== false)

const teamUpcomingForecasts = computed(() => {
  const map = countdown.value.prediction.matchTimingsByKey
  return snapshot.value.timeline.upcomingMatches.slice(0, 5).map((m) => {
    const pred = map[m.key]
    return {
      match: m,
      scheduledStartMs: pred?.scheduledStartMs ?? m.startTimeMs,
      predictedStartMs: pred?.predictedStartMs ?? m.startTimeMs,
      delayMin: pred?.delayMin ?? null
    }
  })
})

function formatClockTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--'
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function toggleAutoPredict() {
  pitBoxStore.updateOpsState({ autoPredictEnabled: !isAutoPredict.value })
}

function jumpToWhiteboard(match: TimelineMatchEntry | null) {
  if (!match) return
  emit('openWhiteboard', {
    matchNumber: match.matchNumber,
    tournamentLevel: match.tournamentLevel,
    series: match.series,
    teams: {
      red1: match.redTeams[0] ?? 0,
      red2: match.redTeams[1] ?? 0,
      blue1: match.blueTeams[0] ?? 0,
      blue2: match.blueTeams[1] ?? 0
    }
  })
}

function quickSwapRecommended() {
  const bat = recommended.value.battery
  if (!bat) return
  pitBoxStore.swapBatteryToRobot(bat.id, nextMatch.value?.badge || '')
}

function applyManualPace() {
  pitBoxStore.updateOpsState({
    manualCurrentMatchNum: Number(manualCurrMatchInput.value) || 0,
    avgMatchIntervalMin: Number(manualIntervalInput.value) || 7
  })
}
</script>

<template>
  <section class="countdown-card" :class="`phase-${countdown.phase}`" data-testid="next-match-countdown-card">
    <div class="countdown-head">
      <div>
        <div class="eyebrow-label">{{ t('pitbox.next_match_title') }}</div>
        <div class="team-target-sub">
          <span v-if="snapshot.targetTeamNumber">
            {{ t('pitbox.watching_team', { team: snapshot.targetTeamNumber }) }}
          </span>
          <span v-else class="warn-muted">{{ t('pitbox.no_target_team') }}</span>
        </div>
      </div>

      <span class="phase-pill" :class="`phase-${countdown.phase}`">
        {{
          countdown.phase === 'queueing'
            ? t('pitbox.phase_queueing')
            : countdown.phase === 'prep_warn'
              ? t('pitbox.phase_prep_warn')
              : countdown.phase === 'charging_window'
                ? t('pitbox.phase_charging_window')
                : t('pitbox.phase_idle')
        }}
      </span>
    </div>

    <div class="countdown-clock-row">
      <div class="countdown-timer-value" data-testid="countdown-timer-text">
        {{ countdown.formattedCountdown }}
      </div>
      <div class="countdown-meta-col">
        <div v-if="nextMatch" class="match-badge-row">
          <span class="match-badge" :class="nextMatch.ourAlliance">{{ nextMatch.badge }}</span>
          <button type="button" class="btn-link-wb" @click="jumpToWhiteboard(nextMatch)">
            <span class="material-icons">draw</span>
            <span>{{ t('pitbox.open_whiteboard') }}</span>
          </button>
        </div>
        <div v-if="nextMatch" class="alliances-line">
          <span class="alliance-red-text">R: {{ nextMatch.redTeams.join(' / ') || '--' }}</span>
          <span class="alliance-sep">vs</span>
          <span class="alliance-blue-text">B: {{ nextMatch.blueTeams.join(' / ') || '--' }}</span>
        </div>
        <div v-if="onDeckMatch" class="on-deck-line">
          {{ t('pitbox.on_deck') }}: <strong>{{ onDeckMatch.badge }}</strong>
          ({{ onDeckMatch.redTeams.join('/') }} vs {{ onDeckMatch.blueTeams.join('/') }})
        </div>
      </div>
    </div>

    <!-- < 20 min Battery Swap Alert -->
    <div
      v-if="countdown.needsBatterySwapWarning"
      class="battery-swap-alert"
      data-testid="battery-swap-warning"
    >
      <div class="swap-alert-left">
        <span class="material-icons">battery_alert</span>
        <div>
          <div class="swap-alert-title">{{ t('pitbox.swap_warning_title') }}</div>
          <div class="swap-alert-desc">
            {{ countdown.swapWarningReasonKey ? t(countdown.swapWarningReasonKey) : '' }}
            <span v-if="recommended.battery">
              · {{ t(recommended.reasonKey, recommended.reasonParams) }}
            </span>
          </div>
        </div>
      </div>
      <button
        v-if="recommended.battery"
        type="button"
        class="btn-swap-now"
        @click="quickSwapRecommended"
      >
        {{ t('pitbox.swap_now_btn', { label: recommended.battery.label }) }}
      </button>
    </div>

    <!-- Auto Schedule Delay & Efficiency Telemetry -->
    <div
      v-if="activeStats && (activeStats.currentDelayMin !== null || activeStats.efficiencyPct !== null || activeStats.rejectedOutliers.length > 0)"
      class="pace-telemetry-box"
      data-testid="pace-telemetry-box"
    >
      <div class="pace-telemetry-top">
        <div class="pace-badges">
          <span
            v-if="activeStats.currentDelayMin !== null"
            class="pace-delay-pill"
            :class="{
              late: activeStats.currentDelayMin > 0,
              early: activeStats.currentDelayMin < 0,
              ontime: activeStats.currentDelayMin === 0
            }"
          >
            {{
              activeStats.currentDelayMin > 0
                ? t('schedule.pace_delay_late', { min: activeStats.currentDelayMin })
                : activeStats.currentDelayMin < 0
                  ? t('schedule.pace_delay_early', { min: activeStats.currentDelayMin })
                  : t('schedule.pace_on_time')
            }}
          </span>

          <span v-if="activeStats.efficiencyPct !== null && activeStats.robustActualIntervalMin !== null && activeStats.scheduledIntervalMin !== null" class="pace-eff-pill">
            {{
              t('pitbox.pace_summary_line', {
                pct: activeStats.efficiencyPct,
                actual: activeStats.robustActualIntervalMin.toFixed(1),
                sched: activeStats.scheduledIntervalMin.toFixed(1)
              })
            }}
          </span>
          <span v-else-if="activeStats.robustActualIntervalMin !== null && activeStats.hasActualTiming" class="pace-eff-pill">
            {{ t('pitbox.pace_summary_actual_only', { actual: activeStats.robustActualIntervalMin.toFixed(1) }) }}
          </span>
        </div>

        <button
          v-if="activeStats.rejectedOutliers.length > 0"
          type="button"
          class="btn-outlier-pill"
          :aria-expanded="showOutlierDetails"
          data-testid="outlier-toggle-btn"
          @click="showOutlierDetails = !showOutlierDetails"
        >
          <span class="material-icons">filter_alt</span>
          <span>{{ t('pitbox.outliers_filtered_pill', { count: activeStats.rejectedOutliers.length }) }}</span>
          <span class="material-icons chevron-mini" :class="{ rotated: showOutlierDetails }" aria-hidden="true">expand_more</span>
        </button>
      </div>

      <MotionCollapse :open="showOutlierDetails && activeStats.rejectedOutliers.length > 0">
        <div class="outlier-detail-list">
          <div
            v-for="item in activeStats.rejectedOutliers"
            :key="`${item.fromKey}-${item.toKey}`"
            class="outlier-detail-row"
          >
            {{
              t('pitbox.outlier_item_desc', {
                from: item.fromBadge,
                to: item.toBadge,
                actual: item.actualIntervalMin.toFixed(1),
                sched: item.scheduledIntervalMin !== null ? item.scheduledIntervalMin.toFixed(1) : '--',
                excess: item.excessMin.toFixed(1)
              })
            }}
          </div>
          <div v-if="activeStats.naiveActualIntervalMin !== null" class="outlier-naive-note">
            {{ t('pitbox.outlier_naive_note', { naive: activeStats.naiveActualIntervalMin.toFixed(1) }) }}
          </div>
        </div>
      </MotionCollapse>
    </div>

    <!-- Schedule Delay Calibration (CRDT Synced) -->
    <div class="delay-cal-bar">
      <div class="delay-label-row">
        <div class="delay-left-group">
          <button
            type="button"
            class="btn-auto-predict"
            :class="{ active: isAutoPredict }"
            data-testid="auto-predict-toggle-btn"
            :title="t('pitbox.auto_predict_hint')"
            @click="toggleAutoPredict"
          >
            <span class="material-icons">{{ isAutoPredict ? 'auto_awesome' : 'tune' }}</span>
            <span>{{ isAutoPredict ? t('pitbox.auto_predict_on') : t('pitbox.auto_predict_off') }}</span>
          </button>
          <span>
            {{ isAutoPredict ? t('pitbox.manual_fine_tune_label') : t('pitbox.delay_offset_label') }}:
            <strong class="delay-val">
              {{ pitBoxStore.opsState.delayOffsetMin >= 0 ? `+${pitBoxStore.opsState.delayOffsetMin}` : pitBoxStore.opsState.delayOffsetMin }}m
            </strong>
          </span>
        </div>
        <div class="delay-right-group">
          <span v-if="!isAutoPredict && countdown.suggestedDelayMin !== null" class="suggested-lag">
            {{ t('pitbox.suggested_lag', { min: countdown.suggestedDelayMin }) }}
            <button
              type="button"
              class="btn-apply-lag"
              @click="pitBoxStore.updateOpsState({ delayOffsetMin: countdown.suggestedDelayMin! })"
            >
              {{ t('pitbox.apply') }}
            </button>
          </span>
          <button
            v-if="teamUpcomingForecasts.length > 0"
            type="button"
            class="btn-forecast-toggle"
            :aria-expanded="showForecastList"
            data-testid="forecast-toggle-btn"
            @click="showForecastList = !showForecastList"
          >
            <span class="material-icons">schedule</span>
            <span>{{ t('pitbox.upcoming_forecast_toggle', { count: teamUpcomingForecasts.length }) }}</span>
            <span class="material-icons chevron-mini" :class="{ rotated: showForecastList }" aria-hidden="true">expand_more</span>
          </button>
        </div>
      </div>

      <MotionCollapse :open="showForecastList && teamUpcomingForecasts.length > 0">
        <div class="forecast-list-drawer" data-testid="upcoming-forecast-list">
          <div v-for="entry in teamUpcomingForecasts" :key="entry.match.key" class="forecast-row">
            <span class="forecast-badge" :class="entry.match.ourAlliance">{{ entry.match.badge }}</span>
            <span class="forecast-sched">{{ t('pitbox.forecast_sched_time', { time: formatClockTime(entry.scheduledStartMs) }) }}</span>
            <span class="forecast-arrow">→</span>
            <span class="forecast-pred">{{ t('pitbox.forecast_pred_time', { time: formatClockTime(entry.predictedStartMs) }) }}</span>
            <span
              v-if="entry.delayMin !== null && entry.delayMin !== 0"
              class="forecast-delta"
              :class="{ late: entry.delayMin > 0, early: entry.delayMin < 0 }"
            >
              {{ entry.delayMin > 0 ? `+${entry.delayMin}m` : `${entry.delayMin}m` }}
            </span>
          </div>
          <div v-if="activeStats?.projectedFinishMs" class="forecast-end-note">
            {{
              t('pitbox.forecast_level_end', {
                level: activeStats.tournamentLevel,
                time: formatClockTime(activeStats.projectedFinishMs)
              })
            }}
          </div>
        </div>
      </MotionCollapse>

      <div class="delay-btn-row">
        <button type="button" class="btn-offset" @click="pitBoxStore.adjustDelayOffset(-5)">-5m</button>
        <button type="button" class="btn-offset" @click="pitBoxStore.adjustDelayOffset(-1)">-1m</button>
        <button type="button" class="btn-offset" @click="pitBoxStore.updateOpsState({ delayOffsetMin: 0 })">0m</button>
        <button type="button" class="btn-offset" @click="pitBoxStore.adjustDelayOffset(1)">+1m</button>
        <button type="button" class="btn-offset" @click="pitBoxStore.adjustDelayOffset(5)">+5m</button>
        <button type="button" class="btn-offset toggle-manual" @click="showManualFallback = !showManualFallback">
          {{ t('pitbox.manual_fallback_btn') }}
        </button>
      </div>
    </div>

    <MotionCollapse :open="showManualFallback">
      <div class="manual-fallback-drawer">
        <div class="manual-row">
          <label>{{ t('pitbox.manual_timer_min') }}</label>
          <input v-model.number="manualMinutesInput" type="number" min="0" max="240" class="mini-num-input" />
          <button type="button" class="btn-mini-ok" @click="pitBoxStore.setManualCountdownMinutes(manualMinutesInput)">
            {{ t('pitbox.start_timer') }}
          </button>
          <button
            v-if="pitBoxStore.opsState.manualTargetEpochMs > 0"
            type="button"
            class="btn-mini-ok"
            @click="pitBoxStore.clearManualCountdown()"
          >
            {{ t('pitbox.clear') }}
          </button>
        </div>
        <div class="manual-row">
          <label>{{ t('pitbox.current_field_match') }}</label>
          <input v-model.number="manualCurrMatchInput" type="number" min="0" max="999" class="mini-num-input" />
          <label>{{ t('pitbox.avg_interval_min') }}</label>
          <input v-model.number="manualIntervalInput" type="number" min="1" max="60" class="mini-num-input" />
          <button type="button" class="btn-mini-ok" @click="applyManualPace">{{ t('pitbox.apply') }}</button>
        </div>
      </div>
    </MotionCollapse>
  </section>
</template>

<style scoped>
.countdown-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.countdown-card.phase-queueing {
  border-color: var(--status-error-border);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--status-error) 35%, transparent);
}

.countdown-card.phase-prep_warn {
  border-color: var(--status-warning-border);
}

.countdown-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.eyebrow-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted-foreground);
}

.team-target-sub {
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}

.warn-muted {
  color: var(--status-warning);
}

.phase-pill {
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--muted-foreground);
}

.phase-pill.phase-queueing {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
  animation: queuePulse 1.4s ease-in-out infinite;
}

.phase-pill.phase-prep_warn {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.phase-pill.phase-charging_window {
  background: var(--status-success-bg);
  border-color: var(--status-success-border);
  color: var(--status-success);
}

@keyframes queuePulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.6; }
}

@media (prefers-reduced-motion: reduce) {
  .phase-pill.phase-queueing {
    animation: none;
  }
}

.countdown-clock-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}

.countdown-timer-value {
  font-family: 'Orbitron', 'Manrope', monospace;
  font-size: 32px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.03em;
  color: var(--foreground);
}

.countdown-meta-col {
  flex: 1 1 180px;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.match-badge-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.match-badge {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 800;
}

.match-badge.red {
  background: var(--alliance-red-bg);
  border: 1px solid var(--alliance-red-border);
  color: var(--alliance-red);
}

.match-badge.blue {
  background: var(--alliance-blue-bg);
  border: 1px solid var(--alliance-blue-border);
  color: var(--alliance-blue);
}

.btn-link-wb {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 28px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.btn-link-wb .material-icons {
  font-size: 14px;
}

.alliances-line {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}

.alliance-red-text { color: var(--red-300); }
.alliance-blue-text { color: var(--blue-300); }
.alliance-sep { color: var(--muted-foreground); }

.on-deck-line {
  font-size: 11px;
  color: var(--muted-foreground);
}

.battery-swap-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
}

.swap-alert-left {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--status-warning);
  flex: 1 1 200px;
}

.swap-alert-title {
  font-size: 12px;
  font-weight: 800;
}

.swap-alert-desc {
  font-size: 11px;
  color: var(--foreground);
}

.btn-swap-now {
  min-block-size: 38px;
  padding: 6px 12px;
  border-radius: 6px;
  border: none;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.delay-cal-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}

.delay-label-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--muted-foreground);
}

.delay-val {
  color: var(--primary);
  font-variant-numeric: tabular-nums;
}

.suggested-lag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--status-warning);
}

.btn-apply-lag {
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--status-warning-border);
  background: transparent;
  color: var(--status-warning);
  font-size: 11px;
  cursor: pointer;
}

.delay-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn-offset {
  min-block-size: 36px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-offset.toggle-manual {
  margin-inline-start: auto;
}

.manual-fallback-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.manual-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--muted-foreground);
}

.mini-num-input {
  inline-size: 62px;
  min-block-size: 32px;
  padding: 4px 6px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--input);
  color: var(--foreground);
  font-size: 12px;
}

.btn-mini-ok {
  min-block-size: 32px;
  padding: 4px 10px;
  border-radius: 5px;
  border: 1px solid var(--s-700);
  background: var(--s-900);
  color: var(--primary);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.pace-telemetry-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.pace-telemetry-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pace-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.pace-delay-pill {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pace-delay-pill.late {
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
}

.pace-delay-pill.early,
.pace-delay-pill.ontime {
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success);
}

.pace-eff-pill {
  font-size: 11px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.btn-outlier-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 11px;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-outlier-pill .material-icons {
  font-size: 13px;
  color: var(--primary);
}

.chevron-mini {
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.chevron-mini.rotated {
  transform: rotate(180deg);
}

.outlier-detail-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 4px;
  border-top: 1px dashed var(--border);
  font-size: 11px;
  color: var(--muted-foreground);
}

.outlier-naive-note {
  color: var(--status-warning);
}

.delay-left-group,
.delay-right-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.btn-auto-predict,
.btn-forecast-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.btn-auto-predict.active {
  border-color: var(--s-600);
  background: var(--s-900);
  color: var(--primary);
}

.btn-auto-predict .material-icons,
.btn-forecast-toggle .material-icons {
  font-size: 13px;
}

.forecast-list-drawer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.forecast-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.forecast-badge {
  padding: 1px 6px;
  border-radius: 4px;
  font-weight: 700;
}

.forecast-badge.red {
  background: var(--alliance-red-bg);
  color: var(--alliance-red);
}

.forecast-badge.blue {
  background: var(--alliance-blue-bg);
  color: var(--alliance-blue);
}

.forecast-sched {
  color: var(--muted-foreground);
}

.forecast-arrow {
  color: var(--g-500);
}

.forecast-pred {
  color: var(--foreground);
  font-weight: 700;
}

.forecast-delta.late {
  color: var(--status-warning);
  font-weight: 700;
}

.forecast-delta.early {
  color: var(--status-success);
  font-weight: 700;
}

.forecast-end-note {
  padding-top: 4px;
  border-top: 1px dashed var(--border);
  font-size: 11px;
  color: var(--muted-foreground);
}
</style>
