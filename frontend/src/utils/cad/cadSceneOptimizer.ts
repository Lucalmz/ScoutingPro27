import * as THREE from 'three'
import type { KinematicsNodeLike } from '@/utils/cad/cadKinematics'

export const CAD_AUTO_ROTATE_DEG_PER_SEC = 15
/**
 * In Three.js OrbitControls, `_getAutoRotationAngle(dt) = (2π / 60 * autoRotateSpeed) * dt`.
 * Setting `autoRotateSpeed = 15 / 6 = 2.5` yields `15°/s` (`2π / 24 rad/s`) when `dt` is passed in seconds.
 */
export const CAD_AUTO_ROTATE_SPEED = CAD_AUTO_ROTATE_DEG_PER_SEC / 6
export const CAD_BASE_DAMPING_FACTOR = 0.055
export const CAD_ROTATE_SPEED = 0.75
export const CAD_ZOOM_SPEED = 0.85
export const CAD_PAN_SPEED = 0.85
export const CAD_MAX_FRAME_DT_SEC = 0.1

export function clampFrameDeltaSec(deltaMs: number): number {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
    return 1 / 60
  }
  const sec = deltaMs / 1000
  return Math.max(0.001, Math.min(CAD_MAX_FRAME_DT_SEC, sec))
}

/**
 * Normalizes OrbitControls' per-frame exponential damping factor (`theta += delta * f; delta *= (1 - f)`)
 * against a 60Hz reference frame rate so inertia feels consistent across 30/60/120/144Hz displays.
 */
export function computeFrameDampingFactor(
  dtSec: number,
  baseFactorAt60Hz = CAD_BASE_DAMPING_FACTOR
): number {
  const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(CAD_MAX_FRAME_DT_SEC, dtSec) : 1 / 60
  const clampedBase = Math.max(0.001, Math.min(0.999, baseFactorAt60Hz))
  return 1 - Math.pow(1 - clampedBase, safeDt * 60)
}

/**
 * Computes a static load-time pixel ratio tiered by scene complexity (triangles & draw-call meshes)
 * and clamped to `maxTextureSize` to avoid mid-drag WebGL drawing-buffer rebuild stalls.
 */
export function computeStaticPixelRatio(
  width: number,
  height: number,
  triangleCount: number,
  meshCount: number,
  devicePixelRatio: number,
  maxTextureSize: number
): number {
  const rawDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  let tierCap = 2
  if (triangleCount > 800_000 || meshCount > 1500) {
    tierCap = 1
  } else if (triangleCount > 300_000 || meshCount > 600) {
    tierCap = 1.5
  }
  const dpr = Math.min(rawDpr, tierCap)
  const maxDim = Math.min(4096, maxTextureSize > 0 ? maxTextureSize : 4096)
  const maxByW = maxDim / Math.max(1, width)
  const maxByH = maxDim / Math.max(1, height)
  return Math.max(0.5, Math.min(dpr, maxByW, maxByH))
}

export interface CadBatchProxy {
  group: THREE.Group
  batches: THREE.BatchedMesh[]
  batchedMeshCount: number
  unbatchedMeshes: THREE.Mesh[]
  allMeshesBatched: boolean
  active: boolean
  setActive(active: boolean, hiddenNodePaths: ReadonlySet<string>): void
  syncVisibility(hiddenNodePaths: ReadonlySet<string>): void
  syncMatrices(): void
  resolveHitMesh(hitObject: THREE.Object3D, batchId?: number): THREE.Mesh | null
  getRaycastTargets(): THREE.Object3D[]
  dispose(): void
}

export interface CadBatchProxyOptions {
  minSceneMeshes?: number
  minBucketSize?: number
  maxVerticesPerBatch?: number
}

interface BatchEntry {
  mesh: THREE.Mesh
  batch: THREE.BatchedMesh
  instanceId: number
  ancestorPaths: string[]
  lastVisible: boolean
}

