export interface ParsedCadGeometryGroup {
  name: string
  startVertex: number
  vertexCount: number
  materialName?: string
  boundingBox?: {
    min: [number, number, number]
    max: [number, number, number]
  }
}

export interface ParsedCadGeometryData {
  positions: Float32Array
  normals: Float32Array
  colors?: Float32Array
  triangleCount: number
  boundingBox: {
    min: [number, number, number]
    max: [number, number, number]
  }
  groups: ParsedCadGeometryGroup[]
}

export type CadParseProgressCallback = (info: {
  phase: 'parsing'
  percent: number | null
  detail?: string
}) => void

export const MAX_RECOMMENDED_TRIANGLES = 250_000

const STREAM_CHUNK_BYTES = 4 * 1024 * 1024

class Float32GrowArray {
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

  push9(
    a0: number,
    a1: number,
    a2: number,
    b0: number,
    b1: number,
    b2: number,
    c0: number,
    c1: number,
    c2: number
  ) {
    this.ensure(9)
    const i = this.length
    this.data[i] = a0
    this.data[i + 1] = a1
    this.data[i + 2] = a2
    this.data[i + 3] = b0
    this.data[i + 4] = b1
    this.data[i + 5] = b2
    this.data[i + 6] = c0
    this.data[i + 7] = c1
    this.data[i + 8] = c2
    this.length = i + 9
  }

  trim(): Float32Array {
    return this.data.slice(0, this.length)
  }
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4)
}

export function computeBoundingBoxSlice(
  positions: Float32Array,
  startFloat = 0,
  endFloat = positions.length
): {
  min: [number, number, number]
  max: [number, number, number]
} {
  if (endFloat - startFloat < 3) {
    return { min: [0, 0, 0], max: [0, 0, 0] }
  }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = startFloat; i + 2 < endFloat; i += 3) {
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
    return { min: [0, 0, 0], max: [0, 0, 0] }
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ]
  }
}

function computeFaceNormal(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): [number, number, number] {
  const abx = bx - ax
  const aby = by - ay
  const abz = bz - az
  const acx = cx - ax
  const acy = cy - ay
  const acz = cz - az
  const nx = aby * acz - abz * acy
  const ny = abz * acx - abx * acz
  const nz = abx * acy - aby * acx
  const len = Math.hypot(nx, ny, nz)
  if (len <= 1e-12) return [0, 1, 0]
  return [nx / len, ny / len, nz / len]
}

export function isBinaryStlBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 84) return false
  const view = new DataView(buffer)
  const triCount = view.getUint32(80, true)
  const expected = 84 + triCount * 50
  if (expected === buffer.byteLength) return true

  // Handle CAD exporters that append 1..512 bytes of trailing padding/checksum
  if (triCount > 0 && expected < buffer.byteLength && buffer.byteLength - expected <= 512) {
    const probe = new Uint8Array(buffer, 0, Math.min(512, buffer.byteLength))
    let hasControlOrBinary = false
    for (let i = 0; i < probe.length; i++) {
      const b = probe[i]!
      if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13) || b === 127) {
        hasControlOrBinary = true
        break
      }
    }
    if (hasControlOrBinary) return true
    const headText = new TextDecoder('ascii').decode(probe)
    if (!/\bfacet\s+normal\b/i.test(headText) && !/\bvertex\b/i.test(headText)) {
      return true
    }
  }

  return false
}

