import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Compass,
  HardDrive,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  RotateCcw,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import brandIconUrl from '@/assets/brand/icon.svg';
import '@/components/guide/demo.css';
import '@/components/guide/guide.css';
import { DemoPitScoutPanel } from '@/components/guide/DemoPitScoutPanel';
import { DemoScheduleHistoryPanel } from '@/components/guide/DemoScheduleHistoryPanel';
import { DemoTransferTray } from '@/components/guide/DemoTransferTray';
import { GuideSpotlightOverlay } from '@/components/guide/GuideSpotlightOverlay';
import { InteractiveMatchScorer } from '@/components/guide/InteractiveMatchScorer';
import {
  AiCopilotPanel,
  PitHubWorkbenchPanel,
  PlayoffSimulatorPanel,
  RankingsFormulaPanel,
  WhiteboardPanel,
} from '@/components/slices';
import type { SpotlightGuideStepSpec } from '@/data/portalContent';
import { usePortalSandbox, type SandboxDeviceRole } from '@/sandbox/PortalSandboxContext';
import {
  DEMO_TAB_SPECS,
  pickLocalized,
  usePortalLocale,
  usePortalNavigation,
  usePortalTheme,
  type DemoTabId,
  type PortalLocale,
} from '@/types/portal';

export interface DemoAppViewProps {
  readonly locale?: PortalLocale;
}

const MOBILE_PRIMARY_TABS: readonly DemoTabId[] = ['scout', 'pit', 'schedule', 'rankings'];

/**
 * Standalone Single-Player Formal-App-Style Demo View (`EventView.vue` architecture without live networking).
 * Features:
 * - Formal EventView Topbar + Virtual Transfer Tray + Local Persona switcher + Spotlight Guide toggle + AI Dock toggle
 * - 9 Formal Sub-Nav Tabs (`scout` | `pit` | `pitbox` | `schedule` | `whiteboard` | `rankings` | `playoff` | `history` | `transfer`)
 * - Persistent Right AI Copilot Dock (`Alt+I` shortcut)
 * - Mobile bottom bar + More drawer (`0` horizontal overflow at `390x844`)
 * - 8-Step Interactive Spotlight Coach Overlay (`GuideSpotlightOverlay`)
 */
