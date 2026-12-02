import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import type { CadModelUnit } from '@/types/pitBox'

export type ThreeMfProgressCallback = (info: {
  phase: 'decompressing' | 'parsing' | 'building'
  percent: number | null
  detail?: string
}) => void

export interface ParsedThreeMfMeshPrimitive {
  name: string
  positions: Float32Array
  indices?: Uint16Array | Uint32Array
  colors?: Float32Array
  normals?: Float32Array
  boundingBox: {
    min: [number, number, number]
    max: [number, number, number]
  }
  boundingSphere: {
    center: [number, number, number]
    radius: number
  }
  colorHex: number
  opacity: number
  roughness: number
  metalness: number
  vertexColors: boolean
  flatShading: boolean
}

export interface ParsedThreeMfComponentRef {
  objectId: string
  modelPath?: string
  transform?: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
  ]
}

export interface ParsedThreeMfObjectResource {
  id: string
  name: string
  partNumber?: string
  primitives: ParsedThreeMfMeshPrimitive[]
  components: ParsedThreeMfComponentRef[]
}

export interface ParsedThreeMfBuildItem {
  objectId: string
  modelPath?: string
  partNumber?: string
  transform?: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
  ]
}

export interface ParsedThreeMfModelPart {
  objects: Record<string, ParsedThreeMfObjectResource>
  build: ParsedThreeMfBuildItem[]
}

export interface ParsedThreeMfArchiveData {
  detectedUnit: CadModelUnit
  unitScale: number
  title?: string
  models: Record<string, ParsedThreeMfModelPart>
  rootModelKey: string
  totalTriangles: number
  totalObjects: number
}

interface BaseMaterialEntry {
  name: string
  colorHex: number
  opacity: number
  roughness: number
  metalness: number
  displayPropertiesId?: string
}

interface MetallicPropertyEntry {
  roughness: number
  metalness: number
}

interface ColorGroupEntry {
  colorsHex: number[]
  opacities: number[]
  linearRgb: Float32Array
  displayPropertiesId?: string
}

class Float32GrowBuffer {
  data: Float32Array
  length = 0

  constructor(initialCapacity = 1024) {
    this.data = new Float32Array(initialCapacity)
  }

  private ensure(extra: number) {
    const needed = this.length + extra
    if (needed <= this.data.length) return
    let nextCap = this.data.length * 2
    while (nextCap < needed) nextCap *= 2
    const next = new Float32Array(nextCap)
    next.set(this.data.subarray(0, this.length))
    this.data = next
  }

  push3(a: number, b: number, c: number) {
    this.ensure(3)
    const i = this.length
    this.data[i] = a
    this.data[i + 1] = b
    this.data[i + 2] = c
    this.length = i + 3
  }

  trim(): Float32Array {
    return this.data.slice(0, this.length)
  }
}

class Uint32GrowBuffer {
  data: Uint32Array
  length = 0

  constructor(initialCapacity = 1024) {
    this.data = new Uint32Array(initialCapacity)
  }

  private ensure(extra: number) {
    const needed = this.length + extra
    if (needed <= this.data.length) return
    let nextCap = this.data.length * 2
    while (nextCap < needed) nextCap *= 2
    const next = new Uint32Array(nextCap)
    next.set(this.data.subarray(0, this.length))
    this.data = next
  }

  push3(a: number, b: number, c: number) {
    this.ensure(3)
    const i = this.length
    this.data[i] = a
    this.data[i + 1] = b
    this.data[i + 2] = c
    this.length = i + 3
  }

  trim(): Uint32Array {
    return this.data.slice(0, this.length)
  }
}

class Int32GrowBuffer {
  data: Int32Array
  length = 0

  constructor(initialCapacity = 512) {
    this.data = new Int32Array(initialCapacity)
  }

  private ensure(needed: number) {
    if (needed <= this.data.length) return
    let nextCap = this.data.length * 2
    while (nextCap < needed) nextCap *= 2
    const next = new Int32Array(nextCap)
    next.set(this.data.subarray(0, this.length))
    this.data = next
  }

  fillUntil(count: number, value: number) {
    this.ensure(count)
    if (this.length < count) {
      this.data.fill(value, this.length, count)
      this.length = count
    }
  }

  push(val: number) {
    this.ensure(this.length + 1)
    this.data[this.length++] = val
  }
}

interface PendingMesh {
  vertices: Float32GrowBuffer
  triangles: Uint32GrowBuffer
  triangleCount: number
  hasPerTriProp: boolean
  triPidIdx: Int32GrowBuffer | null
  triP1: Int32GrowBuffer | null
  triP2: Int32GrowBuffer | null
  triP3: Int32GrowBuffer | null
}

interface PendingObject {
  id: string
  name: string
  partNumber?: string
  pid?: string
  pindex?: number
  mesh: PendingMesh | null
  components: ParsedThreeMfComponentRef[]
}

const DEFAULT_COLOR_HEX = 0xc3cbd1
const DEFAULT_ROUGHNESS = 0.42
const DEFAULT_METALNESS = 0.32

function normalizeArchivePath(raw: string | undefined | null): string {
  return (raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
}

function decodeXmlEntities(raw: string): string {
  if (!raw || raw.indexOf('&') === -1) return raw
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
}

function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4)
}

function parseHexColorRgba(raw: string | undefined): {
  colorHex: number
  opacity: number
  rLin: number
  gLin: number
  bLin: number
} {
  const s = (raw || '').trim()
  if (!s.startsWith('#') || (s.length !== 7 && s.length !== 9)) {
    const r = ((DEFAULT_COLOR_HEX >> 16) & 0xff) / 255
    const g = ((DEFAULT_COLOR_HEX >> 8) & 0xff) / 255
    const b = (DEFAULT_COLOR_HEX & 0xff) / 255
    return {
      colorHex: DEFAULT_COLOR_HEX,
      opacity: 1,
      rLin: srgbToLinearChannel(r),
      gLin: srgbToLinearChannel(g),
      bLin: srgbToLinearChannel(b)
    }
  }
  const rgbVal = parseInt(s.slice(1, 7), 16)
  const colorHex = Number.isFinite(rgbVal) ? rgbVal : DEFAULT_COLOR_HEX
  let opacity = 1
  if (s.length === 9) {
    const alpha = parseInt(s.slice(7, 9), 16)
    if (Number.isFinite(alpha)) {
      opacity = Math.max(0, Math.min(1, alpha / 255))
    }
  }
  const r = ((colorHex >> 16) & 0xff) / 255
  const g = ((colorHex >> 8) & 0xff) / 255
  const b = (colorHex & 0xff) / 255
  return {
    colorHex,
    opacity,
    rLin: srgbToLinearChannel(r),
    gLin: srgbToLinearChannel(g),
    bLin: srgbToLinearChannel(b)
  }
}

