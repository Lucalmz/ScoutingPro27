<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { EASE_BLOOM, LIQUID_MS, isReducedMotionPreferred } from '@/utils/motion'
import type {
  BracketSize,
  MatchProjection,
  OfficialPlayoffMatchSync,
  PlayoffAlliance,
  PlayoffBracketNode,
  SwingMatchImpact,
  TeamStrength
} from '@/types/playoff'
import {
  calculateMatchupWinProb,
  evaluateAllianceStrength,
  getRosterTeams,
  resolveProjectedBracket
} from '@/utils/analytics/playoffEngine'

const props = defineProps<{
  bracketSize: BracketSize
  alliances: PlayoffAlliance[]
  template: PlayoffBracketNode[]
  projections: MatchProjection[]
  overrides: Record<string, 'red' | 'blue'>
  officialResults: Record<string, OfficialPlayoffMatchSync>
  teamStrengthMap: Map<number, TeamStrength>
  swingMatches: SwingMatchImpact[]
  highlightedAlliance: number | null
}>()

const emit = defineEmits<{
  (e: 'selectAlliance', allianceNumber: number): void
  (e: 'inspectMatch', matchId: string): void
}>()

const { t } = useI18n()

const rootRef = ref<HTMLElement | null>(null)
let staggerAnims: Animation[] = []
const STAGGER_ITEM_DURATION_MS = 280

