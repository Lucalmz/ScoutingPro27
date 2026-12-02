import { Quaternion, Vector3 } from 'three'
import type { CadAxis, CadJointBinding, CadModelUnit } from '@/types/pitBox'

export interface KinematicsNodeLike {
  name: string
  position: Vector3
  quaternion: Quaternion
  children: KinematicsNodeLike[]
  isMesh?: boolean
  isCamera?: boolean
  isLight?: boolean
  material?: unknown
  visible?: boolean
  removeFromParent?: () => void
}

export interface CadSceneNodeInfo {
  nodePath: string
  name: string
  depth: number
  hasMesh: boolean
  childCount: number
  parentPath: string | null
}

export interface NodeRestPose {
  position: [number, number, number]
  quaternion: [number, number, number, number]
  explodeDir: [number, number, number]
}

export interface NodePathIndex<T extends KinematicsNodeLike = KinematicsNodeLike> {
  pathToNode: Map<string, T>
  nodeToPath: WeakMap<T, string>
  nodes: CadSceneNodeInfo[]
}

export function getUnitToMmFactor(unit: CadModelUnit): number {
  switch (unit) {
    case 'mm':
      return 1
    case 'cm':
      return 10
    case 'in':
      return 25.4
    case 'm':
    default:
      return 1000
  }
}

/**
 * Strips embedded scene cameras and lights (common in Fusion 360 / Blender FBX exports)
 * that contain no mesh descendants so they do not clutter the assembly tree or override stage lighting.
 */
export function pruneNonMeshCamerasAndLights<T extends KinematicsNodeLike>(root: T): number {
  let removed = 0
  const visit = (node: T) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i] as T
      if ((child.isCamera || child.isLight) && !subtreeContainsMesh(child)) {
        if (typeof child.removeFromParent === 'function') {
          child.removeFromParent()
        } else {
          node.children.splice(i, 1)
        }
        removed++
      } else {
        visit(child)
      }
    }
  }
  visit(root)
  return removed
}

function sanitizeSegment(rawName: string | undefined): string {
  const clean = (rawName || '').trim().replace(/[\/\[\]]+/g, '_')
  return clean || 'Node'
}

function subtreeContainsMesh(node: KinematicsNodeLike): boolean {
  if (node.isMesh) return true
  for (let i = 0; i < node.children.length; i++) {
    if (subtreeContainsMesh(node.children[i]!)) return true
  }
  return false
}

export function buildNodePathIndex<T extends KinematicsNodeLike>(root: T): NodePathIndex<T> {
  const pathToNode = new Map<string, T>()
  const nodeToPath = new WeakMap<T, string>()
  const nodes: CadSceneNodeInfo[] = []

  const rootSeg = sanitizeSegment(root.name || 'Root')
  const rootPath = rootSeg === 'Node' ? 'Root' : rootSeg

  const visit = (node: T, nodePath: string, parentPath: string | null, depth: number) => {
    pathToNode.set(nodePath, node)
    nodeToPath.set(node, nodePath)
    nodes.push({
      nodePath,
      name: (node.name || '').trim() || (depth === 0 ? 'Root' : 'Node'),
      depth,
      hasMesh: subtreeContainsMesh(node),
      childCount: node.children.length,
      parentPath
    })

    const siblingCounts = new Map<string, number>()
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i] as T
      const base = sanitizeSegment(child.name)
      const idx = siblingCounts.get(base) ?? 0
      siblingCounts.set(base, idx + 1)
      const childPath = `${nodePath}/${base}[${idx}]`
      visit(child, childPath, nodePath, depth + 1)
    }
  }

  visit(root, rootPath, null, 0)
  return { pathToNode, nodeToPath, nodes }
}