export function resolveThreeMfUnitInfo(unitRaw: string | undefined | null): {
  unit: CadModelUnit
  unitScale: number
} {
  const raw = (unitRaw || '').trim().toLowerCase()
  switch (raw) {
    case 'meter':
    case 'meters':
      return { unit: 'm', unitScale: 1 }
    case 'centimeter':
    case 'centimeters':
      return { unit: 'cm', unitScale: 1 }
    case 'inch':
    case 'inches':
      return { unit: 'in', unitScale: 1 }
    case 'foot':
    case 'feet':
      return { unit: 'in', unitScale: 12 }
    case 'micron':
    case 'microns':
      return { unit: 'mm', unitScale: 0.001 }
    case 'millimeter':
    case 'millimeters':
    default:
      return { unit: 'mm', unitScale: 1 }
  }
}

function fastParseFloat(src: string, start: number, end: number): number {
  let i = start
  while (i < end && src.charCodeAt(i) <= 32) i++
  while (end > i && src.charCodeAt(end - 1) <= 32) end--
  if (i >= end) return NaN

  let sign = 1
  const c0 = src.charCodeAt(i)
  if (c0 === 45) {
    sign = -1
    i++
  } else if (c0 === 43) {
    i++
  }

  let intPart = 0
  let fracPart = 0
  let fracDiv = 1
  let seenDigit = false
  let seenDot = false

  for (; i < end; i++) {
    const ch = src.charCodeAt(i)
    if (ch >= 48 && ch <= 57) {
      seenDigit = true
      const d = ch - 48
      if (!seenDot) {
        intPart = intPart * 10 + d
      } else if (fracDiv < 1e12) {
        fracPart = fracPart * 10 + d
        fracDiv *= 10
      }
    } else if (ch === 46 && !seenDot) {
      seenDot = true
    } else if (ch === 101 || ch === 69) {
      return Number(src.slice(start, end))
    } else {
      return Number(src.slice(start, end))
    }
  }

  if (!seenDigit) return NaN
  return sign * (intPart + fracPart / fracDiv)
}

function fastParseInt(src: string, start: number, end: number): number {
  let i = start
  while (i < end && src.charCodeAt(i) <= 32) i++
  while (end > i && src.charCodeAt(end - 1) <= 32) end--
  if (i >= end) return NaN

  let sign = 1
  const c0 = src.charCodeAt(i)
  if (c0 === 45) {
    sign = -1
    i++
  } else if (c0 === 43) {
    i++
  }

  let val = 0
  let seenDigit = false
  for (; i < end; i++) {
    const ch = src.charCodeAt(i)
    if (ch >= 48 && ch <= 57) {
      seenDigit = true
      val = val * 10 + (ch - 48)
    } else {
      return Number.parseInt(src.slice(start, end), 10)
    }
  }
  return seenDigit ? sign * val : NaN
}

function parseTransform12(
  raw: string | undefined,
  unitScale: number
):
  | [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number
    ]
  | undefined {
  if (!raw) return undefined
  const parts = raw.trim().split(/\s+/)
  if (parts.length < 12) return undefined
  const nums: number[] = []
  for (let i = 0; i < 12; i++) {
    const n = Number(parts[i])
    if (!Number.isFinite(n)) return undefined
    nums.push(n)
  }
  nums[9]! *= unitScale
  nums[10]! *= unitScale
  nums[11]! *= unitScale
  return nums as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
  ]
}

function computeBoundingBoxAndSphere(positions: Float32Array): {
  boundingBox: { min: [number, number, number]; max: [number, number, number] }
  boundingSphere: { center: [number, number, number]; radius: number }
} {
  if (positions.length < 3) {
    return {
      boundingBox: { min: [0, 0, 0], max: [0, 0, 0] },
      boundingSphere: { center: [0, 0, 0], radius: 0 }
    }
  }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity

  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i]!
    const y = positions[i + 1]!
    const z = positions[i + 2]!
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }

  if (!Number.isFinite(minX)) {
    return {
      boundingBox: { min: [0, 0, 0], max: [0, 0, 0] },
      boundingSphere: { center: [0, 0, 0], radius: 0 }
    }
  }

  const cx = (minX + maxX) * 0.5
  const cy = (minY + maxY) * 0.5
  const cz = (minZ + maxZ) * 0.5
  let maxRadiusSq = 0
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i]! - cx
    const dy = positions[i + 1]! - cy
    const dz = positions[i + 2]! - cz
    const dSq = dx * dx + dy * dy + dz * dz
    if (dSq > maxRadiusSq) maxRadiusSq = dSq
  }

  return {
    boundingBox: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ]
    },
    boundingSphere: {
      center: [cx, cy, cz],
      radius: Math.sqrt(maxRadiusSq)
    }
  }
}

interface ResolvedStyle {
  key: string
  colorHex: number
  opacity: number
  roughness: number
  metalness: number
  rLin: number
  gLin: number
  bLin: number
}

function makeDefaultStyle(): ResolvedStyle {
  const parsed = parseHexColorRgba('#C3CBD1')
  return {
    key: `default_${DEFAULT_COLOR_HEX}`,
    colorHex: DEFAULT_COLOR_HEX,
    opacity: 1,
    roughness: DEFAULT_ROUGHNESS,
    metalness: DEFAULT_METALNESS,
    rLin: parsed.rLin,
    gLin: parsed.gLin,
    bLin: parsed.bLin
  }
}

const FALLBACK_STYLE = makeDefaultStyle()

