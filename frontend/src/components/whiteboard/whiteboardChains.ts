import type { StationType } from '@/types'
import {
  clamp01,
  interpolatePointAlongPolyline,
  toNormalizedHex,
  type NormalizedPoint,
  type RobotTokenState,
  type WhiteboardStroke
} from './useTacticalWhiteboard'

export type PathStrokeType = 'pen' | 'arrow' | 'dashed-arrow' | 'line'

export const ENDPOINT_SNAP_RADIUS = 0.045
export const CHAIN_BRIDGE_EPSILON = 0.008
export const LEGACY_CHAIN_JOIN_RADIUS = 0.055
export const ROBOT_CHAIN_MATCH_RADIUS = 0.16

export interface SnapAnchorTarget {
  strokeId: string
  which: 'start' | 'end'
  point: NormalizedPoint
  color: string
  chainId: string | null
  nextOrder: number
  distance: number
}

export interface ChainPlaybackSegment {
  kind: 'stroke' | 'bridge'
  strokeId: string
  points: NormalizedPoint[]
  length: number
  startT: number
  endT: number
}

export interface StrokeChain {
  chainId: string
  color: string
  strokes: WhiteboardStroke[]
  segments: ChainPlaybackSegment[]
  totalLength: number
}

export interface ChainEvalResult {
  strokeProgress: Record<string, number>
  activeStrokeId: string | null
  activeStepIndex: number
  bridges: Array<{
    from: NormalizedPoint
    to: NormalizedPoint
    progress: number
    strokeId: string
  }>
  headPose: {
    x: number
    y: number
    angleDeg: number
  } | null
}

export interface StrokeStepBadgeInfo {
  chainId: string
  step: number
  total: number
  isChained: boolean
}

export function isPathStroke(stroke: Pick<WhiteboardStroke, 'type'> | null | undefined): boolean {
  if (!stroke) return false
  return (
    stroke.type === 'pen' ||
    stroke.type === 'arrow' ||
    stroke.type === 'dashed-arrow' ||
    stroke.type === 'line'
  )
}

export function getStrokeStart(stroke: Pick<WhiteboardStroke, 'points'>): NormalizedPoint | null {
  if (!stroke.points || stroke.points.length === 0) return null
  const p = stroke.points[0]!
  return { x: clamp01(p.x), y: clamp01(p.y) }
}

export function getStrokeEnd(stroke: Pick<WhiteboardStroke, 'points'>): NormalizedPoint | null {
  if (!stroke.points || stroke.points.length === 0) return null
  const p = stroke.points[stroke.points.length - 1]!
  return { x: clamp01(p.x), y: clamp01(p.y) }
}

export function getPolylineLength(points: NormalizedPoint[]): number {
  if (!points || points.length < 2) return 0
  let total = 0
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    total += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return total
}

function getNextOrderForStroke(strokes: WhiteboardStroke[], stroke: WhiteboardStroke): number {
  if (!stroke.chainId) return 2
  let maxOrder = stroke.order ?? 1
  for (const s of strokes) {
    if (s.chainId === stroke.chainId && typeof s.order === 'number' && s.order > maxOrder) {
      maxOrder = s.order
    }
  }
  return maxOrder + 1
}