function cancelStaggerAnims(): void {
  for (const anim of staggerAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  staggerAnims = []
}

onMounted(() => {
  void nextTick(() => {
    if (isReducedMotionPreferred() || !rootRef.value) return
    const items = rootRef.value.querySelectorAll<HTMLElement>('[data-path-stagger]')
    const easing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
    items.forEach((item, index) => {
      if (typeof item.animate !== 'function') return
      const delay = Math.min(index, LIQUID_MS.listStaggerMax - 1) * LIQUID_MS.listStagger
      const anim = item.animate(
        [
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ],
        {
          duration: STAGGER_ITEM_DURATION_MS,
          delay,
          easing,
          fill: 'backwards'
        }
      )
      if (anim) staggerAnims.push(anim)
    })
  })
})

onUnmounted(() => {
  cancelStaggerAnims()
})

const focusAlliance = computed<number>(() => {
  if (
    props.highlightedAlliance !== null &&
    props.highlightedAlliance >= 1 &&
    props.highlightedAlliance <= props.bracketSize
  ) {
    return props.highlightedAlliance
  }
  return 1
})

const nextMatchForTarget = computed<MatchProjection | null>(() => {
  const ordered = props.projections.slice().sort((a, b) => a.node.order - b.node.order)
  const undecided = ordered.find(
    (p) =>
      !p.isSkippedReset &&
      p.sourceState === 'predicted' &&
      (p.redAllianceNumber === focusAlliance.value || p.blueAllianceNumber === focusAlliance.value)
  )
  if (undecided) return undecided

  return (
    ordered.find(
      (p) =>
        !p.isSkippedReset &&
        p.isPlayable &&
        (p.redAllianceNumber === focusAlliance.value || p.blueAllianceNumber === focusAlliance.value)
    ) ?? null
  )
})

function describeBranchOutcome(sideWon: boolean, nextProj: MatchProjection): {
  title: string
  detail: string
} {
  const target = focusAlliance.value
  const targetIsRed = nextProj.redAllianceNumber === target
  const forcedSide: 'red' | 'blue' = sideWon
    ? targetIsRed
      ? 'red'
      : 'blue'
    : targetIsRed
      ? 'blue'
      : 'red'

  const branchOverrides: Record<string, 'red' | 'blue'> = {
    ...props.overrides,
    [nextProj.matchId]: forcedSide
  }
  const branchProjs = resolveProjectedBracket(
    props.template,
    props.alliances,
    branchOverrides,
    props.officialResults,
    props.teamStrengthMap
  )

  const afterOrder = nextProj.node.order
  const followUp = branchProjs.find(
    (p) =>
      p.node.order > afterOrder &&
      !p.isSkippedReset &&
      (p.redAllianceNumber === target || p.blueAllianceNumber === target)
  )

  if (followUp) {
    const opp =
      followUp.redAllianceNumber === target
        ? followUp.blueAllianceNumber
        : followUp.redAllianceNumber
    const oppStr = opp !== null ? t('playoff.alliance_short', { num: opp }) : t('playoff.tbd')
    return {
      title: `${followUp.matchId} (${followUp.node.roundLabel})`,
      detail: `${sideWon ? t('playoff.if_win_outcome', { target: followUp.matchId }) : t('playoff.if_lose_outcome', { target: followUp.matchId })} · vs ${oppStr}`
    }
  }

  if (sideWon) {
    return {
      title: t('playoff.champion_path_label'),
      detail: `${t('playoff.alliance_short', { num: target })} (${nextProj.matchId})`
    }
  }
  return {
    title: t('playoff.eliminated_label'),
    detail: `${t('playoff.alliance_short', { num: target })} (${nextProj.matchId})`
  }
}

const winBranch = computed(() =>
  nextMatchForTarget.value ? describeBranchOutcome(true, nextMatchForTarget.value) : null
)
const loseBranch = computed(() =>
  nextMatchForTarget.value ? describeBranchOutcome(false, nextMatchForTarget.value) : null
)

const activeAlliances = computed(() =>
  props.alliances.filter((a) => getRosterTeams(a).length > 0)
)

const allianceStrengths = computed(() => {
  const map = new Map<number, ReturnType<typeof evaluateAllianceStrength>>()
  for (const a of activeAlliances.value) {
    map.set(a.number, evaluateAllianceStrength(a, props.teamStrengthMap))
  }
  return map
})

function h2hWinPct(rowNum: number, colNum: number): string {
  if (rowNum === colNum) return '—'
  const rStr = allianceStrengths.value.get(rowNum)
  const cStr = allianceStrengths.value.get(colNum)
  if (!rStr || !cStr) return '—'
  const prob = calculateMatchupWinProb(rStr, cStr).redWinProb
  return `${Math.round(prob * 100)}%`
}
</script>

<template>
  <div ref="rootRef" class="po-stage-view" data-testid="playoff-alliance-path-view" style="display: flex; flex-direction: column; gap: 16px;">
    <div class="po-topbar-row">
      <h3 class="po-section-title">
        <span class="material-icons" aria-hidden="true">alt_route</span>
        <span>{{ t('playoff.path_title') }}</span>
      </h3>

      <div class="po-controls-group">
        <span class="po-seg-label">{{ t('playoff.select_target_alliance') }}</span>
        <div class="po-segmented">
          <button
            v-for="num in bracketSize"
            :key="num"
            type="button"
            class="po-seg-btn"
            :class="{ active: focusAlliance === num }"
            :data-testid="`path-alliance-btn-${num}`"
            @click="emit('selectAlliance', num)"
          >
            {{ t('playoff.alliance_short', { num }) }}
          </button>
        </div>
      </div>
    </div>

    <!-- Win / Lose Branching -->
    <section>
      <div v-if="nextMatchForTarget" class="po-path-card" data-path-stagger style="margin-bottom: 10px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
          <span class="po-match-id">
            {{ t('playoff.next_match_label') }}: {{ nextMatchForTarget.matchId }} · {{ nextMatchForTarget.node.roundLabel }}
          </span>
          <button
            type="button"
            class="po-icon-btn-xs"
            @click="emit('inspectMatch', nextMatchForTarget.matchId)"
          >
            {{ t('playoff.inspect_match') }}
          </button>
        </div>
        <div class="po-matchup-line">
          <span class="po-team-tag-red">
            {{ nextMatchForTarget.redAllianceNumber ? t('playoff.alliance_short', { num: nextMatchForTarget.redAllianceNumber }) : t('playoff.tbd') }}
          </span>
          <span class="po-hint-text">vs</span>
          <span class="po-team-tag-blue">
            {{ nextMatchForTarget.blueAllianceNumber ? t('playoff.alliance_short', { num: nextMatchForTarget.blueAllianceNumber }) : t('playoff.tbd') }}
          </span>
        </div>
      </div>

      <div v-else class="po-hint-text">
        {{ t('playoff.no_next_match') }}
      </div>

      <div v-if="winBranch && loseBranch" class="po-path-grid">
        <div class="po-path-card is-win" data-path-stagger data-testid="path-win-branch">
          <span class="po-state-badge is-official" style="align-self: flex-start;">
            {{ t('playoff.win_path_title') }}
          </span>
          <strong>{{ winBranch.title }}</strong>
          <span class="po-hint-text">{{ winBranch.detail }}</span>
        </div>

        <div class="po-path-card is-lose" data-path-stagger data-testid="path-lose-branch">
          <span class="po-state-badge is-manual" style="align-self: flex-start;">
            {{ t('playoff.lose_path_title') }}
          </span>
          <strong>{{ loseBranch.title }}</strong>
          <span class="po-hint-text">{{ loseBranch.detail }}</span>
        </div>
      </div>
    </section>

    <!-- Swing Matches -->
    <section data-path-stagger>
      <h4 class="po-section-title" style="font-size: 13px; margin-bottom: 8px;">
        <span class="material-icons" aria-hidden="true">bolt</span>
        <span>{{ t('playoff.swing_title') }}</span>
      </h4>
      <div v-if="swingMatches.length === 0" class="po-hint-text">
        {{ t('playoff.swing_empty') }}
      </div>
      <div v-else class="po-table-region" role="region" tabindex="0" :aria-label="t('playoff.swing_title')">
        <table class="po-table">
          <thead>
            <tr>
              <th>Match</th>
              <th>Matchup</th>
              <th>{{ t('playoff.swing_if_red') }}</th>
              <th>{{ t('playoff.swing_if_blue') }}</th>
              <th>{{ t('playoff.swing_delta') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="s in swingMatches.slice(0, 6)"
              :key="s.matchId"
              style="cursor: pointer;"
              @click="emit('inspectMatch', s.matchId)"
            >
              <th>{{ s.matchId }}</th>
              <td>
                {{ s.redAllianceNumber ? `A${s.redAllianceNumber}` : 'TBD' }} vs
                {{ s.blueAllianceNumber ? `A${s.blueAllianceNumber}` : 'TBD' }}
              </td>
              <td>{{ (s.titleProbIfRedWins * 100).toFixed(1) }}%</td>
              <td>{{ (s.titleProbIfBlueWins * 100).toFixed(1) }}%</td>
              <td style="color: var(--primary); font-weight: 800;">
                ±{{ (s.swingDelta * 100).toFixed(1) }}%
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 1v1 Expected Win Probability Matrix -->
    <section data-path-stagger>
      <h4 class="po-section-title" style="font-size: 13px; margin-bottom: 8px;">
        <span class="material-icons" aria-hidden="true">compare_arrows</span>
        <span>{{ t('playoff.h2h_matrix_title') }}</span>
      </h4>
      <div v-if="activeAlliances.length < 2" class="po-hint-text">
        {{ t('playoff.h2h_empty') }}
      </div>
      <div v-else class="po-table-region" role="region" tabindex="0" :aria-label="t('playoff.h2h_matrix_title')">
        <table class="po-table">
          <thead>
            <tr>
              <th>{{ t('playoff.win_prob_short') }}</th>
              <th v-for="col in activeAlliances" :key="col.number">
                {{ t('playoff.alliance_short', { num: col.number }) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in activeAlliances" :key="row.number">
              <th>{{ t('playoff.alliance_short', { num: row.number }) }}</th>
              <td v-for="col in activeAlliances" :key="col.number">
                {{ h2hWinPct(row.number, col.number) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
