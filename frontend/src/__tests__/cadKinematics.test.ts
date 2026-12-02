import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  applyGhostIsolation,
  applyKinematicsAndExplode,
  buildNodePathIndex,
  captureRestPoses,
  easeInOutCubic,
  getUnitToMmFactor,
  interpolateJointValues,
  pruneNonMeshCamerasAndLights,
  type KinematicsNodeLike,
  type MeshLike
} from '@/utils/cad/cadKinematics'
import type { CadJointBinding } from '@/types/pitBox'

function buildRobotTree() {
  const root = new THREE.Group()
  root.name = 'Robot'

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshStandardMaterial({ color: 0x333333 }))
  chassis.name = 'Chassis'

  const leftArm = new THREE.Group()
  leftArm.name = 'Arm'
  leftArm.position.set(1, 0, 0)
  const leftClaw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0x00ff00 }))
  leftClaw.name = 'Claw'
  leftArm.add(leftClaw)

  const rightArm = new THREE.Group()
  rightArm.name = 'Arm'
  rightArm.position.set(-1, 0, 0)
  const rightClaw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0x0000ff }))
  rightClaw.name = 'Claw'
  rightArm.add(rightClaw)

  const unnamed = new THREE.Group()
  unnamed.name = ''

  root.add(chassis, leftArm, rightArm, unnamed)
  return { root, chassis, leftArm, leftClaw, rightArm, rightClaw, unnamed }
}

