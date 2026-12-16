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
 * Theme-aware Virtual USB / Self-Transfer Drive drawer displaying real `.event` / `.info` JSON packets,
 * WebCrypto P-256 signature badges, tamper stress injection, and browser file download.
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
    <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 sm:p-5 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--sp-border)]">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
          <div>
            <div className="mono-micro-label text-[var(--text-secondary)]">
              {isZh ? '虚拟离线传输托盘 (VIRTUAL PACKET TRAY)' : 'VIRTUAL SELF-TRANSFER TRAY · /SP27_OFFLINE/'}
            </div>
            <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
              {isZh
                ? '真实生成 SCOUTING_PRO_27_EVENT / SYNC JSON，支持展开检视、模拟篡改与下载到本机'
                : 'Real SCOUTING_PRO_27_EVENT / SYNC packets — inspect raw JSON, simulate tamper, or download'}
            </div>
          </div>
        </div>
        <span className="font-mono text-xs text-[var(--foreground)] rounded-md border border-[var(--sp-border)] bg-[var(--card)] px-2.5 py-1">
          {sandbox.usbFiles.length} {isZh ? '个数据包' : 'packet(s)'}
        </span>
      </div>

      {sandbox.usbFiles.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--sp-border-strong)] bg-[var(--card)] px-4 py-6 text-center text-xs text-[var(--muted-foreground)]">
          {isZh
            ? '当前托盘为空。请点击上方「导出赛事包 (.event)」「导出我的记录 (.info)」或一键「模拟队友数据包」。'
            : 'Packet tray is empty. Export .event / .info above or inject a Simulated Teammate Packet.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {sandbox.usbFiles.map((file) => {
            const isExpanded = expandedFileId === file.id;
            return (
              <div
                key={file.id}
                style={
                  file.tampered
                    ? { borderColor: 'var(--status-danger-border)' }
                    : undefined
                }
                className="rounded-lg border border-[var(--sp-border)] bg-[var(--card)] p-3.5 space-y-3 min-w-0 transition-[border-color] duration-[240ms]"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono-micro-label text-[var(--text-secondary)]">
                        {renderKindBadge(file)}
                      </span>
                      {file.signedWithP256 ? (
                        <span
                          style={{
                            borderColor: 'var(--signal-live-border)',
                            backgroundColor: 'var(--signal-live-bg)',
                            color: 'var(--signal-live-ink)',
                          }}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border font-mono text-[10px]"
                        >
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          ECDSA P-256
                        </span>
                      ) : null}
                      {file.tampered ? (
                        <span
                          style={{
                            borderColor: 'var(--status-danger-border)',
                            backgroundColor: 'var(--status-danger-bg)',
                            color: 'var(--status-danger-fg)',
                          }}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 border font-mono text-[10px]"
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          {isZh ? '已注入篡改 (+50)' : 'TAMPERED (+50)'}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 font-mono text-xs text-[var(--foreground)] truncate">
                      {file.fileName}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-[var(--muted-foreground)]">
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
                        style={{
                          borderColor: 'var(--signal-live-border)',
                          backgroundColor: 'var(--signal-live-bg)',
                        }}
                        className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border font-mono text-[11px] text-[var(--foreground)] hover:opacity-90 cursor-pointer"
                      >
                        <Upload className="h-3 w-3 text-[var(--signal-live-ink)]" aria-hidden="true" />
                        <span>{isZh ? '挂载到侦察端' : 'Mount on Scout'}</span>
                      </button>
                    ) : null}

                    {file.kind === 'CLIENT_INFO' ? (
                      <>
                        {!file.tampered ? (
                          <button
                            type="button"
                            onClick={() => sandbox.injectTamperOnUsb(file.id)}
                            style={{
                              borderColor: 'var(--status-warn-border)',
                              backgroundColor: 'var(--status-warn-bg)',
                              color: 'var(--status-warn-fg)',
                            }}
                            className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border font-mono text-[11px] hover:opacity-90 cursor-pointer"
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
                          <span>{isZh ? '确认导入并核验' : 'Import & P-256 Verify'}</span>
                        </button>
                      </>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => setExpandedFileId(isExpanded ? null : file.id)}
                      aria-expanded={isExpanded}
                      className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--text-body)] hover:text-[var(--foreground)] cursor-pointer"
                    >
                      <FileJson className="h-3 w-3" aria-hidden="true" />
                      <span>{isExpanded ? (isZh ? '收起 JSON' : 'Hide JSON') : isZh ? '查看 JSON' : 'Inspect JSON'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => sandbox.downloadUsbFile(file.id)}
                      className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--text-body)] hover:text-[var(--foreground)] cursor-pointer"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      <span>{isZh ? '下载' : 'Download'}</span>
                    </button>
                  </div>
                </div>

                {isExpanded ? (
                  <pre className="m-0 max-h-56 overflow-auto rounded-md border border-[var(--sp-border)] bg-[var(--background)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-body)]">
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
