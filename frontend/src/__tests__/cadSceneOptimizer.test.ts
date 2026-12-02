import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildNodePathIndex, type KinematicsNodeLike } from '@/utils/cad/cadKinematics'
import {
  CAD_AUTO_ROTATE_SPEED,
  CAD_BASE_DAMPING_FACTOR,
  buildCadBatchProxy,
  clampFrameDeltaSec,
  computeFrameDampingFactor,
  computeStaticPixelRatio
} from '@/utils/cad/cadSceneOptimizer'

function normalizeAngleDeltaRad(a: number, b: number): number {
  let d = b - a
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return Math.abs(d)
}

describe('cadSceneOptimizer', () => {
  it('computes frame-rate independent damping decay across 30/60/120fps', () => {
    const f30 = computeFrameDampingFactor(1 / 30, CAD_BASE_DAMPING_FACTOR)
    const f60 = computeFrameDampingFactor(1 / 60, CAD_BASE_DAMPING_FACTOR)
    const f120 = computeFrameDampingFactor(1 / 120, CAD_BASE_DAMPING_FACTOR)

    expect(f60).toBeCloseTo(CAD_BASE_DAMPING_FACTOR, 6)
    expect(f30).toBeGreaterThan(f60)
    expect(f120).toBeLessThan(f60)

    // Over 0.5 seconds, total remaining fraction (1 - f)^N must match across refresh rates
    const rem30 = Math.pow(1 - f30, 15)
    const rem60 = Math.pow(1 - f60, 30)
    const rem120 = Math.pow(1 - f120, 60)
    expect(rem30).toBeCloseTo(rem60, 6)
    expect(rem120).toBeCloseTo(rem60, 6)

    expect(clampFrameDeltaSec(0)).toBeCloseTo(1 / 60, 6)
    expect(clampFrameDeltaSec(250)).toBe(0.1)
    expect(clampFrameDeltaSec(16.666)).toBeCloseTo(0.016666, 5)
  })

  it('rotates real OrbitControls at 15 deg/s regardless of refresh rate and decays inertia to stop', () => {
    const measureDegreesPerSecond = (fps: number): number => {
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
      camera.position.set(0, 1, 5)
      const domEl = document.createElement('canvas')
      const controls = new OrbitControls(camera, domEl)
      controls.enableDamping = true
      controls.autoRotate = true
      controls.autoRotateSpeed = CAD_AUTO_ROTATE_SPEED

      const dt = 1 / fps
      // Warm up damping state so angular velocity reaches steady state
      for (let i = 0; i < fps * 2; i++) {
        controls.dampingFactor = computeFrameDampingFactor(dt)
        controls.update(dt)
      }

      const startAzimuth = Math.atan2(camera.position.x, camera.position.z)
      for (let i = 0; i < fps; i++) {
        controls.dampingFactor = computeFrameDampingFactor(dt)
        controls.update(dt)
      }
      const endAzimuth = Math.atan2(camera.position.x, camera.position.z)
      controls.dispose()
      return (normalizeAngleDeltaRad(startAzimuth, endAzimuth) * 180) / Math.PI
    }

    expect(measureDegreesPerSecond(60)).toBeCloseTo(15, 0)
    expect(measureDegreesPerSecond(120)).toBeCloseTo(15, 0)

    // Verify inertia after a manual rotation impulse settles cleanly to false
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    camera.position.set(0, 1, 5)
    const controls = new OrbitControls(camera, document.createElement('canvas'))
    controls.enableDamping = true
    controls.autoRotate = false
    controls.dampingFactor = computeFrameDampingFactor(1 / 60)
    controls.rotateLeft(0.35)

    let settled = false
    for (let i = 0; i < 600; i++) {
      if (!controls.update(1 / 60)) {
        settled = true
        break
      }
    }
    expect(settled).toBe(true)
    controls.dispose()
  })

  it('computes static load-time pixel ratio tiers without drag switching', () => {
    expect(computeStaticPixelRatio(800, 600, 50_000, 100, 2, 4096)).toBe(2)
    expect(computeStaticPixelRatio(800, 600, 450_000, 100, 2, 4096)).toBe(1.5)
    expect(computeStaticPixelRatio(800, 600, 100_000, 700, 2, 4096)).toBe(1.5)
    expect(computeStaticPixelRatio(800, 600, 900_000, 100, 2, 4096)).toBe(1)
    expect(computeStaticPixelRatio(800, 600, 100_000, 1600, 2, 4096)).toBe(1)
    expect(computeStaticPixelRatio(4000, 3000, 10_000, 10, 2, 4096)).toBeCloseTo(4096 / 4000, 4)
  })

  it('batches eligible opaque meshes into BatchedMesh while preserving raycast, visibility, matrix sync, and Ghost fallback', () => {
    const root = new THREE.Group()
    root.name = 'Root'
    const sharedMat = new THREE.MeshStandardMaterial({ color: 0x39ff14 })
    const matDisposeSpy = vi.spyOn(sharedMat, 'dispose')
    const sharedGeom = new THREE.BoxGeometry(0.8, 0.8, 0.8)

    const modA = new THREE.Group()
    modA.name = 'ModuleA'
    const modB = new THREE.Group()
    modB.name = 'ModuleB'
    root.add(modA, modB)

    const modAMeshes: THREE.Mesh[] = []
    const modBMeshes: THREE.Mesh[] = []
    for (let i = 0; i < 6; i++) {
      const mA = new THREE.Mesh(sharedGeom, sharedMat)
      mA.name = `PartA_${i}`
      mA.position.set(-5 + i * 1.5, 0, 0)
      modA.add(mA)
      modAMeshes.push(mA)

      const mB = new THREE.Mesh(sharedGeom, sharedMat)
      mB.name = `PartB_${i}`
      mB.position.set(-5 + i * 1.5, 3, 0)
      modB.add(mB)
      modBMeshes.push(mB)
    }

    // Mirrored (det < 0) and transparent meshes must stay unbatched
    const mirrored = new THREE.Mesh(sharedGeom, sharedMat)
    mirrored.name = 'MirroredPart'
    mirrored.scale.set(-1, 1, 1)
    mirrored.position.set(10, 0, 0)
    const glass = new THREE.Mesh(sharedGeom, new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.3 }))
    glass.name = 'GlassShield'
    glass.position.set(12, 0, 0)
    root.add(mirrored, glass)

    const { nodeToPath } = buildNodePathIndex(root as unknown as KinematicsNodeLike)
    const proxy = buildCadBatchProxy(root, nodeToPath)
    expect(proxy).not.toBeNull()
    expect(proxy!.batches).toHaveLength(1)
    expect(proxy!.batchedMeshCount).toBe(12)
    expect(proxy!.unbatchedMeshes).toHaveLength(2)
    expect(proxy!.allMeshesBatched).toBe(false)

    const batch = proxy!.batches[0]!
    expect(batch.perObjectFrustumCulled).toBe(false)
    expect(batch.sortObjects).toBe(false)
    expect(batch.matrixAutoUpdate).toBe(false)

    // Raycast against batched mesh resolves back to exact source mesh and nodePath
    const raycaster = new THREE.Raycaster()
    const targetB = modBMeshes[2]!
    raycaster.set(new THREE.Vector3(targetB.position.x, targetB.position.y, 5), new THREE.Vector3(0, 0, -1))
    const hits = raycaster.intersectObjects(proxy!.getRaycastTargets(), true)
    expect(hits.length).toBeGreaterThan(0)
    const resolvedMesh = proxy!.resolveHitMesh(hits[0]!.object, hits[0]!.batchId)
    expect(resolvedMesh).toBe(targetB)
    expect(nodeToPath.get(resolvedMesh as unknown as KinematicsNodeLike)).toBe('Root/ModuleB[0]/PartB_2[0]')

    // Hiding ModuleA hides all 6 ModuleA instances in batch while ModuleB stays visible
    proxy!.syncVisibility(new Set(['Root/ModuleA[0]']))
    const targetA = modAMeshes[0]!
    raycaster.set(new THREE.Vector3(targetA.position.x, targetA.position.y, 5), new THREE.Vector3(0, 0, -1))
    expect(raycaster.intersectObjects(proxy!.getRaycastTargets(), true)).toHaveLength(0)

    // Moving ModuleB + syncMatrices updates BatchedMesh raycast hit location
    targetB.position.set(20, 20, 0)
    root.updateMatrixWorld(true)
    proxy!.syncMatrices()
    raycaster.set(new THREE.Vector3(20, 20, 5), new THREE.Vector3(0, 0, -1))
    const movedHits = raycaster.intersectObjects(proxy!.getRaycastTargets(), true)
    expect(movedHits.length).toBeGreaterThan(0)
    expect(proxy!.resolveHitMesh(movedHits[0]!.object, movedHits[0]!.batchId)).toBe(targetB)

    // Ghost Focus fallback restores batched source mesh visibility; dispose leaves sharedMat untouched
    proxy!.setActive(false, new Set())
    expect(proxy!.active).toBe(false)
    expect(targetB.visible).toBe(true)

    proxy!.dispose()
    expect(matDisposeSpy).not.toHaveBeenCalled()
  })
})
