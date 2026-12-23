<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, onActivated, onDeactivated } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import {
  EASE_BLOOM,
  EASE_LIQUID,
  EASE_OUT,
  ICON_SWAP,
  INLINE_REVEAL,
  LIQUID_MS,
  SPRING_LINEAR_CARD,
  SPRING_LIQUID,
  isReducedMotionPreferred
} from '@/utils/motion'
import { clearLiquidOrigin, consumeLiquidOrigin } from '@/utils/liquidOrigin'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import { usePitScoutStore } from '@/stores/pitScout'
import { useScoutAllianceHalo } from '@/composables/useScoutAllianceHalo'
import {
  hapticFeedback,
  hapticSelection,
  hapticSuccess,
  hapticWarning
} from '@/utils/haptics'
import type { ScoutingRecord, ScoutingFormData } from '@/types'
import TagPicker from '@/components/common/TagPicker.vue'
import PitStatusIndicator from '@/components/pit/PitStatusIndicator.vue'
import PhaseCycleTracker from './PhaseCycleTracker.vue'
import DynamicFieldsRenderer from '@/components/customFields/DynamicFieldsRenderer.vue'
import { useCustomFieldsStore } from '@/stores/customFields'
import {
  getRecordMatchSeries,
  getRecordTournamentLevel,
  isAssignmentCompleted,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { formatUserFriendlyError } from '@/utils/errorHelper'
import { useScreenWakeLock } from '@/utils/wakeLock'
import {
  createEmptyTeam,
  hasAnyScoutData,
  useScoutingDraft,
  type TeamScoutData
} from './composables/useScoutingDraft'
import { useScoutingFormCycles } from './composables/useScoutingFormCycles'
import { calcBiobuzzEndgameScore, parseBiobuzzEndgame } from '@/utils/analytics/rankings'
import { calcMatchAutoCycleTime, calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import { buildMatchFormulaContext } from '@/utils/formula'

const { t, te } = useI18n()

defineOptions({ name: 'ScoutingForm' })

const props = defineProps<{
  eventId: string
  scoutId: string
  scoutName: string
  editRecord?: ScoutingRecord | null
  assignedTask?: { matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number } | null
}>()

const emit = defineEmits<{
  submit: [record: ScoutingRecord | ScoutingRecord[]]
  cancelEdit: []
}>()

const scheduleStore = useScheduleStore()
const pitStore = usePitScoutStore()
const customFieldsStore = useCustomFieldsStore()
const recordStore = useRecordStore()

function formatDrivetrain(dt?: string) {
  if (!dt) return '-'
  const key = 'pit_scout.drivetrain.' + dt
  return te(key) ? t(key) : dt
}

function formatBallCompat(bc?: string) {
  if (!bc) return '-'
  const key = 'pit_scout.ball_compatibility.' + bc
  return te(key) ? t(key) : bc
}

function formatChassisSize(size?: string) {
  if (!size) return ''
  const key = 'pit_scout.chassis_size_presets.' + size
  return te(key) ? t(key) : size
}

function formatFlowerMech(mech?: string) {
  if (!mech) return ''
  const key = 'pit_scout.flower_presets.' + mech
  return te(key) ? t(key) : mech
}

function getPitSummary(teamNumStr: string) {
  const num = parseInt(teamNumStr)
  if (!num) return null
  const u = pitStore.getUnifiedTeam(num)
  if (!u?.pitRecord) return null
  const r = u.pitRecord
  return {
    drivetrain: r.drivetrainType,
    chassisSize: r.chassisSize || '',
    flowerMechanism: r.flowerMechanism || '',
    ballCompatibility: r.ballCompatibility || 'universal',
    autoScore: r.claimedAutoScore,
    teleopCycles: r.claimedTeleopCycles || 0,
    claimedEndgameScore: r.claimedEndgameScore || 0
  }
}

type EndgameCounterField =
  | 'flowerNectars'
  | 'flowerBottomBonusCount'
  | 'flowerPollens'
  | 'gardenBalls'

function setEndgameField(team: TeamScoutData, field: EndgameCounterField, rawValue: number) {
  const num = Number.isFinite(rawValue) ? Math.round(rawValue) : 0
  if (field === 'flowerNectars') {
    const clamped = Math.max(0, Math.min(8, num))
    team.flowerNectars = clamped
    team.flowerBottomBonusCount = Math.min(team.flowerBottomBonusCount, clamped)
    team.flowerPlaced = clamped > 0
    team.flowerBottomBonus = team.flowerBottomBonusCount > 0
  } else if (field === 'flowerBottomBonusCount') {
    const cap = Math.min(4, team.flowerNectars)
    const clamped = Math.max(0, Math.min(cap, num))
    team.flowerBottomBonusCount = clamped
    team.flowerBottomBonus = clamped > 0
  } else if (field === 'flowerPollens') {
    team.flowerPollens = Math.max(0, Math.min(12, num))
  } else if (field === 'gardenBalls') {
    team.gardenBalls = Math.max(0, Math.min(12, num))
  }
  hapticSelection()
}

function adjustEndgameField(team: TeamScoutData, field: EndgameCounterField, delta: number) {
  setEndgameField(team, field, (team[field] || 0) + delta)
}

function getTeamAutoCycleTime(team: TeamScoutData): number | null {
  return calcMatchAutoCycleTime(team.autoCycles, team.autoCycleTimestamps)
}

function getTeamPredictCycleTime(team: TeamScoutData): number | null {
  return calcMatchPredictCycleTime(team.teleopCycles, team.teleopCycleTimestamps)
}

const activeMatchFields = computed(() => customFieldsStore.getActiveFields(props.eventId, 'MATCH'))
const autoCustomFields = computed(() => activeMatchFields.value.filter((f) => f.phase === 'auto'))
const teleopCustomFields = computed(() => activeMatchFields.value.filter((f) => f.phase === 'teleop'))
const endgameCustomFields = computed(() => activeMatchFields.value.filter((f) => f.phase === 'endgame'))
const overallCustomFields = computed(() => activeMatchFields.value.filter((f) => f.phase === 'overall'))
const hasMatchFormulaFields = computed(() => activeMatchFields.value.some((d) => d.fieldType === 'formula'))

const teamFormulaContexts = computed(() => {
  if (!hasMatchFormulaFields.value) return []
  return teamsData.value.map((team) => {
    const auto = (team.autoLeave ? 3 : 0) + ((team.autoBalls || 0) * 3) + (team.autoPark ? 5 : 0)
    const teleop = getCycleBallsTotal(team) * 2
    const parsedEndgame = parseBiobuzzEndgame(team)
    const endgame = calcBiobuzzEndgameScore(parsedEndgame)
    return buildMatchFormulaContext({
      formData: {
        ...team,
        teamNumber: parseInt(team.teamNumber) || 0,
        matchNumber: parseInt(matchNumber.value) || 0,
        allianceColor: allianceColor.value,
        autoCycleTimeSec: getTeamAutoCycleTime(team),
        predictCycleTimeSec: getTeamPredictCycleTime(team)
      },
      record: {
        autoScore: auto,
        teleopScore: teleop,
        endgameScore: endgame,
        totalScore: auto + teleop + endgame,
        isBroken: team.isBroken
      },
      fieldDefinitions: activeMatchFields.value
    })
  })
})

// --- Form State ---
const scoutMode = ref<'single' | 'alliance'>('single')
const allianceColor = ref<'none' | 'red' | 'blue'>('none')
const matchNumber = ref('1')
const currentTournamentLevel = ref<string>('QUALIFICATION')
const matchSeries = ref<string>('0')
const teamsData = ref<TeamScoutData[]>([createEmptyTeam()])

const { setScoutAllianceHalo, clearScoutAllianceHalo } = useScoutAllianceHalo()
const haloOwner = Symbol('scouting-form')

watch(
  allianceColor,
  (color) => {
    setScoutAllianceHalo(color, haloOwner)
  },
  { immediate: true }
)

let hasDeactivatedOnce = false

onActivated(() => {
  setScoutAllianceHalo(allianceColor.value, haloOwner)
  if (hasDeactivatedOnce && assemblyStage.value < 2) {
    clearAssemblyAnims()
    assemblyStage.value = 2
  }
})

onDeactivated(() => {
  hasDeactivatedOnce = true
  clearScoutAllianceHalo(haloOwner)
})

onBeforeUnmount(() => {
  clearScoutAllianceHalo(haloOwner)
  clearAssemblyAnims()
})

const submitting = ref(false)
const submitStatus = ref<'none' | 'success' | 'error'>('none')
const submitErrorMsg = ref('')
const previousScoutMode = ref<'single' | 'alliance'>('single')

const modePillSquish = ref<'none' | 'a' | 'b'>('none')
let activeSwitchToken = 0
let activeScoutAnims: Animation[] = []
const activeWillChangeEls = new Set<HTMLElement>()
const wrapperRef = ref<HTMLElement | null>(null)
const teamColRefs = ref<(HTMLElement | null)[]>([])

// Progressive modular assembly ("多组拼装") so Dashboard -> Scout spreads DOM mount across frames
// and avoids blocking initial View Transition paint, while keeping tests synchronous.
const isTestEnv = import.meta.env.MODE === 'test'
const assemblyStage = ref(isTestEnv || isReducedMotionPreferred() ? 2 : 0)
const assemblyTimers: ReturnType<typeof setTimeout>[] = []
const activeAssemblyAnims: Animation[] = []
const assemblyRefs = new Map<string, HTMLElement>()
let hasPlayedAssembly = false

function setAssemblyRef(key: string, el: unknown) {
  const node = resolveEl(el)
  if (node) assemblyRefs.set(key, node)
  else assemblyRefs.delete(key)
}

function clearAssemblyAnims() {
  for (const timer of assemblyTimers) clearTimeout(timer)
  assemblyTimers.length = 0
  for (const anim of activeAssemblyAnims) {
    if (anim && typeof anim.cancel === 'function') anim.cancel()
  }
  activeAssemblyAnims.length = 0
}

type AssemblyDirection = 'top' | 'left' | 'right' | 'bottom'

function runModuleAssemble(key: string, dir: AssemblyDirection, delayMs = 0, durationMs = 600) {
  if (isTestEnv || isReducedMotionPreferred()) return
  const el = assemblyRefs.get(key)
  if (!el || typeof el.animate !== 'function') return

  const initialTransform =
    dir === 'top'
      ? 'translate3d(0, -24px, 0) scale(0.97)'
      : dir === 'left'
        ? 'translate3d(-34px, 0, 0) scale(0.97)'
        : dir === 'right'
          ? 'translate3d(34px, 0, 0) scale(0.97)'
          : 'translate3d(0, 28px, 0) scale(0.97)'

  el.style.willChange = 'transform, opacity'
  const anim = el.animate(
    [
      { transform: initialTransform, opacity: 0 },
      { transform: 'translate3d(0px, 0px, 0) scale(1)', opacity: 1 }
    ],
    {
      duration: durationMs,
      delay: delayMs,
      easing: SPRING_LINEAR_CARD,
      fill: 'backwards'
    }
  )
  if (anim) {
    activeAssemblyAnims.push(anim)
    void Promise.resolve(anim.finished)
      .catch(() => {})
      .finally(() => {
        el.style.removeProperty('will-change')
      })
  } else {
    el.style.removeProperty('will-change')
  }
}

onMounted(() => {
  if (isTestEnv || isReducedMotionPreferred() || hasPlayedAssembly || assemblyStage.value >= 2) {
    assemblyStage.value = 2
    return
  }
  hasPlayedAssembly = true
  const fromSharedRouteVt =
    typeof document !== 'undefined' && document.documentElement.dataset.transitionType === 'shared'
  const baseWait = fromSharedRouteVt ? 160 : 0

  void nextTick(() => {
    runModuleAssemble('top-controls', 'top', baseWait, 560)
    runModuleAssemble('team-info-0', 'left', baseWait + 55, 580)
  })

  const stage1Timer = setTimeout(() => {
    if (assemblyStage.value < 1) assemblyStage.value = 1
    void nextTick(() => {
      runModuleAssemble('auto-0', 'right', 0, 600)
      runModuleAssemble('teleop-0', 'left', 65, 600)
    })
  }, baseWait + 80)

  const stage2Timer = setTimeout(() => {
    if (assemblyStage.value < 2) assemblyStage.value = 2
    void nextTick(() => {
      runModuleAssemble('endgame-0', 'bottom', 0, 620)
      runModuleAssemble('submit-area', 'bottom', 65, 580)
    })
  }, baseWait + 160)

  assemblyTimers.push(stage1Timer, stage2Timer)
})

function trackWillChange(el: HTMLElement | null | undefined, props: string) {
  if (!el) return
  el.style.willChange = props
  activeWillChangeEls.add(el)
}

function clearScoutWillChange() {
  for (const el of activeWillChangeEls) {
    el.style.removeProperty('will-change')
  }
  activeWillChangeEls.clear()
}

function cancelScoutAnimations() {
  for (const anim of activeScoutAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  activeScoutAnims = []
  clearScoutWillChange()
}

const spdtStretchDir = ref<'none' | 'to-red' | 'to-blue'>('none')
const levelPillSquish = ref<'none' | 'a' | 'b'>('none')

const submitBtnRef = ref<HTMLButtonElement | null>(null)
const submitFillRef = ref<HTMLElement | null>(null)
let lastSuccessFillOrigin: { ox: number; oy: number; radius: number } | null = null
let activeFillAnim: Animation | null = null
let activeShakeAnim: Animation | null = null
let submitStatusTimer: ReturnType<typeof setTimeout> | null = null

function toCssBezier(tuple: readonly [number, number, number, number]): string {
  return `cubic-bezier(${tuple.join(', ')})`
}

function resolveEl(target: unknown): HTMLElement | null {
  if (!target) return null
  if (target instanceof HTMLElement) return target
  const maybeEl = (target as { $el?: unknown }).$el
  return maybeEl instanceof HTMLElement ? maybeEl : null
}

function setTeamColRef(index: number, el: unknown) {
  teamColRefs.value[index] = resolveEl(el)
}

function roundPx(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

/**
 * Route S1: Pure GPU compositor FLIP + elastic droplet emergence for Single <-> Alliance (700ms spring).
 * Why: Eliminates popLayout synchronous reflow and full-column clip-path rasterization while letting
 * Team 1 glide smoothly via translate3d and Team 2 spring out from Team 1's trailing edge.
 */
async function switchScoutMode(next: 'single' | 'alliance') {
  if (props.editRecord || scoutMode.value === next) return
  assemblyStage.value = 2
  hapticSelection()

  const isSplit = next === 'alliance'
  const oldTeam0El = resolveEl(teamColRefs.value[0])
  const oldTeam0Rect = oldTeam0El ? oldTeam0El.getBoundingClientRect() : null

  cancelScoutAnimations()
  const token = ++activeSwitchToken
  modePillSquish.value = modePillSquish.value === 'a' ? 'b' : 'a'

  // Synchronous state commit keeps test assertions and rapid consecutive clicks deterministic.
  scoutMode.value = next
  if (isSplit && teamsData.value.length === 1) {
    teamsData.value.push(createEmptyTeam())
  }

  if (isReducedMotionPreferred()) {
    return
  }

  await nextTick()
  if (token !== activeSwitchToken) return

  const pushAnim = (anim: Animation | null | undefined) => {
    if (anim) activeScoutAnims.push(anim)
  }

  const newTeam0El = resolveEl(teamColRefs.value[0])
  const newTeam1El = resolveEl(teamColRefs.value[1])
  const newTeam0Rect = newTeam0El ? newTeam0El.getBoundingClientRect() : null
  const newTeam1Rect = newTeam1El ? newTeam1El.getBoundingClientRect() : null

  // 1. Shared Team 1 column pure GPU FLIP spring glide (700ms, zero vertical jump)
  if (
    newTeam0El &&
    typeof newTeam0El.animate === 'function' &&
    oldTeam0Rect &&
    newTeam0Rect &&
    oldTeam0Rect.width > 0 &&
    newTeam0Rect.width > 0
  ) {
    const dx = roundPx(oldTeam0Rect.left - newTeam0Rect.left)
    const dy = roundPx(oldTeam0Rect.top - newTeam0Rect.top)
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      trackWillChange(newTeam0El, 'transform')
      pushAnim(
        newTeam0El.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { transform: 'translate3d(0px, 0px, 0)' }
          ],
          { duration: LIQUID_MS.split, easing: SPRING_LINEAR_CARD, fill: 'none' }
        )
      )
    }
  }

  // 2. Team 2 compositor spring emergence (side-by-side horizontal or narrow stacked vertical)
  if (isSplit && newTeam1El && typeof newTeam1El.animate === 'function') {
    const isVerticalStack = Boolean(
      newTeam0Rect &&
      newTeam1Rect &&
      newTeam0Rect.height > 0 &&
      newTeam1Rect.height > 0 &&
      newTeam1Rect.top > newTeam0Rect.bottom - 4
    )
    newTeam1El.style.transformOrigin = isVerticalStack ? 'top center' : 'left center'
    trackWillChange(newTeam1El, 'transform, opacity')

    const budFrames: Keyframe[] = isVerticalStack
      ? [
          { transform: 'translate3d(0, -24px, 0) scale(0.985, 0.94)', opacity: 0 },
          { transform: 'translate3d(0px, 0px, 0) scale(1, 1)', opacity: 1 }
        ]
      : [
          { transform: 'translate3d(-36px, 0, 0) scale(0.94, 0.985)', opacity: 0 },
          { transform: 'translate3d(0px, 0, 0) scale(1, 1)', opacity: 1 }
        ]

    pushAnim(
      newTeam1El.animate(budFrames, {
        duration: LIQUID_MS.split,
        easing: SPRING_LINEAR_CARD,
        fill: 'none'
      })
    )
  }

  if (activeScoutAnims.length > 0) {
    Promise.all(activeScoutAnims.map((a) => Promise.resolve(a.finished).catch(() => {}))).finally(() => {
      if (token === activeSwitchToken) {
        clearScoutWillChange()
      }
    })
  }
}

watch(allianceColor, (next, prev) => {
  if (prev === 'red' && next === 'blue') {
    spdtStretchDir.value = 'to-blue'
  } else if (prev === 'blue' && next === 'red') {
    spdtStretchDir.value = 'to-red'
  } else {
    spdtStretchDir.value = 'none'
  }
})

watch(currentTournamentLevel, (next, prev) => {
  if (prev && next !== prev) {
    levelPillSquish.value = levelPillSquish.value === 'a' ? 'b' : 'a'
  }
})

function cancelSubmitAnimations() {
  if (activeFillAnim && typeof activeFillAnim.cancel === 'function') {
    activeFillAnim.cancel()
  }
  activeFillAnim = null
  if (activeShakeAnim && typeof activeShakeAnim.cancel === 'function') {
    activeShakeAnim.cancel()
  }
  activeShakeAnim = null
}

function scheduleSubmitStatusReset(delayMs = 2000) {
  if (submitStatusTimer !== null) {
    clearTimeout(submitStatusTimer)
  }
  submitStatusTimer = setTimeout(() => {
    submitStatusTimer = null
    if (submitStatus.value === 'success') {
      retractSubmitSuccessFill()
    }
    submitStatus.value = 'none'
  }, delayMs)
}

function triggerSubmitSuccessFill() {
  const origin = consumeLiquidOrigin()
  const btn = submitBtnRef.value
  const fillEl = submitFillRef.value
  const rect = btn ? btn.getBoundingClientRect() : null
  const width = rect && Number.isFinite(rect.width) ? Math.max(0, rect.width) : 0
  const height = rect && Number.isFinite(rect.height) ? Math.max(0, rect.height) : 0

  let ox = width / 2
  let oy = height / 2
  if (origin && rect) {
    const relX = origin.x - (Number.isFinite(rect.left) ? rect.left : 0)
    const relY = origin.y - (Number.isFinite(rect.top) ? rect.top : 0)
    ox = Math.min(width, Math.max(0, relX))
    oy = Math.min(height, Math.max(0, relY))
  }

  ox = Math.round(ox * 100) / 100
  oy = Math.round(oy * 100) / 100
  const radius = Math.max(2, Math.ceil(Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy))) + 2)
  lastSuccessFillOrigin = { ox, oy, radius }

  if (activeFillAnim && typeof activeFillAnim.cancel === 'function') {
    activeFillAnim.cancel()
    activeFillAnim = null
  }

  if (isReducedMotionPreferred() || !fillEl || typeof fillEl.animate !== 'function') {
    return
  }

  activeFillAnim = fillEl.animate(
    [
      { clipPath: `circle(0px at ${ox}px ${oy}px)`, opacity: 0.92 },
      { clipPath: `circle(${radius}px at ${ox}px ${oy}px)`, opacity: 1 }
    ],
    {
      duration: 420,
      easing: toCssBezier(EASE_BLOOM),
      fill: 'forwards'
    }
  )
}

