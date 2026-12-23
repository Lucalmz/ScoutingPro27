<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { EASE_BLOOM, EASE_OUT, isReducedMotionPreferred } from '@/utils/motion'
import type {
  AllianceOdds,
  PlayoffAlliance,
  PlayoffSimulationSummary
} from '@/types/playoff'
import { getRosterTeams } from '@/utils/analytics/playoffEngine'

const props = defineProps<{
  simulation: PlayoffSimulationSummary | null
  alliances: PlayoffAlliance[]
  isSimulating: boolean
  highlightedAlliance: number | null
}>()

const emit = defineEmits<{
  (e: 'selectAlliance', allianceNumber: number | null): void
}>()

const { t } = useI18n()

const tableRegionRef = ref<HTMLElement | null>(null)
const finalsGridRef = ref<HTMLElement | null>(null)
let hasCompletedFirstRender = false
let activeAnims: Animation[] = []

const ROW_REVEAL_MS = 380
const RECALC_CROSSFADE_MS = 340

function cancelActiveAnims(): void {
  for (const anim of activeAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  activeAnims = []
}

function animateFirstMatrixRender(): void {
  cancelActiveAnims()
  if (isReducedMotionPreferred() || !tableRegionRef.value) return

  const easing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
  const rowEls = Array.from(tableRegionRef.value.querySelectorAll<HTMLTableRowElement>('tbody tr')).slice(0, 10)
  rowEls.forEach((tr, r) => {
    if (typeof tr.animate !== 'function') return
    const anim = tr.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 8px, 0) scale(0.985)' },
        { opacity: 1, transform: 'translate3d(0, 0px, 0) scale(1)' }
      ],
      {
        duration: ROW_REVEAL_MS,
        delay: r * 45,
        easing,
        fill: 'backwards'
      }
    )
    if (anim) activeAnims.push(anim)
  })
}

function animateRecalcCrossfade(): void {
  cancelActiveAnims()
  if (isReducedMotionPreferred()) return

  const easing = `cubic-bezier(${EASE_OUT.join(', ')})`
  const targets = [tableRegionRef.value, finalsGridRef.value].filter(
    (el): el is HTMLElement => Boolean(el)
  )
  for (const el of targets) {
    if (typeof el.animate !== 'function') continue
    const anim = el.animate(
      [{ opacity: 0.65 }, { opacity: 1 }],
      {
        duration: RECALC_CROSSFADE_MS,
        easing
      }
    )
    if (anim) activeAnims.push(anim)
  }
}

interface MatrixRow extends AllianceOdds {
  rosterTeams: number[]
}

const rows = computed<MatrixRow[]>(() => {
  if (!props.simulation) return []
  const rosterByNum = new Map<number, number[]>()
  for (const a of props.alliances) {
    rosterByNum.set(a.number, getRosterTeams(a))
  }
  return Object.values(props.simulation.allianceOdds)
    .map((odd) => ({
      ...odd,
      rosterTeams: rosterByNum.get(odd.allianceNumber) ?? []
    }))
    .sort((a, b) => b.titleProb - a.titleProb || b.finalsProb - a.finalsProb || a.allianceNumber - b.allianceNumber)
})

function heatStyle(prob: number, rgb = '57, 255, 20'): Record<string, string> {
  const alpha = Math.min(0.42, Math.max(0.03, prob * 0.48))
  return {
    backgroundColor: `rgba(${rgb}, ${alpha.toFixed(3)})`
  }
}

function pct(prob: number): string {
  return `${(prob * 100).toFixed(1)}%`
}

onMounted(() => {
  if (props.simulation && rows.value.length > 0 && !hasCompletedFirstRender) {
    hasCompletedFirstRender = true
    void nextTick(() => animateFirstMatrixRender())
  }
})

watch(
  () => props.simulation,
  async (sim, prevSim) => {
    if (!sim || rows.value.length === 0) return
    await nextTick()
    if (!hasCompletedFirstRender) {
      hasCompletedFirstRender = true
      animateFirstMatrixRender()
    } else if (sim !== prevSim) {
      animateRecalcCrossfade()
    }
  },
  { flush: 'post' }
)

