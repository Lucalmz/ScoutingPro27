import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  HardDrive,
  Laptop,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
  Wrench,
} from 'lucide-react';
import { CHASSIS_SIZE_PRESETS } from '@sp27/constants/pitScoutPresets';
import { InteractiveMatchScorer } from '@/components/guide/InteractiveMatchScorer';
import { VirtualUsbDrawer } from '@/components/guide/VirtualUsbDrawer';
import { usePortalSandbox, type SandboxDeviceRole } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface VirtualUsbGuideProps {
  readonly locale: PortalLocale;
}

type UsbStep = 1 | 2 | 3 | 4;

/**
 * Guide A — Zero-Cloud Offline Walkthrough via Virtual USB Drive (.event / .info).
 * Grounded in USER_GUIDE Ch 1, 3-6, 8, 15, and 17.
 */
export function VirtualUsbGuide({ locale }: VirtualUsbGuideProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();
  const [step, setStep] = useState<UsbStep>(1);
  const [pitTeam, setPitTeam] = useState<number>(27570);

  const eventFile = sandbox.usbFiles.find((f) => f.kind === 'EVENT');
  const clientInfoFile = sandbox.usbFiles.find((f) => f.kind === 'CLIENT_INFO');
  const hostBroadcastFile = sandbox.usbFiles.find((f) => f.kind === 'HOST_BROADCAST_INFO');
  const selectedPit = sandbox.pitRecords.find((p) => p.teamNumber === pitTeam);

  const stepsMeta = [
    {
      num: 1 as const,
      title: isZh ? '1 · 主机导出 .event' : '1 · Host Export .event',
      done: Boolean(eventFile),
    },
    {
      num: 2 as const,
      title: isZh ? '2 · 从机挂载 .event' : '2 · Scout Mount .event',
      done: sandbox.clientMountedEvent,
    },
    {
      num: 3 as const,
      title: isZh ? '3 · 离线打分导出 .info' : '3 · Score & Export .info',
      done: Boolean(clientInfoFile),
    },
    {
      num: 4 as const,
      title: isZh ? '4 · 主机核验防篡改合流' : '4 · Host Verify & Merge',
      done: Boolean(sandbox.lastUsbImportReport && !sandbox.lastUsbImportReport.hadSecurityRejects),
    },
  ];

  const handleSelectRole = (role: SandboxDeviceRole) => {
    sandbox.setActiveDeviceRole(role);
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Top Stepper & Device Role Viewport Switcher */}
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

        <div
          role="group"
          aria-label={isZh ? '当前模拟设备视角' : 'Simulated device perspective'}
          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#020204] p-1 shrink-0"
        >
          {(
            [
              { id: 'host', icon: Laptop, labelZh: '主机电脑', labelEn: 'Host' },
              { id: 'scout', icon: Smartphone, labelZh: '侦察手机', labelEn: 'Scout' },
              { id: 'pit', icon: Wrench, labelZh: 'Pit 平板', labelEn: 'Pit' },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = sandbox.activeDeviceRole === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectRole(item.id)}
                className={`guide-tab-btn inline-flex items-center gap-1.5 min-h-8 px-2.5 rounded-md text-[11px] font-mono cursor-pointer ${
                  active
                    ? 'bg-[#ecebe7] text-[#000101]'
                    : 'text-[#8e897f] hover:text-[#ecebe7]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isZh ? item.labelZh : item.labelEn}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Step Panel */}
      <div key={`usb-step-${step}`} className="guide-panel-transition space-y-5">
        {step === 1 ? (
          <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="mono-micro-label text-[#757168]">
                  STEP 1 · {isZh ? '领队主机离线建房并导出 .event' : 'HOST OFFLINE SETUP & .EVENT EXPORT'}
                </div>
                <h4 className="mt-1.5 text-lg font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '1. 导出赛事配置包 (.event) 到虚拟 U 盘'
                    : '1. Export Event Package (.event) to Virtual USB'}
                </h4>
                <p className="mt-1.5 text-sm text-[#9e998e] max-w-[66ch] m-0">
                  {isZh
                    ? `主机已生成不可变 6 位房间码 ${sandbox.event.inviteCode} 与 ${sandbox.schedules.length} 场赛程。点击下方按钮调用真实的 createEventPackage() 将配置包写入虚拟 U 盘。`
                    : `Host minted immutable inviteCode ${sandbox.event.inviteCode} with ${sandbox.schedules.length} scheduled matches. Export the real SCOUTING_PRO_27_EVENT package onto the Virtual USB Drive.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    sandbox.setActiveDeviceRole('host');
                    await sandbox.exportEventToUsb(false);
                  }}
                  className="guide-action-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-[#000101] text-xs sm:text-sm font-semibold hover:brightness-105 cursor-pointer"
                >
                  <HardDrive className="h-4 w-4" aria-hidden="true" />
                  <span>{isZh ? '导出赛事配置 (.event)' : 'Export Event Config (.event)'}</span>
                </button>

                {eventFile ? (
                  <button
                    type="button"
                    onClick={() => {
                      sandbox.setActiveDeviceRole('scout');
                      setStep(2);
                    }}
                    className="guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-4 py-2.5 rounded-lg border border-white/25 bg-[#040608] text-xs font-medium text-[#ecebe7] hover:border-white/40 cursor-pointer"
                  >
                    <span>{isZh ? '下一步：切换侦察员导入' : 'Next: Mount on Scout'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="mono-micro-label text-[#757168]">
                  STEP 2 · {isZh ? '看台/Pit 零网络设备读取 U 盘 .event' : 'OFFLINE SCOUT / PIT MOUNTS .EVENT'}
                </div>
                <h4 className="mt-1.5 text-lg font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '2. 侦察员设备在无网状态下挂载赛事包'
                    : '2. Mount Event Config (.event) on Offline Client'}
                </h4>
                <p className="mt-1.5 text-sm text-[#9e998e] max-w-[66ch] m-0">
                  {isZh
                    ? '在完全没有 Wi-Fi 的场馆，看台手机或 Pit 平板通过 parseEventPackage() 解析 U 盘中的 .event 文件，即刻同步官方队伍、赛程与指派任务。'
                    : 'Without Wi-Fi or cellular signal, the bleacher phone or pit tablet parses the .event package via parseEventPackage() to load teams, schedule, and assignments.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={!eventFile}
                  onClick={() => {
                    sandbox.mountEventFromUsb(eventFile?.id);
                  }}
                  className={`guide-action-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-lg border text-xs sm:text-sm font-semibold cursor-pointer ${
                    eventFile
                      ? 'border-[#00c758]/60 bg-[#00c758] text-[#000101] hover:brightness-105'
                      : 'border-white/[0.08] bg-[#040608] text-[#757168] cursor-not-allowed'
                  }`}
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{isZh ? '从 U 盘导入赛事 (.event)' : 'Import Event (.event)'}</span>
                </button>

                {sandbox.clientMountedEvent ? (
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-4 py-2.5 rounded-lg border border-white/25 bg-[#040608] text-xs font-medium text-[#ecebe7] hover:border-white/40 cursor-pointer"
                  >
                    <span>{isZh ? '下一步：离线计分与签名' : 'Next: Score & Sign'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            {!eventFile ? (
              <div className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
                {isZh
                  ? '请先回到 Step 1 导出 .event 文件，再在此步挂载。'
                  : 'Please export the .event file in Step 1 before mounting here.'}
              </div>
            ) : sandbox.clientMountedEvent ? (
              <div className="flex items-center gap-2 rounded-lg border border-[#00c758]/40 bg-[#00c758]/10 px-3.5 py-2.5 text-xs text-[#ecebe7]">
                <CheckCircle2 className="h-4 w-4 text-[#00c758] shrink-0" aria-hidden="true" />
                <span>
                  {isZh
                    ? `已成功挂载 ${sandbox.event.name} (${sandbox.schedules.length} 场比赛) — 当前视角已切换为 ${sandbox.activeDeviceRole.toUpperCase()} 离线设备`
                    : `Mounted ${sandbox.event.name} (${sandbox.schedules.length} matches) on offline ${sandbox.activeDeviceRole.toUpperCase()} client.`}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-4">
            <InteractiveMatchScorer
              locale={locale}
              modeLabel={isZh ? '零云端纯离线 · ECDSA P-256 写时签名' : 'ZERO-CLOUD OFFLINE · ECDSA P-256 SIGN'}
              defaultMatchNumber={6}
              defaultTeamNumber={27570}
            />

            {/* Optional Pit Spec Quick-Edit Card */}
            <div className="rounded-xl border border-white/[0.09] bg-[#040608] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="mono-micro-label text-[#757168]">
                  {isZh ? '可选 · 展位侦察抽屉快速更新 (PIT RECORD)' : 'OPTIONAL · PIT SCOUT SPEC UPDATE'}
                </div>
                <div className="text-xs text-[#b5b0a6]">
                  {isZh
                    ? '同时演练 Pit 体重、车体尺寸与 G418 机构记录（合并后将联动 Brag Index 与 Rankings）'
                    : 'Adjust Pit weight, footprint, or G418 mechanism — merges cleanly at cell level.'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={isZh ? '选择 Pit 队伍' : 'Select Pit team'}
                  value={pitTeam}
                  onChange={(e) => setPitTeam(Number(e.target.value))}
                  className="min-h-9 rounded-lg border border-white/[0.12] bg-[#020204] px-2.5 text-xs font-mono text-[#ecebe7]"
                >
                  {sandbox.pitRecords.map((p) => (
                    <option key={p.teamNumber} value={p.teamNumber}>
                      #{p.teamNumber} · {p.weightLbs} lbs
                    </option>
                  ))}
                </select>

                {selectedPit ? (
                  <>
                    <select
                      aria-label={isZh ? '底盘占地尺寸' : 'Chassis footprint'}
                      value={selectedPit.chassisSize ?? 'standard_mid'}
                      onChange={(e) =>
                        sandbox.upsertPitRecord(pitTeam, { chassisSize: e.target.value })
                      }
                      className="min-h-9 rounded-lg border border-white/[0.12] bg-[#020204] px-2.5 text-xs text-[#ecebe7]"
                    >
                      {CHASSIS_SIZE_PRESETS.map((c) => (
                        <option key={c.key} value={c.key}>
                          {isZh ? c.zh : c.en}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() =>
                        sandbox.upsertPitRecord(pitTeam, {
                          hasDescoreMech: !selectedPit.hasDescoreMech,
                        })
                      }
                      className={`guide-tab-btn min-h-9 px-3 rounded-lg border text-xs font-mono cursor-pointer ${
                        selectedPit.hasDescoreMech
                          ? 'border-[#00c758]/50 bg-[#00c758]/15 text-[#ecebe7]'
                          : 'border-white/[0.12] bg-[#020204] text-[#9e998e]'
                      }`}
                    >
                      G418: {selectedPit.hasDescoreMech ? 'ON' : 'OFF'}
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {/* Export Client .info to Virtual USB */}
            <div className="rounded-xl border border-[#00c758]/35 bg-[#020204] p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="mono-micro-label text-[#00c758]">
                  {isZh ? '7 表白名单裁剪 + WEBCRYPTO ECDSA P-256 签名' : '7-TABLE SANITIZED SNAPSHOT + WEBCRYPTO P-256'}
                </div>
                <h4 className="mt-1 text-base font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '导出我的记录 (.info) 到虚拟 U 盘'
                    : 'Export My Records (.info) to Virtual USB'}
                </h4>
                <p className="mt-1 text-xs text-[#9e998e] m-0">
                  {isZh
                    ? '调用 buildClientExportCrdtSnapshot() 严格过滤 7 张表并仅携带本侦察员签名的记录（CLIENT_PUSH）。'
                    : 'Calls buildClientExportCrdtSnapshot() filtering strictly to 7 client tables and ECDSA-signed Scout records (CLIENT_PUSH).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    await sandbox.exportScoutInfoToUsb(false);
                  }}
                  className="guide-action-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-[#000101] text-xs sm:text-sm font-semibold hover:brightness-105 cursor-pointer"
                >
                  <HardDrive className="h-4 w-4" aria-hidden="true" />
                  <span>{isZh ? '导出我的记录 (.info)' : 'Export My Records (.info)'}</span>
                </button>

                {clientInfoFile ? (
                  <button
                    type="button"
                    onClick={() => {
                      sandbox.setActiveDeviceRole('host');
                      setStep(4);
                    }}
                    className="guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-4 py-2.5 rounded-lg border border-white/25 bg-[#040608] text-xs font-medium text-[#ecebe7] hover:border-white/40 cursor-pointer"
                  >
                    <span>{isZh ? '下一步：主机扫码入库' : 'Next: Host Verify & Import'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {step === 4 ? (
          <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="mono-micro-label text-[#757168]">
                  STEP 4 · {isZh ? '主机扫描 U 盘 · P-256 零信任核验 · 全队广播' : 'HOST USB SCAN · P-256 GATE · HOST BROADCAST'}
                </div>
                <h4 className="mt-1.5 text-lg font-medium text-[#ecebe7] m-0">
                  {isZh
                    ? '4. 主机验签导入（支持篡改攻防演练）并导出汇总包'
                    : '4. Host Import Verification (w/ Tamper Stress Test) & Broadcast'}
                </h4>
                <p className="mt-1.5 text-sm text-[#9e998e] max-w-[66ch] m-0">
                  {isZh
                    ? '点击「注入篡改作弊记录」故意篡改分数却不重签，再点「确认导入并同步」，即可亲眼见证 validateSyncPackageSecurity + ECDSA P-256 当场拦截伪造记录！'
                    : 'Click Inject Tampered Record to mutate a score without re-signing, then click Confirm Import & Sync to watch validateSyncPackageSecurity + ECDSA P-256 intercept and drop the forged packet.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {clientInfoFile ? (
                  <>
                    <button
                      type="button"
                      disabled={clientInfoFile.tampered}
                      onClick={() => sandbox.injectTamperOnUsb(clientInfoFile.id)}
                      className={`guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-3.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        clientInfoFile.tampered
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 cursor-default'
                          : 'border-amber-400/40 bg-amber-400/10 text-amber-200 hover:border-amber-400/70'
                      }`}
                    >
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {clientInfoFile.tampered
                          ? isZh
                            ? '已注入篡改 (+50)'
                            : 'Tamper Injected (+50)'
                          : isZh
                            ? '注入篡改记录 (+50分)'
                            : 'Inject Tampered Record'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        await sandbox.importUsbInfoToHost(clientInfoFile.id);
                      }}
                      className="guide-action-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-[#000101] text-xs sm:text-sm font-semibold hover:brightness-105 cursor-pointer"
                    >
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>{isZh ? '确认导入并同步' : 'Confirm Import & Sync'}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-4 py-2.5 rounded-lg border border-white/25 bg-[#040608] text-xs font-medium text-[#ecebe7] cursor-pointer"
                  >
                    <span>{isZh ? '先去 Step 3 导出 .info' : 'Go to Step 3 to Export .info'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    await sandbox.exportHostBroadcastToUsb(false);
                  }}
                  className="guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-3.5 py-2.5 rounded-lg border border-white/[0.15] bg-[#040608] text-xs font-medium text-[#ecebe7] hover:border-white/30 cursor-pointer"
                >
                  <HardDrive className="h-3.5 w-3.5 text-[#9e998e]" aria-hidden="true" />
                  <span>{isZh ? '导出全队广播包 (.info)' : 'Export Host Broadcast (.info)'}</span>
                </button>
              </div>
            </div>

            {sandbox.lastUsbImportReport ? (
              <div
                role="status"
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  sandbox.lastUsbImportReport.hadSecurityRejects
                    ? 'border-rose-500/45 bg-rose-500/10 text-rose-100'
                    : 'border-[#00c758]/45 bg-[#00c758]/10 text-[#ecebe7]'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 font-mono text-xs font-semibold">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isZh ? '数据包预览与零信任核验结果' : 'PACKET PREVIEW & VERIFICATION'}
                    </span>
                  </div>
                  <p className="text-xs sm:text-[13px] m-0">
                    {isZh
                      ? sandbox.lastUsbImportReport.messageZh
                      : sandbox.lastUsbImportReport.messageEn}
                  </p>
                  {sandbox.lastUsbImportReport.droppedRecordIds.length > 0 ? (
                    <div className="font-mono text-[11px] text-rose-200/90 break-all">
                      droppedRecordIds: [{sandbox.lastUsbImportReport.droppedRecordIds.join(', ')}]
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="rounded-md border border-white/15 bg-[#020204] px-2.5 py-1 font-mono text-xs">
                    +{sandbox.lastUsbImportReport.acceptedCount} accepted
                  </span>
                  <a
                    href="#capabilities"
                    className="guide-tab-btn inline-flex items-center gap-1 rounded-md border border-white/20 bg-[#ecebe7] px-3 py-1.5 font-mono text-xs font-medium text-[#000101] no-underline"
                  >
                    <span>{isZh ? '查看联动榜单' : 'Inspect Live Workbench'}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ) : null}

            {hostBroadcastFile ? (
              <div className="rounded-lg border border-white/[0.1] bg-[#040608] px-3.5 py-2.5 text-xs font-mono text-[#b5b0a6]">
                {isZh ? '主机全队广播包已就绪: ' : 'Host broadcast ready on USB: '}
                <span className="text-[#ecebe7]">{hostBroadcastFile.fileName}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Persistent Virtual USB Drive Inspector */}
      <VirtualUsbDrawer locale={locale} onImported={() => setStep(4)} />
    </div>
  );
}