describe('cadKinematics', () => {
  it('builds deterministic nodePath with sibling disambiguation and never depends on uuid', () => {
    const a = buildRobotTree()
    const b = buildRobotTree()

    const idxA = buildNodePathIndex(a.root as unknown as KinematicsNodeLike)
    const idxB = buildNodePathIndex(b.root as unknown as KinematicsNodeLike)

    expect(a.leftArm.uuid).not.toBe(b.leftArm.uuid)
    expect(idxA.nodeToPath.get(a.leftArm as unknown as KinematicsNodeLike)).toBe('Robot/Arm[0]')
    expect(idxA.nodeToPath.get(a.rightArm as unknown as KinematicsNodeLike)).toBe('Robot/Arm[1]')
    expect(idxA.nodeToPath.get(a.leftClaw as unknown as KinematicsNodeLike)).toBe('Robot/Arm[0]/Claw[0]')
    expect(idxA.nodeToPath.get(a.unnamed as unknown as KinematicsNodeLike)).toBe('Robot/Node[0]')

    expect(Array.from(idxA.pathToNode.keys())).toEqual(Array.from(idxB.pathToNode.keys()))
  })

  it('recomputes hinge & slider transforms from rest pose with zero cumulative drift', () => {
    const tree = buildRobotTree()
    const { pathToNode } = buildNodePathIndex(tree.root as unknown as KinematicsNodeLike)
    const restPoses = captureRestPoses(tree.root as unknown as KinematicsNodeLike, pathToNode)

    const joints: CadJointBinding[] = [
      {
        id: 'arm_hinge',
        name: 'Arm Hinge',
        nodePath: 'Robot/Arm[0]',
        type: 'hinge',
        axis: 'z',
        axisSpace: 'local',
        pivotOffsetLocal: [0, 0.5, 0],
        min: -90,
        max: 90,
        defaultValue: 0
      },
      {
        id: 'right_slider',
        name: 'Elevator',
        nodePath: 'Robot/Arm[1]',
        type: 'slider',
        axis: 'y',
        axisSpace: 'local',
        min: 0,
        max: 500,
        defaultValue: 0
      }
    ]

    // Repeated cycles back and forth
    for (let step = 0; step < 25; step++) {
      applyKinematicsAndExplode(
        pathToNode,
        restPoses,
        joints,
        { arm_hinge: 45, right_slider: 250 },
        { modelUnit: 'm', explodeAmount: 0, explodeScale: 1 }
      )
      applyKinematicsAndExplode(
        pathToNode,
        restPoses,
        joints,
        { arm_hinge: 0, right_slider: 0 },
        { modelUnit: 'm', explodeAmount: 0, explodeScale: 1 }
      )
    }

    expect(tree.leftArm.position.x).toBeCloseTo(1, 6)
    expect(tree.leftArm.position.y).toBeCloseTo(0, 6)
    expect(tree.leftArm.quaternion.w).toBeCloseTo(1, 6)
    expect(tree.rightArm.position.y).toBeCloseTo(0, 6)

    // Verify 90 deg local hinge around pivotOffsetLocal [0, 0.5, 0] keeps the pivot world point fixed
    applyKinematicsAndExplode(
      pathToNode,
      restPoses,
      joints,
      { arm_hinge: 90, right_slider: 250 },
      { modelUnit: 'm', explodeAmount: 0, explodeScale: 1 }
    )
    const pivotWorldAfter = new THREE.Vector3(0, 0.5, 0).applyQuaternion(tree.leftArm.quaternion).add(tree.leftArm.position)
    expect(pivotWorldAfter.x).toBeCloseTo(1, 5)
    expect(pivotWorldAfter.y).toBeCloseTo(0.5, 5)
    expect(pivotWorldAfter.z).toBeCloseTo(0, 5)

    // Slider 250mm in meter units = 0.25m
    expect(tree.rightArm.position.y).toBeCloseTo(0.25, 5)

    // Verify parent-space hinge pivot
    const parentHinge: CadJointBinding = {
      id: 'parent_hinge',
      name: 'Parent Hinge',
      nodePath: 'Robot/Arm[0]',
      type: 'hinge',
      axis: 'z',
      axisSpace: 'parent',
      pivotOffsetLocal: [0, 0, 0],
      min: -180,
      max: 180,
      defaultValue: 0
    }
    applyKinematicsAndExplode(
      pathToNode,
      restPoses,
      [parentHinge],
      { parent_hinge: 90 },
      { modelUnit: 'mm', explodeAmount: 0, explodeScale: 1 }
    )
    expect(tree.leftArm.position.x).toBeCloseTo(0, 5)
    expect(tree.leftArm.position.y).toBeCloseTo(1, 5)
    expect(getUnitToMmFactor('in')).toBeCloseTo(25.4, 5)
  })

  it('interpolates pose presets smoothly with cubic easing and applies Ghost X-Ray isolation cleanly', () => {
    const tree = buildRobotTree()
    const { pathToNode } = buildNodePathIndex(tree.root as unknown as KinematicsNodeLike)
    const origMaterials = new WeakMap<object, unknown>()
    const ghostMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.14 })

    const origChassisMat = tree.chassis.material
    const origLeftClawMat = tree.leftClaw.material
    const origRightClawMat = tree.rightClaw.material

    // Isolate Arm[0] subtree -> leftClaw keeps original, chassis & rightClaw become ghostMat
    const iso = applyGhostIsolation(
      tree.root as unknown as MeshLike,
      'Robot/Arm[0]',
      pathToNode as Map<string, MeshLike>,
      true,
      origMaterials,
      ghostMat
    )
    expect(iso.focusedMeshCount).toBe(1)
    expect(iso.ghostedMeshCount).toBe(2)
    expect(tree.leftClaw.material).toBe(origLeftClawMat)
    expect(tree.chassis.material).toBe(ghostMat)
    expect(tree.rightClaw.material).toBe(ghostMat)

    // Disable Ghost -> 100% restored from WeakMap
    const restored = applyGhostIsolation(
      tree.root as unknown as MeshLike,
      'Robot/Arm[0]',
      pathToNode as Map<string, MeshLike>,
      false,
      origMaterials,
      ghostMat
    )
    expect(restored.ghostedMeshCount).toBe(0)
    expect(tree.chassis.material).toBe(origChassisMat)
    expect(tree.leftClaw.material).toBe(origLeftClawMat)
    expect(tree.rightClaw.material).toBe(origRightClawMat)

    // Interpolation & easing checks
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(0.5)).toBe(0.5)
    expect(easeInOutCubic(1)).toBe(1)

    const joint: CadJointBinding = {
      id: 'j1',
      name: 'J1',
      nodePath: 'Robot/Arm[0]',
      type: 'hinge',
      axis: 'x',
      min: 0,
      max: 100,
      defaultValue: 0
    }
    const mid = interpolateJointValues({ j1: 0 }, { j1: 100 }, 0.5, [joint])
    expect(mid.j1).toBeCloseTo(50, 5)
    const end = interpolateJointValues({ j1: 0 }, { j1: 150 }, 1, [joint])
    expect(end.j1).toBe(100) // clamped to joint.max
  })

  it('prunes stray cameras and lights without deleting mesh-bearing parents', () => {
    const root = new THREE.Group()
    root.name = 'Root'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
    mesh.name = 'Body'
    const cam = new THREE.PerspectiveCamera()
    cam.name = 'FusionCamera'
    const light = new THREE.PointLight()
    light.name = 'FusionLight'
    const lightWithMeshChild = new THREE.PointLight()
    lightWithMeshChild.name = 'LightParent'
    lightWithMeshChild.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    root.add(mesh, cam, light, lightWithMeshChild)

    const removed = pruneNonMeshCamerasAndLights(root as unknown as KinematicsNodeLike)
    expect(removed).toBe(2)
    expect(root.children.map((c) => c.name)).toEqual(['Body', 'LightParent'])
  })
})
