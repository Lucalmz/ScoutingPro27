<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { INLINE_REVEAL, POPOVER_RISE, isReducedMotionPreferred } from '@/utils/motion'
import type { StationType } from '@/types'
import {
  fieldToViewCoords,
  viewToFieldCoords,
  hitTestRobotToken,
  hitTestTopStroke,
  isStrokeHitByEraser,
  formatFieldTileCoord,
  snapToFieldGrid,
  interpolatePointAlongPolyline,
  getStationColor,
  readCssToken,
  toNormalizedHex,
  withAlpha,
  STATION_LIST,
  type WhiteboardPhase,
  type WhiteboardTool,
  type WhiteboardStroke,
  type RobotTokenState,
  type FieldRotation,
  type NormalizedPoint
} from './useTacticalWhiteboard'
import {
  isPathStroke,
  getStrokeStart,
  getStrokeEnd,
  findEndpointSnapTarget,
  findLastChainableStroke,
  buildStrokeChains,
  getStrokeStepBadges,
  evaluateChainAtProgress,
  resolveRobotChainForStation,
  hitTestStrokeEndpointHandle,
  CHAIN_BRIDGE_EPSILON,
  type SnapAnchorTarget,
  type StrokeChain,
  type ChainEvalResult
} from './whiteboardChains'

interface CanvasTheme {
  style: CSSStyleDeclaration | null
  g950: string
  g900: string
  g850: string
  g800: string
  g100: string
  g50: string
  primary: string
  s200: string
  red300: string
  red400: string
  red900: string
  blue300: string
  blue400: string
  blue900: string
  warning: string
  error: string
  shadowBlack: string
  fontSans: string
  fontNumeric: string
}

function resolveCanvasTheme(): CanvasTheme {
  const style =
    typeof document !== 'undefined' && typeof getComputedStyle === 'function'
      ? getComputedStyle(document.documentElement)
      : null
  return {
    style,
    g950: readCssToken('--g-950', 'rgb(7, 9, 10)', style),
    g900: readCssToken('--g-900', 'rgb(11, 14, 16)', style),
    g850: readCssToken('--g-850', 'rgb(16, 20, 23)', style),
    g800: readCssToken('--g-800', 'rgb(21, 26, 30)', style),
    g100: readCssToken('--g-100', 'rgb(230, 235, 238)', style),
    g50: readCssToken('--g-50', 'rgb(246, 248, 249)', style),
    primary: readCssToken('--primary', 'rgb(57, 255, 20)', style),
    s200: readCssToken('--s-200', 'rgb(184, 255, 163)', style),
    red300: readCssToken('--red-300', 'rgb(255, 143, 135)', style),
    red400: readCssToken('--red-400', 'rgb(255, 93, 82)', style),
    red900: readCssToken('--red-900', 'rgb(42, 19, 17)', style),
    blue300: readCssToken('--blue-300', 'rgb(142, 197, 255)', style),
    blue400: readCssToken('--blue-400', 'rgb(79, 163, 255)', style),
    blue900: readCssToken('--blue-900', 'rgb(14, 27, 46)', style),
    warning: readCssToken('--status-warning', 'rgb(247, 181, 59)', style),
    error: readCssToken('--status-error', 'rgb(255, 85, 119)', style),
    shadowBlack: 'rgb(0, 0, 0)',
    fontSans: readCssToken(
      '--font-sans',
      "'Manrope', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
      style
    ),
    fontNumeric: readCssToken(
      '--font-numeric',
      "'Orbitron', 'Manrope', 'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans CJK SC', monospace",
      style
    )
  }
}

const props = defineProps<{
  phase: WhiteboardPhase
  tool: WhiteboardTool
  color: string
  strokeWidth: number
  rotation: FieldRotation
  flipH: boolean
  showGridCoords: boolean
  snapToGrid?: boolean
  autoChainMode?: boolean
  showStepNumbers?: boolean
  activeChainId?: string | null
  selectedStrokeId?: string | null
  strokes: WhiteboardStroke[]
  robots: Record<StationType, RobotTokenState>
  selectedStation: StationType
  highlightedStation: StationType | null
  matchLabel: string
}>()

const emit = defineEmits<{
  (e: 'addStroke', stroke: WhiteboardStroke): void
  (e: 'updateStrokeText', payload: { strokeId: string; text: string }): void
  (e: 'deleteStroke', strokeId: string): void
  (e: 'selectStroke', strokeId: string | null): void
  (e: 'eraseAt', pt: NormalizedPoint): void
  (e: 'beginStrokeDrag', strokeId: string): void
  (e: 'moveStroke', payload: { strokeId: string; dx: number; dy: number }): void
  (e: 'beginEndpointDrag', strokeId: string): void
  (e: 'moveEndpoint', payload: { strokeId: string; which: 'start' | 'end'; x: number; y: number }): void
  (e: 'reverseStroke', strokeId: string): void
  (e: 'unlinkStroke', strokeId: string): void
  (e: 'reorderStroke', payload: { strokeId: string; delta: -1 | 1 }): void
  (e: 'startNewChain'): void
  (e: 'moveRobot', payload: { station: StationType; x: number; y: number }): void
  (e: 'rotateRobot', station: StationType): void
  (e: 'selectStation', station: StationType): void
  (e: 'simulationChange', isPlaying: boolean): void
}>()

const { t } = useI18n()

const containerRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const canvasSize = ref<number>(600)

// 正在绘制中的临时笔画与高级交互状态
const draftPoints = ref<NormalizedPoint[]>([])
const draftChainMeta = ref<{
  chainId: string
  order: number
  linkedFromId: string
  bridgeFrom?: NormalizedPoint
} | null>(null)
const isPointerDown = ref(false)
const draggingStation = ref<StationType | null>(null)
const draggingStrokeId = ref<string | null>(null)
const draggingEndpoint = ref<{ strokeId: string; which: 'start' | 'end' } | null>(null)
const hoveredStrokeId = ref<string | null>(null)
const hoveredEndpointHandle = ref<{ strokeId: string; which: 'start' | 'end' } | null>(null)
const hoverSnapTarget = ref<SnapAnchorTarget | null>(null)
const dragStartViewPt = ref<NormalizedPoint | null>(null)
const lastDragFieldPt = ref<NormalizedPoint | null>(null)
const robotDragMoved = ref(false)
const hoverViewPt = ref<NormalizedPoint | null>(null)
const hoverFieldPt = ref<NormalizedPoint | null>(null)
const activeSnapPt = ref<NormalizedPoint | null>(null)

// 战术轨迹推演回放状态 (0..1)
const isSimulating = ref(false)
const isSimPaused = ref(false)
const simProgress = ref(1)
const simSpeed = ref<0.5 | 1 | 2>(1)
let simRafId: number | null = null
let simLastTickAt = 0

function isPathToolName(tool: WhiteboardTool): tool is 'pen' | 'arrow' | 'dashed-arrow' | 'line' {
  return tool === 'pen' || tool === 'arrow' || tool === 'dashed-arrow' || tool === 'line'
}

const strokeChains = computed<StrokeChain[]>(() => buildStrokeChains(props.strokes))
const strokeStepBadges = computed(() => getStrokeStepBadges(strokeChains.value))

const selectedStroke = computed<WhiteboardStroke | null>(() => {
  if (!props.selectedStrokeId) return null
  return props.strokes.find((s) => s.id === props.selectedStrokeId) ?? null
})

const selectedStrokeBadge = computed(() => {
  if (!selectedStroke.value) return null
  return strokeStepBadges.value.get(selectedStroke.value.id) ?? null
})

const selectedStrokeBarStyle = computed(() => {
  const s = selectedStroke.value
  if (!s || !s.points || s.points.length === 0) return null
  let minVx = 1
  let maxVx = 0
  let minVy = 1
  for (const pt of s.points) {
    const vp = fieldToViewCoords(pt.x, pt.y, props.rotation, props.flipH)
    if (vp.x < minVx) minVx = vp.x
    if (vp.x > maxVx) maxVx = vp.x
    if (vp.y < minVy) minVy = vp.y
  }
  const cx = Math.min(82, Math.max(18, ((minVx + maxVx) / 2) * 100))
  const topPct = minVy > 0.14 ? Math.max(8, minVy * 100 - 4) : Math.min(86, minVy * 100 + 10)
  return {
    left: `${cx}%`,
    top: `${topPct}%`
  }
})

const activeChainTail = computed(() => {
  if (props.autoChainMode === false || !isPathToolName(props.tool)) return null
  return findLastChainableStroke(props.strokes, props.color, props.activeChainId)
})

const hoverTileLabel = computed(() => {
  if (!hoverFieldPt.value) return null
  return formatFieldTileCoord(hoverFieldPt.value.x, hoverFieldPt.value.y)
})

const canvasStatusText = computed(() => {
  if (hoverSnapTarget.value) {
    return t('whiteboard.status_snap_connect')
  }
  if (activeChainTail.value) {
    return t('whiteboard.status_chain_ready', { step: activeChainTail.value.nextOrder })
  }
  if (props.tool === 'text') {
    return t('whiteboard.status_text_hint')
  }
  if (props.tool === 'select') {
    return selectedStroke.value ? t('whiteboard.status_selected_hint') : t('whiteboard.status_select_hint')
  }
  return t('whiteboard.status_dblclick_text')
})

// 声呐脉冲水波纹动效队列
interface CanvasRipple {
  fx: number
  fy: number
  color: string
  bornAt: number
}
const ripples = ref<CanvasRipple[]>([])
let rippleRafId: number | null = null

// 机器人平滑弹簧插值坐标（用于切换阶段/重置机位时的丝滑过渡）
const displayRobotCoords = ref<Record<StationType, { x: number; y: number }>>({
  red1: { x: 0.14, y: 0.30 },
  red2: { x: 0.14, y: 0.70 },
  blue1: { x: 0.86, y: 0.30 },
  blue2: { x: 0.86, y: 0.70 }
})
let robotSpringRafId: number | null = null

function syncDisplayRobotsImmediate() {
  for (const st of STATION_LIST) {
    const r = props.robots[st]
    if (r) {
      displayRobotCoords.value[st] = { x: r.x, y: r.y }
    }
  }
}
syncDisplayRobotsImmediate()