function resolveStyleForProperty(
  pid: string | undefined,
  pindex: number | undefined,
  basematerialsMap: Map<string, BaseMaterialEntry[]>,
  colorGroupsMap: Map<string, ColorGroupEntry>,
  metallicPropsMap: Map<string, MetallicPropertyEntry[]>
): ResolvedStyle {
  if (!pid) return FALLBACK_STYLE
  const idx = pindex !== undefined && pindex >= 0 ? pindex : 0

  const baseMats = basematerialsMap.get(pid)
  if (baseMats && baseMats.length > 0) {
    const entry = baseMats[idx] ?? baseMats[0]!
    let roughness = entry.roughness
    let metalness = entry.metalness
    if (entry.displayPropertiesId) {
      const mList = metallicPropsMap.get(entry.displayPropertiesId)
      const mEntry = mList?.[idx] ?? mList?.[0]
      if (mEntry) {
        roughness = mEntry.roughness
        metalness = mEntry.metalness
      }
    }
    const r = ((entry.colorHex >> 16) & 0xff) / 255
    const g = ((entry.colorHex >> 8) & 0xff) / 255
    const b = (entry.colorHex & 0xff) / 255
    return {
      key: `${entry.colorHex.toString(16)}_${entry.opacity.toFixed(3)}_${roughness.toFixed(3)}_${metalness.toFixed(3)}`,
      colorHex: entry.colorHex,
      opacity: entry.opacity,
      roughness,
      metalness,
      rLin: srgbToLinearChannel(r),
      gLin: srgbToLinearChannel(g),
      bLin: srgbToLinearChannel(b)
    }
  }

  const colorGroup = colorGroupsMap.get(pid)
  if (colorGroup && colorGroup.colorsHex.length > 0) {
    const safeIdx = idx < colorGroup.colorsHex.length ? idx : 0
    const colorHex = colorGroup.colorsHex[safeIdx]!
    const opacity = colorGroup.opacities[safeIdx] ?? 1
    let roughness = DEFAULT_ROUGHNESS
    let metalness = DEFAULT_METALNESS
    if (colorGroup.displayPropertiesId) {
      const mList = metallicPropsMap.get(colorGroup.displayPropertiesId)
      const mEntry = mList?.[safeIdx] ?? mList?.[0]
      if (mEntry) {
        roughness = mEntry.roughness
        metalness = mEntry.metalness
      }
    }
    return {
      key: `${colorHex.toString(16)}_${opacity.toFixed(3)}_${roughness.toFixed(3)}_${metalness.toFixed(3)}`,
      colorHex,
      opacity,
      roughness,
      metalness,
      rLin: colorGroup.linearRgb[safeIdx * 3]!,
      gLin: colorGroup.linearRgb[safeIdx * 3 + 1]!,
      bLin: colorGroup.linearRgb[safeIdx * 3 + 2]!
    }
  }

  return FALLBACK_STYLE
}

