import { useMemo, useState } from 'react';
import { Ban, CheckCircle2, Code2, ShieldAlert, Tag, X } from 'lucide-react';
import formulaConformanceJson from '@shared/formula-conformance-cases.json';
import {
  ALLOWED_FORMULA_FUNCTIONS,
  FORMULA_TEMPLATES,
  parseFormula,
  validateFormulaGraph,
} from '@sp27/utils/formula/index';
import type { AdvancementStatus, BragTier, CustomFieldDefinition, RankingRow } from '@sp27/types';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

type RankingsSortKey = 'spNpOpr' | 'advancementPoints' | 'avgRating' | 'predictCycleTime' | 'avgMobilityRpPts';

interface ConformanceCaseShape {
  readonly name: string;
  readonly target: string;
  readonly expr: string;
  readonly expectedValue?: number;
  readonly expectedErrorCode?: string;
}

const VALID_CONFORMANCE_TEAM_CASES: readonly ConformanceCaseShape[] = (
  formulaConformanceJson.validCases as ConformanceCaseShape[]
).filter((c) => c.target === 'TEAM' || !c.expr.includes('match.') && !c.expr.includes('pit.') && !c.expr.includes('cf.') && !c.expr.includes('formula.'));

const INVALID_CONFORMANCE_CASES: readonly ConformanceCaseShape[] = (
  formulaConformanceJson.invalidCases as ConformanceCaseShape[]
).slice(0, 6);

const TEAM_FORMULA_TEMPLATES = FORMULA_TEMPLATES.filter(
  (tpl) => tpl.target === 'TEAM' && typeof tpl.formulaExpr === 'string',
);

const QUICK_TAG_PRESETS = ['1st Pick', 'Swarm RP', 'Fast Cycle', 'Watch Brag', 'Defense'] as const;

function advancementBadgeStyle(status?: AdvancementStatus): string {
  switch (status) {
    case 'ADVANCING':
    case 'ALREADY_ADVANCING':
      return 'border-[#00c758]/45 bg-[#00c758]/14 text-[#00c758]';
    case 'BUBBLE':
    case 'COMPETING':
      return 'border-amber-300/35 bg-amber-300/10 text-amber-200';
    case 'DECLINED':
    case 'INELIGIBLE':
      return 'border-rose-400/35 bg-rose-500/10 text-rose-200';
    default:
      return 'border-white/[0.10] bg-[#07090d] text-[#9e998e]';
  }
}

function bragBadgeStyle(tier?: BragTier): string {
  switch (tier) {
    case 'realistic':
      return 'border-[#00c758]/40 bg-[#00c758]/12 text-[#00c758]';
    case 'optimistic':
      return 'border-indigo-400/35 bg-indigo-400/12 text-indigo-200';
    case 'overclaimed':
      return 'border-amber-300/40 bg-amber-300/12 text-amber-200';
    case 'mythical':
      return 'border-rose-400/45 bg-rose-500/14 text-rose-200';
    default:
      return 'border-white/[0.10] bg-[#07090d] text-[#9e998e]';
  }
}

export interface RankingsFormulaPanelProps {
  readonly locale: PortalLocale;
}

