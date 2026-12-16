import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eraser, Move, Pause, PenTool, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { StationType } from '@sp27/types';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { usePortalTheme, type PortalLocale } from '@/types/portal';

type WhiteboardPhase = 'auto' | 'teleop' | 'endgame';
type PlaySpeed = 0.5 | 1 | 2;

interface NormalizedPoint {
  x: number;
  y: number;
}

interface WhiteboardStroke {
  id: string;
  station: StationType;
  points: NormalizedPoint[];
  chainId?: string;
  order?: number;
}

interface RobotTokenState {
  station: StationType;
  teamNumber: number;
  x: number;
  y: number;
  heading: 0 | 90 | 180 | 270;
}

interface PhaseBoardState {
  strokes: WhiteboardStroke[];
  robots: Record<StationType, RobotTokenState>;
}

const ENDPOINT_SNAP_RADIUS = 0.045;
const CHAIN_BRIDGE_EPSILON = 0.008;
const ROBOT_CHAIN_MATCH_RADIUS = 0.16;

const FIELD_COLS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const FIELD_ROWS = ['1', '2', '3', '4', '5', '6'] as const;

const STATION_META: Record<
  StationType,
  { label: string; darkColor: string; lightColor: string; pill: string }
> = {
  red1: {
    label: 'R1',
    darkColor: '#FF5D52',
    lightColor: '#dc2626',
    pill: 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]',
  },
  red2: {
    label: 'R2',
    darkColor: '#FF8F87',
    lightColor: '#ea580c',
    pill: 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]',
  },
  blue1: {
    label: 'B1',
    darkColor: '#4FA3FF',
    lightColor: '#2563eb',
    pill: 'border-[var(--status-blue-border)] bg-[var(--status-blue-bg)] text-[var(--status-blue-fg)]',
  },
  blue2: {
    label: 'B2',
    darkColor: '#5ED3E0',
    lightColor: '#0d9488',
    pill: 'border-[var(--status-ai-border)] bg-[var(--status-ai-bg)] text-[var(--status-ai-fg)]',
  },
};

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function interpolatePointAlongPolyline(
  points: NormalizedPoint[],
  tNorm: number,
): { x: number; y: number; angleDeg: number } {
  if (points.length === 0) return { x: 0.5, y: 0.5, angleDeg: 0 };
  if (points.length === 1) return { x: points[0]!.x, y: points[0]!.y, angleDeg: 0 };

  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segLens.push(len);
    total += len;
  }
  if (total <= 1e-6) {
    return { x: points[0]!.x, y: points[0]!.y, angleDeg: 0 };
  }

  const targetDist = clamp01(tNorm) * total;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i]!;
    const a = points[i]!;
    const b = points[i + 1]!;
    if (acc + len >= targetDist || i === segLens.length - 1) {
      const localT = len > 1e-6 ? clamp01((targetDist - acc) / len) : 0;
      const angleDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
        angleDeg,
      };
    }
    acc += len;
  }
  const last = points[points.length - 1]!;
  return { x: last.x, y: last.y, angleDeg: 0 };
}

function findEndpointSnapTarget(
  strokes: WhiteboardStroke[],
  pt: NormalizedPoint,
  activeStation: StationType,
): { point: NormalizedPoint; chainId: string; nextOrder: number } | null {
  let best: { point: NormalizedPoint; chainId: string; nextOrder: number; dist: number } | null = null;
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    const endPt = s.points[s.points.length - 1]!;
    const dist = Math.hypot(pt.x - endPt.x, pt.y - endPt.y);
    if (dist > ENDPOINT_SNAP_RADIUS) continue;
    const sameStationBonus = s.station === activeStation ? -0.02 : 0;
    const cid = s.chainId ?? `chain-${s.id}`;
    const maxOrder = strokes
      .filter((x) => x.chainId === cid)
      .reduce((m, x) => Math.max(m, x.order ?? 1), 1);
    const score = dist + sameStationBonus;
    if (!best || score < best.dist) {
      best = {
        point: { x: clamp01(endPt.x), y: clamp01(endPt.y) },
        chainId: cid,
        nextOrder: maxOrder + 1,
        dist: score,
      };
    }
  }
  return best ? { point: best.point, chainId: best.chainId, nextOrder: best.nextOrder } : null;
}

