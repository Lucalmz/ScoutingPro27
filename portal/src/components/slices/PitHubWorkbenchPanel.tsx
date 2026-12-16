import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  GridHelper,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import type { CadJointBinding, FalseChargeFlag } from '@sp27/types/pitBox';
import {
  applyGhostIsolation,
  applyKinematicsAndExplode,
  buildNodePathIndex,
  captureRestPoses,
  type KinematicsNodeLike,
  type MeshLike,
  type NodeRestPose,
} from '@sp27/utils/cad/cadKinematics';
import { AlertTriangle, BatteryCharging, Box, Eye, Flame, RefreshCw } from 'lucide-react';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { usePortalTheme, type PortalLocale } from '@/types/portal';

const CAD_JOINTS: CadJointBinding[] = [
  {
    id: 'turret_yaw',
    name: 'Turret Yaw',
    nodePath: 'HiveRunner/Turret[0]',
    type: 'hinge',
    axis: 'y',
    axisSpace: 'local',
    pivotOffsetLocal: [0, 0, 0],
    min: -90,
    max: 90,
    defaultValue: 0,
  },
  {
    id: 'arm_hinge',
    name: 'Arm Lift Hinge',
    nodePath: 'HiveRunner/Turret[0]/Arm[0]',
    type: 'hinge',
    axis: 'z',
    axisSpace: 'local',
    pivotOffsetLocal: [0, -0.35, 0],
    min: -15,
    max: 115,
    defaultValue: 28,
  },
];

const GHOST_FOCUS_PATH = 'HiveRunner/Turret[0]/Arm[0]';

function verdictBadgeStyle(verdict: string): string {
  switch (verdict) {
    case 'VERIFIED_REAL':
      return 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--signal-live-ink)]';
    case 'FALSE_CHARGE':
      return 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]';
    case 'SUSPECT':
      return 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]';
    default:
      return 'border-[var(--sp-border)] bg-[var(--accent)] text-[var(--text-secondary)]';
  }
}

export interface PitHubWorkbenchPanelProps {
  readonly locale: PortalLocale;
}

