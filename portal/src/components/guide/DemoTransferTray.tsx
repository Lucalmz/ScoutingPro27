import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileUp,
  HardDrive,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { parseEventPackage, parseSyncPackage } from '@sp27/utils/offlineSync';
import { VirtualUsbDrawer } from '@/components/guide/VirtualUsbDrawer';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { usePortalNavigation, type PortalLocale } from '@/types/portal';

export interface DemoTransferTrayProps {
  readonly locale: PortalLocale;
}

/**
 * Single-Player Virtual Self-Transfer Tray (`OfflineSyncModal` workflow without network sync).
 * Supports local `.event`/`.info` export, local file import, 1-click Simulated Teammate Packets,
 * and real ECDSA P-256 + 7-table CRDT verification.
 */
export function DemoTransferTray({ locale }: DemoTransferTrayProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();
  const { setDemoTab } = usePortalNavigation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploadNotice, setUploadNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const latestClientInfo = sandbox.usbFiles.find((f) => f.kind === 'CLIENT_INFO');

  const handleLocalFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text) as { format?: string };
      if (parsedJson.format === 'SCOUTING_PRO_27_EVENT') {
        const pkg = parseEventPackage(text);
        setUploadNotice({
          ok: true,
          message: isZh
            ? `已验证本地 .event 文件：${pkg.event.name} (${pkg.schedule?.length ?? 0} 场赛程)`
            : `Verified local .event packet: ${pkg.event.name} (${pkg.schedule?.length ?? 0} matches)`,
        });
      } else if (parsedJson.format === 'SCOUTING_PRO_27_SYNC') {
        const pkg = parseSyncPackage(text);
        setUploadNotice({
          ok: true,
          message: isZh
            ? `已读取 .info 数据包 (${pkg.packetType})：来自 ${pkg.sender.username}，包含 ${pkg.payload.records.length} 条记录`
            : `Parsed .info packet (${pkg.packetType}) from ${pkg.sender.username}: ${pkg.payload.records.length} record(s)`,
        });
      } else {
        setUploadNotice({
          ok: false,
          message: isZh ? '未识别的数据包格式（需 .event 或 .info JSON）' : 'Unrecognized packet format (expected .event or .info JSON)',
        });
      }
    } catch {
      setUploadNotice({
        ok: false,
        message: isZh ? '数据包 JSON 解析失败，请检查文件内容' : 'Failed to parse packet JSON file.',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Header Banner */}
      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-5 shadow-[inset_0_1px_0_var(--specular-highlight)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="mono-micro-label text-[var(--signal-live-ink)]">
              {isZh
                ? '单机自传工作台 · 离线数据包导出 / 模拟队友合流'
                : 'SINGLE-PLAYER SELF-TRANSFER · VIRTUAL .EVENT / .INFO TRAY'}
            </div>
            <h2 className="mt-1.5 text-lg sm:text-xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
              {isZh
                ? '无需联机配对，一个人也能走通完整 P-256 离线传输与防篡改核验'
                : 'Experience the full .event / .info P-256 offline transfer loop solo'}
            </h2>
            <p className="mt-1.5 text-xs sm:text-sm text-[var(--text-secondary)] max-w-[70ch] m-0">
              {isZh
                ? '模拟真实赛场 U 盘 / AirDrop 流程：自己导出配置与打分包，也可一键注入队友虚拟包（合法 / 冲突 / 篡改），再由主机运行 validateSyncPackageSecurity 与 WebCrypto ECDSA P-256 验签。'
                : 'Replicates OfflineSyncModal without network sync: export your own .event/.info packets, inject simulated teammate packets (valid, conflicting, or tampered), and verify ECDSA P-256 + 7-table CRDT sanitization.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setDemoTab('rankings')}
            className="guide-tab-btn inline-flex items-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)] hover:bg-[var(--sp-tint-hover)] shrink-0 cursor-pointer"
          >
            <span>{isZh ? '查看合并后排名榜单' : 'Inspect Merged Rankings'}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Two-Column Action Grid: Left = Export Packets, Right = Simulate Teammate + Import */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Column 1: Export Local Packets */}
        <div className="lg:col-span-5 rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-5 space-y-4 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0">
          <div>
            <div className="mono-micro-label text-[var(--muted-foreground)]">
              {isZh ? '1 · 导出数据包 (EXPORT PACKETS)' : '1 · EXPORT PACKETS'}
            </div>
            <h3 className="mt-1 text-base font-medium text-[var(--foreground)] m-0">
              {isZh ? '将本地状态打包进虚拟托盘' : 'Pack local Host / Scout state'}
            </h3>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={async () => {
                await sandbox.exportEventToUsb(false);
              }}
              className="guide-action-btn w-full text-left rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-3.5 hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-[var(--foreground)]">
                  {isZh ? '导出赛事配置包 (.event)' : 'Export Event Config (.event)'}
                </span>
                <HardDrive className="h-4 w-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[var(--muted-foreground)]">
                SCOUTING_PRO_27_EVENT · {sandbox.schedules.length} {isZh ? '场赛程' : 'matches'}
              </div>
            </button>

            <button
              type="button"
              onClick={async () => {
                await sandbox.exportScoutInfoToUsb(false);
              }}
              className="guide-action-btn w-full text-left rounded-xl border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] p-3.5 hover:opacity-90 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-[var(--foreground)]">
                  {isZh ? '导出我的侦察记录 (.info)' : 'Export My Records (.info)'}
                </span>
                <ShieldCheck className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[var(--text-secondary)]">
                CLIENT_PUSH · 7-Table Filter · ECDSA P-256 (SP27_REC_V1)
              </div>
            </button>

            <button
              type="button"
              onClick={async () => {
                await sandbox.exportHostBroadcastToUsb(false);
              }}
              className="guide-action-btn w-full text-left rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-3.5 hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-[var(--foreground)]">
                  {isZh ? '导出主机全队广播包 (.info)' : 'Export Host Broadcast (.info)'}
                </span>
                <HardDrive className="h-4 w-4 text-[var(--text-secondary)] shrink-0" aria-hidden="true" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[var(--muted-foreground)]">
                HOST_BROADCAST · {sandbox.records.filter((r) => !r.isDeleted).length}{' '}
                {isZh ? '条全队汇总记录' : 'active team records'}
              </div>
            </button>
          </div>
        </div>

        {/* Column 2: Simulate Teammate Packet + Import & Verify */}
        <div
          data-guide-target="demo-transfer-simulate"
          className="lg:col-span-7 rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-5 space-y-4 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="mono-micro-label text-[var(--signal-live-ink)]">
                {isZh ? '2 · 单机模拟队友发包 & 导入核验' : '2 · SIMULATE TEAMMATE PACKETS & P-256 IMPORT'}
              </div>
              <h3 className="mt-1 text-base font-medium text-[var(--foreground)] m-0">
                {isZh ? '一键注入虚拟队友数据包并执行主机验签' : 'Inject Simulated Teammate Packets & Verify'}
              </h3>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".event,.info,.json"
                onChange={handleLocalFileUpload}
                className="visually-hidden"
                aria-label={isZh ? '选择本地 .event 或 .info 文件' : 'Select local .event or .info file'}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-xs text-[var(--text-body)] hover:text-[var(--foreground)] cursor-pointer"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isZh ? '读取本地 .event/.info' : 'Load Local File'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => sandbox.simulateTeammatePacket('valid')}
              style={{
                borderColor: 'var(--signal-live-border)',
                backgroundColor: 'var(--signal-live-bg)',
              }}
              className="guide-action-btn text-left rounded-xl border p-3.5 hover:opacity-90 cursor-pointer"
            >
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--signal-live-ink)]">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isZh ? '合法签名包' : 'Valid Packet'}</span>
              </div>
              <div className="mt-1.5 text-xs font-medium text-[var(--foreground)]">
                Scout_Bob · Q6 #9999
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {isZh ? '通过 P-256 签名并正常入库' : 'Signed P-256 · passes verification'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => sandbox.simulateTeammatePacket('conflict')}
              style={{
                borderColor: 'var(--status-warn-border)',
                backgroundColor: 'var(--status-warn-bg)',
              }}
              className="guide-action-btn text-left rounded-xl border p-3.5 hover:opacity-90 cursor-pointer"
            >
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--status-warn-fg)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isZh ? '高差额冲突包' : 'Conflicting Gap'}</span>
              </div>
              <div className="mt-1.5 text-xs font-medium text-[var(--foreground)]">
                Scout_Bob · Q4 #8812
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {isZh ? '合法签名但与官方分数偏差大' : 'Valid sig · triggers Top-5 discrepancy'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => sandbox.simulateTeammatePacket('tampered')}
              style={{
                borderColor: 'var(--status-danger-border)',
                backgroundColor: 'var(--status-danger-bg)',
              }}
              className="guide-action-btn text-left rounded-xl border p-3.5 hover:opacity-90 cursor-pointer"
            >
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--status-danger-fg)]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{isZh ? '篡改作弊包 (+50)' : 'Tampered (+50)'}</span>
              </div>
              <div className="mt-1.5 text-xs font-medium text-[var(--foreground)]">
                Scout_Bob · Q5 #28410
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {isZh ? '未重签即篡改分数，将被拦截' : 'Mutated totalScore · dropped on verify'}
              </div>
            </button>
          </div>

          {/* One-click Import Latest Packet */}
          <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="mono-micro-label text-[var(--muted-foreground)]">
                {isZh ? '待核验最新 CLIENT_PUSH 包' : 'LATEST PENDING CLIENT_PUSH PACKET'}
              </div>
              <div className="mt-1 font-mono text-xs text-[var(--foreground)] truncate">
                {latestClientInfo
                  ? `${latestClientInfo.fileName}${latestClientInfo.tampered ? ' [TAMPERED]' : ''}`
                  : isZh
                    ? '尚无待导入包 — 请先点击上方任意模拟或导出按钮'
                    : 'No pending packet yet — simulate or export one above'}
              </div>
            </div>

            <button
              type="button"
              disabled={!latestClientInfo}
              onClick={async () => {
                if (latestClientInfo) {
                  await sandbox.importUsbInfoToHost(latestClientInfo.id);
                }
              }}
              className={`guide-action-btn inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-lg border text-xs font-semibold shrink-0 cursor-pointer ${
                latestClientInfo
                  ? 'border-[#00c758]/60 bg-[#00c758] text-[#000101] hover:brightness-105'
                  : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--muted-foreground)] cursor-not-allowed'
              }`}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isZh ? '确认导入并 P-256 核验' : 'Import & P-256 Verify'}</span>
            </button>
          </div>

          {uploadNotice ? (
            <div
              style={{
                borderColor: uploadNotice.ok ? 'var(--signal-live-border)' : 'var(--status-danger-border)',
                backgroundColor: uploadNotice.ok ? 'var(--signal-live-bg)' : 'var(--status-danger-bg)',
                color: uploadNotice.ok ? 'var(--foreground)' : 'var(--status-danger-fg)',
              }}
              className="rounded-lg border px-3.5 py-2.5 text-xs flex items-center gap-2"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{uploadNotice.message}</span>
            </div>
          ) : null}

          {sandbox.lastUsbImportReport ? (
            <div
              role="status"
              style={{
                borderColor: sandbox.lastUsbImportReport.hadSecurityRejects
                  ? 'var(--status-danger-border)'
                  : 'var(--signal-live-border)',
                backgroundColor: sandbox.lastUsbImportReport.hadSecurityRejects
                  ? 'var(--status-danger-bg)'
                  : 'var(--signal-live-bg)',
              }}
              className="rounded-xl border p-4 space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--foreground)]">
                  <ShieldCheck className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
                  <span>
                    {isZh ? '数据包预览与零信任核验结果' : 'PACKET PREVIEW & VERIFICATION'}
                  </span>
                </span>
                <span className="rounded border border-[var(--sp-border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[11px] text-[var(--foreground)]">
                  +{sandbox.lastUsbImportReport.acceptedCount} accepted ·{' '}
                  {sandbox.lastUsbImportReport.droppedRecordIds.length} dropped
                </span>
              </div>
              <p className="text-xs text-[var(--foreground)] m-0">
                {isZh
                  ? sandbox.lastUsbImportReport.messageZh
                  : sandbox.lastUsbImportReport.messageEn}
              </p>
              {sandbox.lastUsbImportReport.droppedRecordIds.length > 0 ? (
                <div className="font-mono text-[11px] text-[var(--status-danger-fg)] break-all">
                  droppedRecordIds: [{sandbox.lastUsbImportReport.droppedRecordIds.join(', ')}]
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Live Packet Tray */}
      <VirtualUsbDrawer locale={locale} />
    </div>
  );
}
