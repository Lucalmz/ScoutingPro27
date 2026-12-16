import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, Check, ChevronDown, Lock, ShieldCheck } from 'lucide-react';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { pickLocalized, type LocalizedText, type PortalSectionProps } from '@/types/portal';
import { AiCopilotPanel } from './AiCopilotPanel';
import { PitHubWorkbenchPanel } from './PitHubWorkbenchPanel';
import { PlayoffSimulatorPanel } from './PlayoffSimulatorPanel';
import { RankingsFormulaPanel } from './RankingsFormulaPanel';
import { WhiteboardPanel } from './WhiteboardPanel';
import { useSliceVisibility } from './useSliceVisibility';
import './slices.css';

export interface BentoSlicesSectionProps extends PortalSectionProps {
  readonly id?: string;
}

export type WorkbenchTabId = 'rankings' | 'playoff' | 'pit-hub' | 'whiteboard' | 'ai';

interface StackedBarDatum {
  readonly id: string;
  readonly slot: string;
  readonly titlePct: number;
  readonly finalsPct: number;
  readonly top3Pct: number;
}

interface ScheduleReadinessCol {
  readonly slot: string;
  readonly startPct: number;
  readonly widthPct: number;
  readonly tone: 'cyan' | 'emerald' | 'indigo';
}

type CopilotModeId = 'ask' | 'turbo' | 'voice';

interface CopilotModeSpec {
  readonly id: CopilotModeId;
  readonly label: string;
  readonly badge: string;
  readonly promptLine: string;
  readonly outputLine: LocalizedText;
}

const BASE_PLAYOFF_BARS: readonly StackedBarDatum[] = [
  { id: 'b01', slot: 'A1', titlePct: 44, finalsPct: 26, top3Pct: 18 },
  { id: 'b02', slot: 'A2', titlePct: 28, finalsPct: 28, top3Pct: 24 },
  { id: 'b03', slot: 'A3', titlePct: 18, finalsPct: 24, top3Pct: 28 },
  { id: 'b04', slot: 'A4', titlePct: 14, finalsPct: 22, top3Pct: 26 },
  { id: 'b05', slot: 'W1', titlePct: 38, finalsPct: 25, top3Pct: 20 },
  { id: 'b06', slot: 'W2', titlePct: 24, finalsPct: 26, top3Pct: 24 },
  { id: 'b07', slot: 'L1', titlePct: 12, finalsPct: 19, top3Pct: 24 },
  { id: 'b08', slot: 'L2', titlePct: 16, finalsPct: 21, top3Pct: 25 },
  { id: 'b09', slot: 'S1', titlePct: 35, finalsPct: 26, top3Pct: 21 },
  { id: 'b10', slot: 'S2', titlePct: 22, finalsPct: 24, top3Pct: 25 },
  { id: 'b11', slot: 'S3', titlePct: 30, finalsPct: 25, top3Pct: 22 },
  { id: 'b12', slot: 'F1', titlePct: 48, finalsPct: 24, top3Pct: 17 },
  { id: 'b13', slot: 'F2', titlePct: 26, finalsPct: 24, top3Pct: 24 },
  { id: 'b14', slot: 'RS', titlePct: 41, finalsPct: 25, top3Pct: 19 },
];

const PIT_SCHEDULE_CAPSULES: readonly ScheduleReadinessCol[] = [
  { slot: 'Q1', startPct: 8, widthPct: 76, tone: 'cyan' },
  { slot: 'Q2', startPct: 18, widthPct: 68, tone: 'emerald' },
  { slot: 'Q3', startPct: 10, widthPct: 82, tone: 'indigo' },
  { slot: 'Q4', startPct: 14, widthPct: 74, tone: 'emerald' },
  { slot: 'Q5', startPct: 22, widthPct: 62, tone: 'cyan' },
  { slot: 'Q6', startPct: 12, widthPct: 78, tone: 'indigo' },
  { slot: 'Q7', startPct: 16, widthPct: 70, tone: 'emerald' },
];

