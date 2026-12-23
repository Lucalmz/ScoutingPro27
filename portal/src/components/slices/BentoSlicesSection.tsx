import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, Compass, Lock, ShieldCheck } from 'lucide-react';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import {
  pickLocalized,
  usePortalNavigation,
  usePortalTheme,
  type LocalizedText,
  type PortalSectionProps,
} from '@/types/portal';
import { useSliceVisibility } from './useSliceVisibility';
import './slices.css';

export interface BentoSlicesSectionProps extends PortalSectionProps {
  readonly id?: string;
}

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
    badge: '25 Tools · Undo',
    promptLine: '> /pick #27570 + #11115 -> assign Q6',
    outputLine: {
      zh: '25 个原生工具 · 预检暂存 + 风险确认卡 + 一键 LWW 回滚',
      en: '25 native tools · preflight + confirmation card + LWW undo',
    },
  },
  {
    id: 'voice',
    label: 'Live Voice',
    badge: 'Duplex 1 · Live',
    promptLine: 'WS /ws/ai/voice · gemini-live-duplex-1 (Live API)',
    outputLine: {
      zh: 'Gemini Live Duplex 1 / Live 1 + OpenAI Realtime 原生语音工具调用',
      en: 'Gemini Live Duplex 1 / Live 1 & OpenAI Realtime native voice tools',
    },
  },
];

const WHITEBOARD_COLS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
const WHITEBOARD_ROWS = ['1', '2', '3', '4', '5', '6'] as const;

const GUARDRAIL_ROWS = [
  { label: 'ECDSA P-256 SP27_REC_V1', status: 'IEEE P1363' },
  { label: '4-Digit SAS TOFU (60s)', status: 'Trust Gate' },
  { label: 'Fail-Closed Inbound RBAC', status: 'Host Only' },
  { label: 'hostEpoch Fencing', status: 'Split-Brain Lock' },
  { label: '127.0.0.1 Loopback Guard', status: 'UAC Firewall' },
  { label: 'AiUrlGuard HTTP/WS SSRF', status: 'Block Private IP' },
] as const;

function capsuleGradientClass(tone: ScheduleReadinessCol['tone']): string {
  switch (tone) {
    case 'cyan':
      return 'bg-gradient-to-r from-sky-500/25 via-sky-500/75 to-sky-500/25';
    case 'emerald':
      return 'bg-gradient-to-r from-[#00c758]/25 via-[#00c758]/80 to-[#00c758]/25';
    case 'indigo':
      return 'bg-gradient-to-r from-indigo-500/25 via-indigo-500/75 to-indigo-500/25';
  }
}