export function RankingsFormulaPanel({ locale }: RankingsFormulaPanelProps) {
  const sandbox = usePortalSandbox();
  const isZh = locale === 'zh';

  const [sortBy, setSortBy] = useState<RankingsSortKey>('spNpOpr');
  const [customTagInput, setCustomTagInput] = useState('');
  const [formulaExpr, setFormulaExpr] = useState<string>(
    TEAM_FORMULA_TEMPLATES[0]?.formulaExpr ??
      'ROUND(opr.np * 0.7 + NORM(COALESCE(official.advancementPoints, 0), 0, 100) * 0.3, 1)',
  );
  const [savedColNotice, setSavedColNotice] = useState<string | null>(null);

  const teamNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const t of sandbox.officialTeams) {
      map.set(t.teamNumber, t.nameFull);
    }
    return map;
  }, [sandbox.officialTeams]);

  const sortedRankings = useMemo(() => {
    const list = [...sandbox.rankings];
    list.sort((a: RankingRow, b: RankingRow) => {
      if (sortBy === 'predictCycleTime') {
        const av = a.predictCycleTime ?? 999;
        const bv = b.predictCycleTime ?? 999;
        return av - bv;
      }
      if (sortBy === 'advancementPoints') {
        return (b.advancementPoints ?? 0) - (a.advancementPoints ?? 0);
      }
      if (sortBy === 'avgMobilityRpPts') {
        return (b.avgMobilityRpPts ?? 0) - (a.avgMobilityRpPts ?? 0);
      }
      if (sortBy === 'avgRating') {
        return b.avgRating - a.avgRating;
      }
      return (b.spNpOpr ?? 0) - (a.spNpOpr ?? 0);
    });
    return list;
  }, [sandbox.rankings, sortBy]);

  // Real AST parse + 3-color DFS cycle check
  const astInspection = useMemo(() => {
    const parsed = parseFormula(formulaExpr, 'TEAM');
    const probeField: CustomFieldDefinition = {
      id: 'cf-sandbox-probe',
      eventId: sandbox.event.id,
      target: 'TEAM',
      phase: 'strategy',
      name: 'Sandbox Probe',
      fieldKey: 'sandbox_probe',
      fieldType: 'formula',
      required: false,
      formulaExpr,
      orderSeq: 99,
      isActive: true,
    };
    const graphCheck = parsed.valid
      ? validateFormulaGraph(probeField, sandbox.customFields)
      : { valid: false, errorCode: parsed.errorCode, error: parsed.error };

    const perTeamResults = sortedRankings.map((row) => ({
      teamNumber: row.teamNumber,
      result: sandbox.evaluateFormulaExpr(formulaExpr, row.teamNumber),
    }));

    return {
      parsed,
      graphCheck,
      perTeamResults,
    };
  }, [formulaExpr, sandbox, sortedRankings]);

  const selectedTags = useMemo(
    () => sandbox.teamTags.filter((t) => t.teamNumber === sandbox.selectedTeamNumber),
    [sandbox.teamTags, sandbox.selectedTeamNumber],
  );

  const selectedPit = useMemo(
    () => sandbox.pitRecords.find((p) => p.teamNumber === sandbox.selectedTeamNumber),
    [sandbox.pitRecords, sandbox.selectedTeamNumber],
  );

  const selectedBrag = sandbox.bragByTeam[sandbox.selectedTeamNumber];
  const isSelectedBanned = sandbox.bannedTeams.includes(sandbox.selectedTeamNumber);

  const handleAddCustomTag = () => {
    const trimmed = customTagInput.trim();
    if (!trimmed) return;
    sandbox.toggleTeamTag(sandbox.selectedTeamNumber, trimmed, 'green');
    setCustomTagInput('');
  };

  const handleSaveAsCustomColumn = () => {
    if (!astInspection.parsed.valid || !astInspection.graphCheck.valid) return;
    const key = `portal_metric_${sandbox.customFields.length + 1}`;
    sandbox.addCustomField({
      name: isZh ? `自定义公式 #${sandbox.customFields.length + 1}` : `Formula Metric #${sandbox.customFields.length + 1}`,
      fieldKey: key,
      target: 'TEAM',
      fieldType: 'formula',
      formulaExpr,
    });
    setSavedColNotice(key);
    window.setTimeout(() => setSavedColNotice(null), 2400);
  };

  return (
    <div className="slice-panel-enter space-y-6">
      {/* Sort Bar + Live Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <span className="mono-micro-label text-[#757168]">
            SP-NP OPR · RULE A215 (ALPHA=1.07) · BRAG INDEX · {ALLOWED_FORMULA_FUNCTIONS.size} AST FUNCS
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[#ecebe7]">
            {isZh
              ? '实时战力榜单、晋级积分、吹牛审计与同构公式实验室'
              : 'Live Rankings, Rule A215 Advancement, Brag Audit & Formula AST Lab'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={isZh ? '排序维度' : 'Sort rankings by'}>
          {(
            [
              { id: 'spNpOpr', label: 'SP-NP OPR' },
              { id: 'advancementPoints', label: isZh ? '晋级分 A215' : 'Adv. Pts' },
              { id: 'avgRating', label: isZh ? '侦察均值' : 'Avg Score' },
              { id: 'predictCycleTime', label: isZh ? '循环耗时' : 'Cycle (s)' },
              { id: 'avgMobilityRpPts', label: 'Swarm RP' },
            ] as const
          ).map((opt) => {
            const active = sortBy === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`rounded-md border px-2.5 py-1.5 font-mono text-[11px] slice-transition-card cursor-pointer min-h-8 ${
                  active
                    ? 'border-[#00c758]/45 bg-[#00c758]/12 text-[#ecebe7]'
                    : 'border-white/[0.08] bg-[#040608] text-[#9e998e] hover:text-[#ecebe7]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop Table (>= 768px) */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-white/[0.08] bg-[#020204]/90">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.08] bg-[#040608] font-mono text-[10px] uppercase tracking-[0.12em] text-[#757168]">
              <th className="py-2.5 px-3">{isZh ? '队伍' : 'Team'}</th>
              <th className="py-2.5 px-3">SP-NP OPR</th>
              <th className="py-2.5 px-3">{isZh ? 'A215 晋级' : 'Rule A215'}</th>
              <th className="py-2.5 px-3">Predict Cycle</th>
              <th className="py-2.5 px-3">Mobility RP</th>
              <th className="py-2.5 px-3">Brag Index</th>
              <th className="py-2.5 px-3 text-right">{isZh ? '操作' : 'Controls'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06] text-xs">
            {sortedRankings.map((row) => {
              const adv = sandbox.advancementMap.get(row.teamNumber);
              const brag = sandbox.bragByTeam[row.teamNumber];
              const isSelected = sandbox.selectedTeamNumber === row.teamNumber;
              const isBanned = sandbox.bannedTeams.includes(row.teamNumber);
              const tags = sandbox.teamTags.filter((t) => t.teamNumber === row.teamNumber);
              return (
                <tr
                  key={row.teamNumber}
                  onClick={() => sandbox.setSelectedTeamNumber(row.teamNumber)}
                  className={`cursor-pointer slice-transition-card ${
                    isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.025]'
                  } ${isBanned ? 'opacity-65' : ''}`}
                >
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#ecebe7]">#{row.teamNumber}</span>
                      <span className="text-[#9e998e] truncate max-w-[130px]">
                        {teamNameMap.get(row.teamNumber) ?? ''}
                      </span>
                      {isBanned ? (
                        <span className="rounded border border-rose-400/40 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-rose-200">
                          BANNED
                        </span>
                      ) : null}
                    </div>
                    {tags.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {tags.map((tag) => (
                          <span
                            key={tag.id}
                            className="rounded border border-white/[0.08] bg-[#07090d] px-1.5 py-0.5 font-mono text-[9.5px] text-[#b5b0a6]"
                          >
                            {tag.tag}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <div className="text-[#ecebe7]">{(row.spNpOpr ?? 0).toFixed(1)}</div>
                    <div className="text-[10px] text-[#757168]">{row.spNpOprConfidence ?? 'scout_only'}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-mono text-[#ecebe7]">
                      {adv?.totalAdvancementPoints ?? row.advancementPoints ?? 0} pts
                    </div>
                    <span
                      className={`mt-0.5 inline-block rounded border px-1.5 py-0.5 font-mono text-[9.5px] ${advancementBadgeStyle(
                        adv?.advancementStatus ?? row.advancementStatus,
                      )}`}
                    >
                      {adv?.rolledDown ? 'ROLLED DOWN' : adv?.advancementStatus ?? row.advancementStatus ?? 'COMPETING'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <div className="text-[#ecebe7]">
                      {row.predictCycleTime !== null && row.predictCycleTime !== undefined
                        ? `${row.predictCycleTime.toFixed(1)}s`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-[#757168]">
                      {row.estimatedMaxCycles ? `~${row.estimatedMaxCycles.toFixed(1)} cyc` : 'need >=6'}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    <span
                      className={
                        (row.avgMobilityRpPts ?? 0) >= 8
                          ? 'text-[#00c758]'
                          : 'text-[#b5b0a6]'
                      }
                    >
                      {(row.avgMobilityRpPts ?? 0).toFixed(1)} / 13
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${bragBadgeStyle(
                        brag?.tier,
                      )}`}
                    >
                      {brag ? `${brag.tier} (${brag.overallRatio.toFixed(2)}x)` : 'pending'}
                    </span>
                    {brag?.flowerVerified || brag?.parkVerified ? (
                      <div className="mt-1 flex gap-1.5 font-mono text-[9.5px] text-[#9e998e]">
                        {brag.flowerVerified ? <span>🌸 Flower</span> : null}
                        {brag.parkVerified ? <span>✅ Park</span> : null}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        sandbox.toggleBanTeam(row.teamNumber);
                      }}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] slice-transition-card cursor-pointer min-h-7 ${
                        isBanned
                          ? 'border-[#00c758]/40 bg-[#00c758]/10 text-[#00c758]'
                          : 'border-white/[0.10] bg-[#07090d] text-[#9e998e] hover:text-rose-200 hover:border-rose-400/40'
                      }`}
                    >
                      <Ban className="h-3 w-3" aria-hidden="true" />
                      <span>{isBanned ? (isZh ? '解封' : 'Unban') : isZh ? '拉黑' : 'Ban'}</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card List (< 768px) — Zero horizontal overflow */}
      <div className="md:hidden space-y-2.5">
        {sortedRankings.map((row) => {
          const adv = sandbox.advancementMap.get(row.teamNumber);
          const brag = sandbox.bragByTeam[row.teamNumber];
          const isSelected = sandbox.selectedTeamNumber === row.teamNumber;
          const isBanned = sandbox.bannedTeams.includes(row.teamNumber);
          return (
            <div
              key={row.teamNumber}
              onClick={() => sandbox.setSelectedTeamNumber(row.teamNumber)}
              className={`rounded-xl border p-3.5 slice-transition-card ${
                isSelected
                  ? 'border-[#00c758]/40 bg-[#07090d]'
                  : 'border-white/[0.08] bg-[#020204]/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-semibold text-sm text-[#ecebe7]">#{row.teamNumber}</span>
                  <span className="text-xs text-[#9e998e] truncate">{teamNameMap.get(row.teamNumber) ?? ''}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    sandbox.toggleBanTeam(row.teamNumber);
                  }}
                  className="rounded border border-white/[0.10] bg-[#040608] px-2 py-1 font-mono text-[10px] text-[#9e998e]"
                >
                  {isBanned ? (isZh ? '解封' : 'Unban') : isZh ? '拉黑' : 'Ban'}
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="text-[#a8a39a]">OPR: <span className="text-[#ecebe7]">{(row.spNpOpr ?? 0).toFixed(1)}</span></div>
                <div className="text-[#a8a39a]">A215: <span className="text-[#ecebe7]">{adv?.totalAdvancementPoints ?? 0}</span></div>
                <div className="text-[#a8a39a]">Cycle: <span className="text-[#ecebe7]">{row.predictCycleTime ? `${row.predictCycleTime.toFixed(1)}s` : '—'}</span></div>
                <div>
                  <span className={`inline-block rounded border px-1.5 py-0.5 text-[9.5px] uppercase ${bragBadgeStyle(brag?.tier)}`}>
                    {brag ? `${brag.tier} ${brag.overallRatio.toFixed(2)}x` : 'pending'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Tagging + Selected Team Pit/Brag Inspector & Formula AST Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.25fr] gap-5">
        {/* Selected Team Tactical Tag & Brag Card */}
        <div className="rounded-xl border border-white/[0.09] bg-[#020204]/90 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="mono-micro-label text-[#757168]">
                {isZh ? '队伍标签与展位核验' : 'TACTICAL TAGS & BRAG AUDIT'}
              </span>
              <div className="mt-1 flex items-center gap-2">
                <span className="font-mono text-base font-semibold text-[#ecebe7]">
                  #{sandbox.selectedTeamNumber}
                </span>
                <span className="text-xs text-[#9e998e]">
                  {teamNameMap.get(sandbox.selectedTeamNumber)}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => sandbox.toggleBanTeam(sandbox.selectedTeamNumber)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] slice-transition-card cursor-pointer min-h-8 ${
                isSelectedBanned
                  ? 'border-rose-400/45 bg-rose-500/14 text-rose-200'
                  : 'border-white/[0.10] bg-[#07090d] text-[#b5b0a6] hover:text-[#ecebe7]'
              }`}
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSelectedBanned ? (isZh ? '已列入禁选' : 'Banned') : isZh ? 'Host 禁选' : 'Host Ban'}</span>
            </button>
          </div>

          {/* Pit & Brag Telemetry Summary */}
          <div className="rounded-lg border border-white/[0.07] bg-[#040608] p-3 font-mono text-[11px] space-y-1.5">
            <div className="flex items-center justify-between text-[#a8a39a]">
              <span>{isZh ? '展位自报总分 (Pit Claimed)' : 'Pit Claimed Total'}</span>
              <span className="text-[#ecebe7]">{selectedPit?.claimedTotalScore ?? '—'} pts</span>
            </div>
            <div className="flex items-center justify-between text-[#a8a39a]">
              <span>{isZh ? 'Brag Index 审计等级' : 'Brag Index Tier'}</span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] uppercase ${bragBadgeStyle(selectedBrag?.tier)}`}>
                {selectedBrag ? `${selectedBrag.tier} (${selectedBrag.overallRatio.toFixed(2)}x)` : 'pending'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 pt-1 text-[10px] text-[#9e998e]">
              <span>{selectedPit?.drivetrainType ?? 'mecanum'}</span>
              <span>· {selectedPit?.weightLbs ?? 28} lbs</span>
              <span>· {selectedBrag?.flowerVerified ? '🌸 Flower Verified' : 'Flower Unverified'}</span>
              <span>· {selectedBrag?.parkVerified ? '✅ Park Verified' : 'Park Unverified'}</span>
            </div>
          </div>

          {/* Active Tags + Quick Presets */}
          <div>
            <div className="mono-micro-label text-[#757168] mb-2">
              {isZh ? '点击切换标签' : 'TOGGLE TEAM TAGS'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TAG_PRESETS.map((preset) => {
                const active = selectedTags.some((t) => t.tag.toLowerCase() === preset.toLowerCase());
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => sandbox.toggleTeamTag(sandbox.selectedTeamNumber, preset, 'blue')}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[10.5px] slice-transition-card cursor-pointer ${
                      active
                        ? 'border-[#00c758]/45 bg-[#00c758]/14 text-[#ecebe7]'
                        : 'border-white/[0.08] bg-[#040608] text-[#9e998e] hover:text-[#ecebe7]'
                    }`}
                  >
                    <Tag className="h-3 w-3" aria-hidden="true" />
                    <span>{preset}</span>
                  </button>
                );
              })}
              {selectedTags
                .filter((t) => !QUICK_TAG_PRESETS.some((p) => p.toLowerCase() === t.tag.toLowerCase()))
                .map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => sandbox.toggleTeamTag(sandbox.selectedTeamNumber, tag.tag)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#00c758]/40 bg-[#00c758]/10 px-2 py-1 font-mono text-[10.5px] text-[#ecebe7] cursor-pointer"
                  >
                    <span>{tag.tag}</span>
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                ))}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddCustomTag();
                }}
                placeholder={isZh ? '输入自定义战术标签...' : 'Add custom tactical tag...'}
                aria-label={isZh ? '自定义战术标签' : 'Custom tactical tag'}
                className="flex-1 min-w-0 rounded-lg border border-white/[0.10] bg-[#040608] px-3 py-1.5 text-xs text-[#ecebe7] placeholder:text-[#757168] focus:border-[#00c758]/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomTag}
                className="rounded-lg border border-white/[0.14] bg-[#07090d] px-3 py-1.5 font-mono text-xs text-[#ecebe7] hover:border-[#00c758]/45 slice-transition-card cursor-pointer"
              >
                {isZh ? '添加' : 'Add'}
              </button>
            </div>
          </div>
        </div>

        {/* Formula AST Sandbox */}
        <div className="rounded-xl border border-white/[0.09] bg-[#020204]/90 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-[#00c758]" aria-hidden="true" />
              <span className="mono-micro-label text-[#ecebe7]">
                ISOMORPHIC AST FORMULA SANDBOX (NO EVAL · 3-COLOR DFS)
              </span>
            </div>
            <span className="font-mono text-[10px] text-[#757168]">
              max depth 20 · {ALLOWED_FORMULA_FUNCTIONS.size} funcs
            </span>
          </div>

          {/* Preset Selector Chips */}
          <div className="flex flex-wrap gap-1.5">
            {TEAM_FORMULA_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setFormulaExpr(tpl.formulaExpr ?? '')}
                className={`rounded-md border px-2 py-1 font-mono text-[10px] slice-transition-card cursor-pointer ${
                  formulaExpr === tpl.formulaExpr
                    ? 'border-[#00c758]/45 bg-[#00c758]/14 text-[#ecebe7]'
                    : 'border-white/[0.08] bg-[#040608] text-[#9e998e] hover:text-[#ecebe7]'
                }`}
              >
                {tpl.name}
              </button>
            ))}
            {VALID_CONFORMANCE_TEAM_CASES.slice(0, 2).map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => setFormulaExpr(c.expr)}
                className="rounded-md border border-white/[0.08] bg-[#040608] px-2 py-1 font-mono text-[10px] text-indigo-200 hover:border-indigo-400/40 slice-transition-card cursor-pointer"
              >
                spec: {c.name}
              </button>
            ))}
            {INVALID_CONFORMANCE_CASES.slice(1, 3).map((c) => (
              <button
                key={c.name}
                type="button"
                onClick={() => setFormulaExpr(c.expr)}
                className="rounded-md border border-rose-400/25 bg-rose-500/8 px-2 py-1 font-mono text-[10px] text-rose-200 hover:border-rose-400/45 slice-transition-card cursor-pointer"
              >
                test reject: {c.expr}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setFormulaExpr('formula.sandbox_probe + 1')}
              className="rounded-md border border-amber-300/25 bg-amber-300/8 px-2 py-1 font-mono text-[10px] text-amber-200 hover:border-amber-300/50 slice-transition-card cursor-pointer"
            >
              test DFS cycle
            </button>
          </div>

          {/* Expression Editor */}
          <div>
            <label htmlFor="portal-formula-ast-input" className="sr-only">
              {isZh ? '公式表达式' : 'Formula AST expression'}
            </label>
            <input
              id="portal-formula-ast-input"
              type="text"
              value={formulaExpr}
              onChange={(e) => setFormulaExpr(e.target.value)}
              spellCheck={false}
              className="w-full rounded-lg border border-white/[0.12] bg-[#040608] px-3 py-2 font-mono text-xs text-[#ecebe7] focus:border-[#00c758]/60 focus:outline-none"
            />
          </div>

          {/* AST Validation Status Banner */}
          {astInspection.parsed.valid && astInspection.graphCheck.valid ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#00c758]/35 bg-[#00c758]/10 px-3 py-2 font-mono text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-[#00c758]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  AST VALID · {astInspection.parsed.dependencies.length} dep(s)
                  {astInspection.parsed.dependencies.length > 0
                    ? ` (${astInspection.parsed.dependencies.join(', ')})`
                    : ''}
                </span>
              </span>
              <button
                type="button"
                onClick={handleSaveAsCustomColumn}
                className="rounded border border-[#00c758]/45 bg-[#040608] px-2 py-0.5 text-[10px] text-[#ecebe7] hover:bg-[#00c758]/20 slice-transition-card cursor-pointer"
              >
                {savedColNotice
                  ? isZh
                    ? `已添加 ${savedColNotice}`
                    : `Added ${savedColNotice}`
                  : isZh
                    ? '+ 存为自定义列'
                    : '+ Save Custom Field'}
              </button>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-500/12 px-3 py-2 font-mono text-[11px] text-rose-200">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 break-words">
                <span className="font-semibold">
                  {astInspection.parsed.errorCode || astInspection.graphCheck.errorCode || 'AST_REJECTED'}:
                </span>{' '}
                <span>{astInspection.parsed.error || astInspection.graphCheck.error}</span>
              </div>
            </div>
          )}

          {/* Live Evaluated Outputs Across Sandbox Teams */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {astInspection.perTeamResults.map(({ teamNumber, result }) => {
              const isSelected = teamNumber === sandbox.selectedTeamNumber;
              return (
                <div
                  key={teamNumber}
                  className={`rounded-lg border px-2.5 py-2 font-mono text-[11px] ${
                    isSelected
                      ? 'border-[#00c758]/45 bg-[#07090d]'
                      : 'border-white/[0.07] bg-[#040608]'
                  }`}
                >
                  <div className="text-[10px] text-[#757168]">#{teamNumber}</div>
                  <div className="mt-0.5 text-sm font-medium text-[#ecebe7]">
                    {result.valid && result.value !== null ? result.value.toFixed(2) : 'ERR / NULL'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
