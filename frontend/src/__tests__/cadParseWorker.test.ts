import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  isBinaryStlBuffer,
  parseCadBufferInWorker,
  parseObjBuffer,
  parseObjText,
  parseStlBuffer
} from '@/utils/cad/cadWorkerRunner'
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  clearCadAssetStorageForTesting,
  deleteCadAssetsByEvent,
  getCadAsset,
  listCadAssetsByEvent,
  saveCadAsset
} from '@/services/cadAssetStorage'

function createBinaryStlWithSolidHeaderTrap(trailingPadding = 0, viscamColorAttr = 0): ArrayBuffer {
  const buf = new ArrayBuffer(84 + 50 + trailingPadding)
  const view = new DataView(buf)
  const headerBytes = new TextEncoder().encode('solid binary_trap_header')
  new Uint8Array(buf).set(headerBytes, 0)
  view.setUint32(80, 1, true) // 1 triangle

  // Normal (0, 0, 1)
  view.setFloat32(84, 0, true)
  view.setFloat32(88, 0, true)
  view.setFloat32(92, 1, true)
  // v1 (0,0,0), v2 (1,0,0), v3 (0,1,0)
  view.setFloat32(96, 0, true)
  view.setFloat32(100, 0, true)
  view.setFloat32(104, 0, true)
  view.setFloat32(108, 1, true)
  view.setFloat32(112, 0, true)
  view.setFloat32(116, 0, true)
  view.setFloat32(120, 0, true)
  view.setFloat32(124, 1, true)
  view.setFloat32(128, 0, true)
  view.setUint16(132, viscamColorAttr, true)
  return buf
}

describe('cadParseWorker & cadAssetStorage', () => {
  beforeEach(async () => {
    await clearCadAssetStorageForTesting()
  })

  afterEach(async () => {
    await clearCadAssetStorageForTesting()
  })

  it('parses binary STL even when header begins with "solid " and parses ASCII STL', () => {
    const binBuf = createBinaryStlWithSolidHeaderTrap()
    const binParsed = parseStlBuffer(binBuf)
    expect(binParsed.triangleCount).toBe(1)
    expect(binParsed.positions.length).toBe(9)
    expect(binParsed.boundingBox.max).toEqual([1, 1, 0])

    const binPadded = createBinaryStlWithSolidHeaderTrap(16, 0x8000 | (31 << 10))
    expect(isBinaryStlBuffer(binPadded)).toBe(true)
    const coloredParsed = parseStlBuffer(binPadded)
    expect(coloredParsed.triangleCount).toBe(1)
    expect(coloredParsed.colors).toBeDefined()
    expect(coloredParsed.colors![0]).toBeCloseTo(1, 3)

    const ascii = `solid tri
facet normal 0 1 0
  outer loop
    vertex 0 0 0
    vertex 0 0 2
    vertex 3 0 0
  endloop
endfacet
endsolid tri`
    const asciiBuf = new TextEncoder().encode(ascii).buffer
    const asciiParsed = parseStlBuffer(asciiBuf)
    expect(asciiParsed.triangleCount).toBe(1)
    expect(asciiParsed.boundingBox.max).toEqual([3, 0, 2])
    expect(asciiParsed.normals[1]).toBeCloseTo(1, 5)
  })

  it('parses OBJ quads, negative indices, missing normals, usemtl, and groups', () => {
    const obj = `
o Chassis
usemtl Steel
v 0 0 0
v 2 0 0
v 2 2 0
v 0 2 0
f -4 -3 -2 -1
`
    const parsed = parseObjText(obj)
    expect(parsed.triangleCount).toBe(2)
    expect(parsed.groups).toHaveLength(1)
    expect(parsed.groups[0]?.name).toBe('Chassis')
    expect(parsed.groups[0]?.materialName).toBe('Steel')
    expect(parsed.normals[2]).toBeCloseTo(1, 5)

    const bufParsed = parseObjBuffer(new TextEncoder().encode(obj).buffer)
    expect(bufParsed.triangleCount).toBe(2)
  })

  it('runs parseCadBufferInWorker via workerFactory, relays progress, and terminates on AbortSignal', async () => {
    const binBuf = createBinaryStlWithSolidHeaderTrap()
    const fallbackRes = await parseCadBufferInWorker('stl', binBuf, { workerFactory: () => null })
    expect(fallbackRes.triangleCount).toBe(1)

    const progressSeen: number[] = []
    const workerRes = await parseCadBufferInWorker('stl', binBuf, {
      onProgress: (p) => {
        if (p.percent !== null) progressSeen.push(p.percent)
      },
      workerFactory: () => {
        const w: any = {
          onmessage: null,
          onerror: null,
          postMessage(msg: any) {
            w.onmessage?.({ data: { type: 'progress', seq: msg.seq, phase: 'parsing', percent: 50 } })
            const parsed = parseStlBuffer(msg.buffer)
            w.onmessage?.({ data: { seq: msg.seq, data: parsed } })
          },
          terminate() {}
        }
        return w
      }
    })
    expect(workerRes.triangleCount).toBe(1)
    expect(progressSeen).toEqual([50])

    let terminated = false
    const ac = new AbortController()
    const pendingPromise = parseCadBufferInWorker('stl', binBuf, {
      signal: ac.signal,
      workerFactory: () => ({
        onmessage: null,
        onerror: null,
        postMessage() {},
        terminate() {
          terminated = true
        }
      })
    })
    ac.abort()
    await expect(pendingPromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(terminated).toBe(true)
  })

  it('stores, deduplicates by SHA-256, deletes by eventId, and roundtrips base64', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer
    const b64 = arrayBufferToBase64(bytes)
    const restored = new Uint8Array(base64ToArrayBuffer(b64))
    expect(Array.from(restored)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])

    const a1 = await saveCadAsset({ eventId: 'evt-1', fileName: 'bot_v1.glb', format: 'glb', data: bytes })
    const a2 = await saveCadAsset({ eventId: 'evt-1', fileName: 'bot_v2.glb', format: 'glb', data: bytes })
    expect(a2.id).toBe(a1.id) // deduplicated by sha256

    await saveCadAsset({ eventId: 'evt-2', fileName: 'other.glb', format: 'glb', data: bytes })
    expect(await listCadAssetsByEvent('evt-1')).toHaveLength(1)
    expect(await getCadAsset(a1.id)).not.toBeNull()

    await deleteCadAssetsByEvent('evt-1')
    expect(await listCadAssetsByEvent('evt-1')).toHaveLength(0)
    expect(await listCadAssetsByEvent('evt-2')).toHaveLength(1)
  })
})