export function findEndpointSnapTarget(
  strokes: WhiteboardStroke[],
  pt: NormalizedPoint,
  options?: {
    snapRadius?: number
    activeColor?: string
    excludeStrokeId?: string
    includeStart?: boolean
    preferEnd?: boolean
  }
): SnapAnchorTarget | null {
  const radius = options?.snapRadius ?? ENDPOINT_SNAP_RADIUS
  const includeStart = options?.includeStart ?? true
  const preferEnd = options?.preferEnd ?? true
  const normalizedActiveColor = options?.activeColor
    ? toNormalizedHex(options.activeColor, options.activeColor).toLowerCase()
    : null

  let best: (SnapAnchorTarget & { score: number }) | null = null

  for (let idx = 0; idx < strokes.length; idx++) {
    const s = strokes[idx]!
    if (options?.excludeStrokeId && s.id === options.excludeStrokeId) continue
    if (!isPathStroke(s) || !s.points || s.points.length < 2) continue

    const sColor = toNormalizedHex(s.color, s.color).toLowerCase()
    const colorMatch = normalizedActiveColor !== null && sColor === normalizedActiveColor
    const endpoints: Array<{ which: 'start' | 'end'; point: NormalizedPoint | null }> = [
      { which: 'end', point: getStrokeEnd(s) }
    ]
    if (includeStart) {
      endpoints.push({ which: 'start', point: getStrokeStart(s) })
    }

    for (const ep of endpoints) {
      if (!ep.point) continue
      const dist = Math.hypot(pt.x - ep.point.x, pt.y - ep.point.y)
      if (dist > radius) continue

      // 综合优先级：首选终点(若 preferEnd) > 同色 > 较近距离 > 较新笔画
      const endBonus = preferEnd && ep.which === 'end' ? 1000 : 0
      const colorBonus = colorMatch ? 100 : 0
      const recencyBonus = (idx / Math.max(1, strokes.length)) * 10
      const distScore = (1 - dist / Math.max(1e-6, radius)) * 50
      const score = endBonus + colorBonus + distScore + recencyBonus

      if (!best || score > best.score) {
        best = {
          strokeId: s.id,
          which: ep.which,
          point: { x: ep.point.x, y: ep.point.y },
          color: s.color,
          chainId: s.chainId ?? null,
          nextOrder: getNextOrderForStroke(strokes, s),
          distance: dist,
          score
        }
      }
    }
  }

  if (!best) return null
  const { score: _score, ...result } = best
  return result
}

export function findLastChainableStroke(
  strokes: WhiteboardStroke[],
  activeColor: string,
  activeChainId?: string | null
): {
  stroke: WhiteboardStroke
  endPoint: NormalizedPoint
  chainId: string
  nextOrder: number
} | null {
  const pathStrokes = strokes.filter((s) => isPathStroke(s) && s.points && s.points.length >= 2)
  if (pathStrokes.length === 0) return null

  if (activeChainId) {
    const chainSiblings = pathStrokes.filter((s) => s.chainId === activeChainId)
    if (chainSiblings.length > 0) {
      const sorted = sortChainStrokes(chainSiblings, strokes)
      const tail = sorted[sorted.length - 1]!
      const endPt = getStrokeEnd(tail)
      if (endPt) {
        const maxOrder = sorted.reduce((m, s, i) => Math.max(m, s.order ?? i + 1), 0)
        return {
          stroke: tail,
          endPoint: endPt,
          chainId: activeChainId,
          nextOrder: maxOrder + 1
        }
      }
    }
  }

  const targetHex = toNormalizedHex(activeColor, activeColor).toLowerCase()
  for (let i = pathStrokes.length - 1; i >= 0; i--) {
    const s = pathStrokes[i]!
    const sHex = toNormalizedHex(s.color, s.color).toLowerCase()
    if (sHex === targetHex) {
      const endPt = getStrokeEnd(s)
      if (!endPt) continue
      const cid = s.chainId || `chain-${s.id}`
      const nextOrder = s.chainId ? getNextOrderForStroke(strokes, s) : 2
      return {
        stroke: s,
        endPoint: endPt,
        chainId: cid,
        nextOrder
      }
    }
  }

  return null
}