function animateRobotTransition() {
  if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') {
    syncDisplayRobotsImmediate()
    renderCanvas()
    return
  }
  const prefersReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (prefersReduced || draggingStation.value) {
    syncDisplayRobotsImmediate()
    renderCanvas()
    return
  }

  if (robotSpringRafId !== null) cancelAnimationFrame(robotSpringRafId)
  const step = () => {
    let needsMore = false
    for (const st of STATION_LIST) {
      const target = props.robots[st]
      const cur = displayRobotCoords.value[st]
      if (!target || !cur) continue
      const dx = target.x - cur.x
      const dy = target.y - cur.y
      if (Math.hypot(dx, dy) > 0.0015) {
        cur.x += dx * 0.26
        cur.y += dy * 0.26
        needsMore = true
      } else {
        cur.x = target.x
        cur.y = target.y
      }
    }
    renderCanvas()
    if (needsMore) {
      robotSpringRafId = requestAnimationFrame(step)
    } else {
      robotSpringRafId = null
    }
  }
  robotSpringRafId = requestAnimationFrame(step)
}

function spawnRipple(fx: number, fy: number, color = readCssToken('--primary', 'rgb(57, 255, 20)')) {
  if (isReducedMotionPreferred()) return
  ripples.value.push({ fx, fy, color, bornAt: performance.now() })
  if (rippleRafId === null && typeof requestAnimationFrame !== 'undefined') {
    const tickRipples = () => {
      const now = performance.now()
      ripples.value = ripples.value.filter((r) => now - r.bornAt < 650)
      renderCanvas()
      if (ripples.value.length > 0) {
        rippleRafId = requestAnimationFrame(tickRipples)
      } else {
        rippleRafId = null
      }
    }
    rippleRafId = requestAnimationFrame(tickRipples)
  }
}

function getSimulationDurationMs(): number {
  const maxSteps = strokeChains.value.reduce((m, c) => Math.max(m, c.strokes.length), 1)
  return Math.max(2200, maxSteps * 1300) / simSpeed.value
}

function scheduleSimTick() {
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
  }
  if (typeof requestAnimationFrame === 'undefined') {
    simProgress.value = 1
    isSimulating.value = false
    isSimPaused.value = false
    emit('simulationChange', false)
    renderCanvas()
    return
  }

  simLastTickAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const stepSim = (now: number) => {
    if (!isSimulating.value || isSimPaused.value) {
      simRafId = null
      return
    }
    const dt = Math.max(0, now - simLastTickAt)
    simLastTickAt = now
    const dur = getSimulationDurationMs()
    const nextProg = Math.min(1, simProgress.value + dt / dur)
    simProgress.value = nextProg
    renderCanvas()
    if (nextProg < 1 && isSimulating.value && !isSimPaused.value) {
      simRafId = requestAnimationFrame(stepSim)
    } else if (nextProg >= 1) {
      simProgress.value = 1
      isSimulating.value = false
      isSimPaused.value = false
      simRafId = null
      emit('simulationChange', false)
      renderCanvas()
    }
  }
  simRafId = requestAnimationFrame(stepSim)
}

function startSimulation() {
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
  }
  isSimulating.value = true
  isSimPaused.value = false
  simProgress.value = 0
  emit('simulationChange', true)
  scheduleSimTick()
}

function pauseSimulation() {
  if (!isSimulating.value) return
  isSimPaused.value = true
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
    simRafId = null
  }
  renderCanvas()
}

function resumeSimulation() {
  if (!isSimulating.value) {
    startSimulation()
    return
  }
  if (simProgress.value >= 1) {
    simProgress.value = 0
  }
  isSimPaused.value = false
  scheduleSimTick()
}

function togglePauseSimulation() {
  if (!isSimulating.value) {
    startSimulation()
    return
  }
  if (isSimPaused.value) {
    resumeSimulation()
  } else {
    pauseSimulation()
  }
}

function cycleSimSpeed() {
  const order: Array<0.5 | 1 | 2> = [0.5, 1, 2]
  const idx = order.indexOf(simSpeed.value)
  simSpeed.value = order[(idx + 1) % order.length]!
}

function setSimProgress(p: number) {
  if (!isSimulating.value) {
    isSimulating.value = true
    emit('simulationChange', true)
  }
  isSimPaused.value = true
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
    simRafId = null
  }
  simProgress.value = Math.max(0, Math.min(1, p))
  renderCanvas()
}

function stopSimulation() {
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
    simRafId = null
  }
  isSimulating.value = false
  isSimPaused.value = false
  simProgress.value = 1
  emit('simulationChange', false)
  renderCanvas()
}

function toggleSimulation(): boolean {
  if (isSimulating.value) {
    stopSimulation()
    return false
  } else {
    startSimulation()
    return true
  }
}

// 直接画板内联打字编辑器状态
const inlineTextState = ref<{
  visible: boolean
  editingStrokeId: string | null
  fieldPt: NormalizedPoint
  viewPt: NormalizedPoint
  text: string
  color: string
  width: number
}>({
  visible: false,
  editingStrokeId: null,
  fieldPt: { x: 0.5, y: 0.5 },
  viewPt: { x: 0.5, y: 0.5 },
  text: '',
  color: '#39FF14',
  width: 5
})
const textInputRef = ref<HTMLTextAreaElement | null>(null)
let lastCompositionEndAt: number | null = null
let suppressBlurCommit = false
let inlineOpenedAt = 0

function markSuppressBlurCommit() {
  suppressBlurCommit = true
}

function syncInlineTextareaSize() {
  const el = textInputRef.value
  if (!el) return
  const val = inlineTextState.value.text || ''
  const lines = val.split('\n')
  const maxCols = Math.max(12, Math.min(34, ...lines.map((l) => l.length + 2)))
  el.style.height = 'auto'
  el.style.width = `${Math.max(120, Math.min(300, maxCols * 10 + 20))}px`
  el.style.height = `${Math.max(32, Math.min(180, el.scrollHeight || lines.length * 22 + 12))}px`
}

function openInlineTextEditorAt(fieldPt: NormalizedPoint, viewPt: NormalizedPoint) {
  suppressBlurCommit = false
  inlineOpenedAt = Date.now()
  inlineTextState.value = {
    visible: true,
    editingStrokeId: null,
    fieldPt: { ...fieldPt },
    viewPt: { ...viewPt },
    text: '',
    color: props.color,
    width: props.strokeWidth
  }
  nextTick(() => {
    syncInlineTextareaSize()
    textInputRef.value?.focus()
  })
}

function openInlineTextEditorForStroke(stroke: WhiteboardStroke) {
  if (!stroke || stroke.type !== 'text' || stroke.points.length === 0) return
  suppressBlurCommit = false
  inlineOpenedAt = Date.now()
  const pt = stroke.points[0]!
  const vp = fieldToViewCoords(pt.x, pt.y, props.rotation, props.flipH)
  inlineTextState.value = {
    visible: true,
    editingStrokeId: stroke.id,
    fieldPt: { ...pt },
    viewPt: vp,
    text: stroke.text || '',
    color: stroke.color,
    width: stroke.width
  }
  nextTick(() => {
    syncInlineTextareaSize()
    textInputRef.value?.focus()
    textInputRef.value?.select()
  })
}

function onInlineCompositionEnd(e: CompositionEvent) {
  lastCompositionEndAt = e.timeStamp
}

function onInlineTextKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancelInlineText()
    return
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    if (
      e.isComposing ||
      e.keyCode === 229 ||
      (lastCompositionEndAt !== null && Math.abs(e.timeStamp - lastCompositionEndAt) < 50)
    ) {
      return
    }
    commitInlineText()
  }
}

function onInlineTextBlur() {
  if (suppressBlurCommit) {
    suppressBlurCommit = false
    return
  }
  if (inlineTextState.value.visible && Date.now() - inlineOpenedAt < 140) {
    nextTick(() => {
      textInputRef.value?.focus()
    })
    return
  }
  if (inlineTextState.value.visible) {
    commitInlineText()
  }
}

let resizeObserver: ResizeObserver | null = null

function updateCanvasDimensions() {
  const container = containerRef.value
  const canvas = canvasRef.value
  if (!container || !canvas) return

  const rect = container.getBoundingClientRect()
  const viewportCap =
    typeof window !== 'undefined' && window.innerHeight > 0
      ? Math.max(320, window.innerHeight - 210)
      : 800
  const side = Math.max(260, Math.floor(Math.min(rect.width || 600, rect.height || 600, viewportCap)))
  canvasSize.value = side

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2.5) : 1
  canvas.width = Math.floor(side * dpr)
  canvas.height = Math.floor(side * dpr)
  canvas.style.width = `${side}px`
  canvas.style.height = `${side}px`

  renderCanvas()
}

