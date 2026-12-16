import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildNodePathIndex, type KinematicsNodeLike } from '@sp27/utils/cad/cadKinematics';
import { computeArrayBufferSha256 } from '@sp27/services/cadAssetStorage';
import type {
  CadJointBinding,
  CadPosePreset,
  PitBoxLocalConfig,
} from '@sp27/types/pitBox';

export interface ProceduralCadBundle {
  readonly assetId: string;
  readonly buffer: ArrayBuffer;
  readonly localConfig: PitBoxLocalConfig;
}

function makeBoxMesh(
  name: string,
  size: [number, number, number],
  color: number,
  metalness: number,
  roughness: number,
  pos: [number, number, number],
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(size[0], size[1], size[2]);
  const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(pos[0], pos[1], pos[2]);
  return mesh;
}

function buildProceduralRobotScene(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.name = 'Root';

  const gunmetal = 0x262d33;
  const darkAlloy = 0x161b1f;
  const silverAlu = 0x9aa6b2;
  const signalGreen = 0x39ff14;
  const wheelRubber = 0x1e2226;

  // 1. Chassis Base (~420mm x 420mm footprint in meters)
  const chassis = new THREE.Group();
  chassis.name = 'Chassis_Base';
  chassis.add(
    makeBoxMesh('Base_Plate', [0.38, 0.014, 0.40], gunmetal, 0.65, 0.35, [0, 0.045, 0]),
    makeBoxMesh('Rail_Left', [0.028, 0.055, 0.41], silverAlu, 0.78, 0.25, [-0.18, 0.065, 0]),
    makeBoxMesh('Rail_Right', [0.028, 0.055, 0.41], silverAlu, 0.78, 0.25, [0.18, 0.065, 0]),
    makeBoxMesh('Rear_Bumper', [0.38, 0.048, 0.026], darkAlloy, 0.55, 0.45, [0, 0.065, -0.195]),
    makeBoxMesh('Battery_Pack', [0.11, 0.075, 0.065], 0x24661a, 0.25, 0.55, [-0.09, 0.09, -0.12]),
    makeBoxMesh('Control_Hub', [0.09, 0.032, 0.09], darkAlloy, 0.35, 0.45, [0.09, 0.068, -0.11]),
  );

  // 4 Mecanum Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.038, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: wheelRubber, metalness: 0.15, roughness: 0.85 });
  const hubMat = new THREE.MeshStandardMaterial({ color: signalGreen, metalness: 0.3, roughness: 0.4 });
  const hubGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.041, 12);
  hubGeo.rotateZ(Math.PI / 2);

  const wheelCoords: Array<[string, number, number]> = [
    ['Wheel_FL', -0.205, 0.14],
    ['Wheel_FR', 0.205, 0.14],
    ['Wheel_RL', -0.205, -0.14],
    ['Wheel_RR', 0.205, -0.14],
  ];
  for (const [wName, wx, wz] of wheelCoords) {
    const wGroup = new THREE.Group();
    wGroup.name = wName;
    wGroup.position.set(wx, 0.048, wz);
    wGroup.add(new THREE.Mesh(wheelGeo, wheelMat), new THREE.Mesh(hubGeo, hubMat));
    chassis.add(wGroup);
  }
  scene.add(chassis);

  // 2. Intake Arm (Hinge around X at front chassis pivot)
  const intakeArm = new THREE.Group();
  intakeArm.name = 'Intake_Arm';
  intakeArm.position.set(0, 0.085, 0.17);
  intakeArm.add(
    makeBoxMesh('Intake_Link_L', [0.018, 0.022, 0.14], silverAlu, 0.75, 0.28, [-0.12, 0, 0.06]),
    makeBoxMesh('Intake_Link_R', [0.018, 0.022, 0.14], silverAlu, 0.75, 0.28, [0.12, 0, 0.06]),
    makeBoxMesh('Intake_Roller_Bar', [0.27, 0.036, 0.036], signalGreen, 0.25, 0.45, [0, -0.005, 0.125]),
  );
  scene.add(intakeArm);

  // 3. Flower Lift Carriage (Vertical Y Slider along mast)
  const liftMast = makeBoxMesh('Mast_Extrusion_L', [0.026, 0.34, 0.026], silverAlu, 0.8, 0.24, [-0.075, 0.22, -0.02]);
  const liftMastR = makeBoxMesh('Mast_Extrusion_R', [0.026, 0.34, 0.026], silverAlu, 0.8, 0.24, [0.075, 0.22, -0.02]);
  chassis.add(liftMast, liftMastR);

  const flowerLift = new THREE.Group();
  flowerLift.name = 'Flower_Lift';
  flowerLift.position.set(0, 0.14, 0.01);
  flowerLift.add(
    makeBoxMesh('Lift_Carriage', [0.17, 0.05, 0.048], gunmetal, 0.65, 0.35, [0, 0, -0.02]),
    makeBoxMesh('Claw_Bracket', [0.14, 0.024, 0.11], silverAlu, 0.75, 0.28, [0, 0.02, 0.05]),
    makeBoxMesh('Nectar_Gripper', [0.11, 0.034, 0.055], signalGreen, 0.3, 0.4, [0, 0.02, 0.105]),
  );
  scene.add(flowerLift);

  // 4. Flywheel Turret (Hinge around Y on upper deck)
  const flywheelTurret = new THREE.Group();
  flywheelTurret.name = 'Flywheel_Turret';
  flywheelTurret.position.set(0, 0.135, -0.06);
  flywheelTurret.add(
    makeBoxMesh('Turret_Base', [0.13, 0.024, 0.13], darkAlloy, 0.6, 0.4, [0, 0, 0]),
    makeBoxMesh('Shooter_Hood', [0.11, 0.085, 0.15], gunmetal, 0.65, 0.32, [0, 0.05, 0.02]),
    makeBoxMesh('Flywheel_Accent', [0.115, 0.014, 0.04], signalGreen, 0.3, 0.4, [0, 0.095, 0.055]),
  );
  scene.add(flywheelTurret);

  return scene;
}