export function DemoAppView({ locale: propLocale }: DemoAppViewProps) {
  const localeCtx = usePortalLocale();
  const locale = propLocale ?? localeCtx.locale;
  const isZh = locale === 'zh';

  const { theme, toggleTheme } = usePortalTheme();
  const { demoTab, setDemoTab, guideMode, setGuideMode, openHome } = usePortalNavigation();
  const sandbox = usePortalSandbox();

  const [aiDockOpen, setAiDockOpen] = useState(false);
  const [aiDockExpanded, setAiDockExpanded] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [guideStepIndex, setGuideStepIndex] = useState(0);

  // Alt+I shortcut to toggle AI Copilot Dock matching real ScoutingPro27 EventView
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setAiDockOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleGuideMode = () => {
    if (!guideMode) {
      setGuideStepIndex(0);
      setGuideMode(true);
    } else {
      setGuideMode(false);
    }
  };

  const handlePrepareSpotlightStep = useCallback(
    (step: SpotlightGuideStepSpec) => {
      setMobileMoreOpen(false);
      setDemoTab(step.tab);
      if (step.openAiDock) {
        setAiDockOpen(true);
      } else {
        setAiDockOpen(false);
      }
    },
    [setDemoTab],
  );

  const renderMainPanel = () => {
    switch (demoTab) {
      case 'scout':
        return (
          <InteractiveMatchScorer
            locale={locale}
            modeLabel={
              isZh
                ? '单机离线沙箱 · ECDSA P-256 签名'
                : 'LOCAL SANDBOX · ECDSA P-256 SIGNED'
            }
            onPackInfoExported={() => {
              // Optionally stay on scout with feedback; transfer button badge updates immediately
            }}
          />
        );
      case 'pit':
        return <DemoPitScoutPanel locale={locale} />;
      case 'pitbox':
        return (
          <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-6 shadow-[inset_0_1px_0_var(--specular-highlight)]">
            <PitHubWorkbenchPanel locale={locale} />
          </div>
        );
      case 'schedule':
        return <DemoScheduleHistoryPanel locale={locale} mode="schedule" />;
      case 'whiteboard':
        return (
          <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-6 shadow-[inset_0_1px_0_var(--specular-highlight)]">
            <WhiteboardPanel locale={locale} />
          </div>
        );
      case 'rankings':
        return (
          <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-6 shadow-[inset_0_1px_0_var(--specular-highlight)]">
            <RankingsFormulaPanel locale={locale} />
          </div>
        );
      case 'playoff':
        return (
          <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-4 sm:p-6 shadow-[inset_0_1px_0_var(--specular-highlight)]">
            <PlayoffSimulatorPanel locale={locale} />
          </div>
        );
      case 'history':
        return <DemoScheduleHistoryPanel locale={locale} mode="history" />;
      case 'transfer':
        return <DemoTransferTray locale={locale} />;
    }
  };

  return (
    <div className="min-h-dvh xl:h-dvh flex flex-col demo-dot-grid text-[var(--foreground)] overflow-x-clip">
      {/* Formal App Topbar (Zero Network Sync) */}
      <header className="sticky top-0 z-40 border-b border-[var(--sp-border)] bg-[var(--nav-bg-scrolled)] backdrop-blur-md shrink-0">
        <div className="px-3 sm:px-5 h-15 flex items-center justify-between gap-2">
          {/* Left: Back to Portal + Brand + Event Meta */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => openHome('hero')}
              className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{isZh ? '返回介绍页' : 'Portal'}</span>
            </button>

            <span className="hidden sm:flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--sp-border-strong)] bg-[var(--secondary)] overflow-hidden shrink-0">
              <img src={brandIconUrl} alt="" width={26} height={26} className="h-6 w-6 object-contain" />
            </span>

            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs sm:text-sm font-semibold tracking-[-0.015em] truncate text-[var(--foreground)]">
                  {sandbox.event.name}
                </span>
                <span
                  style={{
                    borderColor: 'var(--signal-live-border)',
                    backgroundColor: 'var(--signal-live-bg)',
                    color: 'var(--signal-live-ink)',
                  }}
                  className="hidden lg:inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] shrink-0"
                >
                  {sandbox.event.ftcYear} {sandbox.event.ftcEventCode}
                </span>
              </div>
              <div className="text-[10.5px] sm:text-[11px] font-mono text-[var(--muted-foreground)] truncate">
                Code: <strong className="text-[var(--foreground)]">{sandbox.event.inviteCode}</strong> ·{' '}
                {isZh ? '本地沙箱 · 单机自传模式' : 'LOCAL SANDBOX · SINGLE-PLAYER'}
              </div>
            </div>
          </div>

          {/* Right: Transfer Tray + Persona + Guide Mode + AI Copilot + Theme + Lang + Reset */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Virtual Transfer Tray Shortcut */}
            <button
              type="button"
              data-guide-target="demo-topbar-transfer"
              onClick={() => setDemoTab('transfer')}
              style={
                demoTab === 'transfer'
                  ? {
                      borderColor: 'var(--signal-live-border)',
                      backgroundColor: 'var(--signal-live-bg)',
                    }
                  : undefined
              }
              className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              <HardDrive className="h-3.5 w-3.5 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{isZh ? '离线自传' : 'Virtual Transfer'}</span>
              <span className="rounded-full bg-[var(--card)] border border-[var(--sp-border)] px-1.5 py-0.2 font-mono text-[10px]">
                {sandbox.usbFiles.length}
              </span>
            </button>

            {/* Simulated Local Persona Switcher (Desktop) */}
            <select
              aria-label={isZh ? '模拟当前操作身份' : 'Simulated local persona'}
              value={sandbox.activeDeviceRole}
              onChange={(e) => sandbox.setActiveDeviceRole(e.target.value as SandboxDeviceRole)}
              className="hidden lg:block min-h-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-2.5 text-xs font-mono text-[var(--foreground)]"
            >
              <option value="host">{isZh ? '视角: 主机笔记本' : 'Role: Host Laptop'}</option>
              <option value="scout">{isZh ? '视角: 侦察员 Alice' : 'Role: Scout Alice'}</option>
              <option value="pit">{isZh ? '视角: Pit 组 Bob' : 'Role: Pit Crew Bob'}</option>
            </select>

            {/* Spotlight Guide Mode Toggle */}
            <button
              type="button"
              onClick={handleToggleGuideMode}
              aria-pressed={guideMode}
              style={
                guideMode
                  ? {
                      borderColor: 'var(--signal-live-ink)',
                      backgroundColor: 'var(--signal-live-ink)',
                      color: theme === 'light' ? '#ffffff' : '#000101',
                    }
                  : undefined
              }
              className={`guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-2.5 sm:px-3 rounded-full border text-xs font-medium cursor-pointer ${
                guideMode
                  ? 'font-semibold'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{isZh ? 'Guide 模式' : 'Guide Mode'}</span>
            </button>

            {/* JetBrains-style AI Copilot Dock Toggle */}
            <button
              type="button"
              data-guide-target="demo-topbar-ai"
              aria-pressed={aiDockOpen}
              onClick={() => setAiDockOpen((prev) => !prev)}
              style={
                aiDockOpen
                  ? {
                      borderColor: 'var(--status-ai-border)',
                      backgroundColor: 'var(--status-ai-bg)',
                      color: 'var(--status-ai-fg)',
                    }
                  : undefined
              }
              className="guide-action-btn inline-flex items-center gap-1.5 min-h-9 px-2.5 sm:px-3 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
              title="Alt+I"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">AI Copilot</span>
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'light'}
              aria-label={
                theme === 'dark'
                  ? isZh
                    ? '切换浅色主题'
                    : 'Switch to light theme'
                  : isZh
                    ? '切换深色主题'
                    : 'Switch to dark theme'
              }
              className="guide-action-btn inline-flex items-center justify-center h-9 w-9 rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {/* ZH / EN Quick Switch */}
            <button
              type="button"
              onClick={localeCtx.toggleLocale}
              aria-label={isZh ? 'Switch to English' : '切换为中文'}
              className="guide-action-btn min-h-9 px-2.5 rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              {isZh ? 'EN' : '中文'}
            </button>

            {/* Reset Sandbox */}
            <button
              type="button"
              onClick={() => sandbox.resetSandbox()}
              aria-label={isZh ? '重置单机沙盒' : 'Reset Sandbox'}
              title={isZh ? '重置单机沙盒' : 'Reset Sandbox'}
              className="guide-action-btn hidden sm:inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Desktop Formal Sub-Nav Tab Bar (hidden on mobile <768px where MobileBottomNav applies) */}
        <nav
          aria-label={isZh ? '正式版模块导航' : 'Formal Demo Modules'}
          className="hidden md:flex px-5 border-t border-[var(--sp-border-subtle)] items-center gap-1 overflow-x-auto"
        >
          {DEMO_TAB_SPECS.map((tab) => {
            const active = tab.id === demoTab;
            return (
              <button
                key={tab.id}
                type="button"
                data-guide-target={`demo-tab-${tab.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => setDemoTab(tab.id)}
                className={`guide-tab-btn relative px-3.5 py-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  active
                    ? 'text-[var(--foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
                }`}
              >
                <span>{pickLocalized(tab.label, locale)}</span>
                <span
                  aria-hidden="true"
                  className="demo-tab-indicator inset-x-1.5"
                  style={{
                    transform: active ? 'scaleX(1)' : 'scaleX(0)',
                    opacity: active ? 1 : 0,
                  }}
                />
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Workspace + Persistent Right AI Copilot Dock */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <main className="flex-1 min-w-0 overflow-y-auto pb-24 md:pb-10">
          <div className="mx-auto w-full max-w-[1360px] px-3.5 sm:px-6 py-5 sm:py-6">
            {renderMainPanel()}
          </div>
        </main>

        {/* Right Persistent AI Copilot Dock (>=1280px side split, <1280px slide-over drawer) */}
        {aiDockOpen ? (
          <aside
            aria-label={isZh ? 'AI 战术副驾驶侧边栏' : 'AI Copilot Dock'}
            data-guide-target="demo-ai-dock"
            className={`demo-dock-panel flex flex-col border-l border-[var(--sp-border)] bg-[var(--card)] z-30 ${
              aiDockExpanded
                ? 'fixed inset-y-0 right-0 w-full max-w-[min(860px,calc(100vw-16px))] shadow-2xl'
                : 'fixed inset-y-0 right-0 w-full max-w-[min(420px,calc(100vw-16px))] xl:static xl:w-[420px] xl:max-w-none shrink-0 shadow-2xl xl:shadow-none'
            }`}
          >
            <div className="px-4 py-3 border-b border-[var(--sp-border)] bg-[var(--secondary)] flex items-center justify-between gap-2 shrink-0">
              <div className="inline-flex items-center gap-2">
                <Bot className="h-4 w-4 text-[var(--status-ai-fg)]" aria-hidden="true" />
                <span className="font-mono text-xs font-semibold text-[var(--foreground)]">
                  AI Copilot Dock · Alt+I
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAiDockExpanded((prev) => !prev)}
                  aria-label={aiDockExpanded ? (isZh ? '收窄侧栏' : 'Collapse dock') : isZh ? '展开侧栏' : 'Expand dock'}
                  className="guide-action-btn inline-flex items-center justify-center h-8 w-8 rounded-md border border-[var(--sp-border)] bg-[var(--card)] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
                >
                  {aiDockExpanded ? (
                    <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAiDockOpen(false);
                    setAiDockExpanded(false);
                  }}
                  aria-label={isZh ? '关闭 AI 侧边栏' : 'Close AI Dock'}
                  className="guide-action-btn inline-flex items-center justify-center h-8 w-8 rounded-md border border-[var(--sp-border)] bg-[var(--card)] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              <AiCopilotPanel locale={locale} />
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile Bottom Navigation (<768px) mirroring MobileBottomNav.vue */}
      <nav
        aria-label={isZh ? '移动端工作台底部导航' : 'Mobile Demo Navigation'}
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--sp-border)] bg-[var(--nav-bg-scrolled)] backdrop-blur-md px-2 py-1.5 grid grid-cols-5 gap-1"
      >
        {MOBILE_PRIMARY_TABS.map((id) => {
          const spec = DEMO_TAB_SPECS.find((t) => t.id === id);
          if (!spec) return null;
          const active = demoTab === id;
          return (
            <button
              key={id}
              type="button"
              data-guide-target={`demo-tab-${id}`}
              onClick={() => {
                setDemoTab(id);
                setMobileMoreOpen(false);
              }}
              className={`guide-tab-btn min-h-10 rounded-lg px-1 text-[11px] font-medium truncate cursor-pointer ${
                active
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {pickLocalized(spec.label, locale)}
            </button>
          );
        })}

        <button
          type="button"
          aria-expanded={mobileMoreOpen}
          onClick={() => setMobileMoreOpen((prev) => !prev)}
          className={`guide-tab-btn min-h-10 rounded-lg px-1 inline-flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer ${
            mobileMoreOpen || !MOBILE_PRIMARY_TABS.includes(demoTab)
              ? 'bg-[var(--secondary)] text-[var(--signal-live-ink)] border border-[var(--signal-live-border)]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="leading-none mt-0.5">{isZh ? '更多' : 'More'}</span>
        </button>
      </nav>

      {/* Mobile "More" Sheet */}
      {mobileMoreOpen ? (
        <div className="md:hidden fixed inset-x-2 bottom-16 z-40 demo-sheet-enter rounded-2xl border border-[var(--sp-border-strong)] bg-[var(--card)] p-3 shadow-2xl space-y-2">
          <div className="grid grid-cols-2 gap-2">
            {DEMO_TAB_SPECS.filter((t) => !MOBILE_PRIMARY_TABS.includes(t.id)).map((tab) => {
              const active = demoTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-guide-target={`demo-tab-${tab.id}`}
                  onClick={() => {
                    setDemoTab(tab.id);
                    setMobileMoreOpen(false);
                  }}
                  className={`guide-tab-btn min-h-10 px-3 rounded-lg border text-xs font-medium text-left cursor-pointer ${
                    active
                      ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                      : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)]'
                  }`}
                >
                  {pickLocalized(tab.label, locale)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setAiDockOpen(true);
                setMobileMoreOpen(false);
              }}
              className="guide-tab-btn min-h-10 px-3 rounded-lg border border-[var(--status-ai-border)] bg-[var(--status-ai-bg)] text-xs font-medium text-[var(--status-ai-fg)] text-left cursor-pointer"
            >
              AI Copilot
            </button>
          </div>
        </div>
      ) : null}

      {/* 8-Step Interactive Spotlight Coach Overlay */}
      <GuideSpotlightOverlay
        active={guideMode}
        locale={locale}
        stepIndex={guideStepIndex}
        onStepChange={setGuideStepIndex}
        onExit={() => setGuideMode(false)}
        onPrepareStep={handlePrepareSpotlightStep}
      />
    </div>
  );
}