function toViewPx(fx: number, fy: number, size: number): { x: number; y: number } {
  const v = fieldToViewCoords(fx, fy, props.rotation, props.flipH)
  return { x: v.x * size, y: v.y * size }
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  headLen: number
) {
  const angle = Math.atan2(toY - fromY, toX - fromX)
  ctx.beginPath()
  ctx.moveTo(toX, toY)
  ctx.lineTo(toX - headLen * Math.cos(angle - Math.PI / 6), toY - headLen * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(toX - headLen * Math.cos(angle + Math.PI / 6), toY - headLen * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
}

function drawFtcFieldBase(ctx: CanvasRenderingContext2D, size: number, theme: CanvasTheme) {
  const tile = size / 6

  // 1. 6x6 地垫棋盘格底色
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      const isEven = (row + col) % 2 === 0
      ctx.fillStyle = isEven ? theme.g900 : theme.g850
      ctx.fillRect(col * tile, row * tile, tile, tile)
    }
  }

  // 2. 红方与蓝方联盟边界墙 & 站位半场氛围带（随场地旋转/翻转变换）
  const redWallA = toViewPx(0.0, 0.0, size)
  const redWallB = toViewPx(0.0, 1.0, size)
  const blueWallA = toViewPx(1.0, 0.0, size)
  const blueWallB = toViewPx(1.0, 1.0, size)

  ctx.save()
  ctx.lineWidth = Math.max(6, size * 0.012)
  ctx.strokeStyle = withAlpha(theme.red400, 0.85)
  ctx.beginPath()
  ctx.moveTo(redWallA.x, redWallA.y)
  ctx.lineTo(redWallB.x, redWallB.y)
  ctx.stroke()

  ctx.strokeStyle = withAlpha(theme.blue400, 0.85)
  ctx.beginPath()
  ctx.moveTo(blueWallA.x, blueWallA.y)
  ctx.lineTo(blueWallB.x, blueWallB.y)
  ctx.stroke()
  ctx.restore()

  // 3. BIOBUZZ 角落花园 (A1 红方 / F6 蓝方) 与装载停泊区 (F1 红方 / A6 蓝方)
  const drawPolyField = (pts: Array<[number, number]>, fill: string, stroke: string, dashed = false) => {
    ctx.save()
    ctx.beginPath()
    pts.forEach(([fx, fy], idx) => {
      const p = toViewPx(fx, fy, size)
      if (idx === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = stroke
    if (dashed) ctx.setLineDash([6, 4])
    ctx.stroke()
    ctx.restore()
  }

  // 红方左上 A1 Corner Garden (狭窄对角角区) & 左下 F1 Loading/Park Zone
  drawPolyField(
    [
      [0, 0],
      [1 / 6, 0],
      [0, 1 / 6]
    ],
    withAlpha(theme.red400, 0.22),
    withAlpha(theme.red400, 0.72),
    true
  )
  drawPolyField(
    [
      [0, 5 / 6],
      [1 / 6, 1],
      [0, 1]
    ],
    withAlpha(theme.red400, 0.14),
    withAlpha(theme.red400, 0.6)
  )

  // 蓝方右下 F6 Corner Garden & 右上 A6 Loading/Park Zone
  drawPolyField(
    [
      [5 / 6, 0],
      [1, 0],
      [1, 1 / 6]
    ],
    withAlpha(theme.blue400, 0.14),
    withAlpha(theme.blue400, 0.6)
  )
  drawPolyField(
    [
      [1, 5 / 6],
      [5 / 6, 1],
      [1, 1]
    ],
    withAlpha(theme.blue400, 0.22),
    withAlpha(theme.blue400, 0.72),
    true
  )

  // 4. 起始自动线与中场分界线
  const drawFieldLine = (
    fx1: number,
    fy1: number,
    fx2: number,
    fy2: number,
    color: string,
    width = 2,
    dash: number[] = []
  ) => {
    const p1 = toViewPx(fx1, fy1, size)
    const p2 = toViewPx(fx2, fy2, size)
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    if (dash.length) ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p2.x, p2.y)
    ctx.stroke()
    ctx.restore()
  }

  // 中场对角线与起始线
  drawFieldLine(0.5, 0, 0.5, 1, withAlpha(theme.g50, 0.16), 2, [8, 6])
  drawFieldLine(1 / 6, 0, 1 / 6, 1, withAlpha(theme.red400, 0.28), 1.5, [4, 4])
  drawFieldLine(5 / 6, 0, 5 / 6, 1, withAlpha(theme.blue400, 0.28), 1.5, [4, 4])

  // 5. 四侧边界花朵目标 (4 Perimeter Flowers along top/bottom side walls)
  const flowerSpots: Array<[number, number]> = [
    [2 / 6, 0.045],
    [4 / 6, 0.045],
    [2 / 6, 0.955],
    [4 / 6, 0.955]
  ]
  const flowerOuterR = Math.max(9, size * 0.024)
  const flowerInnerR = Math.max(4, size * 0.011)
  for (const [fx, fy] of flowerSpots) {
    const fp = toViewPx(fx, fy, size)
    ctx.save()
    ctx.beginPath()
    ctx.arc(fp.x, fp.y, flowerOuterR, 0, Math.PI * 2)
    ctx.fillStyle = withAlpha(theme.warning, 0.18)
    ctx.fill()
    ctx.lineWidth = 1.8
    ctx.strokeStyle = withAlpha(theme.warning, 0.85)
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(fp.x, fp.y, flowerInnerR, 0, Math.PI * 2)
    ctx.fillStyle = withAlpha(theme.primary, 0.65)
    ctx.fill()
    ctx.restore()
  }

  // 6. 中央双侧共享蜂巢目标区 (BIOBUZZ Central Dual Hive 2x2 center)
  drawPolyField(
    [
      [2 / 6, 2 / 6],
      [4 / 6, 2 / 6],
      [4 / 6, 4 / 6],
      [2 / 6, 4 / 6]
    ],
    withAlpha(theme.primary, 0.04),
    withAlpha(theme.primary, 0.34)
  )

  const centerPt = toViewPx(0.5, 0.5, size)
  const blueAxisPt = toViewPx(0.6, 0.5, size)
  const blueAngle = Math.atan2(blueAxisPt.y - centerPt.y, blueAxisPt.x - centerPt.x)
  const hiveR = size * 0.088

  ctx.save()
  ctx.beginPath()
  ctx.arc(centerPt.x, centerPt.y, hiveR, 0, Math.PI * 2)
  ctx.fillStyle = withAlpha(theme.g800, 0.9)
  ctx.fill()
  ctx.lineWidth = 2.5
  ctx.strokeStyle = withAlpha(theme.primary, 0.65)
  ctx.stroke()

  // 红侧半弧 vs 蓝侧半弧指示中央蜂巢归属
  ctx.beginPath()
  ctx.arc(centerPt.x, centerPt.y, hiveR * 0.76, blueAngle + Math.PI / 2, blueAngle + (3 * Math.PI) / 2)
  ctx.lineWidth = 3.5
  ctx.strokeStyle = withAlpha(theme.red400, 0.78)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(centerPt.x, centerPt.y, hiveR * 0.76, blueAngle - Math.PI / 2, blueAngle + Math.PI / 2)
  ctx.lineWidth = 3.5
  ctx.strokeStyle = withAlpha(theme.blue400, 0.78)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(centerPt.x, centerPt.y, size * 0.036, 0, Math.PI * 2)
  ctx.fillStyle = withAlpha(theme.primary, 0.22)
  ctx.fill()
  ctx.restore()

  // 分区微标签 (HIVE / GARDEN / PARK / FLOWER)
  const drawZoneLabel = (fx: number, fy: number, label: string, color: string) => {
    if (size < 320) return
    const p = toViewPx(fx, fy, size)
    ctx.save()
    ctx.font = `700 ${Math.max(8, Math.floor(size * 0.015))}px ${theme.fontSans}`
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, p.x, p.y)
    ctx.restore()
  }
  drawZoneLabel(0.5, 0.5 + 0.115, 'HIVE', withAlpha(theme.s200, 0.62))
  drawZoneLabel(0.065, 0.065, 'GARDEN', withAlpha(theme.red300, 0.65))
  drawZoneLabel(0.935, 0.935, 'GARDEN', withAlpha(theme.blue300, 0.65))
  drawZoneLabel(0.065, 0.935, 'PARK', withAlpha(theme.red300, 0.55))
  drawZoneLabel(0.935, 0.065, 'PARK', withAlpha(theme.blue300, 0.55))
  if (props.showGridCoords) {
    drawZoneLabel(2 / 6, 0.095, 'FLOWER', withAlpha(theme.warning, 0.62))
    drawZoneLabel(4 / 6, 0.905, 'FLOWER', withAlpha(theme.warning, 0.62))
  }

  // 6. 6x6 地垫网格细线与 A1-F6 坐标标签
  ctx.save()
  ctx.strokeStyle = withAlpha(theme.g50, 0.08)
  ctx.lineWidth = 1
  for (let i = 1; i < 6; i++) {
    ctx.beginPath()
    ctx.moveTo(i * tile, 0)
    ctx.lineTo(i * tile, size)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(0, i * tile)
    ctx.lineTo(size, i * tile)
    ctx.stroke()
  }

  if (props.showGridCoords) {
    const rowLetters = ['A', 'B', 'C', 'D', 'E', 'F']
    ctx.font = `600 ${Math.max(10, Math.floor(size * 0.019))}px ${theme.fontSans}`
    ctx.fillStyle = withAlpha(theme.g100, 0.24)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const cellCenter = toViewPx((c + 0.5) / 6, (r + 0.5) / 6, size)
        const label = `${rowLetters[r]}${c + 1}`
        ctx.fillText(label, cellCenter.x - tile * 0.42, cellCenter.y - tile * 0.42)
      }
    }
  }
  ctx.restore()
}