const COPILOT_MODES: readonly CopilotModeSpec[] = [
  {
    id: 'ask',
    label: 'Ask',
    badge: 'Read-Only',
    promptLine: '> /audit #27570 --brag-vs-match',
    outputLine: {
      zh: '28k char budget · 5 personas · 6 /commands (只读分析)',
      en: '28k char budget · 5 personas · 6 /commands (read-only)',
    },
  },
  {
    id: 'turbo',
    label: 'Turbo',
    badge: 'sp27-action',
    promptLine: '> /pick #27570 + #11115 -> assign Q6',
    outputLine: {
      zh: 'sp27-action · 最多 20 指令/轮 · Host/Scout RBAC 校验',
      en: 'sp27-action · up to 20 actions/turn · Host/Scout RBAC',
    },
  },
  {
    id: 'voice',
    label: 'Live Voice',
    badge: '0.39s',
    promptLine: 'WS /ws/ai/voice · gemini-4-live (VAD)',
    outputLine: {
      zh: '全双工语音打断 ~0.39s · OpenAI Realtime / STT 兜底',
      en: 'Full-duplex barge-in ~0.39s · OpenAI Realtime / STT',
    },
  },
];

const WHITEBOARD_COLS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const WHITEBOARD_ROWS = ['1', '2', '3', '4', '5', '6'] as const;

const GUARDRAIL_ROWS = [
  { label: 'ECDSA P-256 SP27_REC_V1', status: 'IEEE P1363' },
  { label: '4-Digit SAS TOFU (60s)', status: 'Trust Gate' },
  { label: 'Host RBAC Rollback', status: 'Strip Non-Host' },
  { label: 'hostEpoch Fencing', status: 'Split-Brain Lock' },
  { label: '127.0.0.1 Loopback Guard', status: 'UAC Firewall' },
  { label: 'AiUrlGuard SSRF Filter', status: 'Block Private IP' },
] as const;

const WORKBENCH_TABS: ReadonlyArray<{
  readonly id: WorkbenchTabId;
  readonly code: string;
  readonly label: LocalizedText;
}> = [
  {
    id: 'rankings',
    code: '01',
    label: { zh: '榜单 · A215 · AST 公式', en: 'Rankings · A215 · AST' },
  },
  {
    id: 'playoff',
    code: '02',
    label: { zh: '淘汰赛蒙特卡洛', en: 'Playoff Monte Carlo' },
  },
  {
    id: 'pit-hub',
    code: '03',
    label: { zh: 'Pit Hub 3D 与电池', en: 'Pit Hub 3D & Battery' },
  },
  {
    id: 'whiteboard',
    code: '04',
    label: { zh: '战术白板 A1–F6', en: 'Whiteboard A1–F6' },
  },
  {
    id: 'ai',
    code: '05',
    label: { zh: 'AI 副驾驶 · Turbo', en: 'AI Copilot · Turbo' },
  },
];

function capsuleGradientClass(tone: ScheduleReadinessCol['tone']): string {
  switch (tone) {
    case 'cyan':
      return 'bg-gradient-to-r from-cyan-400/20 via-cyan-300/65 to-cyan-400/20';
    case 'emerald':
      return 'bg-gradient-to-r from-[#00c758]/20 via-[#00c758]/70 to-[#00c758]/20';
    case 'indigo':
      return 'bg-gradient-to-r from-indigo-400/20 via-indigo-400/65 to-indigo-400/20';
  }
}