function retractSubmitSuccessFill() {
  const fillEl = submitFillRef.value
  const origin = lastSuccessFillOrigin

  if (activeFillAnim && typeof activeFillAnim.cancel === 'function') {
    activeFillAnim.cancel()
    activeFillAnim = null
  }

  if (isReducedMotionPreferred() || !origin || !fillEl || typeof fillEl.animate !== 'function') {
    return
  }

  const { ox, oy, radius } = origin
  const retractAnim = fillEl.animate(
    [
      { clipPath: `circle(${radius}px at ${ox}px ${oy}px)`, opacity: 1 },
      { clipPath: `circle(0px at ${ox}px ${oy}px)`, opacity: 0 }
    ],
    {
      duration: LIQUID_MS.exit,
      easing: toCssBezier(EASE_LIQUID),
      fill: 'forwards'
    }
  )
  activeFillAnim = retractAnim

  Promise.resolve(retractAnim?.finished)
    .catch(() => {})
    .finally(() => {
      if (activeFillAnim === retractAnim) {
        if (typeof retractAnim.cancel === 'function') {
          retractAnim.cancel()
        }
        activeFillAnim = null
      }
    })
}

function triggerSubmitErrorShake() {
  clearLiquidOrigin()
  if (isReducedMotionPreferred()) return
  const btn = submitBtnRef.value
  if (!btn || typeof btn.animate !== 'function') return

  if (activeShakeAnim && typeof activeShakeAnim.cancel === 'function') {
    activeShakeAnim.cancel()
  }

  activeShakeAnim = btn.animate(
    [
      { transform: 'translateX(0px)' },
      { transform: 'translateX(-6px)' },
      { transform: 'translateX(6px)' },
      { transform: 'translateX(-4px)' },
      { transform: 'translateX(4px)' },
      { transform: 'translateX(0px)' }
    ],
    {
      duration: 360,
      easing: toCssBezier(EASE_OUT)
    }
  )
}