function isInterleavedAttribute(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): boolean {
  return Boolean((attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute)
}

function getGeometryLayoutKey(geometry: THREE.BufferGeometry): string | null {
  const pos = geometry.getAttribute('position')
  if (!pos || pos.count <= 0) return null

  const attrNames = Object.keys(geometry.attributes).sort()
  if (attrNames.length === 0) return null

  const parts: string[] = [geometry.getIndex() ? 'I' : 'N']
  for (let i = 0; i < attrNames.length; i++) {
    const name = attrNames[i]!
    const attr = geometry.getAttribute(name)
    if (!attr || isInterleavedAttribute(attr)) {
      return null
    }
    const bufAttr = attr as THREE.BufferAttribute
    const arrayName = bufAttr.array?.constructor?.name ?? 'Unknown'
    parts.push(`${name}:${bufAttr.itemSize}:${bufAttr.normalized ? 1 : 0}:${arrayName}`)
  }
  return parts.join('|')
}

function isMeshEligibleForBatching(mesh: THREE.Mesh): { material: THREE.Material; layoutKey: string } | null {
  if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) return null
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) return null
  if ((mesh as THREE.BatchedMesh).isBatchedMesh) return null
  if (Array.isArray(mesh.material) || !mesh.material) return null
  if (mesh.material.transparent === true) return null
  if (!mesh.geometry) return null
  if (Array.isArray(mesh.morphTargetInfluences) && mesh.morphTargetInfluences.length > 0) return null
  if (mesh.geometry.drawRange.start !== 0 || Number.isFinite(mesh.geometry.drawRange.count)) return null
  // Negative-determinant transforms flip triangle winding; skip unless DoubleSide
  if (mesh.matrixWorld.determinant() < 0 && mesh.material.side !== THREE.DoubleSide) {
    return null
  }
  const layoutKey = getGeometryLayoutKey(mesh.geometry)
  if (!layoutKey) return null
  return { material: mesh.material, layoutKey }
}

function collectAncestorPaths(
  mesh: THREE.Mesh,
  root: THREE.Object3D,
  nodeToPath: WeakMap<KinematicsNodeLike, string>
): string[] {
  const paths: string[] = []
  let cursor: THREE.Object3D | null = mesh
  while (cursor) {
    const path = nodeToPath.get(cursor as unknown as KinematicsNodeLike)
    if (path) {
      paths.push(path)
    }
    if (cursor === root) break
    cursor = cursor.parent
  }
  return paths
}

function chunkMeshesByVertexBudget(
  meshes: THREE.Mesh[],
  maxVerticesPerBatch: number,
  minBucketSize: number
): { chunks: THREE.Mesh[][]; overflow: THREE.Mesh[] } {
  const chunks: THREE.Mesh[][] = []
  const overflow: THREE.Mesh[] = []

  let currentChunk: THREE.Mesh[] = []
  let uniqueGeoms = new Set<THREE.BufferGeometry>()
  let uniqueVertexSum = 0

  for (let i = 0; i < meshes.length; i++) {
    const mesh = meshes[i]!
    const geom = mesh.geometry
    const posCount = geom.getAttribute('position')?.count ?? 0
    const addedVerts = uniqueGeoms.has(geom) ? 0 : posCount

    if (currentChunk.length > 0 && uniqueVertexSum + addedVerts > maxVerticesPerBatch) {
      if (currentChunk.length >= minBucketSize) {
        chunks.push(currentChunk)
      } else {
        overflow.push(...currentChunk)
      }
      currentChunk = []
      uniqueGeoms = new Set<THREE.BufferGeometry>()
      uniqueVertexSum = 0
    }

    currentChunk.push(mesh)
    if (!uniqueGeoms.has(geom)) {
      uniqueGeoms.add(geom)
      uniqueVertexSum += posCount
    }
  }

  if (currentChunk.length > 0) {
    if (currentChunk.length >= minBucketSize) {
      chunks.push(currentChunk)
    } else {
      overflow.push(...currentChunk)
    }
  }

  return { chunks, overflow }
}

/**
 * Consolidates eligible static opaque meshes grouped by (materialRef, attributeLayout) into
 * WebGL2 `THREE.BatchedMesh` instances, preserving per-part raycasting, visibility, and matrix sync.
 * Returns `null` if the scene has too few meshes or no bucket qualifies for batching.
 */