export function captureRestPoses<T extends KinematicsNodeLike>(
  root: T,
  pathToNode: Map<string, T>
): Map<string, NodeRestPose> {
  const restPoses = new Map<string, NodeRestPose>()
  const entries = Array.from(pathToNode.entries())

  // Compute centroid of non-root nodes in local coordinates to derive radial explode vectors
  const centroid = new Vector3()
  let count = 0
  for (const [, node] of entries) {
    if (node === root) continue
    centroid.add(node.position)
    count++
  }
  if (count > 0) {
    centroid.divideScalar(count)
  }

  const fallbackDirs: [number, number, number][] = [
    [1, 0.35, 0],
    [-1, 0.35, 0],
    [0, 1, 0.25],
    [0, 0.35, 1],
    [0, 0.35, -1]
  ]

  let idx = 0
  for (const [nodePath, node] of entries) {
    const dir = new Vector3()
    if (node !== root) {
      dir.copy(node.position).sub(centroid)
      if (dir.lengthSq() < 1e-8) {
        const fb = fallbackDirs[idx % fallbackDirs.length]!
        dir.set(fb[0], fb[1], fb[2])
      }
      dir.normalize()
    }
    idx++

    restPoses.set(nodePath, {
      position: [node.position.x, node.position.y, node.position.z],
      quaternion: [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w],
      explodeDir: [dir.x, dir.y, dir.z]
    })
  }

  return restPoses
}

export function resolveAxisVector(axis: CadAxis, customAxis?: [number, number, number]): Vector3 {
  if (axis === 'x') return new Vector3(1, 0, 0)
  if (axis === 'y') return new Vector3(0, 1, 0)
  if (axis === 'z') return new Vector3(0, 0, 1)
  if (customAxis && customAxis.length === 3) {
    const v = new Vector3(customAxis[0], customAxis[1], customAxis[2])
    if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) && v.lengthSq() > 1e-10) {
      return v.normalize()
    }
  }
  return new Vector3(0, 1, 0)
}

export function clampJointValue(joint: Pick<CadJointBinding, 'min' | 'max' | 'defaultValue'>, raw: number): number {
  const low = Math.min(joint.min, joint.max)
  const high = Math.max(joint.min, joint.max)
  const val = Number.isFinite(raw) ? raw : joint.defaultValue
  return Math.max(low, Math.min(high, val))
}

export function applyKinematicsAndExplode<T extends KinematicsNodeLike>(
  pathToNode: Map<string, T>,
  restPoses: Map<string, NodeRestPose>,
  joints: CadJointBinding[],
  jointValues: Record<string, number>,
  options: {
    modelUnit: CadModelUnit
    explodeAmount: number
    explodeScale: number
  }
): void {
  // 1. Always restore exact rest pose first to prevent cumulative floating-point drift
  for (const [nodePath, rest] of restPoses.entries()) {
    const node = pathToNode.get(nodePath)
    if (!node) continue
    node.position.set(rest.position[0], rest.position[1], rest.position[2])
    node.quaternion.set(rest.quaternion[0], rest.quaternion[1], rest.quaternion[2], rest.quaternion[3])
  }

  // 2. Apply DOF joint transforms from rest pose
  const unitFactor = getUnitToMmFactor(options.modelUnit)
  const qDelta = new Quaternion()
  const qRest = new Quaternion()
  const pRest = new Vector3()
  const pivotVec = new Vector3()
  const rotatedPivot = new Vector3()
  const deltaVec = new Vector3()

  for (let i = 0; i < joints.length; i++) {
    const joint = joints[i]!
    const node = pathToNode.get(joint.nodePath)
    const rest = restPoses.get(joint.nodePath)
    if (!node || !rest) continue

    const rawVal = jointValues[joint.id] ?? joint.defaultValue
    const clampedVal = clampJointValue(joint, rawVal)
    const axis = resolveAxisVector(joint.axis, joint.customAxis)
    const axisSpace = joint.axisSpace === 'parent' ? 'parent' : 'local'

    pRest.set(rest.position[0], rest.position[1], rest.position[2])
    qRest.set(rest.quaternion[0], rest.quaternion[1], rest.quaternion[2], rest.quaternion[3])

    if (joint.type === 'hinge') {
      const rad = (clampedVal * Math.PI) / 180
      qDelta.setFromAxisAngle(axis, rad)

      const pivot = joint.pivotOffsetLocal ?? [0, 0, 0]
      pivotVec.set(pivot[0] || 0, pivot[1] || 0, pivot[2] || 0)

      if (axisSpace === 'parent') {
        // Rotate around pivot point expressed in parent space
        deltaVec.copy(pRest).sub(pivotVec).applyQuaternion(qDelta).add(pivotVec)
        node.position.copy(deltaVec)
        node.quaternion.copy(qDelta).multiply(qRest)
      } else {
        // Local hinge axis: pivotOffsetLocal is in node local space; keep pivot world/parent point fixed
        rotatedPivot.copy(pivotVec).applyQuaternion(qDelta)
        deltaVec.copy(pivotVec).sub(rotatedPivot).applyQuaternion(qRest)
        node.position.copy(pRest).add(deltaVec)
        node.quaternion.copy(qRest).multiply(qDelta)
      }
    } else {
      // Slider (mm -> scene units)
      const scale =
        typeof joint.unitScaleFactor === 'number' && Number.isFinite(joint.unitScaleFactor) && joint.unitScaleFactor > 0
          ? joint.unitScaleFactor
          : unitFactor
      const sceneDist = clampedVal / scale
      deltaVec.copy(axis).multiplyScalar(sceneDist)
      if (axisSpace === 'local') {
        deltaVec.applyQuaternion(qRest)
      }
      node.position.copy(pRest).add(deltaVec)
    }
  }

  // 3. Apply radial explode displacement on top of DOF transforms
  const explode = Math.max(0, Math.min(1, Number.isFinite(options.explodeAmount) ? options.explodeAmount : 0))
  const scale = Number.isFinite(options.explodeScale) && options.explodeScale > 0 ? options.explodeScale : 0
  if (explode > 0 && scale > 0) {
    const offset = explode * scale
    for (const [nodePath, rest] of restPoses.entries()) {
      const node = pathToNode.get(nodePath)
      if (!node) continue
      const [dx, dy, dz] = rest.explodeDir
      if (dx === 0 && dy === 0 && dz === 0) continue
      node.position.x += dx * offset
      node.position.y += dy * offset
      node.position.z += dz * offset
    }
  }
}