onBeforeUnmount(() => {
  activeSwitchToken++
  cancelScoutAnimations()
  if (submitStatusTimer !== null) {
    clearTimeout(submitStatusTimer)
    submitStatusTimer = null
  }
  cancelSubmitAnimations()
})

// 1. 移动端打分期间常亮保活，防止意外息屏导致记分中断
useScreenWakeLock()

// 2. 表单草稿自动保存与息屏杀后台恢复机制
const {
  draftKey,
  isDraftRestored,
  saveDraft,
  restoreDraft,
  clearDraft
} = useScoutingDraft({
  getEventId: () => props.eventId,
  getEditRecord: () => props.editRecord,
  getAssignedTask: () => props.assignedTask,
  submitting,
  scoutMode,
  allianceColor,
  matchNumber,
  currentTournamentLevel,
  matchSeries,
  teamsData
})

// 3. Cycle 记分与球数控制逻辑
const {
  bump,
  getBumpClass,
  clearBump,
  activeCycleTap,
  syncAutoBalls,
  isCycleTapping,
  getLastCycleBalls,
  addCycle,
  setLastCycleBalls,
  undoLastCycle,
  incrementCycle,
  decrementCycle,
  getCycleBallsTotal,
  getAvgBallsPerCycle,
  incrementAutoBalls,
  decrementAutoBalls,
  setAutoBalls,
  calcTeamTotal
} = useScoutingFormCycles()