export function BentoSlicesSection({ locale, id = 'capabilities' }: BentoSlicesSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const { isAnimationActive, prefersReducedMotion } = useSliceVisibility(sectionRef);
  const sandbox = usePortalSandbox();

  const [pulsePhase, setPulsePhase] = useState(0);
  const [copilotMode, setCopilotMode] = useState<CopilotModeId>('turbo');
  const [activeWorkbenchTab, setActiveWorkbenchTab] = useState<WorkbenchTabId>('rankings');
  const isZh = locale === 'zh';

  useEffect(() => {
    if (!isAnimationActive) return;
    const timer = window.setInterval(() => {
      setPulsePhase((prev) => (prev + 1) % 3);
    }, 3400);
    return () => window.clearInterval(timer);
  }, [isAnimationActive]);

  const jumpToWorkbench = (tab: WorkbenchTabId) => {
    setActiveWorkbenchTab(tab);
    workbenchRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  // Wire Bento Card 1 bars to live Monte Carlo odds when available
  const livePlayoffBars = useMemo(() => {
    const odds = sandbox.playoffSummary?.allianceOdds;
    if (!odds) return BASE_PLAYOFF_BARS;
    return BASE_PLAYOFF_BARS.map((bar, idx) => {
      if (idx < 4) {
        const a = odds[idx + 1];
        if (a) {
          return {
            ...bar,
            titlePct: Math.max(8, Math.min(52, Math.round(a.titleProb * 60))),
            finalsPct: Math.max(10, Math.min(34, Math.round(a.finalsProb * 34))),
            top3Pct: Math.max(8, Math.min(28, Math.round(a.top3Prob * 24))),
          };
        }
      }
      return bar;
    });
  }, [sandbox.playoffSummary]);

  const a1Odds = sandbox.playoffSummary?.allianceOdds[1];
  const a1TitleStr = a1Odds ? `${(a1Odds.titleProb * 100).toFixed(1)}%` : '64.2%';
  const a1FinalsStr = a1Odds ? `${(a1Odds.finalsProb * 100).toFixed(1)}%` : '81.4%';
  const a1Top3Str = a1Odds ? `${(a1Odds.top3Prob * 100).toFixed(1)}%` : '94.0%';

  const activeBattery = sandbox.batteries.find((b) => b.status === 'IN_ROBOT') ?? sandbox.batteries[0];
  const activeBatDiag = activeBattery ? sandbox.batteryDiagnostics[activeBattery.id] : undefined;
  const outlierCount = sandbox.schedulePrediction.activeStats?.outlierCount ?? 0;

  const activeCopilot =
    COPILOT_MODES.find((item) => item.id === copilotMode) ?? COPILOT_MODES[1]!;

  const readinessReadouts = ['94.2%', '94.6%', '94.4%'] as const;
  const activeReadiness = readinessReadouts[pulsePhase] ?? '94.2%';
  const monteCarloFocusIndices = [0, 11, 13] as const;
  const highlightedBarIndex = monteCarloFocusIndices[pulsePhase] ?? 0;

  return (
    <section
      id={id}
      ref={sectionRef}
      data-slice-active={isAnimationActive}
      aria-labelledby="capabilities-heading"
      className="scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24 overflow-x-clip ambient-plum-top-glow"
    >
      {/* Section Header */}
      <div className="max-w-5xl">
        <span className="mono-micro-label text-[#9e998e]">
          MONTE CARLO · PIT HUB 3D · AI TURBO · ZERO-TRUST
        </span>

        <h2
          id="capabilities-heading"
          className={`mt-3 text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
            isZh ? 'leading-[1.06]' : 'leading-[0.95]'
          }`}
        >
          <span className="block text-[#ecebe7]">
            {isZh ? '赛场战术与 3D 机械备战。' : 'Tactical intelligence & Pit Hub.'}
          </span>
          <span className="block mt-1.5 bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
            {isZh ? '零信任防线护航每场选队。' : 'Zero-trust guardrails for every pick.'}
          </span>
        </h2>

        <p className="mt-4 max-w-[64ch] text-sm sm:text-base leading-relaxed text-[#9e998e]">
          {isZh
            ? '从离线 Web Worker 淘汰赛蒙特卡洛推演、Three.js 机构运动学与假电识别实验室，到双工语音副驾驶与零信任协议护栏，全部已在下方共享沙盘实时运行。'
            : 'Off-thread Monte Carlo playoff simulation, Three.js CAD kinematics with false-charge battery triage, full-duplex AI Copilot, and cryptographic RBAC guardrails — live below.'}
        </p>
      </div>

      {/* 2x2 Double-Bezel Bento Overview Cards (Live Sandbox Telemetry + Jump Triggers) */}
      <div className="mt-10 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-7">
        {/* CARD 1: Playoff Alliance Simulator (Zero-Chart-Lib CSS Stacked Bars) */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[#757168]">
                  01 · PLAYOFF ALLIANCE SIMULATOR
                </span>
                <span className="rounded-full border border-white/[0.09] bg-[#07090d] px-2.5 py-0.5 font-mono text-[10px] text-[#b5b0a6]">
                  {sandbox.playoffSummary?.iterations ?? '3k–5k'} Monte Carlo
                </span>
              </div>

              {/* Coded UI Slice: 14-Column Pure CSS Stacked Bars over Dashed Axis */}
              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#020204]/90 p-4 ui-bottom-fade">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#757168]">
                      A1 · #{sandbox.playoffAlliances[0]?.teams[0] ?? 27570} + #{sandbox.playoffAlliances[0]?.teams[1] ?? 11115}
                    </div>
                    <div className="mt-1 flex items-baseline gap-3 font-mono text-xs">
                      <span className="text-[#ecebe7]">Title {a1TitleStr}</span>
                      <span className="text-indigo-300">Finals {a1FinalsStr}</span>
                      <span className="text-amber-300">Top 3 {a1Top3Str}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 text-[10px] font-mono text-[#9e998e]">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-slate-100/85" aria-hidden="true" />
                      Title %
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-indigo-400/80" aria-hidden="true" />
                      Finals %
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-amber-300/90" aria-hidden="true" />
                      Top 3 %
                    </span>
                  </div>
                </div>

                <div className="relative mt-4 h-36 pt-2 pb-5">
                  <div className="pointer-events-none absolute inset-x-0 top-2 bottom-5 flex flex-col justify-between" aria-hidden="true">
                    {[0, 1, 2, 3].map((lineIdx) => (
                      <div key={lineIdx} className="w-full border-t border-dashed border-white/[0.08]" />
                    ))}
                  </div>

                  <div
                    className="relative z-10 h-full slice-grid-columns-14 gap-1 sm:gap-1.5 items-end"
                    role="img"
                    aria-label={
                      isZh
                        ? '14 列淘汰赛蒙特卡洛夺冠与决赛概率堆叠柱状图'
                        : '14-column playoff Monte Carlo stacked probability bars'
                    }
                  >
                    {livePlayoffBars.map((bar, idx) => {
                      const isFocus = idx === highlightedBarIndex;
                      return (
                        <div key={bar.id} className="h-full flex flex-col items-center justify-end gap-1">
                          <div
                            className={`w-full flex-1 flex flex-col-reverse justify-start gap-[2px] slice-transition-card ${
                              isFocus ? 'opacity-100 -translate-y-0.5' : 'opacity-80'
                            }`}
                          >
                            <div
                              className="w-full rounded-[2px] bg-slate-100/85"
                              style={{ height: `${bar.titlePct}%` }}
                            />
                            <div
                              className="w-full rounded-[2px] bg-indigo-400/80"
                              style={{ height: `${bar.finalsPct}%` }}
                            />
                            <div
                              className="w-full rounded-[2px] bg-amber-300/90"
                              style={{ height: `${bar.top3Pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[9px] text-[#757168] leading-none">
                            {bar.slot}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[#ecebe7]">
                  {isZh ? '淘汰赛双败与概率矩阵' : 'Playoff Alliance Simulator'}
                </h3>
                <p className="mt-1 text-sm text-[#9e998e] leading-relaxed">
                  {isZh
                    ? '离线 Web Worker 执行蒙特卡洛推演（60ms 防抖），实时联动下方 What-If 对阵。'
                    : 'Off-thread Monte Carlo simulations (60ms debounce) syncing live with the What-If bracket below.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => jumpToWorkbench('playoff')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-[11px] text-[#ecebe7] hover:border-[#00c758]/50 slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '打开沙盘' : 'Open Lab'}</span>
                <ArrowDownRight className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
              </button>
            </div>
          </div>
        </article>

        {/* CARD 2: Pit Hub 3D CAD Kinematics & False-Charge Battery Guard */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[#757168]">
                  02 · PIT HUB 3D &amp; BATTERY LAB
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00c758]/35 bg-[#00c758]/10 px-2.5 py-0.5 font-mono text-[10px] text-[#00c758]">
                  <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="signal-dot-ring absolute inset-0 rounded-full" />
                    <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
                  </span>
                  <span>LIVE · {sandbox.nextMatchStatus.formattedCountdown}</span>
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#020204]/90 p-4 ui-bottom-fade space-y-3.5">
                <div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#757168]">
                    <span>MATCH READINESS · Q1–Q7</span>
                    <span className="text-[#ecebe7]">READINESS {activeReadiness}</span>
                  </div>
                  <div className="mt-2 slice-grid-columns-7 gap-1.5">
                    {PIT_SCHEDULE_CAPSULES.map((col) => (
                      <div key={col.slot} className="space-y-1.5">
                        <div className="text-center font-mono text-[9.5px] text-[#757168]">
                          {col.slot}
                        </div>
                        <div className="h-5 rounded border border-white/[0.06] bg-[#040608] px-1 flex items-center">
                          <div
                            className={`h-2 rounded-full slice-capsule-fade ${capsuleGradientClass(col.tone)}`}
                            style={{
                              marginLeft: `${col.startPct}%`,
                              width: `${col.widthPct}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 5.6s Scan Beam Meter */}
                <div className="budget-scan-beam-track rounded-lg border border-white/[0.09] bg-[#040608] px-3 py-2">
                  <div className="budget-scan-beam" aria-hidden="true" />
                  <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px]">
                    <span className="text-[#ecebe7]">
                      {activeBattery?.label.split(' ')[0] ?? 'B-01'} ·{' '}
                      {activeBatDiag?.effectiveIrMOhm ?? 112}mΩ DCIR ·{' '}
                      {activeBatDiag?.verdict ?? 'VERIFIED_REAL'}
                    </span>
                    <span className="text-[#00c758]">10Ω / 18A NiMH / 120A SLA</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-3">
                  <div className="rounded-lg border border-white/[0.08] bg-[#040608]/90 p-2.5 flex items-center gap-3">
                    <svg viewBox="0 0 88 64" className="h-14 w-20 shrink-0" aria-hidden="true">
                      <rect
                        x="12"
                        y="36"
                        width="48"
                        height="16"
                        rx="3"
                        fill="#ecebe7"
                        fillOpacity="0.14"
                        stroke="rgba(255,255,255,0.28)"
                        strokeWidth="1"
                      />
                      <path
                        d="M 28 38 L 44 16 L 72 22"
                        fill="none"
                        stroke="#ecebe7"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx="28" cy="38" r="3" fill="#020204" stroke="#00c758" strokeWidth="1.4" />
                      <circle cx="44" cy="16" r="2.8" fill="#020204" stroke="#ecebe7" strokeWidth="1.3" />
                      <circle cx="72" cy="22" r="2.6" fill="#00c758" />
                    </svg>
                    <div className="min-w-0 font-mono text-[10px] leading-snug">
                      <div className="text-[#ecebe7] truncate">Three.js 0.187</div>
                      <div className="text-[#9e998e] truncate">.glb / .fbx / .3mf</div>
                      <div className="text-[#757168] truncate">Ghost X-Ray 0.14</div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-[#040608]/90 p-2.5 font-mono text-[10px] leading-snug space-y-1">
                    <div className="flex items-center justify-between text-amber-300">
                      <span>B-03 FALSE CHARGE</span>
                      <span>196mΩ</span>
                    </div>
                    <div className="text-[#b5b0a6]">Median+MAD 1.4826</div>
                    <div className="text-[#757168]">
                      0.85^age · {outlierCount} incident(s) excluded
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[#ecebe7]">
                  {isZh ? 'Pit Hub 3D 运动学与假电防线' : 'Pit Hub 3D CAD & False-Charge Guard'}
                </h3>
                <p className="mt-1 text-sm text-[#9e998e] leading-relaxed">
                  {isZh
                    ? 'Three.js 关节爆破图与 10Ω 假电诊断、Median+MAD 抗离群预测器。'
                    : 'Three.js articulated kinematics paired with 10Ω False-Charge lab and MAD pace predictor.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => jumpToWorkbench('pit-hub')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-[11px] text-[#ecebe7] hover:border-[#00c758]/50 slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '打开工作台' : 'Open Pit Hub'}</span>
                <ArrowDownRight className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
              </button>
            </div>
          </div>
        </article>

        {/* CARD 3: AI Copilot (Ask / Turbo / Live Voice 0.39s) & Tactical Whiteboard (A1-F6) */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[#757168]">
                  03 · AI COPILOT &amp; WHITEBOARD
                </span>
                <span className="rounded-full border border-white/[0.09] bg-[#07090d] px-2.5 py-0.5 font-mono text-[10px] text-[#b5b0a6]">
                  28k char · {sandbox.turboReceipts.length} Turbo
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#020204]/90 p-4 ui-bottom-fade space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="inline-flex rounded-lg border border-white/[0.09] bg-[#040608] p-1 gap-1"
                    role="tablist"
                    aria-label={isZh ? 'AI 模式切换' : 'AI Copilot mode'}
                  >
                    {COPILOT_MODES.map((mode) => {
                      const active = mode.id === copilotMode;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setCopilotMode(mode.id)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-mono slice-transition-card cursor-pointer ${
                            active
                              ? 'bg-[#07090d] text-[#ecebe7] border border-[#00c758]/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                              : 'text-[#757168] hover:text-[#ecebe7] border border-transparent'
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono text-[10px] text-[#00c758]">
                    {activeCopilot.badge}
                  </span>
                </div>

                <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3 font-mono text-[11px] space-y-1">
                  <div className="text-[#ecebe7] truncate">{activeCopilot.promptLine}</div>
                  <div className="text-[#9e998e]">
                    {pickLocalized(activeCopilot.outputLine, locale)}
                  </div>
                  <div className="pt-1 flex flex-wrap gap-1.5 text-[9.5px] text-[#757168]">
                    <span className="rounded border border-white/[0.07] px-1.5 py-0.5">
                      persona: {sandbox.aiPersonaId}
                    </span>
                    <span className="rounded border border-white/[0.07] px-1.5 py-0.5">6 /commands</span>
                    <span className="rounded border border-white/[0.07] px-1.5 py-0.5">WS /ws/ai/voice</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_148px] gap-3 items-center pb-3">
                  <div className="relative rounded-lg border border-white/[0.08] bg-[#040608] p-2">
                    <div className="relative grid grid-cols-6 gap-1">
                      {WHITEBOARD_ROWS.map((row) =>
                        WHITEBOARD_COLS.map((col) => {
                          const cell = `${col}${row}`;
                          const isR1 = cell === 'B2';
                          const isR2 = cell === 'D4';
                          const isB1 = cell === 'E2';
                          const isB2 = cell === 'C5';
                          return (
                            <div
                              key={cell}
                              className="h-[18px] rounded-[2px] border border-white/[0.05] bg-[#020204] flex items-center justify-center font-mono text-[8px] text-[#757168]"
                            >
                              {isR1 ? (
                                <span className="rounded px-1 bg-rose-500/25 text-rose-200 border border-rose-400/40 leading-none py-0.5">
                                  R1
                                </span>
                              ) : isR2 ? (
                                <span className="rounded px-1 bg-rose-500/20 text-rose-200 border border-rose-400/35 leading-none py-0.5">
                                  R2
                                </span>
                              ) : isB1 ? (
                                <span className="rounded px-1 bg-sky-500/25 text-sky-200 border border-sky-400/40 leading-none py-0.5">
                                  B1
                                </span>
                              ) : isB2 ? (
                                <span className="rounded px-1 bg-sky-500/20 text-sky-200 border border-sky-400/35 leading-none py-0.5">
                                  B2
                                </span>
                              ) : (
                                cell
                              )}
                            </div>
                          );
                        }),
                      )}

                      <svg
                        viewBox="0 0 180 120"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute inset-0 h-full w-full"
                        aria-hidden="true"
                      >
                        <path
                          d="M 45 28 C 72 34, 88 58, 105 70 C 122 82, 132 52, 145 30"
                          fill="none"
                          stroke="#00c758"
                          strokeOpacity="0.65"
                          strokeWidth="1.5"
                          strokeDasharray="3 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </div>
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-2.5 font-mono text-[10px] space-y-1.5">
                    <div className="text-[#ecebe7]">A1–F6 Field Grid</div>
                    <div className="text-[#00c758]">0.5x / 1x / 2x Play Sim</div>
                    <div className="text-[#a8a39a]">Snap-Chain 1 → 2 → 3</div>
                    <div className="text-[#757168]">27 AST Funcs</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[#ecebe7]">
                  {isZh ? 'AI 副驾驶 (Turbo/语音) 与战术白板' : 'AI Copilot (Turbo / Voice) & Whiteboard'}
                </h3>
                <p className="mt-1 text-sm text-[#9e998e] leading-relaxed">
                  {isZh
                    ? '支持下方直接绘制 A1–F6 磁吸路径，或用 Turbo 模式实时修改榜单。'
                    : 'Draw A1–F6 snap-chains or trigger live Turbo sp27-action mutations below.'}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => jumpToWorkbench('whiteboard')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#07090d] px-2.5 py-1.5 font-mono text-[10.5px] text-[#ecebe7] hover:border-[#00c758]/50 slice-transition-card cursor-pointer"
                >
                  <span>{isZh ? '白板' : 'Board'}</span>
                  <ArrowDownRight className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpToWorkbench('ai')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#07090d] px-2.5 py-1.5 font-mono text-[10.5px] text-[#ecebe7] hover:border-[#00c758]/50 slice-transition-card cursor-pointer"
                >
                  <span>AI</span>
                  <ArrowDownRight className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </article>

        {/* CARD 4: Zero-Trust Security Guardrails (Depth-Stacked Floating Menu Illusion) */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[#757168]">
                  04 · ZERO-TRUST SECURITY GUARDRAILS
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.09] bg-[#07090d] px-2.5 py-0.5 font-mono text-[10px] text-[#ecebe7]">
                  <ShieldCheck className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
                  <span>
                    {sandbox.lastUsbImportReport?.droppedRecordIds.length
                      ? `${sandbox.lastUsbImportReport.droppedRecordIds.length} Blocked`
                      : `SAS ${sandbox.sasStatus.toUpperCase()}`}
                  </span>
                </span>
              </div>

              <div className="relative mt-4 rounded-xl border border-white/[0.08] bg-[#020204]/90 p-4">
                <div
                  className="ui-bottom-fade space-y-2 opacity-50 select-none pointer-events-none pb-4"
                  aria-hidden="true"
                >
                  {GUARDRAIL_ROWS.map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#040608] px-3 py-2 text-[11.5px] text-[#757168]"
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Lock className="h-3 w-3 shrink-0 text-[#757168]" />
                        <span className="truncate font-mono">{row.label}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                        <span>{row.status}</span>
                        <ChevronDown className="h-3 w-3 opacity-65" />
                      </span>
                    </div>
                  ))}
                </div>

                {/* Offset Floating Dropdown Overlay Card */}
                <div className="relative sm:absolute sm:top-9 sm:-right-5 z-20 mt-3 sm:mt-0 w-full sm:w-[288px] rounded-xl border border-white/[0.16] bg-[#040608]/98 p-2.5 shadow-[0_24px_48px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.12)]">
                  <div className="flex items-center justify-between px-2 py-1 border-b border-white/[0.08]">
                    <span className="mono-micro-label text-[#757168]">GUARDRAIL POLICY</span>
                    <span className="font-mono text-[10px] text-[#00c758]">ENFORCED</span>
                  </div>

                  <ul className="mt-2 space-y-1 text-xs">
                    <li className="flex items-center justify-between gap-2 rounded-lg border border-[#00c758]/40 bg-[#00c758]/14 px-2.5 py-2 text-[#ecebe7] font-medium">
                      <span className="truncate">Require SAS + P-256 Verification</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#00c758]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[#a8a39a]">
                      <span className="truncate">Host RBAC ({sandbox.bannedTeams.length} banned)</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#757168]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[#a8a39a]">
                      <span className="truncate">127.0.0.1 Loopback &amp; SSRF Block</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#757168]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[#757168] opacity-55">
                      <span className="truncate">Allow Unsigned Peer Injection</span>
                      <span className="font-mono text-[10px]">BLOCKED</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[#ecebe7]">
                  {isZh ? '零信任验证与权限护栏' : 'Zero-Trust Security Guardrails'}
                </h3>
                <p className="mt-1 text-sm text-[#9e998e] leading-relaxed">
                  {isZh
                    ? '强制 4 位 SAS 门禁、ECDSA P-256 验签与 AST 沙箱防护，联动榜单禁选与公式实验室。'
                    : '4-digit SAS gate, ECDSA P-256 checks, and AST sandbox security connected to Rankings below.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => jumpToWorkbench('rankings')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-[11px] text-[#ecebe7] hover:border-[#00c758]/50 slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '打开榜单与 AST' : 'Rankings & AST'}</span>
                <ArrowDownRight className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
              </button>
            </div>
          </div>
        </article>
      </div>

      {/* Live Interactive Subsystem Workbench (5 Hands-On Modules Sharing Sandbox State) */}
      <div
        id="capabilities-workbench"
        ref={workbenchRef}
        className="mt-10 scroll-mt-24 double-bezel rounded-[14px] p-[5px]"
      >
        <div className="rounded-xl surface-machined-card overflow-hidden">
          {/* Workbench Header & Module Tabs */}
          <div className="border-b border-white/[0.08] bg-[#040608]/95 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2">
                <span className="relative inline-flex h-2 w-2" aria-hidden="true">
                  <span className="signal-dot-ring absolute inset-0 rounded-full" />
                  <span className="signal-dot-core relative h-2 w-2 rounded-full" />
                </span>
                <span className="mono-micro-label text-[#ecebe7]">
                  {isZh
                    ? 'INTERACTIVE SUBSYSTEM WORKBENCH · 全模块实时联动沙盘'
                    : 'INTERACTIVE SUBSYSTEM WORKBENCH · LIVE SHARED SANDBOX'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#9e998e]">
                {sandbox.event.name} ({sandbox.event.inviteCode}) ·{' '}
                {sandbox.records.filter((r) => !r.isDeleted).length} {isZh ? '条战报' : 'records'}
              </span>
            </div>

            <div
              className="flex flex-wrap gap-1.5"
              role="tablist"
              aria-label={isZh ? '子系统工作台切换' : 'Subsystem workbench tabs'}
            >
              {WORKBENCH_TABS.map((tab) => {
                const active = activeWorkbenchTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`workbench-tab-${tab.id}`}
                    aria-selected={active}
                    aria-controls={`workbench-panel-${tab.id}`}
                    onClick={() => setActiveWorkbenchTab(tab.id)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-mono text-xs slice-transition-card cursor-pointer ${
                      active
                        ? 'border-[#00c758]/50 bg-[#07090d] text-[#ecebe7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'border-white/[0.08] bg-[#020204] text-[#9e998e] hover:text-[#ecebe7] hover:border-white/[0.16]'
                    }`}
                  >
                    <span className={active ? 'text-[#00c758]' : 'text-[#757168]'}>{tab.code}</span>
                    <span>{pickLocalized(tab.label, locale)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Workbench Module Body */}
          <div
            id={`workbench-panel-${activeWorkbenchTab}`}
            role="tabpanel"
            aria-labelledby={`workbench-tab-${activeWorkbenchTab}`}
            className="p-4 sm:p-6 bg-[#000101]/55"
          >
            {activeWorkbenchTab === 'rankings' ? <RankingsFormulaPanel locale={locale} /> : null}
            {activeWorkbenchTab === 'playoff' ? <PlayoffSimulatorPanel locale={locale} /> : null}
            {activeWorkbenchTab === 'pit-hub' ? <PitHubWorkbenchPanel locale={locale} /> : null}
            {activeWorkbenchTab === 'whiteboard' ? <WhiteboardPanel locale={locale} /> : null}
            {activeWorkbenchTab === 'ai' ? <AiCopilotPanel locale={locale} /> : null}
          </div>
        </div>
      </div>
    </section>
  );
}
