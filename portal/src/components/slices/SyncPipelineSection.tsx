import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { pickLocalized, type LocalizedText, type PortalSectionProps } from '@/types/portal';
import { useSliceVisibility } from './useSliceVisibility';
import './slices.css';

export interface SyncPipelineSectionProps extends PortalSectionProps {
  readonly id?: string;
}

interface PipelineMobileStage {
  readonly id: string;
  readonly code: string;
  readonly title: LocalizedText;
  readonly detail: string;
  readonly active?: boolean;
}

interface GanttTaskSpec {
  readonly id: string;
  readonly label: LocalizedText;
  readonly metric: LocalizedText;
  readonly leftPct: number;
  readonly widthPct: number;
  readonly trailPct: number;
  readonly tone: 'cyan' | 'slate' | 'indigo' | 'amber' | 'emerald' | 'zinc';
}

interface TelemetryLogItem {
  readonly id: string;
  readonly time: string;
  readonly line: LocalizedText;
}

const PIPELINE_MOBILE_STAGES: readonly PipelineMobileStage[] = [
  {
    id: 'edge-client',
    code: '01 · EDGE CLIENT',
    title: { zh: 'Bleacher PWA / Pit Client', en: 'Bleacher PWA / Pit Client' },
    detail: 'Vue 3.5 · Workbox 126 assets · IndexedDB local write',
  },
  {
    id: 'crdt-core',
    code: '02 · CRDT + CRYPTO',
    title: {
      zh: 'TinyBase 10 表 CRDT + ECDSA P-256',
      en: 'TinyBase 10-Table CRDT + ECDSA P-256',
    },
    detail: 'prometheus-sync · 3-RTT HLC (<=300s skew) · SP27_REC_V1',
    active: true,
  },
  {
    id: 'mesh-transport',
    code: '03 · 3-LAYER MESH',
    title: {
      zh: 'WebRTC PortMapper / MQTT WSS / LAN QR',
      en: 'WebRTC PortMapper / MQTT WSS / LAN QR',
    },
    detail: '50000-50009/UDP · 3.8s VirtualDataChannel · :8080 WS + USB',
  },
  {
    id: 'host-authority',
    code: '04 · HOST AUTHORITY',
    title: {
      zh: 'Javalin 7.2 + H2 Flyway V11 + hostEpoch',
      en: 'Javalin 7.2 + H2 Flyway V11 + hostEpoch',
    },
    detail: '127.0.0.1 H2 · dirtyRows -> 6 tables · 1500ms probe',
  },
];

const GANTT_COLUMNS = ['Q11', 'Q12', 'Q13', 'Q14', 'Q15', 'Q16', 'P1-1'] as const;

const GANTT_TASKS: readonly GanttTaskSpec[] = [
  {
    id: 'q14-auto',
    label: { zh: 'Q14 Auto', en: 'Q14 Auto' },
    metric: { zh: 'Leave +3 · Park +5', en: 'Leave +3 · Park +5' },
    leftPct: 6,
    widthPct: 30,
    trailPct: 16,
    tone: 'cyan',
  },
  {
    id: 'q14-teleop',
    label: { zh: 'Q14 Teleop', en: 'Q14 Teleop' },
    metric: { zh: '6+ 周期 · 90s', en: '6+ cycles · 90s' },
    leftPct: 18,
    widthPct: 34,
    trailPct: 14,
    tone: 'slate',
  },
  {
    id: 'predict-cycle',
    label: {
      zh: 'Predict Cycle (Drop 1, Avg 4)',
      en: 'Predict Cycle (Drop 1, Avg 4)',
    },
    metric: { zh: '8.7s · 方差 1.1s', en: '8.7s · Var 1.1s' },
    leftPct: 38,
    widthPct: 40,
    trailPct: 12,
    tone: 'indigo',
  },
  {
    id: 'brag-index',
    label: { zh: 'Brag Index', en: 'Brag Index' },
    metric: { zh: 'Pit 98 / 实测 90.5 · 1.08x', en: 'Pit 98 / Act 90.5 · 1.08x' },
    leftPct: 54,
    widthPct: 35,
    trailPct: 8,
    tone: 'amber',
  },
  {
    id: 'sas-verify',
    label: { zh: '4-Digit SAS Verify', en: '4-Digit SAS Verify' },
    metric: { zh: 'SAS 4829 · P-256 TOFU', en: 'SAS 4829 · P-256 TOFU' },
    leftPct: 10,
    widthPct: 34,
    trailPct: 18,
    tone: 'emerald',
  },
  {
    id: 'pit-battery',
    label: { zh: 'Pit Battery Guard', en: 'Pit Battery Guard' },
    metric: { zh: 'BAT-01 · 98mΩ · 15m 冷却', en: 'BAT-01 · 98mΩ · 15m rest' },
    leftPct: 40,
    widthPct: 40,
    trailPct: 12,
    tone: 'zinc',
  },
];