watch(scoutMode, (mode) => {
  if (mode === 'alliance' && teamsData.value.length === 1) {
    teamsData.value.push(createEmptyTeam())
  }
})

watch(() => props.editRecord, (rec: ScoutingRecord | null | undefined) => {
  if (rec) {
    clearAssemblyAnims()
    assemblyStage.value = 2
    if (scoutMode.value !== 'single') {
      previousScoutMode.value = scoutMode.value
      scoutMode.value = 'single'
    }
    let raw: Partial<ScoutingFormData> = {}
    try {
      raw = JSON.parse(rec.rawData) as Partial<ScoutingFormData>
    } catch {
      // Fallback to empty if corrupted
    }
    matchNumber.value = String(rec.matchNumber)
    allianceColor.value = raw.allianceColor || 'none'
    currentTournamentLevel.value = normalizeTournamentLevel(raw.tournamentLevel)
    matchSeries.value = String(normalizeMatchSeries(raw.matchSeries ?? (raw as any).series, currentTournamentLevel.value))
    const legacyAutoBalls = (raw.autoPreload ? 1 : 0) + (raw.autoSecondary ? 1 : 0)
    const autoBalls = typeof raw.autoBalls === 'number' ? raw.autoBalls : legacyAutoBalls
    const autoCycles = Array.isArray(raw.autoCycles)
      ? [...raw.autoCycles]
      : (autoBalls > 0 ? [autoBalls] : [])
    const autoMissedCycles = Array.isArray(raw.autoMissedCycles) ? [...raw.autoMissedCycles] : []
    const teleopMissedCycles = Array.isArray(raw.teleopMissedCycles) ? [...raw.teleopMissedCycles] : []
    const parsedEndgame = parseBiobuzzEndgame(raw)
    teamsData.value = [{
      teamNumber: String(rec.teamNumber),
      autoLeave: raw.autoLeave ?? false,
      autoBalls: autoBalls,
      autoCycles: autoCycles,
      autoMissedCycles: autoMissedCycles,
      autoCycleTimestamps: Array.isArray(raw.autoCycleTimestamps) ? [...raw.autoCycleTimestamps] : [],
      autoPark: raw.autoPark ?? false,
      teleopCycles: Array.isArray(raw.teleopCycles) ? [...raw.teleopCycles] : [],
      teleopMissedCycles: teleopMissedCycles,
      teleopCycleTimestamps: Array.isArray(raw.teleopCycleTimestamps) ? [...raw.teleopCycleTimestamps] : [],
      ...parsedEndgame,
      isBroken: raw.isBroken ?? false,
      notes: rec.notes || '',
      customFields: raw.customFields ? { ...raw.customFields } : {}
    }]
  }
}, { immediate: true })

function applyTask(task: { matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number }) {
  clearAssemblyAnims()
  assemblyStage.value = 2
  if (scoutMode.value !== 'single') {
    scoutMode.value = 'single'
  }
  matchNumber.value = String(task.matchNumber)
  allianceColor.value = task.allianceColor
  currentTournamentLevel.value = normalizeTournamentLevel(task.tournamentLevel)
  matchSeries.value = String(normalizeMatchSeries(task.series, currentTournamentLevel.value))
  if (teamsData.value[0]) {
    teamsData.value[0].teamNumber = String(task.teamNumber)
  }
  hapticFeedback(20)
}

watch(
  () => props.assignedTask,
  (task) => {
    if (task) {
      applyTask(task)
    }
  },
  { immediate: true }
)

const nextPendingAssignment = computed(() => {
  if (!props.scoutId) return null
  const myTasks = scheduleStore.myAssignments(props.scoutId)
  for (const t of myTasks) {
    const isDone = isAssignmentCompleted(
      {
        matchNumber: t.matchNumber,
        teamNumber: t.teamNumber,
        tournamentLevel: t.assignment.tournamentLevel,
        series: t.assignment.series
      },
      props.scoutId,
      recordStore.activeRecords,
      { matchAnyScout: true }
    )
    if (!isDone) {
      const color: 'red' | 'blue' = t.station.startsWith('red') ? 'red' : 'blue'
      return {
        matchNumber: t.matchNumber,
        teamNumber: t.teamNumber,
        allianceColor: color,
        station: t.station,
        tournamentLevel: t.assignment.tournamentLevel,
        series: t.assignment.series || 0
      }
    }
  }
  return null
})

const isFormValid = computed(() => {
  const isMatchValid = /^\d{1,8}$/.test(matchNumber.value) && parseInt(matchNumber.value) > 0
  const activeTeams = scoutMode.value === 'single' ? teamsData.value.slice(0, 1) : teamsData.value
  const areTeamsValid = activeTeams.every(t => /^\d{1,8}$/.test(t.teamNumber) && parseInt(t.teamNumber) > 0)
  const isColorValid = allianceColor.value !== 'none'
  const isUnique = new Set(activeTeams.map(t => t.teamNumber)).size === activeTeams.length
  return isMatchValid && areTeamsValid && isColorValid && isUnique
})

function isInvalidFormat(val: string) {
  if (!val) return false
  return !/^\d{1,8}$/.test(val)
}