export async function buildDemoRobotCadAsset(eventId: string): Promise<ProceduralCadBundle> {
  const scene = buildProceduralRobotScene();
  const exporter = new GLTFExporter();
  const glb = await exporter.parseAsync(scene, { binary: true });
  const buffer = glb instanceof ArrayBuffer ? glb : new Uint8Array(glb as unknown as ArrayBufferLike).slice().buffer;

  // Parse exported GLB once to resolve exact nodePath strings & mesh/triangle counts
  const loader = new GLTFLoader();
  const parsed = await loader.parseAsync(buffer.slice(0), '');
  parsed.scene.name = parsed.scene.name || 'Root';
  const index = buildNodePathIndex(parsed.scene as unknown as KinematicsNodeLike);

  let triangleCount = 0;
  parsed.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.geometry.index) {
      triangleCount += Math.floor(mesh.geometry.index.count / 3);
    } else if (mesh.geometry.attributes.position) {
      triangleCount += Math.floor(mesh.geometry.attributes.position.count / 3);
    }
  });

  const findPathByName = (targetName: string): string => {
    const found = index.nodes.find((n) => n.name === targetName);
    return found?.nodePath ?? `Root/${targetName}[0]`;
  };

  const joints: CadJointBinding[] = [
    {
      id: 'joint-intake-arm',
      name: 'Intake Arm',
      nodePath: findPathByName('Intake_Arm'),
      type: 'hinge',
      axis: 'x',
      axisSpace: 'local',
      min: -15,
      max: 75,
      defaultValue: 0,
    },
    {
      id: 'joint-flower-lift',
      name: 'Flower Lift',
      nodePath: findPathByName('Flower_Lift'),
      type: 'slider',
      axis: 'y',
      axisSpace: 'local',
      min: 0,
      max: 240,
      defaultValue: 0,
    },
    {
      id: 'joint-flywheel-turret',
      name: 'Flywheel Turret',
      nodePath: findPathByName('Flywheel_Turret'),
      type: 'hinge',
      axis: 'y',
      axisSpace: 'local',
      min: -45,
      max: 45,
      defaultValue: 0,
    },
  ];

  const presets: CadPosePreset[] = [
    {
      id: 'preset-stowed',
      name: 'Stowed',
      jointValues: {
        'joint-intake-arm': 0,
        'joint-flower-lift': 0,
        'joint-flywheel-turret': 0,
      },
      transitionMs: 360,
    },
    {
      id: 'preset-intake',
      name: 'Intake Ready',
      jointValues: {
        'joint-intake-arm': 58,
        'joint-flower-lift': 25,
        'joint-flywheel-turret': -18,
      },
      transitionMs: 420,
    },
    {
      id: 'preset-high-flower',
      name: 'High Flower Score',
      jointValues: {
        'joint-intake-arm': -10,
        'joint-flower-lift': 220,
        'joint-flywheel-turret': 24,
      },
      transitionMs: 480,
    },
  ];

  const sha256 = await computeArrayBufferSha256(buffer);
  const assetId = `cad_demo_${eventId}_hiverunner`;
  const localConfig: PitBoxLocalConfig = {
    version: 1,
    eventId,
    activeAssetId: assetId,
    assetMeta: {
      id: assetId,
      eventId,
      fileName: 'HiveRunner_v3_27570.glb',
      format: 'glb',
      byteSize: buffer.byteLength,
      sha256,
      triangleCount,
      nodeCount: index.nodes.length,
      boundingBoxMm: [448, 390, 440],
      unit: 'm',
      uploadedAt: Date.now(),
    },
    modelUnit: 'm',
    joints,
    presets,
    cameraPresets: [],
    robotDisplayName: 'HiveRunner v3 (#27570)',
    updatedAt: Date.now(),
  };

  return { assetId, buffer, localConfig };
}