function parseMaterialiseHeaderColor(bytes: Uint8Array): [number, number, number] | null {
  const headerStr = new TextDecoder('ascii').decode(bytes.subarray(0, 80))
  const idx = headerStr.indexOf('COLOR=')
  if (idx === -1 || idx + 9 >= 80) return null
  const r = bytes[idx + 6]! / 255
  const g = bytes[idx + 7]! / 255
  const b = bytes[idx + 8]! / 255
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

export function parseStlBuffer(
  buffer: ArrayBuffer,
  onProgress?: CadParseProgressCallback
): ParsedCadGeometryData {
  if (isBinaryStlBuffer(buffer)) {
    const view = new DataView(buffer)
    const headerBytes = new Uint8Array(buffer, 0, 80)
    const triangleCount = view.getUint32(80, true)
    const positions = new Float32Array(triangleCount * 9)
    const normals = new Float32Array(triangleCount * 9)

    const materialiseDefault = parseMaterialiseHeaderColor(headerBytes)
    const isMaterialise = materialiseDefault !== null
    let hasFaceColors = isMaterialise
    if (!hasFaceColors) {
      let checkOffset = 84
      for (let t = 0; t < triangleCount; t++) {
        const attr = view.getUint16(checkOffset + 48, true)
        if ((attr & 0x8000) !== 0) {
          hasFaceColors = true
          break
        }
        checkOffset += 50
      }
    }
    const colors = hasFaceColors ? new Float32Array(triangleCount * 9) : undefined

    let offset = 84
    const progressStep = Math.max(25_000, Math.floor(triangleCount / 20))
    for (let t = 0; t < triangleCount; t++) {
      let nx = view.getFloat32(offset, true)
      let ny = view.getFloat32(offset + 4, true)
      let nz = view.getFloat32(offset + 8, true)

      const ax = view.getFloat32(offset + 12, true)
      const ay = view.getFloat32(offset + 16, true)
      const az = view.getFloat32(offset + 20, true)
      const bx = view.getFloat32(offset + 24, true)
      const by = view.getFloat32(offset + 28, true)
      const bz = view.getFloat32(offset + 32, true)
      const cx = view.getFloat32(offset + 36, true)
      const cy = view.getFloat32(offset + 40, true)
      const cz = view.getFloat32(offset + 44, true)

      const nLen = Math.hypot(nx, ny, nz)
      if (!Number.isFinite(nLen) || nLen <= 1e-8) {
        const computed = computeFaceNormal(ax, ay, az, bx, by, bz, cx, cy, cz)
        nx = computed[0]
        ny = computed[1]
        nz = computed[2]
      } else {
        nx /= nLen
        ny /= nLen
        nz /= nLen
      }

      const base = t * 9
      positions[base] = ax
      positions[base + 1] = ay
      positions[base + 2] = az
      positions[base + 3] = bx
      positions[base + 4] = by
      positions[base + 5] = bz
      positions[base + 6] = cx
      positions[base + 7] = cy
      positions[base + 8] = cz

      normals[base] = nx
      normals[base + 1] = ny
      normals[base + 2] = nz
      normals[base + 3] = nx
      normals[base + 4] = ny
      normals[base + 5] = nz
      normals[base + 6] = nx
      normals[base + 7] = ny
      normals[base + 8] = nz

      if (colors) {
        const packed = view.getUint16(offset + 48, true)
        let rLin = materialiseDefault ? materialiseDefault[0] : srgbToLinear(0.765)
        let gLin = materialiseDefault ? materialiseDefault[1] : srgbToLinear(0.796)
        let bLin = materialiseDefault ? materialiseDefault[2] : srgbToLinear(0.82)

        if (isMaterialise) {
          if ((packed & 0x8000) === 0) {
            rLin = srgbToLinear((packed & 0x1f) / 31)
            gLin = srgbToLinear(((packed >> 5) & 0x1f) / 31)
            bLin = srgbToLinear(((packed >> 10) & 0x1f) / 31)
          }
        } else if ((packed & 0x8000) !== 0) {
          rLin = srgbToLinear(((packed >> 10) & 0x1f) / 31)
          gLin = srgbToLinear(((packed >> 5) & 0x1f) / 31)
          bLin = srgbToLinear((packed & 0x1f) / 31)
        }

        colors[base] = rLin
        colors[base + 1] = gLin
        colors[base + 2] = bLin
        colors[base + 3] = rLin
        colors[base + 4] = gLin
        colors[base + 5] = bLin
        colors[base + 6] = rLin
        colors[base + 7] = gLin
        colors[base + 8] = bLin
      }

      if (onProgress && t > 0 && t % progressStep === 0) {
        onProgress({
          phase: 'parsing',
          percent: Math.min(98, Math.round((t / triangleCount) * 95)),
          detail: `${t.toLocaleString()} / ${triangleCount.toLocaleString()} tris`
        })
      }

      offset += 50
    }

    const boundingBox = computeBoundingBoxSlice(positions)
    onProgress?.({
      phase: 'parsing',
      percent: 99,
      detail: `${triangleCount.toLocaleString()} tris`
    })

    return {
      positions,
      normals,
      ...(colors ? { colors } : {}),
      triangleCount,
      boundingBox,
      groups: [
        {
          name: 'STLMesh',
          startVertex: 0,
          vertexCount: triangleCount * 3,
          boundingBox
        }
      ]
    }
  }

  // Streaming ASCII STL
  const posBuf = new Float32GrowArray(2048)
  const normBuf = new Float32GrowArray(2048)
  const groups: ParsedCadGeometryGroup[] = []
  const vertexRegex = /^\s*vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/i
  const normalRegex = /^\s*facet\s+normal\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/i
  const solidStartRegex = /^\s*solid(?:\s+(.*))?$/i

  let currentNormal: [number, number, number] | null = null
  const facetVerts: number[] = []
  let currentSolidName = 'STLMesh'
  let currentGroupStartVertex = 0

  const flushSolidGroup = () => {
    const totalVerts = Math.floor(posBuf.length / 3)
    const count = totalVerts - currentGroupStartVertex
    if (count > 0) {
      groups.push({
        name: currentSolidName || 'STLMesh',
        startVertex: currentGroupStartVertex,
        vertexCount: count,
        boundingBox: computeBoundingBoxSlice(
          posBuf.data,
          currentGroupStartVertex * 3,
          totalVerts * 3
        )
      })
      currentGroupStartVertex = totalVerts
    }
  }

  const processLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return

    const sMatch = solidStartRegex.exec(trimmed)
    if (sMatch && !/^endsolid/i.test(trimmed)) {
      flushSolidGroup()
      currentSolidName = (sMatch[1] || '').trim() || 'STLMesh'
      return
    }

    const nMatch = normalRegex.exec(trimmed)
    if (nMatch) {
      const nx = Number(nMatch[1])
      const ny = Number(nMatch[2])
      const nz = Number(nMatch[3])
      const len = Math.hypot(nx, ny, nz)
      currentNormal = Number.isFinite(len) && len > 1e-8 ? [nx / len, ny / len, nz / len] : null
      facetVerts.length = 0
      return
    }

    const vMatch = vertexRegex.exec(trimmed)
    if (vMatch) {
      const vx = Number(vMatch[1])
      const vy = Number(vMatch[2])
      const vz = Number(vMatch[3])
      if (Number.isFinite(vx) && Number.isFinite(vy) && Number.isFinite(vz)) {
        facetVerts.push(vx, vy, vz)
        if (facetVerts.length === 9) {
          const [ax, ay, az, bx, by, bz, cx, cy, cz] = facetVerts as [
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
          const n = currentNormal ?? computeFaceNormal(ax, ay, az, bx, by, bz, cx, cy, cz)
          posBuf.push9(ax, ay, az, bx, by, bz, cx, cy, cz)
          normBuf.push9(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2])
          facetVerts.length = 0
        }
      }
    }
  }

  const bytes = new Uint8Array(buffer)
  const totalBytes = bytes.byteLength
  const decoder = new TextDecoder('utf-8')
  let lineCarry = ''

  for (let offset = 0; offset < totalBytes; offset += STREAM_CHUNK_BYTES) {
    const end = Math.min(totalBytes, offset + STREAM_CHUNK_BYTES)
    const isLast = end >= totalBytes
    const text = lineCarry + decoder.decode(bytes.subarray(offset, end), { stream: !isLast })

    let lineStart = 0
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        processLine(text.slice(lineStart, i))
        lineStart = i + 1
      }
    }
    lineCarry = text.slice(lineStart)

    if (onProgress) {
      const tris = Math.floor(posBuf.length / 9)
      onProgress({
        phase: 'parsing',
        percent: totalBytes > 0 ? Math.min(98, Math.round((end / totalBytes) * 98)) : 98,
        detail: `${tris.toLocaleString()} tris`
      })
    }
  }
  if (lineCarry) {
    processLine(lineCarry)
  }

  flushSolidGroup()

  const positions = posBuf.trim()
  const normals = normBuf.trim()
  const triangleCount = Math.floor(positions.length / 9)
  const boundingBox = computeBoundingBoxSlice(positions)
  onProgress?.({
    phase: 'parsing',
    percent: 99,
    detail: `${triangleCount.toLocaleString()} tris`
  })

  return {
    positions,
    normals,
    triangleCount,
    boundingBox,
    groups:
      groups.length > 0
        ? groups
        : [{ name: 'STLMesh', startVertex: 0, vertexCount: triangleCount * 3, boundingBox }]
  }
}

