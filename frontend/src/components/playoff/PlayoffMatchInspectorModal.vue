<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  AllianceStrength,
  MatchProjection,
  PlayoffAlliance,
  TeamStrength
} from '@/types/playoff'
import { evaluateAllianceStrength } from '@/utils/analytics/playoffEngine'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'

const props = defineProps<{
  projection: MatchProjection | null
  alliances: PlayoffAlliance[]
  teamStrengthMap: Map<number, TeamStrength>
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'setOverride', matchId: string, winner: 'red' | 'blue'): void
  (e: 'restoreOfficial', matchId: string): void
  (e: 'openWhiteboard', match: WhiteboardInitialMatch): void
  (e: 'sendToAi', proj: MatchProjection): void
}>()

const { t } = useI18n()
const dialogRef = ref<HTMLDialogElement | null>(null)
const closingProjection = ref<MatchProjection | null>(null)
let closeClearTimer: ReturnType<typeof setTimeout> | null = null

const displayProjection = computed<MatchProjection | null>(
  () => props.projection ?? closingProjection.value
)

function clearClosingProjection(): void {
  if (closeClearTimer !== null) {
    clearTimeout(closeClearTimer)
    closeClearTimer = null
  }
  closingProjection.value = null
}

function handleDialogTransitionEnd(e: TransitionEvent): void {
  if (e.target === dialogRef.value && e.propertyName === 'opacity' && !props.projection) {
    clearClosingProjection()
  }
}

function syncDialogOpenState(open: boolean): void {
  const el = dialogRef.value
  if (!el) return
  if (open) {
    clearClosingProjection()
    if (!el.open) {
      if (typeof el.showModal === 'function') {
        el.showModal()
      } else {
        el.setAttribute('open', '')
      }
    }
  } else if (el.open || el.hasAttribute('open')) {
    if (typeof el.close === 'function') {
      el.close()
    } else {
      el.removeAttribute('open')
    }
  }
}

watch(
  () => props.projection,
  (proj, prevProj) => {
    if (proj) {
      clearClosingProjection()
      syncDialogOpenState(true)
    } else {
      if (prevProj) {
        closingProjection.value = prevProj
        if (closeClearTimer !== null) clearTimeout(closeClearTimer)
        closeClearTimer = setTimeout(() => {
          closingProjection.value = null
          closeClearTimer = null
        }, 280)
      }
      syncDialogOpenState(false)
    }
  },
  { flush: 'post' }
)

onMounted(() => {
  syncDialogOpenState(Boolean(props.projection))
})

function handleDialogClose(): void {
  if (dialogRef.value) {
    dialogRef.value.returnValue = ''
  }
  if (props.projection) {
    emit('close')
  }
}

function handleBackdropPointerDown(e: MouseEvent): void {
  const el = dialogRef.value
  if (!el) return
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return
  const isOutside =
    e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  if (isOutside) {
    emit('close')
  }
}

const redAlliance = computed<PlayoffAlliance | null>(() => {
  const num = displayProjection.value?.redAllianceNumber
  if (num === null || num === undefined) return null
  return props.alliances.find((a) => a.number === num) ?? null
})

const blueAlliance = computed<PlayoffAlliance | null>(() => {
  const num = displayProjection.value?.blueAllianceNumber
  if (num === null || num === undefined) return null
  return props.alliances.find((a) => a.number === num) ?? null
})

const redStrength = computed<AllianceStrength | null>(() =>
  redAlliance.value ? evaluateAllianceStrength(redAlliance.value, props.teamStrengthMap) : null
)

const blueStrength = computed<AllianceStrength | null>(() =>
  blueAlliance.value ? evaluateAllianceStrength(blueAlliance.value, props.teamStrengthMap) : null
)

function stageSplitRatio(redVal: number, blueVal: number): { redPct: number; bluePct: number } {
  const sum = redVal + blueVal
  if (sum <= 0) return { redPct: 50, bluePct: 50 }
  const redPct = Math.round((redVal / sum) * 100)
  return { redPct, bluePct: 100 - redPct }
}

function getTeamStrengthInfo(teamNum: number): TeamStrength | undefined {
  return props.teamStrengthMap.get(teamNum)
}

function handleWhiteboard(): void {
  const p = displayProjection.value
  if (!p) return
  const refMatch = p.officialResult ?? p.officialSchedule
  emit('openWhiteboard', {
    matchNumber: refMatch?.matchNum ?? p.node.order,
    tournamentLevel: 'PLAYOFF',
    series: refMatch?.series ?? p.node.order,
    teams: {
      red1: p.redTeams[0] ?? 0,
      red2: p.redTeams[1] ?? 0,
      blue1: p.blueTeams[0] ?? 0,
      blue2: p.blueTeams[1] ?? 0
    }
  })
}
</script>