const TELEMETRY_LOGS: readonly TelemetryLogItem[] = [
  {
    id: 'hlc-cal',
    time: '00:14.2',
    line: {
      zh: '> HLC 3-RTT 校准完成 (minRTT 1.4ms · hostEpoch #2)',
      en: '> HLC 3-RTT calibrated (minRTT 1.4ms · hostEpoch #2)',
    },
  },
  {
    id: 'crdt-proj',
    time: '00:17.0',
    line: {
      zh: '> TinyBase dirtyRows -> H2 V11 增量投影 (Q14 · #27570)',
      en: '> TinyBase dirtyRows -> H2 V11 projected (Q14 · #27570)',
    },
  },
  {
    id: 'ecdsa-sig',
    time: '00:19.8',
    line: {
      zh: '> ECDSA P-256 SP27_REC_V1 验签通过 (Scout #04)',
      en: '> ECDSA P-256 SP27_REC_V1 verified (Scout #04)',
    },
  },
  {
    id: 'portmapper',
    time: '00:22.6',
    line: {
      zh: '> PortMapper 50000-50009/UDP 租约就绪 (UPnP IGDv2)',
      en: '> PortMapper 50000-50009/UDP lease active (UPnP IGDv2)',
    },
  },
  {
    id: 'mad-forecast',
    time: '00:25.4',
    line: {
      zh: '> MAD 延误预测: 已剔除 1 次故障离群 (+14m 修正)',
      en: '> MAD schedule forecast: 1 incident excluded (+14m)',
    },
  },
];

function toneClasses(tone: GanttTaskSpec['tone']): string {
  switch (tone) {
    case 'cyan':
      return 'border-cyan-400/35 bg-cyan-400/12 text-cyan-100';
    case 'slate':
      return 'border-slate-200/30 bg-slate-100/10 text-[#ecebe7]';
    case 'indigo':
      return 'border-indigo-400/35 bg-indigo-400/14 text-indigo-100';
    case 'amber':
      return 'border-amber-300/35 bg-amber-300/12 text-amber-100';
    case 'emerald':
      return 'border-[#00c758]/45 bg-[#00c758]/14 text-[#ecebe7]';
    case 'zinc':
      return 'border-white/20 bg-white/[0.06] text-[#ecebe7]';
  }
}

