import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Edit3,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import QRCode from 'qrcode';
import { CopyCommandButton } from '@/components/guide/CopyCommandButton';
import { InteractiveMatchScorer } from '@/components/guide/InteractiveMatchScorer';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface HybridOnlineGuideProps {
  readonly locale: PortalLocale;
}

type HybridStep = 1 | 2 | 3 | 4;

/**
 * Guide B — Hybrid Relay + AI Live Online Scoring & Full Subsystem Tour.
 * Grounded in USER_GUIDE Ch 2-16 & PIT_HUB_GUIDE §1-8.
 */
export function HybridOnlineGuide({ locale }: HybridOnlineGuideProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();
  const [step, setStep] = useState<HybridStep>(1);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [scorerPresetMatch, setScorerPresetMatch] = useState<{
    matchNum: number;
    teamNum: number;
    color: 'red' | 'blue';
  }>({ matchNum: 6, teamNum: 27570, color: 'red' });

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(sandbox.qrPairingUrl, {
      width: 176,
      margin: 1,
      color: {
        dark: '#ecebe7',
        light: '#020204',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [sandbox.qrPairingUrl]);

  const topTeamNumber = sandbox.rankings[0]?.teamNumber ?? 27570;
  const topAdvancing = sandbox.advancementMap.get(topTeamNumber) ?? sandbox.advancementDetails[0];
  const topOdds = sandbox.playoffSummary?.allianceOdds[0];
  const recBattery = sandbox.batteryRecommendation.battery;
  const activeEfficiencyPct = sandbox.schedulePrediction.activeStats?.efficiencyPct;

  const stepsMeta = [
    {
      num: 1 as const,
      title: isZh ? '1 · FTC 同步 + QR + 4位SAS' : '1 · FTC API + QR + 4-Digit SAS',
      done: sandbox.ftcSynced && sandbox.sasStatus === 'verified',
    },
    {
      num: 2 as const,
      title: isZh ? '2 · 在线实时录入 & CRDT' : '2 · Live Scoring & CRDT Push',
      done: sandbox.records.some((r) => r.id.startsWith('rec-live-')),
    },
    {
      num: 3 as const,
      title: isZh ? '3 · Top 5 差额对账 & 改单' : '3 · Discrepancy Audit & Edit',
      done: sandbox.discrepancies.every((d) => !d.hasWarning),
    },
    {
      num: 4 as const,
      title: isZh ? '4 · 全功能工作台闭环' : '4 · Full Subsystem Loop',
      done: sandbox.turboReceipts.length > 0,
    },
  ];

  const transportLabel = (() => {
    switch (sandbox.transportMode) {
      case 'ipv6_p2p':
        return isZh ? 'IPv6 直连 (<50ms)' : 'IPv6 Direct (<50ms)';
      case 'lan_direct':
        return isZh ? '局域网直连 (<15ms)' : 'LAN Direct (<15ms)';
      case 'ecdh_wss_3_8s':
        return isZh ? 'ECDH 加密通道 (3.8s)' : 'ECDH Tunnel (TLS)';
      default:
        return isZh ? '待 SAS 握手确认' : 'Awaiting SAS Handshake';
    }
  })();

  const handleAlignRecord = async (recordId: string, currentEndgame: number, signedDiff: number) => {
    // Adjust the dominant scout record so scouted total aligns cleanly with Official Net score
    const nextEndgame = Math.max(0, currentEndgame - signedDiff);
    await sandbox.updateMatchRecord(recordId, {
      endgameScore: nextEndgame,
      notes: isZh
        ? '经 History -> Edit 核对修正共享花朵计分误差'
        : 'Corrected shared Flower/Garden variance via History -> Edit',
    });
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Top 4-Step Progress Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-white/[0.09] bg-[#040608] p-3.5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 flex-1">
          {stepsMeta.map((s) => {
            const isCurrent = step === s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => setStep(s.num)}
                className={`guide-tab-btn text-left rounded-lg border px-3 py-2 min-h-10 cursor-pointer ${
                  isCurrent
                    ? 'border-white/25 bg-[#ecebe7] text-[#000101]'
                    : s.done
                      ? 'border-[#00c758]/40 bg-[#00c758]/10 text-[#ecebe7]'
                      : 'border-white/[0.08] bg-[#020204] text-[#9e998e] hover:text-[#ecebe7]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-xs font-medium">
                  <span className="truncate">{s.title}</span>
                  {s.done && !isCurrent ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#00c758] shrink-0" aria-hidden="true" />
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Transport Pill */}
        <div className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#020204] px-3 py-2 shrink-0">
          <span
            className={`h-2 w-2 rounded-full ${
              sandbox.sasStatus === 'verified' ? 'bg-[#00c758]' : 'bg-amber-400'
            }`}
            aria-hidden="true"
          />
          <span className="font-mono text-[11px] text-[#ecebe7]">{transportLabel}</span>
        </div>
      </div>

      {/* Active Step Body */}
      <div key={`hybrid-step-${step}`} className="guide-panel-transition space-y-5">
        {step === 1 ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* FTC Official Sync + QR Network Mode */}
            <div className="lg:col-span-7 rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="mono-micro-label text-[#757168]">
                    STEP 1A · {isZh ? '绑定 FTC 官方赛事与扫码频道' : 'FTC EVENTS API V2.0 + MOBILE QR'}
                  </div>
                  <h4 className="mt-1 text-base font-medium text-[#ecebe7] m-0">
                    {isZh ? '官方赛程同步 & 公网/局域网双模 QR' : 'Official Feed Sync & Public Cloud / Arena LAN QR'}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => sandbox.bindFtcOfficialFeed()}
                  className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-[#00c758]/50 bg-[#00c758]/12 font-mono text-xs text-[#ecebe7] hover:bg-[#00c758]/20 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
                  <span>{isZh ? '绑定并同步官方数据' : 'Bind & Sync Official Data'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-xs">
                <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3">
                  <div className="mono-micro-label text-[#757168]">SEASON · CODE</div>
                  <div className="mt-1 text-[#ecebe7]">
                    {sandbox.event.ftcYear} · {sandbox.event.ftcEventCode}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3">
                  <div className="mono-micro-label text-[#757168]">INVITE CODE</div>
                  <div className="mt-1 text-[#00c758] font-semibold">{sandbox.event.inviteCode}</div>
                </div>
                <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3">
                  <div className="mono-micro-label text-[#757168]">OFFICIAL MATCHES</div>
                  <div className="mt-1 text-[#ecebe7]">
                    {sandbox.officialMatches.length} {isZh ? '场已挂载' : 'synced'}
                  </div>
                </div>
              </div>

              {/* Public Cloud vs Arena LAN Switcher + Real QR Code */}
              <div className="rounded-xl border border-white/[0.08] bg-[#040608] p-4 flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="shrink-0 rounded-lg border border-white/[0.12] bg-[#020204] p-2">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={
                        isZh
                          ? `ScoutingPro27 ${sandbox.qrNetworkMode} 扫码入场二维码`
                          : `ScoutingPro27 ${sandbox.qrNetworkMode} pairing QR code`
                      }
                      width={136}
                      height={136}
                      className="block h-[136px] w-[136px]"
                    />
                  ) : (
                    <div className="flex h-[136px] w-[136px] items-center justify-center text-[#757168]">
                      <QrCode className="h-10 w-10" aria-hidden="true" />
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-3">
                  <div className="inline-flex rounded-lg border border-white/[0.1] bg-[#020204] p-1">
                    <button
                      type="button"
                      aria-pressed={sandbox.qrNetworkMode === 'cloud'}
                      onClick={() => sandbox.setQrNetworkMode('cloud')}
                      className={`guide-tab-btn inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md text-xs font-medium cursor-pointer ${
                        sandbox.qrNetworkMode === 'cloud'
                          ? 'bg-[#ecebe7] text-[#000101]'
                          : 'text-[#8e897f] hover:text-[#ecebe7]'
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isZh ? '公网云端 (MQTT WSS)' : 'Public Cloud'}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={sandbox.qrNetworkMode === 'lan'}
                      onClick={() => sandbox.setQrNetworkMode('lan')}
                      className={`guide-tab-btn inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md text-xs font-medium cursor-pointer ${
                        sandbox.qrNetworkMode === 'lan'
                          ? 'bg-[#ecebe7] text-[#000101]'
                          : 'text-[#8e897f] hover:text-[#ecebe7]'
                      }`}
                    >
                      <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isZh ? '赛场内网 / 热点' : 'Arena LAN / Hotspot'}</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 min-w-0">
                    <code className="min-w-0 flex-1 font-mono text-[11px] text-[#b5b0a6] overflow-x-auto whitespace-nowrap">
                      {sandbox.qrPairingUrl}
                    </code>
                    <CopyCommandButton value={sandbox.qrPairingUrl} locale={locale} compact />
                  </div>
                </div>
              </div>
            </div>

            {/* 4-Digit SAS Security Gate */}
            <div className="lg:col-span-5 rounded-xl border border-white/[0.1] bg-[#020204] p-5 flex flex-col justify-between gap-4 min-w-0">
              <div className="space-y-3">
                <div className="mono-micro-label text-[#757168]">
                  STEP 1B · {isZh ? '端到端安全核验 (SAS 60s 门禁)' : 'SECURITY VERIFICATION (4-DIGIT SAS)'}
                </div>
                <h4 className="text-base font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? 'ECDH P-256 密钥交换与 4 位防中间人校验码'
                    : 'ECDH P-256 Key Exchange + 4-Digit Anti-MITM Gate'}
                </h4>
                <p className="text-xs leading-relaxed text-[#9e998e] m-0">
                  {isZh
                    ? '通过信令加入时，业务数据流在核对 4 位 SAS 一致前保持阻塞；确认后自动写入 TOFU 信任库并升级为 IPv6 / 局域网直连。'
                    : 'Business CRDT sync stays paused until Host & Scout confirm matching 4-digit SAS codes within the 60s window, writing to IndexedDB TOFU store.'}
                </p>

                <div className="rounded-xl border border-white/[0.09] bg-[#040608] p-4 text-center space-y-2">
                  <div className="mono-micro-label text-[#757168]">
                    {sandbox.sasStatus === 'pending'
                      ? isZh
                        ? `SAS 校验倒计时 · ${sandbox.sasRemainingSec}s`
                        : `SAS COUNTDOWN · ${sandbox.sasRemainingSec}s`
                      : sandbox.sasStatus === 'verified'
                        ? isZh
                          ? '已通过 TOFU 信任校验'
                          : 'TOFU PEER TRUSTED'
                        : isZh
                          ? '等待发起 WebRTC 握手'
                          : 'READY TO PAIR'}
                  </div>

                  <div className="font-mono text-3xl tracking-[0.28em] font-semibold text-[#ecebe7]">
                    {sandbox.sasStatus === 'idle' ? '----' : sandbox.sasCode}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => sandbox.startSasHandshake()}
                  className="guide-action-btn flex-1 min-h-10 px-3 py-2 rounded-lg border border-white/20 bg-[#040608] text-xs font-medium text-[#ecebe7] hover:border-white/35 cursor-pointer"
                >
                  {isZh ? '发起 WebRTC + SAS 握手' : 'Start WebRTC + SAS'}
                </button>

                <button
                  type="button"
                  disabled={sandbox.sasStatus !== 'pending'}
                  onClick={() => sandbox.confirmSasMatch()}
                  className={`guide-action-btn flex-1 min-h-10 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                    sandbox.sasStatus === 'pending'
                      ? 'border-[#00c758]/60 bg-[#00c758] text-[#000101] hover:brightness-105'
                      : 'border-white/[0.08] bg-[#040608] text-[#757168] cursor-not-allowed'
                  }`}
                >
                  {isZh ? '确认一致（允许接入）' : 'Confirm Match (Allow Access)'}
                </button>
              </div>

              {sandbox.sasStatus === 'verified' ? (
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="guide-action-btn inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-white/25 bg-[#ecebe7] text-xs font-semibold text-[#000101] cursor-pointer"
                >
                  <span>{isZh ? '下一步：看台在线计分与秒同步' : 'Next: Live Match Scoring'}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/[0.09] bg-[#040608] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="text-xs text-[#b5b0a6]">
                {isZh
                  ? '点击排班横幅快速切换演练场次（Q6 待打比赛 vs Q4 存在误差待对账场次）：'
                  : 'Quick-load assigned schedule banner (upcoming Q6 vs Q4 discrepancy drill):'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setScorerPresetMatch({ matchNum: 6, teamNum: 27570, color: 'red' })}
                  className={`guide-tab-btn min-h-8 px-3 rounded-md border font-mono text-xs cursor-pointer ${
                    scorerPresetMatch.matchNum === 6
                      ? 'border-[#00c758]/50 bg-[#00c758]/15 text-[#ecebe7]'
                      : 'border-white/[0.1] bg-[#020204] text-[#9e998e]'
                  }`}
                >
                  Q6 · Red #27570
                </button>
                <button
                  type="button"
                  onClick={() => setScorerPresetMatch({ matchNum: 4, teamNum: 27570, color: 'red' })}
                  className={`guide-tab-btn min-h-8 px-3 rounded-md border font-mono text-xs cursor-pointer ${
                    scorerPresetMatch.matchNum === 4
                      ? 'border-[#00c758]/50 bg-[#00c758]/15 text-[#ecebe7]'
                      : 'border-white/[0.1] bg-[#020204] text-[#9e998e]'
                  }`}
                >
                  Q4 · Red #27570
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-3 rounded-md border border-white/25 bg-[#ecebe7] font-mono text-xs font-medium text-[#000101] cursor-pointer"
                >
                  <span>{isZh ? '去对账 (Step 3)' : 'Audit Discrepancies'}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <InteractiveMatchScorer
              locale={locale}
              modeLabel={`HYBRID P2P · ${transportLabel.toUpperCase()}`}
              defaultMatchNumber={scorerPresetMatch.matchNum}
              defaultTeamNumber={scorerPresetMatch.teamNum}
              defaultAllianceColor={scorerPresetMatch.color}
              showScheduleBanner={false}
            />
          </div>
        ) : null}

        {step === 3 ? (
          <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
              <div>
                <div className="mono-micro-label text-[#757168]">
                  STEP 3 · {isZh ? '官方比分差额前 5 场审计与 HISTORY -> EDIT 改单' : 'TOP 5 DISCREPANCIES & HISTORY -> EDIT'}
                </div>
                <h4 className="mt-1 text-lg font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '实时运行 calculateMatchDiscrepancies() 对账并一键修正共享区误差'
                    : 'Live Official Net Score Reconciliation & Inline Record Correction'}
                </h4>
              </div>

              <button
                type="button"
                onClick={() => setStep(4)}
                className="guide-action-btn inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-white/25 bg-[#ecebe7] text-xs font-semibold text-[#000101] shrink-0 cursor-pointer"
              >
                <span>{isZh ? '下一步：全功能决策闭环' : 'Next: Subsystem Loop'}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3">
              {sandbox.discrepancies.map((item) => {
                const dominantAlliance =
                  (item.red?.diff ?? 0) >= (item.blue?.diff ?? 0) ? item.red : item.blue;
                const matchRecs = sandbox.records.filter(
                  (r) =>
                    !r.isDeleted &&
                    r.matchNumber === item.matchNumber &&
                    dominantAlliance?.scouts.some((s) => s.teamNumber === r.teamNumber),
                );
                const firstRec = matchRecs[0];

                return (
                  <div
                    key={`${item.tournamentLevel ?? 'Q'}-${item.matchNumber}`}
                    className={`rounded-xl border p-4 space-y-3 ${
                      item.hasWarning
                        ? 'border-amber-400/45 bg-amber-400/[0.05]'
                        : 'border-white/[0.08] bg-[#040608]'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#ecebe7] rounded border border-white/15 bg-[#020204] px-2 py-0.5">
                          Q{item.matchNumber}
                        </span>
                        {item.isTop5 ? (
                          <span className="mono-micro-label text-amber-300">
                            TOP {item.rank} DIFF
                          </span>
                        ) : null}
                        {item.hasWarning ? (
                          <span className="inline-flex items-center gap-1 text-xs font-mono text-amber-200">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>±{item.maxDiff} pts</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-mono text-[#00c758]">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>±{item.maxDiff} pts</span>
                          </span>
                        )}
                      </div>

                      {firstRec && dominantAlliance && dominantAlliance.signedDiff !== 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleAlignRecord(
                              firstRec.id,
                              firstRec.endgameScore,
                              dominantAlliance.signedDiff,
                            )
                          }
                          className="guide-action-btn inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-md border border-[#00c758]/50 bg-[#00c758]/15 font-mono text-[11px] text-[#ecebe7] hover:bg-[#00c758]/25 cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
                          <span>
                            {isZh
                              ? `修正 #${firstRec.teamNumber} (${dominantAlliance.signedDiff > 0 ? `-${dominantAlliance.signedDiff}` : `+${Math.abs(dominantAlliance.signedDiff)}`} 分)`
                              : `History -> Edit #${firstRec.teamNumber} (${dominantAlliance.signedDiff > 0 ? `-${dominantAlliance.signedDiff}` : `+${Math.abs(dominantAlliance.signedDiff)}`} pts)`}
                          </span>
                        </button>
                      ) : null}
                    </div>

                    <div className="text-xs text-[#b5b0a6]">{item.summaryMessage}</div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="mono-micro-label text-[#00c758]">
                  STEP 4 · {isZh ? '全模块实时联动工作台（数据直接共享）' : 'LIVE SUBSYSTEM DECISION WORKBENCH'}
                </div>
                <h4 className="mt-1 text-lg font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '以上全部录入与修改已实时驱动下方/上方 5 大专业模块'
                    : 'Every match, USB merge & edit updates all 5 live engines below'}
                </h4>
              </div>
              <a
                href="#capabilities"
                className="guide-tab-btn inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-xs font-semibold text-[#000101] no-underline shrink-0"
              >
                <span>{isZh ? '打开 5 大实战工作台' : 'Open Subsystem Workbench'}</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3.5">
                <div className="mono-micro-label text-[#757168]">RANKINGS · RULE A215</div>
                <div className="mt-1.5 text-sm font-medium text-[#ecebe7]">
                  #{topTeamNumber} · {topAdvancing?.totalAdvancementPoints ?? '--'} Adv. Pts
                </div>
                <div className="mt-1 text-xs text-[#9e998e]">
                  {sandbox.rankings.length} {isZh ? '支队伍实时排序 + AST 公式' : 'teams live-ranked + Formula AST'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3.5">
                <div className="mono-micro-label text-[#757168]">PLAYOFF MONTE CARLO</div>
                <div className="mt-1.5 text-sm font-medium text-[#ecebe7]">
                  Alliance 1: {topOdds ? `${(topOdds.titleProb * 100).toFixed(1)}% Title` : 'Computing...'}
                </div>
                <div className="mt-1 text-xs text-[#9e998e]">
                  {sandbox.playoffSummary
                    ? `${sandbox.playoffSummary.iterations.toLocaleString()} Web Worker iters`
                    : 'Off-thread bracket simulation'}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#040608] p-3.5">
                <div className="mono-micro-label text-[#757168]">PIT HUB · CAD & BATTERY LAB</div>
                <div className="mt-1.5 text-sm font-medium text-[#ecebe7]">
                  {recBattery ? `${recBattery.label}` : '--'} · {activeEfficiencyPct ?? '--'}% Eff.
                </div>
                <div className="mt-1 text-xs text-[#9e998e]">
                  <ShieldCheck className="inline h-3.5 w-3.5 text-[#00c758] mr-1" aria-hidden="true" />
                  {isZh ? 'Three.js 运动学 + 5 大防虚电模型' : 'Three.js kinematics + False-Charge triage'}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
