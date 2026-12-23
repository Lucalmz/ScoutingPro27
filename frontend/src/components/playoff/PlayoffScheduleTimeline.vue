<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { EASE_BLOOM, LIQUID_MS, isReducedMotionPreferred } from '@/utils/motion'
import type { MatchProjection } from '@/types/playoff'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
import { formatMatchBadge } from '@/utils/tournament'

const props = defineProps<{
  projections: MatchProjection[]
  highlightedAlliance: number | null
}>()

const emit = defineEmits<{
  (e: 'setOverride', matchId: string, winner: 'red' | 'blue'): void
  (e: 'restoreOfficial', matchId: string): void
  (e: 'inspectMatch', matchId: string): void
  (e: 'openWhiteboard', match: WhiteboardInitialMatch): void
  (e: 'generateBrief', proj: MatchProjection): void
}>()

const { t } = useI18n()

const listRef = ref<HTMLElement | null>(null)
let hasRevealedOnMount = false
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

function revealInitialCards(): void {
  if (hasRevealedOnMount || !listRef.value) return
  const cards = listRef.value.querySelectorAll<HTMLElement>('.po-schedule-card')
  if (cards.length === 0) return
  hasRevealedOnMount = true
  if (isReducedMotionPreferred()) return

  const easing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
  cards.forEach((card, index) => {
    if (typeof card.animate !== 'function') return
    const delay = Math.min(index, LIQUID_MS.listStaggerMax - 1) * LIQUID_MS.listStagger
    const anim = card.animate(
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
}

onMounted(() => {
  void nextTick(() => revealInitialCards())
})

watch(
  () => props.projections.length,
  async (len) => {
    if (len > 0 && !hasRevealedOnMount) {
      await nextTick()
      revealInitialCards()
    }
  },
  { flush: 'post' }
)

onUnmounted(() => {
  cancelStaggerAnims()
})

const orderedProjections = computed<MatchProjection[]>(() =>
  props.projections.slice().sort((a, b) => a.node.order - b.node.order)
)

const backToBackWarningsByMatch = computed<Map<string, number[]>>(() => {
  const warnings = new Map<string, number[]>()
  const activeSequence = orderedProjections.value.filter((p) => !p.isSkippedReset)
  for (let i = 1; i < activeSequence.length; i++) {
    const prev = activeSequence[i - 1]
    const cur = activeSequence[i]
    if (!prev || !cur) continue
    const prevSet = new Set<number>()
    if (prev.redAllianceNumber !== null) prevSet.add(prev.redAllianceNumber)
    if (prev.blueAllianceNumber !== null) prevSet.add(prev.blueAllianceNumber)

    const repeated: number[] = []
    if (cur.redAllianceNumber !== null && prevSet.has(cur.redAllianceNumber)) {
      repeated.push(cur.redAllianceNumber)
    }
    if (
      cur.blueAllianceNumber !== null &&
      prevSet.has(cur.blueAllianceNumber) &&
      cur.blueAllianceNumber !== cur.redAllianceNumber
    ) {
      repeated.push(cur.blueAllianceNumber)
    }
    if (repeated.length > 0) {
      warnings.set(cur.matchId, repeated)
    }
  }
  return warnings
})

function isHighlighted(proj: MatchProjection): boolean {
  if (props.highlightedAlliance === null) return false
  return (
    proj.redAllianceNumber === props.highlightedAlliance ||
    proj.blueAllianceNumber === props.highlightedAlliance
  )
}

function getOfficialMatchCode(proj: MatchProjection): string | null {
  const ref = proj.officialResult ?? proj.officialSchedule
  if (!ref) return null
  return formatMatchBadge({
    matchNumber: ref.matchNum,
    tournamentLevel: 'PLAYOFF',
    series: ref.series
  })
}

function getSourceBadgeClass(proj: MatchProjection): string {
  if (proj.sourceState === 'manual') return 'is-manual'
  if (proj.sourceState === 'official') return 'is-official'
  if (proj.officialSchedule) return 'is-scheduled'
  if (proj.sourceState === 'predicted') return 'is-predicted'
  return 'is-pending'
}

function getSourceBadgeLabel(proj: MatchProjection): string {
  if (proj.isSkippedReset) return t('playoff.badge_skipped_reset')
  if (proj.sourceState === 'manual') return t('playoff.badge_what_if')
  if (proj.sourceState === 'official') return t('playoff.badge_official')
  if (proj.officialSchedule) return t('playoff.badge_scheduled')
  if (proj.sourceState === 'predicted') return t('playoff.badge_predicted')
  return t('playoff.badge_pending')
}

function formatAllianceSide(allianceNumber: number | null, teams: number[]): string {
  const aTag = allianceNumber !== null ? t('playoff.alliance_short', { num: allianceNumber }) : t('playoff.tbd')
  if (teams.length === 0) return aTag
  return `${aTag} (${teams.map((n) => `#${n}`).join(' + ')})`
}

function buildWhiteboardPayload(proj: MatchProjection): WhiteboardInitialMatch {
  const ref = proj.officialResult ?? proj.officialSchedule
  return {
    matchNumber: ref?.matchNum ?? proj.node.order,
    tournamentLevel: 'PLAYOFF',
    series: ref?.series ?? proj.node.order,
    teams: {
      red1: proj.redTeams[0] ?? 0,
      red2: proj.redTeams[1] ?? 0,
      blue1: proj.blueTeams[0] ?? 0,
      blue2: proj.blueTeams[1] ?? 0
    }
  }
}
</script>

<template>
  <div class="po-stage-view" data-testid="playoff-schedule-timeline">
    <div class="po-topbar-row" style="margin-bottom: 10px;">
      <h3 class="po-section-title">
        <span class="material-icons" aria-hidden="true">schedule</span>
        <span>{{ t('playoff.schedule_title') }}</span>
      </h3>
    </div>

    <div v-if="orderedProjections.length === 0" class="po-hint-text">
      {{ t('playoff.schedule_empty') }}
    </div>

    <div v-else ref="listRef" class="po-schedule-list">
      <article
        v-for="proj in orderedProjections"
        :key="proj.matchId"
        class="po-schedule-card"
        :class="{ 'is-highlighted': isHighlighted(proj) }"
        :data-testid="`schedule-card-${proj.matchId}`"
      >
        <div class="po-schedule-main">
          <div class="po-schedule-meta">
            <span class="po-match-id">{{ proj.matchId }} · {{ proj.node.roundLabel }}</span>
            <span
              v-if="getOfficialMatchCode(proj)"
              class="po-official-code-badge"
              :data-testid="`schedule-official-code-${proj.matchId}`"
            >
              {{ getOfficialMatchCode(proj) }}
            </span>
            <span class="po-state-badge" :class="getSourceBadgeClass(proj)">
              {{ getSourceBadgeLabel(proj) }}
            </span>
            <span
              v-for="restNum in backToBackWarningsByMatch.get(proj.matchId) || []"
              :key="restNum"
              class="po-state-badge is-manual"
              :data-testid="`rest-warning-${proj.matchId}`"
            >
              {{ t('playoff.rest_warning', { num: restNum }) }}
            </span>
          </div>

          <div class="po-matchup-line">
            <span class="po-team-tag-red">{{ formatAllianceSide(proj.redAllianceNumber, proj.redTeams) }}</span>
            <span style="color: var(--g-300); font-size: 12px;">vs</span>
            <span class="po-team-tag-blue">{{ formatAllianceSide(proj.blueAllianceNumber, proj.blueTeams) }}</span>
          </div>

          <div class="po-hint-text tabular-nums" style="font-family: var(--font-sans); font-weight: 600;">
            <template v-if="proj.officialResult">
              {{ t('playoff.official_comparison', { red: proj.officialResult.redScore, blue: proj.officialResult.blueScore }) }}
            </template>
            <template v-else-if="proj.officialSchedule">
              {{ proj.officialSchedule.description || t('playoff.badge_scheduled') }}
              <template v-if="proj.redTeams.length > 0 && proj.blueTeams.length > 0">
                · {{ t('playoff.score_expected', { score: `${Math.round(proj.redExpectedScore)} - ${Math.round(proj.blueExpectedScore)}` }) }}
                · {{ Math.round(proj.redWinProb * 100) }}% / {{ Math.round(proj.blueWinProb * 100) }}%
              </template>
            </template>
            <template v-else-if="proj.redTeams.length > 0 && proj.blueTeams.length > 0">
              {{ t('playoff.score_expected', { score: `${Math.round(proj.redExpectedScore)} - ${Math.round(proj.blueExpectedScore)}` }) }}
              · {{ Math.round(proj.redWinProb * 100) }}% / {{ Math.round(proj.blueWinProb * 100) }}%
            </template>
          </div>
        </div>

        <div class="po-schedule-actions">
          <button
            type="button"
            class="po-btn"
            :class="{ 'po-btn-primary': proj.effectiveWinner === 'red' && proj.sourceState === 'manual' }"
            :disabled="!proj.isPlayable || proj.isSkippedReset"
            :data-testid="`schedule-override-red-${proj.matchId}`"
            @click="emit('setOverride', proj.matchId, 'red')"
          >
            {{ t('playoff.override_red') }}
          </button>
          <button
            type="button"
            class="po-btn"
            :class="{ 'po-btn-primary': proj.effectiveWinner === 'blue' && proj.sourceState === 'manual' }"
            :disabled="!proj.isPlayable || proj.isSkippedReset"
            :data-testid="`schedule-override-blue-${proj.matchId}`"
            @click="emit('setOverride', proj.matchId, 'blue')"
          >
            {{ t('playoff.override_blue') }}
          </button>
          <button
            v-if="proj.sourceState === 'manual'"
            type="button"
            class="po-btn po-btn-warn"
            :data-testid="`schedule-restore-${proj.matchId}`"
            @click="emit('restoreOfficial', proj.matchId)"
          >
            {{ t('playoff.restore_match_official') }}
          </button>
          <button
            type="button"
            class="po-btn"
            :data-testid="`schedule-inspect-${proj.matchId}`"
            @click="emit('inspectMatch', proj.matchId)"
          >
            <span class="material-icons" aria-hidden="true">analytics</span>
            <span>{{ t('playoff.inspect_match') }}</span>
          </button>
          <button
            type="button"
            class="po-btn"
            :disabled="proj.redTeams.length === 0 && proj.blueTeams.length === 0"
            :data-testid="`schedule-whiteboard-${proj.matchId}`"
            @click="emit('openWhiteboard', buildWhiteboardPayload(proj))"
          >
            <span class="material-icons" aria-hidden="true">draw</span>
            <span>{{ t('playoff.open_whiteboard') }}</span>
          </button>
          <button
            type="button"
            class="po-btn po-btn-ai"
            :disabled="proj.redTeams.length === 0 && proj.blueTeams.length === 0"
            :data-testid="`schedule-brief-${proj.matchId}`"
            @click="emit('generateBrief', proj)"
          >
            <span class="material-icons" aria-hidden="true">auto_awesome</span>
            <span>{{ t('playoff.generate_brief') }}</span>
          </button>
        </div>
      </article>
    </div>
  </div>
</template>