function finalizeObjectPrimitives(
  obj: PendingObject,
  pidTable: string[],
  basematerialsMap: Map<string, BaseMaterialEntry[]>,
  colorGroupsMap: Map<string, ColorGroupEntry>,
  metallicPropsMap: Map<string, MetallicPropertyEntry[]>
): ParsedThreeMfMeshPrimitive[] {
  const mesh = obj.mesh
  if (!mesh || mesh.triangleCount === 0 || mesh.vertices.length < 9) {
    return []
  }

  const triCount = mesh.triangleCount
  const vertCount = Math.floor(mesh.vertices.length / 3)
  const rawVertices = mesh.vertices.trim()
  const rawTriangles = mesh.triangles.trim()

  const defaultObjStyle = resolveStyleForProperty(
    obj.pid,
    obj.pindex,
    basematerialsMap,
    colorGroupsMap,
    metallicPropsMap
  )

  // Fast path: no per-triangle pid/pindex overrides anywhere in this mesh
  if (!mesh.hasPerTriProp) {
    const indices = vertCount <= 65535 ? new Uint16Array(rawTriangles) : rawTriangles
    const bounds = computeBoundingBoxAndSphere(rawVertices)
    return [
      {
        name: obj.name || 'Part',
        positions: rawVertices,
        indices,
        boundingBox: bounds.boundingBox,
        boundingSphere: bounds.boundingSphere,
        colorHex: defaultObjStyle.colorHex,
        opacity: defaultObjStyle.opacity,
        roughness: defaultObjStyle.roughness,
        metalness: defaultObjStyle.metalness,
        vertexColors: false,
        flatShading: true
      }
    ]
  }

  const triPidIdx = mesh.triPidIdx?.data
  const triP1 = mesh.triP1?.data
  const triP2 = mesh.triP2?.data
  const triP3 = mesh.triP3?.data

  let hasGradientVertexColors = false
  const styleGroups = new Map<string, { style: ResolvedStyle; triIndices: number[] }>()

  for (let t = 0; t < triCount; t++) {
    const pidIdx = triPidIdx && t < (mesh.triPidIdx?.length ?? 0) ? triPidIdx[t]! : -1
    const pid = pidIdx >= 0 ? pidTable[pidIdx] : obj.pid

    const p1Raw = triP1 && t < (mesh.triP1?.length ?? 0) ? triP1[t]! : -1
    const p1 = p1Raw >= 0 ? p1Raw : obj.pindex ?? 0

    const p2Raw = triP2 && t < (mesh.triP2?.length ?? 0) ? triP2[t]! : -1
    const p3Raw = triP3 && t < (mesh.triP3?.length ?? 0) ? triP3[t]! : -1

    if ((p2Raw >= 0 && p2Raw !== p1) || (p3Raw >= 0 && p3Raw !== p1)) {
      hasGradientVertexColors = true
      break
    }

    const style = resolveStyleForProperty(
      pid,
      p1,
      basematerialsMap,
      colorGroupsMap,
      metallicPropsMap
    )
    let bucket = styleGroups.get(style.key)
    if (!bucket) {
      bucket = { style, triIndices: [] }
      styleGroups.set(style.key, bucket)
    }
    bucket.triIndices.push(t)
  }

  // Uniform single resolved style across all triangles (very common in 3MF exports where p1="0" repeats object pid/pindex)
  if (!hasGradientVertexColors && styleGroups.size === 1) {
    const onlyBucket = Array.from(styleGroups.values())[0]!
    const indices = vertCount <= 65535 ? new Uint16Array(rawTriangles) : rawTriangles
    const bounds = computeBoundingBoxAndSphere(rawVertices)
    return [
      {
        name: obj.name || 'Part',
        positions: rawVertices,
        indices,
        boundingBox: bounds.boundingBox,
        boundingSphere: bounds.boundingSphere,
        colorHex: onlyBucket.style.colorHex,
        opacity: onlyBucket.style.opacity,
        roughness: onlyBucket.style.roughness,
        metalness: onlyBucket.style.metalness,
        vertexColors: false,
        flatShading: true
      }
    ]
  }

  // Up to 8 discrete face colors/materials: split into compact indexed sub-primitives
  if (!hasGradientVertexColors && styleGroups.size > 1 && styleGroups.size <= 8) {
    const primitives: ParsedThreeMfMeshPrimitive[] = []
    let groupIdx = 0
    for (const bucket of styleGroups.values()) {
      const remap = new Int32Array(vertCount)
      remap.fill(-1)
      const subVerts: number[] = []
      const subIndices = new Uint32Array(bucket.triIndices.length * 3)
      let nextVertIdx = 0

      for (let i = 0; i < bucket.triIndices.length; i++) {
        const t = bucket.triIndices[i]!
        for (let k = 0; k < 3; k++) {
          const origV = rawTriangles[t * 3 + k]!
          let mapped = origV < vertCount ? remap[origV]! : -1
          if (mapped === -1) {
            mapped = nextVertIdx++
            if (origV < vertCount) remap[origV] = mapped
            subVerts.push(
              rawVertices[origV * 3] ?? 0,
              rawVertices[origV * 3 + 1] ?? 0,
              rawVertices[origV * 3 + 2] ?? 0
            )
          }
          subIndices[i * 3 + k] = mapped
        }
      }

      const positions = new Float32Array(subVerts)
      const indices = nextVertIdx <= 65535 ? new Uint16Array(subIndices) : subIndices
      const bounds = computeBoundingBoxAndSphere(positions)
      primitives.push({
        name: groupIdx === 0 ? obj.name || 'Part' : `${obj.name || 'Part'}_${groupIdx}`,
        positions,
        indices,
        boundingBox: bounds.boundingBox,
        boundingSphere: bounds.boundingSphere,
        colorHex: bucket.style.colorHex,
        opacity: bucket.style.opacity,
        roughness: bucket.style.roughness,
        metalness: bucket.style.metalness,
        vertexColors: false,
        flatShading: true
      })
      groupIdx++
    }
    return primitives
  }

  // Per-vertex color fallback (>8 colors or per-corner gradient)
  const positions = new Float32Array(triCount * 9)
  const colors = new Float32Array(triCount * 9)
  for (let t = 0; t < triCount; t++) {
    const v1 = rawTriangles[t * 3]!
    const v2 = rawTriangles[t * 3 + 1]!
    const v3 = rawTriangles[t * 3 + 2]!

    const pBase = t * 9
    positions[pBase] = rawVertices[v1 * 3] ?? 0
    positions[pBase + 1] = rawVertices[v1 * 3 + 1] ?? 0
    positions[pBase + 2] = rawVertices[v1 * 3 + 2] ?? 0
    positions[pBase + 3] = rawVertices[v2 * 3] ?? 0
    positions[pBase + 4] = rawVertices[v2 * 3 + 1] ?? 0
    positions[pBase + 5] = rawVertices[v2 * 3 + 2] ?? 0
    positions[pBase + 6] = rawVertices[v3 * 3] ?? 0
    positions[pBase + 7] = rawVertices[v3 * 3 + 1] ?? 0
    positions[pBase + 8] = rawVertices[v3 * 3 + 2] ?? 0

    const pidIdx = triPidIdx && t < (mesh.triPidIdx?.length ?? 0) ? triPidIdx[t]! : -1
    const pid = pidIdx >= 0 ? pidTable[pidIdx] : obj.pid
    const p1Raw = triP1 && t < (mesh.triP1?.length ?? 0) ? triP1[t]! : -1
    const p1 = p1Raw >= 0 ? p1Raw : obj.pindex ?? 0
    const p2Raw = triP2 && t < (mesh.triP2?.length ?? 0) ? triP2[t]! : -1
    const p3Raw = triP3 && t < (mesh.triP3?.length ?? 0) ? triP3[t]! : -1

    const s1 = resolveStyleForProperty(pid, p1, basematerialsMap, colorGroupsMap, metallicPropsMap)
    const s2 =
      p2Raw >= 0 && p2Raw !== p1
        ? resolveStyleForProperty(pid, p2Raw, basematerialsMap, colorGroupsMap, metallicPropsMap)
        : s1
    const s3 =
      p3Raw >= 0 && p3Raw !== p1
        ? resolveStyleForProperty(pid, p3Raw, basematerialsMap, colorGroupsMap, metallicPropsMap)
        : s1

    colors[pBase] = s1.rLin
    colors[pBase + 1] = s1.gLin
    colors[pBase + 2] = s1.bLin
    colors[pBase + 3] = s2.rLin
    colors[pBase + 4] = s2.gLin
    colors[pBase + 5] = s2.bLin
    colors[pBase + 6] = s3.rLin
    colors[pBase + 7] = s3.gLin
    colors[pBase + 8] = s3.bLin
  }

  const bounds = computeBoundingBoxAndSphere(positions)
  return [
    {
      name: obj.name || 'Part',
      positions,
      colors,
      boundingBox: bounds.boundingBox,
      boundingSphere: bounds.boundingSphere,
      colorHex: 0xffffff,
      opacity: 1,
      roughness: DEFAULT_ROUGHNESS,
      metalness: DEFAULT_METALNESS,
      vertexColors: true,
      flatShading: true
    }
  ]
}