function drawSingleStroke(
  ctx: CanvasRenderingContext2D,
  stroke: {
    id?: string
    type: Exclude<WhiteboardTool, 'select' | 'eraser'>
    color: string
    width: number
    points: NormalizedPoint[]
    text?: string
  },
  size: number,
  theme: CanvasTheme,
  options?: {
    isHovered?: boolean
    isEraserTarget?: boolean
    simProgress?: number
  }
) {
  let pts = stroke.points
  if (!pts || pts.length === 0) return

  const scaleFactor = size / 600
  const lineWidth = Math.max(2, stroke.width * scaleFactor)
  const prog = options?.simProgress !== undefined ? options.simProgress : 1

  if (
    prog < 1 &&
    (stroke.type === 'pen' || stroke.type === 'arrow' || stroke.type === 'dashed-arrow' || stroke.type === 'line')
  ) {
    const interp = interpolatePointAlongPolyline(pts, prog)
    pts = interp.partialPoints
    if (pts.length === 0) return
  }

  ctx.save()
  const activeStrokeColor = options?.isEraserTarget ? theme.error : stroke.color
  ctx.strokeStyle = activeStrokeColor
  ctx.fillStyle = activeStrokeColor
  ctx.lineWidth = options?.isHovered || options?.isEraserTarget ? lineWidth + 2.5 : lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (options?.isHovered || options?.isEraserTarget) {
    ctx.shadowColor = withAlpha(theme.shadowBlack, 0.5)
    ctx.shadowBlur = 6
    ctx.shadowOffsetY = 2
  }

  if (stroke.type === 'text') {
    const p0 = toViewPx(pts[0]!.x, pts[0]!.y, size)
    const content = stroke.text || ''
    if (!content) {
      ctx.restore()
      return
    }
    const lines = content.split('\n')
    const basePx = stroke.width >= 8 ? 19 : stroke.width <= 3 ? 12 : 15
    const fontSize = Math.max(11, Math.floor(basePx * scaleFactor))
    const lineHeight = Math.round(fontSize * 1.28)
    ctx.font = `700 ${fontSize}px ${theme.fontSans}`
    const maxLineW = Math.max(...lines.map((ln) => ctx.measureText(ln).width), 20)
    const padX = 9 * scaleFactor
    const padY = 6 * scaleFactor
    const boxW = maxLineW + padX * 2
    const boxH = lines.length * lineHeight + padY * 2

    ctx.fillStyle = withAlpha(theme.g900, 0.88)
    ctx.strokeStyle = activeStrokeColor
    ctx.lineWidth = options?.isHovered || options?.isEraserTarget ? 2.5 : 1.5
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(p0.x - boxW / 2, p0.y - boxH / 2, boxW, boxH, 7)
    } else {
      ctx.rect(p0.x - boxW / 2, p0.y - boxH / 2, boxW, boxH)
    }
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = activeStrokeColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const startY = p0.y - ((lines.length - 1) * lineHeight) / 2
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, p0.x, startY + idx * lineHeight)
    })
    ctx.restore()
    return
  }

  if (stroke.type === 'rect') {
    if (pts.length < 2) {
      ctx.restore()
      return
    }
    const a = toViewPx(pts[0]!.x, pts[0]!.y, size)
    const b = toViewPx(pts[pts.length - 1]!.x, pts[pts.length - 1]!.y, size)
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    const w = Math.abs(b.x - a.x)
    const h = Math.abs(b.y - a.y)

    ctx.save()
    ctx.globalAlpha = 0.14 * prog
    ctx.fillRect(x, y, w, h)
    ctx.restore()

    ctx.setLineDash([6, 4])
    ctx.strokeRect(x, y, w, h)
    ctx.restore()
    return
  }

  if (stroke.type === 'circle') {
    if (pts.length < 2) {
      ctx.restore()
      return
    }
    const a = toViewPx(pts[0]!.x, pts[0]!.y, size)
    const b = toViewPx(pts[pts.length - 1]!.x, pts[pts.length - 1]!.y, size)
    const r = Math.hypot(b.x - a.x, b.y - a.y) * prog
    ctx.beginPath()
    ctx.arc(a.x, a.y, r, 0, Math.PI * 2)
    ctx.save()
    ctx.globalAlpha = 0.12
    ctx.fill()
    ctx.restore()
    ctx.stroke()
    ctx.restore()
    return
  }

  if (stroke.type === 'line' || stroke.type === 'arrow' || stroke.type === 'dashed-arrow') {
    if (pts.length < 2) {
      ctx.restore()
      return
    }
    const a = toViewPx(pts[0]!.x, pts[0]!.y, size)
    const b = toViewPx(pts[pts.length - 1]!.x, pts[pts.length - 1]!.y, size)
    if (stroke.type === 'dashed-arrow') {
      ctx.setLineDash([10 * scaleFactor, 6 * scaleFactor])
    }
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()

    if (stroke.type === 'arrow' || stroke.type === 'dashed-arrow') {
      ctx.setLineDash([])
      drawArrowhead(ctx, a.x, a.y, b.x, b.y, Math.max(12, lineWidth * 3.1))
    } else if (prog > 0 && prog < 1) {
      ctx.beginPath()
      ctx.arc(b.x, b.y, lineWidth * 1.25, 0, Math.PI * 2)
      ctx.fillStyle = theme.primary
      ctx.fill()
    }
    ctx.restore()
    return
  }

  // Freehand 'pen' with quadratic curve smoothing
  const viewPts = pts.map((p) => toViewPx(p.x, p.y, size))
  ctx.beginPath()
  if (viewPts.length === 1) {
    ctx.arc(viewPts[0]!.x, viewPts[0]!.y, lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.moveTo(viewPts[0]!.x, viewPts[0]!.y)
    for (let i = 1; i < viewPts.length - 1; i++) {
      const midX = (viewPts[i]!.x + viewPts[i + 1]!.x) / 2
      const midY = (viewPts[i]!.y + viewPts[i + 1]!.y) / 2
      ctx.quadraticCurveTo(viewPts[i]!.x, viewPts[i]!.y, midX, midY)
    }
    const last = viewPts[viewPts.length - 1]!
    ctx.lineTo(last.x, last.y)
    ctx.stroke()

    // 若处于轨迹推演回放中，在自由画笔前端绘制高亮激光引导点
    if (prog < 1) {
      ctx.beginPath()
      ctx.arc(last.x, last.y, lineWidth * 1.35, 0, Math.PI * 2)
      ctx.fillStyle = theme.primary
      ctx.fill()
    }
  }
  ctx.restore()
}

function resolveSimulatedRobotPose(
  st: StationType,
  baseRobot: RobotTokenState,
  theme: CanvasTheme,
  chainEvals?: Map<string, ChainEvalResult>
): {
  x: number
  y: number
  heading: number
} {
  if (!isSimulating.value || simProgress.value >= 1) {
    const smooth = displayRobotCoords.value[st]
    return {
      x: draggingStation.value === st || !smooth ? baseRobot.x : smooth.x,
      y: draggingStation.value === st || !smooth ? baseRobot.y : smooth.y,
      heading: baseRobot.heading || 0
    }
  }

  const rawStationColor = getStationColor(st, theme.style)
  const stationColor = toNormalizedHex(rawStationColor, rawStationColor)
  const robotChain = resolveRobotChainForStation(st, baseRobot, strokeChains.value, stationColor)

  if (!robotChain) {
    return { x: baseRobot.x, y: baseRobot.y, heading: baseRobot.heading || 0 }
  }

  const evaluated = chainEvals?.get(robotChain.chainId) ?? evaluateChainAtProgress(robotChain, simProgress.value)
  if (!evaluated.headPose) {
    return { x: baseRobot.x, y: baseRobot.y, heading: baseRobot.heading || 0 }
  }

  // 将切线角度 (0° = +X) 映射为白板机头角度 (0° = -Y / 上方, 90° = +X / 右方)
  const headingFromTangent = ((Math.round(evaluated.headPose.angleDeg + 90) % 360) + 360) % 360
  return {
    x: evaluated.headPose.x,
    y: evaluated.headPose.y,
    heading: headingFromTangent
  }
}

function drawRipplesAndSnapTarget(ctx: CanvasRenderingContext2D, size: number, theme: CanvasTheme) {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  for (const rp of ripples.value) {
    const age = Math.max(0, Math.min(1, (now - rp.bornAt) / 650))
    const p = toViewPx(rp.fx, rp.fy, size)
    const radius = size * (0.04 + age * 0.095)
    ctx.save()
    ctx.beginPath()
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
    ctx.strokeStyle = rp.color
    ctx.globalAlpha = Math.max(0, (1 - age) * 0.78)
    ctx.lineWidth = 2.5 * (1 - age * 0.5)
    ctx.stroke()
    ctx.restore()
  }

  // 磁吸格心目标准星预览
  if (draggingStation.value && activeSnapPt.value) {
    const sp = toViewPx(activeSnapPt.value.x, activeSnapPt.value.y, size)
    ctx.save()
    ctx.strokeStyle = withAlpha(theme.primary, 0.85)
    ctx.lineWidth = 1.5
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.arc(sp.x, sp.y, size * 0.056, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(sp.x - 8, sp.y)
    ctx.lineTo(sp.x + 8, sp.y)
    ctx.moveTo(sp.x, sp.y - 8)
    ctx.lineTo(sp.x, sp.y + 8)
    ctx.stroke()
    ctx.restore()
  }
}

function drawRobotTokens(
  ctx: CanvasRenderingContext2D,
  size: number,
  theme: CanvasTheme,
  chainEvals?: Map<string, ChainEvalResult>
) {
  const tokenSize = Math.max(38, size * 0.086)
  const half = tokenSize / 2

  for (const st of STATION_LIST) {
    const r = props.robots[st]
    if (!r) continue

    const simPose = resolveSimulatedRobotPose(st, r, theme, chainEvals)
    const pos = toViewPx(simPose.x, simPose.y, size)
    const isRed = st.startsWith('red')
    const isSelected = props.selectedStation === st
    const isHighlighted = props.highlightedStation === st
    const isDraggingThis = draggingStation.value === st

    const primaryColor = getStationColor(st, theme.style)

    ctx.save()
    ctx.translate(pos.x, pos.y)
    if (isDraggingThis) {
      ctx.scale(1.12, 1.12)
      ctx.shadowColor = withAlpha(theme.shadowBlack, 0.55)
      ctx.shadowBlur = 12
      ctx.shadowOffsetY = 4
    }

    // 高亮脉冲环或选中环
    if (isHighlighted || isSelected || isDraggingThis) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(0, 0, half * 1.38, 0, Math.PI * 2)
      ctx.strokeStyle = isHighlighted ? theme.primary : primaryColor
      ctx.lineWidth = isHighlighted ? 3.5 : 2
      if (!isHighlighted && !isDraggingThis) ctx.setLineDash([4, 3])
      ctx.stroke()
      ctx.restore()
    }

    // 机器人底盘方块
    ctx.fillStyle = isRed ? withAlpha(theme.red900, 0.94) : withAlpha(theme.blue900, 0.94)
    ctx.strokeStyle = primaryColor
    ctx.lineWidth = isSelected || isDraggingThis ? 3 : 2.2
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(-half, -half, tokenSize, tokenSize, 9)
    } else {
      ctx.rect(-half, -half, tokenSize, tokenSize)
    }
    ctx.fill()
    ctx.stroke()

    // 机头朝向小圆点指示器 (计算视图旋转与镜像后的角度)
    let viewHeading = ((simPose.heading || 0) + props.rotation) % 360
    if (props.flipH) {
      viewHeading = (360 - viewHeading) % 360
    }
    const rad = ((viewHeading - 90) * Math.PI) / 180
    const indicatorDist = half - 5
    const ix = Math.cos(rad) * indicatorDist
    const iy = Math.sin(rad) * indicatorDist
    ctx.beginPath()
    ctx.arc(ix, iy, 3.8, 0, Math.PI * 2)
    ctx.fillStyle = theme.primary
    ctx.fill()

    // 工位徽标 (R1 / R2 / B1 / B2)
    const stationLabel = st.toUpperCase().replace('RED', 'R').replace('BLUE', 'B')
    ctx.fillStyle = primaryColor
    ctx.font = `800 ${Math.max(10, Math.floor(tokenSize * 0.25))}px ${theme.fontNumeric}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(stationLabel, 0, -1)

    // 队伍编号
    const teamText = r.teamNumber > 0 ? `#${r.teamNumber}` : 'TBD'
    ctx.fillStyle = theme.g50
    ctx.font = `700 ${Math.max(10, Math.floor(tokenSize * 0.25))}px ${theme.fontNumeric}`
    ctx.textBaseline = 'top'
    ctx.fillText(teamText, 0, 1)

    // 拖拽时顶部悬浮实时网格坐标与车头角度胶囊 (如: C3 · 90°)
    if (isDraggingThis) {
      const tileLabel = formatFieldTileCoord(r.x, r.y)
      const hudText = `${activeSnapPt.value ? '🧲 ' : ''}${tileLabel} · ${r.heading}°`
      ctx.font = `700 11px ${theme.fontSans}`
      const tw = ctx.measureText(hudText).width + 14
      const th = 20
      const ty = -half - 24
      ctx.fillStyle = withAlpha(theme.g950, 0.94)
      ctx.strokeStyle = theme.primary
      ctx.lineWidth = 1.2
      ctx.beginPath()
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(-tw / 2, ty, tw, th, 6)
      } else {
        ctx.rect(-tw / 2, ty, tw, th)
      }
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = theme.primary
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(hudText, 0, ty + th / 2)
    }

    ctx.restore()
  }
}