export function BentoSlicesSection({ locale, id = 'capabilities' }: BentoSlicesSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const { isAnimationActive } = useSliceVisibility(sectionRef);
  const { theme } = usePortalTheme();
  const { openDemo } = usePortalNavigation();
  const sandbox = usePortalSandbox();

  const [pulsePhase, setPulsePhase] = useState(0);
  const [copilotMode, setCopilotMode] = useState<CopilotModeId>('turbo');
  const isZh = locale === 'zh';
  const isDark = theme === 'dark';

  useEffect(() => {
    if (!isAnimationActive) return;
    const timer = window.setInterval(() => {
      setPulsePhase((prev) => (prev + 1) % 3);
    }, 3400);
    return () => window.clearInterval(timer);
  }, [isAnimationActive]);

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
      {/* Section Header + Quick Guided Tour CTA */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-5xl">
          <span className="inline-flex items-center gap-2 mono-micro-label text-[var(--signal-live-ink)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)]" aria-hidden="true" />
            <span>MONTE CARLO · PIT HUB 3D · AI TURBO · ZERO-TRUST</span>
          </span>

          <h2
            id="capabilities-heading"
            className={`mt-3 text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
              isZh ? 'leading-[1.06]' : 'leading-[0.95]'
            }`}
          >
            <span className="block text-[var(--foreground)]">
              {isZh ? '赛场战术与 3D 机械备战。' : 'Tactical intelligence & Pit Hub.'}
            </span>
            <span className="block mt-1.5 heading-metallic-line">
              {isZh ? '零信任防线护航每场选队。' : 'Zero-trust guardrails for every pick.'}
            </span>
          </h2>

          <p className="mt-4 max-w-[64ch] text-sm sm:text-base leading-relaxed text-[var(--text-secondary)]">
            {isZh
              ? '四张精密能力切片直连单机真实引擎沙盘——点击任意卡片即可直接进入对应在线体验模块，或启动分步聚光灯引导模式。'
              : 'Four live coded UI slices backed by real browser-side tournament engines — jump straight into any subsystem in Live Demo or start the Spotlight Guided Tour.'}
          </p>
        </div>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => openDemo('scout', true)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-4 py-2.5 min-h-11 font-mono text-xs text-[var(--signal-live-ink)] hover:opacity-90 slice-transition-card cursor-pointer"
          >
            <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isZh ? '启动 Guide 高光引导' : 'Start Guided Tour'}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Lean 2x2 Double-Bezel Bento Showcase Grid */}
      <div className="mt-10 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-7">
        {/* CARD 1: Playoff Alliance Simulator */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--muted-foreground)]">
                  01 · PLAYOFF ALLIANCE SIMULATOR
                </span>
                <span className="rounded-full border border-[var(--sp-border)] bg-[var(--accent)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--text-body)]">
                  {sandbox.playoffSummary?.iterations ?? '3k–5k'} Monte Carlo
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 ui-bottom-fade">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border-subtle)] pb-3">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                      A1 · #{sandbox.playoffAlliances[0]?.teams[0] ?? 27570} + #{sandbox.playoffAlliances[0]?.teams[1] ?? 11115}
                    </div>
                    <div className="mt-1 flex items-baseline gap-3 font-mono text-xs">
                      <span className="text-[var(--foreground)]">Title {a1TitleStr}</span>
                      <span className="text-[var(--status-ai-fg)]">Finals {a1FinalsStr}</span>
                      <span className="text-[var(--status-warn-fg)]">Top 3 {a1Top3Str}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 text-[10px] font-mono text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-[var(--foreground)]/85" aria-hidden="true" />
                      Title %
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-indigo-500/85" aria-hidden="true" />
                      Finals %
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-amber-500/90" aria-hidden="true" />
                      Top 3 %
                    </span>
                  </div>
                </div>

                <div className="relative mt-4 h-36 pt-2 pb-5">
                  <div
                    className="pointer-events-none absolute inset-x-0 top-2 bottom-5 flex flex-col justify-between"
                    aria-hidden="true"
                  >
                    {[0, 1, 2, 3].map((lineIdx) => (
                      <div key={lineIdx} className="w-full border-t border-dashed border-[var(--sp-border)]" />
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
                              className="w-full rounded-[2px] bg-[var(--foreground)]/85"
                              style={{ height: `${bar.titlePct}%` }}
                            />
                            <div
                              className="w-full rounded-[2px] bg-indigo-500/85"
                              style={{ height: `${bar.finalsPct}%` }}
                            />
                            <div
                              className="w-full rounded-[2px] bg-amber-500/90"
                              style={{ height: `${bar.top3Pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[9px] text-[var(--muted-foreground)] leading-none">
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
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[var(--foreground)]">
                  {isZh ? '淘汰赛双败与概率矩阵' : 'Playoff Alliance Simulator'}
                </h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {isZh
                    ? '离线 Web Worker 3k–5k 蒙特卡洛推演与 Swing Match 胜负手敏感度。'
                    : 'Off-thread 3k–5k Monte Carlo iterations with 4/6/8-alliance What-If bracket simulation.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openDemo('playoff')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '进入 Demo 体验 ->' : 'Try in Live Demo ->'}</span>
              </button>
            </div>
          </div>
        </article>

        {/* CARD 2: Pit Hub 3D CAD Kinematics & False-Charge Battery Guard */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--muted-foreground)]">
                  02 · PIT HUB 3D &amp; BATTERY LAB
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--signal-live-ink)]">
                  <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="signal-dot-ring absolute inset-0 rounded-full" />
                    <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
                  </span>
                  <span>LIVE · {sandbox.nextMatchStatus.formattedCountdown}</span>
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 ui-bottom-fade space-y-3.5">
                <div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[var(--muted-foreground)]">
                    <span>MATCH READINESS · Q1–Q7</span>
                    <span className="text-[var(--foreground)]">READINESS {activeReadiness}</span>
                  </div>
                  <div className="mt-2 slice-grid-columns-7 gap-1.5">
                    {PIT_SCHEDULE_CAPSULES.map((col) => (
                      <div key={col.slot} className="space-y-1.5">
                        <div className="text-center font-mono text-[9.5px] text-[var(--muted-foreground)]">
                          {col.slot}
                        </div>
                        <div className="h-5 rounded border border-[var(--sp-border-subtle)] bg-[var(--secondary)] px-1 flex items-center">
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
                <div className="budget-scan-beam-track rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2">
                  <div className="budget-scan-beam" aria-hidden="true" />
                  <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px]">
                    <span className="text-[var(--foreground)]">
                      {activeBattery?.label.split(' ')[0] ?? 'B-01'} ·{' '}
                      {activeBatDiag?.effectiveIrMOhm ?? 112}mΩ DCIR ·{' '}
                      {activeBatDiag?.verdict ?? 'VERIFIED_REAL'}
                    </span>
                    <span className="text-[var(--signal-live-ink)]">10Ω / 18A NiMH / 120A SLA</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-3">
                  <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)]/90 p-2.5 flex items-center gap-3">
                    <svg viewBox="0 0 88 64" className="h-14 w-20 shrink-0" aria-hidden="true">
                      <rect
                        x="12"
                        y="36"
                        width="48"
                        height="16"
                        rx="3"
                        fill={isDark ? '#ecebe7' : '#111214'}
                        fillOpacity="0.14"
                        stroke={isDark ? 'rgba(255,255,255,0.28)' : 'rgba(17,18,20,0.35)'}
                        strokeWidth="1"
                      />
                      <path
                        d="M 28 38 L 44 16 L 72 22"
                        fill="none"
                        stroke={isDark ? '#ecebe7' : '#111214'}
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx="28" cy="38" r="3" fill="var(--card)" stroke="var(--signal-live)" strokeWidth="1.4" />
                      <circle cx="44" cy="16" r="2.8" fill="var(--card)" stroke={isDark ? '#ecebe7' : '#111214'} strokeWidth="1.3" />
                      <circle cx="72" cy="22" r="2.6" fill="var(--signal-live)" />
                    </svg>
                    <div className="min-w-0 font-mono text-[10px] leading-snug">
                      <div className="text-[var(--foreground)] truncate">Three.js 0.187</div>
                      <div className="text-[var(--text-secondary)] truncate">.glb / .fbx / .3mf</div>
                      <div className="text-[var(--muted-foreground)] truncate">Ghost X-Ray 0.14</div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)]/90 p-2.5 font-mono text-[10px] leading-snug space-y-1">
                    <div className="flex items-center justify-between text-[var(--status-warn-fg)]">
                      <span>B-03 FALSE CHARGE</span>
                      <span>196mΩ</span>
                    </div>
                    <div className="text-[var(--text-body)]">Median+MAD 1.4826</div>
                    <div className="text-[var(--muted-foreground)]">
                      0.85^age · {outlierCount} incident(s) excluded
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[var(--foreground)]">
                  {isZh ? 'Pit Hub 3D 运动学与假电防线' : 'Pit Hub 3D CAD & False-Charge Guard'}
                </h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {isZh
                    ? 'Three.js 关节爆破图、10Ω 电池假电诊断与 Median+MAD 抗离群赛程预测。'
                    : 'Three.js CAD kinematics paired with 10Ω False-Charge triage and MAD pace prediction.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openDemo('pitbox')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '进入 Demo 体验 ->' : 'Try in Live Demo ->'}</span>
              </button>
            </div>
          </div>
        </article>

        {/* CARD 3: AI Copilot & Tactical Whiteboard (A1-F6) */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--muted-foreground)]">
                  03 · AI COPILOT &amp; WHITEBOARD
                </span>
                <span className="rounded-full border border-[var(--sp-border)] bg-[var(--accent)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--text-body)]">
                  28k char · {sandbox.turboReceipts.length} Turbo
                </span>
              </div>

              <div className="mt-4 rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 ui-bottom-fade space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="inline-flex rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-1 gap-1"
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
                              ? 'bg-[var(--accent)] text-[var(--foreground)] border border-[var(--signal-live-border)] shadow-[inset_0_1px_0_var(--specular-highlight)]'
                              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-transparent'
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="font-mono text-[10px] text-[var(--signal-live-ink)]">
                    {activeCopilot.badge}
                  </span>
                </div>

                <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3 font-mono text-[11px] space-y-1">
                  <div className="text-[var(--foreground)] truncate">{activeCopilot.promptLine}</div>
                  <div className="text-[var(--text-secondary)]">
                    {pickLocalized(activeCopilot.outputLine, locale)}
                  </div>
                  <div className="pt-1 flex flex-wrap gap-1.5 text-[9.5px] text-[var(--muted-foreground)]">
                    <span className="rounded border border-[var(--sp-border-subtle)] px-1.5 py-0.5">
                      persona: {sandbox.aiPersonaId}
                    </span>
                    <span className="rounded border border-[var(--sp-border-subtle)] px-1.5 py-0.5">6 /commands</span>
                    <span className="rounded border border-[var(--sp-border-subtle)] px-1.5 py-0.5">
                      WS /ws/ai/voice
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_148px] gap-3 items-center pb-3">
                  <div className="relative rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-2">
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
                              className="h-[18px] rounded-[2px] border border-[var(--sp-border-subtle)] bg-[var(--card)] flex items-center justify-center font-mono text-[8px] text-[var(--muted-foreground)]"
                            >
                              {isR1 ? (
                                <span className="rounded px-1 bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] border border-[var(--status-danger-border)] leading-none py-0.5">
                                  R1
                                </span>
                              ) : isR2 ? (
                                <span className="rounded px-1 bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)] border border-[var(--status-warn-border)] leading-none py-0.5">
                                  R2
                                </span>
                              ) : isB1 ? (
                                <span className="rounded px-1 bg-[var(--status-blue-bg)] text-[var(--status-blue-fg)] border border-[var(--status-blue-border)] leading-none py-0.5">
                                  B1
                                </span>
                              ) : isB2 ? (
                                <span className="rounded px-1 bg-[var(--status-ai-bg)] text-[var(--status-ai-fg)] border border-[var(--status-ai-border)] leading-none py-0.5">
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
                          stroke="var(--signal-live)"
                          strokeOpacity="0.7"
                          strokeWidth="1.5"
                          strokeDasharray="3 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-2.5 font-mono text-[10px] space-y-1.5">
                    <div className="text-[var(--foreground)]">A1–F6 Field Grid</div>
                    <div className="text-[var(--signal-live-ink)]">0.5x / 1x / 2x Play Sim</div>
                    <div className="text-[var(--text-body)]">Snap-Chain 1 → 2 → 3</div>
                    <div className="text-[var(--muted-foreground)]">27 AST Funcs</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[var(--foreground)]">
                  {isZh ? 'AI 副驾驶 (Turbo/语音) 与战术白板' : 'AI Copilot (Turbo / Voice) & Whiteboard'}
                </h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {isZh
                    ? 'A1–F6 磁吸轨迹回放搭配右侧常驻 AI Copilot 侧栏，单机实时驱动榜单。'
                    : 'A1–F6 snap-chain Play Sim paired with the persistent AI Copilot dock in Live Demo.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openDemo('whiteboard')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '进入 Demo 体验 ->' : 'Try in Live Demo ->'}</span>
              </button>
            </div>
          </div>
        </article>

        {/* CARD 4: Zero-Trust Security Guardrails (Depth-Stacked Floating Menu Illusion) */}
        <article className="double-bezel rounded-[14px] p-[5px]">
          <div className="rounded-xl surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--muted-foreground)]">
                  04 · ZERO-TRUST SECURITY GUARDRAILS
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--sp-border)] bg-[var(--accent)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--foreground)]">
                  <ShieldCheck className="h-3 w-3 text-[var(--signal-live-ink)]" aria-hidden="true" />
                  <span>
                    {sandbox.lastUsbImportReport?.droppedRecordIds.length
                      ? `${sandbox.lastUsbImportReport.droppedRecordIds.length} Blocked`
                      : `ECDSA P-256`}
                  </span>
                </span>
              </div>

              <div className="relative mt-4 rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4">
                <div
                  className="ui-bottom-fade space-y-2 opacity-50 select-none pointer-events-none pb-4"
                  aria-hidden="true"
                >
                  {GUARDRAIL_ROWS.map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] px-3 py-2 text-[11.5px] text-[var(--muted-foreground)]"
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Lock className="h-3 w-3 shrink-0 text-[var(--muted-foreground)]" />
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
                <div
                  className={`relative sm:absolute sm:top-9 sm:-right-5 z-20 mt-3 sm:mt-0 w-full sm:w-[288px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--card)]/98 p-2.5 ${
                    isDark
                      ? 'shadow-[0_24px_48px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.12)]'
                      : 'shadow-[0_20px_40px_rgba(17,18,20,0.14),inset_0_1px_0_rgba(255,255,255,0.9)]'
                  }`}
                >
                  <div className="flex items-center justify-between px-2 py-1 border-b border-[var(--sp-border)]">
                    <span className="mono-micro-label text-[var(--muted-foreground)]">GUARDRAIL POLICY</span>
                    <span className="font-mono text-[10px] text-[var(--signal-live-ink)]">ENFORCED</span>
                  </div>

                  <ul className="mt-2 space-y-1 text-xs">
                    <li className="flex items-center justify-between gap-2 rounded-lg border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2.5 py-2 text-[var(--foreground)] font-medium">
                      <span className="truncate">Require SAS + P-256 Verification</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--signal-live-ink)]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text-body)]">
                      <span className="truncate">Host RBAC ({sandbox.bannedTeams.length} banned)</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[var(--text-body)]">
                      <span className="truncate">127.0.0.1 Loopback &amp; SSRF Block</span>
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[var(--muted-foreground)] opacity-60">
                      <span className="truncate">Allow Unsigned Peer Injection</span>
                      <span className="font-mono text-[10px]">BLOCKED</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium tracking-[-0.015em] text-[var(--foreground)]">
                  {isZh ? '零信任验证与权限护栏' : 'Zero-Trust Security Guardrails'}
                </h3>
                <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">
                  {isZh
                    ? 'ECDSA P-256 验签、Rule A215 晋级与 AST 沙箱，支持自传防篡改实战核验。'
                    : 'ECDSA P-256 verification, Rule A215 rankings, and AST sandbox security in Live Demo.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openDemo('rankings')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--accent)] px-3 py-1.5 font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
              >
                <span>{isZh ? '进入 Demo 体验 ->' : 'Try in Live Demo ->'}</span>
              </button>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