function parseAttributes(
  tagBody: string,
  targetAttr?: string
): Record<string, string> & { __target?: string } {
  const attrs: Record<string, string> = {}
  const len = tagBody.length
  let i = 0
  while (i < len) {
    while (i < len && tagBody.charCodeAt(i) <= 32) i++
    if (i >= len) break
    if (tagBody.charCodeAt(i) === 47) {
      i++
      continue
    }
    const nameStart = i
    while (i < len) {
      const c = tagBody.charCodeAt(i)
      if (c <= 32 || c === 61 || c === 47) break
      i++
    }
    const name = tagBody.slice(nameStart, i)
    while (i < len && tagBody.charCodeAt(i) <= 32) i++
    if (i >= len) break
    if (tagBody.charCodeAt(i) !== 61) {
      if (i === nameStart) i++
      continue
    }
    i++ // skip '='
    while (i < len && tagBody.charCodeAt(i) <= 32) i++
    if (i >= len) break
    const quote = tagBody.charCodeAt(i)
    if (quote !== 34 && quote !== 39) {
      i++
      continue
    }
    i++
    const valStart = i
    while (i < len && tagBody.charCodeAt(i) !== quote) i++
    const val = tagBody.slice(valStart, i)
    if (i < len) i++

    attrs[name] = val
    const colon = name.indexOf(':')
    if (colon >= 0) {
      const localName = name.slice(colon + 1)
      if (attrs[localName] === undefined) {
        attrs[localName] = val
      }
    }
    if (targetAttr && (name === targetAttr || name.endsWith(`:${targetAttr}`))) {
      attrs.__target = val
    }
  }
  return attrs
}

function findAttrSpan(
  tag: string,
  attrName: string,
  searchFrom: number
): { start: number; end: number } | null {
  const len = tag.length
  let i = searchFrom
  const targetLen = attrName.length
  while (i < len) {
    while (i < len && tag.charCodeAt(i) <= 32) i++
    if (i >= len) return null
    const c0 = tag.charCodeAt(i)
    if (c0 === 47 || c0 === 62) return null
    const nameStart = i
    while (i < len) {
      const c = tag.charCodeAt(i)
      if (c <= 32 || c === 61 || c === 47 || c === 62) break
      i++
    }
    const nameEnd = i
    while (i < len && tag.charCodeAt(i) <= 32) i++
    if (i >= len) return null
    const cEq = tag.charCodeAt(i)
    if (cEq === 47 || cEq === 62) return null
    if (cEq !== 61) {
      if (i === nameStart) i++
      continue
    }
    i++ // '='
    while (i < len && tag.charCodeAt(i) <= 32) i++
    if (i >= len) return null
    const quote = tag.charCodeAt(i)
    if (quote !== 34 && quote !== 39) {
      i++
      continue
    }
    i++
    const valStart = i
    while (i < len && tag.charCodeAt(i) !== quote) i++
    const valEnd = i
    if (i < len) i++

    if (nameEnd - nameStart === targetLen && tag.startsWith(attrName, nameStart)) {
      return { start: valStart, end: valEnd }
    }
  }
  return null
}

function parseRelsTargetModel(relsText: string): string | null {
  const relRegex = /<Relationship\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = relRegex.exec(relsText)) !== null) {
    const attrs = parseAttributes(match[1] || '')
    const target = attrs.Target || attrs.target || ''
    const type = attrs.Type || attrs.type || ''
    if (
      target.toLowerCase().endsWith('.model') &&
      (!type || type.toLowerCase().includes('3dmodel'))
    ) {
      return normalizeArchivePath(target)
    }
  }
  return null
}

function parseModelSettingsNames(configText: string): Map<string, string> {
  const out = new Map<string, string>()
  const objRegex = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi
  let objMatch: RegExpExecArray | null
  while ((objMatch = objRegex.exec(configText)) !== null) {
    const objAttrs = parseAttributes(objMatch[1] || '')
    const id = objAttrs.id
    if (!id) continue
    const body = objMatch[2] || ''
    const metaRegex = /<metadata\b([^>]*)\/?>/gi
    let metaMatch: RegExpExecArray | null
    while ((metaMatch = metaRegex.exec(body)) !== null) {
      const metaAttrs = parseAttributes(metaMatch[1] || '')
      if ((metaAttrs.key || '').toLowerCase() === 'name' && metaAttrs.value) {
        out.set(id, decodeXmlEntities(metaAttrs.value).trim())
        break
      }
    }
  }
  return out
}

