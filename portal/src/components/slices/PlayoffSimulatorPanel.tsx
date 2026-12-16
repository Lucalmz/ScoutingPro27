import { useMemo } from 'react';
import { RotateCcw, Trophy } from 'lucide-react';
import type { AllianceSize, BracketSize, MatchProjection } from '@sp27/types/playoff';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface PlayoffSimulatorPanelProps {
  readonly locale: PortalLocale;
}

export function PlayoffSimulatorPanel({ locale }: PlayoffSimulatorPanelProps) {
  const sandbox = usePortalSandbox();
  const isZh = locale === 'zh';

  const overrideCount = Object.keys(sandbox.playoffOverrides).length;

  const oddsRows = useMemo(() => {
    const oddsMap = sandbox.playoffSummary?.allianceOdds ?? {};
    return sandbox.playoffAlliances.map((alliance) => {
      const odds = oddsMap[alliance.number];
      return {
        allianceNumber: alliance.number,
        teams: alliance.teams.filter((n): n is number => typeof n === 'number' && n > 0),
        titlePct: (odds?.titleProb ?? 0) * 100,
        finalsPct: (odds?.finalsProb ?? 0) * 100,
        top3Pct: (odds?.top3Prob ?? 0) * 100,
        expectedPts: odds?.expectedPlayoffPoints ?? 0,
        expectedRank: odds?.expectedRank ?? alliance.number,
      };
    });
  }, [sandbox.playoffAlliances, sandbox.playoffSummary]);

  const playableMatches = useMemo(
    () =>
      sandbox.projectedBracket.filter(
        (m: MatchProjection) => m.redAllianceNumber !== null || m.blueAllianceNumber !== null,
      ),
    [sandbox.projectedBracket],
  );

  const handleClearOverrides = () => {
    for (const matchId of Object.keys(sandbox.playoffOverrides)) {
      sandbox.setPlayoffOverride(matchId, null);
    }
  };

  return (
    <div className="slice-panel-enter space-y-6">
      {/* Format Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div>
          <span className="mono-micro-label text-[#757168]">
            WEB WORKER MONTE CARLO · {sandbox.playoffSummary?.iterations ?? 3000} ITERS ·{' '}
            {sandbox.playoffSummary?.durationMs ?? 0}MS
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[#ecebe7]">
            {isZh
              ? '4/6/8 联队双败淘汰赛沙盘与 What-If 胜负手推演'
              : '4/6/8-Alliance Double-Elimination Simulator & What-If Matrix'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#040608] p-1 gap-1" role="group" aria-label="Bracket size">
            {([4, 6, 8] as readonly BracketSize[]).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => sandbox.setBracketSize(size)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  sandbox.bracketSize === size
                    ? 'border border-[#00c758]/45 bg-[#07090d] text-[#ecebe7]'
                    : 'border border-transparent text-[#9e998e] hover:text-[#ecebe7]'
                }`}
              >
                {size} {isZh ? '联队' : 'Alliances'}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-white/[0.09] bg-[#040608] p-1 gap-1" role="group" aria-label="Robots per alliance">
            {([2, 3] as readonly AllianceSize[]).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => sandbox.setAllianceSize(sz)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  sandbox.allianceSize === sz
                    ? 'border border-[#00c758]/45 bg-[#07090d] text-[#ecebe7]'
                    : 'border border-transparent text-[#9e998e] hover:text-[#ecebe7]'
                }`}
              >
                {sz}-{isZh ? '车' : 'Robot'}
              </button>
            ))}
          </div>

          {overrideCount > 0 ? (
            <button
              type="button"
              onClick={handleClearOverrides}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-1.5 font-mono text-[11px] text-amber-200 slice-transition-card cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{isZh ? `清除 ${overrideCount} 项假设` : `Reset ${overrideCount} What-If`}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Pure CSS Probability Matrix (Zero Chart Libraries!) */}
      <div className="rounded-xl border border-white/[0.09] bg-[#020204]/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="mono-micro-label text-[#757168]">
            {isZh ? '纯 CSS 概率分布矩阵 (TITLE / FINALS / TOP 3)' : 'PROBABILITY MATRIX · TITLE % / FINALS % / TOP 3 %'}
          </span>
          <div className="flex items-center gap-3 font-mono text-[10px] text-[#9e998e]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-slate-100/85" aria-hidden="true" />
              Title %
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-indigo-400/80" aria-hidden="true" />
              Finals %
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-amber-300/90" aria-hidden="true" />
              Top 3 %
            </span>
            {sandbox.playoffRunning ? (
              <span className="text-[#00c758]">Worker Running...</span>
            ) : null}
          </div>
        </div>

        <div className="space-y-2.5">
          {oddsRows.map((row) => (
            <div
              key={row.allianceNumber}
              className="rounded-lg border border-white/[0.07] bg-[#040608] p-3 grid grid-cols-1 md:grid-cols-[190px_1fr_130px] gap-3 items-center"
            >
              <div>
                <div className="flex items-center gap-2 font-mono text-xs text-[#ecebe7]">
                  <Trophy className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
                  <span>Alliance {row.allianceNumber}</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#9e998e]">
                  {row.teams.map((t) => `#${t}`).join(' · ')}
                </div>
              </div>

              {/* Pure CSS Proportional Stacked/Multi-Track Bars */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[#757168]">Title</span>
                  <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-slate-100/85 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.titlePct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-[#ecebe7]">
                    {row.titlePct.toFixed(1)}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[#757168]">Finals</span>
                  <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-400/80 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.finalsPct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-indigo-200">
                    {row.finalsPct.toFixed(1)}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[#757168]">Top 3</span>
                  <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-300/90 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.top3Pct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-amber-200">
                    {row.top3Pct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="flex md:flex-col items-end justify-between font-mono text-[11px]">
                <span className="text-[#ecebe7]">{row.expectedPts.toFixed(1)} pts</span>
                <span className="text-[#757168]">Exp Rank #{row.expectedRank.toFixed(1)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive What-If Bracket & Swing Match Sensitivity */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.95fr] gap-5">
        {/* What-If Bracket Matches */}
        <div className="rounded-xl border border-white/[0.09] bg-[#020204]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="mono-micro-label text-[#757168]">
              {isZh ? '点击切换假设胜者 (WHAT-IF OVERRIDES)' : 'INTERACTIVE WHAT-IF MATCHUP OVERRIDES'}
            </span>
            <span className="font-mono text-[10px] text-[#9e998e]">
              {playableMatches.length} {isZh ? '场对阵' : 'matches'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
            {playableMatches.map((m) => {
              const override = sandbox.playoffOverrides[m.matchId];
              const redWinSelected = override === 'red';
              const blueWinSelected = override === 'blue';
              const canPick = m.redAllianceNumber !== null && m.blueAllianceNumber !== null;

              return (
                <div
                  key={m.matchId}
                  className="rounded-lg border border-white/[0.08] bg-[#040608] p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-[#ecebe7]">{m.node.label}</span>
                    <span className="text-[#757168] uppercase">
                      {m.sourceState}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!canPick}
                      onClick={() =>
                        sandbox.setPlayoffOverride(m.matchId, redWinSelected ? null : 'red')
                      }
                      className={`rounded-md border px-2 py-1.5 text-left font-mono text-[10.5px] slice-transition-card ${
                        canPick ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                      } ${
                        redWinSelected
                          ? 'border-[#00c758]/55 bg-[#00c758]/16 text-[#ecebe7]'
                          : m.effectiveWinner === 'red'
                            ? 'border-rose-400/35 bg-rose-500/10 text-rose-100'
                            : 'border-white/[0.08] bg-[#020204] text-[#9e998e]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>RED A{m.redAllianceNumber ?? '?'}</span>
                        <span>{Math.round(m.redWinProb * 100)}%</span>
                      </div>
                      <div className="text-[9.5px] opacity-75 truncate">
                        {m.redTeams.map((t) => `#${t}`).join(' ')}
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={!canPick}
                      onClick={() =>
                        sandbox.setPlayoffOverride(m.matchId, blueWinSelected ? null : 'blue')
                      }
                      className={`rounded-md border px-2 py-1.5 text-left font-mono text-[10.5px] slice-transition-card ${
                        canPick ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                      } ${
                        blueWinSelected
                          ? 'border-[#00c758]/55 bg-[#00c758]/16 text-[#ecebe7]'
                          : m.effectiveWinner === 'blue'
                            ? 'border-sky-400/35 bg-sky-500/10 text-sky-100'
                            : 'border-white/[0.08] bg-[#020204] text-[#9e998e]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>BLU A{m.blueAllianceNumber ?? '?'}</span>
                        <span>{Math.round(m.blueWinProb * 100)}%</span>
                      </div>
                      <div className="text-[9.5px] opacity-75 truncate">
                        {m.blueTeams.map((t) => `#${t}`).join(' ')}
                      </div>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Swing Match Sensitivity Ranking */}
        <div className="rounded-xl border border-white/[0.09] bg-[#020204]/90 p-4 space-y-3">
          <span className="mono-micro-label text-[#757168]">
            {isZh ? '关键胜负手敏感度 (SWING MATCHES)' : 'SWING MATCH SENSITIVITY (ALLIANCE 1)'}
          </span>

          {sandbox.swingMatches.length === 0 ? (
            <p className="text-xs font-mono text-[#757168]">
              {isZh ? '正在计算敏感度...' : 'Computing Monte Carlo sensitivity...'}
            </p>
          ) : (
            <div className="space-y-2">
              {sandbox.swingMatches.slice(0, 6).map((sw) => (
                <div
                  key={sw.matchId}
                  className="rounded-lg border border-white/[0.07] bg-[#040608] px-3 py-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#ecebe7]">
                      {sw.label} (A{sw.redAllianceNumber ?? '?'} vs A{sw.blueAllianceNumber ?? '?'})
                    </span>
                    <span className="text-[#00c758]">±{(sw.swingDelta * 100).toFixed(1)}%</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-[#757168]">
                    <span>Red Win Title: {(sw.titleProbIfRedWins * 100).toFixed(1)}%</span>
                    <span>Blue Win Title: {(sw.titleProbIfBlueWins * 100).toFixed(1)}%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