function sortChainStrokes(
  group: WhiteboardStroke[],
  allStrokes: WhiteboardStroke[]
): WhiteboardStroke[] {
  const indexMap = new Map<string, number>()
  allStrokes.forEach((s, idx) => indexMap.set(s.id, idx))

  const idSet = new Set(group.map((s) => s.id))
  const byId = new Map<string, WhiteboardStroke>(group.map((s) => [s.id, s]))

  // 计算防环拓扑深度（针对同链内通过 linkedFromId 衔接的情况）
  const depthMemo = new Map<string, number>()
  const getLinkedDepth = (id: string, visiting: Set<string>): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!
    if (visiting.has(id)) return 0
    const s = byId.get(id)
    if (!s || !s.linkedFromId || !idSet.has(s.linkedFromId)) {
      depthMemo.set(id, 0)
      return 0
    }
    visiting.add(id)
    const d = getLinkedDepth(s.linkedFromId, visiting) + 1
    visiting.delete(id)
    depthMemo.set(id, d)
    return d
  }

  for (const s of group) {
    getLinkedDepth(s.id, new Set())
  }

  return [...group].sort((a, b) => {
    const hasOrdA = typeof a.order === 'number'
    const hasOrdB = typeof b.order === 'number'
    if (hasOrdA && hasOrdB && a.order !== b.order) {
      return a.order! - b.order!
    }
    const depthA = depthMemo.get(a.id) ?? 0
    const depthB = depthMemo.get(b.id) ?? 0
    if (depthA !== depthB) {
      return depthA - depthB
    }
    if (hasOrdA !== hasOrdB) {
      return hasOrdA ? -1 : 1
    }
    return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0)
  })
}

export function buildCompositeChainFromStrokes(
  chainId: string,
  orderedStrokes: WhiteboardStroke[]
): StrokeChain {
  const valid = orderedStrokes.filter((s) => isPathStroke(s) && s.points && s.points.length >= 2)
  const rawSegments: Array<Omit<ChainPlaybackSegment, 'startT' | 'endT'> & { weight: number }> = []

  for (let i = 0; i < valid.length; i++) {
    const cur = valid[i]!
    const curStart = getStrokeStart(cur)!
    if (i > 0) {
      const prevEnd = getStrokeEnd(valid[i - 1]!)!
      const bridgeDist = Math.hypot(curStart.x - prevEnd.x, curStart.y - prevEnd.y)
      if (bridgeDist > CHAIN_BRIDGE_EPSILON) {
        rawSegments.push({
          kind: 'bridge',
          strokeId: cur.id,
          points: [prevEnd, curStart],
          length: bridgeDist,
          weight: Math.max(0.015, bridgeDist)
        })
      }
    }
    const strokeLen = getPolylineLength(cur.points)
    rawSegments.push({
      kind: 'stroke',
      strokeId: cur.id,
      points: cur.points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })),
      length: strokeLen,
      weight: Math.max(0.02, strokeLen)
    })
  }

  const totalWeight = rawSegments.reduce((sum, seg) => sum + seg.weight, 0)
  const totalLength = rawSegments.reduce((sum, seg) => sum + seg.length, 0)

  let cursor = 0
  const segments: ChainPlaybackSegment[] = rawSegments.map((seg, idx) => {
    const startT = totalWeight > 0 ? cursor / totalWeight : 0
    cursor += seg.weight
    const endT = idx === rawSegments.length - 1 ? 1 : totalWeight > 0 ? cursor / totalWeight : 1
    return {
      kind: seg.kind,
      strokeId: seg.strokeId,
      points: seg.points,
      length: seg.length,
      startT,
      endT
    }
  })

  return {
    chainId,
    color: valid[0]?.color || '#FF5D52',
    strokes: valid,
    segments,
    totalLength
  }
}

