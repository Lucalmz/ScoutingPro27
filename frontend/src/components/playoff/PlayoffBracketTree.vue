<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatMatchBadge } from '@/utils/tournament'
import { EASE_BLOOM, SPRING_LINEAR_SMOOTH, isReducedMotionPreferred } from '@/utils/motion'
import type {
  BracketSize,
  BracketSlotSource,
  MatchProjection,
  PlayoffBracketNode
} from '@/types/playoff'

interface BaseConnectorPath {
  key: string
  fromId: string
  toId: string
  d: string
  isLoser: boolean
  involvesHighlight: boolean
}

interface ConnectorPath {
  key: string
  d: string
  isLoser: boolean
  isActive: boolean
  isMuted: boolean
}

const props = defineProps<{
  bracketSize: BracketSize
  template: PlayoffBracketNode[]
  projections: MatchProjection[]
  championAllianceNumber: number | null
  highlightedAlliance: number | null
  isSimulating?: boolean
}>()

const emit = defineEmits<{
  (e: 'setOverride', matchId: string, winner: 'red' | 'blue'): void
  (e: 'restoreOfficial', matchId: string): void
  (e: 'inspectMatch', matchId: string): void
  (e: 'selectHighlight', allianceNumber: number | null): void
}>()

const { t } = useI18n()

const zoom = ref<number>(1)
const hoveredMatchId = ref<string | null>(null)
const canvasRef = ref<HTMLElement | null>(null)
const winnerSvgRef = ref<SVGSVGElement | null>(null)
const cardRefs = new Map<string, HTMLElement>()
const baseConnectorPaths = ref<BaseConnectorPath[]>([])
// Why: Derive hover/focus highlighting over cached SVG geometry so mouseover never forces
// layout thrashing via getBoundingClientRect() inside rebuildConnectors().
const connectorPaths = computed<ConnectorPath[]>(() => {
  const hovered = hoveredMatchId.value
  const hasActiveFocus = props.highlightedAlliance !== null || hovered !== null
  return baseConnectorPaths.value.map((conn) => {
    const isHovered = hovered !== null && (hovered === conn.fromId || hovered === conn.toId)
    const isActive = isHovered || conn.involvesHighlight
    return {
      key: conn.key,
      d: conn.d,
      isLoser: conn.isLoser,
      isActive,
      isMuted: hasActiveFocus && !isActive
    }
  })
})
const winnerConnectorPaths = computed<ConnectorPath[]>(() =>
  connectorPaths.value.filter((conn) => !conn.isLoser)
)
const loserConnectorPaths = computed<ConnectorPath[]>(() =>
  connectorPaths.value.filter((conn) => conn.isLoser)
)
const svgSize = ref<{ width: number; height: number }>({ width: 900, height: 600 })
let resizeObserver: ResizeObserver | null = null
let columnAnims: Animation[] = []
let winnerConnectorAnims: Animation[] = []
let hasMountedTree = false
let sawSimulating = false

const COLUMN_REVEAL_MS = 460
const COLUMN_STAGGER_MS = 70
const CONNECTOR_REVEAL_MS = 560

function cancelAnimations(list: Animation[]): void {
  for (const anim of list) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
}

function revealBracketColumns(): void {
  cancelAnimations(columnAnims)
  columnAnims = []
  if (isReducedMotionPreferred() || !canvasRef.value) return

  const cols = canvasRef.value.querySelectorAll<HTMLElement>('.po-round-col, .po-finals-col')

  cols.forEach((col) => {
    if (typeof col.animate !== 'function') return
    const colIdx = Number(col.dataset.roundColIdx ?? 0)
    col.style.transformOrigin = 'left center'
    const anim = col.animate(
      [
        { transform: 'translate3d(-18px, 0, 0) scaleX(0.97)', opacity: 0.2 },
        { transform: 'translate3d(0px, 0, 0) scaleX(1)', opacity: 1 }
      ],
      {
        duration: COLUMN_REVEAL_MS,
        delay: Math.max(0, colIdx) * COLUMN_STAGGER_MS,
        easing: SPRING_LINEAR_SMOOTH,
        fill: 'backwards'
      }
    )
    if (anim) {
      columnAnims.push(anim)
    }
  })
}