function drawDirectionalBridge(
  ctx: CanvasRenderingContext2D,
  fromPt: NormalizedPoint,
  toPt: NormalizedPoint,
  color: string,
  size: number,
  progress = 1,
  alpha = 0.68
) {
  const a = toViewPx(fromPt.x, fromPt.y, size)
  const b = toViewPx(toPt.x, toPt.y, size)
  const p = Math.max(0, Math.min(1, progress))
  const curX = a.x + (b.x - a.x) * p
  const curY = a.y + (b.y - a.y) * p
  const scaleFactor = size / 600

  ctx.save()
  ctx.strokeStyle = withAlpha(color, alpha)
  ctx.fillStyle = withAlpha(color, Math.min(1, alpha + 0.15))
  ctx.lineWidth = Math.max(1.5, 2 * scaleFactor)
  ctx.setLineDash([4 * scaleFactor, 4 * scaleFactor])
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(curX, curY)
  ctx.stroke()
  ctx.setLineDash([])

  const segLen = Math.hypot(curX - a.x, curY - a.y)
  if (segLen >= 18) {
    const midX = (a.x + curX) / 2
    const midY = (a.y + curY) / 2
    const ang = Math.atan2(curY - a.y, curX - a.x)
    const r = Math.max(4, 5 * scaleFactor)
    ctx.beginPath()
    ctx.moveTo(midX + r * Math.cos(ang), midY + r * Math.sin(ang))
    ctx.lineTo(midX + r * Math.cos(ang + 2.3), midY + r * Math.sin(ang + 2.3))
    ctx.lineTo(midX + r * Math.cos(ang - 2.3), midY + r * Math.sin(ang - 2.3))
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
}

function drawChainAnnotations(
  ctx: CanvasRenderingContext2D,
  chains: StrokeChain[],
  size: number,
  theme: CanvasTheme
) {
  const scaleFactor = size / 600
  const showBadges = props.showStepNumbers !== false

  for (const ch of chains) {
    const total = ch.strokes.length
    for (let i = 0; i < total; i++) {
      const s = ch.strokes[i]!
      const startPt = getStrokeStart(s)
      const endPt = getStrokeEnd(s)
      if (!startPt || !endPt) continue

      const sv = toViewPx(startPt.x, startPt.y, size)
      const ev = toViewPx(endPt.x, endPt.y, size)

      // 若是相邻两笔之间的连接点，画桥接虚线与节点圆点
      if (i > 0) {
        const prevEnd = getStrokeEnd(ch.strokes[i - 1]!)
        if (prevEnd) {
          const dist = Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y)
          if (dist > CHAIN_BRIDGE_EPSILON) {
            drawDirectionalBridge(ctx, prevEnd, startPt, s.color, size, 1, 0.62)
          }
          const pv = toViewPx(prevEnd.x, prevEnd.y, size)
          ctx.save()
          ctx.beginPath()
          ctx.arc(pv.x, pv.y, Math.max(3.8, 4.5 * scaleFactor), 0, Math.PI * 2)
          ctx.fillStyle = theme.g950
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = s.color
          ctx.stroke()
          ctx.restore()
        }
      }

      // 第一笔的起点高亮指示环
      if (i === 0 && total > 1) {
        ctx.save()
        ctx.beginPath()
        ctx.arc(sv.x, sv.y, Math.max(4.5, 5.5 * scaleFactor), 0, Math.PI * 2)
        ctx.fillStyle = s.color
        ctx.fill()
        ctx.lineWidth = 1.5
        ctx.strokeStyle = theme.g950
        ctx.stroke()
        ctx.restore()
      }

      // 序号徽标 (1, 2, 3...)
      if (showBadges && total > 1) {
        const dx = ev.x - sv.x
        const dy = ev.y - sv.y
        const len = Math.hypot(dx, dy)
        const offsetPx = Math.min(18 * scaleFactor, len * 0.28)
        const bx = len > 4 ? sv.x + (dx / len) * offsetPx : sv.x
        const by = len > 4 ? sv.y + (dy / len) * offsetPx : sv.y - 10 * scaleFactor
        const badgeR = Math.max(8, 9.5 * scaleFactor)

        ctx.save()
        ctx.beginPath()
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2)
        ctx.fillStyle = theme.g950
        ctx.fill()
        ctx.lineWidth = 1.6
        ctx.strokeStyle = s.color
        ctx.stroke()

        ctx.fillStyle = theme.g50
        ctx.font = `800 ${Math.max(9, Math.floor(10.5 * scaleFactor))}px ${theme.fontNumeric}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(i + 1), bx, by + 0.5)
        ctx.restore()
      }
    }
  }
}

function drawSelectedHandlesAndSnapHints(ctx: CanvasRenderingContext2D, size: number, theme: CanvasTheme) {
  const scaleFactor = size / 600

  // 选中路径笔画的起止端点可拖拽手柄 (S / E)
  if (props.tool === 'select' && selectedStroke.value && isPathStroke(selectedStroke.value)) {
    const s = selectedStroke.value
    const startPt = getStrokeStart(s)
    const endPt = getStrokeEnd(s)
    const handles: Array<{ which: 'start' | 'end'; pt: NormalizedPoint | null; label: string }> = [
      { which: 'start', pt: startPt, label: 'S' },
      { which: 'end', pt: endPt, label: 'E' }
    ]
    for (const h of handles) {
      if (!h.pt) continue
      const hp = toViewPx(h.pt.x, h.pt.y, size)
      const isActive =
        (draggingEndpoint.value?.strokeId === s.id && draggingEndpoint.value.which === h.which) ||
        (hoveredEndpointHandle.value?.strokeId === s.id && hoveredEndpointHandle.value.which === h.which)
      const r = isActive ? Math.max(9, 10.5 * scaleFactor) : Math.max(7.5, 8.5 * scaleFactor)

      ctx.save()
      ctx.beginPath()
      ctx.arc(hp.x, hp.y, r, 0, Math.PI * 2)
      ctx.fillStyle = h.which === 'start' ? theme.primary : s.color
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = theme.g950
      ctx.stroke()

      ctx.fillStyle = theme.g950
      ctx.font = `800 ${Math.max(8, Math.floor(9 * scaleFactor))}px ${theme.fontNumeric}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(h.label, hp.x, hp.y + 0.5)
      ctx.restore()
    }
  }

  // 自动接续模式：高亮当前激活链的尾端可接续锚点
  if (
    !isPointerDown.value &&
    !isSimulating.value &&
    !hoverSnapTarget.value &&
    activeChainTail.value
  ) {
    const tailPt = toViewPx(activeChainTail.value.endPoint.x, activeChainTail.value.endPoint.y, size)
    ctx.save()
    ctx.beginPath()
    ctx.arc(tailPt.x, tailPt.y, Math.max(8, 10 * scaleFactor), 0, Math.PI * 2)
    ctx.strokeStyle = withAlpha(props.color, 0.72)
    ctx.lineWidth = 1.6
    ctx.setLineDash([3, 3])
    ctx.stroke()
    ctx.restore()
  }

  // 磁吸连接目标光环
  if (hoverSnapTarget.value) {
    const sp = toViewPx(hoverSnapTarget.value.point.x, hoverSnapTarget.value.point.y, size)
    ctx.save()
    ctx.beginPath()
    ctx.arc(sp.x, sp.y, Math.max(11, 13 * scaleFactor), 0, Math.PI * 2)
    ctx.fillStyle = withAlpha(theme.primary, 0.16)
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = theme.primary
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(sp.x, sp.y, Math.max(4, 4.5 * scaleFactor), 0, Math.PI * 2)
    ctx.fillStyle = theme.primary
    ctx.fill()
    ctx.restore()
  }
}