onUnmounted(() => {
  cancelActiveAnims()
})
</script>

<template>
  <div class="po-stage-view" data-testid="playoff-probability-matrix">
    <div class="po-topbar-row" style="margin-bottom: 10px;">
      <h3 class="po-section-title">
        <span class="material-icons" aria-hidden="true">grid_on</span>
        <span>{{ t('playoff.matrix_title') }}</span>
      </h3>
      <span v-if="simulation" class="po-sim-badge is-ready">
        {{ t('playoff.matrix_iterations', { count: simulation.iterations, ms: simulation.durationMs }) }}
      </span>
    </div>

    <div v-if="!simulation || rows.length === 0" class="po-hint-text" style="padding: 20px 0;">
      {{ t('playoff.matrix_empty') }}
    </div>

    <template v-else>
      <div
        ref="tableRegionRef"
        class="po-table-region"
        role="region"
        tabindex="0"
        :aria-label="t('playoff.matrix_title')"
      >
        <table class="po-table po-matrix-table tabular-nums">
          <thead>
            <tr>
              <th>{{ t('playoff.col_alliance') }}</th>
              <th>{{ t('playoff.col_roster') }}</th>
              <th>{{ t('playoff.col_title_prob') }}</th>
              <th>{{ t('playoff.col_finals_prob') }}</th>
              <th>{{ t('playoff.col_top3_prob') }}</th>
              <th>{{ t('playoff.col_exp_points') }}</th>
              <th>{{ t('playoff.col_exp_rank') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="row.allianceNumber"
              :class="{ 'is-highlighted': highlightedAlliance === row.allianceNumber }"
              :data-testid="`matrix-row-${row.allianceNumber}`"
              style="cursor: pointer;"
              @click="emit('selectAlliance', highlightedAlliance === row.allianceNumber ? null : row.allianceNumber)"
            >
              <th>{{ t('playoff.alliance_short', { num: row.allianceNumber }) }}</th>
              <td
                :data-label="t('playoff.col_roster')"
                class="tabular-nums"
                style="font-family: var(--font-sans); font-weight: 600; font-size: 12px; color: var(--g-200);"
              >
                {{ row.rosterTeams.length > 0 ? row.rosterTeams.map((n) => `#${n}`).join(' · ') : '—' }}
              </td>
              <td :data-label="t('playoff.col_title_prob')" :style="heatStyle(row.titleProb, '57, 255, 20')">
                {{ pct(row.titleProb) }}
              </td>
              <td :data-label="t('playoff.col_finals_prob')" :style="heatStyle(row.finalsProb, '94, 211, 224')">
                {{ pct(row.finalsProb) }}
              </td>
              <td :data-label="t('playoff.col_top3_prob')" :style="heatStyle(row.top3Prob, '164, 140, 255')">
                {{ pct(row.top3Prob) }}
              </td>
              <td :data-label="t('playoff.col_exp_points')">
                {{ row.expectedPlayoffPoints.toFixed(1) }}
              </td>
              <td :data-label="t('playoff.col_exp_rank')">
                #{{ row.expectedRank.toFixed(1) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div style="margin-top: 14px;">
        <h4 class="po-section-title" style="font-size: 13px;">
          <span class="material-icons" aria-hidden="true">leaderboard</span>
          <span>{{ t('playoff.top_finals_title') }}</span>
        </h4>
        <div v-if="simulation.topFinalsMatchups.length === 0" class="po-hint-text" style="margin-top: 6px;">
          {{ t('playoff.no_top_finals') }}
        </div>
        <div v-else ref="finalsGridRef" class="po-top-finals-grid tabular-nums">
          <div
            v-for="m in simulation.topFinalsMatchups"
            :key="`${m.allianceA}-${m.allianceB}`"
            class="po-finals-chip"
            :data-testid="`top-finals-${m.allianceA}-${m.allianceB}`"
          >
            <span>{{ t('playoff.top_finals_vs', { a: m.allianceA, b: m.allianceB }) }}</span>
            <strong style="color: var(--primary);">{{ pct(m.prob) }}</strong>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
