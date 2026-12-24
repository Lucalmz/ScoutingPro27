import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import {
  pickLocalized,
  usePortalTheme,
  type LocalizedText,
  type PortalSectionProps,
} from '@/types/portal';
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

type TunScenarioId = 'all' | 'tun-proxy' | 'public-wifi' | 'sym-nat';

interface TunBypassLayerSpec {
  readonly id: string;
  readonly code: string;
  readonly title: LocalizedText;
  readonly body: LocalizedText;
  readonly specPill: string;
  readonly activeIn: readonly Exclude<TunScenarioId, 'all'>[];
}

const TUN_SCENARIO_FILTERS: readonly {
  readonly id: TunScenarioId;
  readonly label: LocalizedText;
}[] = [
  { id: 'all', label: { zh: '全链路 4 关', en: 'All 4 Guards' } },
  { id: 'tun-proxy', label: { zh: 'Clash / Sing-box TUN', en: 'Clash / Sing-box TUN' } },
  { id: 'public-wifi', label: { zh: '公用网络防火墙', en: 'Public Wi-Fi UAC' } },
  { id: 'sym-nat', label: { zh: '手机 VPN / 对称 NAT', en: 'Mobile VPN / Sym NAT' } },
];

const TUN_BYPASS_LAYERS: readonly TunBypassLayerSpec[] = [
  {
    id: 'uac-firewall',
    code: 'UAC · SCOPED FIREWALL',
    title: {
      zh: '进程限定 UAC 防火墙放行',
      en: 'Scoped java.exe / jcef_helper.exe Rules',
    },
    body: {
      zh: '首次启动仅申请一次 UAC，为当前 java.exe 与内置 jcef_helper.exe 写入 TCP 8080 及带 edge=yes 的 WebRTC UDP 入站放行；绝不改路由表、InterfaceMetric 或 WeakHost。',
      en: 'One-time UAC adds inbound Allow rules exclusively for java.exe & jcef_helper.exe (TCP 8080 QR + WebRTC UDP edge=yes). Never alters OS routing tables, InterfaceMetric, or WeakHost.',
    },
    specPill: 'edge=yes · 0 Routing / Metric Edits',
    activeIn: ['public-wifi', 'tun-proxy'],
  },
  {
    id: 'l1-nic-bind',
    code: 'L1 · CHROMIUM NIC BIND',
    title: {
      zh: 'Chromium Socket 级物理网卡直绑',
      en: 'Physical NIC Socket Binding (JCEF 152)',
    },
    body: {
      zh: 'JCEF 启动注入 WebRTC-BindUsingInterfaceIndex 与 WebRTC-IPv6Default（关闭 mDNS 主机名隐藏），使 libwebrtc (50000-50099/UDP) 直接按物理网卡索引绑定，绕开 TUN 劫持。',
      en: 'Launches JCEF with WebRTC-BindUsingInterfaceIndex/Enabled & WebRTC-IPv6Default/Enabled (mDNS off), binding 50000-50099/UDP ICE sockets straight to physical NICs.',
    },
    specPill: '50000-50099/UDP · Bypass TUN Hijack',
    activeIn: ['tun-proxy'],
  },
  {
    id: 'l2-adapter-filter',
    code: 'L2 · TUN FILTER & UPNP',
    title: {
      zh: '虚拟网卡过滤 + 热点与 IPv6 保留',
      en: 'Fake-IP Filter + Hotspot & IPv6 Preservation',
    },
    body: {
      zh: '过滤 wintun、sing-tun、clash、mihomo、198.18.* Fake-IP、wsl 与 tailscale（保留 Wi-Fi Direct 热点），提取物理 IPv4 与 240e/2408/2409 公网 IPv6 并申请 12s UPnP/PCP 映射。',
      en: 'Drops wintun, sing-tun, clash, mihomo, 198.18.* Fake-IP, wsl & tailscale while keeping Windows Wi-Fi Direct hotspots; maps 50000-50009/UDP via UPnP/NAT-PMP/PCP & ISP IPv6.',
    },
    specPill: '198.18.* Filtered · Wi-Fi Direct Kept',
    activeIn: ['tun-proxy', 'public-wifi'],
  },
  {
    id: 'l3-vdc-drain',
    code: 'L3 · 3.8S ENCRYPTED TUNNEL',
    title: {
      zh: 'VirtualDataChannel 兜底与热切换',
      en: '3.8s Encrypted Tunnel & startDrain Upgrade',
    },
    body: {
      zh: '若对称型 NAT 或手机全局 VPN 在 3.8s 内阻断 UDP，立即切入经 WSS/MQTT 透传的 ECDH AES-256-GCM 隧道，后台持续探测打通后经 startDrain 零丢包热切回原生 UDP。',
      en: 'When symmetric carrier NAT or a mobile VPN blocks UDP past 3.8s, traffic switches to an ECDH AES-256-GCM tunnel over WSS/MQTT while silent probes hot-upgrade back via startDrain.',
    },
    specPill: 'ECDH AES-256-GCM · Zero-Loss startDrain',
    activeIn: ['sym-nat'],
  },
];