interface StrokeChain {
  chainId: string;
  station: StationType;
  strokes: WhiteboardStroke[];
  segments: Array<{
    kind: 'stroke' | 'bridge';
    points: NormalizedPoint[];
    startT: number;
    endT: number;
  }>;
}

function buildStrokeChains(strokes: WhiteboardStroke[]): StrokeChain[] {
  const groups = new Map<string, WhiteboardStroke[]>();
  const orderKeys: string[] = [];
  for (const s of strokes) {
    if (s.points.length < 2) continue;
    const key = s.chainId ?? `single_${s.id}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      orderKeys.push(key);
    }
    groups.get(key)!.push(s);
  }

  return orderKeys.map((chainId) => {
    const sorted = [...(groups.get(chainId) ?? [])].sort((a, b) => (a.order ?? 1) - (b.order ?? 1));
    const rawSegs: Array<{ kind: 'stroke' | 'bridge'; points: NormalizedPoint[]; weight: number }> = [];

    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i]!;
      const curStart = cur.points[0]!;
      if (i > 0) {
        const prev = sorted[i - 1]!;
        const prevEnd = prev.points[prev.points.length - 1]!;
        const bridgeDist = Math.hypot(curStart.x - prevEnd.x, curStart.y - prevEnd.y);
        if (bridgeDist > CHAIN_BRIDGE_EPSILON) {
          rawSegs.push({
            kind: 'bridge',
            points: [prevEnd, curStart],
            weight: Math.max(0.015, bridgeDist),
          });
        }
      }
      let len = 0;
      for (let k = 0; k < cur.points.length - 1; k++) {
        len += Math.hypot(cur.points[k + 1]!.x - cur.points[k]!.x, cur.points[k + 1]!.y - cur.points[k]!.y);
      }
      rawSegs.push({
        kind: 'stroke',
        points: cur.points,
        weight: Math.max(0.02, len),
      });
    }

    const totalW = rawSegs.reduce((acc, s) => acc + s.weight, 0);
    let cursor = 0;
    const segments = rawSegs.map((seg, idx) => {
      const startT = totalW > 0 ? cursor / totalW : 0;
      cursor += seg.weight;
      const endT = idx === rawSegs.length - 1 ? 1 : totalW > 0 ? cursor / totalW : 1;
      return { kind: seg.kind, points: seg.points, startT, endT };
    });

    return {
      chainId,
      station: sorted[0]?.station ?? 'red1',
      strokes: sorted,
      segments,
    };
  });
}

function evaluateChainAtProgress(chain: StrokeChain, progress: number): NormalizedPoint | null {
  if (chain.segments.length === 0) return null;
  const p = clamp01(progress);
  for (const seg of chain.segments) {
    if (p <= seg.endT || seg === chain.segments[chain.segments.length - 1]) {
      const span = Math.max(1e-6, seg.endT - seg.startT);
      const localT = clamp01((p - seg.startT) / span);
      const res = interpolatePointAlongPolyline(seg.points, localT);
      return { x: res.x, y: res.y };
    }
  }
  return null;
}

function createInitialPhaseBoards(): Record<WhiteboardPhase, PhaseBoardState> {
  const baseRobots: Record<StationType, RobotTokenState> = {
    red1: { station: 'red1', teamNumber: 27570, x: 0.16, y: 0.24, heading: 0 },
    red2: { station: 'red2', teamNumber: 11115, x: 0.16, y: 0.72, heading: 0 },
    blue1: { station: 'blue1', teamNumber: 4210, x: 0.84, y: 0.28, heading: 180 },
    blue2: { station: 'blue2', teamNumber: 9999, x: 0.84, y: 0.74, heading: 180 },
  };

  return {
    auto: {
      robots: { ...baseRobots },
      strokes: [
        {
          id: 'seed-a-r1-1',
          station: 'red1',
          chainId: 'chain-r1',
          order: 1,
          points: [
            { x: 0.16, y: 0.24 },
            { x: 0.34, y: 0.28 },
            { x: 0.44, y: 0.40 },
          ],
        },
        {
          id: 'seed-a-r1-2',
          station: 'red1',
          chainId: 'chain-r1',
          order: 2,
          points: [
            { x: 0.44, y: 0.40 },
            { x: 0.28, y: 0.52 },
            { x: 0.15, y: 0.48 },
          ],
        },
        {
          id: 'seed-a-b1-1',
          station: 'blue1',
          chainId: 'chain-b1',
          order: 1,
          points: [
            { x: 0.84, y: 0.28 },
            { x: 0.64, y: 0.32 },
            { x: 0.56, y: 0.44 },
          ],
        },
      ],
    },
    teleop: {
      robots: { ...baseRobots },
      strokes: [
        {
          id: 'seed-t-r1-1',
          station: 'red1',
          chainId: 'chain-t-r1',
          order: 1,
          points: [
            { x: 0.16, y: 0.24 },
            { x: 0.46, y: 0.24 },
            { x: 0.52, y: 0.50 },
          ],
        },
        {
          id: 'seed-t-r2-1',
          station: 'red2',
          chainId: 'chain-t-r2',
          order: 1,
          points: [
            { x: 0.16, y: 0.72 },
            { x: 0.44, y: 0.72 },
            { x: 0.48, y: 0.56 },
          ],
        },
      ],
    },
    endgame: {
      robots: { ...baseRobots },
      strokes: [
        {
          id: 'seed-e-r1-1',
          station: 'red1',
          chainId: 'chain-e-r1',
          order: 1,
          points: [
            { x: 0.44, y: 0.48 },
            { x: 0.28, y: 0.54 },
            { x: 0.14, y: 0.82 },
          ],
        },
      ],
    },
  };
}

export interface WhiteboardPanelProps {
  readonly locale: PortalLocale;
}

export function WhiteboardPanel({ locale }: WhiteboardPanelProps) {
  const sandbox = usePortalSandbox();
  const { theme } = usePortalTheme();
  const isZh = locale === 'zh';
  const isDark = theme === 'dark';

  const fieldRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<WhiteboardPhase>('auto');
  const [tool, setTool] = useState<'move' | 'draw'>('draw');
  const [activeStation, setActiveStation] = useState<StationType>('red1');
  const [boards, setBoards] = useState<Record<WhiteboardPhase, PhaseBoardState>>(
    () => createInitialPhaseBoards(),
  );
  const [draftPoints, setDraftPoints] = useState<NormalizedPoint[] | null>(null);
  const [draggingStation, setDraggingStation] = useState<StationType | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<PlaySpeed>(1);
  const [simProgress, setSimProgress] = useState(0);

  const currentBoard = boards[phase];
  const chains = useMemo(() => buildStrokeChains(currentBoard.strokes), [currentBoard.strokes]);

  const stepBadgeMap = useMemo(() => {
    const map = new Map<string, { step: number; total: number }>();
    for (const ch of chains) {
      ch.strokes.forEach((s, idx) => {
        map.set(s.id, { step: idx + 1, total: ch.strokes.length });
      });
    }
    return map;
  }, [chains]);

  useEffect(() => {
    if (!isPlaying) return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setSimProgress(1);
      setIsPlaying(false);
      return;
    }

    const durationMs = 4000 / playSpeed;
    let rafId = 0;
    let startTs = performance.now() - simProgress * durationMs;

    const frame = (now: number) => {
      const elapsed = now - startTs;
      const nextP = elapsed / durationMs;
      if (nextP >= 1) {
        startTs = now;
        setSimProgress(0);
      } else {
        setSimProgress(nextP);
      }
      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, playSpeed]);

  const renderedRobots = useMemo(() => {
    const result: Record<StationType, RobotTokenState> = { ...currentBoard.robots };
    if (!isPlaying && simProgress === 0) return result;

    for (const station of ['red1', 'red2', 'blue1', 'blue2'] as const) {
      const baseRobot = currentBoard.robots[station];
      const matched =
        chains.find((ch) => {
          const first = ch.strokes[0]?.points[0];
          if (!first) return false;
          const dist = Math.hypot(first.x - baseRobot.x, first.y - baseRobot.y);
          return ch.station === station || dist <= ROBOT_CHAIN_MATCH_RADIUS;
        }) ?? null;

      if (matched) {
        const pos = evaluateChainAtProgress(matched, simProgress);
        if (pos) {
          result[station] = { ...baseRobot, x: pos.x, y: pos.y };
        }
      }
    }
    return result;
  }, [currentBoard.robots, chains, isPlaying, simProgress]);

  const getStrokeHex = (station: StationType) =>
    isDark ? STATION_META[station].darkColor : STATION_META[station].lightColor;

  const toNormalizedCoords = (e: ReactPointerEvent<Element>): NormalizedPoint | null => {
    const box = fieldRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return null;
    return {
      x: clamp01((e.clientX - box.left) / box.width),
      y: clamp01((e.clientY - box.top) / box.height),
    };
  };

  const handleFieldPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool !== 'draw') return;
    const pt = toNormalizedCoords(e);
    if (!pt) return;
    setIsPlaying(false);
    setSimProgress(0);
    const snap = findEndpointSnapTarget(currentBoard.strokes, pt, activeStation);
    const startPt = snap ? snap.point : pt;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDraftPoints([startPt]);
  };

  const handleFieldPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pt = toNormalizedCoords(e);
    if (!pt) return;

    if (draggingStation) {
      setBoards((prev) => ({
        ...prev,
        [phase]: {
          ...prev[phase],
          robots: {
            ...prev[phase].robots,
            [draggingStation]: {
              ...prev[phase].robots[draggingStation],
              x: Math.max(0.05, Math.min(0.95, pt.x)),
              y: Math.max(0.05, Math.min(0.95, pt.y)),
            },
          },
        },
      }));
      return;
    }

    if (draftPoints && draftPoints.length > 0) {
      const last = draftPoints[draftPoints.length - 1]!;
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.015) {
        setDraftPoints((prev) => (prev ? [...prev, pt] : null));
      }
    }
  };

  const handleFieldPointerUp = () => {
    if (draggingStation) {
      setDraggingStation(null);
      return;
    }
    if (!draftPoints || draftPoints.length < 2) {
      setDraftPoints(null);
      return;
    }

    const startPt = draftPoints[0]!;
    const snap = findEndpointSnapTarget(currentBoard.strokes, startPt, activeStation);
    const newStroke: WhiteboardStroke = {
      id: `stroke-${Date.now()}`,
      station: activeStation,
      points: draftPoints,
      chainId: snap ? snap.chainId : `chain-${activeStation}-${Date.now()}`,
      order: snap ? snap.nextOrder : 1,
    };

    setBoards((prev) => ({
      ...prev,
      [phase]: {
        ...prev[phase],
        strokes: [...prev[phase].strokes, newStroke],
      },
    }));
    setDraftPoints(null);
  };

  const handleClearPhase = () => {
    setIsPlaying(false);
    setSimProgress(0);
    setBoards((prev) => ({
      ...prev,
      [phase]: {
        ...prev[phase],
        strokes: [],
      },
    }));
  };

  const handleRotateSelected = () => {
    setBoards((prev) => {
      const cur = prev[phase].robots[activeStation];
      const nextHeading = ((cur.heading + 90) % 360) as 0 | 90 | 180 | 270;
      return {
        ...prev,
        [phase]: {
          ...prev[phase],
          robots: {
            ...prev[phase].robots,
            [activeStation]: { ...cur, heading: nextHeading },
          },
        },
      };
    });
  };

  const sidebarTeams = useMemo(() => {
    return (['red1', 'red2', 'blue1', 'blue2'] as const).map((st) => {
      const token = currentBoard.robots[st];
      const row = sandbox.rankings.find((r) => r.teamNumber === token.teamNumber);
      const brag = sandbox.bragByTeam[token.teamNumber];
      return {
        station: st,
        teamNumber: token.teamNumber,
        opr: row?.spNpOpr ?? 0,
        cycle: row?.predictCycleTime,
        mobility: row?.avgMobilityRpPts ?? 0,
        bragTier: brag?.tier ?? 'pending',
      };
    });
  }, [currentBoard.robots, sandbox.rankings, sandbox.bragByTeam]);

  const redMobilitySum = (sidebarTeams[0]?.mobility ?? 0) + (sidebarTeams[1]?.mobility ?? 0);

  return (
    <div className="slice-panel-enter space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] pb-4">
        <div>
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            A1–F6 6×6 FIELD · SNAP RADIUS {ENDPOINT_SNAP_RADIUS} · CHAIN BRIDGE {CHAIN_BRIDGE_EPSILON}
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[var(--foreground)]">
            {isZh
              ? '战术白板 (A1–F6)、磁吸轨迹链与 0.5x/1x/2x Play Sim 回放'
              : 'Tactical Whiteboard (A1–F6), Magnetic Snap-Chains & Play Sim'}
          </h3>
        </div>

        <div
          className="inline-flex rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-1 gap-1"
          role="tablist"
          aria-label="Match phase"
        >
          {(
            [
              { id: 'auto', label: 'Auto' },
              { id: 'teleop', label: 'TeleOp' },
              { id: 'endgame', label: 'Endgame' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={phase === p.id}
              onClick={() => {
                setIsPlaying(false);
                setSimProgress(0);
                setPhase(p.id);
              }}
              className={`rounded-md px-3 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                phase === p.id
                  ? 'border border-[var(--signal-live-border)] bg-[var(--accent)] text-[var(--foreground)]'
                  : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.95fr] gap-5 items-start">
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTool('draw')}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  tool === 'draw'
                    ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                    : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)]'
                }`}
              >
                <PenTool className="h-3 w-3" aria-hidden="true" />
                <span>{isZh ? '绘制磁吸路径' : 'Draw Path'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTool('move')}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  tool === 'move'
                    ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                    : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)]'
                }`}
              >
                <Move className="h-3 w-3" aria-hidden="true" />
                <span>{isZh ? '拖动站位' : 'Move Token'}</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              {(['red1', 'red2', 'blue1', 'blue2'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setActiveStation(st)}
                  className={`rounded border px-2 py-0.5 font-mono text-[10.5px] slice-transition-card cursor-pointer ${
                    activeStation === st
                      ? STATION_META[st].pill
                      : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {STATION_META[st].label}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive 6x6 A1-F6 Field */}
          <div
            ref={fieldRef}
            onPointerDown={handleFieldPointerDown}
            onPointerMove={handleFieldPointerMove}
            onPointerUp={handleFieldPointerUp}
            onPointerCancel={handleFieldPointerUp}
            className={`relative mx-auto w-full max-w-[460px] aspect-square rounded-xl border border-[var(--sp-border-strong)] bg-[var(--secondary)] overflow-hidden select-none touch-none ${
              tool === 'draw' ? 'cursor-crosshair' : 'cursor-default'
            }`}
          >
            <div className="grid grid-cols-6 grid-rows-6 h-full w-full pointer-events-none">
              {FIELD_ROWS.map((r) =>
                FIELD_COLS.map((c) => (
                  <div
                    key={`${c}${r}`}
                    className="border border-[var(--sp-border-subtle)] flex items-start justify-start p-1 font-mono text-[9px] text-[var(--muted-foreground)]"
                  >
                    {c}
                    {r}
                  </div>
                )),
              )}
            </div>

            <svg
              viewBox="0 0 100 100"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              {currentBoard.strokes.map((stroke) => {
                const d = stroke.points
                  .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x * 100} ${pt.y * 100}`)
                  .join(' ');
                const endPt = stroke.points[stroke.points.length - 1]!;
                const strokeColor = getStrokeHex(stroke.station);
                return (
                  <g key={stroke.id}>
                    <path
                      d={d}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeOpacity="0.92"
                    />
                    <circle
                      cx={endPt.x * 100}
                      cy={endPt.y * 100}
                      r="1.4"
                      fill="var(--card)"
                      stroke={strokeColor}
                      strokeWidth="0.9"
                    />
                  </g>
                );
              })}

              {draftPoints && draftPoints.length >= 2 ? (
                <path
                  d={draftPoints
                    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x * 100} ${pt.y * 100}`)
                    .join(' ')}
                  fill="none"
                  stroke={getStrokeHex(activeStation)}
                  strokeWidth="1.5"
                  strokeDasharray="2 2"
                />
              ) : null}
            </svg>

            {currentBoard.strokes.map((stroke) => {
              const badge = stepBadgeMap.get(stroke.id);
              const mid = stroke.points[Math.floor(stroke.points.length / 2)];
              if (!badge || !mid) return null;
              return (
                <span
                  key={`badge-${stroke.id}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--card)]/95 px-1.5 py-0.5 font-mono text-[9px] text-[var(--foreground)]"
                  style={{ left: `${mid.x * 100}%`, top: `${mid.y * 100}%` }}
                >
                  {badge.step}
                </span>
              );
            })}

            {(['red1', 'red2', 'blue1', 'blue2'] as const).map((st) => {
              const token = renderedRobots[st];
              const isSelected = activeStation === st;
              return (
                <button
                  key={st}
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setActiveStation(st);
                    if (tool === 'move') {
                      setIsPlaying(false);
                      setSimProgress(0);
                      setDraggingStation(st);
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                    }
                  }}
                  aria-label={`${STATION_META[st].label} #${token.teamNumber}`}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-md border px-2 py-1 font-mono text-[10px] font-semibold shadow-sm slice-transition-card ${
                    tool === 'move' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${STATION_META[st].pill} ${isSelected ? 'ring-2 ring-[var(--signal-live)]' : ''}`}
                  style={{
                    left: `${token.x * 100}%`,
                    top: `${token.y * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${token.heading}deg)`,
                  }}
                >
                  {STATION_META[st].label}
                </button>
              );
            })}
          </div>

          {/* Play Sim Controls */}
          <div
            data-guide-target="demo-whiteboard-play"
            className="flex flex-wrap items-center justify-between gap-2 pt-1"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsPlaying((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs slice-transition-card cursor-pointer ${
                  isPlaying
                    ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                    : 'border-[var(--sp-border-strong)] bg-[var(--accent)] text-[var(--foreground)] hover:border-[var(--signal-live-border)]'
                }`}
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                )}
                <span>{isPlaying ? 'Pause' : 'Play Sim'}</span>
              </button>

              {([0.5, 1, 2] as readonly PlaySpeed[]).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaySpeed(spd)}
                  className={`rounded-md border px-2 py-1 font-mono text-[10.5px] slice-transition-card cursor-pointer ${
                    playSpeed === spd
                      ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                      : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)]'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleRotateSelected}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
                title={isZh ? '旋转选中机器人朝向 90°' : 'Rotate active robot 90 deg'}
              >
                <RotateCw className="h-3 w-3" aria-hidden="true" />
                <span>90°</span>
              </button>
              <button
                type="button"
                onClick={handleClearPhase}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--status-danger-fg)] cursor-pointer"
              >
                <Eraser className="h-3 w-3" aria-hidden="true" />
                <span>{isZh ? '清空' : 'Clear'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setSimProgress(0);
                  setBoards(createInitialPhaseBoards());
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{isZh ? '重置' : 'Reset'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 4-Team Live Telemetry Sidebar */}
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--sp-border)] pb-2.5">
            <span className="mono-micro-label text-[var(--muted-foreground)]">
              {isZh ? '四车实时榜单侧栏 (Q6)' : '4-TEAM TELEMETRY SIDEBAR (Q6)'}
            </span>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                redMobilitySum >= 16
                  ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--signal-live-ink)]'
                  : 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
              }`}
            >
              Red Swarm RP: {redMobilitySum.toFixed(1)} / 16
            </span>
          </div>

          <div className="space-y-2.5">
            {sidebarTeams.map((tm) => (
              <div
                key={tm.station}
                className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-3 font-mono text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] ${STATION_META[tm.station].pill}`}>
                      {STATION_META[tm.station].label}
                    </span>
                    <span className="text-xs font-semibold text-[var(--foreground)]">#{tm.teamNumber}</span>
                  </div>
                  <span className="text-[var(--signal-live-ink)] font-semibold">OPR {tm.opr.toFixed(1)}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-secondary)]">
                  <span>Cycle: {tm.cycle ? `${tm.cycle.toFixed(1)}s` : '—'}</span>
                  <span>Mobility: {tm.mobility.toFixed(1)}/13</span>
                  <span className="uppercase">Brag: {tm.bragTier}</span>
                </div>
              </div>
            ))}
          </div>

          <p className="text-[11px] font-mono text-[var(--muted-foreground)] leading-relaxed">
            {isZh
              ? '提示：切换「绘制磁吸路径」，从现有路径终点 0.045 半径内起笔将自动磁吸编号为连续路线，点击 Play Sim 即可验证撞车风险。'
              : 'Tip: Draw within 0.045 normalized radius of an endpoint to auto-chain numbered segments, then press Play Sim to inspect mid-field traffic.'}
          </p>
        </div>
      </div>
    </div>
  );
}