export function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return clamped < 0.5 ? 4 * clamped * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 3) / 2
}

export function interpolateJointValues(
  fromValues: Record<string, number>,
  toValues: Record<string, number>,
  t: number,
  joints: CadJointBinding[]
): Record<string, number> {
  const eased = easeInOutCubic(t)
  const out: Record<string, number> = {}
  for (let i = 0; i < joints.length; i++) {
    const j = joints[i]!
    const start = fromValues[j.id] ?? j.defaultValue
    const end = toValues[j.id] ?? start
    out[j.id] = clampJointValue(j, start + (end - start) * eased)
  }
  return out
}

export interface MeshLike extends KinematicsNodeLike {
  isMesh?: boolean
  material?: unknown
}

function collectSubtreeMeshes(root: MeshLike, targetSet: Set<MeshLike>): void {
  if (root.isMesh) {
    targetSet.add(root)
  }
  for (let i = 0; i < root.children.length; i++) {
    collectSubtreeMeshes(root.children[i] as MeshLike, targetSet)
  }
}

/**
 * Applies or restores Ghost / X-Ray Focus isolation across a Three.js scene graph.
 * Caches each mesh's original material reference in `originalMaterials` WeakMap on first visit,
 * never mutating shared material properties in place.
 */
export function applyGhostIsolation<T extends MeshLike>(
  root: T,
  targetNodePath: string | null,
  pathToNode: Map<string, T>,
  enabled: boolean,
  originalMaterials: WeakMap<object, unknown>,
  ghostMaterial: unknown
): { focusedMeshCount: number; ghostedMeshCount: number } {
  const targetMeshes = new Set<MeshLike>()
  const targetNode = enabled && targetNodePath ? pathToNode.get(targetNodePath) : undefined
  if (targetNode) {
    collectSubtreeMeshes(targetNode, targetMeshes)
  }

  const shouldIsolate = Boolean(enabled && targetNode && targetMeshes.size > 0)
  let focusedMeshCount = 0
  let ghostedMeshCount = 0

  const walk = (node: MeshLike) => {
    if (node.isMesh) {
      if (!originalMaterials.has(node)) {
        originalMaterials.set(node, node.material)
      }
      const origMat = originalMaterials.get(node)
      if (shouldIsolate) {
        if (targetMeshes.has(node)) {
          node.material = origMat
          focusedMeshCount++
        } else {
          node.material = ghostMaterial
          ghostedMeshCount++
        }
      } else {
        node.material = origMat
        focusedMeshCount++
      }
    }
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i] as MeshLike)
    }
  }

  walk(root)
  return { focusedMeshCount, ghostedMeshCount }
}
