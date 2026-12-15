import { useId, useState, type KeyboardEvent } from 'react';
import {
  Cpu,
  HardDrive,
  Laptop,
  Network,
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
  type DeploymentModeConfig,
  type RoleWorkflowConfig,
} from '@/data/portalContent';
import {
  pickLocalized,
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
        <span className="mono-micro-label text-[#9e998e]">
          {isZh
            ? '部署决策开关 · 四角色实战工作流'
            : 'DEPLOYMENT TOPOLOGY · TOURNAMENT WORKFLOWS'}
        </span>
      </div>

      <h2
        id="guide-heading"
        className={`max-w-5xl text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
          isZh ? 'leading-[1.06]' : 'leading-[0.95]'
        }`}
      >
        <span className="block text-[#ecebe7]">
          {isZh ? '分角色实战工作流。' : 'Role-based tournament workflows.'}
        </span>
        <span className="block mt-1.5 bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
          {isZh
            ? '零云端拓扑按场馆实时切换。'
            : 'Switch topologies in real time.'}
        </span>
      </h2>

      <p className="mt-4 max-w-[62ch] text-sm sm:text-[15px] leading-relaxed text-[#9e998e]">
        {isZh
          ? 'ScoutingPro27 为 MIT 开源项目，无 SaaS 订阅档位。下方开关真实重算部署端点、传输端口、安全核验链路与可执行启动命令，并拆解领队、看台、Pit 与战术四类角色怎么用。'
          : 'ScoutingPro27 is MIT open-source with zero SaaS tiers. Toggle deployment topologies and offline/hybrid modes below to recalculate live ports, security gates, and launch commands alongside verified 4-role field guides.'}
      </p>
    </div>
  );
}

/**
 * Stage 4 Interactive Decision Controls, 4-Role Field Workflows ("怎么用"),
 * and Edge-Fading Engineering Proof Cards for `#guide`.
 */