function renderCanvas() {
  const canvas = canvasRef.value
  if (!canvas) return
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = canvas.getContext('2d')
  } catch {
    ctx = null
  }
  if (!ctx) return

  const size = canvasSize.value
  const dpr = canvas.width / size
  const theme = resolveCanvasTheme()
  const chains = strokeChains.value

  ctx.save()
  if (typeof ctx.setTransform === 'function') {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  if (typeof ctx.clearRect === 'function') {
    ctx.clearRect(0, 0, size, size)
  }

  // 1. 绘制 FTC 场地底图
  drawFtcFieldBase(ctx, size, theme)

  // 2. 绘制声呐水波纹与磁吸准星
  drawRipplesAndSnapTarget(ctx, size, theme)

  // 3. 预计算推演模式下每条多笔链的顺序进度
  const chainEvals = new Map<string, ChainEvalResult>()
  const strokeProgressMap = new Map<string, number>()

  if (isSimulating.value) {
    for (const ch of chains) {
      const ev = evaluateChainAtProgress(ch, simProgress.value)
      chainEvals.set(ch.chainId, ev)
      for (const [sid, sp] of Object.entries(ev.strokeProgress)) {
        strokeProgressMap.set(sid, sp)
      }
    }

    // 推演底层半透明全路径预览（让未走到的后续段保持淡轮廓）
    ctx.save()
    ctx.globalAlpha = 0.16
    for (const stroke of props.strokes) {
      if (isPathStroke(stroke)) {
        drawSingleStroke(ctx, stroke, size, theme, { simProgress: 1 })
      }
    }
    ctx.restore()
  } else {
    drawChainAnnotations(ctx, chains, size, theme)
  }

  // 4. 绘制已保存笔画（正在直接内联编辑的文字笔画暂时隐藏避免重影）
  for (const stroke of props.strokes) {
    if (inlineTextState.value.visible && inlineTextState.value.editingStrokeId === stroke.id) {
      continue
    }

    const isEraserHit =
      props.tool === 'eraser' &&
      hoverFieldPt.value !== null &&
      isStrokeHitByEraser(stroke, hoverFieldPt.value, 0.032)
    const isHovered =
      props.tool === 'select' &&
      (hoveredStrokeId.value === stroke.id ||
        draggingStrokeId.value === stroke.id ||
        props.selectedStrokeId === stroke.id)

    const prog = isSimulating.value
      ? (strokeProgressMap.get(stroke.id) ?? 1)
      : 1

    if (isSimulating.value && isPathStroke(stroke) && prog <= 0) {
      continue
    }

    drawSingleStroke(ctx, stroke, size, theme, {
      isHovered,
      isEraserTarget: isEraserHit,
      simProgress: prog
    })
  }

  // 推演模式下绘制已开启的连接桥与当前轨迹引导头
  if (isSimulating.value) {
    for (const ev of chainEvals.values()) {
      for (const br of ev.bridges) {
        drawDirectionalBridge(ctx, br.from, br.to, theme.primary, size, br.progress, 0.8)
      }
      if (ev.headPose && simProgress.value < 1) {
        const hp = toViewPx(ev.headPose.x, ev.headPose.y, size)
        ctx.save()
        ctx.beginPath()
        ctx.arc(hp.x, hp.y, Math.max(5.5, (size / 600) * 6.5), 0, Math.PI * 2)
        ctx.fillStyle = theme.primary
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = theme.g950
        ctx.stroke()
        ctx.restore()
      }
    }
  }

  // 5. 绘制正在拖拽中的预览笔画及即将衔接的引导桥线
  if (
    isPointerDown.value &&
    draftPoints.value.length > 0 &&
    props.tool !== 'select' &&
    props.tool !== 'eraser' &&
    props.tool !== 'text'
  ) {
    if (draftChainMeta.value?.bridgeFrom) {
      drawDirectionalBridge(
        ctx,
        draftChainMeta.value.bridgeFrom,
        draftPoints.value[0]!,
        props.color,
        size,
        1,
        0.55
      )
    }
    drawSingleStroke(
      ctx,
      {
        type: props.tool,
        color: props.color,
        width: props.strokeWidth,
        points: draftPoints.value
      },
      size,
      theme
    )
  }

  // 6. 绘制选中端点手柄、接续提示与磁吸光环
  if (!isSimulating.value) {
    drawSelectedHandlesAndSnapHints(ctx, size, theme)
  }

  // 7. 绘制四台机器人机位 Token
  drawRobotTokens(ctx, size, theme, chainEvals)

  // 8. 橡皮擦光标圈预览
  if (props.tool === 'eraser' && hoverViewPt.value) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(hoverViewPt.value.x * size, hoverViewPt.value.y * size, size * 0.032, 0, Math.PI * 2)
    ctx.strokeStyle = withAlpha(theme.g50, 0.9)
    ctx.fillStyle = withAlpha(theme.error, 0.22)
    ctx.lineWidth = 1.5
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

function getNormalizedFromPointerEvent(e: PointerEvent | MouseEvent): {
  viewPt: NormalizedPoint
  fieldPt: NormalizedPoint
} {
  const canvas = canvasRef.value
  if (!canvas) {
    return { viewPt: { x: 0.5, y: 0.5 }, fieldPt: { x: 0.5, y: 0.5 } }
  }
  const rect = canvas.getBoundingClientRect()
  const vx = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5
  const vy = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0.5
  const fieldPt = viewToFieldCoords(vx, vy, props.rotation, props.flipH)
  return { viewPt: { x: vx, y: vy }, fieldPt }
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0 && e.pointerType === 'mouse') return
  if (inlineTextState.value.visible) {
    commitInlineText()
  }
  if (isSimulating.value) {
    stopSimulation()
  }
  const canvas = canvasRef.value
  const capturePointer = () => {
    if (canvas && typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {}
    }
  }

  const { viewPt, fieldPt } = getNormalizedFromPointerEvent(e)
  hoverViewPt.value = viewPt
  hoverFieldPt.value = fieldPt

  // 优先检测是否点中机器人机位 Token（除橡皮擦外，任意工具下直接按住机位棋子均可丝滑拖拽！）
  const hitStation = hitTestRobotToken(props.robots, fieldPt.x, fieldPt.y, 0.058)
  if (hitStation && props.tool !== 'eraser') {
    capturePointer()
    isPointerDown.value = true
    draggingStation.value = hitStation
    dragStartViewPt.value = viewPt
    robotDragMoved.value = false
    const stColor = getStationColor(hitStation)
    spawnRipple(props.robots[hitStation].x, props.robots[hitStation].y, stColor)
    emit('selectStation', hitStation)
    return
  }

  // 在 select 工具下，优先检测选中路径的起止端点手柄，其次检测已有笔画整体拖拽平移
  if (props.tool === 'select') {
    if (selectedStroke.value) {
      const epHit = hitTestStrokeEndpointHandle(selectedStroke.value, fieldPt, 0.038)
      if (epHit) {
        capturePointer()
        isPointerDown.value = true
        draggingEndpoint.value = { strokeId: selectedStroke.value.id, which: epHit }
        emit('beginEndpointDrag', selectedStroke.value.id)
        renderCanvas()
        return
      }
    }

    const hitStroke = hitTestTopStroke(props.strokes, fieldPt, 0.032)
    if (hitStroke) {
      capturePointer()
      isPointerDown.value = true
      emit('selectStroke', hitStroke)
      draggingStrokeId.value = hitStroke
      lastDragFieldPt.value = fieldPt
      emit('beginStrokeDrag', hitStroke)
      renderCanvas()
    } else {
      emit('selectStroke', null)
      renderCanvas()
    }
    return
  }

  // 直接在版上打字：点到已有文字直接原地修改，点空白处直接在落点展开内联输入框
  if (props.tool === 'text') {
    e.preventDefault()
    const hitStrokeId = hitTestTopStroke(props.strokes, fieldPt, 0.036)
    const hitObj = hitStrokeId ? props.strokes.find((s) => s.id === hitStrokeId) : null
    if (hitObj && hitObj.type === 'text') {
      openInlineTextEditorForStroke(hitObj)
    } else {
      openInlineTextEditorAt(fieldPt, viewPt)
    }
    return
  }

  capturePointer()
  isPointerDown.value = true

  if (props.tool === 'eraser') {
    emit('eraseAt', fieldPt)
    renderCanvas()
    return
  }

  // 多笔连接：先检测磁吸锚点，若未贴合且启用了自动连续连线则从当前同色链尾接续
  let startPt = fieldPt
  draftChainMeta.value = null
  if (isPathToolName(props.tool)) {
    const snap = findEndpointSnapTarget(props.strokes, fieldPt, {
      activeColor: props.color,
      preferEnd: true,
      includeStart: true
    })
    if (snap) {
      startPt = snap.point
      draftChainMeta.value = {
        chainId: snap.chainId || `chain-${snap.strokeId}`,
        order: snap.nextOrder,
        linkedFromId: snap.strokeId
      }
    } else if (props.autoChainMode !== false) {
      const tail = findLastChainableStroke(props.strokes, props.color, props.activeChainId)
      if (tail) {
        draftChainMeta.value = {
          chainId: tail.chainId,
          order: tail.nextOrder,
          linkedFromId: tail.stroke.id,
          bridgeFrom: tail.endPoint
        }
      }
    }
  }

  draftPoints.value = [startPt]
  renderCanvas()
}

function onPointerMove(e: PointerEvent) {
  const { viewPt, fieldPt } = getNormalizedFromPointerEvent(e)
  hoverViewPt.value = viewPt
  hoverFieldPt.value = fieldPt

  if (!isPointerDown.value) {
    if (props.tool === 'select') {
      const epHit = selectedStroke.value
        ? hitTestStrokeEndpointHandle(selectedStroke.value, fieldPt, 0.038)
        : null
      const nextEp = epHit && selectedStroke.value ? { strokeId: selectedStroke.value.id, which: epHit } : null
      const nextHover = nextEp ? selectedStroke.value!.id : hitTestTopStroke(props.strokes, fieldPt, 0.032)
      const epChanged =
        nextEp?.strokeId !== hoveredEndpointHandle.value?.strokeId ||
        nextEp?.which !== hoveredEndpointHandle.value?.which
      if (nextHover !== hoveredStrokeId.value || epChanged) {
        hoveredStrokeId.value = nextHover
        hoveredEndpointHandle.value = nextEp
        renderCanvas()
      }
    } else if (isPathToolName(props.tool)) {
      const snap = findEndpointSnapTarget(props.strokes, fieldPt, {
        activeColor: props.color,
        preferEnd: true,
        includeStart: false
      })
      const snapChanged =
        snap?.strokeId !== hoverSnapTarget.value?.strokeId ||
        snap?.which !== hoverSnapTarget.value?.which
      hoverSnapTarget.value = snap
      if (snapChanged) {
        renderCanvas()
      }
    } else if (props.tool === 'eraser') {
      renderCanvas()
    }
    return
  }

  if (draggingStation.value) {
    if (
      dragStartViewPt.value &&
      Math.hypot(viewPt.x - dragStartViewPt.value.x, viewPt.y - dragStartViewPt.value.y) > 0.008
    ) {
      robotDragMoved.value = true
    }
    const shouldSnap = Boolean(props.snapToGrid || e.shiftKey)
    const targetPt = shouldSnap ? snapToFieldGrid(fieldPt.x, fieldPt.y, 12) : fieldPt
    activeSnapPt.value = shouldSnap ? targetPt : null
    displayRobotCoords.value[draggingStation.value] = { x: targetPt.x, y: targetPt.y }
    emit('moveRobot', {
      station: draggingStation.value,
      x: targetPt.x,
      y: targetPt.y
    })
    renderCanvas()
    return
  }

  if (draggingEndpoint.value) {
    const shouldGridSnap = Boolean(props.snapToGrid || e.shiftKey)
    let targetPt = shouldGridSnap ? snapToFieldGrid(fieldPt.x, fieldPt.y, 12) : fieldPt
    if (!shouldGridSnap) {
      const endSnap = findEndpointSnapTarget(props.strokes, fieldPt, {
        excludeStrokeId: draggingEndpoint.value.strokeId,
        activeColor: props.color,
        includeStart: true,
        preferEnd: false
      })
      hoverSnapTarget.value = endSnap
      if (endSnap) targetPt = endSnap.point
    } else {
      hoverSnapTarget.value = null
    }
    emit('moveEndpoint', {
      strokeId: draggingEndpoint.value.strokeId,
      which: draggingEndpoint.value.which,
      x: targetPt.x,
      y: targetPt.y
    })
    renderCanvas()
    return
  }

  if (draggingStrokeId.value && lastDragFieldPt.value) {
    const dx = fieldPt.x - lastDragFieldPt.value.x
    const dy = fieldPt.y - lastDragFieldPt.value.y
    lastDragFieldPt.value = fieldPt
    emit('moveStroke', { strokeId: draggingStrokeId.value, dx, dy })
    renderCanvas()
    return
  }

  if (props.tool === 'eraser') {
    emit('eraseAt', fieldPt)
    renderCanvas()
    return
  }

  if (props.tool === 'pen') {
    const last = draftPoints.value[draftPoints.value.length - 1]
    if (!last || Math.hypot(fieldPt.x - last.x, fieldPt.y - last.y) >= 0.004) {
      draftPoints.value.push(fieldPt)
    }
  } else {
    // 几何图形保留起点与当前终点（路径工具支持终点磁吸反馈）
    let endPt = fieldPt
    if (isPathToolName(props.tool)) {
      const endSnap = findEndpointSnapTarget(props.strokes, fieldPt, {
        activeColor: props.color,
        preferEnd: false,
        includeStart: true
      })
      hoverSnapTarget.value = endSnap
      if (endSnap) endPt = endSnap.point
    }
    if (draftPoints.value.length === 0) {
      draftPoints.value = [endPt]
    } else {
      draftPoints.value = [draftPoints.value[0]!, endPt]
    }
  }
  renderCanvas()
}

