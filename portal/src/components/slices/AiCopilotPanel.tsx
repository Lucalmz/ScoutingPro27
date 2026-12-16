import { useMemo, useState } from 'react';
import { Bot, ChevronDown, ChevronUp, Mic, MicOff, Sparkles, Zap } from 'lucide-react';
import {
  AI_PERSONAS,
  SLASH_COMMANDS,
  assembleSystemPrompt,
  getPersonaById,
} from '@sp27/components/ai/personas';
import { OPENAI_PRESETS, PROTOCOL_META } from '@sp27/components/ai/protocolCatalog';
import type { AiAssistantMode } from '@sp27/types';
import { usePortalSandbox } from '@/sandbox/PortalSandboxContext';
import type { PortalLocale } from '@/types/portal';

export interface AiCopilotPanelProps {
  readonly locale: PortalLocale;
}

export function AiCopilotPanel({ locale }: AiCopilotPanelProps) {
  const sandbox = usePortalSandbox();
  const isZh = locale === 'zh';

  const [aiMode, setAiMode] = useState<AiAssistantMode>('turbo');
  const [activeCommand, setActiveCommand] = useState<string>('/pick');
  const [voiceActive, setVoiceActive] = useState(false);
  const [showPromptInspector, setShowPromptInspector] = useState(false);
  const [lastGuardNotice, setLastGuardNotice] = useState<string | null>(null);

  const activePersona = getPersonaById(sandbox.aiPersonaId);

  const dataContextSummary = useMemo(() => {
    const topRows = sandbox.rankings
      .slice(0, 4)
      .map(
        (r) =>
          `#${r.teamNumber} OPR=${(r.spNpOpr ?? 0).toFixed(1)} Mob=${(r.avgMobilityRpPts ?? 0).toFixed(
            1,
          )} Cycle=${r.predictCycleTime ? r.predictCycleTime.toFixed(1) + 's' : 'n/a'} Brag=${
            sandbox.bragByTeam[r.teamNumber]?.tier ?? 'pending'
          }`,
      )
      .join(' | ');
    return `[Sandbox Snapshot · ${sandbox.event.name}] ${topRows}; Discrepancies=${sandbox.discrepancies.length}; Banned=${sandbox.bannedTeams.join(',')}`;
  }, [
    sandbox.rankings,
    sandbox.bragByTeam,
    sandbox.event.name,
    sandbox.discrepancies.length,
    sandbox.bannedTeams,
  ]);

  const assembledPrompt = useMemo(
    () =>
      assembleSystemPrompt({
        personaId: sandbox.aiPersonaId,
        dataContext: dataContextSummary,
        locale,
      }),
    [sandbox.aiPersonaId, dataContextSummary, locale],
  );

  const groundedOutput = useMemo(() => {
    const sorted = [...sandbox.rankings].sort((a, b) => (b.spNpOpr ?? 0) - (a.spNpOpr ?? 0));
    const top1 = sorted[0];
    const top2 = sorted[1];
    const topDisc = sandbox.discrepancies[0];
    const mythicTeam = sorted.find(
      (r) => sandbox.bragByTeam[r.teamNumber]?.tier === 'mythical',
    );
    const a1Title = (sandbox.playoffSummary?.allianceOdds[1]?.titleProb ?? 0) * 100;

    switch (activeCommand) {
      case '/audit':
        return isZh
          ? `【Brag & 误差审计】${
              mythicTeam
                ? `重点告警 #${mythicTeam.teamNumber}（Brag ${sandbox.bragByTeam[
                    mythicTeam.teamNumber
                  ]?.overallRatio.toFixed(2)}x · Mythical）；`
                : '暂无 Mythical 夸大队伍；'
            }${
              topDisc
                ? `Q${topDisc.matchNumber} 存在 ${topDisc.maxDiff} 分官方偏差，请核对 History 残局花朵评分。`
                : '全部场次误差在可控范围。'
            }`
          : `[Audit] ${
              mythicTeam
                ? `Flag #${mythicTeam.teamNumber} (Brag ${sandbox.bragByTeam[
                    mythicTeam.teamNumber
                  ]?.overallRatio.toFixed(2)}x · Mythical); `
                : 'No mythical overclaimers; '
            }${
              topDisc
                ? `Q${topDisc.matchNumber} shows Δ${topDisc.maxDiff} pts vs official net — verify shared Flower bottom bonus.`
                : 'All match records within official net threshold.'
            }`;
      case '/playoff':
        return isZh
          ? `【淘汰赛推演】当前 ${sandbox.bracketSize} 联队双败模型下，1 号联队夺冠概率为 ${a1Title.toFixed(
              1,
            )}%。可通过下方 sp27-action 或 Playoff 沙盘测试 What-If 胜负手。`
          : `[Playoff] Under ${sandbox.bracketSize}-alliance double-elim, Alliance 1 Title probability is ${a1Title.toFixed(
              1,
            )}%. Use Turbo sp27-action or Playoff panel to test What-If swings.`;
      case '/match':
        return isZh
          ? `【Q6 赛前简报】红方 #27570 + #11115 机动均值合计 ${(
              (top1?.avgMobilityRpPts ?? 0) + (top2?.avgMobilityRpPts ?? 0)
            ).toFixed(1)} 分（≥16 稳定拿 Swarm RP），注意开局 60s 内严防 G410。`
          : `[Q6 Brief] Red #27570 + #11115 combined Mobility RP = ${(
              (top1?.avgMobilityRpPts ?? 0) + (top2?.avgMobilityRpPts ?? 0)
            ).toFixed(1)} (>=16 locks Swarm RP). Hold Nectars until <60s to prevent G410.`;
      case '/compare':
        return sorted
          .slice(0, 3)
          .map(
            (r) =>
              `#${r.teamNumber}: OPR ${(r.spNpOpr ?? 0).toFixed(1)} · Cycle ${
                r.predictCycleTime ? `${r.predictCycleTime.toFixed(1)}s` : '—'
              } · Brag ${sandbox.bragByTeam[r.teamNumber]?.tier ?? 'pending'}`,
          )
          .join(' | ');
      case '/brief':
        return isZh
          ? `🟢 主力核心 #${top1?.teamNumber ?? 27570} (OPR ${(top1?.spNpOpr ?? 0).toFixed(1)}) 🟡 核查 Q4 花朵误差 🔴 禁选区 [${sandbox.bannedTeams.map((t) => `#${t}`).join(', ') || '无'}]`
          : `🟢 Anchor #${top1?.teamNumber ?? 27570} (OPR ${(top1?.spNpOpr ?? 0).toFixed(1)}) 🟡 Audit Q4 Flower diff 🔴 Banned [${sandbox.bannedTeams.map((t) => `#${t}`).join(', ') || 'none'}]`;
      case '/pick':
      default:
        return isZh
          ? `【选联队推荐 · ${activePersona.nameZh}】首选搭档 #${top1?.teamNumber ?? 27570} (OPR ${(
              top1?.spNpOpr ?? 0
            ).toFixed(1)}) + #${top2?.teamNumber ?? 11115} (OPR ${(top2?.spNpOpr ?? 0).toFixed(
              1,
            )})，双车机动合计 ${((top1?.avgMobilityRpPts ?? 0) + (top2?.avgMobilityRpPts ?? 0)).toFixed(
              1,
            )} 分满足 Swarm RP；避坑已禁选 [${sandbox.bannedTeams.map((t) => `#${t}`).join(', ')}]。`
          : `[Pick Advice · ${activePersona.nameEn}] Top pair #${top1?.teamNumber ?? 27570} (OPR ${(
              top1?.spNpOpr ?? 0
            ).toFixed(1)}) + #${top2?.teamNumber ?? 11115} (OPR ${(top2?.spNpOpr ?? 0).toFixed(
              1,
            )}) hits ${((top1?.avgMobilityRpPts ?? 0) + (top2?.avgMobilityRpPts ?? 0)).toFixed(
              1,
            )} Mobility RP for Swarm RP; avoid banned [${sandbox.bannedTeams.map((t) => `#${t}`).join(', ')}].`;
    }
  }, [
    activeCommand,
    activePersona,
    isZh,
    sandbox.bannedTeams,
    sandbox.bracketSize,
    sandbox.bragByTeam,
    sandbox.discrepancies,
    sandbox.playoffSummary,
    sandbox.rankings,
  ]);

  const handleExecuteTurboPreset = (
    kind: 'tag_27570' | 'ban_28410' | 'playoff_u1_blue',
  ) => {
    if (aiMode !== 'turbo') {
      setLastGuardNotice(
        isZh
          ? 'Ask 只读模式已拦截 sp27-action 写入请求，请先切换至 ⚡ Turbo 模式。'
          : 'Ask (read-only) mode blocked sp27-action mutation. Switch to ⚡ Turbo first.',
      );
      return;
    }
    setLastGuardNotice(null);

    if (kind === 'tag_27570') {
      sandbox.executeAiTurboActions([
        { type: 'add_tag', teamNumber: 27570, tag: 'AI Swarm Anchor', color: 'green' },
      ]);
    } else if (kind === 'ban_28410') {
      const alreadyBanned = sandbox.bannedTeams.includes(28410);
      sandbox.executeAiTurboActions([
        { type: alreadyBanned ? 'unban_team' : 'ban_team', teamNumber: 28410 },
      ]);
    } else {
      const firstMatchId = sandbox.projectedBracket[0]?.matchId ?? 'UB-R1-M1';
      sandbox.executeAiTurboActions([
        { type: 'playoff_set_match_winner', matchId: firstMatchId, winner: 'blue' },
      ]);
    }
  };

  return (
    <div className="@container slice-panel-enter space-y-5">
      {/* Header + Ask / Turbo Switch + Gemini Live Voice */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] pb-4">
        <div>
          <span className="mono-micro-label text-[var(--muted-foreground)]">
            {Object.keys(PROTOCOL_META).length} PROTOCOLS · {OPENAI_PRESETS.length} PRESETS · 28K CHAR BUDGET · GEMINI-4-LIVE (0.39S)
          </span>
          <h3 className="mt-1 text-base sm:text-lg font-medium text-[var(--foreground)]">
            {isZh
              ? '多协议 AI 副驾驶 (Ask / ⚡ Turbo sp27-action / 全双工语音)'
              : 'Multi-Protocol AI Copilot (Ask / ⚡ Turbo sp27-action / Live Voice)'}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Accessible Ask / Turbo Switch */}
          <div className="flex items-center gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-1.5">
            <span
              className={`font-mono text-[11px] ${
                aiMode === 'ask' ? 'text-[var(--foreground)] font-semibold' : 'text-[var(--muted-foreground)]'
              }`}
            >
              Ask
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={aiMode === 'turbo'}
              aria-label={
                isZh
                  ? '切换 Ask 只读与 Turbo 执行模式'
                  : 'Toggle Ask read-only and Turbo action mode'
              }
              onClick={() => {
                setLastGuardNotice(null);
                setAiMode((prev) => (prev === 'turbo' ? 'ask' : 'turbo'));
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 slice-transition-card cursor-pointer ${
                aiMode === 'turbo'
                  ? 'border-[var(--signal-live-border)] bg-[var(--signal-live)]'
                  : 'border-[var(--sp-border-strong)] bg-[var(--border)]'
              }`}
            >
              <span
                className="inline-block h-4 w-4 rounded-full bg-white shadow slice-transition-card"
                style={{
                  transform: aiMode === 'turbo' ? 'translateX(20px)' : 'translateX(0px)',
                }}
              />
            </button>
            <span
              className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                aiMode === 'turbo'
                  ? 'text-[var(--signal-live-ink)] font-semibold'
                  : 'text-[var(--muted-foreground)]'
              }`}
            >
              <Zap className="h-3 w-3" aria-hidden="true" />
              <span>Turbo</span>
            </span>
          </div>

          {/* Simulated Gemini Live Voice Call Toggle */}
          <button
            type="button"
            onClick={() => setVoiceActive((prev) => !prev)}
            aria-pressed={voiceActive}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs slice-transition-card cursor-pointer ${
              voiceActive
                ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
            }`}
          >
            {voiceActive ? (
              <Mic className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
            ) : (
              <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {voiceActive
                ? 'WS /ws/ai/voice · gemini-4-live (0.39s)'
                : isZh
                  ? '模拟实时语音 (0.39s)'
                  : 'Sim Live Voice (0.39s)'}
            </span>
          </button>
        </div>
      </div>

      {/* 5 Personas Selector */}
      <div className="space-y-2">
        <div className="mono-micro-label text-[var(--muted-foreground)]">
          {isZh ? '5 种战术人格 (PERSONAS.TS)' : '5 TACTICAL PERSONAS (PERSONAS.TS)'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AI_PERSONAS.map((persona) => {
            const active = sandbox.aiPersonaId === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => sandbox.setAiPersonaId(persona.id)}
                className={`rounded-lg border px-3 py-1.5 text-left font-mono text-[11px] slice-transition-card cursor-pointer ${
                  active
                    ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
                    : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
                }`}
              >
                {isZh ? persona.nameZh : persona.nameEn}
              </button>
            );
          })}
        </div>
      </div>

      {/* 6 Slash Commands + Grounded AI Brief & Turbo Actions */}
      <div className="grid grid-cols-1 @[680px]:grid-cols-[1.15fr_0.95fr] gap-5">
        <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3.5">
          <div className="flex flex-wrap gap-1.5">
            {SLASH_COMMANDS.map((cmd) => (
              <button
                key={cmd.command}
                type="button"
                onClick={() => setActiveCommand(cmd.command)}
                className={`rounded-md border px-2.5 py-1 font-mono text-[11px] slice-transition-card cursor-pointer ${
                  activeCommand === cmd.command
                    ? 'border-[var(--signal-live-border)] bg-[var(--accent)] text-[var(--signal-live-ink)] font-semibold'
                    : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
                }`}
              >
                {cmd.command}
              </button>
            ))}
          </div>

          <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between font-mono text-[10.5px] text-[var(--muted-foreground)]">
              <span className="inline-flex items-center gap-1.5 text-[var(--foreground)]">
                <Bot className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                <span>
                  {isZh ? activePersona.nameZh : activePersona.nameEn} · {activeCommand}
                </span>
              </span>
              <span>{aiMode === 'turbo' ? '⚡ Turbo (20/turn)' : 'Read-Only Ask'}</span>
            </div>

            <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--foreground)]">
              {groundedOutput}
            </p>

            {voiceActive ? (
              <div className="rounded border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-2.5 py-2 font-mono text-[10.5px] text-[var(--signal-live-ink)] slice-log-enter">
                ● VAD Live Caption (~0.39s): &ldquo;#27570 + #11115 lock Swarm RP at 16+ pts; avoid G410 early Nectar before 60s.&rdquo;
              </div>
            ) : null}
          </div>

          <div className="border-t border-[var(--sp-border-subtle)] pt-2.5">
            <button
              type="button"
              onClick={() => setShowPromptInspector((prev) => !prev)}
              className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {showPromptInspector ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {isZh
                  ? `查看实时 assembleSystemPrompt() (${assembledPrompt.length} chars / 28,000 budget)`
                  : `Inspect live assembleSystemPrompt() (${assembledPrompt.length} / 28,000 chars)`}
              </span>
            </button>

            {showPromptInspector ? (
              <pre className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] p-2.5 font-mono text-[10px] leading-relaxed text-[var(--text-body)] whitespace-pre-wrap">
                {assembledPrompt}
              </pre>
            ) : null}
          </div>
        </div>

        {/* Turbo sp27-action Execution & Live Receipts */}
        <div
          data-guide-target="demo-ai-turbo"
          className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)]/90 p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 mono-micro-label text-[var(--foreground)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span>SP27-ACTION SANDBOX MUTATIONS</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--muted-foreground)]">
              {sandbox.turboReceipts.length} {isZh ? '条回执' : 'receipts'}
            </span>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => handleExecuteTurboPreset('tag_27570')}
              className="w-full rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 text-left font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
            >
              ⚡ add_tag (#27570 -&gt; &quot;AI Swarm Anchor&quot;)
            </button>
            <button
              type="button"
              onClick={() => handleExecuteTurboPreset('ban_28410')}
              className="w-full rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 text-left font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
            >
              ⚡ {sandbox.bannedTeams.includes(28410) ? 'unban_team' : 'ban_team'} (#28410 · Brag Audit)
            </button>
            <button
              type="button"
              onClick={() => handleExecuteTurboPreset('playoff_u1_blue')}
              className="w-full rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 text-left font-mono text-[11px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] slice-transition-card cursor-pointer"
            >
              ⚡ playoff_set_match_winner ({sandbox.projectedBracket[0]?.matchId ?? 'U1'} -&gt; BLUE)
            </button>
          </div>

          {lastGuardNotice ? (
            <div className="rounded-lg border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 font-mono text-[10.5px] text-[var(--status-warn-fg)]">
              {lastGuardNotice}
            </div>
          ) : null}

          <div className="rounded-lg border border-[var(--sp-border-subtle)] bg-[var(--secondary)] p-3 space-y-1.5 min-h-[96px]">
            <div className="mono-micro-label text-[var(--muted-foreground)]">TURBO AUDIT RECEIPTS</div>
            {sandbox.turboReceipts.length === 0 ? (
              <p className="text-[11px] font-mono text-[var(--muted-foreground)]">
                {isZh
                  ? '点击上方 ⚡ 指令即可实时改写沙盘榜单或淘汰赛对阵。'
                  : 'Trigger a ⚡ action above to mutate live Rankings or Playoff state.'}
              </p>
            ) : (
              sandbox.turboReceipts.slice(0, 4).map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between gap-2 font-mono text-[10.5px] slice-log-enter"
                >
                  <span className="text-[var(--signal-live-ink)] truncate">✓ {rec.summary}</span>
                  <span className="shrink-0 text-[var(--muted-foreground)]">{rec.actedAsUsername}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
