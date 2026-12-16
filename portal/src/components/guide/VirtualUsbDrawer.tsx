import { useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileJson,
  HardDrive,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { usePortalSandbox, type VirtualUsbFile } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface VirtualUsbDrawerProps {
  readonly locale: PortalLocale;
  readonly onImported?: () => void;
}

/**
 * Interactive Virtual USB Drive drawer displaying real `.event` / `.info` JSON packets,
 * WebCrypto P-256 signature status, tamper-stress injection, and browser file download.
 */
export function VirtualUsbDrawer({ locale, onImported }: VirtualUsbDrawerProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();
  const [expandedFileId, setExpandedFileId] = useState<string | null>(null);

  const renderKindBadge = (file: VirtualUsbFile) => {
    if (file.kind === 'EVENT') return 'SCOUTING_PRO_27_EVENT';
    if (file.kind === 'CLIENT_INFO') return 'CLIENT_PUSH · .INFO';
    return 'HOST_BROADCAST · .INFO';
  };

  return (
    <div className="rounded-xl border border-white/[0.1] bg-[#040608] p-4 sm:p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4 text-[#00c758] shrink-0" aria-hidden="true" />
          <div>
            <div className="mono-micro-label text-[#9e998e]">
              {isZh ? '虚拟 U 盘存储槽 (VIRTUAL USB DRIVE)' : 'VIRTUAL USB DRIVE · /SP27_OFFLINE/'}
            </div>
            <div className="text-xs text-[#757168] mt-0.5">
              {isZh
                ? '真实生成 SCOUTING_PRO_27_EVENT / SYNC JSON，支持展开检视与下载到本机'
                : 'Real SCOUTING_PRO_27_EVENT / SYNC packets — inspect raw JSON or download to disk'}
            </div>
          </div>
        </div>
        <span className="font-mono text-xs text-[#ecebe7] rounded-md border border-white/[0.1] bg-[#020204] px-2.5 py-1">
          {sandbox.usbFiles.length} {isZh ? '个数据包' : 'packet(s)'}
        </span>
      </div>

      {sandbox.usbFiles.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/[0.12] bg-[#020204]/70 px-4 py-6 text-center text-xs text-[#757168]">
          {isZh
            ? '当前 U 盘为空。请先点击 Step 1 的「导出赛事配置 (.event)」。'
            : 'Virtual USB Drive is empty. Export the .event config package in Step 1 first.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {sandbox.usbFiles.map((file) => {
            const isExpanded = expandedFileId === file.id;
            return (
              <div
                key={file.id}
                className={`rounded-lg border p-3.5 space-y-3 min-w-0 transition-[border-color] duration-[240ms] ${
                  file.tampered
                    ? 'border-rose-500/45 bg-[#020204]'
                    : 'border-white/[0.09] bg-[#020204]'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono-micro-label text-[#9e998e]">
                        {renderKindBadge(file)}
                      </span>
                      {file.signedWithP256 ? (
                        <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-[#00c758]/35 bg-[#00c758]/10 font-mono text-[10px] text-[#00c758]">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          ECDSA P-256
                        </span>
                      ) : null}
                      {file.tampered ? (
                        <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border border-rose-500/45 bg-rose-500/15 font-mono text-[10px] text-rose-300">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          {isZh ? '已注入篡改 (+50)' : 'TAMPERED (+50)'}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 font-mono text-xs text-[#ecebe7] truncate">
                      {file.fileName}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-[#757168]">
                      {file.senderName} · {file.recordCount}{' '}
                      {file.kind === 'EVENT'
                        ? isZh
                          ? '场排班'
                          : 'matches'
                        : isZh
                          ? '条记录'
                          : 'records'}
                    </div>
                  </div>

                  {/* Per-file interactive buttons */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {file.kind === 'EVENT' ? (
                      <button
                        type="button"
                        onClick={() => sandbox.mountEventFromUsb(file.id)}
                        className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-[#00c758]/45 bg-[#00c758]/12 font-mono text-[11px] text-[#ecebe7] hover:bg-[#00c758]/20 cursor-pointer"
                      >
                        <Upload className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
                        <span>{isZh ? '挂载到侦察员' : 'Mount on Scout'}</span>
                      </button>
                    ) : null}

                    {file.kind === 'CLIENT_INFO' ? (
                      <>
                        {!file.tampered ? (
                          <button
                            type="button"
                            onClick={() => sandbox.injectTamperOnUsb(file.id)}
                            className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-amber-400/35 bg-amber-400/10 font-mono text-[11px] text-amber-200 hover:border-amber-400/60 cursor-pointer"
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            <span>{isZh ? '模拟篡改' : 'Inject Tamper'}</span>
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={async () => {
                            await sandbox.importUsbInfoToHost(file.id);
                            onImported?.();
                          }}
                          className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-[#00c758]/55 bg-[#00c758] font-mono text-[11px] font-semibold text-[#000101] hover:brightness-105 cursor-pointer"
                        >
                          <Upload className="h-3 w-3" aria-hidden="true" />
                          <span>{isZh ? '确认导入并同步' : 'Confirm Import & Sync'}</span>
                        </button>
                      </>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => setExpandedFileId(isExpanded ? null : file.id)}
                      aria-expanded={isExpanded}
                      className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-white/[0.12] bg-[#040608] font-mono text-[11px] text-[#b5b0a6] hover:text-[#ecebe7] cursor-pointer"
                    >
                      <FileJson className="h-3 w-3" aria-hidden="true" />
                      <span>{isExpanded ? (isZh ? '收起 JSON' : 'Hide JSON') : isZh ? '查看 JSON' : 'Inspect JSON'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => sandbox.downloadUsbFile(file.id)}
                      className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-white/[0.12] bg-[#040608] font-mono text-[11px] text-[#b5b0a6] hover:text-[#ecebe7] cursor-pointer"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      <span>{isZh ? '下载' : 'Download'}</span>
                    </button>
                  </div>
                </div>

                {isExpanded ? (
                  <pre className="m-0 max-h-56 overflow-auto rounded-md border border-white/[0.08] bg-[#000101] p-3 font-mono text-[11px] leading-relaxed text-[#b5b0a6]">
                    <code>{file.rawJson}</code>
                  </pre>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