export function buildStrokeChains(strokes: WhiteboardStroke[]): StrokeChain[] {
  const pathStrokes = strokes.filter((s) => isPathStroke(s) && s.points && s.points.length >= 2)
  if (pathStrokes.length === 0) return []

  const groups = new Map<string, WhiteboardStroke[]>()
  const groupOrder: string[] = []

  const ensureGroup = (id: string) => {
    if (!groups.has(id)) {
      groups.set(id, [])
      groupOrder.push(id)
    }
    return groups.get(id)!
  }

  for (const s of pathStrokes) {
    if (s.chainId) {
      ensureGroup(s.chainId).push(s)
      continue
    }

    // 兼容历史/未显式标记 chainId 的笔画：若起点紧贴已有链尾终点，则自动归入该链
    const startPt = getStrokeStart(s)!
    const sHex = toNormalizedHex(s.color, s.color).toLowerCase()
    let bestChainId: string | null = null
    let bestDist = Infinity
    let bestSameColor = false

    for (const cid of groupOrder) {
      const list = groups.get(cid)!
      const tail = list[list.length - 1]!
      const tailEnd = getStrokeEnd(tail)
      if (!tailEnd) continue
      const d = Math.hypot(startPt.x - tailEnd.x, startPt.y - tailEnd.y)
      if (d > LEGACY_CHAIN_JOIN_RADIUS) continue
      const sameColor = toNormalizedHex(tail.color, tail.color).toLowerCase() === sHex
      if (
        !bestChainId ||
        (sameColor && !bestSameColor) ||
        (sameColor === bestSameColor && d < bestDist)
      ) {
        bestChainId = cid
        bestDist = d
        bestSameColor = sameColor
      }
    }

    if (bestChainId) {
      ensureGroup(bestChainId).push(s)
    } else {
      ensureGroup(`single_${s.id}`).push(s)
    }
  }

  return groupOrder.map((cid) => {
    const rawList = groups.get(cid)!
    const sorted = sortChainStrokes(rawList, strokes)
    return buildCompositeChainFromStrokes(cid, sorted)
  })
}

export function getStrokeStepBadges(chains: StrokeChain[]): Map<string, StrokeStepBadgeInfo> {
  const map = new Map<string, StrokeStepBadgeInfo>()
  for (const ch of chains) {
    const total = ch.strokes.length
    ch.strokes.forEach((s, idx) => {
      map.set(s.id, {
        chainId: ch.chainId,
        step: idx + 1,
        total,
        isChained: total > 1
      })
    })
  }
  return map
}

export function evaluateChainAtProgress(chain: StrokeChain, progress: number): ChainEvalResult {
  const p = clamp01(progress)
  const strokeProgress: Record<string, number> = {}
  const bridges: ChainEvalResult['bridges'] = []

  for (const s of chain.strokes) {
    strokeProgress[s.id] = 0
  }

  if (chain.segments.length === 0) {
    return { strokeProgress, activeStrokeId: null, activeStepIndex: -1, bridges, headPose: null }
  }

  if (p >= 1) {
    for (const s of chain.strokes) {
      strokeProgress[s.id] = 1
    }
    for (const seg of chain.segments) {
      if (seg.kind === 'bridge') {
        bridges.push({
          from: seg.points[0]!,
          to: seg.points[seg.points.length - 1]!,
          progress: 1,
          strokeId: seg.strokeId
        })
      }
    }
    const lastSeg = chain.segments[chain.segments.length - 1]!
    const endInterp = interpolatePointAlongPolyline(lastSeg.points, 1)
    return {
      strokeProgress,
      activeStrokeId: chain.strokes[chain.strokes.length - 1]?.id ?? null,
      activeStepIndex: chain.strokes.length - 1,
      bridges,
      headPose: {
        x: endInterp.x,
        y: endInterp.y,
        angleDeg: endInterp.angleDeg
      }
    }
  }

  let activeStrokeId: string | null = null
  let headPose: ChainEvalResult['headPose'] = null

  for (const seg of chain.segments) {
    const span = Math.max(1e-6, seg.endT - seg.startT)
    if (p >= seg.endT) {
      if (seg.kind === 'stroke') {
        strokeProgress[seg.strokeId] = 1
      } else {
        bridges.push({
          from: seg.points[0]!,
          to: seg.points[seg.points.length - 1]!,
          progress: 1,
          strokeId: seg.strokeId
        })
      }
    } else if (p > seg.startT || (p === 0 && seg.startT === 0)) {
      const localT = clamp01((p - seg.startT) / span)
      if (seg.kind === 'stroke') {
        strokeProgress[seg.strokeId] = localT
        activeStrokeId = seg.strokeId
      } else {
        bridges.push({
          from: seg.points[0]!,
          to: seg.points[seg.points.length - 1]!,
          progress: localT,
          strokeId: seg.strokeId
        })
        activeStrokeId = seg.strokeId
      }
      if (!headPose) {
        const interp = interpolatePointAlongPolyline(seg.points, localT)
        headPose = {
          x: interp.x,
          y: interp.y,
          angleDeg: interp.angleDeg
        }
      }
    }
  }

  if (!headPose && chain.segments.length > 0) {
    const first = chain.segments[0]!
    const interp = interpolatePointAlongPolyline(first.points, 0)
    headPose = { x: interp.x, y: interp.y, angleDeg: interp.angleDeg }
  }

  const activeStepIndex = activeStrokeId
    ? chain.strokes.findIndex((s) => s.id === activeStrokeId)
    : -1

  return {
    strokeProgress,
    activeStrokeId,
    activeStepIndex,
    bridges,
    headPose
  }
}