export function UserGuideSection({ locale }: PortalSectionProps) {
  const isZh = locale === 'zh';
  const baseId = useId();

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

  return (
    <section
      id="guide"
      data-stage-slot="4"
      aria-labelledby="guide-heading"
      className="scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24"
    >
      {renderRoleHeading(locale)}

      {/* Part 1: Real Interactive Deployment Mode & Offline/Hybrid Switch */}
      <div className="double-bezel">
        <div className="double-bezel-inner surface-machined-card p-5 sm:p-8">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-white/[0.08]">
            {/* 3 Deployment Mode Tabs */}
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
                        ? 'border-white/25 bg-[#ecebe7] text-[#000101]'
                        : 'border-white/[0.1] bg-[#040608] text-[#b5b0a6] hover:text-[#ecebe7] hover:border-white/20'
                    }`}
                  >
                    <DeploymentIcon modeId={mode.id} />
                    <span>{pickLocalized(mode.tabLabel, locale)}</span>
                  </button>
                );
              })}
            </div>

            {/* Accessible Operational Profile Switch: Zero-Cloud Offline vs Hybrid Relay + AI */}
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.09] bg-[#040608]/95 px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
              <button
                type="button"
                onClick={() => setIsHybridRelay(false)}
                className={`guide-tab-btn text-xs font-medium min-h-8 px-1.5 rounded cursor-pointer ${
                  !isHybridRelay ? 'text-[#ecebe7]' : 'text-[#757168] hover:text-[#b5b0a6]'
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
                  isHybridRelay ? 'bg-[#00c758]' : 'bg-[#101215]'
                }`}
              >
                <span className="guide-switch-thumb" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setIsHybridRelay(true)}
                className={`guide-tab-btn inline-flex items-center gap-1.5 text-xs font-medium min-h-8 px-1.5 rounded cursor-pointer ${
                  isHybridRelay ? 'text-[#ecebe7]' : 'text-[#757168] hover:text-[#b5b0a6]'
                }`}
              >
                <span>{isZh ? '混合中继 + AI' : 'Hybrid Relay + AI'}</span>
                <span
                  className={`h-1.5 w-1.5 rounded-full transition-opacity duration-[240ms] ${
                    isHybridRelay ? 'bg-[#00c758] opacity-100' : 'bg-[#757168] opacity-40'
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
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 mb-2">
                  <span className="mono-micro-label text-[#757168]">{modeConfig.badge}</span>
                  <span className="text-[#757168]" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5 mono-micro-label text-[#ecebe7]">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isHybridRelay ? 'bg-[#00c758]' : 'bg-[#ecebe7]/75'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{activeProfile.statusTag}</span>
                  </span>
                </div>
                <p className="text-sm sm:text-[15px] text-[#b5b0a6] max-w-[68ch] leading-relaxed m-0">
                  {pickLocalized(modeConfig.summary, locale)}
                </p>
              </div>

              {/* Cloud Hosting Cost Metric Anchor */}
              <div className="shrink-0 rounded-xl border border-white/[0.09] bg-[#040608] px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                <div className="mono-micro-label text-[#757168]">
                  {isZh ? '云端托管费用' : 'CLOUD HOSTING COST'}
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#ecebe7]">
                    {activeProfile.cloudCost}
                  </span>
                  <span className="text-xs font-mono text-[#00c758]">
                    {pickLocalized(activeProfile.modeLabel, locale)}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-[#8e897f]">
                  {pickLocalized(activeProfile.cloudCostNote, locale)}
                </div>
              </div>
            </div>

            {/* 4-Column Live Recalculated Network/Port/Security Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="rounded-xl border border-white/[0.08] bg-[#040608]/85 p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[#757168]">
                  <Network className="h-3.5 w-3.5 text-[#9e998e]" aria-hidden="true" />
                  <span>{isZh ? '绑定端点 / 来源' : 'BIND / ORIGIN'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[#ecebe7] break-words leading-relaxed">
                  {activeProfile.bindEndpoint}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#040608]/85 p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[#757168]">
                  <Terminal className="h-3.5 w-3.5 text-[#9e998e]" aria-hidden="true" />
                  <span>{isZh ? '端口与传输通道' : 'PORTS & TRANSPORT'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[#ecebe7] break-words leading-relaxed">
                  {activeProfile.portsAndTransport}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#040608]/85 p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[#757168]">
                  <Cpu className="h-3.5 w-3.5 text-[#9e998e]" aria-hidden="true" />
                  <span>{isZh ? '延迟与合并引擎' : 'LATENCY & MERGE'}</span>
                </div>
                <div className="mt-2 font-mono text-xs sm:text-[12.5px] text-[#ecebe7] break-words leading-relaxed">
                  {activeProfile.syncAndLatency}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#040608]/85 p-4 min-w-0">
                <div className="flex items-center gap-1.5 mono-micro-label text-[#757168]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
                  <span>{isZh ? '零信任安全门禁' : 'SECURITY GATE'}</span>
                </div>
                <div className="mt-2 text-xs sm:text-[12.5px] text-[#ecebe7] break-words leading-relaxed">
                  {pickLocalized(activeProfile.securityGate, locale)}
                </div>
              </div>
            </div>

            {/* Recalculated Executable Command Bar */}
            <div className="mt-4 rounded-xl border border-white/[0.09] bg-[#020204] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="mono-micro-label text-[#757168]">
                  {pickLocalized(activeProfile.commandLabel, locale)}
                </div>
                <pre className="mt-1.5 m-0 overflow-x-auto font-mono text-xs text-[#ecebe7] whitespace-pre">
                  <code>{activeProfile.command}</code>
                </pre>
              </div>
              <CopyCommandButton value={activeProfile.command} locale={locale} />
            </div>
          </div>
        </div>
      </div>

      {/* Part 2: 4-Role Interactive Workflow Tabs ("怎么用") */}
      <div className="mt-10 sm:mt-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-4">
          <div>
            <div className="mono-micro-label text-[#757168]">
              {isZh ? '赛场四岗位分工手册' : 'ARENA ROLE PLAYBOOKS'}
            </div>
            <h3 className="mt-1.5 text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[#ecebe7]">
              {isZh ? '按你的岗位选择，四步直接上手' : 'Pick your arena role — 4 concrete steps'}
            </h3>
          </div>
          <span className="mono-micro-label text-[#757168]">
            {isZh ? '依据 USER_GUIDE & PIT_HUB_GUIDE 实测校验' : 'VERIFIED AGAINST USER_GUIDE & PIT_HUB_GUIDE'}
          </span>
        </div>

        {/* Role Selector Tablist */}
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
                    ? 'border-white/25 bg-[#07090d] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                    : 'border-white/[0.08] bg-[#020204] hover:border-white/20 hover:bg-[#040608]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-2 text-sm font-medium ${
                      isActive ? 'text-[#ecebe7]' : 'text-[#9e998e]'
                    }`}
                  >
                    <RoleIcon roleId={role.id} />
                    <span>{pickLocalized(role.roleLabel, locale)}</span>
                  </span>
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 transition-opacity duration-[240ms] ${
                      isActive ? 'bg-[#00c758] opacity-100' : 'bg-[#757168] opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-1.5 mono-micro-label text-[#757168] truncate">
                  {pickLocalized(role.deviceTag, locale)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Role Tabpanel */}
        <div className="double-bezel">
          <div
            id={`${baseId}-role-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-role-tab-${roleConfig.id}`}
            key={roleConfig.id}
            className="double-bezel-inner surface-machined-card guide-panel-transition p-5 sm:p-7"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
              <div className="min-w-0">
                <div className="mono-micro-label text-[#757168]">
                  {isZh ? '界面导航路径' : 'UI NAVIGATION PATH'} · {roleConfig.uiTabsPath}
                </div>
                <p className="mt-2 text-sm sm:text-[15px] text-[#ecebe7] leading-relaxed m-0">
                  {pickLocalized(roleConfig.outcomeNote, locale)}
                </p>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2.5 rounded-lg border border-white/[0.09] bg-[#020204] px-3 py-2 min-w-0 w-full lg:w-auto lg:max-w-[440px]">
                <div className="min-w-0 flex-1">
                  <div className="mono-micro-label text-[#757168] truncate">
                    {pickLocalized(roleConfig.primaryCommandLabel, locale)}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-[#b5b0a6] truncate">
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

            {/* 4 Numbered Workflow Step Cards */}
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
              {roleConfig.steps.map((step) => (
                <article
                  key={step.step}
                  className="rounded-xl border border-white/[0.08] bg-[#040608]/80 p-4 sm:p-5 flex flex-col justify-between gap-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] min-w-0"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex items-center justify-center rounded-md border border-white/[0.12] bg-[#020204] px-2 py-0.5 font-mono text-[11px] font-medium text-[#ecebe7]">
                        STEP {step.step}
                      </span>
                      <h4 className="text-[15px] sm:text-base font-medium text-[#ecebe7] tracking-[-0.01em] m-0">
                        {pickLocalized(step.title, locale)}
                      </h4>
                    </div>
                    <p className="mt-2.5 text-[13.5px] leading-relaxed text-[#9e998e] m-0">
                      {pickLocalized(step.body, locale)}
                    </p>
                  </div>

                  {step.commandOrAction ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#020204] px-3 py-2 min-w-0">
                      <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[#b5b0a6] overflow-x-auto whitespace-nowrap">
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

      {/* Part 3: Engineering Proof Cards with .edge-fading-hairline top & bottom borders */}
      <div className="mt-12 sm:mt-14">
        <div className="mono-micro-label text-[#757168] mb-5">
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
                  <div className="mono-micro-label text-[#757168]">{card.eyebrow}</div>
                  <div className="mt-2.5 text-2xl sm:text-[28px] font-medium tracking-[-0.03em] text-[#ecebe7] leading-none">
                    {card.metric}
                  </div>
                  <h3 className="mt-2 text-sm font-medium text-[#ecebe7] m-0">
                    {pickLocalized(card.title, locale)}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#9e998e] m-0">
                    {pickLocalized(card.detail, locale)}
                  </p>
                </div>
                <div className="pt-1 font-mono text-[10.5px] text-[#757168] truncate">
                  {card.sourceRef}
                </div>
              </div>
              <div className="edge-fading-hairline w-full" aria-hidden="true" />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