function onPointerUp(e: PointerEvent) {
  const canvas = canvasRef.value
  if (canvas && typeof canvas.releasePointerCapture === 'function') {
    try {
      canvas.releasePointerCapture(e.pointerId)
    } catch {}
  }

  if (!isPointerDown.value) return
  isPointerDown.value = false

  if (draggingStation.value) {
    const st = draggingStation.value
    const r = props.robots[st]
    if (r && robotDragMoved.value) {
      spawnRipple(r.x, r.y)
    }
    draggingStation.value = null
    dragStartViewPt.value = null
    activeSnapPt.value = null
    robotDragMoved.value = false
    renderCanvas()
    return
  }

  if (draggingEndpoint.value) {
    draggingEndpoint.value = null
    hoverSnapTarget.value = null
    renderCanvas()
    return
  }

  if (draggingStrokeId.value) {
    draggingStrokeId.value = null
    lastDragFieldPt.value = null
    renderCanvas()
    return
  }

  if (props.tool === 'eraser' || props.tool === 'select' || props.tool === 'text') {
    draftPoints.value = []
    draftChainMeta.value = null
    hoverSnapTarget.value = null
    renderCanvas()
    return
  }

  if (draftPoints.value.length > 0) {
    let pts = [...draftPoints.value]
    const meta = draftChainMeta.value

    // 点按接续：自动连接模式开启时，在箭头/直线工具下直接点击下一目标点，自动从上笔终点连到点击处
    if (
      props.autoChainMode !== false &&
      (props.tool === 'arrow' || props.tool === 'dashed-arrow' || props.tool === 'line') &&
      meta?.bridgeFrom
    ) {
      const dragDist =
        pts.length >= 2
          ? Math.hypot(pts[pts.length - 1]!.x - pts[0]!.x, pts[pts.length - 1]!.y - pts[0]!.y)
          : 0
      if (dragDist < 0.012) {
        const clickPt = pts[pts.length - 1]!
        const linkDist = Math.hypot(clickPt.x - meta.bridgeFrom.x, clickPt.y - meta.bridgeFrom.y)
        if (linkDist >= 0.025) {
          emit('addStroke', {
            id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: props.tool,
            color: props.color,
            width: props.strokeWidth,
            points: [{ ...meta.bridgeFrom }, { ...clickPt }],
            chainId: meta.chainId,
            order: meta.order,
            linkedFromId: meta.linkedFromId,
            createdAt: Date.now()
          })
          draftPoints.value = []
          draftChainMeta.value = null
          hoverSnapTarget.value = null
          renderCanvas()
          return
        }
      }
    }

    // 若直线/箭头/框/圆只点了一下没有拖动，忽略零长度图形
    if (props.tool !== 'pen' && pts.length >= 2) {
      const dist = Math.hypot(pts[pts.length - 1]!.x - pts[0]!.x, pts[pts.length - 1]!.y - pts[0]!.y)
      if (dist < 0.012) {
        draftPoints.value = []
        draftChainMeta.value = null
        hoverSnapTarget.value = null
        renderCanvas()
        return
      }
    } else if (props.tool !== 'pen' && pts.length < 2) {
      draftPoints.value = []
      draftChainMeta.value = null
      hoverSnapTarget.value = null
      renderCanvas()
      return
    }

    // 路径终点磁吸闭合/衔接
    if (isPathToolName(props.tool) && pts.length >= 2) {
      const lastPt = pts[pts.length - 1]!
      const endSnap = findEndpointSnapTarget(props.strokes, lastPt, {
        activeColor: props.color,
        preferEnd: false,
        includeStart: true
      })
      if (endSnap) {
        pts = [...pts.slice(0, -1), endSnap.point]
      }
    }

    emit('addStroke', {
      id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: props.tool,
      color: props.color,
      width: props.strokeWidth,
      points: pts,
      ...(meta
        ? {
            chainId: meta.chainId,
            order: meta.order,
            linkedFromId: meta.linkedFromId
          }
        : {}),
      createdAt: Date.now()
    })
  }

  draftPoints.value = []
  draftChainMeta.value = null
  hoverSnapTarget.value = null
  renderCanvas()
}

function onDoubleClick(e: MouseEvent) {
  const { viewPt, fieldPt } = getNormalizedFromPointerEvent(e)
  const hitStation = hitTestRobotToken(props.robots, fieldPt.x, fieldPt.y, 0.058)
  if (hitStation) {
    spawnRipple(props.robots[hitStation].x, props.robots[hitStation].y)
    emit('rotateRobot', hitStation)
    return
  }

  if (props.tool === 'eraser') return

  const hitStrokeId = hitTestTopStroke(props.strokes, fieldPt, 0.036)
  const hitObj = hitStrokeId ? props.strokes.find((s) => s.id === hitStrokeId) : null
  if (hitObj && hitObj.type === 'text') {
    openInlineTextEditorForStroke(hitObj)
    return
  }

  openInlineTextEditorAt(fieldPt, viewPt)
}

