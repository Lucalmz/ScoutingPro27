import { useMemo, useState } from 'react';
import { CheckCircle2, Edit3, Search, ShieldCheck, Wrench } from 'lucide-react';
import {
  CHASSIS_SIZE_PRESETS,
  FLOWER_PRESETS,
  LAUNCHER_PRESETS,
} from '@sp27/constants/pitScoutPresets';
import type { PitScoutingRecord } from '@sp27/types';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface DemoPitScoutPanelProps {
  readonly locale: PortalLocale;
}

function findLabel(
  list: readonly { key: string; zh: string; en: string }[],
  key: string | undefined,
  locale: PortalLocale,
): string {
  if (!key) return '--';
  const hit = list.find((item) => item.key === key);
  if (!hit) return key;
  return locale === 'zh' ? hit.zh : hit.en;
}

/**
 * Formal Pit Scout workspace replicating `PitScoutView` + `PitScoutFormDrawer`,
 * live-linked to `calculateBragIndex` (`Realistic` vs `Mythical`).
 */
export function DemoPitScoutPanel({ locale }: DemoPitScoutPanelProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();

  const [query, setQuery] = useState('');
  const [chassisFilter, setChassisFilter] = useState<string>('all');
  const [editingTeam, setEditingTeam] = useState<number | null>(null);
  const [draft, setDraft] = useState<Partial<PitScoutingRecord>>({});
  const [savedTeam, setSavedTeam] = useState<number | null>(null);

  const filteredPits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sandbox.pitRecords.filter((p) => {
      if (chassisFilter !== 'all' && p.chassisSize !== chassisFilter) return false;
      if (!q) return true;
      return (
        String(p.teamNumber).includes(q) ||
        (p.robotName ?? '').toLowerCase().includes(q) ||
        p.drivetrainType.toLowerCase().includes(q)
      );
    });
  }, [sandbox.pitRecords, query, chassisFilter]);

  const startEdit = (pit: PitScoutingRecord) => {
    setEditingTeam(pit.teamNumber);
    setSavedTeam(null);
    setDraft({
      drivetrainType: pit.drivetrainType,
      weightLbs: pit.weightLbs,
      chassisSize: pit.chassisSize ?? 'standard_mid',
      launcherType: pit.launcherType,
      flowerMechanism: pit.flowerMechanism,
      claimedTotalScore: pit.claimedTotalScore,
      hasDescoreMech: Boolean(pit.hasDescoreMech),
      hasApriltagVision: Boolean(pit.hasApriltagVision),
    });
  };

  const handleSaveDrawer = () => {
    if (editingTeam === null) return;
    sandbox.upsertPitRecord(editingTeam, draft);
    setSavedTeam(editingTeam);
    setEditingTeam(null);
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Header & Filter Bar */}
      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-5 space-y-4 shadow-[inset_0_1px_0_var(--specular-highlight)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="mono-micro-label text-[var(--signal-live-ink)]">
              {isZh ? '展位侦察 · BRAG INDEX 现实审计' : 'PIT SCOUTING · BRAG INDEX REALITY AUDIT'}
            </div>
            <h2 className="mt-1 text-lg sm:text-xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
              {isZh
                ? '车体占地、重量、机构档案与自报对比实测核验'
                : 'Robot Hardware Traits, Chassis Footprint & Claimed vs. Match Actuals'}
            </h2>
          </div>

          <div className="relative w-full md:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--muted-foreground)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜索队号或机器人名称...' : 'Filter team # or robot...'}
              aria-label={isZh ? '搜索 Pit 队伍' : 'Search Pit teams'}
              className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] pl-8 pr-3 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setChassisFilter('all')}
            className={`guide-tab-btn min-h-8 px-3 rounded-lg border font-mono text-[11px] cursor-pointer ${
              chassisFilter === 'all'
                ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
            }`}
          >
            {isZh ? '全部尺寸' : 'All Footprints'}
          </button>
          {CHASSIS_SIZE_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => setChassisFilter(preset.key)}
              className={`guide-tab-btn min-h-8 px-3 rounded-lg border font-mono text-[11px] cursor-pointer ${
                chassisFilter === preset.key
                  ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {isZh ? preset.zh : preset.en}
            </button>
          ))}
        </div>
      </div>

      {savedTeam !== null ? (
        <div
          style={{
            borderColor: 'var(--signal-live-border)',
            backgroundColor: 'var(--signal-live-bg)',
          }}
          className="rounded-lg border px-4 py-2.5 text-xs text-[var(--foreground)] flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
          <span>
            {isZh
              ? `已保存 #${savedTeam} Pit 档案并实时重算 Brag Index`
              : `Saved Pit dossier for #${savedTeam} and recalculated Brag Index.`}
          </span>
        </div>
      ) : null}

      {/* Inline Pit Form Drawer */}
      {editingTeam !== null ? (
        <div className="rounded-xl border border-[var(--signal-live-border)] bg-[var(--card)] p-5 space-y-4 shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--sp-border)]">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span className="font-mono text-sm font-semibold text-[var(--foreground)]">
                {isZh ? `编辑 Pit 展位档案 · #${editingTeam}` : `Pit Form Drawer · Team #${editingTeam}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setEditingTeam(null)}
              className="guide-action-btn min-h-8 px-2.5 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] text-xs text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {isZh ? '取消' : 'Cancel'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '底盘类型' : 'DRIVETRAIN'}
              </span>
              <select
                value={draft.drivetrainType ?? 'mecanum'}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    drivetrainType: e.target.value as PitScoutingRecord['drivetrainType'],
                  }))
                }
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 text-[var(--foreground)]"
              >
                <option value="mecanum">Mecanum</option>
                <option value="swerve">Swerve</option>
                <option value="tank">Tank</option>
                <option value="other">Other</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '实测重量 (lbs)' : 'WEIGHT (LBS)'}
              </span>
              <input
                type="number"
                step="0.5"
                min={5}
                max={60}
                value={draft.weightLbs ?? 28}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, weightLbs: Number(e.target.value) || 0 }))
                }
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 font-mono text-[var(--foreground)]"
              />
            </label>

            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '占地尺寸' : 'FOOTPRINT'}
              </span>
              <select
                value={draft.chassisSize ?? 'standard_mid'}
                onChange={(e) => setDraft((d) => ({ ...d, chassisSize: e.target.value }))}
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 text-[var(--foreground)]"
              >
                {CHASSIS_SIZE_PRESETS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {isZh ? c.zh : c.en}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '自述预期总分 (Brag)' : 'CLAIMED TOTAL SCORE'}
              </span>
              <input
                type="number"
                min={0}
                max={300}
                value={draft.claimedTotalScore ?? 80}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, claimedTotalScore: Number(e.target.value) || 0 }))
                }
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 font-mono text-[var(--foreground)]"
              />
            </label>

            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '发射机构' : 'LAUNCHER'}
              </span>
              <select
                value={draft.launcherType ?? 'dual_flywheel'}
                onChange={(e) => setDraft((d) => ({ ...d, launcherType: e.target.value }))}
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 text-[var(--foreground)]"
              >
                {LAUNCHER_PRESETS.map((l) => (
                  <option key={l.key} value={l.key}>
                    {isZh ? l.zh : l.en}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="mono-micro-label text-[var(--muted-foreground)] block">
                {isZh ? '花朵机构' : 'FLOWER MECH'}
              </span>
              <select
                value={draft.flowerMechanism ?? 'vertical_lift'}
                onChange={(e) => setDraft((d) => ({ ...d, flowerMechanism: e.target.value }))}
                className="w-full min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 text-[var(--foreground)]"
              >
                {FLOWER_PRESETS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {isZh ? f.zh : f.en}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 text-[var(--foreground)] cursor-pointer self-end min-h-9">
              <span>{isZh ? 'G418 掏球拆台' : 'Bottom Descore (G418)'}</span>
              <input
                type="checkbox"
                checked={Boolean(draft.hasDescoreMech)}
                onChange={(e) => setDraft((d) => ({ ...d, hasDescoreMech: e.target.checked }))}
                className="h-4 w-4 accent-[#00c758]"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 text-[var(--foreground)] cursor-pointer self-end min-h-9">
              <span>{isZh ? 'AprilTag 视觉' : 'AprilTag Vision'}</span>
              <input
                type="checkbox"
                checked={Boolean(draft.hasApriltagVision)}
                onChange={(e) => setDraft((d) => ({ ...d, hasApriltagVision: e.target.checked }))}
                className="h-4 w-4 accent-[#00c758]"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSaveDrawer}
              className="guide-action-btn min-h-10 px-5 py-2 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-xs font-semibold text-[#000101] hover:brightness-105 cursor-pointer"
            >
              {isZh ? '保存 Pit 记录并重算' : 'Save Pit Record'}
            </button>
          </div>
        </div>
      ) : null}

      {/* Team Pit Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredPits.map((pit) => {
          const brag = sandbox.bragByTeam[pit.teamNumber];
          const isRealistic = brag?.tier === 'realistic';
          const isMythical = brag?.tier === 'mythical';

          return (
            <article
              key={pit.id}
              className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-base font-semibold text-[var(--foreground)]">
                      #{pit.teamNumber}{' '}
                      <span className="font-normal text-xs text-[var(--text-secondary)]">
                        · {pit.robotName || 'Robot'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-mono">
                      <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5 text-[var(--foreground)]">
                        {pit.drivetrainType}
                      </span>
                      <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5 text-[var(--foreground)]">
                        {pit.weightLbs} lbs
                      </span>
                      <span className="rounded border border-[var(--sp-border)] bg-[var(--secondary)] px-2 py-0.5 text-[var(--text-body)]">
                        {findLabel(CHASSIS_SIZE_PRESETS, pit.chassisSize, locale)}
                      </span>
                    </div>
                  </div>

                  {brag ? (
                    <span
                      style={{
                        borderColor: isRealistic
                          ? 'var(--signal-live-border)'
                          : isMythical
                            ? 'var(--status-danger-border)'
                            : 'var(--status-warn-border)',
                        backgroundColor: isRealistic
                          ? 'var(--signal-live-bg)'
                          : isMythical
                            ? 'var(--status-danger-bg)'
                            : 'var(--status-warn-bg)',
                        color: isRealistic
                          ? 'var(--signal-live-ink)'
                          : isMythical
                            ? 'var(--status-danger-fg)'
                            : 'var(--status-warn-fg)',
                      }}
                      className="shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium"
                    >
                      {brag.overallRatio.toFixed(2)}x {brag.tier.toUpperCase()}
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3 text-xs">
                  <div>
                    <div className="mono-micro-label text-[var(--muted-foreground)]">
                      {isZh ? '发射机构' : 'LAUNCHER'}
                    </div>
                    <div className="mt-0.5 text-[var(--foreground)] truncate">
                      {findLabel(LAUNCHER_PRESETS, pit.launcherType, locale)}
                    </div>
                  </div>
                  <div>
                    <div className="mono-micro-label text-[var(--muted-foreground)]">
                      {isZh ? '花朵机构' : 'FLOWER MECH'}
                    </div>
                    <div className="mt-0.5 text-[var(--foreground)] truncate">
                      {findLabel(FLOWER_PRESETS, pit.flowerMechanism, locale)}
                    </div>
                  </div>
                  <div>
                    <div className="mono-micro-label text-[var(--muted-foreground)]">
                      {isZh ? '自报总分' : 'CLAIMED TOTAL'}
                    </div>
                    <div className="mt-0.5 font-mono text-[var(--foreground)]">
                      {pit.claimedTotalScore} pts
                    </div>
                  </div>
                  <div>
                    <div className="mono-micro-label text-[var(--muted-foreground)]">
                      {isZh ? '实测验真' : 'VERIFICATION'}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1 font-mono text-[10.5px]">
                      {brag?.flowerVerified ? (
                        <span className="text-[var(--signal-live-ink)] inline-flex items-center gap-0.5">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          Flower
                        </span>
                      ) : null}
                      {brag?.parkVerified ? (
                        <span className="text-[var(--signal-live-ink)] inline-flex items-center gap-0.5">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Park
                        </span>
                      ) : null}
                      {!brag?.flowerVerified && !brag?.parkVerified ? (
                        <span className="text-[var(--muted-foreground)]">--</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => startEdit(pit)}
                className="guide-action-btn w-full inline-flex items-center justify-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                <span>{isZh ? '查看 / 编辑 Pit 数据' : 'View / Edit Pit Data'}</span>
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