function resolveObjIndex(rawIdx: number, count: number): number {
  if (!Number.isFinite(rawIdx) || rawIdx === 0 || count === 0) return -1
  if (rawIdx > 0) {
    return rawIdx - 1 < count ? rawIdx - 1 : -1
  }
  const idx = count + rawIdx
  return idx >= 0 && idx < count ? idx : -1
}

class ObjStreamScanner {
  private rawVertices = new Float32GrowArray(2048)
  private rawVertexColors = new Float32GrowArray(2048)
  private hasVertexColors = false
  private rawNormals = new Float32GrowArray(2048)

  private posBuf = new Float32GrowArray(2048)
  private normBuf = new Float32GrowArray(2048)
  private colorBuf = new Float32GrowArray(2048)
  private groups: ParsedCadGeometryGroup[] = []

  private currentGroupName = 'OBJMesh'
  private currentMaterialName: string | undefined
  private currentGroupStartVertex = 0
  private lineCarry = ''
  private continuedLine = ''

  private flushGroup() {
    const totalVerts = Math.floor(this.posBuf.length / 3)
    const count = totalVerts - this.currentGroupStartVertex
    if (count > 0) {
      this.groups.push({
        name: this.currentGroupName,
        startVertex: this.currentGroupStartVertex,
        vertexCount: count,
        ...(this.currentMaterialName ? { materialName: this.currentMaterialName } : {}),
        boundingBox: computeBoundingBoxSlice(
          this.posBuf.data,
          this.currentGroupStartVertex * 3,
          totalVerts * 3
        )
      })
      this.currentGroupStartVertex = totalVerts
    }
  }