function parseSingleModelPart(
  bytes: Uint8Array,
  options: {
    modelKey: string
    isRoot: boolean
    settingsNames: Map<string, string>
    progressOffset: number
    progressSpan: number
    onProgress?: ThreeMfProgressCallback
  }
): {
  unit: CadModelUnit
  unitScale: number
  title?: string
  part: ParsedThreeMfModelPart
  triangleCount: number
  objectCount: number
} {
  const basematerialsMap = new Map<string, BaseMaterialEntry[]>()
  const colorGroupsMap = new Map<string, ColorGroupEntry>()
  const metallicPropsMap = new Map<string, MetallicPropertyEntry[]>()
  const pendingObjects = new Map<string, PendingObject>()
  const finalizedObjects: Record<string, ParsedThreeMfObjectResource> = {}
  const buildItems: ParsedThreeMfBuildItem[] = []

  const pidTable: string[] = []
  const pidIndexMap = new Map<string, number>()
  const getPidIndex = (pid: string): number => {
    let idx = pidIndexMap.get(pid)
    if (idx === undefined) {
      idx = pidTable.length
      pidTable.push(pid)
      pidIndexMap.set(pid, idx)
    }
    return idx
  }

  let unit: CadModelUnit = 'mm'
  let unitScale = 1
  let title: string | undefined
  let parsedModelTag = false
  let resourcesFinalized = false
  let totalTriangles = 0
  let totalObjects = 0

  let activeBaseMaterialId: string | null = null
  let activeColorGroupId: string | null = null
  let activeColorList: Array<{ colorHex: number; opacity: number; rLin: number; gLin: number; bLin: number }> = []
  let activeMetallicId: string | null = null
  let activeObject: PendingObject | null = null
  let activeMesh: PendingMesh | null = null
  let captureMetadataName: string | null = null

  const finalizeResources = () => {
    if (resourcesFinalized) return
    resourcesFinalized = true
    for (const [id, pending] of pendingObjects.entries()) {
      const primitives = finalizeObjectPrimitives(
        pending,
        pidTable,
        basematerialsMap,
        colorGroupsMap,
        metallicPropsMap
      )
      // Release temporary raw vertex/triangle buffers immediately to minimize peak memory
      pending.mesh = null
      finalizedObjects[id] = {
        id: pending.id,
        name: pending.name,
        partNumber: pending.partNumber,
        primitives,
        components: pending.components
      }
    }
    pendingObjects.clear()
  }

  const processSegment = (segment: string) => {
    let pos = 0
    const segLen = segment.length
    while (pos < segLen) {
      const lt = segment.indexOf('<', pos)
      if (lt === -1) break
      if (captureMetadataName === 'Title' && lt > pos) {
        const text = decodeXmlEntities(segment.slice(pos, lt)).trim()
        if (text) title = text
      }
      if (lt + 1 >= segLen) break

      // Skip comments and processing instructions / declarations
      const nextCh = segment.charCodeAt(lt + 1)
      if (nextCh === 33) {
        // <!-- ... --> or <![CDATA[...]]>
        if (segment.startsWith('<!--', lt)) {
          const endComment = segment.indexOf('-->', lt + 4)
          pos = endComment === -1 ? segLen : endComment + 3
          continue
        }
        const gt = segment.indexOf('>', lt + 2)
        pos = gt === -1 ? segLen : gt + 1
        continue
      }
      if (nextCh === 63) {
        const gt = segment.indexOf('?>', lt + 2)
        pos = gt === -1 ? segLen : gt + 2
        continue
      }

      const gt = segment.indexOf('>', lt + 1)
      if (gt === -1) break

      // Fast path for vertex & triangle hot loop!
      if (activeMesh) {
        if (segment.startsWith('<vertex', lt)) {
          const after = segment.charCodeAt(lt + 7)
          if (after <= 32 || after === 47 || after === 62) {
            const afterName = lt + 7
            const xSpan = findAttrSpan(segment, 'x', afterName)
            const ySpan = findAttrSpan(segment, 'y', afterName)
            const zSpan = findAttrSpan(segment, 'z', afterName)
            if (xSpan && ySpan && zSpan) {
              const x = fastParseFloat(segment, xSpan.start, xSpan.end)
              const y = fastParseFloat(segment, ySpan.start, ySpan.end)
              const z = fastParseFloat(segment, zSpan.start, zSpan.end)
              if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
                activeMesh.vertices.push3(x * unitScale, y * unitScale, z * unitScale)
              }
            }
            pos = gt + 1
            continue
          }
        }
        if (segment.startsWith('<triangle', lt)) {
          const after = segment.charCodeAt(lt + 9)
          if (after <= 32 || after === 47 || after === 62) {
            const afterName = lt + 9
            const v1Span = findAttrSpan(segment, 'v1', afterName)
            const v2Span = findAttrSpan(segment, 'v2', afterName)
            const v3Span = findAttrSpan(segment, 'v3', afterName)
            if (v1Span && v2Span && v3Span) {
              const v1 = fastParseInt(segment, v1Span.start, v1Span.end)
              const v2 = fastParseInt(segment, v2Span.start, v2Span.end)
              const v3 = fastParseInt(segment, v3Span.start, v3Span.end)
              if (v1 >= 0 && v2 >= 0 && v3 >= 0) {
                const tIdx = activeMesh.triangleCount
                activeMesh.triangles.push3(v1, v2, v3)
                activeMesh.triangleCount = tIdx + 1
                totalTriangles++

                const pidSpan = findAttrSpan(segment, 'pid', afterName)
                const p1Span = findAttrSpan(segment, 'p1', afterName)
                const p2Span = findAttrSpan(segment, 'p2', afterName)
                const p3Span = findAttrSpan(segment, 'p3', afterName)
                if (pidSpan || p1Span || p2Span || p3Span) {
                  activeMesh.hasPerTriProp = true
                  if (pidSpan) {
                    if (!activeMesh.triPidIdx) activeMesh.triPidIdx = new Int32GrowBuffer()
                    activeMesh.triPidIdx.fillUntil(tIdx, -1)
                    activeMesh.triPidIdx.push(getPidIndex(segment.slice(pidSpan.start, pidSpan.end)))
                  }
                  if (p1Span) {
                    if (!activeMesh.triP1) activeMesh.triP1 = new Int32GrowBuffer()
                    activeMesh.triP1.fillUntil(tIdx, -1)
                    activeMesh.triP1.push(fastParseInt(segment, p1Span.start, p1Span.end))
                  }
                  if (p2Span) {
                    if (!activeMesh.triP2) activeMesh.triP2 = new Int32GrowBuffer()
                    activeMesh.triP2.fillUntil(tIdx, -1)
                    activeMesh.triP2.push(fastParseInt(segment, p2Span.start, p2Span.end))
                  }
                  if (p3Span) {
                    if (!activeMesh.triP3) activeMesh.triP3 = new Int32GrowBuffer()
                    activeMesh.triP3.fillUntil(tIdx, -1)
                    activeMesh.triP3.push(fastParseInt(segment, p3Span.start, p3Span.end))
                  }
                }
              }
            }
            pos = gt + 1
            continue
          }
        }
      }

      const isClosing = nextCh === 47 // '/'
      const isSelfClosing = gt > lt + 1 && segment.charCodeAt(gt - 1) === 47
      const tagStart = isClosing ? lt + 2 : lt + 1
      let nameEnd = tagStart
      while (nameEnd < gt) {
        const c = segment.charCodeAt(nameEnd)
        if (c <= 32 || c === 47) break
        nameEnd++
      }
      const rawTagName = segment.slice(tagStart, nameEnd)
      const colonIdx = rawTagName.indexOf(':')
      const localName = (colonIdx >= 0 ? rawTagName.slice(colonIdx + 1) : rawTagName).toLowerCase()

      if (isClosing) {
        if (localName === 'metadata') {
          captureMetadataName = null
        } else if (localName === 'mesh') {
          activeMesh = null
        } else if (localName === 'object') {
          activeObject = null
          activeMesh = null
        } else if (localName === 'basematerials') {
          activeBaseMaterialId = null
        } else if (localName === 'colorgroup') {
          if (activeColorGroupId) {
            const entry = colorGroupsMap.get(activeColorGroupId)
            if (entry) {
              const len = activeColorList.length
              entry.colorsHex = new Array(len)
              entry.opacities = new Array(len)
              entry.linearRgb = new Float32Array(len * 3)
              for (let i = 0; i < len; i++) {
                const c = activeColorList[i]!
                entry.colorsHex[i] = c.colorHex
                entry.opacities[i] = c.opacity
                entry.linearRgb[i * 3] = c.rLin
                entry.linearRgb[i * 3 + 1] = c.gLin
                entry.linearRgb[i * 3 + 2] = c.bLin
              }
            }
          }
          activeColorGroupId = null
          activeColorList = []
        } else if (localName === 'pbmetallicdisplayproperties') {
          activeMetallicId = null
        } else if (localName === 'resources') {
          finalizeResources()
        }
        pos = gt + 1
        continue
      }

      const attrBodyEnd = isSelfClosing ? gt - 1 : gt
      const attrBody = attrBodyEnd > nameEnd ? segment.slice(nameEnd, attrBodyEnd) : ''

      if (localName === 'model' && !parsedModelTag) {
        parsedModelTag = true
        const attrs = parseAttributes(attrBody)
        const resolved = resolveThreeMfUnitInfo(attrs.unit)
        unit = resolved.unit
        unitScale = resolved.unitScale
      } else if (localName === 'metadata' && !isSelfClosing) {
        const attrs = parseAttributes(attrBody)
        captureMetadataName = attrs.name || null
      } else if (localName === 'basematerials') {
        const attrs = parseAttributes(attrBody)
        if (attrs.id) {
          basematerialsMap.set(attrs.id, [])
          activeBaseMaterialId = isSelfClosing ? null : attrs.id
        }
      } else if (localName === 'base' && activeBaseMaterialId) {
        const attrs = parseAttributes(attrBody)
        const list = basematerialsMap.get(activeBaseMaterialId)
        if (list) {
          const parsedColor = parseHexColorRgba(attrs.displaycolor)
          const dispId = attrs.displaypropertiesid
          let roughness = DEFAULT_ROUGHNESS
          let metalness = DEFAULT_METALNESS
          if (dispId) {
            const mList = metallicPropsMap.get(dispId)
            const mEntry = mList?.[list.length] ?? mList?.[0]
            if (mEntry) {
              roughness = mEntry.roughness
              metalness = mEntry.metalness
            }
          }
          list.push({
            name: decodeXmlEntities(attrs.name || ''),
            colorHex: parsedColor.colorHex,
            opacity: parsedColor.opacity,
            roughness,
            metalness,
            displayPropertiesId: dispId
          })
        }
      } else if (localName === 'colorgroup') {
        const attrs = parseAttributes(attrBody)
        if (attrs.id) {
          colorGroupsMap.set(attrs.id, {
            colorsHex: [],
            opacities: [],
            linearRgb: new Float32Array(0),
            displayPropertiesId: attrs.displaypropertiesid
          })
          activeColorGroupId = isSelfClosing ? null : attrs.id
          activeColorList = []
        }
      } else if (localName === 'color' && activeColorGroupId) {
        const attrs = parseAttributes(attrBody)
        activeColorList.push(parseHexColorRgba(attrs.color))
      } else if (localName === 'pbmetallicdisplayproperties') {
        const attrs = parseAttributes(attrBody)
        if (attrs.id) {
          metallicPropsMap.set(attrs.id, [])
          activeMetallicId = isSelfClosing ? null : attrs.id
        }
      } else if (localName === 'pbmetallic' && activeMetallicId) {
        const attrs = parseAttributes(attrBody)
        const list = metallicPropsMap.get(activeMetallicId)
        if (list) {
          const m = Number(attrs.metallicness)
          const r = Number(attrs.roughness)
          list.push({
            metalness: Number.isFinite(m) ? Math.max(0, Math.min(1, m)) : DEFAULT_METALNESS,
            roughness: Number.isFinite(r) ? Math.max(0.04, Math.min(1, r)) : DEFAULT_ROUGHNESS
          })
        }
      } else if (localName === 'object') {
        const attrs = parseAttributes(attrBody)
        const id = attrs.id
        if (id) {
          const settingsName = options.settingsNames.get(id)
          const decodedName = decodeXmlEntities(attrs.name || '').trim()
          const decodedPartNum = attrs.partnumber ? decodeXmlEntities(attrs.partnumber).trim() : undefined
          const pindexParsed = attrs.pindex !== undefined ? Number.parseInt(attrs.pindex, 10) : undefined
          const pending: PendingObject = {
            id,
            name: decodedName || settingsName || decodedPartNum || `Part_${id}`,
            partNumber: decodedPartNum,
            pid: attrs.pid,
            pindex: Number.isFinite(pindexParsed) ? pindexParsed : undefined,
            mesh: null,
            components: []
          }
          pendingObjects.set(id, pending)
          totalObjects++
          if (!isSelfClosing) {
            activeObject = pending
          }
        }
      } else if (localName === 'mesh' && activeObject && !isSelfClosing) {
        const pendingMesh: PendingMesh = {
          vertices: new Float32GrowBuffer(256),
          triangles: new Uint32GrowBuffer(256),
          triangleCount: 0,
          hasPerTriProp: false,
          triPidIdx: null,
          triP1: null,
          triP2: null,
          triP3: null
        }
        activeObject.mesh = pendingMesh
        activeMesh = pendingMesh
      } else if (localName === 'component' && activeObject) {
        const attrs = parseAttributes(attrBody, 'path')
        const objectId = attrs.objectid
        if (objectId) {
          activeObject.components.push({
            objectId,
            modelPath: attrs.__target ? normalizeArchivePath(attrs.__target) : undefined,
            transform: parseTransform12(attrs.transform, unitScale)
          })
        }
      } else if (localName === 'item') {
        const attrs = parseAttributes(attrBody, 'path')
        const objectId = attrs.objectid
        if (objectId) {
          buildItems.push({
            objectId,
            modelPath: attrs.__target ? normalizeArchivePath(attrs.__target) : undefined,
            partNumber: attrs.partnumber ? decodeXmlEntities(attrs.partnumber).trim() : undefined,
            transform: parseTransform12(attrs.transform, unitScale)
          })
        }
      }

      pos = gt + 1
    }
  }

  // Stream-decode XML in 4 MB chunks so peak string heap stays bounded even for 280MB+ 3MF files
  const CHUNK_SIZE = 4 * 1024 * 1024
  const decoder = new TextDecoder('utf-8')
  let carry = ''
  const totalBytes = bytes.byteLength

  for (let offset = 0; offset < totalBytes; offset += CHUNK_SIZE) {
    const end = Math.min(totalBytes, offset + CHUNK_SIZE)
    const isLast = end >= totalBytes
    const decoded = decoder.decode(bytes.subarray(offset, end), { stream: !isLast })
    const combined = carry + decoded

    if (isLast) {
      carry = ''
      processSegment(combined)
    } else {
      // Never split inside an unclosed XML comment or tag
      const lastCommentOpen = combined.lastIndexOf('<!--')
      const lastCommentClose = combined.lastIndexOf('-->')
      let cut = -1
      if (lastCommentOpen > lastCommentClose) {
        cut = lastCommentOpen
      } else {
        const lastGt = combined.lastIndexOf('>')
        cut = lastGt >= 0 ? lastGt + 1 : 0
      }

      if (cut > 0) {
        processSegment(combined.slice(0, cut))
        carry = combined.slice(cut)
      } else {
        carry = combined
      }
    }

    if (options.onProgress) {
      const frac = totalBytes > 0 ? end / totalBytes : 1
      const pct = Math.min(99, Math.round(options.progressOffset + frac * options.progressSpan))
      options.onProgress({
        phase: 'parsing',
        percent: pct,
        detail: `${totalObjects.toLocaleString()} parts · ${totalTriangles.toLocaleString()} tris`
      })
    }
  }

  if (carry) {
    processSegment(carry)
  }

  if (!parsedModelTag) {
    throw new Error(`Invalid 3MF model XML in ${options.modelKey}`)
  }

  // Fallback if <resources> was unclosed or absent
  finalizeResources()

  return {
    unit,
    unitScale,
    title,
    part: {
      objects: finalizedObjects,
      build: buildItems
    },
    triangleCount: totalTriangles,
    objectCount: totalObjects
  }
}