function revealWinnerConnectors(delayMs = 0): void {
  cancelAnimations(winnerConnectorAnims)
  winnerConnectorAnims = []
  const svgEl = winnerSvgRef.value
  if (isReducedMotionPreferred() || !svgEl || typeof svgEl.animate !== 'function') return

  const easing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
  const anim = svgEl.animate(
    [
      { transform: 'translate3d(-12px, 0, 0)', opacity: 0 },
      { transform: 'translate3d(0px, 0, 0)', opacity: 1 }
    ],
    {
      duration: CONNECTOR_REVEAL_MS,
      delay: delayMs,
      easing,
      fill: 'backwards'
    }
  )
  if (anim) {
    winnerConnectorAnims.push(anim)
  }
}

function setCardRef(matchId: string, el: unknown): void {
  if (el instanceof HTMLElement) {
    cardRefs.set(matchId, el)
  } else {
    cardRefs.delete(matchId)
  }
}

const projectionById = computed<Map<string, MatchProjection>>(() => {
  const map = new Map<string, MatchProjection>()
  for (const p of props.projections) {
    map.set(p.matchId, p)
  }
  return map
})

function groupByRound(bracket: 'upper' | 'lower'): Array<{ round: number; label: string; items: MatchProjection[] }> {
  const groups = new Map<number, { round: number; label: string; items: MatchProjection[] }>()
  for (const proj of props.projections) {
    if (proj.node.bracket !== bracket) continue
    let g = groups.get(proj.node.round)
    if (!g) {
      g = { round: proj.node.round, label: proj.node.roundLabel, items: [] }
      groups.set(proj.node.round, g)
    }
    g.items.push(proj)
  }
  return Array.from(groups.values()).sort((a, b) => a.round - b.round)
}

const upperRounds = computed(() => groupByRound('upper'))
const lowerRounds = computed(() => groupByRound('lower'))
const finalsMatches = computed(() =>
  props.projections
    .filter((p) => p.node.bracket === 'finals')
    .sort((a, b) => a.node.order - b.node.order)
)
const finalsColIdx = computed<number>(() =>
  Math.max(upperRounds.value.length, lowerRounds.value.length)
)
const winnerSignature = computed<string>(() =>
  props.projections
    .map((p) => `${p.matchId}:${p.effectiveWinner ?? ''}:${p.sourceState}`)
    .join('|')
)

function adjustZoom(delta: number): void {
  const next = Math.min(1.4, Math.max(0.65, Math.round((zoom.value + delta) * 100) / 100))
  zoom.value = next
}

function resetZoom(): void {
  zoom.value = 1
}

function formatSlotAlliance(allianceNum: number | null, source: BracketSlotSource): string {
  if (allianceNum !== null) {
    return t('playoff.alliance_short', { num: allianceNum })
  }
  if (source.type === 'seed') {
    return t('playoff.seed_label', { num: source.seed })
  }
  if (source.type === 'winner') {
    return `W(${source.matchId})`
  }
  return `L(${source.matchId})`
}