export function buildCadBatchProxy(
  root: THREE.Object3D,
  nodeToPath: WeakMap<KinematicsNodeLike, string>,
  options: CadBatchProxyOptions = {}
): CadBatchProxy | null {
  const minSceneMeshes = options.minSceneMeshes ?? 8
  const minBucketSize = options.minBucketSize ?? 2
  const maxVerticesPerBatch = options.maxVerticesPerBatch ?? 1_000_000

  root.updateMatrixWorld(true)

  const allMeshes: THREE.Mesh[] = []
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (mesh.isMesh) {
      allMeshes.push(mesh)
    }
  })

  if (allMeshes.length < minSceneMeshes) {
    return null
  }

  const buckets = new Map<THREE.Material, Map<string, THREE.Mesh[]>>()
  const unbatchedMeshes: THREE.Mesh[] = []

  for (let i = 0; i < allMeshes.length; i++) {
    const mesh = allMeshes[i]!
    const eligible = isMeshEligibleForBatching(mesh)
    if (!eligible) {
      unbatchedMeshes.push(mesh)
      continue
    }
    let layoutMap = buckets.get(eligible.material)
    if (!layoutMap) {
      layoutMap = new Map<string, THREE.Mesh[]>()
      buckets.set(eligible.material, layoutMap)
    }
    let list = layoutMap.get(eligible.layoutKey)
    if (!list) {
      list = []
      layoutMap.set(eligible.layoutKey, list)
    }
    list.push(mesh)
  }

  const group = new THREE.Group()
  group.name = '__CadBatchProxy__'
  group.matrixAutoUpdate = false
  group.updateMatrixWorld(true)

  const batches: THREE.BatchedMesh[] = []
  const entries: BatchEntry[] = []
  const batchedMeshSet = new Set<THREE.Mesh>()
  const batchToInstanceMeshes = new Map<THREE.BatchedMesh, THREE.Mesh[]>()
  const unbatchedAncestorMap = new Map<THREE.Mesh, string[]>()

  for (const [material, layoutMap] of buckets.entries()) {
    for (const bucketMeshes of layoutMap.values()) {
      if (bucketMeshes.length < minBucketSize) {
        unbatchedMeshes.push(...bucketMeshes)
        continue
      }

      const { chunks, overflow } = chunkMeshesByVertexBudget(bucketMeshes, maxVerticesPerBatch, minBucketSize)
      if (overflow.length > 0) {
        unbatchedMeshes.push(...overflow)
      }

      for (let c = 0; c < chunks.length; c++) {
        const chunk = chunks[c]!
        const uniqueGeoms: THREE.BufferGeometry[] = []
        const geomToIdx = new Map<THREE.BufferGeometry, number>()
        let maxVertexCount = 0
        let maxIndexCount = 0
        let hasIndex = false

        for (let i = 0; i < chunk.length; i++) {
          const geom = chunk[i]!.geometry
          if (!geomToIdx.has(geom)) {
            if (!geom.boundingBox) geom.computeBoundingBox()
            if (!geom.boundingSphere) geom.computeBoundingSphere()
            const posAttr = geom.getAttribute('position')
            const idxAttr = geom.getIndex()
            geomToIdx.set(geom, uniqueGeoms.length)
            uniqueGeoms.push(geom)
            maxVertexCount += posAttr?.count ?? 0
            if (idxAttr) {
              hasIndex = true
              maxIndexCount += idxAttr.count
            }
          }
        }

        if (maxVertexCount <= 0) {
          unbatchedMeshes.push(...chunk)
          continue
        }

        const batch = new THREE.BatchedMesh(
          chunk.length,
          maxVertexCount,
          hasIndex ? maxIndexCount : 0,
          material
        )
        // Skip per-instance CPU frustum culling & radix sorting each frame for static opaque CAD parts
        batch.perObjectFrustumCulled = false
        batch.sortObjects = false
        batch.frustumCulled = true
        batch.matrixAutoUpdate = false

        const geomIdByRef = new Map<THREE.BufferGeometry, number>()
        for (let i = 0; i < uniqueGeoms.length; i++) {
          const geom = uniqueGeoms[i]!
          geomIdByRef.set(geom, batch.addGeometry(geom))
        }

        const instanceMeshes: THREE.Mesh[] = []
        for (let i = 0; i < chunk.length; i++) {
          const mesh = chunk[i]!
          const geomId = geomIdByRef.get(mesh.geometry)!
          const instanceId = batch.addInstance(geomId)
          batch.setMatrixAt(instanceId, mesh.matrixWorld)
          instanceMeshes[instanceId] = mesh
          batchedMeshSet.add(mesh)
          entries.push({
            mesh,
            batch,
            instanceId,
            ancestorPaths: collectAncestorPaths(mesh, root, nodeToPath),
            lastVisible: true
          })
        }

        batch.computeBoundingBox()
        batch.computeBoundingSphere()
        batch.updateMatrixWorld(true)

        batches.push(batch)
        batchToInstanceMeshes.set(batch, instanceMeshes)
        group.add(batch)
      }
    }
  }

  if (batches.length === 0) {
    return null
  }

  for (let i = 0; i < unbatchedMeshes.length; i++) {
    const mesh = unbatchedMeshes[i]!
    unbatchedAncestorMap.set(mesh, collectAncestorPaths(mesh, root, nodeToPath))
  }

  const allMeshesBatched = unbatchedMeshes.length === 0

  const proxy: CadBatchProxy = {
    group,
    batches,
    batchedMeshCount: batchedMeshSet.size,
    unbatchedMeshes,
    allMeshesBatched,
    active: true,

    syncVisibility(hiddenNodePaths: ReadonlySet<string>) {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!
        let visible = true
        for (let j = 0; j < entry.ancestorPaths.length; j++) {
          if (hiddenNodePaths.has(entry.ancestorPaths[j]!)) {
            visible = false
            break
          }
        }
        if (entry.lastVisible !== visible) {
          entry.batch.setVisibleAt(entry.instanceId, visible)
          entry.lastVisible = visible
        }
      }
    },

    setActive(nextActive: boolean, hiddenNodePaths: ReadonlySet<string>) {
      proxy.active = nextActive
      group.visible = nextActive
      if (nextActive) {
        if (allMeshesBatched) {
          root.visible = false
        } else {
          root.visible = true
          for (const mesh of batchedMeshSet) {
            mesh.visible = false
          }
        }
        proxy.syncVisibility(hiddenNodePaths)
      } else {
        root.visible = true
        for (const mesh of batchedMeshSet) {
          mesh.visible = true
        }
      }
    },

    syncMatrices() {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!
        entry.batch.setMatrixAt(entry.instanceId, entry.mesh.matrixWorld)
      }
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!
        batch.computeBoundingBox()
        batch.computeBoundingSphere()
      }
    },

    getRaycastTargets(): THREE.Object3D[] {
      if (!proxy.active) {
        return [root]
      }
      if (allMeshesBatched) {
        return [group]
      }
      const targets: THREE.Object3D[] = [group]
      for (let i = 0; i < unbatchedMeshes.length; i++) {
        const mesh = unbatchedMeshes[i]!
        if (!mesh.visible) continue
        // Ensure no ancestor Group in root is hidden
        let ancestorHidden = false
        let cursor: THREE.Object3D | null = mesh.parent
        while (cursor) {
          if (!cursor.visible) {
            ancestorHidden = true
            break
          }
          if (cursor === root) break
          cursor = cursor.parent
        }
        if (!ancestorHidden) {
          targets.push(mesh)
        }
      }
      return targets
    },

    resolveHitMesh(hitObject: THREE.Object3D, batchId?: number): THREE.Mesh | null {
      if (typeof batchId === 'number') {
        const mapped = batchToInstanceMeshes.get(hitObject as THREE.BatchedMesh)
        return mapped?.[batchId] ?? null
      }
      return (hitObject as THREE.Mesh).isMesh ? (hitObject as THREE.Mesh) : null
    },

    dispose() {
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!
        batch.dispose()
      }
      group.clear()
      batches.length = 0
      entries.length = 0
      batchedMeshSet.clear()
      batchToInstanceMeshes.clear()
      unbatchedAncestorMap.clear()
    }
  }

  proxy.setActive(true, new Set())
  return proxy
}