async function handleSubmit() {
  if (submitting.value) return
  if (!isFormValid.value) {
    hapticWarning()
    submitStatus.value = 'error'
    submitErrorMsg.value = t('scouting.invalid_input_hint')
    triggerSubmitErrorShake()
    scheduleSubmitStatusReset(2000)
    return
  }

  const activeTeams = scoutMode.value === 'single' ? teamsData.value.slice(0, 1) : teamsData.value

  for (const team of activeTeams) {
    const matchNum = parseInt(matchNumber.value)
    const teamNum = parseInt(team.teamNumber)
    const curLevel = normalizeTournamentLevel(currentTournamentLevel.value)
    const curSeries = normalizeMatchSeries(matchSeries.value, curLevel)
    const isEditingOriginalMatchAndTeam =
      props.editRecord &&
      props.editRecord.matchNumber === matchNum &&
      props.editRecord.teamNumber === teamNum &&
      getRecordTournamentLevel(props.editRecord) === curLevel &&
      getRecordMatchSeries(props.editRecord) === curSeries

    if (!isEditingOriginalMatchAndTeam) {
      // Why: validate against the edited record's owner (not props.scoutId) so a Host editing
      // another scout's record checks duplicate collisions under that author's ID.
      const targetScoutId = props.editRecord ? (props.editRecord.scoutId || props.scoutId) : props.scoutId
      const existing = recordStore.activeRecords.find(r => {
        if (r.matchNumber !== matchNum || r.teamNumber !== teamNum || r.scoutId !== targetScoutId) return false
        if (props.editRecord && r.id === props.editRecord.id) return false
        return getRecordTournamentLevel(r) === curLevel && getRecordMatchSeries(r) === curSeries
      })
      if (existing) {
        hapticWarning()
        submitStatus.value = 'error'
        submitErrorMsg.value = t('toast.conflict_error', { match: matchNum, team: teamNum })
        triggerSubmitErrorShake()
        scheduleSubmitStatusReset(4000)
        return
      }
    }
  }

  submitting.value = true
  submitStatus.value = 'none'

  try {
    const records: ScoutingRecord[] = activeTeams.map(team => {
      const auto = (team.autoLeave ? 3 : 0) +
                   ((team.autoBalls || 0) * 3) +
                   (team.autoPark ? 5 : 0)
      const totalBalls = getCycleBallsTotal(team)
      const teleop = totalBalls * 2
      const parsedEndgame = parseBiobuzzEndgame(team)
      const endgame = calcBiobuzzEndgameScore(parsedEndgame)
      const total = auto + teleop + endgame
      const autoTimestamps = Array.isArray(team.autoCycleTimestamps)
        ? [...team.autoCycleTimestamps]
        : []
      const autoCycleTimeSec = calcMatchAutoCycleTime(team.autoCycles, autoTimestamps)
      const teleopTimestamps = Array.isArray(team.teleopCycleTimestamps)
        ? [...team.teleopCycleTimestamps]
        : []
      const predictCycleTimeSec = calcMatchPredictCycleTime(team.teleopCycles, teleopTimestamps)

      const normLevel = normalizeTournamentLevel(currentTournamentLevel.value)
      const normSeries = normalizeMatchSeries(matchSeries.value, normLevel)
      const formData: ScoutingFormData = {
        matchNumber: parseInt(matchNumber.value),
        tournamentLevel: normLevel,
        ...(normSeries > 0 ? { matchSeries: normSeries } : {}),
        teamNumber: parseInt(team.teamNumber),
        allianceColor: allianceColor.value,
        isBroken: team.isBroken,
        autoLeave: team.autoLeave,
        autoBalls: team.autoBalls || 0,
        autoCycles: [...team.autoCycles],
        autoMissedCycles: [...team.autoMissedCycles],
        autoCycleTimestamps: autoTimestamps,
        autoCycleTimeSec,
        autoPreload: (team.autoBalls || 0) > 0,
        autoPark: team.autoPark,
        teleopCycles: [...team.teleopCycles],
        teleopMissedCycles: [...team.teleopMissedCycles],
        teleopCycleTimestamps: teleopTimestamps,
        predictCycleTimeSec,
        flowerNectars: parsedEndgame.flowerNectars,
        flowerBottomBonusCount: parsedEndgame.flowerBottomBonusCount,
        flowerPollens: parsedEndgame.flowerPollens,
        gardenBalls: parsedEndgame.gardenBalls,
        flowerDescore: parsedEndgame.flowerDescore,
        g410EarlyFlowerFoul: parsedEndgame.g410EarlyFlowerFoul,
        flowerPlaced: parsedEndgame.flowerPlaced,
        flowerBottomBonus: parsedEndgame.flowerBottomBonus,
        teleopPark: parsedEndgame.teleopPark,
        customFields: { ...team.customFields }
      }

      return {
        id: props.editRecord ? props.editRecord.id : (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
        eventId: props.eventId,
        scoutId: props.editRecord ? (props.editRecord.scoutId || props.scoutId) : props.scoutId,
        scoutName: props.editRecord ? (props.editRecord.scoutName || props.scoutName) : props.scoutName,
        matchNumber: parseInt(matchNumber.value),
        teamNumber: parseInt(team.teamNumber),
        autoScore: auto,
        teleopScore: teleop,
        endgameScore: endgame,
        totalScore: total,
        notes: team.notes,
        rawData: JSON.stringify(formData),
        syncStatus: 'PENDING',
        createdAt: props.editRecord ? props.editRecord.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isBroken: team.isBroken,
        version: props.editRecord ? (props.editRecord.version || 0) : 0
      }
    })

    if (records.length === 1) {
      emit('submit', records[0]!)
    } else {
      emit('submit', records)
    }

    submitStatus.value = 'success'
    hapticSuccess()
    triggerSubmitSuccessFill()
    clearDraft()
    if (!props.editRecord) {
      matchNumber.value = String(parseInt(matchNumber.value) + 1)
    }
    // reset teams
    if (props.editRecord && previousScoutMode.value === 'alliance') {
      scoutMode.value = 'alliance'
      teamsData.value = [createEmptyTeam(), createEmptyTeam()]
    } else {
      teamsData.value = teamsData.value.map(() => createEmptyTeam())
    }
    if (!props.editRecord) {
      allianceColor.value = 'none'
    }

    if (props.editRecord) {
      emit('cancelEdit')
    }

  } catch (err) {
    hapticWarning()
    submitStatus.value = 'error'
    const { message } = formatUserFriendlyError(err, t('scouting.submit_failed') || '提交失败，请重试')
    submitErrorMsg.value = message
    triggerSubmitErrorShake()
  } finally {
    submitting.value = false
    if (submitStatus.value !== 'none') {
      scheduleSubmitStatusReset(2000)
    }
  }
}

const allianceFlowerCapWarning = computed(() => {
  if (scoutMode.value !== 'alliance' || teamsData.value.length < 2) return false
  const t1 = teamsData.value[0]!
  const t2 = teamsData.value[1]!
  return (t1.flowerNectars + t2.flowerNectars > 8) ||
         (t1.flowerBottomBonusCount + t2.flowerBottomBonusCount > 4)
})

const wrapperClass = computed(() => {
  return [
    'scouting-wrapper',
    `color-${allianceColor.value}`,
    `status-${submitStatus.value}`,
    scoutMode.value === 'alliance' ? 'alliance-mode' : ''
  ]
})
</script>

<template>
  <div ref="wrapperRef" :class="wrapperClass">
    <form class="scouting-form" @submit.prevent="handleSubmit">
      
      <!-- Draft Restored Banner -->
      <MotionPresence>
        <motion.div
          v-if="isDraftRestored"
          key="draft-restored-banner"
          class="assigned-task-banner draft-restored-banner"
          v-bind="INLINE_REVEAL"
        >
          <div class="task-info">
            <span class="material-icons task-icon">restore_page</span>
            <span>{{ t('scouting.draft_restored') }}</span>
          </div>
          <button type="button" class="btn-load-task" @click="clearDraft">
            <span class="material-icons">close</span>
            <span>{{ t('common.dismiss') }}</span>
          </button>
        </motion.div>
      </MotionPresence>

      <!-- Assigned Task Banner -->
      <MotionPresence>
        <motion.div
          v-if="nextPendingAssignment"
          key="assigned-task-banner"
          class="assigned-task-banner"
          v-bind="INLINE_REVEAL"
        >
          <div class="task-info">
            <span class="material-icons task-icon">assignment_ind</span>
            <span>{{ t('schedule.assigned_task_hint', { match: nextPendingAssignment.matchNumber, team: nextPendingAssignment.teamNumber, alliance: nextPendingAssignment.allianceColor === 'red' ? t('scouting.red') : t('scouting.blue') }) }}</span>
          </div>
          <button type="button" class="btn-load-task" @click="applyTask(nextPendingAssignment)">
            <span class="material-icons">download_done</span>
            <span>{{ t('schedule.btn_load_task') }}</span>
          </button>
        </motion.div>
      </MotionPresence>

      <!-- Top Settings (Mode & Color) & Shared Match Info -->
      <div class="scout-top-controls" :ref="(el) => setAssemblyRef('top-controls', el)">
        <LayoutGroup id="scouting-form-controls">
          <section class="form-section settings-section">
            <div class="setting-group">
              <span>{{ t('scouting.mode') }}</span>
              <div class="segmented-control mode-segmented-control">
                <span
                  class="seg-active-bg mode-pill-slider"
                  :class="[
                    { 'is-alliance': scoutMode === 'alliance' },
                    modePillSquish !== 'none' ? `is-squishing-${modePillSquish}` : ''
                  ]"
                  aria-hidden="true"
                  @animationend="modePillSquish = 'none'"
                />
                <button type="button" :class="{ active: scoutMode === 'single' }" :disabled="!!editRecord" @click="switchScoutMode('single')">
                  <span class="seg-label">{{ t('scouting.single_team') }}</span>
                </button>
                <button type="button" :class="{ active: scoutMode === 'alliance' }" :disabled="!!editRecord" @click="switchScoutMode('alliance')">
                  <span class="seg-label">{{ t('scouting.alliance') }}</span>
                </button>
              </div>
            </div>
            <div class="setting-group">
              <span>{{ t('scouting.alliance_color') }}</span>
              <div class="spdt-switch" :class="'pos-' + allianceColor">
                <div
                  class="spdt-thumb"
                  :class="spdtStretchDir !== 'none' ? `stretch-${spdtStretchDir}` : ''"
                  v-show="allianceColor !== 'none'"
                  @animationend="spdtStretchDir = 'none'"
                ></div>
                <div class="spdt-labels">
                  <span @click="allianceColor = 'red'; hapticSelection()" :class="{ active: allianceColor === 'red' }">{{ t('scouting.red') }}</span>
                  <span @click="allianceColor = 'blue'; hapticSelection()" :class="{ active: allianceColor === 'blue' }">{{ t('scouting.blue') }}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- Match Info (Shared) -->
          <section class="form-section">
            <h3><span class="material-icons">push_pin</span> {{ t('scouting.match_info') }}</h3>
            <div class="field-row" style="display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap;">
              <label class="field" style="flex: 1; min-width: 140px;">
                <span>{{ t('scouting.match_number') }}</span>
                <input v-model="matchNumber" type="text" inputmode="numeric" placeholder="1-999" class="numeric-input" :class="{ 'invalid-field': isInvalidFormat(matchNumber) }" />
              </label>
              <div class="setting-group" style="margin-bottom: 2px;">
                <span style="font-size: 12px; color: var(--muted-foreground); margin-right: 8px;">{{ t('wizard.tournament_level') }}</span>
                <div class="segmented-control">
                  <button type="button" :class="{ active: currentTournamentLevel === 'QUALIFICATION' }" @click="currentTournamentLevel = 'QUALIFICATION'; matchSeries = '0'; hapticSelection()">
                    <motion.span
                      v-if="currentTournamentLevel === 'QUALIFICATION'"
                      layout-id="scouting-level-pill"
                      :transition="SPRING_LIQUID"
                      class="seg-active-bg"
                      :class="levelPillSquish !== 'none' ? `is-squishing-${levelPillSquish}` : ''"
                      @animationend="levelPillSquish = 'none'"
                      aria-hidden="true"
                    />
                    <span class="seg-label">{{ t('wizard.level_qual') }}</span>
                  </button>
                  <button type="button" :class="{ active: currentTournamentLevel === 'PLAYOFF' }" @click="currentTournamentLevel = 'PLAYOFF'; hapticSelection()">
                    <motion.span
                      v-if="currentTournamentLevel === 'PLAYOFF'"
                      layout-id="scouting-level-pill"
                      :transition="SPRING_LIQUID"
                      class="seg-active-bg is-playoff"
                      :class="levelPillSquish !== 'none' ? `is-squishing-${levelPillSquish}` : ''"
                      @animationend="levelPillSquish = 'none'"
                      aria-hidden="true"
                    />
                    <span class="seg-label">{{ t('wizard.level_playoff') }}</span>
                  </button>
                </div>
              </div>
              <MotionCollapse axis="horizontal" :open="currentTournamentLevel === 'PLAYOFF'">
                <label class="field" style="width: 110px; flex-shrink: 0;">
                  <span>{{ t('scouting.match_series') }}</span>
                  <input v-model="matchSeries" type="number" min="0" inputmode="numeric" placeholder="0" class="numeric-input" />
                </label>
              </MotionCollapse>
            </div>
          </section>
        </LayoutGroup>
      </div>

      <div class="teams-grid" :class="{ 'alliance-grid': scoutMode === 'alliance' }">
        <div
          v-for="(team, index) in (scoutMode === 'single' ? teamsData.slice(0, 1) : teamsData)"
          :key="index"
          :ref="(el) => setTeamColRef(index, el)"
          class="team-column"
        >
          <section class="form-section phase-team-info" :ref="(el) => setAssemblyRef(`team-info-${index}`, el)">
            <div class="field-row">
              <label class="field">
                <div class="team-field-head">
                  <div class="team-field-title-group">
                    <MotionPresence>
                      <motion.span
                        v-if="scoutMode === 'alliance'"
                        key="slot-badge"
                        class="team-slot-badge"
                        style="transform-origin: left center"
                        :initial="{ opacity: 0, scale: 0.9, x: -6 }"
                        :animate="{ opacity: 1, scale: 1, x: 0 }"
                        :exit="{ opacity: 0, scale: 0.9, transition: { duration: 0.22, ease: EASE_LIQUID } }"
                        :transition="SPRING_LIQUID"
                      >
                          {{ index === 0 ? t('scouting.team_1') : t('scouting.team_2') }}<template v-if="team.teamNumber"> · #{{ team.teamNumber }}</template>
                        </motion.span>
                      </MotionPresence>
                      <span>{{ t('scouting.team_number') }}</span>
                    </div>
                    <PitStatusIndicator v-if="parseInt(team.teamNumber) > 0" :team-number="parseInt(team.teamNumber)" :show-label="true" />
                  </div>
                  <input v-model="team.teamNumber" type="text" inputmode="numeric" placeholder="e.g. 12345" class="numeric-input" :class="{ 'invalid-field': isInvalidFormat(team.teamNumber) }" />
                  <MotionCollapse :open="Boolean(getPitSummary(team.teamNumber))">
                    <div class="pit-quick-hint" style="font-size: 11px; color: var(--status-info); margin-top: 4px; display: flex; flex-direction: column; gap: 3px;">
                      <div style="display: inline-flex; align-items: center; gap: 4px;">
                        <span class="material-icons" style="font-size: 13px;">lightbulb</span>
                        <span>{{ t('pit_scout.quick_summary_v2', { drivetrain: formatDrivetrain(getPitSummary(team.teamNumber)?.drivetrain), ball: formatBallCompat(getPitSummary(team.teamNumber)?.ballCompatibility), auto: getPitSummary(team.teamNumber)?.autoScore ?? 0, teleop: getPitSummary(team.teamNumber)?.teleopCycles ?? 0, endgame: getPitSummary(team.teamNumber)?.claimedEndgameScore ?? 0 }) }}</span>
                      </div>
                      <div v-if="getPitSummary(team.teamNumber)?.chassisSize || getPitSummary(team.teamNumber)?.flowerMechanism" class="pit-spec-chips">
                        <span v-if="getPitSummary(team.teamNumber)?.chassisSize" class="pit-spec-chip">
                          {{ t('pit_scout.detail_card.spec_chassis_size', { val: formatChassisSize(getPitSummary(team.teamNumber)?.chassisSize) }) }}
                        </span>
                        <span v-if="getPitSummary(team.teamNumber)?.flowerMechanism" class="pit-spec-chip">
                          {{ t('pit_scout.detail_card.spec_flower', { val: formatFlowerMech(getPitSummary(team.teamNumber)?.flowerMechanism) }) }}
                        </span>
                      </div>
                    </div>
                  </MotionCollapse>
                  <MotionCollapse :open="recordStore.bannedTeams.includes(parseInt(team.teamNumber))">
                    <span class="banned-warning">
                      <span class="material-icons" style="font-size: 14px; vertical-align: middle;">warning</span> 
                      {{ t('scouting.banned_warning') }}
                    </span>
                  </MotionCollapse>
                </label>
              </div>

              <!-- Team Tags Directly on Scouting Form -->
              <MotionCollapse :open="parseInt(team.teamNumber) > 0">
                <div class="team-tags-section">
                  <div class="team-tags-header">
                    <span class="material-icons" style="font-size: 15px;">label</span>
                    <span>{{ t('scouting.team_tags') }} (#{{ team.teamNumber }})</span>
                  </div>
                  <TagPicker
                    :event-id="props.eventId"
                    :team-number="parseInt(team.teamNumber)"
                  />
                </div>
              </MotionCollapse>
            </section>

          <!-- Autonomous -->
          <section v-if="assemblyStage >= 1" class="form-section phase-section phase-auto" :ref="(el) => setAssemblyRef(`auto-${index}`, el)">
              <PhaseCycleTracker
                phase="auto"
                :title="t('scouting.autonomous')"
                icon="smart_toy"
                :rate-text="t('scouting.auto_balls_rate')"
                v-model="team.autoCycles"
                v-model:missed-value="team.autoMissedCycles"
                v-model:timestamps-value="team.autoCycleTimestamps"
                @change="syncAutoBalls(team)"
              />

              <MotionCollapse :open="team.autoCycles.length > 0">
                <div class="teleop-predict-bar">
                  <span class="predict-label">
                    <span class="material-icons" style="font-size: 14px;">speed</span>
                    {{ t('scouting.auto_cycle_time') }}:
                  </span>
                  <span
                    class="predict-val"
                    :class="{ 'is-insufficient': getTeamAutoCycleTime(team) === null }"
                  >
                    {{
                      getTeamAutoCycleTime(team) !== null
                        ? t('scouting.predict_cycle_value', { sec: getTeamAutoCycleTime(team) })
                        : t('scouting.auto_cycle_insufficient')
                    }}
                  </span>
                </div>
              </MotionCollapse>

            <!-- Auto Toggles (Leave & Park) -->
            <div class="biobuzz-toggles-grid" style="margin-top: 12px;">
              <label class="toggle-card" :class="{ 'is-active': team.autoLeave }">
                <input v-model="team.autoLeave" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon">{{ team.autoLeave ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title">{{ t('scouting.auto_leave') }}</span>
                </div>
              </label>

              <label class="toggle-card" :class="{ 'is-active': team.autoPark }">
                <input v-model="team.autoPark" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon">{{ team.autoPark ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title">{{ t('scouting.auto_park') }}</span>
                </div>
              </label>
            </div>

            <!-- Custom Fields (Auto) -->
            <DynamicFieldsRenderer
              :definitions="autoCustomFields"
              :all-definitions="activeMatchFields"
              :formula-context="teamFormulaContexts[index]"
              v-model="team.customFields"
            />
          </section>

          <!-- TeleOp (Cycle Tracker) -->
          <section v-if="assemblyStage >= 1" class="form-section phase-section phase-teleop" :ref="(el) => setAssemblyRef(`teleop-${index}`, el)">
            <PhaseCycleTracker
              phase="teleop"
              :title="t('scouting.teleop')"
              icon="sports_esports"
              :rate-text="'+2 ' + t('scouting.unit_balls')"
              v-model="team.teleopCycles"
              v-model:missed-value="team.teleopMissedCycles"
              v-model:timestamps-value="team.teleopCycleTimestamps"
            />

            <MotionCollapse :open="team.teleopCycles.length > 0">
              <div class="teleop-predict-bar">
                <span class="predict-label">
                  <span class="material-icons" style="font-size: 14px;">speed</span>
                  {{ t('scouting.predict_cycle_time') }}:
                </span>
                <span
                  class="predict-val"
                  :class="{ 'is-insufficient': getTeamPredictCycleTime(team) === null }"
                >
                  {{
                    getTeamPredictCycleTime(team) !== null
                      ? t('scouting.predict_cycle_value', { sec: getTeamPredictCycleTime(team) })
                      : t('scouting.predict_cycle_insufficient')
                  }}
                </span>
              </div>
            </MotionCollapse>

            <!-- Custom Fields (TeleOp) -->
            <DynamicFieldsRenderer
              :definitions="teleopCustomFields"
              :all-definitions="activeMatchFields"
              :formula-context="teamFormulaContexts[index]"
              v-model="team.customFields"
            />
          </section>

          <!-- Endgame -->
          <section v-if="assemblyStage >= 2" class="form-section phase-section phase-endgame" :ref="(el) => setAssemblyRef(`endgame-${index}`, el)">
            <h3 class="phase-title"><span class="material-icons phase-title-icon">flag</span> {{ t('scouting.endgame') }}</h3>
            <p class="endgame-subtitle">{{ t('scouting.endgame_sub') }}</p>

            <MotionCollapse :open="Boolean(allianceFlowerCapWarning)">
              <div class="endgame-warn-banner">
                <span class="material-icons" style="font-size: 16px;">warning_amber</span>
                <span>{{ t('scouting.flower_alliance_cap_warning') }}</span>
              </div>
            </MotionCollapse>

            <div class="biobuzz-endgame-steppers">
              <!-- Flower Nectars (0..8, +2/ball) -->
              <div class="endgame-stepper-card">
                <div class="endgame-stepper-head">
                  <span class="endgame-stepper-title">{{ t('scouting.flower_nectars') }}</span>
                  <span class="endgame-stepper-rate">{{ t('scouting.flower_nectars_rate') }}</span>
                </div>
                <div class="counter-controls">
                  <button type="button" class="counter-btn" :disabled="team.flowerNectars <= 0" @click="adjustEndgameField(team, 'flowerNectars', -1)">-</button>
                  <span class="counter-val">{{ team.flowerNectars }}</span>
                  <button type="button" class="counter-btn" :disabled="team.flowerNectars >= 8" @click="adjustEndgameField(team, 'flowerNectars', 1)">+</button>
                </div>
                <div class="quick-ball-chips">
                  <button
                    v-for="chip in [0, 1, 2, 4, 8]"
                    :key="chip"
                    type="button"
                    class="quick-ball-btn"
                    :class="{ 'is-selected': team.flowerNectars === chip }"
                    @click="setEndgameField(team, 'flowerNectars', chip)"
                  >{{ chip }}</button>
                </div>
              </div>

              <!-- Bottom Nectar Bonus Count (0..4, <= flowerNectars, +5/flower) -->
              <div class="endgame-stepper-card">
                <div class="endgame-stepper-head">
                  <span class="endgame-stepper-title">{{ t('scouting.flower_bottom_bonus_count') }}</span>
                  <span class="endgame-stepper-rate">{{ t('scouting.flower_bottom_bonus_rate') }}</span>
                </div>
                <div class="counter-controls">
                  <button type="button" class="counter-btn" :disabled="team.flowerBottomBonusCount <= 0" @click="adjustEndgameField(team, 'flowerBottomBonusCount', -1)">-</button>
                  <span class="counter-val">{{ team.flowerBottomBonusCount }}</span>
                  <button type="button" class="counter-btn" :disabled="team.flowerBottomBonusCount >= Math.min(4, team.flowerNectars)" @click="adjustEndgameField(team, 'flowerBottomBonusCount', 1)">+</button>
                </div>
                <div class="quick-ball-chips">
                  <button
                    v-for="chip in [0, 1, 2, 4]"
                    :key="chip"
                    type="button"
                    class="quick-ball-btn"
                    :class="{ 'is-selected': team.flowerBottomBonusCount === chip }"
                    :disabled="chip > team.flowerNectars"
                    @click="setEndgameField(team, 'flowerBottomBonusCount', chip)"
                  >{{ chip }}</button>
                </div>
              </div>

              <!-- Flower Pollens (0..12, +2/ball) -->
              <div class="endgame-stepper-card">
                <div class="endgame-stepper-head">
                  <span class="endgame-stepper-title">{{ t('scouting.flower_pollens') }}</span>
                  <span class="endgame-stepper-rate">{{ t('scouting.flower_pollens_rate') }}</span>
                </div>
                <div class="counter-controls">
                  <button type="button" class="counter-btn" :disabled="team.flowerPollens <= 0" @click="adjustEndgameField(team, 'flowerPollens', -1)">-</button>
                  <span class="counter-val">{{ team.flowerPollens }}</span>
                  <button type="button" class="counter-btn" :disabled="team.flowerPollens >= 12" @click="adjustEndgameField(team, 'flowerPollens', 1)">+</button>
                </div>
                <div class="quick-ball-chips">
                  <button
                    v-for="chip in [0, 2, 4, 6, 8]"
                    :key="chip"
                    type="button"
                    class="quick-ball-btn"
                    :class="{ 'is-selected': team.flowerPollens === chip }"
                    @click="setEndgameField(team, 'flowerPollens', chip)"
                  >{{ chip }}</button>
                </div>
                <div v-if="team.flowerPollens > 0 && team.flowerNectars === 0" class="endgame-hint-banner">
                  <span class="material-icons" style="font-size: 14px;">info</span>
                  <span>{{ t('scouting.flower_pollen_unowned_hint') }}</span>
                </div>
              </div>

              <!-- Garden Balls (0..12, +1/ball) -->
              <div class="endgame-stepper-card">
                <div class="endgame-stepper-head">
                  <span class="endgame-stepper-title">{{ t('scouting.garden_balls') }}</span>
                  <span class="endgame-stepper-rate">{{ t('scouting.garden_balls_rate') }}</span>
                </div>
                <div class="counter-controls">
                  <button type="button" class="counter-btn" :disabled="team.gardenBalls <= 0" @click="adjustEndgameField(team, 'gardenBalls', -1)">-</button>
                  <span class="counter-val">{{ team.gardenBalls }}</span>
                  <button type="button" class="counter-btn" :disabled="team.gardenBalls >= 12" @click="adjustEndgameField(team, 'gardenBalls', 1)">+</button>
                </div>
                <div class="quick-ball-chips">
                  <button
                    v-for="chip in [0, 2, 4, 6]"
                    :key="chip"
                    type="button"
                    class="quick-ball-btn"
                    :class="{ 'is-selected': team.gardenBalls === chip }"
                    @click="setEndgameField(team, 'gardenBalls', chip)"
                  >{{ chip }}</button>
                </div>
              </div>
            </div>

            <div class="biobuzz-toggles-grid" style="margin-top: 12px;">
              <label class="toggle-card" :class="{ 'is-active': team.teleopPark }">
                <input v-model="team.teleopPark" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon">{{ team.teleopPark ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title">{{ t('scouting.teleop_park') }}</span>
                </div>
              </label>

              <label class="toggle-card" :class="{ 'is-active': team.flowerDescore }">
                <input v-model="team.flowerDescore" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon">{{ team.flowerDescore ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title">{{ t('scouting.flower_descore') }}</span>
                  <span class="toggle-sub">{{ t('scouting.flower_descore_desc') }}</span>
                </div>
              </label>

              <label class="toggle-card is-g410-card" :class="{ 'is-active': team.g410EarlyFlowerFoul }">
                <input v-model="team.g410EarlyFlowerFoul" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon">{{ team.g410EarlyFlowerFoul ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title">{{ t('scouting.g410_early_flower_foul') }}</span>
                  <span class="toggle-sub">{{ t('scouting.g410_early_flower_foul_desc') }}</span>
                </div>
              </label>

              <label class="toggle-card is-broken-card" :class="{ 'is-active': team.isBroken }">
                <input v-model="team.isBroken" type="checkbox" @change="hapticSelection" />
                <span class="material-icons check-icon" style="color: var(--status-error);">{{ team.isBroken ? 'check_box' : 'check_box_outline_blank' }}</span>
                <div class="toggle-info">
                  <span class="toggle-title" style="color: var(--status-error); font-weight: bold;">{{ t('scouting.is_broken') }}</span>
                </div>
              </label>
            </div>

            <!-- Custom Fields (Endgame) -->
            <DynamicFieldsRenderer
              :definitions="endgameCustomFields"
              :all-definitions="activeMatchFields"
              :formula-context="teamFormulaContexts[index]"
              v-model="team.customFields"
            />
            
            <div class="field" style="margin-top: 16px;">
              <span>{{ t('scouting.notes') }}</span>
              <textarea 
                v-model="team.notes" 
                class="notes-input" 
                :placeholder="t('scouting.notes_placeholder')"
                rows="2"
              ></textarea>
            </div>

            <!-- Custom Fields (Overall) -->
            <DynamicFieldsRenderer
              :definitions="overallCustomFields"
              :all-definitions="activeMatchFields"
              :formula-context="teamFormulaContexts[index]"
              v-model="team.customFields"
            />
          </section>
          
          <div v-if="assemblyStage >= 2" class="total-score-inline">
            <span class="total-label">{{ t('scouting.total_score') }}</span>
            <span class="total-value">{{ calcTeamTotal(team) }}</span>
          </div>
        </div>
      </div>

      <!-- Submit area -->
      <div v-if="assemblyStage >= 2" class="submit-area" :ref="(el) => setAssemblyRef('submit-area', el)">
        <MotionPresence mode="popLayout">
          <motion.div v-if="submitStatus === 'success'" key="submit-success" class="submit-status-msg" v-bind="INLINE_REVEAL">
            <span class="material-icons">check_circle</span> {{ t('scouting.submitted') }}
          </motion.div>
          <motion.div v-else-if="submitStatus === 'error'" key="submit-error" class="submit-status-msg error" v-bind="INLINE_REVEAL">
            <span class="material-icons">error</span> {{ submitErrorMsg || t('scouting.submit_failed') }}
          </motion.div>
          <div v-else key="submit-empty"></div>
        </MotionPresence>

        <div style="display: flex; gap: 12px;">
          <button v-if="editRecord" type="button" class="btn-cancel" @click="$emit('cancelEdit')">
            <span class="material-icons">close</span> Cancel
          </button>

          <button
            ref="submitBtnRef"
            type="submit"
            :disabled="submitting"
            class="btn-submit"
            :class="{
              'btn-edit-mode': !!editRecord,
              'is-submit-success': submitStatus === 'success',
              'is-submit-error': submitStatus === 'error'
            }"
          >
            <span
              ref="submitFillRef"
              class="btn-submit-liquid-fill"
              aria-hidden="true"
            ></span>
            <span class="btn-submit-content">
              <MotionPresence mode="wait" :initial="false">
                <motion.span
                  v-if="!submitting"
                  :key="submitStatus === 'success' ? 'check' : (editRecord ? 'edit' : 'cloud_upload')"
                  class="material-icons"
                  v-bind="ICON_SWAP"
                >
                  {{ submitStatus === 'success' ? 'check' : (editRecord ? 'edit' : 'cloud_upload') }}
                </motion.span>
              </MotionPresence>
              <template v-if="editRecord">
                {{ submitting ? t('scouting.saving') : t('history.btn_save') }}
              </template>
              <template v-else>
                {{ submitting ? t('scouting.saving') : t('scouting.submit') }}
              </template>
            </span>
          </button>
        </div>
      </div>
    </form>
  </div>
