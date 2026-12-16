import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Flame,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { parseScoutRawData } from '@sp27/utils/analytics/rankings';
import type { ScoutingRecord } from '@sp27/types';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import { usePortalNavigation, type PortalLocale } from '@/types/portal';

export interface DemoScheduleHistoryPanelProps {
  readonly locale: PortalLocale;
  readonly mode: 'schedule' | 'history';
}

/**
 * Formal Schedule + Top-5 Discrepancies & History List + Inline Edit/Delete panel.
 */
export function DemoScheduleHistoryPanel({ locale, mode }: DemoScheduleHistoryPanelProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();
  const { setDemoTab } = usePortalNavigation();

  const [historyFilter, setHistoryFilter] = useState<'all' | 'pending' | 'broken'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAuto, setEditAuto] = useState<number>(0);
  const [editTeleop, setEditTeleop] = useState<number>(0);
  const [editEndgame, setEditEndgame] = useState<number>(0);
  const [editNotes, setEditNotes] = useState<string>('');
  const [editBroken, setEditBroken] = useState<boolean>(false);

  const activeRecords = useMemo(
    () =>
      sandbox.records
        .filter((r) => !r.isDeleted)
        .filter((r) => {
          if (historyFilter === 'pending') return r.syncStatus === 'PENDING';
          if (historyFilter === 'broken') return r.isBroken;
          return true;
        })
        .sort((a, b) => b.matchNumber - a.matchNumber || b.updatedAt.localeCompare(a.updatedAt)),
    [sandbox.records, historyFilter],
  );

  const beginEdit = (rec: ScoutingRecord) => {
    setEditingId(rec.id);
    setEditAuto(rec.autoScore);
    setEditTeleop(rec.teleopScore);
    setEditEndgame(rec.endgameScore);
    setEditNotes(rec.notes);
    setEditBroken(rec.isBroken);
  };

  const handleSaveEdit = async (recId: string) => {
    await sandbox.updateMatchRecord(recId, {
      autoScore: editAuto,
      teleopScore: editTeleop,
      endgameScore: editEndgame,
      notes: editNotes,
      isBroken: editBroken,
    });
    setEditingId(null);
  };

  if (mode === 'schedule') {
    const stats = sandbox.schedulePrediction.activeStats;
    return (
      <div className="space-y-5 min-w-0">
        {/* Schedule Delay Telemetry & Auto Forecast Header */}
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-5 space-y-4 shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="mono-micro-label text-[var(--signal-live-ink)]">
                {isZh ? '赛程排班 · MEDIAN+MAD 延误自预测' : 'MATCH SCHEDULE · MEDIAN+MAD AUTO FORECAST'}
              </div>
              <h2 className="mt-1 text-lg sm:text-xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                {isZh
                  ? '资格赛赛程排班与官方比分 Top 5 差额对账'
                  : 'Qualification Schedule & Official Net Score Discrepancy Audit'}
              </h2>
            </div>

            <button
              type="button"
              onClick={() => sandbox.toggleCrashSpike()}
              style={
                sandbox.crashSpikeInjected
                  ? {
                      borderColor: 'var(--status-warn-border)',
                      backgroundColor: 'var(--status-warn-bg)',
                      color: 'var(--status-warn-fg)',
                    }
                  : undefined
              }
              className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-xs text-[var(--foreground)] cursor-pointer shrink-0"
            >
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {sandbox.crashSpikeInjected
                  ? isZh
                    ? '已注入 +28m 故障异常点（点击还原）'
                    : 'Crash Spike Active (+28m · Reset)'
                  : isZh
                    ? '注入 +28m 赛场故障异常点'
                    : 'Inject +28m Field Crash Spike'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-xs">
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3">
              <div className="mono-micro-label text-[var(--muted-foreground)]">EFFICIENCY %</div>
              <div className="mt-1 text-base font-semibold text-[var(--foreground)]">
                {stats?.efficiencyPct ?? '--'}%
              </div>
            </div>
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3">
              <div className="mono-micro-label text-[var(--muted-foreground)]">ROBUST INTERVAL</div>
              <div className="mt-1 text-base font-semibold text-[var(--foreground)]">
                {stats?.robustActualIntervalMin?.toFixed(1) ?? '--'} min
              </div>
            </div>
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3">
              <div className="mono-micro-label text-[var(--muted-foreground)]">MAD OUTLIERS</div>
              <div className="mt-1 text-base font-semibold text-[var(--signal-live-ink)]">
                {stats?.outlierCount ?? 0} {isZh ? '起隔离' : 'excluded'}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3">
              <div className="mono-micro-label text-[var(--muted-foreground)]">ACTIVE RECORDS</div>
              <div className="mt-1 text-base font-semibold text-[var(--foreground)]">
                {activeRecords.length}
              </div>
            </div>
          </div>
        </div>

        {/* Schedule Table */}
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] overflow-hidden shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[10.5px] uppercase text-[var(--muted-foreground)]">
                  <th className="py-3 px-4">{isZh ? '场次' : 'Match'}</th>
                  <th className="py-3 px-4">{isZh ? '红方联队' : 'Red Alliance'}</th>
                  <th className="py-3 px-4">{isZh ? '蓝方联队' : 'Blue Alliance'}</th>
                  <th className="py-3 px-4">{isZh ? '官方净分' : 'Official Score'}</th>
                  <th className="py-3 px-4">{isZh ? '操作' : 'Action'}</th>
                </tr>
              </thead>
              <tbody>
                {sandbox.schedules.map((m) => (
                  <tr
                    key={m.id ?? m.matchNumber}
                    className="border-b border-[var(--sp-border-subtle)] last:border-b-0"
                  >
                    <td className="py-3 px-4 font-mono font-semibold text-[var(--foreground)] whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarClock className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
                        Q{m.matchNumber}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[var(--status-danger-fg)] whitespace-nowrap">
                      #{m.red1} · #{m.red2}
                    </td>
                    <td className="py-3 px-4 font-mono text-[var(--status-blue-fg)] whitespace-nowrap">
                      #{m.blue1} · #{m.blue2}
                    </td>
                    <td className="py-3 px-4 font-mono text-[var(--foreground)] whitespace-nowrap">
                      {m.scoreRedFinal != null && m.scoreBlueFinal != null
                        ? `${m.scoreRedFinal} - ${m.scoreBlueFinal}`
                        : isZh
                          ? '待开赛 (下一场)'
                          : 'Upcoming'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDemoTab('scout')}
                        className="guide-tab-btn inline-flex items-center gap-1 min-h-7 px-2.5 rounded border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
                      >
                        <span>{isZh ? '去采集' : 'Scout'}</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top 5 Discrepancies Reconciliation */}
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-5 space-y-3 shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--sp-border)]">
            <h3 className="text-sm sm:text-base font-medium text-[var(--foreground)] m-0">
              {isZh
                ? '官方比分核对 · Top 5 差额警示'
                : 'Official Score Reconciliation · Top 5 Discrepancies'}
            </h3>
            <button
              type="button"
              onClick={() => setDemoTab('history')}
              className="guide-tab-btn inline-flex items-center gap-1 min-h-8 px-3 rounded-md border border-[var(--sp-border-strong)] bg-[var(--secondary)] font-mono text-xs text-[var(--foreground)] cursor-pointer"
            >
              <span>{isZh ? '前往历史改单' : 'Go to History -> Edit'}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-2.5">
            {sandbox.discrepancies.map((d) => (
              <div
                key={`disc-${d.matchNumber}`}
                style={
                  d.hasWarning
                    ? {
                        borderColor: 'var(--status-warn-border)',
                        backgroundColor: 'var(--status-warn-bg)',
                      }
                    : undefined
                }
                className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[var(--foreground)]">
                      Q{d.matchNumber}
                    </span>
                    {d.isTop5 ? (
                      <span className="mono-micro-label text-[var(--status-warn-fg)]">
                        TOP {d.rank} DIFF
                      </span>
                    ) : null}
                    <span
                      className={`font-mono ${
                        d.hasWarning ? 'text-[var(--status-warn-fg)]' : 'text-[var(--signal-live-ink)]'
                      }`}
                    >
                      ±{d.maxDiff} pts
                    </span>
                  </div>
                  <div className="text-[var(--text-body)]">{d.summaryMessage}</div>
                </div>
                {d.hasWarning ? (
                  <AlertTriangle className="h-4 w-4 text-[var(--status-warn-fg)] shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // History Mode (HistoryList.vue replication)
  return (
    <div className="space-y-5 min-w-0">
      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[inset_0_1px_0_var(--specular-highlight)]">
        <div>
          <div className="mono-micro-label text-[var(--signal-live-ink)]">
            {isZh ? '历史记录台账 · ECDSA P-256 重签改单' : 'MATCH HISTORY LEDGER · INLINE EDIT & RE-SIGN'}
          </div>
          <h2 className="mt-1 text-lg sm:text-xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
            {isZh
              ? '检查阶段拆解、BIOBUZZ 详情并随时「编辑」纠偏'
              : 'Inspect Phase Breakdowns, BIOBUZZ Tags & Edit Saved Records'}
          </h2>
        </div>

        <div className="inline-flex rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-0.5 shrink-0">
          {(
            [
              { id: 'all', zh: '全部', en: 'All' },
              { id: 'pending', zh: '待传 PENDING', en: 'Pending' },
              { id: 'broken', zh: '故障车', en: 'Broken' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setHistoryFilter(f.id)}
              className={`guide-tab-btn min-h-8 px-3 rounded-md text-xs font-mono cursor-pointer ${
                historyFilter === f.id
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {isZh ? f.zh : f.en}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {activeRecords.map((rec, idx) => {
          const parsed = parseScoutRawData(rec.rawData);
          const isEditing = editingId === rec.id;

          return (
            <article
              key={rec.id}
              className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 space-y-3 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="rounded border border-[var(--sp-border-strong)] bg-[var(--secondary)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--foreground)]">
                    Q{rec.matchNumber}
                  </span>
                  <span className="font-mono text-sm font-semibold text-[var(--foreground)]">
                    #{rec.teamNumber}
                  </span>
                  <span className="text-xs font-mono text-[var(--text-secondary)]">
                    {rec.scoutName} · v{rec.version}
                  </span>
                  <span
                    style={{
                      borderColor:
                        rec.syncStatus === 'SYNCED'
                          ? 'var(--signal-live-border)'
                          : 'var(--status-warn-border)',
                      backgroundColor:
                        rec.syncStatus === 'SYNCED'
                          ? 'var(--signal-live-bg)'
                          : 'var(--status-warn-bg)',
                      color:
                        rec.syncStatus === 'SYNCED'
                          ? 'var(--signal-live-ink)'
                          : 'var(--status-warn-fg)',
                    }}
                    className="rounded border px-2 py-0.5 font-mono text-[10.5px]"
                  >
                    {rec.syncStatus}
                  </span>
                  {rec.authorSig ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--muted-foreground)]">
                      <ShieldCheck className="h-3 w-3 text-[var(--signal-live-ink)]" aria-hidden="true" />
                      SP27_REC_V1
                    </span>
                  ) : null}
                  {rec.isBroken ? (
                    <span
                      style={{
                        borderColor: 'var(--status-danger-border)',
                        backgroundColor: 'var(--status-danger-bg)',
                        color: 'var(--status-danger-fg)',
                      }}
                      className="rounded border px-2 py-0.5 font-mono text-[10.5px]"
                    >
                      BROKEN
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="font-mono text-sm font-semibold text-[var(--foreground)] mr-2">
                    {rec.totalScore} pts{' '}
                    <span className="text-[11px] font-normal text-[var(--muted-foreground)]">
                      ({rec.autoScore}+{rec.teleopScore}+{rec.endgameScore})
                    </span>
                  </div>

                  <button
                    type="button"
                    data-guide-target={idx === 0 ? 'demo-history-edit' : undefined}
                    onClick={() => (isEditing ? setEditingId(null) : beginEdit(rec))}
                    className="guide-action-btn inline-flex items-center gap-1 min-h-8 px-2.5 py-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
                  >
                    <Edit3 className="h-3 w-3 text-[var(--signal-live-ink)]" aria-hidden="true" />
                    <span>{isEditing ? (isZh ? '取消' : 'Cancel') : isZh ? '编辑' : 'Edit'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => sandbox.deleteMatchRecord(rec.id)}
                    aria-label={isZh ? `删除 Q${rec.matchNumber} #${rec.teamNumber}` : `Delete Q${rec.matchNumber} #${rec.teamNumber}`}
                    style={{
                      borderColor: 'var(--status-danger-border)',
                      color: 'var(--status-danger-fg)',
                    }}
                    className="guide-action-btn inline-flex items-center justify-center min-h-8 w-8 rounded-md border bg-[var(--secondary)] hover:opacity-85 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* BIOBUZZ Detail Pills */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[var(--text-secondary)]">
                <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5">
                  Nectar: {parsed.endgame.flowerNectars}
                </span>
                <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5">
                  Bottom: {parsed.endgame.flowerBottomBonusCount}
                </span>
                <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5">
                  Pollen: {parsed.endgame.flowerPollens}
                </span>
                <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5">
                  Garden: {parsed.endgame.gardenBalls}
                </span>
                {parsed.predictCycleTimeSec ? (
                  <span className="rounded border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2 py-0.5 text-[var(--signal-live-ink)]">
                    Cycle: {parsed.predictCycleTimeSec.toFixed(1)}s
                  </span>
                ) : null}
                {rec.notes ? <span className="text-[var(--muted-foreground)]">· {rec.notes}</span> : null}
              </div>

              {isEditing ? (
                <div className="rounded-lg border border-[var(--signal-live-border)] bg-[var(--secondary)] p-3.5 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="mono-micro-label text-[var(--muted-foreground)] block">AUTO</span>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={editAuto}
                        onChange={(e) => setEditAuto(Number(e.target.value) || 0)}
                        className="w-full min-h-8 rounded border border-[var(--sp-border)] bg-[var(--card)] px-2 font-mono text-[var(--foreground)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="mono-micro-label text-[var(--muted-foreground)] block">TELEOP</span>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={editTeleop}
                        onChange={(e) => setEditTeleop(Number(e.target.value) || 0)}
                        className="w-full min-h-8 rounded border border-[var(--sp-border)] bg-[var(--card)] px-2 font-mono text-[var(--foreground)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="mono-micro-label text-[var(--muted-foreground)] block">ENDGAME</span>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={editEndgame}
                        onChange={(e) => setEditEndgame(Number(e.target.value) || 0)}
                        className="w-full min-h-8 rounded border border-[var(--sp-border)] bg-[var(--card)] px-2 font-mono text-[var(--foreground)]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 rounded border border-[var(--sp-border)] bg-[var(--card)] px-2.5 min-h-8 self-end cursor-pointer text-[var(--foreground)]">
                      <span>{isZh ? '故障标记' : 'Broken'}</span>
                      <input
                        type="checkbox"
                        checked={editBroken}
                        onChange={(e) => setEditBroken(e.target.checked)}
                        className="h-4 w-4 accent-[#00c758]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      aria-label={isZh ? '修改备注' : 'Edit notes'}
                      className="flex-1 min-h-9 rounded border border-[var(--sp-border)] bg-[var(--card)] px-3 text-xs text-[var(--foreground)]"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(rec.id)}
                      className="guide-action-btn min-h-9 px-4 rounded border border-[#00c758]/60 bg-[#00c758] text-xs font-semibold text-[#000101] cursor-pointer"
                    >
                      {isZh ? '保存并重签 P-256' : 'Save & Re-Sign P-256'}
                    </button>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
