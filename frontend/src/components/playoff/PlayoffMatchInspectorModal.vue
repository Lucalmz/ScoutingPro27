<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type {
  AllianceStrength,
  MatchProjection,
  PlayoffAlliance,
  TeamStrength
} from '@/types/playoff'
import { evaluateAllianceStrength } from '@/utils/analytics/playoffEngine'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
import { isReducedMotionPreferred } from '@/utils/motion'
import { useLiquidDetach } from '@/utils/liquidDetach'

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
const isDialogOpened = ref<boolean>(false)
const inspectorOpenSeq = ref<number>(0)
let closeClearTimer: ReturnType<typeof setTimeout> | null = null
let pointerStartedOutside = false
const { isDetachActive, openedWithVt, rememberedTrigger, open: openDetach, close: closeDetach, reset: resetDetach } =
  useLiquidDetach({ vtName: 'liquid-modal-shell' })
let inspectorWatchSeq = 0

const displayProjection = computed<MatchProjection | null>(
  () => props.projection ?? closingProjection.value
)

function clearClosingProjection(): void {
  if (closeClearTimer !== null) {
    clearTimeout(closeClearTimer)
    closeClearTimer = null
  }
  closingProjection.value = null
  if (!props.projection) {
    isDialogOpened.value = false
  }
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
        try {
          el.showModal()
        } catch {
          el.setAttribute('open', '')
        }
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

// Why: Watch matchId instead of the full MatchProjection object so background Monte Carlo
// refreshes do not re-trigger openDetach/closeDetach transitions while the inspector stays open.
watch(
  () => props.projection?.matchId ?? null,
  async (matchId, prevMatchId) => {
    const seq = ++inspectorWatchSeq
    const proj = matchId ? props.projection : null
    const prevProj = prevMatchId && !proj ? displayProjection.value : null
    if (proj) {
      clearClosingProjection()
      if (!isDialogOpened.value) {
        inspectorOpenSeq.value += 1
      }
      await openDetach({
        size: 'large',
        getTargetEl: () => dialogRef.value,
        update: () => {
          if (seq !== inspectorWatchSeq) return
          // Open native <dialog> before mounting .po-dialog-inner so v-liquid-bloom reads real geometry.
          syncDialogOpenState(true)
          isDialogOpened.value = true
        }
      })
    } else if (prevProj && rememberedTrigger.value && !isReducedMotionPreferred()) {
      closingProjection.value = prevProj
      await closeDetach({
        getTargetEl: () => dialogRef.value,
        update: () => {
          if (seq !== inspectorWatchSeq) return
          clearClosingProjection()
          syncDialogOpenState(false)
        }
      })
    } else {
      resetDetach()
      if (prevProj) {
        closingProjection.value = prevProj
        if (closeClearTimer !== null) clearTimeout(closeClearTimer)
        closeClearTimer = setTimeout(() => {
          clearClosingProjection()
        }, 280)
      }
      syncDialogOpenState(false)
    }
  },
  { flush: 'post' }
)

onMounted(() => {
  if (props.projection) {
    inspectorOpenSeq.value += 1
    syncDialogOpenState(true)
    isDialogOpened.value = true
  } else {
    syncDialogOpenState(false)
  }
})

onBeforeUnmount(() => {
  if (closeClearTimer !== null) {
    clearTimeout(closeClearTimer)
    closeClearTimer = null
  }
})

function handleDialogCancel(e: Event): void {
  // Why: Prevent Chromium `closedby="any"` from natively closing <dialog> before closeDetach() animates out.
  e.preventDefault()
  emit('close')
}

function handleDialogClose(): void {
  if (dialogRef.value) {
    dialogRef.value.returnValue = ''
  }
  if (props.projection) {
    emit('close')
  }
}

function isPointOutsideDialog(e: PointerEvent): boolean {
  const el = dialogRef.value
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return false
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
}

function handleBackdropPointerDown(e: PointerEvent): void {
  // Why: Pair pointerdown+pointerup so drags starting inside the modal and releasing on the backdrop never dismiss it.
  pointerStartedOutside = e.target === dialogRef.value && isPointOutsideDialog(e)
}

function handleBackdropPointerUp(e: PointerEvent): void {
  if (pointerStartedOutside && e.target === dialogRef.value && isPointOutsideDialog(e)) {
    emit('close')
  }
  pointerStartedOutside = false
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
    :class="{ 'is-liquid-vt': isDetachActive }"
    closedby="any"
    aria-labelledby="po-inspector-title"
    data-testid="playoff-match-inspector-modal"
    @cancel="handleDialogCancel"
    @close="handleDialogClose"
    @pointerdown="handleBackdropPointerDown"
    @pointerup="handleBackdropPointerUp"
    @transitionend="handleDialogTransitionEnd"
  >
    <div
      v-if="displayProjection && isDialogOpened"
      :key="inspectorOpenSeq"
      v-liquid-bloom="'large'"
      :data-liquid-vt-opened="openedWithVt ? 'true' : undefined"
      class="po-dialog-inner"
    >
      <div class="po-dialog-head" data-bloom-item>
        <div>
          <h2 id="po-inspector-title" class="po-dialog-title">
            {{ t('playoff.inspector_title') }} · {{ displayProjection.matchId }} ({{ displayProjection.node.roundLabel }})
          </h2>
          <div class="po-hint-text">
            {{ t('playoff.win_prob_label') }}:
            <strong style="color: var(--red-300); font-family: var(--font-numeric);">{{ Math.round(displayProjection.redWinProb * 100) }}%</strong>
            /
            <strong style="color: var(--blue-300); font-family: var(--font-numeric);">{{ Math.round(displayProjection.blueWinProb * 100) }}%</strong>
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
        data-bloom-item
      >
        <span class="material-icons" aria-hidden="true">verified</span>
        <div>
          <div>
            <strong>{{ t('playoff.official_score_panel') }} (P{{ displayProjection.officialResult.series }}-{{ displayProjection.officialResult.matchNum }}):</strong>
            <strong style="font-family: var(--font-numeric); margin-left: 4px;">
              {{ displayProjection.officialResult.redScore }} - {{ displayProjection.officialResult.blueScore }}
            </strong>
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
        data-bloom-item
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
      <div class="po-inspector-vs" data-bloom-item>
        <div class="po-side-panel is-red">
          <strong style="color: var(--red-300);">
            {{ t('playoff.red_side') }}
            <template v-if="displayProjection.redAllianceNumber">
              (A{{ displayProjection.redAllianceNumber }})
            </template>
          </strong>
          <div class="po-hint-text tabular-nums" style="font-family: var(--font-sans); font-weight: 600; color: var(--g-200);">
            {{ displayProjection.redTeams.map((n) => `#${n}`).join(' + ') || 'TBD' }}
          </div>
          <div v-if="redStrength" class="tabular-nums" style="font-size: 12px; font-family: var(--font-sans);">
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
          <div class="po-hint-text tabular-nums" style="font-family: var(--font-sans); font-weight: 600; color: var(--g-200);">
            {{ displayProjection.blueTeams.map((n) => `#${n}`).join(' + ') || 'TBD' }}
          </div>
          <div v-if="blueStrength" class="tabular-nums" style="font-size: 12px; font-family: var(--font-sans);">
            <div>{{ t('playoff.expected_range') }}: <strong>{{ blueStrength.meanScore }} ± {{ blueStrength.stdDev }}</strong></div>
            <div>{{ t('playoff.malfunction_risk') }}: <strong>{{ Math.round(blueStrength.combinedBrokenRisk * 100) }}%</strong></div>
            <div>{{ t('playoff.swarm_rp_label') }}: <strong>{{ blueStrength.hasSwarmRp ? 'YES' : `${blueStrength.mobilityRpPts}/16` }}</strong></div>
          </div>
        </div>
      </div>

      <!-- Stage Breakdown Bars -->
      <div v-if="redStrength && blueStrength" class="po-bar-compare" data-bloom-item>
        <div class="po-hint-text" style="font-weight: 700;">{{ t('playoff.stage_breakdown') }}</div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_auto') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.autoMean, blueStrength.autoMean).redPct / 100})` }" />
            <div class="po-bar-blue" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.autoMean, blueStrength.autoMean).bluePct / 100})` }" />
          </div>
          <span class="tabular-nums" style="font-family: var(--font-sans); font-weight: 700; text-align: right;">{{ redStrength.autoMean }} / {{ blueStrength.autoMean }}</span>
        </div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_teleop') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.teleopMean, blueStrength.teleopMean).redPct / 100})` }" />
            <div class="po-bar-blue" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.teleopMean, blueStrength.teleopMean).bluePct / 100})` }" />
          </div>
          <span class="tabular-nums" style="font-family: var(--font-sans); font-weight: 700; text-align: right;">{{ redStrength.teleopMean }} / {{ blueStrength.teleopMean }}</span>
        </div>
        <div class="po-bar-row">
          <span>{{ t('playoff.stage_endgame') }}</span>
          <div class="po-bar-track">
            <div class="po-bar-red" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.endgameMean, blueStrength.endgameMean).redPct / 100})` }" />
            <div class="po-bar-blue" :style="{ transform: `scaleX(${stageSplitRatio(redStrength.endgameMean, blueStrength.endgameMean).bluePct / 100})` }" />
          </div>
          <span class="tabular-nums" style="font-family: var(--font-sans); font-weight: 700; text-align: right;">{{ redStrength.endgameMean }} / {{ blueStrength.endgameMean }}</span>
        </div>
      </div>

      <!-- Per-team source breakdown -->
      <div v-if="displayProjection.redTeams.length > 0 || displayProjection.blueTeams.length > 0" data-bloom-item>
        <div class="po-hint-text" style="font-weight: 700; margin-bottom: 6px;">{{ t('playoff.team_breakdown_title') }}</div>
        <div style="display: flex; flex-wrap: wrap; gap: 6px;">
          <span
            v-for="teamNum in [...displayProjection.redTeams, ...displayProjection.blueTeams]"
            :key="teamNum"
            class="po-status-pill tabular-nums"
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
      <div class="po-actions-bar" data-bloom-item>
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