</template>

<style scoped>
.pit-spec-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pit-spec-chip {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  color: var(--status-info);
}

.teleop-predict-bar {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--surface-recessed);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}

.predict-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted-foreground);
}

.predict-val {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--status-info);
}

.predict-val.is-insufficient {
  font-family: var(--font-sans);
  font-weight: 500;
  color: var(--g-400);
}

.endgame-subtitle {
  margin: -4px 0 12px;
  font-size: 12px;
  color: var(--muted-foreground);
}

.biobuzz-endgame-steppers {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 12px;
}

@media (min-width: 680px) {
  .biobuzz-endgame-steppers {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.endgame-stepper-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  box-sizing: border-box;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--surface-recessed);
  border: 1px solid var(--border-subtle);
}

.endgame-stepper-card .quick-ball-chips {
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  padding: 4px 6px;
  max-width: 100%;
  box-sizing: border-box;
}

.endgame-stepper-card .quick-ball-btn {
  min-width: 38px;
  flex: 1 1 38px;
  height: 38px;
  font-size: 14px;
}

.endgame-stepper-card .quick-ball-btn:disabled {
  opacity: 0.32;
  cursor: not-allowed;
  transform: none;
}

.endgame-stepper-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.endgame-stepper-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}

.endgame-stepper-rate {
  font-size: 11px;
  color: var(--muted-foreground);
}

.endgame-warn-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 10px;
  border-radius: 10px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 12px;
  font-weight: 600;
}

.endgame-hint-banner {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
  font-size: 11px;
  line-height: 1.35;
}

.toggle-sub {
  display: block;
  font-size: 11px;
  color: var(--muted-foreground);
  margin-top: 2px;
}

.is-g410-card .toggle-title {
  color: var(--status-warning);
}

.is-g410-card.is-active {
  border-color: var(--status-warning-border);
  background: var(--status-warning-bg);
}

.is-g410-card.is-active .check-icon {
  color: var(--status-warning);
}
</style>

<style scoped src="./ScoutingForm.css"></style>