export function PitHubWorkbenchPanel({ locale }: PitHubWorkbenchPanelProps) {
  const sandbox = usePortalSandbox();
  const { theme } = usePortalTheme();
  const isZh = locale === 'zh';
  const isDark = theme === 'dark';

  const cadContainerRef = useRef<HTMLDivElement>(null);
  const cadCanvasRef = useRef<HTMLCanvasElement>(null);
  const [explodePct, setExplodePct] = useState(18);
  const [armAngleDeg, setArmAngleDeg] = useState(32);
  const [turretAngleDeg, setTurretAngleDeg] = useState(15);
  const [ghostXRay, setGhostXRay] = useState(false);
  const [cadFallbackSvg, setCadFallbackSvg] = useState(false);
  const [cadTelemetry, setCadTelemetry] = useState({ focused: 4, ghosted: 0 });

  const kinematicsCtxRef = useRef<{
    renderer: WebGLRenderer;
    scene: Scene;
    grid: GridHelper;
    root: Group;
    chassisMat: MeshStandardMaterial;
    accentMat: MeshStandardMaterial;
    signalMat: MeshStandardMaterial;
    wheelMat: MeshStandardMaterial;
    rimLight: DirectionalLight;
    pathToNode: Map<string, KinematicsNodeLike>;
    restPoses: Map<string, NodeRestPose>;
    originalMaterials: WeakMap<object, unknown>;
    ghostMaterial: MeshStandardMaterial;
    renderFrame: () => void;
  } | null>(null);

  // Initialize Three.js CAD stage with REAL cadKinematics.ts
  useEffect(() => {
    const container = cadContainerRef.current;
    const canvas = cadCanvasRef.current;
    if (!container || !canvas) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let rafId = 0;
    let disposed = false;

    try {
      const renderer = new WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

      const scene = new Scene();
      const camera = new PerspectiveCamera(38, 16 / 10, 0.1, 100);
      camera.position.set(2.5, 2.0, 3.1);
      camera.lookAt(0, 0.45, 0);

      const grid = new GridHelper(5, 10, 0x2a2f38, 0x161920);
      grid.position.y = -0.18;
      scene.add(grid);

      scene.add(new AmbientLight(0xffffff, 0.92));
      const keyLight = new DirectionalLight(0xffffff, 1.5);
      keyLight.position.set(3.2, 4.5, 2.8);
      scene.add(keyLight);
      const rimLight = new DirectionalLight(0x00c758, 0.45);
      rimLight.position.set(-3, 2.0, -2.5);
      scene.add(rimLight);

      const root = new Group();
      root.name = 'HiveRunner';

      const chassisMat = new MeshStandardMaterial({
        color: 0x3f444e,
        metalness: 0.65,
        roughness: 0.35,
      });
      const accentMat = new MeshStandardMaterial({
        color: 0xd4d2cc,
        metalness: 0.72,
        roughness: 0.28,
      });
      const signalMat = new MeshStandardMaterial({
        color: 0x00c758,
        metalness: 0.35,
        roughness: 0.4,
      });
      const wheelMat = new MeshStandardMaterial({
        color: 0x1a1d22,
        metalness: 0.25,
        roughness: 0.75,
      });
      const ghostMaterial = new MeshStandardMaterial({
        color: 0xecebe7,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });

      const chassis = new Mesh(new BoxGeometry(1.45, 0.18, 1.45), chassisMat);
      chassis.name = 'Chassis';
      chassis.position.set(0, 0.05, 0);
      root.add(chassis);

      const wheelOffsets: Array<[number, number]> = [
        [-0.78, -0.52],
        [0.78, -0.52],
        [-0.78, 0.52],
        [0.78, 0.52],
      ];
      wheelOffsets.forEach(([wx, wz], idx) => {
        const wheel = new Mesh(new CylinderGeometry(0.18, 0.18, 0.12, 18), wheelMat);
        wheel.name = `Wheel_${idx}`;
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wx, 0, wz);
        root.add(wheel);
      });

      const turret = new Group();
      turret.name = 'Turret';
      turret.position.set(0, 0.24, 0);
      const turretBase = new Mesh(new CylinderGeometry(0.32, 0.36, 0.18, 20), accentMat);
      turretBase.name = 'TurretRing';
      turret.add(turretBase);

      const arm = new Group();
      arm.name = 'Arm';
      arm.position.set(0.08, 0.42, 0);
      const armBeam = new Mesh(new BoxGeometry(0.16, 0.92, 0.16), accentMat);
      armBeam.name = 'ArmBeam';
      arm.add(armBeam);

      const intakeClaw = new Mesh(new BoxGeometry(0.42, 0.14, 0.38), signalMat);
      intakeClaw.name = 'IntakeClaw';
      intakeClaw.position.set(0.24, 0.44, 0);
      arm.add(intakeClaw);

      turret.add(arm);
      root.add(turret);
      scene.add(root);

      const { pathToNode } = buildNodePathIndex(root as unknown as KinematicsNodeLike);
      const restPoses = captureRestPoses(root as unknown as KinematicsNodeLike, pathToNode);
      const originalMaterials = new WeakMap<object, unknown>();

      const syncResize = () => {
        const rect = container.getBoundingClientRect();
        const w = Math.max(260, Math.floor(rect.width));
        const h = Math.max(200, Math.floor(rect.height));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };

      const renderFrame = () => {
        if (disposed) return;
        renderer.render(scene, camera);
      };

      syncResize();
      kinematicsCtxRef.current = {
        renderer,
        scene,
        grid,
        root,
        chassisMat,
        accentMat,
        signalMat,
        wheelMat,
        rimLight,
        pathToNode,
        restPoses,
        originalMaterials,
        ghostMaterial,
        renderFrame,
      };

      applyKinematicsAndExplode(
        pathToNode,
        restPoses,
        CAD_JOINTS,
        { turret_yaw: turretAngleDeg, arm_hinge: armAngleDeg },
        { modelUnit: 'm', explodeAmount: explodePct / 100, explodeScale: 0.9 },
      );
      renderFrame();

      const resizeObs =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncResize();
              renderFrame();
            })
          : null;
      resizeObs?.observe(container);

      let angle = 0.68;
      const tick = () => {
        if (disposed || reducedMotion) return;
        angle += 0.0045;
        camera.position.x = Math.sin(angle) * 3.55;
        camera.position.z = Math.cos(angle) * 3.55;
        camera.lookAt(0, 0.42, 0);
        renderer.render(scene, camera);
        rafId = window.requestAnimationFrame(tick);
      };

      const onMotionChange = () => {
        reducedMotion = motionQuery.matches;
        if (reducedMotion && rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
          renderFrame();
        } else if (!reducedMotion && rafId === 0) {
          rafId = window.requestAnimationFrame(tick);
        }
      };
      motionQuery.addEventListener('change', onMotionChange);

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(tick);
      }

      return () => {
        disposed = true;
        if (rafId !== 0) window.cancelAnimationFrame(rafId);
        motionQuery.removeEventListener('change', onMotionChange);
        resizeObs?.disconnect();
        if (kinematicsCtxRef.current?.grid) {
          kinematicsCtxRef.current.grid.dispose();
        }
        kinematicsCtxRef.current = null;
        chassisMat.dispose();
        accentMat.dispose();
        signalMat.dispose();
        wheelMat.dispose();
        ghostMaterial.dispose();
        renderer.dispose();
      };
    } catch {
      setCadFallbackSvg(true);
      return undefined;
    }
  }, []);

  // Dynamically adapt Three.js clear color, GridHelper, and materials to Dark / Light theme
  useEffect(() => {
    const ctx = kinematicsCtxRef.current;
    if (!ctx) return;

    ctx.renderer.setClearColor(isDark ? 0x040608 : 0xf1efe9, 1);

    // Swap GridHelper colors cleanly
    ctx.scene.remove(ctx.grid);
    ctx.grid.dispose();
    const nextGrid = new GridHelper(
      5,
      10,
      isDark ? 0x2a2f38 : 0xa8a29e,
      isDark ? 0x161920 : 0xd6d3cb,
    );
    nextGrid.position.y = -0.18;
    ctx.scene.add(nextGrid);
    ctx.grid = nextGrid;

    ctx.chassisMat.color.setHex(isDark ? 0x3f444e : 0x27272a);
    ctx.accentMat.color.setHex(isDark ? 0xd4d2cc : 0x52525b);
    ctx.signalMat.color.setHex(isDark ? 0x00c758 : 0x048a3e);
    ctx.wheelMat.color.setHex(isDark ? 0x1a1d22 : 0x18181b);
    ctx.ghostMaterial.color.setHex(isDark ? 0xecebe7 : 0x3f3f46);
    ctx.rimLight.color.setHex(isDark ? 0x00c758 : 0x048a3e);

    ctx.renderFrame();
  }, [isDark]);

  // Re-run real cadKinematics whenever sliders or Ghost X-Ray change
  useEffect(() => {
    const ctx = kinematicsCtxRef.current;
    if (!ctx) return;
    applyKinematicsAndExplode(
      ctx.pathToNode,
      ctx.restPoses,
      CAD_JOINTS,
      { turret_yaw: turretAngleDeg, arm_hinge: armAngleDeg },
      { modelUnit: 'm', explodeAmount: explodePct / 100, explodeScale: 0.9 },
    );
    const iso = applyGhostIsolation(
      ctx.root as unknown as MeshLike,
      GHOST_FOCUS_PATH,
      ctx.pathToNode as unknown as Map<string, MeshLike>,
      ghostXRay,
      ctx.originalMaterials,
      ctx.ghostMaterial,
    );
    setCadTelemetry({ focused: iso.focusedMeshCount, ghosted: iso.ghostedMeshCount });
    ctx.renderFrame();
  }, [explodePct, armAngleDeg, turretAngleDeg, ghostXRay]);

  // Battery Lab State
  const [selectedBatteryId, setSelectedBatteryId] = useState<string>(
    sandbox.batteries[0]?.id ?? 'bat-01',
  );
  const activeBattery = useMemo(
    () => sandbox.batteries.find((b) => b.id === selectedBatteryId) ?? sandbox.batteries[0]!,
    [sandbox.batteries, selectedBatteryId],
  );
  const [restVInput, setRestVInput] = useState<number>(activeBattery.voltageV);
  const [loadedVInput, setLoadedVInput] = useState<number>(activeBattery.loadedVoltageV);
  const [loadCurrentInput, setLoadCurrentInput] = useState<number>(activeBattery.loadTestCurrentA);

  const selectBattery = (batId: string) => {
    setSelectedBatteryId(batId);
    const found = sandbox.batteries.find((b) => b.id === batId);
    if (found) {
      setRestVInput(found.voltageV);
      setLoadedVInput(found.loadedVoltageV);
      setLoadCurrentInput(found.loadTestCurrentA);
    }
  };

  const activeDiag = sandbox.batteryDiagnostics[activeBattery.id];
  const predStats = sandbox.schedulePrediction.activeStats;

  return (
    <div className="slice-panel-enter space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] pb-4">
        <div>
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            THREE.JS 0.187 · CADKINEMATICS.TS · BATTERYENGINE.TS · MEDIAN+MAD 1.4826
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[var(--foreground)]">
            {isZh
              ? 'Pit Hub 3D 机构运动学、电池假电诊断实验室与抗离群赛程预测'
              : 'Pit Hub 3D CAD Kinematics, False-Charge Battery Lab & MAD Pace Predictor'}
          </h3>
        </div>

        <div
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-xs ${
            sandbox.nextMatchStatus.needsBatterySwapWarning
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
              : 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--signal-live-ink)]'
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Q6 {sandbox.nextMatchStatus.formattedCountdown} ·{' '}
            {sandbox.nextMatchStatus.needsBatterySwapWarning
              ? isZh
                ? '<20m 建议立即换电'
                : '<20m Swap Battery Alert'
              : isZh
                ? '电量状态就绪'
                : 'Battery Ready'}
          </span>
        </div>
      </div>

      {/* Top Grid: 3D CAD Stage + Battery False-Charge Lab */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.05fr_1.15fr] gap-5">
        {/* 3D CAD Kinematics Stage */}
        <div
          data-guide-target="demo-pitbox-cad"
          className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 mono-micro-label text-[var(--foreground)]">
              <Box className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span>CADKINEMATICS · HIVERUNNER V3</span>
            </span>

            <button
              type="button"
              onClick={() => setGhostXRay((prev) => !prev)}
              aria-pressed={ghostXRay}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[10.5px] slice-transition-card cursor-pointer ${
                ghostXRay
                  ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              <Eye className="h-3 w-3 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span>Ghost X-Ray (0.14)</span>
            </button>
          </div>

          <div
            ref={cadContainerRef}
            className="relative h-56 sm:h-64 w-full rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] overflow-hidden"
          >
            {!cadFallbackSvg ? (
              <canvas
                ref={cadCanvasRef}
                className="block h-full w-full"
                aria-label={isZh ? 'Three.js 3D 机器人运动学装配画布' : 'Three.js 3D robot kinematics stage'}
              />
            ) : (
              <svg viewBox="0 0 360 220" className="h-full w-full" role="img" aria-label="CAD kinematic fallback">
                <g transform={`translate(180, 148) rotate(${turretAngleDeg * 0.25})`}>
                  <rect
                    x="-62"
                    y="0"
                    width="124"
                    height="24"
                    rx="4"
                    fill={isDark ? '#3f444e' : '#27272a'}
                    fillOpacity={ghostXRay ? 0.14 : 0.85}
                    stroke={isDark ? '#ecebe7' : '#111214'}
                    strokeOpacity={ghostXRay ? 0.25 : 0.55}
                  />
                  <g transform={`translate(0, ${-explodePct * 0.25}) rotate(${-armAngleDeg * 0.55})`}>
                    <rect x="-8" y="-76" width="16" height="76" rx="3" fill={isDark ? '#d4d2cc' : '#52525b'} />
                    <rect x="-24" y="-92" width="48" height="16" rx="3" fill={isDark ? '#00c758' : '#048a3e'} />
                  </g>
                </g>
              </svg>
            )}

            <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex items-center justify-between font-mono text-[10px] text-[var(--text-secondary)]">
              <span>
                Explode {explodePct}% · Arm {armAngleDeg}° · Turret {turretAngleDeg}°
              </span>
              <span>
                Focused: {cadTelemetry.focused} · Ghosted(0.14): {cadTelemetry.ghosted}
              </span>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div>
              <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-body)] mb-1">
                <label htmlFor="cad-explode-range">0–100% Explode View</label>
                <span className="text-[var(--foreground)]">{explodePct}%</span>
              </div>
              <input
                id="cad-explode-range"
                type="range"
                min={0}
                max={100}
                value={explodePct}
                onChange={(e) => setExplodePct(Number(e.target.value))}
                className="sp27-range"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-body)] mb-1">
                  <label htmlFor="cad-arm-range">Arm Hinge DOF</label>
                  <span className="text-[var(--foreground)]">{armAngleDeg}°</span>
                </div>
                <input
                  id="cad-arm-range"
                  type="range"
                  min={-15}
                  max={115}
                  value={armAngleDeg}
                  onChange={(e) => setArmAngleDeg(Number(e.target.value))}
                  className="sp27-range"
                />
              </div>
              <div>
                <div className="flex items-center justify-between font-mono text-[11px] text-[var(--text-body)] mb-1">
                  <label htmlFor="cad-turret-range">Turret Hinge DOF</label>
                  <span className="text-[var(--foreground)]">{turretAngleDeg}°</span>
                </div>
                <input
                  id="cad-turret-range"
                  type="range"
                  min={-90}
                  max={90}
                  value={turretAngleDeg}
                  onChange={(e) => setTurretAngleDeg(Number(e.target.value))}
                  className="sp27-range"
                />
              </div>
            </div>
          </div>
        </div>

        {/* False-Charge Battery Lab */}
        <div
          data-guide-target="demo-pitbox-battery"
          className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 mono-micro-label text-[var(--foreground)]">
              <BatteryCharging className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span>FALSE-CHARGE BATTERY LAB · 10Ω / 18A NIMH / 120A SLA</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--signal-live-ink)]">
              Rec: {sandbox.batteryRecommendation.battery?.label ?? 'None'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {sandbox.batteries.map((bat) => {
              const diag = sandbox.batteryDiagnostics[bat.id];
              const isSelected = bat.id === activeBattery.id;
              return (
                <button
                  key={bat.id}
                  type="button"
                  onClick={() => selectBattery(bat.id)}
                  className={`rounded-lg border p-2 text-left font-mono text-[10.5px] slice-transition-card cursor-pointer ${
                    isSelected
                      ? 'border-[var(--signal-live-border)] bg-[var(--accent)]'
                      : 'border-[var(--sp-border)] bg-[var(--secondary)] hover:border-[var(--sp-border-strong)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[var(--foreground)]">
                    <span className="truncate font-semibold">{bat.label.split(' ')[0]}</span>
                    <span className="text-[9.5px] text-[var(--muted-foreground)]">
                      {diag?.healthGrade ?? bat.healthGrade}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[9.5px] text-[var(--text-secondary)] truncate">{bat.status}</div>
                </button>
              );
            })}
          </div>

          {activeDiag ? (
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-xs text-[var(--foreground)]">
                  {activeBattery.label} · {activeBattery.chemistry}
                </div>
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${verdictBadgeStyle(
                    activeDiag.verdict,
                  )}`}
                >
                  {activeDiag.verdict}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                <div>
                  <div className="text-[9.5px] text-[var(--muted-foreground)]">SOH</div>
                  <div className="text-[var(--foreground)]">{activeDiag.sohPct}%</div>
                </div>
                <div>
                  <div className="text-[9.5px] text-[var(--muted-foreground)]">False-Charge Risk</div>
                  <div
                    className={
                      activeDiag.falseChargeRiskScore >= 50
                        ? 'text-[var(--status-danger-fg)] font-semibold'
                        : 'text-[var(--signal-live-ink)] font-semibold'
                    }
                  >
                    {activeDiag.falseChargeRiskScore}/100
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-[var(--muted-foreground)]">DCIR</div>
                  <div className="text-[var(--foreground)]">{activeDiag.effectiveIrMOhm ?? '—'} mΩ</div>
                </div>
                <div>
                  <div className="text-[9.5px] text-[var(--muted-foreground)]">Pred. Load V</div>
                  <div className="text-[var(--foreground)]">
                    {activeDiag.predictedMatchLoadV !== null ? `${activeDiag.predictedMatchLoadV.toFixed(2)}V` : '—'}
                  </div>
                </div>
              </div>

              {activeDiag.flags.length > 0 ? (
                <div className="flex flex-wrap gap-1 pt-1">
                  {activeDiag.flags.map((flag: FalseChargeFlag) => (
                    <span
                      key={flag}
                      className="rounded border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--status-warn-fg)]"
                    >
                      {flag}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setRestVInput(13.45);
                  setLoadedVInput(12.74);
                  setLoadCurrentInput(18);
                  sandbox.runBatteryLoadTest(activeBattery.id, 13.45, 12.74, 18);
                }}
                className="rounded border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2 py-1 font-mono text-[10px] text-[var(--signal-live-ink)] cursor-pointer"
              >
                {isZh ? '预设: 健康电芯' : 'Preset: Healthy'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestVInput(14.08);
                  setLoadedVInput(11.12);
                  setLoadCurrentInput(18);
                  sandbox.runBatteryLoadTest(activeBattery.id, 14.08, 11.12, 18);
                }}
                className="rounded border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-2 py-1 font-mono text-[10px] text-[var(--status-warn-fg)] cursor-pointer"
              >
                {isZh ? '预设: 虚电/假峰' : 'Preset: False Charge'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestVInput(11.75);
                  setLoadedVInput(9.4);
                  setLoadCurrentInput(18);
                  sandbox.runBatteryLoadTest(activeBattery.id, 11.75, 9.4, 18);
                }}
                className="rounded border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-1 font-mono text-[10px] text-[var(--status-danger-fg)] cursor-pointer"
              >
                {isZh ? '预设: 坏芯坍塌' : 'Preset: Dead Cell'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block font-mono text-[10px] text-[var(--text-secondary)]">
                Rest OCV (V)
                <input
                  type="number"
                  step="0.05"
                  value={restVInput}
                  onChange={(e) => setRestVInput(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 text-xs text-[var(--foreground)]"
                />
              </label>
              <label className="block font-mono text-[10px] text-[var(--text-secondary)]">
                Loaded (V)
                <input
                  type="number"
                  step="0.05"
                  value={loadedVInput}
                  onChange={(e) => setLoadedVInput(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 text-xs text-[var(--foreground)]"
                />
              </label>
              <label className="block font-mono text-[10px] text-[var(--text-secondary)]">
                Load (A)
                <input
                  type="number"
                  step="1"
                  value={loadCurrentInput}
                  onChange={(e) => setLoadCurrentInput(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 text-xs text-[var(--foreground)]"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  sandbox.runBatteryLoadTest(
                    activeBattery.id,
                    restVInput,
                    loadedVInput,
                    loadCurrentInput,
                  )
                }
                className="rounded-lg border border-[var(--sp-border-strong)] bg-[var(--accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
              >
                {isZh ? '执行 10Ω 负载诊断' : 'Run 10Ω Load Test'}
              </button>
              <button
                type="button"
                onClick={() => sandbox.mountOrSwapBattery(activeBattery.id)}
                disabled={activeBattery.status === 'IN_ROBOT'}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-[11px] slice-transition-card ${
                  activeBattery.status === 'IN_ROBOT'
                    ? 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-not-allowed'
                    : 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)] hover:opacity-90 cursor-pointer'
                }`}
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>
                  {activeBattery.status === 'IN_ROBOT'
                    ? isZh
                      ? '当前已装车 (IN_ROBOT)'
                      : 'Mounted (IN_ROBOT)'
                    : isZh
                      ? '原子换电装车 (Mount / Swap)'
                      : 'Atomic Mount / Swap'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* MAD Schedule Pace Predictor Strip */}
      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="mono-micro-label text-[var(--muted-foreground)]">
              SCHEDULEPREDICTOR.TS · MEDIAN + MAD (1.4826) · 0.85^AGE RECENCY DECAY
            </span>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {isZh
                ? '自动剥离场内故障/崩溃带来的极端长间隔离群值，同时保留正常节奏衰减预测。'
                : 'Isolates sudden field breakdown spikes via 50%-breakdown Median + MAD while preserving 0.85^age exponential recency pace.'}
            </p>
          </div>

          <button
            type="button"
            onClick={sandbox.toggleCrashSpike}
            aria-pressed={sandbox.crashSpikeInjected}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-mono text-xs slice-transition-card cursor-pointer ${
              sandbox.crashSpikeInjected
                ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
                : 'border-[var(--sp-border-strong)] bg-[var(--accent)] text-[var(--foreground)] hover:border-[var(--signal-live-border)]'
            }`}
          >
            <Flame className="h-3.5 w-3.5 text-[var(--status-warn-fg)]" aria-hidden="true" />
            <span>
              {sandbox.crashSpikeInjected
                ? isZh
                  ? '已注入 +28m 赛场故障尖峰 (点击恢复)'
                  : '+28m Crash Spike Active (Click to Clear)'
                : isZh
                  ? '注入 +28m 赛场故障尖峰'
                  : 'Inject +28m Field Crash Spike'}
            </span>
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
          <div className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-2.5">
            <div className="text-[10px] text-[var(--muted-foreground)]">Outliers Isolated</div>
            <div className="mt-1 text-sm font-medium text-[var(--signal-live-ink)]">
              {predStats?.outlierCount ?? 0} incident(s) excluded
            </div>
          </div>
          <div className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-2.5">
            <div className="text-[10px] text-[var(--muted-foreground)]">Schedule Eff. %</div>
            <div className="mt-1 text-sm font-medium text-[var(--foreground)]">
              {predStats?.efficiencyPct !== null && predStats?.efficiencyPct !== undefined
                ? `${predStats.efficiencyPct.toFixed(1)}%`
                : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-2.5">
            <div className="text-[10px] text-[var(--muted-foreground)]">Robust vs Naive Interval</div>
            <div className="mt-1 text-sm font-medium text-[var(--foreground)]">
              {predStats?.robustActualIntervalMin?.toFixed(1) ?? '—'}m vs{' '}
              <span className="text-[var(--text-secondary)]">
                {predStats?.naiveActualIntervalMin?.toFixed(1) ?? '—'}m
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-2.5">
            <div className="text-[10px] text-[var(--muted-foreground)]">Current Delay</div>
            <div className="mt-1 text-sm font-medium text-[var(--foreground)]">
              +
              {predStats?.currentDelayMin !== null && predStats?.currentDelayMin !== undefined
                ? Math.round(predStats.currentDelayMin)
                : 0}
              m
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