const PIPELINE_MOBILE_STAGES: readonly PipelineMobileStage[] = [
  {
    id: 'edge-client',
    code: '01 · EDGE CLIENT',
    title: { zh: 'Bleacher PWA / Pit Client', en: 'Bleacher PWA / Pit Client' },
    detail: 'Vue 3.5 · Workbox 141 assets · IndexedDB local write',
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
      zh: 'Javalin 7.3 + H2 2.6 Flyway V11 + hostEpoch',
      en: 'Javalin 7.3 + H2 2.6 Flyway V11 + hostEpoch',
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
      return 'border-[var(--status-blue-border)] bg-[var(--status-blue-bg)] text-[var(--status-blue-fg)]';
    case 'slate':
      return 'border-[var(--sp-border-strong)] bg-[var(--sp-tint)] text-[var(--foreground)]';
    case 'indigo':
      return 'border-[var(--status-ai-border)] bg-[var(--status-ai-bg)] text-[var(--status-ai-fg)]';
    case 'amber':
      return 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]';
    case 'emerald':
      return 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--signal-live-ink)]';
    case 'zinc':
      return 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)]';
  }
}

export function SyncPipelineSection({ locale, id = 'architecture' }: SyncPipelineSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const { isAnimationActive } = useSliceVisibility(sectionRef);
  const { theme } = usePortalTheme();
  const sandbox = usePortalSandbox();
  const [logIndex, setLogIndex] = useState(0);
  const [rttStep, setRttStep] = useState(0);
  const [tunScenario, setTunScenario] = useState<TunScenarioId>('all');
  const svgBaseId = useId().replace(/:/g, '');
  const isZh = locale === 'zh';
  const isDark = theme === 'dark';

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
            zh: `> 零云端自传模式 · 已封装 ${sandbox.usbFiles.length} 个数据包 (${sandbox.clientMountedEvent ? '客户端已挂载' : '可导出 .event'})`,
            en: `> Zero-Cloud Offline · ${sandbox.usbFiles.length} packet(s) (${sandbox.clientMountedEvent ? 'Client mounted' : 'Export .event'})`,
          }
        : {
            zh: `> 混合链路预览 · ${sandbox.transportMode} · SAS ${sandbox.sasStatus.toUpperCase()} (${sandbox.sasCode})`,
            en: `> Hybrid Relay · ${sandbox.transportMode} · SAS ${sandbox.sasStatus.toUpperCase()} (${sandbox.sasCode})`,
          };

    const usbOrSigLine: LocalizedText = sandbox.lastUsbImportReport
      ? {
          zh: `> P-256 自传审计: 通过 ${sandbox.lastUsbImportReport.acceptedCount} 条 / 拦截 ${sandbox.lastUsbImportReport.droppedRecordIds.length} 条篡改`,
          en: `> Transfer Gate: ${sandbox.lastUsbImportReport.acceptedCount} accepted / ${sandbox.lastUsbImportReport.droppedRecordIds.length} tampered dropped`,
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

  // Theme-adapted SVG diagram tokens
  const svgTokens = isDark
    ? {
        metalFrom: '#16181d',
        metalTo: '#07080b',
        coreFrom: '#1a1d22',
        coreTo: '#090b0f',
        subFrom: '#121418',
        subTo: '#050608',
        pillBg: '#040608',
        pillBorder: 'rgba(255,255,255,0.08)',
        nodeBorder: 'rgba(255,255,255,0.10)',
        coreBorder: 'rgba(255,255,255,0.16)',
        specular: 'rgba(255,255,255,0.16)',
        gridStroke: 'rgba(255,255,255,0.04)',
        wire1: 'rgba(0, 82, 255, 0.44)',
        wire2: 'rgba(0, 82, 255, 0.40)',
        wire3: 'rgba(0, 82, 255, 0.33)',
        textPrimary: '#ecebe7',
        textBody: '#b5b0a6',
        textMuted: '#757168',
        signal: '#00c758',
        portFill: '#07090d',
      }
    : {
        metalFrom: '#ffffff',
        metalTo: '#f1efe9',
        coreFrom: '#ffffff',
        coreTo: '#eae7de',
        subFrom: '#ffffff',
        subTo: '#f4f2ec',
        pillBg: '#f1efe9',
        pillBorder: 'rgba(17,18,20,0.10)',
        nodeBorder: 'rgba(17,18,20,0.13)',
        coreBorder: 'rgba(4,138,62,0.34)',
        specular: 'rgba(255,255,255,0.9)',
        gridStroke: 'rgba(17,18,20,0.06)',
        wire1: 'rgba(0, 82, 255, 0.68)',
        wire2: 'rgba(0, 82, 255, 0.58)',
        wire3: 'rgba(0, 82, 255, 0.48)',
        textPrimary: '#111214',
        textBody: '#322f29',
        textMuted: '#5c5850',
        signal: '#047837',
        portFill: '#ffffff',
      };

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
        <div className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
          <span className="relative inline-flex h-2 w-2" aria-hidden="true">
            <span className="signal-dot-ring absolute inset-0 rounded-full" />
            <span className="signal-dot-core relative h-2 w-2 rounded-full" />
          </span>
          <span className="mono-micro-label text-[var(--signal-live-ink)]">
            CRDT · WEBRTC · QR MESH
          </span>
        </div>

        <h2
          id="architecture-heading"
          className={`mt-3 text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
            isZh ? 'leading-[1.06]' : 'leading-[0.95]'
          }`}
        >
          <span className="block text-[var(--foreground)]">
            {isZh ? '双栈抗断网同步管线。' : 'Dual-stack mesh sync pipeline.'}
          </span>
          <span className="block mt-1.5 heading-metallic-line">
            {isZh ? '断联切机下仍无损合并。' : 'Lossless CRDT recovery across blackouts.'}
          </span>
        </h2>

        <p className="mt-4 max-w-[64ch] text-sm sm:text-base leading-relaxed text-[var(--text-secondary)]">
          {isZh
            ? '主控电脑突发断电黑屏，看台仍在逐轮记分；备机输入 7 位校验邀请码，1.5s 从手机见证重建全场 TinyBase 10 表 CRDT。每条记录附带 ECDSA P-256 签名与二维码公钥指纹钉扎（&hp=），并在 WebRTC、3.8s MQTT 加密隧道与二维码间热切换。'
            : 'When the pit laptop loses power mid-round, bleachers keep logging locally. A backup laptop enters the 7-char checksummed code and rebuilds the 10-table TinyBase CRDT from phone witnesses in 1.5s — guarded by ECDSA P-256 signatures, QR &hp= key pinning, 3.8s encrypted tunneling, and QR fallback.'}
        </p>
      </div>

      {/* Coded UI Slice A — SVG Multi-Node Sync Pipeline */}
      <div className="mt-10 double-bezel">
        <div className="double-bezel-inner surface-machined-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] bg-[var(--secondary)]/90 px-4 sm:px-6 py-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-[var(--muted-foreground)]/50" />
                <span className="h-2 w-2 rounded-full bg-[var(--muted-foreground)]/35" />
                <span className="h-2 w-2 rounded-full bg-[var(--muted-foreground)]/20" />
              </span>
              <span className="mono-micro-label text-[var(--text-secondary)]">
                {isZh ? 'SLICE A · 多节点同步拓扑' : 'SLICE A · MULTI-NODE SYNC PIPELINE'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono text-[var(--text-body)]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2.5 py-1">
                <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                  <span className="signal-dot-ring absolute inset-0 rounded-full" />
                  <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
                </span>
                <span className="text-[var(--signal-live-ink)] font-semibold">LIVE</span>
                <span className="text-[var(--foreground)]">{liveTrackLabel}</span>
                <span className="text-[var(--text-secondary)]">· {activeRecordCount} rec</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sp-border)] bg-[var(--accent)] px-2.5 py-1">
                <span className="text-[var(--foreground)]">prometheus-sync</span>
                <span className="text-[var(--muted-foreground)]">minRTT {activeRtt}</span>
              </span>
              <span className="hidden sm:inline-flex items-center rounded-full border border-[var(--sp-border)] bg-[var(--accent)] px-2.5 py-1 text-[var(--text-secondary)]">
                {sandbox.guideTrack === 'zero-cloud'
                  ? `USB: ${sandbox.usbFiles.length} pkg`
                  : `SAS: ${sandbox.sasStatus.toUpperCase()} · ${sandbox.sasCode}`}
              </span>
            </div>
          </div>

          <div className="ui-bottom-fade bg-[var(--card)]/80">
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
                    <stop offset="0%" stopColor={svgTokens.metalFrom} stopOpacity="0.98" />
                    <stop offset="100%" stopColor={svgTokens.metalTo} stopOpacity="0.98" />
                  </linearGradient>
                  <linearGradient id={`${svgBaseId}-core`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor={svgTokens.coreFrom} stopOpacity="0.99" />
                    <stop offset="100%" stopColor={svgTokens.coreTo} stopOpacity="0.99" />
                  </linearGradient>
                  <linearGradient id={`${svgBaseId}-sub`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={svgTokens.subFrom} stopOpacity="0.96" />
                    <stop offset="100%" stopColor={svgTokens.subTo} stopOpacity="0.98" />
                  </linearGradient>
                </defs>

                {[127, 414, 752, 1052].map((gx) => (
                  <line
                    key={gx}
                    x1={gx}
                    y1={12}
                    x2={gx}
                    y2={358}
                    stroke={svgTokens.gridStroke}
                    strokeWidth="1"
                    strokeDasharray="3 5"
                  />
                ))}

                {/* Connecting dashed wires (rgba(0, 82, 255, ...)) */}
                <g fill="none" strokeLinecap="round">
                  <line
                    x1="234"
                    y1="178"
                    x2="282"
                    y2="178"
                    stroke={svgTokens.wire1}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 546 178 C 580 178, 578 66, 612 66"
                    stroke={svgTokens.wire1}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <line
                    x1="546"
                    y1="178"
                    x2="612"
                    y2="178"
                    stroke={svgTokens.wire1}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 546 178 C 580 178, 578 290, 612 290"
                    stroke={svgTokens.wire3}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 892 66 C 920 66, 916 178, 944 178"
                    stroke={svgTokens.wire1}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <line
                    x1="892"
                    y1="178"
                    x2="944"
                    y2="178"
                    stroke={svgTokens.wire2}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 892 290 C 920 290, 916 178, 944 178"
                    stroke={svgTokens.wire3}
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                </g>

                <circle cx="248" cy="178" r="2.4" fill={svgTokens.signal} className="slice-wire-photon" />
                <circle cx="562" cy="178" r="2.4" fill="#2563eb" className="slice-wire-photon" />
                <circle cx="902" cy="178" r="2.4" fill={svgTokens.signal} className="slice-wire-photon" />

                {/* NODE 1: Bleacher PWA / Pit Client */}
                <g transform="translate(20, 102)">
                  <rect
                    width="214"
                    height="152"
                    rx="11"
                    fill={`url(#${svgBaseId}-metal)`}
                    stroke={svgTokens.nodeBorder}
                    strokeWidth="1"
                  />
                  <line x1="12" y1="1" x2="202" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <text x="16" y="24" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.4">
                    01 · EDGE TERMINAL
                  </text>
                  <text x="16" y="48" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="14" fontWeight="600">
                    Bleacher PWA / Pit Client
                  </text>
                  <text x="16" y="68" fill={svgTokens.textMuted} fontFamily="var(--font-sans)" fontSize="11.5">
                    {isZh ? 'Vue 3.5 · 离线优先写入' : 'Vue 3.5 · Local-first write'}
                  </text>
                  <rect x="16" y="86" width="182" height="24" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="24" y="102" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="10">
                    Workbox · 148 precached
                  </text>
                  <rect x="16" y="116" width="182" height="24" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="24" y="132" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="10">
                    IndexedDB · 5-Step / Pit
                  </text>
                  <circle cx="214" cy="76" r="3.5" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                </g>

                {/* NODE 2: Core Active Node */}
                <g transform="translate(282, 80)">
                  <rect
                    x="-4"
                    y="-4"
                    width="272"
                    height="204"
                    rx="14"
                    fill="none"
                    stroke={svgTokens.signal}
                    strokeOpacity="0.48"
                    strokeWidth="1.25"
                    className="slice-node-ring"
                  />
                  <rect
                    width="264"
                    height="196"
                    rx="11"
                    fill={`url(#${svgBaseId}-core)`}
                    stroke={svgTokens.coreBorder}
                    strokeWidth="1"
                  />
                  <line x1="12" y1="1" x2="252" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <circle cx="20" cy="22" r="4" fill={svgTokens.signal} className="slice-node-breathe" />
                  <text x="32" y="25.5" fill={svgTokens.signal} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.3">
                    ACTIVE CORE · SYNC 0.3.1
                  </text>
                  <text x="16" y="50" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="14.5" fontWeight="600">
                    TinyBase 10-Table CRDT
                  </text>
                  <text x="16" y="70" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="11">
                    + ECDSA P-256 (SP27_REC_V1)
                  </text>
                  <rect x="16" y="86" width="232" height="26" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.signal} strokeOpacity="0.35" />
                  <text x="25" y="103" fill={svgTokens.textPrimary} fontFamily="var(--font-mono)" fontSize="10">
                    3-RTT HLC · performance.now()
                  </text>
                  <rect x="16" y="118" width="232" height="26" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="25" y="135" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="10">
                    64 KiB Dual-Lane · 16 KiB Chunks
                  </text>
                  <rect x="16" y="150" width="232" height="26" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="25" y="167" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="10">
                    {isZh ? '拒绝 >300s 未来时钟偏移包' : 'Reject >300s future HLC skew'}
                  </text>
                  <circle cx="0" cy="98" r="3.5" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                  <circle cx="264" cy="98" r="3.5" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                </g>

                {/* NODE 3A */}
                <g transform="translate(612, 24)">
                  <rect width="280" height="84" rx="10" fill={`url(#${svgBaseId}-sub)`} stroke={svgTokens.nodeBorder} strokeWidth="1" />
                  <line x1="10" y1="1" x2="270" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <text x="14" y="21" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L1 · WEBRTC DIRECT UDP
                  </text>
                  <text x="14" y="43" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    PortMapper 50000-50009/UDP
                  </text>
                  <text x="14" y="64" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="10">
                    UPnP / NAT-PMP / PCP (12s) · NIC Bind
                  </text>
                  <circle cx="0" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                </g>

                {/* NODE 3B */}
                <g transform="translate(612, 136)">
                  <rect width="280" height="84" rx="10" fill={`url(#${svgBaseId}-sub)`} stroke={svgTokens.nodeBorder} strokeWidth="1" />
                  <line x1="10" y1="1" x2="270" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <text x="14" y="21" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L2 · 3.8S ENCRYPTED TUNNEL
                  </text>
                  <text x="14" y="43" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    MQTT WSS + VirtualDataChannel
                  </text>
                  <text x="14" y="64" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="10">
                    emqx -&gt; hivemq · AES-256-GCM · startDrain
                  </text>
                  <circle cx="0" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                </g>

                {/* NODE 3C */}
                <g transform="translate(612, 248)">
                  <rect width="280" height="84" rx="10" fill={`url(#${svgBaseId}-sub)`} stroke={svgTokens.nodeBorder} strokeWidth="1" />
                  <line x1="10" y1="1" x2="270" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <text x="14" y="21" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.2">
                    L3 · ZERO-INTERNET FALLBACK
                  </text>
                  <text x="14" y="43" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="13.5" fontWeight="600">
                    LAN QR (:8080) &amp; USB .event/.info
                  </text>
                  <text x="14" y="64" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="10">
                    WS /ws/signal/{'{room}'} · Air-Gapped
                  </text>
                  <circle cx="0" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                  <circle cx="280" cy="42" r="3" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
                </g>

                {/* NODE 4 */}
                <g transform="translate(944, 88)">
                  <rect width="216" height="180" rx="11" fill={`url(#${svgBaseId}-metal)`} stroke={svgTokens.nodeBorder} strokeWidth="1" />
                  <line x1="12" y1="1" x2="204" y2="1" stroke={svgTokens.specular} strokeWidth="1" />
                  <text x="16" y="24" fill={svgTokens.textMuted} fontFamily="var(--font-mono)" fontSize="9.5" letterSpacing="1.3">
                    04 · HOST PERSISTENCE
                  </text>
                  <text x="16" y="48" fill={svgTokens.textPrimary} fontFamily="var(--font-sans)" fontSize="14" fontWeight="600">
                    Javalin 7.3 + H2 2.6 V11
                  </text>
                  <text x="16" y="68" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="11">
                    + hostEpoch Fencing
                  </text>
                  <rect x="16" y="86" width="184" height="25" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="24" y="102" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="9.8">
                    127.0.0.1 H2 · Flyway V11
                  </text>
                  <rect x="16" y="116" width="184" height="25" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="24" y="132" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="9.8">
                    dirtyRows -&gt; 6 H2 Tables
                  </text>
                  <rect x="16" y="146" width="184" height="25" rx="5" fill={svgTokens.pillBg} stroke={svgTokens.pillBorder} />
                  <text x="24" y="162" fill={svgTokens.textBody} fontFamily="var(--font-mono)" fontSize="9.8">
                    1500ms Probe · Witness Relay
                  </text>
                  <circle cx="0" cy="90" r="3.5" fill={svgTokens.portFill} stroke={svgTokens.wire1} strokeWidth="1.5" />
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
                        ? 'border-[var(--signal-live-border)] bg-[var(--accent)]'
                        : 'border-[var(--sp-border)] bg-[var(--secondary)]/90'
                    } shadow-[inset_0_1px_0_var(--specular-highlight)]`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono-micro-label text-[var(--muted-foreground)]">{stage.code}</span>
                      {stage.active ? (
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-[var(--signal-live-ink)]">
                          <span className="signal-dot-core h-1.5 w-1.5 rounded-full" aria-hidden="true" />
                          <span>3-RTT HLC</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[var(--foreground)]">
                      {pickLocalized(stage.title, locale)}
                    </p>
                    <p className="mt-1 text-xs font-mono text-[var(--text-secondary)] break-words">
                      {stage.detail}
                    </p>
                  </div>
                  {index < PIPELINE_MOBILE_STAGES.length - 1 ? (
                    <div className="ml-5 h-3.5 border-l border-dashed border-[rgba(0,82,255,0.5)]" aria-hidden="true" />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Coded UI Slice B — Non-Invasive TUN Proxy Bypass & Scoped UAC Firewall */}
      <div className="mt-7 double-bezel">
        <div className="double-bezel-inner surface-machined-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] bg-[var(--secondary)]/90 px-4 sm:px-6 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="mono-micro-label text-[var(--text-secondary)]">
                {isZh
                  ? 'SLICE B · 三层无损 TUN 代理绕行与 UAC 放行'
                  : 'SLICE B · NON-INVASIVE TUN BYPASS & UAC'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--signal-live-ink)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)]" aria-hidden="true" />
                <span>{isZh ? '代理软件不断网 · 零路由表修改' : '0 Routing / Metric Edits'}</span>
              </span>
            </div>

            <div
              role="group"
              aria-label={isZh ? '筛选绕行场景' : 'Filter traversal scenario'}
              className="flex flex-wrap items-center gap-1.5"
            >
              {TUN_SCENARIO_FILTERS.map((scenario) => {
                const isSelected = tunScenario === scenario.id;
                return (
                  <button
                    key={scenario.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setTunScenario(scenario.id)}
                    className={`min-h-8 rounded-md border px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                      isSelected
                        ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--signal-live-ink)] font-medium'
                        : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)]'
                    }`}
                  >
                    {pickLocalized(scenario.label, locale)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-[var(--card)]/75 p-4 sm:p-6">
            <p className="text-[13px] sm:text-sm leading-relaxed text-[var(--text-secondary)] max-w-[82ch] m-0 mb-4">
              {isZh
                ? '赛场电脑常遇 Windows「公用网络」拦截入站 UDP 与 Clash / Mihomo / Sing-box 等 TUN 虚拟网卡劫持默认路由（198.18.* Fake-IP）。主机端通过受限 UAC 规则与三层物理网卡直绑机制，在不触动系统路由表与代理软件的前提下完成 WebRTC 打洞与热点扫码。'
                : 'Arena laptops routinely hit two blockers: Windows Public Wi-Fi dropping inbound UDP, and Clash / Mihomo / Sing-box TUN virtual adapters hijacking default routes (198.18.* Fake-IP). ScoutingPro27 pairs scoped UAC rules with three non-invasive bypass layers so P2P hole-punching succeeds without touching your proxy or OS routing table.'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {TUN_BYPASS_LAYERS.map((layer) => {
                const isEngaged =
                  tunScenario === 'all' || layer.activeIn.includes(tunScenario);
                return (
                  <article
                    key={layer.id}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-3 slice-transition-card shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0 ${
                      isEngaged
                        ? tunScenario === 'all'
                          ? 'border-[var(--sp-border-strong)] bg-[var(--secondary)]/90 opacity-100'
                          : 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] opacity-100'
                        : 'border-[var(--sp-border-subtle)] bg-[var(--secondary)]/45 opacity-55'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`mono-micro-label ${
                            tunScenario !== 'all' && isEngaged
                              ? 'text-[var(--signal-live-ink)]'
                              : 'text-[var(--muted-foreground)]'
                          }`}
                        >
                          {layer.code}
                        </span>
                        {tunScenario !== 'all' && isEngaged ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)] shrink-0" aria-hidden="true" />
                        ) : null}
                      </div>
                      <h3 className="mt-2 text-[14.5px] font-medium tracking-[-0.01em] text-[var(--foreground)] m-0">
                        {pickLocalized(layer.title, locale)}
                      </h3>
                      <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)] m-0">
                        {pickLocalized(layer.body, locale)}
                      </p>
                    </div>

                    <div className="rounded-md border border-[var(--sp-border)] bg-[var(--card)]/90 px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--text-body)] break-words leading-snug">
                      {layer.specPill}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Coded UI Slice C — Match Cycle & Audit Gantt w/ SVG Bezier Curve */}
      <div className="mt-7 double-bezel">
        <div className="double-bezel-inner surface-machined-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] bg-[var(--secondary)]/90 px-4 sm:px-6 py-3">
            <div className="flex items-center gap-3">
              <span className="mono-micro-label text-[var(--text-secondary)]">
                {isZh ? 'SLICE C · 赛事周期与审计甘特切片' : 'SLICE C · MATCH CYCLE & AUDIT GANTT'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
              <span className="rounded border border-[var(--sp-border)] bg-[var(--accent)] px-2 py-0.5 text-[var(--foreground)]">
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
              className="border-b lg:border-b-0 lg:border-r border-[var(--sp-border)] bg-[var(--secondary)]/85 p-4 flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between rounded-md border border-[var(--sp-border)] bg-[var(--sp-tint)] px-3 py-2 text-xs text-[var(--foreground)]">
                  <span className="font-medium">Inbox · Audit</span>
                  <span className="rounded bg-[var(--sp-tint-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-body)]">
                    {Math.max(sandbox.discrepancies.length, 5)}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-md px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <span>My Scouts</span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">8 active</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-3 py-2 text-xs text-[var(--foreground)]">
                  <span className="inline-flex items-center gap-2">
                    <span className="relative inline-flex h-2 w-2" aria-hidden="true">
                      <span className="signal-dot-ring absolute inset-0 rounded-full" />
                      <span className="signal-dot-core relative h-2 w-2 rounded-full" />
                    </span>
                    <span className="font-medium">Live Pulse</span>
                  </span>
                  <span className="mono-micro-label text-[var(--signal-live-ink)]">2.8S</span>
                </div>
              </div>

              {/* Rotating Telemetry Log Stream */}
              <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--card)] p-3">
                <div className="flex items-center justify-between">
                  <span className="mono-micro-label text-[var(--muted-foreground)]">TELEMETRY LOG</span>
                  <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
                    {visibleLogs[0]?.time}
                  </span>
                </div>
                <div className="mt-2.5 space-y-2 min-h-[104px]" aria-live="polite">
                  {visibleLogs.map((entry, idx) => (
                    <p
                      key={`${entry.id}-${idx === 0 ? logIndex : 'static'}`}
                      className={`font-mono text-[11px] leading-[1.35] break-words ${
                        idx === 0 ? 'slice-log-enter text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'
                      }`}
                    >
                      {pickLocalized(entry.line, locale)}
                    </p>
                  ))}
                </div>
              </div>
            </aside>

            {/* Right Gantt Area */}
            <div className="bg-[var(--card)]/75">
              {/* Desktop (>=1024px) Full Live Gantt w/ SVG Dashed Grid + Curved SVG Bezier */}
              <div className="hidden lg:block ui-bottom-fade px-5 pt-4 pb-6">
                <div className="slice-grid-columns-7 border-b border-[var(--sp-border)] pb-2.5">
                  {GANTT_COLUMNS.map((col) => (
                    <div
                      key={col}
                      className="text-center font-mono text-[10px] tracking-[0.14em] text-[var(--muted-foreground)]"
                    >
                      {col}
                    </div>
                  ))}
                </div>

                <div className="relative h-[310px]">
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
                        stroke={svgTokens.gridStroke}
                        strokeWidth="1"
                        strokeDasharray="3 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </svg>

                  <svg
                    viewBox="0 0 1000 310"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full z-10"
                    aria-hidden="true"
                  >
                    <path
                      d="M 520 69 C 585 69, 325 115, 380 115"
                      fill="none"
                      stroke={svgTokens.wire1}
                      strokeWidth="1.6"
                      vectorEffect="non-scaling-stroke"
                    />
                    <path
                      d="M 780 115 C 845 115, 485 161, 540 161"
                      fill="none"
                      stroke={svgTokens.signal}
                      strokeOpacity="0.65"
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                      vectorEffect="non-scaling-stroke"
                    />
                    <path
                      d="M 440 207 C 485 207, 355 253, 400 253"
                      fill="none"
                      stroke={isDark ? 'rgba(236, 235, 231, 0.28)' : 'rgba(17, 18, 20, 0.30)'}
                      strokeWidth="1.25"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#2563eb] bg-[var(--card)]"
                    style={{ left: '52%', top: '69px' }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--signal-live)] bg-[var(--card)]"
                    style={{ left: '38%', top: '115px' }}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-amber-500 bg-[var(--card)]"
                    style={{ left: '54%', top: '161px' }}
                  />

                  <div className="relative z-10">
                    {GANTT_TASKS.map((task) => (
                      <div key={task.id} className="relative h-[46px] border-b border-[var(--sp-border-subtle)]">
                        <div
                          aria-hidden="true"
                          className="slice-trail-fade absolute top-1/2 -translate-y-1/2 border-t border-dashed border-[var(--sp-border-strong)]"
                          style={{
                            left: `${task.leftPct + task.widthPct}%`,
                            width: `${task.trailPct}%`,
                          }}
                        />

                        <div
                          className={`absolute top-1/2 -translate-y-1/2 h-[30px] rounded-md border px-2.5 flex items-center justify-between gap-2 shadow-[inset_0_1px_0_var(--specular-highlight)] slice-transition-card ${toneClasses(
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
                          <span className="shrink-0 font-mono text-[10px] opacity-85">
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
                    className={`rounded-lg border px-3 py-2.5 shadow-[inset_0_1px_0_var(--specular-highlight)] ${toneClasses(
                      task.tone,
                    )}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{pickLocalized(task.label, locale)}</span>
                      <span className="font-mono text-[10.5px] opacity-85">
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
