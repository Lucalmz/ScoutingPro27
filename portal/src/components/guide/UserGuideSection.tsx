import { useId, useState, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Compass,
  Cpu,
  HardDrive,
  Laptop,
  Network,
  Play,
  ShieldCheck,
  Smartphone,
  Terminal,
  Wrench,
} from 'lucide-react';
import { CopyCommandButton } from '@/components/guide/CopyCommandButton';
import '@/components/guide/guide.css';
import {
  DEPLOYMENT_MODES,
  ENGINEERING_PROOF_CARDS,
  ROLE_WORKFLOWS,
  VERIFIED_PORTAL_LINKS,
  type DeploymentModeConfig,
  type RoleWorkflowConfig,
} from '@/data/portalContent';
import {
  pickLocalized,
  usePortalNavigation,
  usePortalTheme,
  type DemoTabId,
  type DeploymentModeId,
  type GuideRoleId,
  type PortalLocale,
  type PortalSectionProps,
} from '@/types/portal';

function handleHorizontalTabKeys<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  currentId: T,
  onSelect: (nextId: T) => void,
) {
  const index = ids.indexOf(currentId);
  if (index < 0) return;

  let nextIndex = -1;
  if (event.key === 'ArrowRight') {
    nextIndex = (index + 1) % ids.length;
  } else if (event.key === 'ArrowLeft') {
    nextIndex = (index - 1 + ids.length) % ids.length;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = ids.length - 1;
  }

  if (nextIndex >= 0) {
    event.preventDefault();
    const nextId = ids[nextIndex];
    if (nextId !== undefined) {
      onSelect(nextId);
    }
  }
}