  private processLogicalLine(raw: string) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) return

    const parts = trimmed.split(/\s+/)
    const cmd = parts[0]

    if (cmd === 'v' && parts.length >= 4) {
      const x = Number(parts[1])
      const y = Number(parts[2])
      const z = Number(parts[3])
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const vIdx = Math.floor(this.rawVertices.length / 3)
        this.rawVertices.push3(x, y, z)
        if (parts.length >= 7) {
          const r = Number(parts[4])
          const g = Number(parts[5])
          const b = Number(parts[6])
          if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
            if (!this.hasVertexColors) {
              this.hasVertexColors = true
              while (Math.floor(this.rawVertexColors.length / 3) < vIdx) {
                this.rawVertexColors.push3(0.76, 0.79, 0.82)
              }
            }
            this.rawVertexColors.push3(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))
          } else if (this.hasVertexColors) {
            this.rawVertexColors.push3(0.76, 0.79, 0.82)
          }
        } else if (this.hasVertexColors) {
          this.rawVertexColors.push3(0.76, 0.79, 0.82)
        }
      }
    } else if (cmd === 'vn' && parts.length >= 4) {
      const nx = Number(parts[1])
      const ny = Number(parts[2])
      const nz = Number(parts[3])
      if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
        const len = Math.hypot(nx, ny, nz)
        if (len > 1e-8) {
          this.rawNormals.push3(nx / len, ny / len, nz / len)
        } else {
          this.rawNormals.push3(0, 1, 0)
        }
      }
    } else if ((cmd === 'o' || cmd === 'g') && parts.length >= 2) {
      this.flushGroup()
      this.currentGroupName = parts.slice(1).join(' ').trim() || 'OBJMesh'
    } else if (cmd === 'usemtl' && parts.length >= 2) {
      const nextMat = parts.slice(1).join(' ').trim() || undefined
      const totalVerts = Math.floor(this.posBuf.length / 3)
      if (totalVerts > this.currentGroupStartVertex && nextMat !== this.currentMaterialName) {
        this.flushGroup()
      }
      this.currentMaterialName = nextMat
    } else if (cmd === 'f' && parts.length >= 4) {
      const vCount = Math.floor(this.rawVertices.length / 3)
      const nCount = Math.floor(this.rawNormals.length / 3)
      const faceVerts: Array<{ vi: number; ni: number }> = []

      for (let p = 1; p < parts.length; p++) {
        const token = parts[p]!
        const segs = token.split('/')
        const vi = resolveObjIndex(parseInt(segs[0] || '', 10), vCount)
        if (vi < 0) continue
        const ni =
          segs.length >= 3 && segs[2] ? resolveObjIndex(parseInt(segs[2], 10), nCount) : -1
        faceVerts.push({ vi, ni })
      }

      if (faceVerts.length < 3) return
      const verts = this.rawVertices.data
      const norms = this.rawNormals.data
      const vCols = this.rawVertexColors.data
      const v0 = faceVerts[0]!

      for (let t = 1; t + 1 < faceVerts.length; t++) {
        const v1 = faceVerts[t]!
        const v2 = faceVerts[t + 1]!

        const ax = verts[v0.vi * 3]!
        const ay = verts[v0.vi * 3 + 1]!
        const az = verts[v0.vi * 3 + 2]!
        const bx = verts[v1.vi * 3]!
        const by = verts[v1.vi * 3 + 1]!
        const bz = verts[v1.vi * 3 + 2]!
        const cx = verts[v2.vi * 3]!
        const cy = verts[v2.vi * 3 + 1]!
        const cz = verts[v2.vi * 3 + 2]!

        this.posBuf.push9(ax, ay, az, bx, by, bz, cx, cy, cz)

        if (v0.ni >= 0 && v1.ni >= 0 && v2.ni >= 0) {
          this.normBuf.push9(
            norms[v0.ni * 3]!,
            norms[v0.ni * 3 + 1]!,
            norms[v0.ni * 3 + 2]!,
            norms[v1.ni * 3]!,
            norms[v1.ni * 3 + 1]!,
            norms[v1.ni * 3 + 2]!,
            norms[v2.ni * 3]!,
            norms[v2.ni * 3 + 1]!,
            norms[v2.ni * 3 + 2]!
          )
        } else {
          const fn = computeFaceNormal(ax, ay, az, bx, by, bz, cx, cy, cz)
          this.normBuf.push9(fn[0], fn[1], fn[2], fn[0], fn[1], fn[2], fn[0], fn[1], fn[2])
        }

        if (this.hasVertexColors) {
          this.colorBuf.push9(
            vCols[v0.vi * 3] ?? 0.76,
            vCols[v0.vi * 3 + 1] ?? 0.79,
            vCols[v0.vi * 3 + 2] ?? 0.82,
            vCols[v1.vi * 3] ?? 0.76,
            vCols[v1.vi * 3 + 1] ?? 0.79,
            vCols[v1.vi * 3 + 2] ?? 0.82,
            vCols[v2.vi * 3] ?? 0.76,
            vCols[v2.vi * 3 + 1] ?? 0.79,
            vCols[v2.vi * 3 + 2] ?? 0.82
          )
        }
      }
    }
  }

  private feedLine(line: string) {
    const clean = line.endsWith('\r') ? line.slice(0, -1) : line
    if (clean.endsWith('\\')) {
      this.continuedLine += clean.slice(0, -1) + ' '
      return
    }
    if (this.continuedLine) {
      const merged = this.continuedLine + clean
      this.continuedLine = ''
      this.processLogicalLine(merged)
    } else {
      this.processLogicalLine(clean)
    }
  }

  pushText(chunk: string) {
    const text = this.lineCarry + chunk
    let lineStart = 0
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        this.feedLine(text.slice(lineStart, i))
        lineStart = i + 1
      }
    }
    this.lineCarry = text.slice(lineStart)
  }

  get currentTriangles(): number {
    return Math.floor(this.posBuf.length / 9)
  }

  finish(): ParsedCadGeometryData {
    if (this.lineCarry) {
      this.feedLine(this.lineCarry)
      this.lineCarry = ''
    }
    if (this.continuedLine) {
      this.processLogicalLine(this.continuedLine)
      this.continuedLine = ''
    }
    this.flushGroup()

    const positions = this.posBuf.trim()
    const normals = this.normBuf.trim()
    const triangleCount = Math.floor(positions.length / 9)
    const boundingBox = computeBoundingBoxSlice(positions)

    return {
      positions,
      normals,
      ...(this.hasVertexColors ? { colors: this.colorBuf.trim() } : {}),
      triangleCount,
      boundingBox,
      groups:
        this.groups.length > 0
          ? this.groups
          : [
              {
                name: 'OBJMesh',
                startVertex: 0,
                vertexCount: triangleCount * 3,
                boundingBox
              }
            ]
    }
  }
}