function formatTeamsLine(teams: number[]): string {
  if (teams.length === 0) return '—'
  return teams.map((n) => `#${n}`).join(' · ')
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

function getBadgeInfo(proj: MatchProjection): { text: string; cls: string; testId?: string } {
  if (proj.isSkippedReset) {
    return { text: t('playoff.badge_skipped_reset'), cls: 'is-pending' }
  }
  if (proj.sourceState === 'manual') {
    return {
      text: t('playoff.badge_what_if'),
      cls: 'is-manual',
      testId: `match-badge-whatif-${proj.matchId}`
    }
  }
  if (proj.sourceState === 'official') {
    return {
      text: t('playoff.badge_official'),
      cls: 'is-official',
      testId: `match-badge-official-${proj.matchId}`
    }
  }
  if (proj.officialSchedule) {
    return {
      text: t('playoff.badge_scheduled'),
      cls: 'is-scheduled',
      testId: `match-badge-scheduled-${proj.matchId}`
    }
  }
  if (proj.sourceState === 'predicted') {
    return {
      text: t('playoff.badge_predicted'),
      cls: 'is-predicted',
      testId: `match-badge-predicted-${proj.matchId}`
    }
  }
  return { text: t('playoff.badge_pending'), cls: 'is-pending' }
}

function getScoreText(proj: MatchProjection, side: 'red' | 'blue'): string {
  if (proj.officialResult && proj.sourceState === 'official') {
    return String(side === 'red' ? proj.officialResult.redScore : proj.officialResult.blueScore)
  }
  if (proj.redTeams.length > 0 && proj.blueTeams.length > 0) {
    return String(Math.round(side === 'red' ? proj.redExpectedScore : proj.blueExpectedScore))
  }
  return '—'
}

function getProbText(proj: MatchProjection, side: 'red' | 'blue'): string {
  if (!proj.isPlayable || proj.redTeams.length === 0 || proj.blueTeams.length === 0) return ''
  const prob = side === 'red' ? proj.redWinProb : proj.blueWinProb
  return `${Math.round(prob * 100)}%`
}

function isMatchHighlighted(proj: MatchProjection): boolean {
  if (props.highlightedAlliance === null) return false
  return (
    proj.redAllianceNumber === props.highlightedAlliance ||
    proj.blueAllianceNumber === props.highlightedAlliance
  )
}

function isMatchDimmed(proj: MatchProjection): boolean {
  if (props.highlightedAlliance === null) return false
  return !isMatchHighlighted(proj)
}

function handleSideClick(proj: MatchProjection, side: 'red' | 'blue'): void {
  if (!proj.isPlayable || proj.isSkippedReset) return
  emit('setOverride', proj.matchId, side)
}

function rebuildConnectors(): void {
  const canvasEl = canvasRef.value
  if (!canvasEl) {
    baseConnectorPaths.value = []
    return
  }

  const canvasRect = canvasEl.getBoundingClientRect()
  if (canvasRect.width <= 0 || canvasRect.height <= 0) {
    baseConnectorPaths.value = []
    return
  }

  const actualScale = canvasEl.offsetWidth > 0 ? canvasRect.width / canvasEl.offsetWidth : (zoom.value || 1)
  svgSize.value = {
    width: Math.max(1, Math.round(canvasEl.scrollWidth)),
    height: Math.max(1, Math.round(canvasEl.scrollHeight))
  }

  const paths: BaseConnectorPath[] = []
  for (const node of props.template) {
    const fromEl = cardRefs.get(node.id)
    if (!fromEl) continue
    const fromRect = fromEl.getBoundingClientRect()
    if (fromRect.width <= 0 && fromRect.height <= 0) continue

    const x1 = (fromRect.right - canvasRect.left) / actualScale
    const y1 = (fromRect.top + fromRect.height / 2 - canvasRect.top) / actualScale
    const fromProj = projectionById.value.get(node.id)
    const involvesHighlight = Boolean(
      props.highlightedAlliance !== null &&
        fromProj &&
        (fromProj.redAllianceNumber === props.highlightedAlliance ||
          fromProj.blueAllianceNumber === props.highlightedAlliance)
    )

    const targets: Array<{ targetId: string; slot: 'red' | 'blue'; isLoser: boolean }> = []
    if (node.winnerTo) {
      targets.push({ targetId: node.winnerTo.matchId, slot: node.winnerTo.slot, isLoser: false })
    }
    if (node.loserTo) {
      targets.push({ targetId: node.loserTo.matchId, slot: node.loserTo.slot, isLoser: true })
    }

    for (const tgt of targets) {
      const toEl = cardRefs.get(tgt.targetId)
      if (!toEl) continue
      const toRect = toEl.getBoundingClientRect()
      if (toRect.width <= 0 && toRect.height <= 0) continue

      const x2 = (toRect.left - canvasRect.left) / actualScale
      const yOffset = tgt.slot === 'red' ? 0.34 : 0.68
      const y2 = (toRect.top + toRect.height * yOffset - canvasRect.top) / actualScale
      const dx = Math.max(24, Math.abs(x2 - x1) * 0.48)
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`

      paths.push({
        key: `${node.id}->${tgt.targetId}:${tgt.isLoser ? 'L' : 'W'}`,
        fromId: node.id,
        toId: tgt.targetId,
        d,
        isLoser: tgt.isLoser,
        involvesHighlight
      })
    }
  }

  baseConnectorPaths.value = paths
}

function handleCanvasTransitionEnd(e: TransitionEvent): void {
  if (e.target !== canvasRef.value) return
  if (e.propertyName === 'transform' || e.propertyName === 'width') {
    rebuildConnectors()
  }
}

watch(
  [() => props.projections, () => props.highlightedAlliance, zoom],
  async () => {
    await nextTick()
    rebuildConnectors()
  },
  { flush: 'post' }
)

watch(
  () => props.bracketSize,
  async () => {
    if (!hasMountedTree) return
    await nextTick()
    rebuildConnectors()
    revealBracketColumns()
    if (winnerConnectorPaths.value.length > 0) {
      revealWinnerConnectors(120)
    }
  },
  { flush: 'post' }
)

watch(
  [winnerSignature, () => props.isSimulating],
  async ([sig, simulating], [prevSig, prevSimulating]) => {
    if (!hasMountedTree) return
    if (simulating) {
      sawSimulating = true
      return
    }
    const finishedSim = Boolean(prevSimulating && !simulating) || sawSimulating
    const winnersChanged = sig !== prevSig
    if (!finishedSim && !winnersChanged) return
    sawSimulating = false
    await nextTick()
    if (winnerConnectorPaths.value.length > 0) {
      revealWinnerConnectors(0)
    }
  },
  { flush: 'post' }
)

onMounted(() => {
  void nextTick(() => {
    rebuildConnectors()
    revealBracketColumns()
    if (winnerConnectorPaths.value.length > 0) {
      revealWinnerConnectors(120)
    }
    hasMountedTree = true
  })
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value) {
    resizeObserver = new ResizeObserver(() => {
      rebuildConnectors()
    })
    resizeObserver.observe(canvasRef.value)
  }
})

onUnmounted(() => {
  hasMountedTree = false
  cancelAnimations(columnAnims)
  cancelAnimations(winnerConnectorAnims)
  columnAnims = []
  winnerConnectorAnims = []
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div class="po-stage-view" data-testid="playoff-bracket-tree">
    <div class="po-bracket-toolbar">
      <div class="po-controls-group">
        <span class="po-seg-label">{{ t('playoff.highlight_alliance_label') }}</span>
        <div class="po-segmented">
          <button
            type="button"
            class="po-seg-btn"
            :class="{ active: highlightedAlliance === null }"
            @click="emit('selectHighlight', null)"
          >
            {{ t('playoff.highlight_all') }}
          </button>
          <button
            v-for="num in bracketSize"
            :key="num"
            type="button"
            class="po-seg-btn"
            :class="{ active: highlightedAlliance === num }"
            :data-testid="`bracket-highlight-${num}`"
            @click="emit('selectHighlight', highlightedAlliance === num ? null : num)"
          >
            {{ t('playoff.alliance_short', { num }) }}
          </button>
        </div>
      </div>

      <div class="po-controls-group">
        <span class="po-hint-text">{{ t('playoff.click_to_override') }}</span>
        <div class="po-segmented">
          <button
            type="button"
            class="po-seg-btn"
            :aria-label="t('playoff.zoom_out')"
            data-testid="bracket-zoom-out"
            @click="adjustZoom(-0.1)"
          >
            -
          </button>
          <button
            type="button"
            class="po-seg-btn"
            :aria-label="t('playoff.zoom_reset')"
            data-testid="bracket-zoom-reset"
            @click="resetZoom"
          >
            {{ Math.round(zoom * 100) }}%
          </button>
          <button
            type="button"
            class="po-seg-btn"
            :aria-label="t('playoff.zoom_in')"
            data-testid="bracket-zoom-in"
            @click="adjustZoom(0.1)"
          >
            +
          </button>
        </div>
      </div>
    </div>

    <div
      class="po-bracket-viewport"
      role="region"
      tabindex="0"
      :aria-label="t('playoff.view_bracket')"
    >
      <div
        ref="canvasRef"
        class="po-bracket-canvas"
        :style="{ transform: `scale(${zoom})`, width: `${Math.round(100 / zoom)}%` }"
        @transitionend="handleCanvasTransitionEnd"
      >
        <svg
          v-if="loserConnectorPaths.length > 0"
          class="po-bracket-svg po-bracket-svg-losers"
          :viewBox="`0 0 ${svgSize.width} ${svgSize.height}`"
          aria-hidden="true"
        >
          <path
            v-for="conn in loserConnectorPaths"
            :key="conn.key"
            :d="conn.d"
            class="po-bracket-connector is-loser"
            :class="{ 'is-active': conn.isActive, 'is-muted': conn.isMuted }"
          />
        </svg>

        <svg
          v-if="winnerConnectorPaths.length > 0"
          ref="winnerSvgRef"
          class="po-bracket-svg po-bracket-svg-winners"
          :viewBox="`0 0 ${svgSize.width} ${svgSize.height}`"
          aria-hidden="true"
        >
          <path
            v-for="conn in winnerConnectorPaths"
            :key="conn.key"
            :d="conn.d"
            class="po-bracket-connector"
            :class="{ 'is-active': conn.isActive, 'is-muted': conn.isMuted }"
          />
        </svg>

        <div class="po-bracket-grid">
          <div class="po-bracket-lanes">
            <!-- Upper Bracket -->
            <section class="po-lane">
              <div class="po-lane-title">
                <span class="material-icons" style="font-size: 15px; color: var(--primary);" aria-hidden="true">north_east</span>
                <span>{{ t('playoff.upper_bracket') }}</span>
              </div>
              <div class="po-rounds-row">
                <div
                  v-for="(roundGroup, colIdx) in upperRounds"
                  :key="`u-${roundGroup.round}`"
                  :data-round-col-idx="colIdx"
                  class="po-round-col"
                >
                  <article
                    v-for="proj in roundGroup.items"
                    :key="proj.matchId"
                    :ref="(el) => setCardRef(proj.matchId, el)"
                    class="po-match-card"
                    :class="{
                      'is-highlighted': isMatchHighlighted(proj),
                      'is-dimmed': isMatchDimmed(proj),
                      'is-skipped': proj.isSkippedReset
                    }"
                    :data-testid="`bracket-match-${proj.matchId}`"
                    @mouseenter="hoveredMatchId = proj.matchId"
                    @mouseleave="hoveredMatchId = null"
                  >
                    <div class="po-match-head">
                      <span class="po-match-id">{{ proj.matchId }} · {{ proj.node.roundLabel }}</span>
                      <div class="po-match-badges">
                        <span
                          v-if="getOfficialMatchCode(proj)"
                          class="po-official-code-badge"
                          :data-testid="`match-official-code-${proj.matchId}`"
                        >
                          {{ getOfficialMatchCode(proj) }}
                        </span>
                        <span
                          class="po-state-badge"
                          :class="getBadgeInfo(proj).cls"
                          :data-testid="getBadgeInfo(proj).testId"
                        >
                          {{ getBadgeInfo(proj).text }}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      class="po-side-row is-red"
                      :class="{ 'is-winner': proj.effectiveWinner === 'red' }"
                      :disabled="!proj.isPlayable || proj.isSkippedReset"
                      :data-testid="`match-red-row-${proj.matchId}`"
                      @click="handleSideClick(proj, 'red')"
                    >
                      <span class="po-side-info">
                        <span class="po-side-alliance">{{ formatSlotAlliance(proj.redAllianceNumber, proj.node.redSource) }}</span>
                        <span class="po-side-teams">{{ formatTeamsLine(proj.redTeams) }}</span>
                      </span>
                      <span class="po-side-score">
                        <span class="po-score-num">{{ getScoreText(proj, 'red') }}</span>
                        <span v-if="getProbText(proj, 'red')" class="po-prob-num">{{ getProbText(proj, 'red') }}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      class="po-side-row is-blue"
                      :class="{ 'is-winner': proj.effectiveWinner === 'blue' }"
                      :disabled="!proj.isPlayable || proj.isSkippedReset"
                      :data-testid="`match-blue-row-${proj.matchId}`"
                      @click="handleSideClick(proj, 'blue')"
                    >
                      <span class="po-side-info">
                        <span class="po-side-alliance">{{ formatSlotAlliance(proj.blueAllianceNumber, proj.node.blueSource) }}</span>
                        <span class="po-side-teams">{{ formatTeamsLine(proj.blueTeams) }}</span>
                      </span>
                      <span class="po-side-score">
                        <span class="po-score-num">{{ getScoreText(proj, 'blue') }}</span>
                        <span v-if="getProbText(proj, 'blue')" class="po-prob-num">{{ getProbText(proj, 'blue') }}</span>
                      </span>
                    </button>

                    <div class="po-match-foot">
                      <span
                        v-if="proj.sourceState === 'manual' && proj.officialResult"
                        class="po-drop-hint"
                        :data-testid="`official-compare-${proj.matchId}`"
                      >
                        {{ t('playoff.official_comparison', { red: proj.officialResult.redScore, blue: proj.officialResult.blueScore }) }}
                      </span>
                      <span
                        v-else-if="hoveredMatchId === proj.matchId && proj.node.loserTo"
                        class="po-drop-hint"
                      >
                        {{ t('playoff.loser_drop_hint', { match: proj.matchId, target: proj.node.loserTo.matchId }) }}
                      </span>
                      <span v-else-if="proj.node.loserTo">
                        {{ t('playoff.loser_drop_hint', { match: proj.matchId, target: proj.node.loserTo.matchId }) }}
                      </span>
                      <span v-else />

                      <div style="display: inline-flex; gap: 4px;">
                        <button
                          v-if="proj.sourceState === 'manual'"
                          type="button"
                          class="po-icon-btn-xs"
                          :data-testid="`restore-match-${proj.matchId}`"
                          @click.stop="emit('restoreOfficial', proj.matchId)"
                        >
                          {{ t('playoff.restore_match_official') }}
                        </button>
                        <button
                          type="button"
                          class="po-icon-btn-xs"
                          :aria-label="t('playoff.inspect_match')"
                          :data-testid="`inspect-match-${proj.matchId}`"
                          @click.stop="emit('inspectMatch', proj.matchId)"
                        >
                          <span class="material-icons" aria-hidden="true">analytics</span>
                        </button>
                      </div>
                    </div>
                  </article>
                </div>
              </div>
            </section>

            <!-- Lower Bracket -->
            <section class="po-lane">
              <div class="po-lane-title">
                <span class="material-icons" style="font-size: 15px; color: var(--status-warning);" aria-hidden="true">south_east</span>
                <span>{{ t('playoff.lower_bracket') }}</span>
              </div>
              <div class="po-rounds-row">
                <div
                  v-for="(roundGroup, colIdx) in lowerRounds"
                  :key="`l-${roundGroup.round}`"
                  :data-round-col-idx="colIdx"
                  class="po-round-col"
                >
                  <article
                    v-for="proj in roundGroup.items"
                    :key="proj.matchId"
                    :ref="(el) => setCardRef(proj.matchId, el)"
                    class="po-match-card"
                    :class="{
                      'is-highlighted': isMatchHighlighted(proj),
                      'is-dimmed': isMatchDimmed(proj),
                      'is-skipped': proj.isSkippedReset
                    }"
                    :data-testid="`bracket-match-${proj.matchId}`"
                    @mouseenter="hoveredMatchId = proj.matchId"
                    @mouseleave="hoveredMatchId = null"
                  >
                    <div class="po-match-head">
                      <span class="po-match-id">{{ proj.matchId }} · {{ proj.node.roundLabel }}</span>
                      <div class="po-match-badges">
                        <span
                          v-if="getOfficialMatchCode(proj)"
                          class="po-official-code-badge"
                          :data-testid="`match-official-code-${proj.matchId}`"
                        >
                          {{ getOfficialMatchCode(proj) }}
                        </span>
                        <span
                          class="po-state-badge"
                          :class="getBadgeInfo(proj).cls"
                          :data-testid="getBadgeInfo(proj).testId"
                        >
                          {{ getBadgeInfo(proj).text }}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      class="po-side-row is-red"
                      :class="{ 'is-winner': proj.effectiveWinner === 'red' }"
                      :disabled="!proj.isPlayable || proj.isSkippedReset"
                      :data-testid="`match-red-row-${proj.matchId}`"
                      @click="handleSideClick(proj, 'red')"
                    >
                      <span class="po-side-info">
                        <span class="po-side-alliance">{{ formatSlotAlliance(proj.redAllianceNumber, proj.node.redSource) }}</span>
                        <span class="po-side-teams">{{ formatTeamsLine(proj.redTeams) }}</span>
                      </span>
                      <span class="po-side-score">
                        <span class="po-score-num">{{ getScoreText(proj, 'red') }}</span>
                        <span v-if="getProbText(proj, 'red')" class="po-prob-num">{{ getProbText(proj, 'red') }}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      class="po-side-row is-blue"
                      :class="{ 'is-winner': proj.effectiveWinner === 'blue' }"
                      :disabled="!proj.isPlayable || proj.isSkippedReset"
                      :data-testid="`match-blue-row-${proj.matchId}`"
                      @click="handleSideClick(proj, 'blue')"
                    >
                      <span class="po-side-info">
                        <span class="po-side-alliance">{{ formatSlotAlliance(proj.blueAllianceNumber, proj.node.blueSource) }}</span>
                        <span class="po-side-teams">{{ formatTeamsLine(proj.blueTeams) }}</span>
                      </span>
                      <span class="po-side-score">
                        <span class="po-score-num">{{ getScoreText(proj, 'blue') }}</span>
                        <span v-if="getProbText(proj, 'blue')" class="po-prob-num">{{ getProbText(proj, 'blue') }}</span>
                      </span>
                    </button>

                    <div class="po-match-foot">
                      <span
                        v-if="proj.sourceState === 'manual' && proj.officialResult"
                        class="po-drop-hint"
                        :data-testid="`official-compare-${proj.matchId}`"
                      >
                        {{ t('playoff.official_comparison', { red: proj.officialResult.redScore, blue: proj.officialResult.blueScore }) }}
                      </span>
                      <span v-else-if="proj.node.winnerTo">
                        {{ t('playoff.winner_advance_hint', { match: proj.matchId, target: proj.node.winnerTo.matchId }) }}
                      </span>
                      <span v-else />

                      <div style="display: inline-flex; gap: 4px;">
                        <button
                          v-if="proj.sourceState === 'manual'"
                          type="button"
                          class="po-icon-btn-xs"
                          :data-testid="`restore-match-${proj.matchId}`"
                          @click.stop="emit('restoreOfficial', proj.matchId)"
                        >
                          {{ t('playoff.restore_match_official') }}
                        </button>
                        <button
                          type="button"
                          class="po-icon-btn-xs"
                          :aria-label="t('playoff.inspect_match')"
                          :data-testid="`inspect-match-${proj.matchId}`"
                          @click.stop="emit('inspectMatch', proj.matchId)"
                        >
                          <span class="material-icons" aria-hidden="true">analytics</span>
                        </button>
                      </div>
                    </div>
                  </article>
                </div>
              </div>
            </section>
          </div>

          <!-- Grand Finals & Champion Podium -->
          <section :data-round-col-idx="finalsColIdx" class="po-finals-col">
            <div class="po-lane-title">
              <span class="material-icons" style="font-size: 15px; color: var(--status-warning);" aria-hidden="true">emoji_events</span>
              <span>{{ t('playoff.finals_bracket') }}</span>
            </div>

            <article
              v-for="proj in finalsMatches"
              :key="proj.matchId"
              :ref="(el) => setCardRef(proj.matchId, el)"
              class="po-match-card"
              :class="{
                'is-highlighted': isMatchHighlighted(proj),
                'is-dimmed': isMatchDimmed(proj),
                'is-skipped': proj.isSkippedReset
              }"
              :data-testid="`bracket-match-${proj.matchId}`"
              @mouseenter="hoveredMatchId = proj.matchId"
              @mouseleave="hoveredMatchId = null"
            >
              <div class="po-match-head">
                <span class="po-match-id">{{ proj.matchId }} · {{ proj.node.roundLabel }}</span>
                <div class="po-match-badges">
                  <span
                    v-if="getOfficialMatchCode(proj)"
                    class="po-official-code-badge"
                    :data-testid="`match-official-code-${proj.matchId}`"
                  >
                    {{ getOfficialMatchCode(proj) }}
                  </span>
                  <span
                    class="po-state-badge"
                    :class="getBadgeInfo(proj).cls"
                    :data-testid="getBadgeInfo(proj).testId"
                  >
                    {{ getBadgeInfo(proj).text }}
                  </span>
                </div>
              </div>

              <button
                type="button"
                class="po-side-row is-red"
                :class="{ 'is-winner': proj.effectiveWinner === 'red' }"
                :disabled="!proj.isPlayable || proj.isSkippedReset"
                :data-testid="`match-red-row-${proj.matchId}`"
                @click="handleSideClick(proj, 'red')"
              >
                <span class="po-side-info">
                  <span class="po-side-alliance">{{ formatSlotAlliance(proj.redAllianceNumber, proj.node.redSource) }}</span>
                  <span class="po-side-teams">{{ formatTeamsLine(proj.redTeams) }}</span>
                </span>
                <span class="po-side-score">
                  <span class="po-score-num">{{ getScoreText(proj, 'red') }}</span>
                  <span v-if="getProbText(proj, 'red')" class="po-prob-num">{{ getProbText(proj, 'red') }}</span>
                </span>
              </button>

              <button
                type="button"
                class="po-side-row is-blue"
                :class="{ 'is-winner': proj.effectiveWinner === 'blue' }"
                :disabled="!proj.isPlayable || proj.isSkippedReset"
                :data-testid="`match-blue-row-${proj.matchId}`"
                @click="handleSideClick(proj, 'blue')"
              >
                <span class="po-side-info">
                  <span class="po-side-alliance">{{ formatSlotAlliance(proj.blueAllianceNumber, proj.node.blueSource) }}</span>
                  <span class="po-side-teams">{{ formatTeamsLine(proj.blueTeams) }}</span>
                </span>
                <span class="po-side-score">
                  <span class="po-score-num">{{ getScoreText(proj, 'blue') }}</span>
                  <span v-if="getProbText(proj, 'blue')" class="po-prob-num">{{ getProbText(proj, 'blue') }}</span>
                </span>
              </button>

              <div class="po-match-foot">
                <span
                  v-if="proj.sourceState === 'manual' && proj.officialResult"
                  class="po-drop-hint"
                  :data-testid="`official-compare-${proj.matchId}`"
                >
                  {{ t('playoff.official_comparison', { red: proj.officialResult.redScore, blue: proj.officialResult.blueScore }) }}
                </span>
                <span v-else />
                <div style="display: inline-flex; gap: 4px;">
                  <button
                    v-if="proj.sourceState === 'manual'"
                    type="button"
                    class="po-icon-btn-xs"
                    :data-testid="`restore-match-${proj.matchId}`"
                    @click.stop="emit('restoreOfficial', proj.matchId)"
                  >
                    {{ t('playoff.restore_match_official') }}
                  </button>
                  <button
                    type="button"
                    class="po-icon-btn-xs"
                    :aria-label="t('playoff.inspect_match')"
                    :data-testid="`inspect-match-${proj.matchId}`"
                    @click.stop="emit('inspectMatch', proj.matchId)"
                  >
                    <span class="material-icons" aria-hidden="true">analytics</span>
                  </button>
                </div>
              </div>
            </article>

            <!-- Champion Podium Card -->
            <div class="po-champion-card" data-testid="bracket-champion-card">
              <span class="material-icons" aria-hidden="true">workspace_premium</span>
              <span class="po-hint-text">{{ t('playoff.champion_podium') }}</span>
              <span class="po-champion-name">
                {{
                  championAllianceNumber !== null
                    ? t('playoff.champion_label', { num: championAllianceNumber })
                    : t('playoff.champion_tbd')
                }}
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