function commitInlineText() {
  if (!inlineTextState.value.visible) return
  const content = inlineTextState.value.text.trim()
  const editId = inlineTextState.value.editingStrokeId
  if (editId) {
    emit('updateStrokeText', { strokeId: editId, text: content })
  } else if (content) {
    emit('addStroke', {
      id: `wb-txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: 'text',
      color: inlineTextState.value.color,
      width: inlineTextState.value.width,
      points: [{ ...inlineTextState.value.fieldPt }],
      text: content,
      createdAt: Date.now()
    })
  }
  inlineTextState.value.visible = false
  inlineTextState.value.editingStrokeId = null
  inlineTextState.value.text = ''
}

function cancelInlineText() {
  suppressBlurCommit = true
  inlineTextState.value.visible = false
  inlineTextState.value.editingStrokeId = null
  inlineTextState.value.text = ''
}

function exportAsPng(): string | null {
  const canvas = canvasRef.value
  if (!canvas) return null
  try {
    renderCanvas()
    const dataUrl = canvas.toDataURL('image/png')
    if (typeof document !== 'undefined') {
      const link = document.createElement('a')
      const safeName = (props.matchLabel || 'match').replace(/[^a-zA-Z0-9_-]/g, '_')
      link.download = `SP27_Whiteboard_${safeName}_${props.phase.toUpperCase()}.png`
      link.href = dataUrl
      link.click()
    }
    return dataUrl
  } catch {
    return null
  }
}

defineExpose({
  exportAsPng,
  renderCanvas,
  startSimulation,
  stopSimulation,
  toggleSimulation,
  pauseSimulation,
  resumeSimulation
})

watch(
  () => props.robots,
  () => {
    animateRobotTransition()
  },
  { deep: true }
)

watch(
  () => props.highlightedStation,
  (st) => {
    if (st && props.robots[st]) {
      spawnRipple(props.robots[st].x, props.robots[st].y)
    }
  }
)

watch(
  () => [
    props.phase,
    props.tool,
    props.color,
    props.strokeWidth,
    props.rotation,
    props.flipH,
    props.showGridCoords,
    props.autoChainMode,
    props.showStepNumbers,
    props.activeChainId,
    props.selectedStrokeId,
    props.strokes,
    props.selectedStation,
    props.highlightedStation,
    inlineTextState.value.visible,
    inlineTextState.value.editingStrokeId
  ],
  () => {
    renderCanvas()
  },
  { deep: true }
)

onMounted(() => {
  updateCanvasDimensions()
  if (typeof ResizeObserver !== 'undefined' && containerRef.value) {
    resizeObserver = new ResizeObserver(() => {
      updateCanvasDimensions()
    })
    resizeObserver.observe(containerRef.value)
  }
  window.addEventListener('resize', updateCanvasDimensions)
})

onUnmounted(() => {
  if (simRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(simRafId)
  }
  if (rippleRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(rippleRafId)
  }
  if (robotSpringRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(robotSpringRafId)
  }
  resizeObserver?.disconnect()
  window.removeEventListener('resize', updateCanvasDimensions)
})
</script>

<template>
  <div ref="containerRef" class="wb-canvas-stage">
    <div class="wb-canvas-frame" :style="{ width: `${canvasSize}px`, height: `${canvasSize}px` }">
      <canvas
        ref="canvasRef"
        data-testid="whiteboard-canvas"
        class="wb-field-canvas"
        :class="`cursor-${tool}`"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @mouseleave="hoverViewPt = null; hoverFieldPt = null; hoverSnapTarget = null; renderCanvas()"
        @dblclick="onDoubleClick"
      ></canvas>

      <!-- 战术轨迹推演回放 HUD 状态条（含可拖拽进度条、暂停/倍速/停止控制，符合 WCAG 2.2.2） -->
      <MotionPresence>
        <motion.div
          v-if="isSimulating"
          key="wb-sim-hud"
          class="wb-sim-hud"
          data-testid="wb-sim-hud"
          v-bind="INLINE_REVEAL"
        >
          <span class="wb-sim-dot" :class="{ paused: isSimPaused }" aria-hidden="true"></span>
          <button
            type="button"
            class="wb-sim-ctrl-btn"
            :title="isSimPaused ? t('whiteboard.btn_resume_sim') : t('whiteboard.btn_pause_sim')"
            :aria-label="isSimPaused ? t('whiteboard.btn_resume_sim') : t('whiteboard.btn_pause_sim')"
            @click="togglePauseSimulation"
          >
            <span class="material-icons" aria-hidden="true" style="font-size: 14px;">{{ isSimPaused ? 'play_arrow' : 'pause' }}</span>
          </button>
          <input
            type="range"
            min="0"
            max="100"
            class="wb-sim-scrubber"
            :value="Math.round(simProgress * 100)"
            :aria-label="t('whiteboard.sim_playing_badge')"
            @input="setSimProgress(Number(($event.target as HTMLInputElement).value) / 100)"
          />
          <span class="wb-sim-text">{{ Math.round(simProgress * 100) }}%</span>
          <button
            type="button"
            class="wb-sim-speed-btn"
            :title="t('whiteboard.sim_speed_label')"
            @click="cycleSimSpeed"
          >
            {{ simSpeed }}×
          </button>
          <button
            type="button"
            class="wb-sim-stop-btn"
            :title="t('whiteboard.btn_stop_sim')"
            :aria-label="t('whiteboard.btn_stop_sim')"
            @click="stopSimulation"
          >
            <span class="material-icons" aria-hidden="true" style="font-size: 14px;">stop</span>
          </button>
        </motion.div>
      </MotionPresence>

      <!-- 选中笔画微工具栏（仅在 Select 模式选中某一笔画且未打开文本编辑时浮动呈现） -->
      <MotionPresence>
        <div
          v-if="tool === 'select' && selectedStroke && !inlineTextState.visible && selectedStrokeBarStyle"
          key="wb-selection-anchor"
          class="wb-selection-anchor"
          :style="selectedStrokeBarStyle"
        >
          <motion.div
            class="wb-selection-bar"
            data-testid="wb-selection-bar"
            v-bind="POPOVER_RISE"
            @pointerdown.stop
          >
            <span v-if="selectedStrokeBadge?.isChained" class="wb-sel-step" data-testid="wb-sel-step">
              #{{ selectedStrokeBadge.step }}/{{ selectedStrokeBadge.total }}
            </span>
            <template v-if="selectedStrokeBadge?.isChained">
              <button
                type="button"
                class="wb-sel-btn"
                :disabled="selectedStrokeBadge.step <= 1"
                :title="t('whiteboard.sel_step_up')"
                :aria-label="t('whiteboard.sel_step_up')"
                @click="emit('reorderStroke', { strokeId: selectedStroke.id, delta: -1 })"
              >
                <span class="material-icons" aria-hidden="true">arrow_upward</span>
              </button>
              <button
                type="button"
                class="wb-sel-btn"
                :disabled="selectedStrokeBadge.step >= selectedStrokeBadge.total"
                :title="t('whiteboard.sel_step_down')"
                :aria-label="t('whiteboard.sel_step_down')"
                @click="emit('reorderStroke', { strokeId: selectedStroke.id, delta: 1 })"
              >
                <span class="material-icons" aria-hidden="true">arrow_downward</span>
              </button>
            </template>
            <button
              v-if="isPathStroke(selectedStroke)"
              type="button"
              class="wb-sel-btn"
              data-testid="wb-sel-reverse"
              :title="t('whiteboard.sel_reverse')"
              :aria-label="t('whiteboard.sel_reverse')"
              @click="emit('reverseStroke', selectedStroke.id)"
            >
              <span class="material-icons" aria-hidden="true">swap_horiz</span>
            </button>
            <button
              v-if="selectedStrokeBadge?.isChained"
              type="button"
              class="wb-sel-btn"
              data-testid="wb-sel-unlink"
              :title="t('whiteboard.sel_unlink')"
              :aria-label="t('whiteboard.sel_unlink')"
              @click="emit('unlinkStroke', selectedStroke.id)"
            >
              <span class="material-icons" aria-hidden="true">link_off</span>
            </button>
            <button
              v-if="selectedStroke.type === 'text'"
              type="button"
              class="wb-sel-btn"
              data-testid="wb-sel-edit-text"
              :title="t('whiteboard.sel_edit_text')"
              :aria-label="t('whiteboard.sel_edit_text')"
              @click="openInlineTextEditorForStroke(selectedStroke)"
            >
              <span class="material-icons" aria-hidden="true">edit</span>
            </button>
            <button
              type="button"
              class="wb-sel-btn danger"
              data-testid="wb-sel-delete"
              :title="t('whiteboard.sel_delete')"
              :aria-label="t('whiteboard.sel_delete')"
              @click="emit('deleteStroke', selectedStroke.id)"
            >
              <span class="material-icons" aria-hidden="true">delete</span>
            </button>
          </motion.div>
        </div>
      </MotionPresence>

      <!-- 直接在画板上原地打字的透明玻璃内联编辑器 -->
      <MotionPresence>
        <div
          v-if="inlineTextState.visible"
          key="wb-inline-text-anchor"
          class="wb-inline-text-anchor"
          :style="{
            left: `${Math.min(90, Math.max(10, inlineTextState.viewPt.x * 100))}%`,
            top: `${Math.min(88, Math.max(12, inlineTextState.viewPt.y * 100))}%`
          }"
        >
          <motion.div
            class="wb-inline-text-editor"
            data-testid="wb-inline-text-editor"
            :style="{ '--inline-text-color': inlineTextState.color }"
            v-bind="INLINE_REVEAL"
            @pointerdown.stop
          >
            <label for="wb-inline-text-input" class="sr-only">{{ t('whiteboard.tool_text') }}</label>
            <textarea
              id="wb-inline-text-input"
              ref="textInputRef"
              v-model="inlineTextState.text"
              rows="1"
              maxlength="120"
              data-testid="wb-inline-text-input"
              class="wb-inline-textarea"
              :style="{
                fontSize: `${inlineTextState.width >= 8 ? 18 : inlineTextState.width <= 3 ? 12 : 15}px`
              }"
              :placeholder="t('whiteboard.text_prompt_placeholder')"
              @input="syncInlineTextareaSize"
              @compositionend="onInlineCompositionEnd"
              @keydown="onInlineTextKeyDown"
              @blur="onInlineTextBlur"
            ></textarea>
            <div class="wb-inline-actions">
              <button
                type="button"
                class="wb-inline-btn confirm"
                data-testid="wb-inline-text-confirm"
                :title="t('whiteboard.text_confirm')"
                :aria-label="t('whiteboard.text_confirm')"
                @pointerdown.prevent="markSuppressBlurCommit"
                @click="commitInlineText"
              >
                <span class="material-icons" aria-hidden="true">check</span>
              </button>
              <button
                type="button"
                class="wb-inline-btn cancel"
                data-testid="wb-inline-text-cancel"
                :title="t('dashboard.btn_cancel')"
                :aria-label="t('dashboard.btn_cancel')"
                @pointerdown.prevent="markSuppressBlurCommit"
                @click="cancelInlineText"
              >
                <span class="material-icons" aria-hidden="true">close</span>
              </button>
            </div>
          </motion.div>
        </div>
      </MotionPresence>

      <!-- 底部轻量状态微胶囊：格网坐标 + 上下文提示 -->
      <div class="wb-canvas-status" data-testid="wb-canvas-status">
        <span v-if="hoverTileLabel" class="wb-status-tile">{{ hoverTileLabel }}</span>
        <span class="wb-status-hint">{{ canvasStatusText }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wb-canvas-stage {
  flex: 1;
  min-width: 0;
  min-height: 300px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  position: relative;
  user-select: none;
}

.wb-canvas-frame {
  position: relative;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: var(--shadow-2);
  background: var(--background);
}

.wb-field-canvas {
  display: block;
  touch-action: none;
  cursor: crosshair;
}

.wb-field-canvas.cursor-select {
  cursor: grab;
}

.wb-field-canvas.cursor-select:active {
  cursor: grabbing;
}

.wb-field-canvas.cursor-eraser {
  cursor: cell;
}

.wb-field-canvas.cursor-text {
  cursor: text;
}

.wb-sim-hud {
  position: absolute;
  top: 10px;
  right: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--popover);
  border: 1px solid var(--status-success-border);
  color: var(--primary);
  font-size: 11px;
  font-weight: 700;
  box-shadow: var(--shadow-2);
  z-index: 15;
}

.wb-sim-scrubber {
  width: 78px;
  accent-color: var(--primary);
  cursor: pointer;
}

.wb-sim-ctrl-btn,
.wb-sim-speed-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--surface-elevated);
  color: var(--foreground);
  font-size: 10.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.wb-sim-text {
  min-width: 30px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.wb-sim-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--primary);
}

.wb-sim-dot.paused {
  background: var(--status-warning);
  animation: none;
}

@media (prefers-reduced-motion: no-preference) {
  .wb-sim-dot {
    animation: wb-sim-pulse var(--motion-duration-slow) var(--motion-ease-in-out) infinite alternate;
  }
}

@keyframes wb-sim-pulse {
  from {
    opacity: 0.45;
  }
  to {
    opacity: 1;
  }
}

.wb-sim-stop-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1px solid var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error);
  cursor: pointer;
}

.wb-sim-stop-btn:hover {
  background: var(--status-error);
  color: var(--g-950);
}

.wb-selection-anchor {
  position: absolute;
  transform: translate(-50%, -100%);
  z-index: 18;
}

.wb-selection-bar {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 6px;
  border-radius: 9px;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-2);
}

.wb-sel-step {
  font-family: var(--font-numeric);
  font-size: 11px;
  font-weight: 800;
  color: var(--primary);
  padding: 0 4px;
}

.wb-sel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: var(--surface-elevated);
  color: var(--foreground);
  cursor: pointer;
}

.wb-sel-btn .material-icons {
  font-size: 15px;
}

.wb-sel-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.wb-sel-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.wb-sel-btn.danger:hover:not(:disabled) {
  border-color: var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error);
}

.wb-inline-text-anchor {
  position: absolute;
  transform: translate(-50%, -50%);
  z-index: 22;
}

.wb-inline-text-editor {
  position: relative;
  transform-origin: center center;
  display: inline-flex;
  align-items: flex-start;
  gap: 4px;
  padding: 4px 6px;
  /* Why: Avoid backdrop-filter blur over interactive 2D/canvas field stage */
  background: rgb(11 14 16 / 0.94);
  border: 1.5px solid var(--inline-text-color, var(--primary));
  border-radius: 8px;
  box-shadow: var(--shadow-2);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

.wb-inline-textarea {
  min-width: 120px;
  max-width: 300px;
  padding: 2px 4px;
  font-family: var(--font-sans);
  font-weight: 700;
  line-height: 1.28;
  text-align: center;
  background: transparent;
  color: var(--inline-text-color, var(--primary));
  border: none;
  outline: none;
  resize: none;
  overflow: hidden;
}

.wb-inline-textarea::placeholder {
  color: var(--muted-foreground);
  font-weight: 500;
  font-size: 12px;
}

.wb-inline-actions {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.wb-inline-btn {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  border: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.wb-inline-btn .material-icons {
  font-size: 14px;
}

.wb-inline-btn.confirm {
  background: var(--primary);
  color: var(--on-primary);
}

.wb-inline-btn.cancel {
  background: var(--surface-hover);
  color: var(--g-200);
}

.wb-canvas-status {
  position: absolute;
  left: 10px;
  bottom: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgb(11 14 16 / 0.78);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  font-size: 10.5px;
  font-weight: 600;
  pointer-events: none;
  z-index: 12;
}

.wb-status-tile {
  font-family: var(--font-numeric);
  color: var(--primary);
  font-weight: 800;
}
</style>