export function SyncPipelineSection({ locale, id = 'architecture' }: SyncPipelineSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const { isAnimationActive } = useSliceVisibility(sectionRef);
  const sandbox = usePortalSandbox();
  const [logIndex, setLogIndex] = useState(0);
  const [rttStep, setRttStep] = useState(0);
  const svgBaseId = useId().replace(/:/g, '');
  const isZh = locale === 'zh';

  const liveTelemetryLogs = useMemo<readonly TelemetryLogItem[]>(() => {
    const activeRecordsCount = sandbox.records.filter((r) => !r.isDeleted).length;
    const signedCount = sandbox.records.filter((r) => !r.isDeleted && Boolean(r.authorSig)).length;
    const topDisc = sandbox.discrepancies[0];
    const outlierCount = sandbox.schedulePrediction.activeStats?.outlierCount ?? 0;
    const effPct = sandbox.schedulePrediction.activeStats?.efficiencyPct;
    const effDisplay = typeof effPct === 'number' ? `${Math.round(effPct)}%` : '93%';

    const trackLine: LocalizedText =
      sandbox.guideTrack === 'zero-cloud'
        ? {
            zh: `> 零云端 U 盘模式 · 已挂载 ${sandbox.usbFiles.length} 个数据包 (${sandbox.clientMountedEvent ? '客户端已就绪' : '待导出 .event'})`,
            en: `> Zero-Cloud USB · ${sandbox.usbFiles.length} packet(s) (${sandbox.clientMountedEvent ? 'Client mounted' : 'Export .event'})`,
          }
        : {
            zh: `> 混合 P2P 中继 · 链路 ${sandbox.transportMode} · SAS ${sandbox.sasStatus.toUpperCase()} (${sandbox.sasCode})`,
            en: `> Hybrid Relay · Link ${sandbox.transportMode} · SAS ${sandbox.sasStatus.toUpperCase()} (${sandbox.sasCode})`,
          };

    const usbOrSigLine: LocalizedText = sandbox.lastUsbImportReport
      ? {
          zh: `> USB 验签审计: 通过 ${sandbox.lastUsbImportReport.acceptedCount} 条 / 拦截 ${sandbox.lastUsbImportReport.droppedRecordIds.length} 条篡改`,
          en: `> USB Gate: ${sandbox.lastUsbImportReport.acceptedCount} accepted / ${sandbox.lastUsbImportReport.droppedRecordIds.length} tampered dropped`,
        }
      : {
          zh: `> ECDSA P-256 SP27_REC_V1 验签 (${signedCount}/${activeRecordsCount} 条实时记录)`,
          en: `> ECDSA P-256 SP27_REC_V1 verified (${signedCount}/${activeRecordsCount} active records)`,
        };

    const discLine: LocalizedText = topDisc
      ? {
          zh: `> 误差审计: 发现 ${sandbox.discrepancies.length} 场核对项 (最大差值 Q${topDisc.matchNumber} ${topDisc.maxDiff} 分)`,
          en: `> Audit: ${sandbox.discrepancies.length} flagged match(es) (top Q${topDisc.matchNumber} Δ${topDisc.maxDiff} pts)`,
        }
      : {
          zh: '> 误差审计: 全场评分与 FTC 官方净分偏差均在阈值内',
          en: '> Audit: All scouted totals aligned within official threshold',
        };

    return [
      { id: 'track-live', time: 'LIVE', line: trackLine },
      {
        id: 'crdt-live',
        time: `${activeRecordsCount} REC`,
        line: {
          zh: `> TinyBase 10 表 CRDT -> H2 V11 增量投影 (${activeRecordsCount} 条记录 · #${sandbox.selectedTeamNumber})`,
          en: `> TinyBase 10-Table CRDT -> H2 V11 (${activeRecordsCount} records · #${sandbox.selectedTeamNumber})`,
        },
      },
      { id: 'sig-live', time: 'P-256', line: usbOrSigLine },
      { id: 'audit-live', time: 'AUDIT', line: discLine },
      {
        id: 'mad-live',
        time: effDisplay,
        line: {
          zh: `> MAD 赛程预测: 剔除 ${outlierCount} 次故障离群 · 推进效率 ${effDisplay}`,
          en: `> MAD forecast: ${outlierCount} incident(s) excluded · Eff ${effDisplay}`,
        },
      },
    ];
  }, [sandbox]);

  useEffect(() => {
    if (!isAnimationActive) return;
    const timer = window.setInterval(() => {
      setLogIndex((prev) => (prev + 1) % liveTelemetryLogs.length);
      setRttStep((prev) => (prev + 1) % 3);
    }, 2800);
    return () => window.clearInterval(timer);
  }, [isAnimationActive, liveTelemetryLogs.length]);

  const rttSamples = ['1.4ms', '1.2ms', '1.5ms'] as const;
  const activeRtt = rttSamples[rttStep] ?? '1.4ms';
  const activeRecordCount = sandbox.records.filter((r) => !r.isDeleted).length;
  const liveTrackLabel =
    sandbox.guideTrack === 'zero-cloud'
      ? isZh
        ? '零云端 USB'
        : 'Zero-Cloud USB'
      : isZh
        ? '混合 P2P'
        : 'Hybrid P2P';

  const visibleLogs = [0, 1, 2].map((offset) => {
    const idx = (logIndex + offset) % liveTelemetryLogs.length;
    return liveTelemetryLogs[idx] ?? TELEMETRY_LOGS[offset]!;
  });

  return (
    <section
      id={id}
      ref={sectionRef}
      data-slice-active={isAnimationActive}
      aria-labelledby="architecture-heading"
      className="scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24 overflow-x-clip"
    >
      {/* Section Header */}
      <div className="max-w-5xl">
        <div className="inline-flex items-center gap-2 text-[#9e998e]">
          <span className="relative inline-flex h-2 w-2" aria-hidden="true">
            <span className="signal-dot-ring absolute inset-0 rounded-full" />
            <span className="signal-dot-core relative h-2 w-2 rounded-full" />
          </span>
          <span className="mono-micro-label text-[#9e998e]">CRDT · WEBRTC · QR MESH</span>
        </div>

        <h2
          id="architecture-heading"
          className={`mt-3 text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
            isZh ? 'leading-[1.06]' : 'leading-[0.95]'
          }`}
        >
          <span className="block text-[#ecebe7]">
            {isZh ? '双栈抗断网同步管线。' : 'Dual-stack mesh sync pipeline.'}
          </span>
          <span className="block mt-1.5 bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
            {isZh ? '断联切机下仍无损合并。' : 'Lossless CRDT recovery across blackouts.'}
          </span>
        </h2>

        <p className="mt-4 max-w-[64ch] text-sm sm:text-base leading-relaxed text-[#9e998e]">
          {isZh
            ? '所有终端本地零延迟写入 TinyBase 10 表 CRDT 并附加 ECDSA P-256 签名；自动沿 WebRTC、MQTT WSS 或现场二维码热切换传输，在主机掉线时借 hostEpoch 围栏防止脑裂。'
            : 'Every terminal writes locally into a 10-table TinyBase CRDT with ECDSA P-256 signatures, routes across WebRTC, MQTT WSS, or Arena QR fallback, and prevents split-brain via hostEpoch fencing.'}
        </p>
      </div>

      {/* Coded UI Slice A — SVG Multi-Node Sync Pipeline */}
      <div className="mt-10 double-bezel">
        <div className="double-bezel-inner surface-machined-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#040608]/90 px-4 sm:px-6 py-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-white/25" />
                <span className="h-2 w-2 rounded-full bg-white/15" />
                <span className="h-2 w-2 rounded-full bg-white/10" />
              </span>
              <span className="mono-micro-label text-[#9e998e]">
                {isZh ? 'SLICE A · 多节点同步拓扑' : 'SLICE A · MULTI-NODE SYNC PIPELINE'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono text-[#a8a39a]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00c758]/35 bg-[#00c758]/10 px-2.5 py-1">
                <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                  <span className="signal-dot-ring absolute inset-0 rounded-full" />
                  <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
                </span>
                <span className="text-[#00c758]">LIVE</span>
                <span className="text-[#ecebe7]">{liveTrackLabel}</span>
                <span className="text-[#9e998e]">· {activeRecordCount} rec</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-[#07090d] px-2.5 py-1">
                <span className="text-[#ecebe7]">prometheus-sync</span>
                <span className="text-[#757168]">minRTT {activeRtt}</span>
              </span>
              <span className="hidden sm:inline-flex items-center rounded-full border border-white/[0.09] bg-[#07090d] px-2.5 py-1 text-[#9e998e]">
                {sandbox.guideTrack === 'zero-cloud'
                  ? `USB: ${sandbox.usbFiles.length} pkg`
                  : `SAS: ${sandbox.sasStatus.toUpperCase()} · ${sandbox.sasCode}`}
              </span>
            </div>
          </div>

          <div className="ui-bottom-fade bg-[#020204]/75">
            {/* Desktop (>=1024px) Hand-Coded SVG Multi-Node Pipeline */}
            <div className="hidden lg:block px-5 pt-6 pb-8">
              <svg
                viewBox="0 0 1180 374"
                className="w-full h-auto block select-none"
                role="img"
                aria-label={
                  isZh
                    ? 'ScoutingPro27 四阶段多节点同步流水线图'
                    : 'ScoutingPro27 four-stage multi-node sync pipeline diagram'
                }
              >
                <defs>
                  <linearGradient id={`${svgBaseId}-metal`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#16181d" stopOpacity="0.98" />
                    <stop offset="100%" stopColor="#07080b" stopOpacity="0.98" />
                  </linearGradient>
                  <linearGradient id={`${svgBaseId}-core`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#1a1d22" stopOpacity="0.99" />
                    <stop offset="100%" stopColor="#090b0f" stopOpacity="0.99" />
                  </linearGradient>
                  <linearGradient id={`${svgBaseId}-sub`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#121418" stopOpacity="0.96" />
                    <stop offset="100%" stopColor="#050608" stopOpacity="0.98" />
                  </linearGradient>
                </defs>

                {/* Faint blueprint grid columns */}
                {[127, 414, 752, 1052].map((gx) => (
                  <line
                    key={gx}
                    x1={gx}
                    y1={12}
                    x2={gx}
                    y2={358}
                    stroke="rgba(255,255,255,0.04)"
                    strokeWidth="1"
                    strokeDasharray="3 5"
                  />
                ))}

                {/* Connecting dashed wires (rgba(0, 82, 255, 0.32-0.45)) */}
                <g fill="none" strokeLinecap="round">
                  {/* Col 1 -> Col 2 */}
                  <line
                    x1="234"
                    y1="178"
                    x2="282"
                    y2="178"
                    stroke="rgba(0, 82, 255, 0.44)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  {/* Col 2 -> Col 3 (3-layer mesh fan-out) */}
                  <path
                    d="M 546 178 C 580 178, 578 66, 612 66"
                    stroke="rgba(0, 82, 255, 0.42)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <line
                    x1="546"
                    y1="178"
                    x2="612"
                    y2="178"
                    stroke="rgba(0, 82, 255, 0.44)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 546 178 C 580 178, 578 290, 612 290"
                    stroke="rgba(0, 82, 255, 0.34)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  {/* Col 3 -> Col 4 (convergence) */}
                  <path
                    d="M 892 66 C 920 66, 916 178, 944 178"
                    stroke="rgba(0, 82, 255, 0.42)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <line
                    x1="892"
                    y1="178"
                    x2="944"
                    y2="178"
                    stroke="rgba(0, 82, 255, 0.40)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 892 290 C 920 290, 916 178, 944 178"
                    stroke="rgba(0, 82, 255, 0.33)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                </g>

                {/* Composited traveling photon ticks along horizontal buses */}
                <circle
                  cx="248"
                  cy="178"
                  r="2.4"
                  fill="#00c758"
                  className="slice-wire-photon"
                />
                <circle
                  cx="562"
                  cy="178"
                  r="2.4"
                  fill="#60a5fa"
                  className="slice-wire-photon"
                />
                <circle
                  cx="902"
                  cy="178"
                  r="2.4"
                  fill="#00c758"
                  className="slice-wire-photon"
                />

                {/* NODE 1: Bleacher PWA / Pit Client */}
                <g transform="translate(20, 102)">
                  <rect
                    width="214"
                    height="152"
                    rx="11"
                    fill={`url(#${svgBaseId}-metal)`}
                    stroke="rgba(255,255,255,0.10)"
                    strokeWidth="1"
                  />
                  <line
                    x1="12"
                    y1="1"
                    x2="202"
                    y2="1"
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="1"
                  />
                  <text
                    x="16"
                    y="24"
                    fill="#757168"
                    fontFamily="var(--font-mono)"
                    fontSize="9.5"
                    letterSpacing="1.4"
                  >
                    01 · EDGE TERMINAL
                  </text>
                  <text
                    x="16"
                    y="48"
                    fill="#ecebe7"
                    fontFamily="var(--font-sans)"
                    fontSize="14"
                    fontWeight="600"
                  >
                    Bleacher PWA / Pit Client
                  </text>
                  <text
                    x="16"
                    y="68"
                    fill="#9e998e"
                    fontFamily="var(--font-sans)"
                    fontSize="11.5"
                  >
                    {isZh ? 'Vue 3.5 · 离线优先写入' : 'Vue 3.5 · Local-first write'}
                  </text>
                  <rect
                    x="16"
                    y="86"
                    width="182"
                    height="24"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x="24"
                    y="102"
                    fill="#a8a39a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                  >
                    Workbox · 126 precached
                  </text>
                  <rect
                    x="16"
                    y="116"
                    width="182"
                    height="24"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x="24"
                    y="132"
                    fill="#a8a39a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                  >
                    IndexedDB · 5-Step / Pit
                  </text>
                  <circle cx="214" cy="76" r="3.5" fill="#07090d" stroke="rgba(0,82,255,0.75)" strokeWidth="1.5" />
                </g>

                {/* NODE 2: Core Active Node (TinyBase 10-Table CRDT + ECDSA P-256 + 3-RTT HLC) */}
                <g transform="translate(282, 80)">
                  {/* Breathing pulse halo (composited transform + opacity only) */}
                  <rect
                    x="-4"
                    y="-4"
                    width="272"
                    height="204"
                    rx="14"
                    fill="none"
                    stroke="#00c758"
                    strokeOpacity="0.48"
                    strokeWidth="1.25"
                    className="slice-node-ring"
                  />
                  <rect
                    width="264"
                    height="196"
                    rx="11"
                    fill={`url(#${svgBaseId}-core)`}
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="1"
                  />
                  <line
                    x1="12"
                    y1="1"
                    x2="252"
                    y2="1"
                    stroke="rgba(255,255,255,0.22)"
                    strokeWidth="1"
                  />
                  <circle
                    cx="20"
                    cy="22"
                    r="4"
                    fill="#00c758"
                    className="slice-node-breathe"
                  />
                  <text
                    x="32"
                    y="25.5"
                    fill="#00c758"
                    fontFamily="var(--font-mono)"
                    fontSize="9.5"
                    letterSpacing="1.3"
                  >
                    ACTIVE CORE · PROMETHEUS-SYNC
                  </text>
                  <text
                    x="16"
                    y="50"
                    fill="#ecebe7"
                    fontFamily="var(--font-sans)"
                    fontSize="14.5"
                    fontWeight="600"
                  >
                    TinyBase 10-Table CRDT
                  </text>
                  <text
                    x="16"
                    y="70"
                    fill="#b5b0a6"
                    fontFamily="var(--font-mono)"
                    fontSize="11"
                  >
                    + ECDSA P-256 (SP27_REC_V1)
                  </text>
                  <rect
                    x="16"
                    y="86"
                    width="232"
                    height="26"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(0,199,88,0.28)"
                  />
                  <text
                    x="25"
                    y="103"
                    fill="#ecebe7"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                  >
                    3-RTT HLC · performance.now()
                  </text>
                  <rect
                    x="16"
                    y="118"
                    width="232"
                    height="26"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x="25"
                    y="135"
                    fill="#a8a39a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                  >
                    64 KiB Dual-Lane · 16 KiB Chunks
                  </text>
                  <rect
                    x="16"
                    y="150"
                    width="232"
                    height="26"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x="25"
                    y="167"
                    fill="#a8a39a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                  >
                    {isZh ? '拒绝 >300s 未来时钟偏移包' : 'Reject >300s future HLC skew'}
                  </text>
                  <circle cx="0" cy="98" r="3.5" fill="#07090d" stroke="rgba(0,82,255,0.75)" strokeWidth="1.5" />
                  <circle cx="264" cy="98" r="3.5" fill="#07090d" stroke="rgba(0,82,255,0.75)" strokeWidth="1.5" />
                </g>

                {/* NODE 3A: Layer 1 WebRTC PortMapper */}
                <g transform="translate(612, 24)">
                  <rect
                    width="280"
                    height="84"
                    rx="10"
                    fill={`url(#${svgBaseId}-sub)`}
                    stroke="rgba(255,255,255,0.10)"
                    strokeWidth="1"
                  />
                  <line x1="10" y1="1" x2="270" y2="1" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
                  <text x="14" y="21" fill="#757168" fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L1 · WEBRTC DIRECT UDP
                  </text>
                  <text x="14" y="43" fill="#ecebe7" fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    PortMapper 50000-50009/UDP
                  </text>
                  <text x="14" y="64" fill="#9e998e" fontFamily="var(--font-mono)" fontSize="10">
                    UPnP / NAT-PMP / PCP (12s) · NIC Bind
                  </text>
                  <circle cx="0" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                </g>

                {/* NODE 3B: Layer 2 MQTT WSS + VirtualDataChannel */}
                <g transform="translate(612, 136)">
                  <rect
                    width="280"
                    height="84"
                    rx="10"
                    fill={`url(#${svgBaseId}-sub)`}
                    stroke="rgba(255,255,255,0.10)"
                    strokeWidth="1"
                  />
                  <line x1="10" y1="1" x2="270" y2="1" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
                  <text x="14" y="21" fill="#757168" fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L2 · 3.8S ENCRYPTED TUNNEL
                  </text>
                  <text x="14" y="43" fill="#ecebe7" fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    MQTT WSS + VirtualDataChannel
                  </text>
                  <text x="14" y="64" fill="#9e998e" fontFamily="var(--font-mono)" fontSize="10">
                    emqx -&gt; hivemq · AES-256-GCM · startDrain
                  </text>
                  <circle cx="0" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                </g>

                {/* NODE 3C: Layer 3 LAN QR / Air-Gapped USB */}
                <g transform="translate(612, 248)">
                  <rect
                    width="280"
                    height="84"
                    rx="10"
                    fill={`url(#${svgBaseId}-sub)`}
                    stroke="rgba(255,255,255,0.10)"
                    strokeWidth="1"
                  />
                  <line x1="10" y1="1" x2="270" y2="1" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
                  <text x="14" y="21" fill="#757168" fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L3 · ZERO-INTERNET FALLBACK
                  </text>
                  <text x="14" y="43" fill="#ecebe7" fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    LAN QR (:8080) &amp; USB .event/.info
                  </text>
                  <text x="14" y="64" fill="#9e998e" fontFamily="var(--font-mono)" fontSize="10">
                    WS /ws/signal/{'{room}'} · Air-Gapped
                  </text>
                  <circle cx="0" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill="#07090d" stroke="rgba(0,82,255,0.7)" strokeWidth="1.5" />
                </g>

                {/* NODE 4: Javalin 7.2 + H2 Flyway V11 + hostEpoch */}
                <g transform="translate(944, 88)">
                  <rect
                    width="216"
                    height="180"
                    rx="11"
                    fill={`url(#${svgBaseId}-metal)`}
                    stroke="rgba(255,255,255,0.10)"
                    strokeWidth="1"
                  />
                  <line
                    x1="12"
                    y1="1"
                    x2="204"
                    y2="1"
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="1"
                  />
                  <text
                    x="16"
                    y="24"
                    fill="#757168"
                    fontFamily="var(--font-mono)"
                    fontSize="9.5"
                    letterSpacing="1.3"
                  >
                    04 · HOST PERSISTENCE
                  </text>
                  <text
                    x="16"
                    y="48"
                    fill="#ecebe7"
                    fontFamily="var(--font-sans)"
                    fontSize="14"
                    fontWeight="600"
                  >
                    Javalin 7.2 + H2 V11
                  </text>
                  <text
                    x="16"
                    y="68"
                    fill="#b5b0a6"
                    fontFamily="var(--font-mono)"
                    fontSize="11"
                  >
                    + hostEpoch Fencing
                  </text>
                  <rect
                    x="16"
                    y="86"
                    width="184"
                    height="25"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text x="24" y="102" fill="#a8a39a" fontFamily="var(--font-mono)" fontSize="9.8">
                    127.0.0.1 H2 · Flyway V11
                  </text>
                  <rect
                    x="16"
                    y="116"
                    width="184"
                    height="25"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text x="24" y="132" fill="#a8a39a" fontFamily="var(--font-mono)" fontSize="9.8">
                    dirtyRows -&gt; 6 H2 Tables
                  </text>
                  <rect
                    x="16"
                    y="146"
                    width="184"
                    height="25"
                    rx="5"
                    fill="#040608"
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text x="24" y="162" fill="#a8a39a" fontFamily="var(--font-mono)" fontSize="9.8">
                    1500ms Probe · Witness Relay
                  </text>
                  <circle cx="0" cy="90" r="3.5" fill="#07090d" stroke="rgba(0,82,255,0.75)" strokeWidth="1.5" />
                </g>
              </svg>
            </div>

            {/* Mobile (<1024px) Compact Stacked Pipeline */}
            <div className="lg:hidden p-4 pb-8 space-y-2.5">
              {PIPELINE_MOBILE_STAGES.map((stage, index) => (
                <div key={stage.id}>
                  <div
                    className={`rounded-lg border p-3.5 ${
                      stage.active
                        ? 'border-[#00c758]/35 bg-[#07090d]'
                        : 'border-white/[0.09] bg-[#040608]/90'
                    } shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono-micro-label text-[#757168]">{stage.code}</span>
                      {stage.active ? (
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-[#00c758]">
                          <span className="signal-dot-core h-1.5 w-1.5 rounded-full" aria-hidden="true" />
                          <span>3-RTT HLC</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[#ecebe7]">
                      {pickLocalized(stage.title, locale)}
                    </p>
                    <p className="mt-1 text-xs font-mono text-[#9e998e] break-words">
                      {stage.detail}
                    </p>
                  </div>
                  {index < PIPELINE_MOBILE_STAGES.length - 1 ? (
                    <div className="ml-5 h-3.5 border-l border-dashed border-[rgba(0,82,255,0.45)]" aria-hidden="true" />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Coded UI Slice B — Match Cycle & Audit Gantt w/ SVG Bezier Curve */}
      <div className="mt-7 double-bezel">
        <div className="double-bezel-inner surface-machined-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#040608]/90 px-4 sm:px-6 py-3">
            <div className="flex items-center gap-3">
              <span className="mono-micro-label text-[#9e998e]">
                {isZh ? 'SLICE B · 赛事周期与审计甘特切片' : 'SLICE B · MATCH CYCLE & AUDIT GANTT'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#9e998e]">
              <span className="rounded border border-white/[0.08] bg-[#07090d] px-2 py-0.5 text-[#ecebe7]">
                #{sandbox.selectedTeamNumber} · {activeRecordCount} rec
              </span>
              <span>
                {sandbox.discrepancies.length > 0
                  ? isZh
                    ? `${sandbox.discrepancies.length} 项误差核对`
                    : `${sandbox.discrepancies.length} audit flag(s)`
                  : isZh
                    ? '6 周期采样 · 贝塞尔依赖流'
                    : '6+ Cycles · Bezier Dependency'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr]">
            {/* Left Mini Sidebar */}
            <aside
              aria-label={isZh ? '同步侧栏与实时脉冲' : 'Sync sidebar and live pulse'}
              className="border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#040608]/75 p-4 flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between rounded-md border border-white/[0.10] bg-white/[0.05] px-3 py-2 text-xs text-[#ecebe7]">
                  <span className="font-medium">Inbox · Audit</span>
                  <span className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] text-[#b5b0a6]">
                    5
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-md px-3 py-2 text-xs text-[#9e998e]">
                  <span>My Scouts</span>
                  <span className="font-mono text-[10px] text-[#757168]">8 active</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#00c758]/20 bg-[#00c758]/[0.06] px-3 py-2 text-xs text-[#ecebe7]">
                  <span className="inline-flex items-center gap-2">
                    <span className="relative inline-flex h-2 w-2" aria-hidden="true">
                      <span className="signal-dot-ring absolute inset-0 rounded-full" />
                      <span className="signal-dot-core relative h-2 w-2 rounded-full" />
                    </span>
                    <span className="font-medium">Live Pulse</span>
                  </span>
                  <span className="mono-micro-label text-[#00c758]">2.8S</span>
                </div>
              </div>

              {/* Rotating Telemetry Log Stream (every ~2.8s when near viewport) */}
              <div className="rounded-lg border border-white/[0.08] bg-[#020204] p-3">
                <div className="flex items-center justify-between">
                  <span className="mono-micro-label text-[#757168]">TELEMETRY LOG</span>
                  <span className="font-mono text-[10px] text-[#757168]">
                    {visibleLogs[0]?.time}
                  </span>
                </div>
                <div className="mt-2.5 space-y-2 min-h-[104px]" aria-live="polite">
                  {visibleLogs.map((entry, idx) => (
                    <p
                      key={`${entry.id}-${idx === 0 ? logIndex : 'static'}`}
                      className={`font-mono text-[11px] leading-[1.35] break-words ${
                        idx === 0 ? 'slice-log-enter text-[#ecebe7]' : 'text-[#757168]'
                      }`}
                    >
                      {pickLocalized(entry.line, locale)}
                    </p>
                  ))}
                </div>
              </div>
            </aside>

            {/* Right Gantt Area */}
            <div className="bg-[#020204]/70">
              {/* Desktop (>=1024px) Full Live Gantt w/ SVG Dashed Grid + Curved SVG Bezier */}
              <div className="hidden lg:block ui-bottom-fade px-5 pt-4 pb-6">
                {/* 7-column match grid header */}
                <div className="slice-grid-columns-7 border-b border-white/[0.08] pb-2.5">
                  {GANTT_COLUMNS.map((col) => (
                    <div
                      key={col}
                      className="text-center font-mono text-[10px] tracking-[0.14em] text-[#757168]"
                    >
                      {col}
                    </div>
                  ))}
                </div>

                {/* Gantt Track (6 rows x 46px = 276px + 34px feather buffer) */}
                <div className="relative h-[310px]">
                  {/* Vertical SVG dashed column grid */}
                  <svg
                    viewBox="0 0 700 310"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    {[100, 200, 300, 400, 500, 600].map((vx) => (
                      <line
                        key={vx}
                        x1={vx}
                        y1={0}
                        x2={vx}
                        y2={310}
                        stroke="rgba(255, 255, 255, 0.08)"
                        strokeWidth="1"
                        strokeDasharray="3 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </svg>

                  {/* Curved SVG Bezier Dependency Overlay */}
                  <svg
                    viewBox="0 0 1000 310"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full z-10"
                    aria-hidden="true"
                  >
                    {/* Q14 Teleop (row 1 end x=520, y=69) -> Predict Cycle (row 2 start x=380, y=115) */}
                    <path
                      d="M 520 69 C 585 69, 325 115, 380 115"
                      fill="none"
                      stroke="rgba(0, 82, 255, 0.62)"
                      strokeWidth="1.6"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Predict Cycle (row 2 end x=780, y=115) -> Brag Index (row 3 start x=540, y=161) */}
                    <path
                      d="M 780 115 C 845 115, 485 161, 540 161"
                      fill="none"
                      stroke="rgba(0, 199, 88, 0.52)"
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* 4-Digit SAS Verify (row 4 end x=440, y=207) -> Pit Battery Guard (row 5 start x=400, y=253) */}
                    <path
                      d="M 440 207 C 485 207, 355 253, 400 253"
                      fill="none"
                      stroke="rgba(236, 235, 231, 0.28)"
                      strokeWidth="1.25"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  {/* Crisp circular Bezier endpoint anchors (HTML spans prevent SVG non-uniform scaling) */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#60a5fa] bg-[#020204]"
                    style={{ left: '52%', top: '69px' }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#00c758] bg-[#020204]"
                    style={{ left: '38%', top: '115px' }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-300 bg-[#020204]"
                    style={{ left: '54%', top: '161px' }}
                  />

                  {/* 6 Gantt Task Bars + Fading Dashed Trails */}
                  <div className="relative z-10">
                    {GANTT_TASKS.map((task) => (
                      <div key={task.id} className="relative h-[46px] border-b border-white/[0.04]">
                        {/* Fading dashed trail */}
                        <div
                          aria-hidden="true"
                          className="slice-trail-fade absolute top-1/2 -translate-y-1/2 border-t border-dashed border-white/25"
                          style={{
                            left: `${task.leftPct + task.widthPct}%`,
                            width: `${task.trailPct}%`,
                          }}
                        />

                        {/* Task Bar */}
                        <div
                          className={`absolute top-1/2 -translate-y-1/2 h-[30px] rounded-md border px-2.5 flex items-center justify-between gap-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] slice-transition-card ${toneClasses(
                            task.tone,
                          )}`}
                          style={{
                            left: `${task.leftPct}%`,
                            width: `${task.widthPct}%`,
                          }}
                        >
                          <span className="truncate text-[11.5px] font-medium">
                            {pickLocalized(task.label, locale)}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] opacity-80">
                            {pickLocalized(task.metric, locale)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Mobile (<1024px) Compact Stacked Gantt */}
              <div className="lg:hidden ui-bottom-fade p-4 pb-8 space-y-2">
                {GANTT_TASKS.map((task) => (
                  <div
                    key={task.id}
                    className={`rounded-lg border px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)] ${toneClasses(
                      task.tone,
                    )}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{pickLocalized(task.label, locale)}</span>
                      <span className="font-mono text-[10.5px] opacity-80">
                        {pickLocalized(task.metric, locale)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