function DeploymentIcon({ modeId }: { readonly modeId: DeploymentModeId }) {
  switch (modeId) {
    case 'desktop-host':
      return <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'mobile-pwa':
      return <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'qr-airgapped':
      return <HardDrive className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

function RoleIcon({ roleId }: { readonly roleId: GuideRoleId }) {
  switch (roleId) {
    case 'head-scout':
      return <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'field-scouter':
      return <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'pit-crew':
      return <Wrench className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'strategist':
      return <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

function renderRoleHeading(locale: PortalLocale) {
  const isZh = locale === 'zh';
  return (
    <div className="mb-10 sm:mb-12">
      <div className="inline-flex items-center gap-2 mb-4">
        <span className="relative inline-flex h-2 w-2" aria-hidden="true">
          <span className="signal-dot-ring absolute inset-0 rounded-full" />
          <span className="signal-dot-core relative h-2 w-2 rounded-full" />
        </span>
        <span className="mono-micro-label text-[var(--signal-live-ink)]">
          {isZh
            ? '在线单机 Demo 入口 · 四角色指南与部署拓扑'
            : 'SINGLE-PLAYER DEMO ENTRY · WORKFLOWS & TOPOLOGIES'}
        </span>
      </div>

      <h2
        id="guide-heading"
        className={`max-w-5xl text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
          isZh ? 'leading-[1.06]' : 'leading-[0.95]'
        }`}
      >
        <span className="block text-[var(--foreground)]">
          {isZh ? '分角色实战工作流。' : 'Role-based tournament workflows.'}
        </span>
        <span className="block mt-1.5 heading-metallic-line">
          {isZh
            ? '零云端拓扑与独立单机 Demo。'
            : 'Switch topologies or enter live Demo.'}
        </span>
      </h2>

      <p className="mt-4 max-w-[66ch] text-sm sm:text-[15px] leading-relaxed text-[var(--text-secondary)]">
        {isZh
          ? '授人以鱼，也授人以渔：赛队可直接打开下方免安装原版 Vue 3 工作台 Demo（剥离同步内核，预置 BIOBUZZ 模拟数据）；开发者则可将底层 P2P + CRDT 内核作为零框架依赖 npm 包一行引入。'
          : 'Ready for match day and reusable as code: launch the real Vue 3 workbench Demo against pre-seeded BIOBUZZ data below, or import the framework-agnostic P2P + CRDT kernel directly from npm.'}
      </p>
    </div>
  );
}

/**
 * Lean Home `#guide` section:
 * - Free Explore Demo vs Interactive Spotlight Guide Entry Cards
 * - Deployment Topology Reference + Accessible Switch
 * - 4-Role Reference Playbooks
 * - 4 `.edge-fading-hairline` Engineering Proof Cards
 */
export function UserGuideSection({ locale }: PortalSectionProps) {
  const isZh = locale === 'zh';
  const baseId = useId();
  const { openDemo, openDocs } = usePortalNavigation();
  const { theme } = usePortalTheme();

  const [selectedMode, setSelectedMode] = useState<DeploymentModeId>('desktop-host');
  const [isHybridRelay, setIsHybridRelay] = useState<boolean>(false);
  const [selectedRole, setSelectedRole] = useState<GuideRoleId>('head-scout');

  const modeConfig: DeploymentModeConfig =
    DEPLOYMENT_MODES.find((m) => m.id === selectedMode) ?? DEPLOYMENT_MODES[0]!;
  const activeProfile = isHybridRelay ? modeConfig.hybrid : modeConfig.offline;

  const roleConfig: RoleWorkflowConfig =
    ROLE_WORKFLOWS.find((r) => r.id === selectedRole) ?? ROLE_WORKFLOWS[0]!;

  const modeIds = DEPLOYMENT_MODES.map((m) => m.id);
  const roleIds = ROLE_WORKFLOWS.map((r) => r.id);

  const quickDemoModules: readonly { id: DemoTabId; labelZh: string; labelEn: string }[] = [
    { id: 'scout', labelZh: '正赛计分', labelEn: 'Scout' },
    { id: 'pit', labelZh: '展位侦察', labelEn: 'Pit Scout' },
    { id: 'pitbox', labelZh: '3D Pit Hub', labelEn: 'Pit Hub' },
    { id: 'schedule', labelZh: '赛程排班', labelEn: 'Schedule' },
    { id: 'whiteboard', labelZh: '战术白板', labelEn: 'Whiteboard' },
    { id: 'rankings', labelZh: '排名与公式', labelEn: 'Rankings' },
    { id: 'playoff', labelZh: '淘汰赛推演', labelEn: 'Playoff MC' },
    { id: 'history', labelZh: '历史记录', labelEn: 'History' },
  ];

  return (
    <section
      id="guide"
      data-stage-slot="4"
      aria-labelledby="guide-heading"
      className="scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24"
    >
      {renderRoleHeading(locale)}

      {/* Part 1: Dual Single-Player Demo Experience Entry Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-10">
        {/* Card A: Free Explore Single-Player Demo */}
        <div className="double-bezel">
          <div className="double-bezel-inner surface-machined-card p-6 sm:p-7 h-full flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--signal-live-ink)]">
                  MODE 01 · STANDALONE WORKBENCH
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--signal-live-ink)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)]" aria-hidden="true" />
                  <span>{isZh ? '免联网单机运行' : 'ZERO NETWORK'}</span>
                </span>
              </div>

              <h3 className="mt-3 text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                {isZh ? '全量复用原版工作台 Demo' : 'Full Original Workbench Demo'}
              </h3>

              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)] m-0">
                {isZh
                  ? '直接运行原版 Vue 3 EventView 与完整 Pit Wall 样式：正赛打分、展位侦察、Pit Hub 3D CAD 运动学与防虚电实验室、赛程预测、战术白板、SP-NP OPR 排名、淘汰赛蒙特卡洛与自定义字段管理器。'
                  : 'Runs the full original Vue 3 EventView & Pit Wall CSS: live BIOBUZZ scoring, Pit Scout, Three.js Pit Hub CAD & False-Charge Lab, Schedule Predictor, Tactical Whiteboard, SP-NP OPR Rankings, Playoff MC, and Custom Fields.'}
              </p>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {quickDemoModules.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => openDemo(m.id, false)}
                    className="guide-tab-btn min-h-8 px-2.5 py-1 rounded-md border border-[var(--sp-border)] bg-[var(--secondary)] font-mono text-[11px] text-[var(--text-body)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer"
                  >
                    {isZh ? m.labelZh : m.labelEn}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => openDemo('scout', false)}
                className="guide-action-btn inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)] text-sm font-medium hover:opacity-90 cursor-pointer"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>{isZh ? '进入原版交互 Demo' : 'Launch Live Demo'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Card B: 10-Step Spotlight Coach Guide Mode */}
        <div className="double-bezel">
          <div className="double-bezel-inner surface-machined-card p-6 sm:p-7 h-full flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="mono-micro-label text-[var(--signal-live-ink)]">
                  MODE 02 · 10-STEP SPOTLIGHT COACH
                </span>
                <span className="font-mono text-[10.5px] text-[var(--muted-foreground)]">
                  HIGHLIGHT OVERLAY
                </span>
              </div>

              <h3 className="mt-3 text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                {isZh ? 'Guide 高光聚光灯引导模式' : 'Interactive Spotlight Guide Mode'}
              </h3>

              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)] m-0">
                {isZh
                  ? '首次上手不知点哪里？在全量原版 Vue 3 工作台上开启 10 步高光条引导：自动切换页签、聚光框选核心控件，并给出清晰的「下一步该干啥」动作提示条，带您走完正赛打分、3D 机械臂、防虚电到蒙特卡洛推演。'
                  : 'New to ScoutingPro27? Launch the 10-step spotlight highlight bar over the real Vue 3 workbench: auto-switches tabs, frames active controls, and shows clear action cues from live scoring & 3D CAD through Playoff Monte Carlo.'}
              </p>

              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono text-[var(--text-secondary)]">
                <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2">
                  01–05 · {isZh ? '计分 / 展位 / 3D CAD / 防虚电 / 赛程' : 'Scout / Pit / 3D CAD / Battery / Schedule'}
                </div>
                <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2">
                  06–10 · {isZh ? '白板 / OPR / 淘汰赛 / 改单 / AI' : 'Whiteboard / OPR / Playoff / History / AI'}
                </div>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => openDemo('scout', true)}
                style={{
                  borderColor: 'var(--signal-live-ink)',
                  backgroundColor: 'var(--signal-live-ink)',
                  color: theme === 'light' ? '#ffffff' : '#000101',
                }}
                className="guide-action-btn inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-full border text-sm font-semibold hover:brightness-105 cursor-pointer"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>{isZh ? '开启 10 步高光引导' : 'Start 10-Step Spotlight Guide'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Part 2: Deployment Topology Reference & Decision Switch */}
      <div className="double-bezel">
        <div className="double-bezel-inner surface-machined-card p-5 sm:p-8">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-[var(--sp-border)]">
            <div
              role="tablist"
              aria-label={isZh ? '部署形态选择' : 'Deployment topology selector'}
              className="flex flex-wrap items-center gap-2"
            >
              {DEPLOYMENT_MODES.map((mode) => {
                const isActive = mode.id === selectedMode;
                return (
                  <button
                    key={mode.id}
                    id={`${baseId}-mode-tab-${mode.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`${baseId}-mode-panel`}
                    onClick={() => setSelectedMode(mode.id)}
                    onKeyDown={(e) =>
                      handleHorizontalTabKeys(e, modeIds, mode.id, setSelectedMode)
                    }
                    className={`guide-tab-btn inline-flex items-center gap-2 min-h-11 px-3.5 py-2 rounded-lg border text-[13px] font-medium cursor-pointer ${
                      isActive
                        ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                        : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-body)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)]'
                    }`}
                  >
                    <DeploymentIcon modeId={mode.id} />
                    <span>{pickLocalized(mode.tabLabel, locale)}</span>
                  </button>
                );
              })}
            </div>

            {/* Accessible Operational Profile Switch */}
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] px-3.5 py-2.5 shadow-[inset_0_1px_0_var(--specular-highlight)]">
              <button
                type="button"
                onClick={() => setIsHybridRelay(false)}
                className={`guide-tab-btn text-xs font-medium min-h-8 px-1.5 rounded cursor-pointer ${
                  !isHybridRelay
                    ? 'text-[var(--foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--text-body)]'
                }`}
              >
                {isZh ? '零云端纯离线' : 'Zero-Cloud Offline'}
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={isHybridRelay}
                aria-label={
                  isZh
                    ? '切换零云端离线与混合中继 + AI 模式'
                    : 'Toggle between Zero-Cloud Offline and Hybrid Relay + AI mode'
                }
                onClick={() => setIsHybridRelay((prev) => !prev)}
                className={`guide-switch-track shrink-0 ${
                  isHybridRelay ? 'bg-[#00c758]' : ''
                }`}
              >
                <span className="guide-switch-thumb" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setIsHybridRelay(true)}
                className={`guide-tab-btn inline-flex items-center gap-1.5 text-xs font-medium min-h-8 px-1.5 rounded cursor-pointer ${
                  isHybridRelay
                    ? 'text-[var(--foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--text-body)]'
                }`}
              >
                <span>{isZh ? '混合中继 + AI' : 'Hybrid Relay + AI'}</span>
                <span
                  className={`h-1.5 w-1.5 rounded-full transition-opacity duration-[240ms] ${
                    isHybridRelay ? 'bg-[var(--signal-live)] opacity-100' : 'bg-[var(--muted-foreground)] opacity-40'
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Live Recalculated Topology Readout Panel */}
          <div
            id={`${baseId}-mode-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-mode-tab-${modeConfig.id}`}
            key={`${modeConfig.id}-${isHybridRelay ? 'hybrid' : 'offline'}`}
            className="guide-panel-transition pt-6"
          >
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 mb-2">
                  <span className="mono-micro-label text-[var(--muted-foreground)]">{modeConfig.badge}</span>
                  <span className="text-[var(--muted-foreground)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5 mono-micro-label text-[var(--foreground)]">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isHybridRelay ? 'bg-[var(--signal-live)]' : 'bg-[var(--muted-foreground)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{activeProfile.statusTag}</span>
                  </span>
                </div>
                <p className="text-sm sm:text-[15px] text-[var(--text-body)] max-w-[68ch] leading-relaxed m-0">
                  {pickLocalized(modeConfig.summary, locale)}
                </p>
              </div>

              <div className="shrink-0 rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] px-4 py-3 shadow-[inset_0_1px_0_var(--specular-highlight)]">
                <div className="mono-micro-label text-[var(--muted-foreground)]">
                  {isZh ? '云端托管费用' : 'CLOUD HOSTING COST'}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">
                    {activeProfile.cloudCost}
                  </span>
                  <span className="text-xs font-mono text-[var(--signal-live-ink)]">
                    {pickLocalized(activeProfile.modeLabel, locale)}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-[var(--muted-foreground)]">
                  {pickLocalized(activeProfile.cloudCostNote, locale)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[var(--muted-foreground)]">
                  <Network className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span>{isZh ? '绑定端点 / 来源' : 'BIND / ORIGIN'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[var(--foreground)] break-words leading-relaxed">
                  {activeProfile.bindEndpoint}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[var(--muted-foreground)]">
                  <Terminal className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span>{isZh ? '端口与传输通道' : 'PORTS & TRANSPORT'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[var(--foreground)] break-words leading-relaxed">
                  {activeProfile.portsAndTransport}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[var(--muted-foreground)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span>{isZh ? '延迟与合并引擎' : 'LATENCY & MERGE'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[var(--foreground)] break-words leading-relaxed">
                  {activeProfile.syncAndLatency}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[var(--muted-foreground)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
                  <span>{isZh ? '零信任安全门禁' : 'SECURITY GATE'}</span>
                </div>
                <div className="mt-2 text-xs sm:text-[12.5px] text-[var(--foreground)] break-words leading-relaxed">
                  {pickLocalized(activeProfile.securityGate, locale)}
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--sp-border)] bg-[var(--card)] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="mono-micro-label text-[var(--muted-foreground)]">
                  {pickLocalized(activeProfile.commandLabel, locale)}
                </div>
                <pre className="mt-1.5 m-0 overflow-x-auto font-mono text-xs text-[var(--foreground)] whitespace-pre">
                  <code>{activeProfile.command}</code>
                </pre>
              </div>
              <CopyCommandButton value={activeProfile.command} locale={locale} />
            </div>
          </div>
        </div>
      </div>

      {/* Part 3: Compact 4-Role Reference Playbooks ("怎么用") */}
      <div className="mt-10 sm:mt-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-4">
          <div>
            <div className="mono-micro-label text-[var(--muted-foreground)]">
              {isZh ? '赛场四岗位速查手册' : 'ARENA ROLE PLAYBOOKS'}
            </div>
            <h3 className="mt-1.5 text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[var(--foreground)]">
              {isZh ? '按你的岗位选择，四步直接上手' : 'Pick your arena role — 4 concrete steps'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => openDocs()}
            className="guide-tab-btn inline-flex items-center gap-1.5 min-h-8 px-3 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] font-mono text-[11px] text-[var(--signal-live-ink)] hover:brightness-105 cursor-pointer w-fit"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{isZh ? '进入完整分机型教程中心 →' : 'Open full device manual →'}</span>
          </button>
        </div>

        {/* Dedicated Tutorial Center Quick-Jump Zone */}
        <div className="mb-6 rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 sm:p-5 flex flex-col gap-3 shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="mono-micro-label text-[var(--signal-live-ink)]">
              {isZh ? '教程专区 · 按你的设备或功能直达保姆级指南' : 'TUTORIAL CENTER · JUMP BY DEVICE OR TOPIC'}
            </span>
            <button
              type="button"
              onClick={() => openDocs()}
              className="guide-tab-btn text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer bg-transparent border-0 p-0"
            >
              {isZh ? '全部章节 →' : 'All chapters →'}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { labelZh: 'Windows 主机 .msi', labelEn: 'Windows .msi', device: 'windows' as const },
                { labelZh: 'macOS Gatekeeper', labelEn: 'macOS .dmg', device: 'macos' as const },
                { labelZh: 'Android 国行 / 鸿蒙 4.x', labelEn: 'Android FOSS', device: 'android-foss' as const },
                { labelZh: 'Android 海外 Full', labelEn: 'Android Full', device: 'android-full' as const },
                { labelZh: 'iOS / 纯血鸿蒙 5+', labelEn: 'iOS / HarmonyOS 5+', device: 'ios-harmony' as const },
              ] as const
            ).map((item) => (
              <button
                key={item.device}
                type="button"
                onClick={() => openDocs({ device: item.device })}
                className="guide-tab-btn min-h-8 px-3 py-1 rounded-full border border-[var(--sp-border-strong)] bg-[var(--card)] font-mono text-[11.5px] text-[var(--foreground)] hover:border-[var(--signal-live-border)] hover:text-[var(--signal-live-ink)] cursor-pointer"
              >
                {isZh ? item.labelZh : item.labelEn}
              </button>
            ))}
            <button
              type="button"
              onClick={() => openDocs({ topic: 'pit-hub' })}
              className="guide-tab-btn min-h-8 px-3 py-1 rounded-full border border-[var(--sp-border)] bg-[var(--card)] font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {isZh ? 'Pit Hub 3D & 防虚电' : 'Pit Hub 3D & Battery'}
            </button>
            <button
              type="button"
              onClick={() => openDocs({ topic: 'match-scouting' })}
              className="guide-tab-btn min-h-8 px-3 py-1 rounded-full border border-[var(--sp-border)] bg-[var(--card)] font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {isZh ? 'BIOBUZZ 记分规则' : 'BIOBUZZ Scoring'}
            </button>
            <button
              type="button"
              onClick={() => openDocs({ topic: 'troubleshooting' })}
              className="guide-tab-btn min-h-8 px-3 py-1 rounded-full border border-[var(--sp-border)] bg-[var(--card)] font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer"
            >
              {isZh ? '14 条急救 FAQ' : '14 FAQ Fixes'}
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label={isZh ? '赛场角色工作流切换' : 'Arena role workflow selector'}
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-4"
        >
          {ROLE_WORKFLOWS.map((role) => {
            const isActive = role.id === selectedRole;
            return (
              <button
                key={role.id}
                id={`${baseId}-role-tab-${role.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${baseId}-role-panel`}
                onClick={() => setSelectedRole(role.id)}
                onKeyDown={(e) =>
                  handleHorizontalTabKeys(e, roleIds, role.id, setSelectedRole)
                }
                className={`guide-tab-btn text-left rounded-xl border p-3.5 min-h-14 cursor-pointer ${
                  isActive
                    ? 'border-[var(--sp-border-strong)] bg-[var(--accent)] shadow-[inset_0_1px_0_var(--specular-highlight)]'
                    : 'border-[var(--sp-border)] bg-[var(--card)] hover:border-[var(--sp-border-strong)] hover:bg-[var(--secondary)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-2 text-sm font-medium ${
                      isActive ? 'text-[var(--foreground)]' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <RoleIcon roleId={role.id} />
                    <span>{pickLocalized(role.roleLabel, locale)}</span>
                  </span>
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 transition-opacity duration-[240ms] ${
                      isActive ? 'bg-[var(--signal-live)] opacity-100' : 'bg-[var(--muted-foreground)] opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1.5 mono-micro-label text-[var(--muted-foreground)] truncate">
                  {pickLocalized(role.deviceTag, locale)}
                </div>
              </button>
            );
          })}
        </div>

        <div className="double-bezel">
          <div
            id={`${baseId}-role-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-role-tab-${roleConfig.id}`}
            key={roleConfig.id}
            className="double-bezel-inner surface-machined-card guide-panel-transition p-5 sm:p-7"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[var(--sp-border)]">
              <div className="min-w-0">
                <div className="mono-micro-label text-[var(--muted-foreground)]">
                  {isZh ? '界面导航路径' : 'UI NAVIGATION PATH'} · {roleConfig.uiTabsPath}
                </div>
                <p className="mt-2 text-sm sm:text-[15px] text-[var(--foreground)] leading-relaxed m-0">
                  {pickLocalized(roleConfig.outcomeNote, locale)}
                </p>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2.5 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0 w-full lg:w-auto lg:max-w-[440px]">
                <div className="min-w-0 flex-1">
                  <div className="mono-micro-label text-[var(--muted-foreground)] truncate">
                    {pickLocalized(roleConfig.primaryCommandLabel, locale)}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-[var(--text-body)] truncate">
                    {roleConfig.primaryCommand}
                  </div>
                </div>
                <CopyCommandButton
                  value={roleConfig.primaryCommand}
                  locale={locale}
                  compact
                />
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
              {roleConfig.steps.map((step) => (
                <article
                  key={step.step}
                  className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 sm:p-5 flex flex-col justify-between gap-3.5 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center justify-center rounded-md border border-[var(--sp-border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--foreground)]">
                        STEP {step.step}
                      </span>
                      <h4 className="text-[15px] sm:text-base font-medium text-[var(--foreground)] tracking-[-0.01em] m-0">
                        {pickLocalized(step.title, locale)}
                      </h4>
                    </div>
                    <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--text-secondary)] m-0">
                      {pickLocalized(step.body, locale)}
                    </p>
                  </div>

                  {step.commandOrAction ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0">
                      <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--text-body)] overflow-x-auto whitespace-nowrap">
                        {step.commandOrAction}
                      </code>
                      <CopyCommandButton
                        value={step.commandOrAction}
                        locale={locale}
                        compact
                      />
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Part 4: Engineering Proof Cards with .edge-fading-hairline top & bottom borders */}
      <div className="mt-12 sm:mt-14">
        <div className="mono-micro-label text-[var(--muted-foreground)] mb-5">
          {isZh
            ? '工程实证指标 · 拒绝空口宣传'
            : 'VERIFIED ENGINEERING PROOF · MEASURED IN REPO'}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          {ENGINEERING_PROOF_CARDS.map((card) => (
            <article key={card.id} className="guide-proof-card flex flex-col justify-between min-w-0">
              <div className="edge-fading-hairline w-full" aria-hidden="true" />
              <div className="py-5 px-2 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="mono-micro-label text-[var(--muted-foreground)]">{card.eyebrow}</div>
                  <div className="mt-2.5 text-2xl sm:text-[28px] font-medium tracking-[-0.03em] text-[var(--foreground)] leading-none">
                    {card.metric}
                  </div>
                  <h3 className="mt-2 text-sm font-medium text-[var(--foreground)] m-0">
                    {pickLocalized(card.title, locale)}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                    {pickLocalized(card.detail, locale)}
                  </p>
                </div>
                <div className="pt-1 font-mono text-[10.5px] text-[var(--muted-foreground)] truncate">
                  {card.sourceRef}
                </div>
              </div>
              <div className="edge-fading-hairline w-full" aria-hidden="true" />
            </article>
          ))}
        </div>
      </div>

      {/* Part 5: Honest Boundaries (The Last 1%) & Reusable Kernel Callout */}
      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 double-bezel">
          <div className="double-bezel-inner surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between gap-3">
            <div>
              <div className="mono-micro-label text-[var(--status-warn-fg)]">
                {isZh ? '诚实边界 · 最后 1% 与物理兜底' : 'HONEST BOUNDARIES · THE LAST 1%'}
              </div>
              <h3 className="mt-2 text-base sm:text-lg font-medium tracking-[-0.015em] text-[var(--foreground)] m-0">
                {isZh ? '我们主动做出的取舍与极端场馆方案' : 'Explicit trade-offs and physical fallbacks'}
              </h3>
              <ul className="mt-3 m-0 pl-4 space-y-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                <li>
                  {isZh
                    ? '跨赛季换代需改代码与公式：为深度内置 Rule A215 invErf、Brag 吹牛指数与 3D 备战，我们舍弃了通用 JSON 拖拽表单。'
                    : 'Cross-season rewrites need code updates: we traded generic JSON form builders for exact Rule A215 invErf math, Brag Index, and 3D Pit Hub workflows.'}
                </li>
                <li>
                  {isZh
                    ? '禁私建热点且无外网场馆：WebRTC 无法打洞时自动退守 U 盘 / AirDrop .event 与 .info 文件夹扫描与按需合并，绝不依赖收费云端。'
                    : 'No-rogue-Wi-Fi & zero-WAN arenas: when WebRTC cannot punch holes, fall back to USB/AirDrop .event & .info folder scans and selective merge.'}
                </li>
                <li>
                  {isZh
                    ? 'macOS ad-hoc 签名与 iOS 后台挂起：开源 .dmg 首次启动需一次 Gatekeeper 放行；iPhone 切后台暂停 WebRTC，回到前台自动反熵补齐。'
                    : 'macOS Gatekeeper & iOS backgrounding: ad-hoc .dmg builds need one-time Open Anyway approval; iOS pauses WebRTC in background and resumes cleanly.'}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 double-bezel">
          <div className="double-bezel-inner surface-machined-card p-5 sm:p-6 h-full flex flex-col justify-between gap-4">
            <div>
              <div className="mono-micro-label text-[var(--signal-live-ink)]">
                {isZh ? '授人以渔 · 开发者开源内核' : 'FOR DEVELOPERS · REUSABLE KERNEL'}
              </div>
              <h3 className="mt-2 text-base sm:text-lg font-medium tracking-[-0.015em] text-[var(--foreground)] m-0">
                prometheus-sync@0.3.1
              </h3>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                {isZh
                  ? '零框架依赖的 WebRTC P2P + TinyBase CRDT + 晶振单调钟内核（275 项独立单测），内置 Host 公钥指纹钉扎（&hp=）、发现心跳验签与 60 KiB keepalive 守卫。'
                  : 'Framework-agnostic WebRTC P2P + TinyBase CRDT + calibrated clock SDK (275 kernel tests) with Host key-pinning (&hp=), signed discovery heartbeats, and 60 KiB keepalive guard.'}
              </p>
              <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] px-3 py-2 min-w-0">
                <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--foreground)] overflow-x-auto whitespace-nowrap">
                  npm i prometheus-sync
                </code>
                <CopyCommandButton value="npm i prometheus-sync" locale={locale} compact />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
              <a
                href={VERIFIED_PORTAL_LINKS.prometheusSyncNpm}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--signal-live-ink)] hover:underline no-underline"
              >
                npm package -&gt;
              </a>
              <a
                href={VERIFIED_PORTAL_LINKS.prometheusSyncRepo}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--text-secondary)] hover:text-[var(--foreground)] no-underline"
              >
                Prometheus-sync-core -&gt;
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