export function parseThreeMfArchiveBuffer(
  buffer: ArrayBuffer,
  onProgress?: ThreeMfProgressCallback
): ParsedThreeMfArchiveData {
  onProgress?.({ phase: 'decompressing', percent: 5 })

  const zip = unzipSync(new Uint8Array(buffer), {
    filter: (file) => {
      const name = file.name.toLowerCase()
      if (name.endsWith('.gcode')) return false
      if (name === '_rels/.rels' || name.endsWith('/_rels/.rels') || name.endsWith('.model.rels')) {
        return true
      }
      if (name.endsWith('.model')) return true
      if (name === 'metadata/model_settings.config') return true
      return false
    }
  })

  const normalizedFiles = new Map<string, Uint8Array>()
  for (const [rawKey, view] of Object.entries(zip)) {
    normalizedFiles.set(normalizeArchivePath(rawKey), view)
  }

  let relsText: string | null = null
  const modelKeys: string[] = []
  let settingsNames = new Map<string, string>()

  const decoder = new TextDecoder('utf-8')
  for (const [key, view] of normalizedFiles.entries()) {
    const lower = key.toLowerCase()
    if (lower === '_rels/.rels' || lower.endsWith('/_rels/.rels')) {
      relsText = decoder.decode(view)
    } else if (lower.endsWith('.model')) {
      modelKeys.push(key)
    } else if (lower === 'metadata/model_settings.config') {
      settingsNames = parseModelSettingsNames(decoder.decode(view))
    }
  }

  if (!relsText) {
    throw new Error('THREE.ThreeMFLoader: Cannot find relationship file `_rels/.rels` in 3MF archive.')
  }

  const relRootTarget = parseRelsTargetModel(relsText)
  let rootModelKey = relRootTarget && normalizedFiles.has(relRootTarget) ? relRootTarget : ''
  if (!rootModelKey) {
    rootModelKey =
      modelKeys.find((k) => /^3d\/[^/]+\.model$/i.test(k)) ??
      modelKeys[0] ??
      ''
  }

  if (!rootModelKey || !normalizedFiles.has(rootModelKey)) {
    throw new Error('THREE.ThreeMFLoader: Cannot find 3D `.model` payload in 3MF archive.')
  }

  // Parse submodels first, root model last
  const orderedKeys = modelKeys
    .filter((k) => k !== rootModelKey)
    .concat(rootModelKey)

  let totalModelBytes = 0
  for (const k of orderedKeys) {
    totalModelBytes += normalizedFiles.get(k)?.byteLength ?? 0
  }

  const models: Record<string, ParsedThreeMfModelPart> = {}
  let rootUnit: CadModelUnit = 'mm'
  let rootScale = 1
  let rootTitle: string | undefined
  let totalTriangles = 0
  let totalObjects = 0
  let processedBytes = 0

  for (const key of orderedKeys) {
    const bytes = normalizedFiles.get(key)
    if (!bytes) continue
    const span = totalModelBytes > 0 ? (bytes.byteLength / totalModelBytes) * 85 : 85
    const offset = totalModelBytes > 0 ? 10 + (processedBytes / totalModelBytes) * 85 : 10
    const res = parseSingleModelPart(bytes, {
      modelKey: key,
      isRoot: key === rootModelKey,
      settingsNames,
      progressOffset: offset,
      progressSpan: span,
      onProgress
    })
    models[key] = res.part
    totalTriangles += res.triangleCount
    totalObjects += res.objectCount
    if (key === rootModelKey) {
      rootUnit = res.unit
      rootScale = res.unitScale
      rootTitle = res.title
    }
    processedBytes += bytes.byteLength
  }

  return {
    detectedUnit: rootUnit,
    unitScale: rootScale,
    title: rootTitle,
    models,
    rootModelKey,
    totalTriangles,
    totalObjects
  }
}