export function parseObjBuffer(
  buffer: ArrayBuffer,
  onProgress?: CadParseProgressCallback
): ParsedCadGeometryData {
  const scanner = new ObjStreamScanner()
  const bytes = new Uint8Array(buffer)
  const totalBytes = bytes.byteLength
  const decoder = new TextDecoder('utf-8')

  for (let offset = 0; offset < totalBytes; offset += STREAM_CHUNK_BYTES) {
    const end = Math.min(totalBytes, offset + STREAM_CHUNK_BYTES)
    const isLast = end >= totalBytes
    const text = decoder.decode(bytes.subarray(offset, end), { stream: !isLast })
    scanner.pushText(text)
    if (onProgress) {
      onProgress({
        phase: 'parsing',
        percent: totalBytes > 0 ? Math.min(98, Math.round((end / totalBytes) * 98)) : 98,
        detail: `${scanner.currentTriangles.toLocaleString()} tris`
      })
    }
  }

  const result = scanner.finish()
  onProgress?.({
    phase: 'parsing',
    percent: 99,
    detail: `${result.triangleCount.toLocaleString()} tris`
  })
  return result
}

export function parseObjText(
  text: string,
  onProgress?: CadParseProgressCallback
): ParsedCadGeometryData {
  const scanner = new ObjStreamScanner()
  const CHUNK_CHARS = 2 * 1024 * 1024
  for (let offset = 0; offset < text.length; offset += CHUNK_CHARS) {
    const end = Math.min(text.length, offset + CHUNK_CHARS)
    scanner.pushText(text.slice(offset, end))
    if (onProgress) {
      onProgress({
        phase: 'parsing',
        percent: text.length > 0 ? Math.min(98, Math.round((end / text.length) * 98)) : 98,
        detail: `${scanner.currentTriangles.toLocaleString()} tris`
      })
    }
  }
  const result = scanner.finish()
  onProgress?.({
    phase: 'parsing',
    percent: 99,
    detail: `${result.triangleCount.toLocaleString()} tris`
  })
  return result
}