<template>
  <dialog
    ref="dialogRef"
    class="po-dialog"
    closedby="any"
    aria-labelledby="po-inspector-title"
    data-testid="playoff-match-inspector-modal"
    @close="handleDialogClose"
    @mousedown="handleBackdropPointerDown"
    @transitionend="handleDialogTransitionEnd"
  >
    <div v-if="displayProjection" class="po-dialog-inner">
      <div class="po-dialog-head">
        <div>
          <h2 id="po-inspector-title" class="po-dialog-title">
            {{ t('playoff.inspector_title') }} · {{ displayProjection.matchId }} ({{ displayProjection.node.roundLabel }})
          </h2>
          <div class="po-hint-text">
            {{ t('playoff.win_prob_label') }}:
            <strong style="color: var(--red-300);">{{ Math.round(displayProjection.redWinProb * 100) }}%</strong>
            /
            <strong style="color: var(--blue-300);">{{ Math.round(displayProjection.blueWinProb * 100) }}%</strong>
          </div>
        </div>
        <button
          type="button"
          class="po-btn"
          autofocus
          :aria-label="t('playoff.close')"
          data-testid="inspector-close-btn"
          @click="emit('close')"
        >
          <span class="material-icons" aria-hidden="true">close</span>
          <span>{{ t('playoff.close') }}</span>
        </button>
      </div>

      <!-- Official Score or Schedule Panel -->
      <div
        v-if="displayProjection.officialResult"
        class="po-alert-banner"
        style="background: var(--status-success-bg); border: 1px solid var(--status-success-border); color: var(--s-200);"
        data-testid="inspector-official-score"
      >
        <span class="material-icons" aria-hidden="true">verified</span>
        <div>
          <div>
            <strong>{{ t('playoff.official_score_panel') }} (P{{ displayProjection.officialResult.series }}-{{ displayProjection.officialResult.matchNum }}):</strong>
            {{ displayProjection.officialResult.redScore }} - {{ displayProjection.officialResult.blueScore }}
          </div>
          <div v-if="displayProjection.officialResult.sidesSwapped" class="po-hint-text">
            {{ t('playoff.sides_swapped_note') }}
          </div>
        </div>
      </div>

      <div
        v-else-if="displayProjection.officialSchedule"
        class="po-alert-banner po-alert-info"
        data-testid="inspector-official-schedule"
      >
        <span class="material-icons" aria-hidden="true">event</span>
        <div>
          <div>
            <strong>{{ t('playoff.official_scheduled_panel') }}:</strong>
            P{{ displayProjection.officialSchedule.series }}-{{ displayProjection.officialSchedule.matchNum }}
            <template v-if="displayProjection.officialSchedule.description">
              · {{ displayProjection.officialSchedule.description }}
            </template>
          </div>
          <div v-if="displayProjection.officialSchedule.sidesSwapped" class="po-hint-text">
            {{ t('playoff.sides_swapped_note') }}
          </div>
        </div>
      </div>

      <!-- Red vs Blue Overview -->
      <div class="po-inspector-vs">
        <div class="po-side-panel is-red">
          <strong style="color: var(--red-300);">
            {{ t('playoff.red_side') }}
            <template v-if="displayProjection.redAllianceNumber">
              (A{{ displayProjection.redAllianceNumber }})
            </template>
          </strong>
          <div class="po-hint-text" style="font-family: var(--font-mono);">
            {{ displayProjection.redTeams.map((n) => `#${n}`).join(' + ') || 'TBD' }}
          </div>
          <div v-if="redStrength" style="font-size: 12px; font-family: var(--font-numeric);">
            <div>{{ t('playoff.expected_range') }}: <strong>{{ redStrength.meanScore }} ± {{ redStrength.stdDev }}</strong></div>
            <div>{{ t('playoff.malfunction_risk') }}: <strong>{{ Math.round(redStrength.combinedBrokenRisk * 100) }}%</strong></div>
            <div>{{ t('playoff.swarm_rp_label') }}: <strong>{{ redStrength.hasSwarmRp ? 'YES' : `${redStrength.mobilityRpPts}/16` }}</strong></div>
          </div>
        </div>

        <div class="po-side-panel is-blue">
          <strong style="color: var(--blue-300);">
            {{ t('playoff.blue_side') }}
            <template v-if="displayProjection.blueAllianceNumber">
              (A{{ displayProjection.blueAllianceNumber }})
            </template>
          </strong>
          <div class="po-hint-text" style="font-family: var(--font-mono);">
            {{ displayProjection.blueTeams.map((n) => `#${n}`).join(' + ') || 'TBD' }}
          </div>
          <div v-if="blueStrength" style="font-size: 12px; font-family: var(--font-numeric);">
            <div>{{ t('playoff.expected_range') }}: <strong>{{ blueStrength.meanScore }} ± {{ blueStrength.stdDev }}</strong></div>
            <div>{{ t('playoff.malfunction_risk') }}: <strong>{{ Math.round(blueStrength.combinedBrokenRisk * 100) }}%</strong></div>
            <div>{{ t('playoff.swarm_rp_label') }}: <strong>{{ blueStrength.hasSwarmRp ? 'YES' : `${blueStrength.mobilityRpPts}/16` }}</strong></div>
          </div>
        </div>
      </div>

      <!-- Stage Breakdown Bars -->
      <div v-if="redStrength && blueStrength" class="po-bar-compare">
        <div class="po-hint-text" style="font-weight: 700;">{{ t('playoff.stage_breakdown') }}</div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_auto') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ width: `${stageSplitRatio(redStrength.autoMean, blueStrength.autoMean).redPct}%` }" />
            <div class="po-bar-blue" :style="{ width: `${stageSplitRatio(redStrength.autoMean, blueStrength.autoMean).bluePct}%` }" />
          </div>
          <span style="font-family: var(--font-numeric); text-align: right;">{{ redStrength.autoMean }} / {{ blueStrength.autoMean }}</span>
        </div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_teleop') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ width: `${stageSplitRatio(redStrength.teleopMean, blueStrength.teleopMean).redPct}%` }" />
            <div class="po-bar-blue" :style="{ width: `${stageSplitRatio(redStrength.teleopMean, blueStrength.teleopMean).bluePct}%` }" />
          </div>
          <span style="font-family: var(--font-numeric); text-align: right;">{{ redStrength.teleopMean }} / {{ blueStrength.teleopMean }}</span>
        </div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_endgame') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ width: `${stageSplitRatio(redStrength.endgameMean, blueStrength.endgameMean).redPct}%` }" />
            <div class="po-bar-blue" :style="{ width: `${stageSplitRatio(redStrength.endgameMean, blueStrength.endgameMean).bluePct}%` }" />
          </div>
          <span style="font-family: var(--font-numeric); text-align: right;">{{ redStrength.endgameMean }} / {{ blueStrength.endgameMean }}</span>
        </div>
      </div>

      <!-- Per-team source breakdown -->
      <div v-if="displayProjection.redTeams.length > 0 || displayProjection.blueTeams.length > 0">
        <div class="po-hint-text" style="font-weight: 700; margin-bottom: 6px;">{{ t('playoff.team_breakdown_title') }}</div>
        <div style="display: flex; flex-wrap: wrap; gap: 6px;">
          <span
            v-for="teamNum in [...displayProjection.redTeams, ...displayProjection.blueTeams]"
            :key="teamNum"
            class="po-status-pill"
          >
            #{{ teamNum }}:
            <template v-if="getTeamStrengthInfo(teamNum)">
              {{ getTeamStrengthInfo(teamNum)!.meanScore }} ± {{ getTeamStrengthInfo(teamNum)!.stdDev }}
              ({{ t(`playoff.source_${getTeamStrengthInfo(teamNum)!.source}`) }})
            </template>
            <template v-else>{{ t('playoff.source_default') }}</template>
          </span>
        </div>
      </div>

      <!-- Actions Footer -->
      <div class="po-actions-bar">
        <div class="po-controls-group">
          <button
            type="button"
            class="po-btn"
            :class="{ 'po-btn-primary': displayProjection.effectiveWinner === 'red' && displayProjection.sourceState === 'manual' }"
            :disabled="!displayProjection.isPlayable || displayProjection.isSkippedReset"
            data-testid="inspector-override-red"
            @click="emit('setOverride', displayProjection.matchId, 'red')"
          >
            {{ t('playoff.override_red') }}
          </button>
          <button
            type="button"
            class="po-btn"
            :class="{ 'po-btn-primary': displayProjection.effectiveWinner === 'blue' && displayProjection.sourceState === 'manual' }"
            :disabled="!displayProjection.isPlayable || displayProjection.isSkippedReset"
            data-testid="inspector-override-blue"
            @click="emit('setOverride', displayProjection.matchId, 'blue')"
          >
            {{ t('playoff.override_blue') }}
          </button>
          <button
            v-if="displayProjection.sourceState === 'manual'"
            type="button"
            class="po-btn po-btn-warn"
            data-testid="inspector-restore"
            @click="emit('restoreOfficial', displayProjection.matchId)"
          >
            {{ t('playoff.restore_match_official') }}
          </button>
        </div>

        <div class="po-controls-group">
          <button
            type="button"
            class="po-btn"
            :disabled="displayProjection.redTeams.length === 0 && displayProjection.blueTeams.length === 0"
            data-testid="inspector-whiteboard"
            @click="handleWhiteboard"
          >
            <span class="material-icons" aria-hidden="true">draw</span>
            <span>{{ t('playoff.open_in_whiteboard') }}</span>
          </button>
          <button
            type="button"
            class="po-btn po-btn-ai"
            :disabled="displayProjection.redTeams.length === 0 && displayProjection.blueTeams.length === 0"
            data-testid="inspector-send-ai"
            @click="emit('sendToAi', displayProjection)"
          >
            <span class="material-icons" aria-hidden="true">auto_awesome</span>
            <span>{{ t('playoff.send_to_ai') }}</span>
          </button>
        </div>
      </div>
    </div>
  </dialog>
</template>
