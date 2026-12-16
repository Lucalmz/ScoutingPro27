import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import { CHASSIS_SIZE_PRESETS, FLOWER_PRESETS, LAUNCHER_PRESETS } from '@sp27/constants/pitScoutPresets';
import type { ScoutingRecord } from '@sp27/types';
import { calcMatchPredictCycleTime } from '@sp27/utils/analytics/predictCycleTime';
import { calcBiobuzzEndgameScore } from '@sp27/utils/analytics/rankings';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface InteractiveMatchScorerProps {
  readonly locale: PortalLocale;
  readonly modeLabel: string;
  readonly defaultMatchNumber?: number;
  readonly defaultTeamNumber?: number;
  readonly defaultAllianceColor?: 'red' | 'blue';
  readonly showScheduleBanner?: boolean;
  readonly onSubmitted?: (record: ScoutingRecord) => void;
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function findPresetLabel(
  presets: readonly { key: string; zh: string; en: string }[],
  key: string | undefined,
  locale: PortalLocale,
): string {
  if (!key) return '--';
  const match = presets.find((p) => p.key === key);
  if (!match) return key;
  return locale === 'zh' ? match.zh : match.en;
}

/**
 * Real BIOBUZZ 2026-2027 Interactive Match Scorer + PhaseCycleTracker.
 * Reuses calcBiobuzzEndgameScore & calcMatchPredictCycleTime directly from @sp27/utils/analytics/*.
 */
export function InteractiveMatchScorer({
  locale,
  modeLabel,
  defaultMatchNumber = 6,
  defaultTeamNumber = 27570,
  defaultAllianceColor = 'red',
  showScheduleBanner = true,
  onSubmitted,
}: InteractiveMatchScorerProps) {
  const isZh = locale === 'zh';
  const sandbox = usePortalSandbox();

  // Section 1: Pre-Match Setup
  const [scoutingMode, setScoutingMode] = useState<'single' | 'alliance'>('single');
  const [allianceColor, setAllianceColor] = useState<'red' | 'blue'>(defaultAllianceColor);
  const [tournamentLevel, setTournamentLevel] = useState<'QUALIFICATION' | 'PLAYOFF'>('QUALIFICATION');
  const [matchNumber, setMatchNumber] = useState<number>(defaultMatchNumber);
  const [teamNumber, setTeamNumber] = useState<number>(defaultTeamNumber);

  // Section 2: Autonomous (30s)
  const [autoBalls, setAutoBalls] = useState<number>(3);
  const [autoLeave, setAutoLeave] = useState<boolean>(true);
  const [autoPark, setAutoPark] = useState<boolean>(true);

  // Section 3: TeleOp PhaseCycleTracker (2m)
  const [teleopCycles, setTeleopCycles] = useState<number[]>([3]);
  const [teleopMissedCycles, setTeleopMissedCycles] = useState<number[]>([0]);
  const [teleopCycleTimestamps, setTeleopCycleTimestamps] = useState<number[]>(() => [Date.now() - 9500]);
  const [cycleHistory, setCycleHistory] = useState<Array<'hit' | 'miss'>>(['hit', 'hit', 'hit']);
  const [zeroShotGuardMsg, setZeroShotGuardMsg] = useState<string | null>(null);
  const lastStampRef = useRef<number>(Date.now());

  // Section 4: BIOBUZZ Endgame (Last 60s)
  const [flowerNectars, setFlowerNectars] = useState<number>(2);
  const [flowerBottomBonusCount, setFlowerBottomBonusCount] = useState<number>(1);
  const [flowerPollens, setFlowerPollens] = useState<number>(2);
  const [gardenBalls, setGardenBalls] = useState<number>(2);
  const [teleopPark, setTeleopPark] = useState<boolean>(true);
  const [flowerDescore, setFlowerDescore] = useState<boolean>(false);
  const [g410EarlyFlowerFoul, setG410EarlyFlowerFoul] = useState<boolean>(false);
  const [isBroken, setIsBroken] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');

  // Submit State
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [lastSubmitted, setLastSubmitted] = useState<ScoutingRecord | null>(null);

  useEffect(() => {
    setMatchNumber(defaultMatchNumber);
    setTeamNumber(defaultTeamNumber);
    setAllianceColor(defaultAllianceColor);
  }, [defaultMatchNumber, defaultTeamNumber, defaultAllianceColor]);

  // Pit Intel Cross-Check + Brag Index + Ban Check
  const pitIntel = useMemo(
    () => sandbox.pitRecords.find((p) => p.teamNumber === teamNumber),
    [sandbox.pitRecords, teamNumber],
  );
  const bragInfo = sandbox.bragByTeam[teamNumber];
  const isTeamBanned = sandbox.bannedTeams.includes(teamNumber);

  // Monotonic timestamp stamper so even rapid automated clicks yield >0ms intervals for Predict Cycle Time
  const stampCycleNow = useCallback(
    (idx: number, currentTs: number[]): number[] => {
      const next = [...currentTs];
      while (next.length <= idx) {
        next.push(0);
      }
      const prevMax = next.reduce((m, t) => Math.max(m, t), lastStampRef.current);
      const stamp = Math.max(Date.now(), prevMax + 120);
      lastStampRef.current = stamp;
      next[idx] = stamp;
      return next;
    },
    [],
  );

  // PhaseCycleTracker derived stats
  const totalTeleopCycles = teleopCycles.length;
  const totalTeleopBalls = useMemo(
    () => teleopCycles.reduce((acc, n) => acc + (Number(n) || 0), 0),
    [teleopCycles],
  );
  const totalTeleopMissed = useMemo(
    () => teleopMissedCycles.reduce((acc, n) => acc + (Number(n) || 0), 0),
    [teleopMissedCycles],
  );
  const activeIdx = Math.max(0, teleopCycles.length - 1);
  const currentHits = teleopCycles.length > 0 ? (teleopCycles[activeIdx] ?? 0) : 0;
  const currentMisses = teleopCycles.length > 0 ? (teleopMissedCycles[activeIdx] ?? 0) : 0;
  const currentAttempts = currentHits + currentMisses;
  const canStartNewCycle = teleopCycles.length === 0 || currentAttempts > 0;
  const atChamberCap = teleopCycles.length > 0 && currentAttempts >= 4;

  const predictCycleTimeSec = useMemo(
    () => calcMatchPredictCycleTime(teleopCycles, teleopCycleTimestamps),
    [teleopCycles, teleopCycleTimestamps],
  );

  // Live Score Breakdown using exact BIOBUZZ engine
  const autoScore = autoBalls * 3 + (autoLeave ? 3 : 0) + (autoPark ? 5 : 0);
  const teleopScore = totalTeleopBalls * 2;
  const safeBottomBonus = Math.min(flowerBottomBonusCount, flowerNectars);
  const endgameScore = useMemo(
    () =>
      calcBiobuzzEndgameScore({
        teleopPark,
        flowerNectars,
        flowerBottomBonusCount: safeBottomBonus,
        flowerPollens,
        gardenBalls,
      }),
    [teleopPark, flowerNectars, safeBottomBonus, flowerPollens, gardenBalls],
  );
  const totalScore = autoScore + teleopScore + endgameScore;

  // Cycle Tracker Handlers (strictly mirroring usePhaseCycleTracker.ts)
  const handleRecordHit = () => {
    setZeroShotGuardMsg(null);
    if (teleopCycles.length === 0) {
      setTeleopCycles([1]);
      setTeleopMissedCycles([0]);
      setTeleopCycleTimestamps((ts) => stampCycleNow(0, ts));
      setCycleHistory(['hit']);
      return;
    }
    if (currentAttempts >= 4) return;
    setTeleopCycles((prev) => {
      const next = [...prev];
      next[activeIdx] = (next[activeIdx] ?? 0) + 1;
      return next;
    });
    setTeleopCycleTimestamps((ts) => stampCycleNow(activeIdx, ts));
    setCycleHistory((h) => [...h, 'hit']);
  };

  const handleRecordMiss = () => {
    setZeroShotGuardMsg(null);
    if (teleopCycles.length === 0) {
      setTeleopCycles([0]);
      setTeleopMissedCycles([1]);
      setTeleopCycleTimestamps((ts) => stampCycleNow(0, ts));
      setCycleHistory(['miss']);
      return;
    }
    if (currentAttempts >= 4) return;
    setTeleopMissedCycles((prev) => {
      const next = [...prev];
      next[activeIdx] = (next[activeIdx] ?? 0) + 1;
      return next;
    });
    setTeleopCycleTimestamps((ts) => stampCycleNow(activeIdx, ts));
    setCycleHistory((h) => [...h, 'miss']);
  };

  const handlePresetBalls = (val: number) => {
    setZeroShotGuardMsg(null);
    const clamped = clampInt(val, 0, 4);
    if (teleopCycles.length === 0) {
      setTeleopCycles([clamped]);
      setTeleopMissedCycles([0]);
      setTeleopCycleTimestamps((ts) => stampCycleNow(0, ts));
      setCycleHistory(Array.from({ length: clamped }, () => 'hit' as const));
      return;
    }
    const allowedHits = Math.min(clamped, Math.max(0, 4 - currentMisses));
    setTeleopCycles((prev) => {
      const next = [...prev];
      next[activeIdx] = allowedHits;
      return next;
    });
    setTeleopCycleTimestamps((ts) => stampCycleNow(activeIdx, ts));
    setCycleHistory([
      ...Array.from({ length: allowedHits }, () => 'hit' as const),
      ...Array.from({ length: currentMisses }, () => 'miss' as const),
    ]);
  };

  const handleNewCycle = () => {
    if (!canStartNewCycle) {
      setZeroShotGuardMsg(
        isZh
          ? '当前轮次 0 次出手，禁止直接开新轮（请先录入 Hit / Miss 或预设球数）'
          : 'Cannot start next cycle with 0 shots in the active cycle.',
      );
      return;
    }
    setZeroShotGuardMsg(null);
    setTeleopCycles((prev) => [...prev, 0]);
    setTeleopMissedCycles((prev) => [...prev, 0]);
    setCycleHistory([]);
  };

  const handleUndo = () => {
    setZeroShotGuardMsg(null);
    if (teleopCycles.length === 0) return;
    const lastAction = cycleHistory[cycleHistory.length - 1];
    if (lastAction === 'hit' && currentHits > 0) {
      setTeleopCycles((prev) => {
        const next = [...prev];
        next[activeIdx] = (next[activeIdx] ?? 0) - 1;
        return next;
      });
      setCycleHistory((h) => h.slice(0, -1));
      return;
    }
    if (lastAction === 'miss' && currentMisses > 0) {
      setTeleopMissedCycles((prev) => {
        const next = [...prev];
        next[activeIdx] = (next[activeIdx] ?? 0) - 1;
        return next;
      });
      setCycleHistory((h) => h.slice(0, -1));
      return;
    }
    if (currentHits > 0) {
      setTeleopCycles((prev) => {
        const next = [...prev];
        next[activeIdx] = (next[activeIdx] ?? 0) - 1;
        return next;
      });
      return;
    }
    if (currentMisses > 0) {
      setTeleopMissedCycles((prev) => {
        const next = [...prev];
        next[activeIdx] = (next[activeIdx] ?? 0) - 1;
        return next;
      });
      return;
    }
    // Pop empty trailing cycle & timestamp
    setTeleopCycles((prev) => prev.slice(0, -1));
    setTeleopMissedCycles((prev) => prev.slice(0, -1));
    setTeleopCycleTimestamps((ts) => ts.slice(0, Math.max(0, teleopCycles.length - 1)));
    setCycleHistory([]);
  };

  const handleSimulateSixCycles = () => {
    setZeroShotGuardMsg(null);
    const base = Date.now() - 56_000;
    const gaps = [0, 7800, 16900, 25300, 34200, 42800];
    setTeleopCycles([4, 3, 4, 3, 4, 3]);
    setTeleopMissedCycles([0, 0, 1, 0, 0, 0]);
    setTeleopCycleTimestamps(gaps.map((g) => base + g));
    setCycleHistory(['hit', 'hit', 'hit']);
  };

  const handleNectarChange = (nextNectar: number) => {
    const clamped = clampInt(nextNectar, 0, 8);
    setFlowerNectars(clamped);
    if (flowerBottomBonusCount > clamped) {
      setFlowerBottomBonusCount(clamped);
    }
  };

  const handleApplyScheduleBanner = (mNum: number, tNum: number, color: 'red' | 'blue') => {
    setTournamentLevel('QUALIFICATION');
    setMatchNumber(mNum);
    setTeamNumber(tNum);
    setAllianceColor(color);
    setLastSubmitted(null);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const rec = await sandbox.submitMatchRecord({
        matchNumber,
        tournamentLevel,
        teamNumber,
        allianceColor,
        isBroken,
        autoBalls,
        autoLeave,
        autoPark,
        teleopCycles,
        teleopMissedCycles,
        teleopCycleTimestamps,
        teleopPark,
        flowerNectars,
        flowerBottomBonusCount: safeBottomBonus,
        flowerPollens,
        gardenBalls,
        flowerDescore,
        g410EarlyFlowerFoul,
        notes:
          notes.trim() ||
          (isZh
            ? `演练录入 ${tournamentLevel === 'PLAYOFF' ? 'P' : 'Q'}${matchNumber} · #${teamNumber}`
            : `Walkthrough ${tournamentLevel === 'PLAYOFF' ? 'P' : 'Q'}${matchNumber} · #${teamNumber}`),
      });
      setLastSubmitted(rec);
      onSubmitted?.(rec);
    } finally {
      setSubmitting(false);
    }
  };

  const nextAssignment = sandbox.assignments[0];

  return (
    <div className="rounded-xl border border-white/[0.1] bg-[#020204] p-4 sm:p-5 space-y-5 min-w-0">
      {/* Header & 1-Tap Assignment Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 mono-micro-label text-[#00c758]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#00c758]" aria-hidden="true" />
              <span>{modeLabel}</span>
            </span>
            <span className="text-[#757168]" aria-hidden="true">·</span>
            <span className="mono-micro-label text-[#757168]">
              {isZh ? 'BIOBUZZ 2026–2027 真实计分表单' : 'BIOBUZZ 2026–2027 LIVE MATCH FORM'}
            </span>
          </div>
          <h4 className="mt-1.5 text-base font-medium text-[#ecebe7] m-0">
            {isZh
              ? '十秒赛前准备 -> 自动 -> 手动打球轮次 -> 终局提交'
              : '10s Pre-Match -> Auto -> PhaseCycleTracker -> BIOBUZZ Endgame'}
          </h4>
        </div>

        {showScheduleBanner ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                handleApplyScheduleBanner(
                  nextAssignment?.matchNumber ?? 6,
                  nextAssignment?.teamNumber ?? 27570,
                  'red',
                )
              }
              className="guide-action-btn inline-flex items-center gap-2 min-h-9 px-3 py-1.5 rounded-lg border border-[#00c758]/40 bg-[#00c758]/10 text-xs font-mono text-[#ecebe7] hover:border-[#00c758]/70 cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
              <span>
                {isZh
                  ? `一键预填排班: Q${nextAssignment?.matchNumber ?? 6} · 红方 #${nextAssignment?.teamNumber ?? 27570}`
                  : `1-Tap Next Match: Q${nextAssignment?.matchNumber ?? 6} · Red #${nextAssignment?.teamNumber ?? 27570}`}
              </span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Step 1: Pre-Match Setup + Live Pit Cross-Check */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div
          className={`lg:col-span-7 rounded-xl border p-4 space-y-3 min-w-0 transition-[border-color] duration-[240ms] ${
            allianceColor === 'red'
              ? 'border-rose-500/35 bg-[#040608]'
              : 'border-sky-500/35 bg-[#040608]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="mono-micro-label text-[#9e998e]">
              {isZh ? '1 · 赛前 10 秒核对' : '1 · 10-SECOND PRE-MATCH'}
            </span>
            <div className="inline-flex rounded-lg border border-white/[0.1] bg-[#020204] p-0.5">
              {(['single', 'alliance'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={scoutingMode === m}
                  onClick={() => setScoutingMode(m)}
                  className={`guide-tab-btn px-2.5 py-1 rounded-md text-[11px] font-mono cursor-pointer ${
                    scoutingMode === m
                      ? 'bg-[#ecebe7] text-[#000101]'
                      : 'text-[#8e897f] hover:text-[#ecebe7]'
                  }`}
                >
                  {m === 'single' ? (isZh ? '单队 Single' : 'Single') : isZh ? '联盟 Alliance' : 'Alliance'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {/* Alliance Color */}
            <div>
              <div className="mono-micro-label text-[#757168] mb-1">
                {isZh ? '联盟颜色' : 'ALLIANCE'}
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.1] bg-[#020204] p-0.5">
                <button
                  type="button"
                  aria-pressed={allianceColor === 'red'}
                  onClick={() => setAllianceColor('red')}
                  className={`guide-tab-btn min-h-8 rounded text-[11px] font-medium cursor-pointer ${
                    allianceColor === 'red'
                      ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                      : 'text-[#757168] hover:text-[#ecebe7]'
                  }`}
                >
                  {isZh ? '红方' : 'Red'}
                </button>
                <button
                  type="button"
                  aria-pressed={allianceColor === 'blue'}
                  onClick={() => setAllianceColor('blue')}
                  className={`guide-tab-btn min-h-8 rounded text-[11px] font-medium cursor-pointer ${
                    allianceColor === 'blue'
                      ? 'bg-sky-500/25 text-sky-200 border border-sky-500/40'
                      : 'text-[#757168] hover:text-[#ecebe7]'
                  }`}
                >
                  {isZh ? '蓝方' : 'Blue'}
                </button>
              </div>
            </div>

            {/* Level */}
            <div>
              <label
                htmlFor="scorer-level"
                className="block mono-micro-label text-[#757168] mb-1"
              >
                {isZh ? '赛段' : 'LEVEL'}
              </label>
              <select
                id="scorer-level"
                value={tournamentLevel}
                onChange={(e) =>
                  setTournamentLevel(e.target.value === 'PLAYOFF' ? 'PLAYOFF' : 'QUALIFICATION')
                }
                className="w-full min-h-9 rounded-lg border border-white/[0.12] bg-[#020204] px-2.5 text-xs font-mono text-[#ecebe7]"
              >
                <option value="QUALIFICATION">Qual</option>
                <option value="PLAYOFF">Playoff</option>
              </select>
            </div>

            {/* Match # */}
            <div>
              <label
                htmlFor="scorer-match-num"
                className="block mono-micro-label text-[#757168] mb-1"
              >
                {isZh ? '场次编号' : 'MATCH #'}
              </label>
              <input
                id="scorer-match-num"
                type="number"
                min={1}
                max={99}
                value={matchNumber}
                onChange={(e) => setMatchNumber(clampInt(Number(e.target.value), 1, 99))}
                className="w-full min-h-9 rounded-lg border border-white/[0.12] bg-[#020204] px-2.5 text-xs font-mono text-[#ecebe7]"
              />
            </div>

            {/* Team # */}
            <div>
              <label
                htmlFor="scorer-team-num"
                className="block mono-micro-label text-[#757168] mb-1"
              >
                {isZh ? '队伍编号' : 'TEAM #'}
              </label>
              <select
                id="scorer-team-num"
                value={teamNumber}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setTeamNumber(val);
                  sandbox.setSelectedTeamNumber(val);
                }}
                className="w-full min-h-9 rounded-lg border border-white/[0.12] bg-[#020204] px-2.5 text-xs font-mono text-[#ecebe7]"
              >
                {sandbox.officialTeams.map((t) => (
                  <option key={t.teamNumber} value={t.teamNumber}>
                    #{t.teamNumber} · {t.robotName || t.nameFull}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Live Pit Intel & Brag Cross-Check Card */}
        <div className="lg:col-span-5 rounded-xl border border-white/[0.09] bg-[#040608] p-4 flex flex-col justify-between gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="mono-micro-label text-[#9e998e]">
              {isZh ? '实时 PIT 档案交叉核验' : 'LIVE PIT INTEL CROSS-CHECK'}
            </span>
            {bragInfo ? (
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10.5px] border ${
                  bragInfo.tier === 'realistic'
                    ? 'border-[#00c758]/40 bg-[#00c758]/10 text-[#00c758]'
                    : bragInfo.tier === 'mythical'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      : 'border-amber-400/40 bg-amber-400/10 text-amber-200'
                }`}
              >
                {bragInfo.overallRatio.toFixed(2)}x {bragInfo.tier.toUpperCase()}
              </span>
            ) : null}
          </div>

          {pitIntel ? (
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <div className="text-[#9e998e] truncate">
                {isZh ? '尺寸: ' : 'Footprint: '}
                <span className="text-[#ecebe7]">
                  {findPresetLabel(CHASSIS_SIZE_PRESETS, pitIntel.chassisSize, locale)}
                </span>
              </div>
              <div className="text-[#9e998e] truncate">
                {isZh ? '底盘/体重: ' : 'Drive/Wt: '}
                <span className="text-[#ecebe7]">
                  {pitIntel.drivetrainType} · {pitIntel.weightLbs} lbs
                </span>
              </div>
              <div className="text-[#9e998e] truncate">
                {isZh ? '发射: ' : 'Launcher: '}
                <span className="text-[#ecebe7]">
                  {findPresetLabel(LAUNCHER_PRESETS, pitIntel.launcherType, locale)}
                </span>
              </div>
              <div className="text-[#9e998e] truncate">
                {isZh ? '花机构: ' : 'Flower: '}
                <span className="text-[#ecebe7]">
                  {findPresetLabel(FLOWER_PRESETS, pitIntel.flowerMechanism, locale)}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#757168]">
              {isZh ? '该队暂无 Pit 展位档案' : 'No Pit dossier cached yet for this team.'}
            </div>
          )}

          {isTeamBanned ? (
            <div className="flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isZh
                  ? '该队已被主机标为 BANNED（弱队），实战中可跳过记录'
                  : 'Team is flagged BANNED by Host — you may skip recording.'}
              </span>
            </div>
          ) : (
            <div className="text-[11px] font-mono text-[#757168]">
              {isZh
                ? `校对场上车体与 ${pitIntel?.robotName ?? `#${teamNumber}`} 一致再开表`
                : `Confirm on-field robot matches ${pitIntel?.robotName ?? `#${teamNumber}`} before Auto starts`}
            </div>
          )}
        </div>
      </div>

      {/* Step 2 & Step 3: Autonomous + TeleOp PhaseCycleTracker */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Autonomous (30s) */}
        <div className="xl:col-span-4 rounded-xl border border-white/[0.08] bg-[#040608] p-4 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="mono-micro-label text-[#9e998e]">
              {isZh ? '2 · 自动阶段 (30s)' : '2 · AUTONOMOUS (30s)'}
            </span>
            <span className="font-mono text-xs text-[#ecebe7]">+{autoScore} pts</span>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#b5b0a6]">
                {isZh ? '自动进球 (+3 分/球)' : 'Auto Balls (+3 pts/ball)'}
              </span>
              <span className="font-mono text-sm font-medium text-[#ecebe7]">{autoBalls}</span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setAutoBalls((v) => Math.max(0, v - 1))}
                className="guide-action-btn h-9 w-9 rounded-lg border border-white/[0.12] bg-[#020204] font-mono text-sm text-[#ecebe7] hover:border-white/25 cursor-pointer"
                aria-label={isZh ? '自动进球减 1' : 'Decrease Auto balls'}
              >
                -
              </button>
              {[0, 1, 2, 3, 4].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setAutoBalls(chip)}
                  className={`guide-tab-btn h-9 min-w-9 px-2 rounded-lg border font-mono text-xs cursor-pointer ${
                    autoBalls === chip
                      ? 'border-white/30 bg-[#ecebe7] text-[#000101]'
                      : 'border-white/[0.1] bg-[#020204] text-[#9e998e] hover:text-[#ecebe7]'
                  }`}
                >
                  {chip}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAutoBalls((v) => Math.min(20, v + 1))}
                className="guide-action-btn h-9 w-9 rounded-lg border border-white/[0.12] bg-[#020204] font-mono text-sm text-[#ecebe7] hover:border-white/25 cursor-pointer"
                aria-label={isZh ? '自动进球加 1' : 'Increase Auto balls'}
              >
                +
              </button>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-xs text-[#ecebe7] cursor-pointer">
              <span>{isZh ? '完全离墙 (LEAVE +3 分 · Swarm)' : 'Full Leave Wall (LEAVE +3 · Swarm)'}</span>
              <input
                type="checkbox"
                checked={autoLeave}
                onChange={(e) => setAutoLeave(e.target.checked)}
                className="h-4 w-4 accent-[#00c758]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-xs text-[#ecebe7] cursor-pointer">
              <span>{isZh ? '装载区停泊 (PARK +5 分 · Swarm)' : 'Loading Zone Park (PARK +5 · Swarm)'}</span>
              <input
                type="checkbox"
                checked={autoPark}
                onChange={(e) => setAutoPark(e.target.checked)}
                className="h-4 w-4 accent-[#00c758]"
              />
            </label>
          </div>
        </div>

        {/* TeleOp PhaseCycleTracker (2m) */}
        <div className="xl:col-span-8 rounded-xl border border-white/[0.08] bg-[#040608] p-4 space-y-3.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="mono-micro-label text-[#9e998e]">
                {isZh ? '3 · 手动 PHASE CYCLE TRACKER (2m · +2 分/球)' : '3 · TELEOP PHASE CYCLE TRACKER (2m · +2 PTS/BALL)'}
              </span>
              <span className="font-mono text-xs text-[#ecebe7]">+{teleopScore} pts</span>
            </div>

            <button
              type="button"
              onClick={handleSimulateSixCycles}
              className="guide-action-btn inline-flex items-center gap-1.5 min-h-8 px-2.5 py-1 rounded-md border border-white/[0.12] bg-[#020204] text-[11px] font-mono text-[#b5b0a6] hover:text-[#ecebe7] hover:border-white/25 cursor-pointer"
            >
              <Sparkles className="h-3 w-3 text-[#00c758]" aria-hidden="true" />
              <span>{isZh ? '一键模拟 6 轮节奏' : 'Simulate 6-Cycle Pace'}</span>
            </button>
          </div>

          {/* 4 KPI Strip + Live Predict Cycle Time */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg border border-white/[0.07] bg-[#020204] px-3 py-2">
              <div className="mono-micro-label text-[#757168]">{isZh ? '总轮次' : 'CYCLES'}</div>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#ecebe7]">
                {totalTeleopCycles}
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#020204] px-3 py-2">
              <div className="mono-micro-label text-[#757168]">{isZh ? '命中 / 未进' : 'HIT / MISS'}</div>
              <div className="mt-0.5 font-mono text-sm font-medium text-[#ecebe7]">
                {totalTeleopBalls} <span className="text-[#757168]">/ {totalTeleopMissed}</span>
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#020204] px-3 py-2">
              <div className="mono-micro-label text-[#757168]">{isZh ? '当前轮次弹仓' : 'CHAMBER (MAX 4)'}</div>
              <div className="mt-1 flex items-center gap-1.5">
                {[0, 1, 2, 3].map((slot) => {
                  const isHitSlot = slot < currentHits;
                  const isMissSlot = slot >= currentHits && slot < currentAttempts;
                  return (
                    <span
                      key={slot}
                      className={`guide-chamber-dot h-2.5 w-2.5 rounded-full border ${
                        isHitSlot
                          ? 'bg-[#00c758] border-[#00c758]'
                          : isMissSlot
                            ? 'bg-amber-400 border-amber-400'
                            : 'bg-transparent border-white/25'
                      }`}
                      aria-hidden="true"
                    />
                  );
                })}
                <span className="ml-1 font-mono text-[11px] text-[#9e998e]">
                  {currentAttempts}/4
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-white/[0.07] bg-[#020204] px-3 py-2">
              <div className="mono-micro-label text-[#757168] flex items-center gap-1">
                <Clock className="h-3 w-3 text-[#9e998e]" aria-hidden="true" />
                <span>{isZh ? '预测单轮耗时' : 'PREDICT CYCLE'}</span>
              </div>
              <div
                className={`mt-0.5 font-mono text-xs font-medium ${
                  predictCycleTimeSec !== null ? 'text-[#00c758]' : 'text-[#9e998e]'
                }`}
              >
                {predictCycleTimeSec !== null
                  ? `${predictCycleTimeSec.toFixed(1)}s / cycle`
                  : isZh
                    ? `需 ≥6 轮 (${totalTeleopCycles}/6)`
                    : `Need >=6 cycles (${totalTeleopCycles}/6)`}
              </div>
            </div>
          </div>

          {/* Blind-Tap Hit / Miss / Quick Chips / Undo / Record New Cycle */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={atChamberCap}
              onClick={handleRecordHit}
              className={`guide-action-btn min-h-11 px-4 py-2 rounded-lg border font-medium text-xs cursor-pointer ${
                atChamberCap
                  ? 'border-white/[0.06] bg-[#020204] text-[#757168] opacity-60 cursor-not-allowed'
                  : 'border-[#00c758]/60 bg-[#00c758]/15 text-[#ecebe7] hover:bg-[#00c758]/25'
              }`}
            >
              {isZh ? '进球 (HIT) +1' : 'Hit (Scored) +1'}
            </button>

            <button
              type="button"
              disabled={atChamberCap}
              onClick={handleRecordMiss}
              className={`guide-action-btn min-h-11 px-3.5 py-2 rounded-lg border font-medium text-xs cursor-pointer ${
                atChamberCap
                  ? 'border-white/[0.06] bg-[#020204] text-[#757168] opacity-60 cursor-not-allowed'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-200 hover:border-amber-400/60'
              }`}
            >
              {isZh ? '未进 (MISS) +1' : 'Miss +1'}
            </button>

            <div className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#020204] p-1">
              {[0, 1, 2, 3, 4].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetBalls(preset)}
                  className={`guide-tab-btn h-8 min-w-8 px-2 rounded font-mono text-xs cursor-pointer ${
                    currentHits === preset
                      ? 'bg-[#ecebe7] text-[#000101]'
                      : 'text-[#9e998e] hover:text-[#ecebe7]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleUndo}
              className="guide-action-btn inline-flex items-center gap-1 min-h-11 px-3 py-2 rounded-lg border border-white/[0.12] bg-[#020204] text-xs font-mono text-[#b5b0a6] hover:text-[#ecebe7] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isZh ? '撤销' : 'Undo'}</span>
            </button>

            <button
              type="button"
              onClick={handleNewCycle}
              className={`guide-action-btn inline-flex items-center gap-1.5 min-h-11 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                canStartNewCycle
                  ? 'border-white/25 bg-[#ecebe7] text-[#000101] hover:bg-white'
                  : 'border-white/[0.08] bg-[#020204] text-[#757168]'
              }`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isZh ? '记录新轮次' : 'Record New Cycle'}</span>
            </button>
          </div>

          {atChamberCap ? (
            <div className="text-[11px] font-mono text-[#00c758]">
              {isZh
                ? '已达 4 球上限 (Max 4 balls reached) — 请点击「记录新轮次」开始下一回合'
                : 'Max 4 balls reached — tap Record New Cycle for the next trip.'}
            </div>
          ) : null}

          {zeroShotGuardMsg ? (
            <div
              role="alert"
              className="flex items-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-xs text-amber-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{zeroShotGuardMsg}</span>
            </div>
          ) : null}

          {/* Cycle History Strip */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <span className="text-[#757168] mr-1">{isZh ? '轮次序列:' : 'Log:'}</span>
            {teleopCycles.map((hits, idx) => (
              <span
                key={`cyc-${idx}`}
                className={`px-2 py-0.5 rounded border ${
                  idx === activeIdx
                    ? 'border-[#00c758]/45 bg-[#00c758]/10 text-[#ecebe7]'
                    : 'border-white/[0.08] bg-[#020204] text-[#9e998e]'
                }`}
              >
                C{idx + 1}: {hits}✓/{teleopMissedCycles[idx] ?? 0}✕
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Step 4: BIOBUZZ Endgame (Last 60s) */}
      <div className="rounded-xl border border-white/[0.08] bg-[#040608] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="mono-micro-label text-[#9e998e]">
            {isZh
              ? '4 · BIOBUZZ 终局 (最后 60s · 无爬升挂钩)'
              : '4 · BIOBUZZ ENDGAME (LAST 60s · NO CLIMBING)'}
          </span>
          <span className="font-mono text-xs text-[#ecebe7]">+{endgameScore} pts</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Flower Nectars (+2, 0..8) */}
          <div className="rounded-lg border border-white/[0.08] bg-[#020204] p-3">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#b5b0a6]">{isZh ? '花朵大球 Nectar (+2)' : 'Nectars (+2, 0–8)'}</span>
              <span className="font-mono text-sm text-[#ecebe7]">{flowerNectars}</span>
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {[0, 1, 2, 4, 8].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleNectarChange(n)}
                  className={`guide-tab-btn h-8 min-w-8 px-1.5 rounded border font-mono text-xs cursor-pointer ${
                    flowerNectars === n
                      ? 'border-white/30 bg-[#ecebe7] text-[#000101]'
                      : 'border-white/[0.08] bg-[#040608] text-[#9e998e]'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Bottom Nectar Bonus (+5, <= Nectars, 0..4) */}
          <div className="rounded-lg border border-white/[0.08] bg-[#020204] p-3">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#b5b0a6]">
                {isZh ? '占底奖励 (+5 · ≤Nectar)' : 'Bottom Bonus (+5, ≤Nectar)'}
              </span>
              <span className="font-mono text-sm text-[#ecebe7]">{safeBottomBonus}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlowerBottomBonusCount((v) => Math.max(0, v - 1))}
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? '占底数减 1' : 'Decrease Bottom Bonus'}
              >
                -
              </button>
              <span className="flex-1 text-center font-mono text-xs text-[#9e998e]">
                0 .. {Math.min(4, flowerNectars)}
              </span>
              <button
                type="button"
                onClick={() =>
                  setFlowerBottomBonusCount((v) => Math.min(4, flowerNectars, v + 1))
                }
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? '占底数加 1' : 'Increase Bottom Bonus'}
              >
                +
              </button>
            </div>
          </div>

          {/* Flower Pollens (+2, 0..12) */}
          <div className="rounded-lg border border-white/[0.08] bg-[#020204] p-3">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#b5b0a6]">{isZh ? '花朵小球 Pollen (+2)' : 'Pollens (+2, 0–12)'}</span>
              <span className="font-mono text-sm text-[#ecebe7]">{flowerPollens}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlowerPollens((v) => Math.max(0, v - 1))}
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? '小球减 1' : 'Decrease Pollens'}
              >
                -
              </button>
              <span className="flex-1 text-center font-mono text-xs text-[#9e998e]">0 .. 12</span>
              <button
                type="button"
                onClick={() => setFlowerPollens((v) => Math.min(12, v + 1))}
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? '小球加 1' : 'Increase Pollens'}
              >
                +
              </button>
            </div>
          </div>

          {/* Garden Balls (+1, 0..12) */}
          <div className="rounded-lg border border-white/[0.08] bg-[#020204] p-3">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#b5b0a6]">{isZh ? 'Garden 球 (+1)' : 'Garden Balls (+1, 0–12)'}</span>
              <span className="font-mono text-sm text-[#ecebe7]">{gardenBalls}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGardenBalls((v) => Math.max(0, v - 1))}
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? 'Garden 球减 1' : 'Decrease Garden balls'}
              >
                -
              </button>
              <span className="flex-1 text-center font-mono text-xs text-[#9e998e]">0 .. 12</span>
              <button
                type="button"
                onClick={() => setGardenBalls((v) => Math.min(12, v + 1))}
                className="guide-action-btn h-8 w-8 rounded border border-white/[0.1] bg-[#040608] font-mono text-xs text-[#ecebe7] cursor-pointer"
                aria-label={isZh ? 'Garden 球加 1' : 'Increase Garden balls'}
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* flower_pollen_unowned_hint when Pollen > 0 and Nectar === 0 */}
        {flowerPollens > 0 && flowerNectars === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {isZh
                ? '规则提示 (flower_pollen_unowned_hint)：Nectar 为 0 时，己方必须先投入 Nectar 占领花朵，Pollen 才有效计分。'
                : 'Rule hint: Pollens only score in Flowers where your alliance has placed at least 1 Nectar.'}
            </span>
          </div>
        ) : null}

        {/* Endgame Boolean Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-[#ecebe7] cursor-pointer">
            <span>{isZh ? '终局停泊 (PARK +5)' : 'Endgame Park (+5)'}</span>
            <input
              type="checkbox"
              checked={teleopPark}
              onChange={(e) => setTeleopPark(e.target.checked)}
              className="h-4 w-4 accent-[#00c758]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-[#ecebe7] cursor-pointer">
            <span>{isZh ? '花底掏球拆台 (G418)' : 'Bottom Descore (G418)'}</span>
            <input
              type="checkbox"
              checked={flowerDescore}
              onChange={(e) => setFlowerDescore(e.target.checked)}
              className="h-4 w-4 accent-[#00c758]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-[#ecebe7] cursor-pointer">
            <span>{isZh ? '早投大球犯规 (G410)' : 'Early Nectar Foul (G410)'}</span>
            <input
              type="checkbox"
              checked={g410EarlyFlowerFoul}
              onChange={(e) => setG410EarlyFlowerFoul(e.target.checked)}
              className="h-4 w-4 accent-[#00c758]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 text-[#ecebe7] cursor-pointer">
            <span>{isZh ? '车坏了 (Is Broken)' : 'Robot is Broken'}</span>
            <input
              type="checkbox"
              checked={isBroken}
              onChange={(e) => setIsBroken(e.target.checked)}
              className="h-4 w-4 accent-[#00c758]"
            />
          </label>
        </div>

        {/* Notes + Live TOTAL SCORE + Submit */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              isZh
                ? '比赛评价/备注（例如：6 轮稳定，占底双花锁死）'
                : 'Comments / evaluation (e.g. 6-cycle run, locked double bottom flower)'
            }
            aria-label={isZh ? '比赛评价/备注' : 'Comments / Evaluation'}
            className="flex-1 min-w-0 min-h-10 rounded-lg border border-white/[0.12] bg-[#020204] px-3 text-xs text-[#ecebe7] placeholder:text-[#757168]"
          />

          <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
            <div className="text-right">
              <div className="mono-micro-label text-[#757168]">
                {isZh ? '总分预览' : 'TOTAL SCORE'}
              </div>
              <div className="font-mono text-lg font-semibold text-[#ecebe7] leading-none mt-1">
                {totalScore}{' '}
                <span className="text-[11px] font-normal text-[#757168]">
                  ({autoScore}+{teleopScore}+{endgameScore})
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="guide-action-btn min-h-11 px-5 py-2.5 rounded-lg border border-[#00c758]/60 bg-[#00c758] text-[#000101] font-semibold text-xs sm:text-sm hover:brightness-105 cursor-pointer"
            >
              {submitting
                ? isZh
                  ? 'ECDSA 签名中...'
                  : 'Signing P-256...'
                : isZh
                  ? '提交并写入本地台账'
                  : 'Submit & Sign Record'}
            </button>
          </div>
        </div>

        {lastSubmitted ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[#00c758]/40 bg-[#00c758]/10 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-[#ecebe7]">
              <CheckCircle2 className="h-4 w-4 text-[#00c758] shrink-0" aria-hidden="true" />
              <span>
                {isZh
                  ? `已写入 Q${lastSubmitted.matchNumber} #${lastSubmitted.teamNumber} (${lastSubmitted.totalScore} 分) · 状态 ${lastSubmitted.syncStatus}`
                  : `Saved Q${lastSubmitted.matchNumber} #${lastSubmitted.teamNumber} (${lastSubmitted.totalScore} pts) · ${lastSubmitted.syncStatus}`}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#b5b0a6] truncate">
              SP27_REC_V1: {lastSubmitted.authorSig ? `${lastSubmitted.authorSig.slice(0, 20)}...` : 'signed'}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
