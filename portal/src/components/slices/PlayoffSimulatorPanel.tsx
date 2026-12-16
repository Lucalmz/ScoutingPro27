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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] pb-4">
        <div>
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            WEB WORKER MONTE CARLO · {sandbox.playoffSummary?.iterations ?? 3000} ITERS ·{' '}
            {sandbox.playoffSummary?.durationMs ?? 0}MS
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[var(--foreground)]">
            {isZh
              ? '4/6/8 联队双败淘汰赛沙盘与 What-If 胜负手推演'
              : '4/6/8-Alliance Double-Elimination Simulator & What-If Matrix'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-1 gap-1"
            role="group"
            aria-label="Bracket size"
          >
            {([4, 6, 8] as readonly BracketSize[]).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => sandbox.setBracketSize(size)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  sandbox.bracketSize === size
                    ? 'border border-[var(--signal-live-border)] bg-[var(--accent)] text-[var(--foreground)]'
                    : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--foreground)]'
                }`}
              >
                {size} {isZh ? '联队' : 'Alliances'}
              </button>
            ))}
          </div>

          <div
            className="inline-flex rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-1 gap-1"
            role="group"
            aria-label="Robots per alliance"
          >
            {([2, 3] as readonly AllianceSize[]).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => sandbox.setAllianceSize(sz)}
                className={`rounded-md px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  sandbox.allianceSize === sz
                    ? 'border border-[var(--signal-live-border)] bg-[var(--accent)] text-[var(--foreground)]'
                    : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--foreground)]'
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--status-warn-fg)] slice-transition-card cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{isZh ? `清除 ${overrideCount} 项假设` : `Reset ${overrideCount} What-If`}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Pure CSS Probability Matrix (Zero Chart Libraries!) */}
      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            {isZh ? '纯 CSS 概率分布矩阵 (TITLE / FINALS / TOP 3)' : 'PROBABILITY MATRIX · TITLE % / FINALS % / TOP 3 %'}
          </span>
          <div className="flex items-center gap-3 font-mono text-[10px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-[var(--foreground)]/85" aria-hidden="true" />
              Title %
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-indigo-500/85" aria-hidden="true" />
              Finals %
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-[2px] bg-amber-500/90" aria-hidden="true" />
              Top 3 %
            </span>
            {sandbox.playoffRunning ? (
              <span className="text-[var(--signal-live-ink)]">Worker Running...</span>
            ) : null}
          </div>
        </div>

        <div className="space-y-2.5">
          {oddsRows.map((row) => (
            <div
              key={row.allianceNumber}
              className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-3 grid grid-cols-1 md:grid-cols-[190px_1fr_130px] gap-3 items-center"
            >
              <div>
                <div className="flex items-center gap-2 font-mono text-xs text-[var(--foreground)]">
                  <Trophy className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                  <span>Alliance {row.allianceNumber}</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                  {row.teams.map((t) => `#${t}`).join(' · ')}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[var(--muted-foreground)]">Title</span>
                  <div className="flex-1 h-2 rounded-full bg-[var(--sp-tint)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--foreground)]/85 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.titlePct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-[var(--foreground)]">
                    {row.titlePct.toFixed(1)}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[var(--muted-foreground)]">Finals</span>
                  <div className="flex-1 h-2 rounded-full bg-[var(--sp-tint)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-500/85 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.finalsPct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-[var(--status-ai-fg)]">
                    {row.finalsPct.toFixed(1)}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="w-12 font-mono text-[10px] text-[var(--muted-foreground)]">Top 3</span>
                  <div className="flex-1 h-2 rounded-full bg-[var(--sp-tint)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-500/90 slice-transition-card"
                      style={{ width: `${Math.max(2, Math.min(100, row.top3Pct))}%` }}
                    />
                  </div>
                  <span className="w-11 text-right font-mono text-[10.5px] text-[var(--status-warn-fg)]">
                    {row.top3Pct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="flex md:flex-col items-end justify-between font-mono text-[11px]">
                <span className="text-[var(--foreground)]">{row.expectedPts.toFixed(1)} pts</span>
                <span className="text-[var(--muted-foreground)]">Exp Rank #{row.expectedRank.toFixed(1)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive What-If Bracket & Swing Match Sensitivity */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.95fr] gap-5">
        <div
          data-guide-target="demo-playoff-bracket"
          className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="mono-micro-label text-[var(--muted-foreground)]">
              {isZh ? '点击切换假设胜者 (WHAT-IF OVERRIDES)' : 'INTERACTIVE WHAT-IF MATCHUP OVERRIDES'}
            </span>
            <span className="font-mono text-[10px] text-[var(--text-secondary)]">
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
                  className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span className="text-[var(--foreground)]">{m.node.label}</span>
                    <span className="text-[var(--muted-foreground)] uppercase">{m.sourceState}</span>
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
                          ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                          : m.effectiveWinner === 'red'
                            ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                            : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>RED A{m.redAllianceNumber ?? '?'}</span>
                        <span>{Math.round(m.redWinProb * 100)}%</span>
                      </div>
                      <div className="text-[9.5px] opacity-80 truncate">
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
                          ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                          : m.effectiveWinner === 'blue'
                            ? 'border-[var(--status-blue-border)] bg-[var(--status-blue-bg)] text-[var(--status-blue-fg)]'
                            : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>BLU A{m.blueAllianceNumber ?? '?'}</span>
                        <span>{Math.round(m.blueWinProb * 100)}%</span>
                      </div>
                      <div className="text-[9.5px] opacity-80 truncate">
                        {m.blueTeams.map((t) => `#${t}`).join(' ')}
                      </div>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3">
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            {isZh ? '关键胜负手敏感度 (SWING MATCHES)' : 'SWING MATCH SENSITIVITY (ALLIANCE 1)'}
          </span>

          {sandbox.swingMatches.length === 0 ? (
            <p className="text-xs font-mono text-[var(--muted-foreground)]">
              {isZh ? '正在计算敏感度...' : 'Computing Monte Carlo sensitivity...'}
            </p>
          ) : (
            <div className="space-y-2">
              {sandbox.swingMatches.slice(0, 6).map((sw) => (
                <div
                  key={sw.matchId}
                  className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] px-3 py-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground)]">
                      {sw.label} (A{sw.redAllianceNumber ?? '?'} vs A{sw.blueAllianceNumber ?? '?'})
                    </span>
                    <span className="text-[var(--signal-live-ink)] font-semibold">
                      ±{(sw.swingDelta * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--muted-foreground)]">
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