export function resolveRobotChainForStation(
  _station: StationType,
  baseRobot: RobotTokenState,
  chains: StrokeChain[],
  stationColor: string
): StrokeChain | null {
  if (!chains || chains.length === 0) return null
  const targetHex = toNormalizedHex(stationColor, stationColor).toLowerCase()

  const colorMatchingChains: StrokeChain[] = []
  let bestNearColorChain: { chain: StrokeChain; dist: number } | null = null
  let bestNearAnyChain: { chain: StrokeChain; dist: number } | null = null

  for (const ch of chains) {
    if (ch.strokes.length === 0) continue
    const firstStart = getStrokeStart(ch.strokes[0]!)
    if (!firstStart) continue
    const dist = Math.hypot(firstStart.x - baseRobot.x, firstStart.y - baseRobot.y)
    const chHex = toNormalizedHex(ch.color, ch.color).toLowerCase()
    const isSameColor = chHex === targetHex

    if (isSameColor) {
      colorMatchingChains.push(ch)
      if (dist <= ROBOT_CHAIN_MATCH_RADIUS && (!bestNearColorChain || dist < bestNearColorChain.dist)) {
        bestNearColorChain = { chain: ch, dist }
      }
    }
    if (dist <= ROBOT_CHAIN_MATCH_RADIUS && (!bestNearAnyChain || dist < bestNearAnyChain.dist)) {
      bestNearAnyChain = { chain: ch, dist }
    }
  }

  if (bestNearColorChain) {
    return bestNearColorChain.chain
  }

  if (colorMatchingChains.length === 1) {
    return colorMatchingChains[0]!
  }

  if (colorMatchingChains.length > 1) {
    // 将同代表色的多段自由链按绘制顺序组合为连续推演路径
    const mergedStrokes = colorMatchingChains.flatMap((c) => c.strokes)
    return buildCompositeChainFromStrokes(`robot-color-${targetHex}`, mergedStrokes)
  }

  return bestNearAnyChain?.chain ?? null
}

export function hitTestStrokeEndpointHandle(
  stroke: WhiteboardStroke | null | undefined,
  pt: NormalizedPoint,
  radiusNorm = 0.036
): 'start' | 'end' | null {
  if (!stroke || !isPathStroke(stroke) || !stroke.points || stroke.points.length < 2) {
    return null
  }
  const endPt = getStrokeEnd(stroke)!
  if (Math.hypot(pt.x - endPt.x, pt.y - endPt.y) <= radiusNorm) {
    return 'end'
  }
  const startPt = getStrokeStart(stroke)!
  if (Math.hypot(pt.x - startPt.x, pt.y - startPt.y) <= radiusNorm) {
    return 'start'
  }
  return null
}
