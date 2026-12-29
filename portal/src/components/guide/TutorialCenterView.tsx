import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Download,
  Globe,
  Info,
  Laptop,
  Lightbulb,
  Play,
  Search,
  Smartphone,
  Wrench,
  X,
} from 'lucide-react';
import { CopyCommandButton } from '@/components/guide/CopyCommandButton';
import '@/components/guide/guide.css';
import { VERIFIED_PORTAL_LINKS } from '@/data/portalContent';
import {
  DEVICE_TUTORIAL_TRACKS,
  TUTORIAL_TOPIC_AREAS,
  type TutorialContentBlock,
  type TutorialTopicArea,
} from '@/data/tutorialData';
import { formatReleaseSize, useLatestRelease } from '@/hooks/useLatestRelease';
import {
  pickLocalized,
  usePortalNavigation,
  type PortalLocale,
  type PortalSectionProps,
  type TutorialDeviceId,
  type TutorialTopicId,
} from '@/types/portal';
import { resolveDefaultTutorialDevice } from '@/utils/tutorialRouting';

function DeviceTrackIcon({ id }: { readonly id: TutorialDeviceId }) {
  switch (id) {
    case 'windows':
    case 'macos':
      return <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'android-foss':
    case 'android-full':
      return <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'ios-harmony':
      return <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

function handleTabKeys<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  current: T,
  onSelect: (next: T) => void,
) {
  const idx = ids.indexOf(current);
  if (idx < 0) return;
  let nextIdx = -1;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIdx = (idx + 1) % ids.length;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIdx = (idx - 1 + ids.length) % ids.length;
  } else if (event.key === 'Home') {
    nextIdx = 0;
  } else if (event.key === 'End') {
    nextIdx = ids.length - 1;
  }
  if (nextIdx >= 0) {
    event.preventDefault();
    const target = ids[nextIdx];
    if (target !== undefined) onSelect(target);
  }
}

function textMatchesQuery(query: string, ...values: (string | undefined)[]): boolean {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return values.some((v) => (v ?? '').toLowerCase().includes(q));
}

function renderBlock(block: TutorialContentBlock, key: string, locale: PortalLocale) {
  const isZh = locale === 'zh';
  switch (block.kind) {
    case 'table':
      return (
        <div key={key} className="space-y-2">
          {block.caption ? (
            <div className="font-mono text-[11.5px] text-[var(--muted-foreground)]">
              {pickLocalized(block.caption, locale)}
            </div>
          ) : null}
          <div className="overflow-x-auto rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)]">
            <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--sp-border)] bg-[var(--card)]">
                  {block.headers.map((h, hi) => (
                    <th
                      key={hi}
                      className="px-3.5 py-2.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-[var(--muted-foreground)]"
                    >
                      {pickLocalized(h, locale)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, ri) => (
                  <tr
                    key={ri}
                    className="border-b border-[var(--sp-border)] last:border-b-0 align-top"
                  >
                    {row.map((cell, ci) => (
                      <td
                        key={ci}
                        className={`px-3.5 py-2.5 leading-relaxed ${
                          ci === 0
                            ? 'font-medium text-[var(--foreground)] whitespace-nowrap sm:whitespace-normal'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {pickLocalized(cell, locale)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'steps':
      return (
        <div key={key} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {block.items.map((item, idx) => (
            <article
              key={idx}
              className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 flex flex-col justify-between gap-3 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
            >
              <div>
                <div className="flex items-center gap-2">
                  {item.badge ? (
                    <span className="inline-flex items-center justify-center rounded-md border border-[var(--sp-border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--signal-live-ink)] shrink-0">
                      {item.badge}
                    </span>
                  ) : null}
                  <h4 className="text-[14.5px] font-medium text-[var(--foreground)] m-0">
                    {pickLocalized(item.title, locale)}
                  </h4>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                  {pickLocalized(item.body, locale)}
                </p>
              </div>
              {item.command ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0">
                  <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--foreground)] overflow-x-auto whitespace-nowrap">
                    {item.command}
                  </code>
                  <CopyCommandButton value={item.command} locale={locale} compact />
                </div>
              ) : null}
            </article>
          ))}
        </div>
      );

    case 'callout': {
      const Icon =
        block.tone === 'warning' ? AlertTriangle : block.tone === 'tip' ? Lightbulb : Info;
      const borderClass =
        block.tone === 'warning'
          ? 'border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] text-[var(--status-warn-fg)]'
          : block.tone === 'tip'
            ? 'border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-[var(--foreground)]'
            : 'border-[var(--sp-border-strong)] bg-[var(--secondary)] text-[var(--foreground)]';
      return (
        <div
          key={key}
          role={block.tone === 'warning' ? 'note' : undefined}
          className={`rounded-xl border p-4 space-y-2 ${borderClass}`}
        >
          <div className="flex items-center gap-2 text-[13.5px] font-medium">
            <Icon
              className={`h-4 w-4 shrink-0 ${
                block.tone === 'tip' ? 'text-[var(--signal-live-ink)]' : ''
              }`}
              aria-hidden="true"
            />
            <span>{pickLocalized(block.title, locale)}</span>
          </div>
          <p className="m-0 text-[13px] leading-relaxed opacity-90">
            {pickLocalized(block.body, locale)}
          </p>
          {block.command ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0 text-[var(--foreground)]">
              <code className="min-w-0 flex-1 font-mono text-[11.5px] overflow-x-auto whitespace-nowrap">
                {block.command}
              </code>
              <CopyCommandButton value={block.command} locale={locale} compact />
            </div>
          ) : null}
        </div>
      );
    }

    case 'faq':
      return (
        <div key={key} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {block.items.map((item, idx) => (
            <article
              key={idx}
              className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 shadow-[inset_0_1px_0_var(--specular-highlight)]"
            >
              <h4 className="text-[14px] font-medium text-[var(--foreground)] m-0 leading-snug">
                {pickLocalized(item.q, locale)}
              </h4>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                {pickLocalized(item.a, locale)}
              </p>
              <span className="sr-only">{isZh ? '解答' : 'Answer'}</span>
            </article>
          ))}
        </div>
      );
  }
}

function filterTopicArea(topic: TutorialTopicArea, query: string): TutorialTopicArea | null {
  const q = query.trim().toLowerCase();
  if (!q) return topic;
  if (
    textMatchesQuery(
      q,
      topic.title.zh,
      topic.title.en,
      topic.subtitle.zh,
      topic.subtitle.en,
      topic.shortLabel.zh,
      topic.shortLabel.en,
    )
  ) {
    return topic;
  }
  const matchedSections = topic.sections.filter((sec) => {
    if (
      textMatchesQuery(
        q,
        sec.title.zh,
        sec.title.en,
        sec.summary.zh,
        sec.summary.en,
      )
    ) {
      return true;
    }
    return sec.blocks.some((b) => {
      if (b.kind === 'steps') {
        return b.items.some((i) =>
          textMatchesQuery(q, i.title.zh, i.title.en, i.body.zh, i.body.en, i.command),
        );
      }
      if (b.kind === 'callout') {
        return textMatchesQuery(q, b.title.zh, b.title.en, b.body.zh, b.body.en, b.command);
      }
      if (b.kind === 'faq') {
        return b.items.some((i) =>
          textMatchesQuery(q, i.q.zh, i.q.en, i.a.zh, i.a.en),
        );
      }
      if (b.kind === 'table') {
        return (
          textMatchesQuery(q, b.caption?.zh, b.caption?.en) ||
          b.rows.some((r) => r.some((c) => textMatchesQuery(q, c.zh, c.en)))
        );
      }
      return false;
    });
  });
  return matchedSections.length > 0 ? { ...topic, sections: matchedSections } : null;
}

/**
 * Dedicated Portal Tutorial Center (`#/docs`):
 * - Part A: Device-specific step-by-step setup tracks (`windows`, `macos`, `android-foss`, `android-full`, `ios-harmony`)
 * - Part B: Categorized arena playbook (`onboarding`, `match-scouting`, `pit-scout`, `pit-hub`, `strategy-ai`, `troubleshooting`)
 * - Replaces retired local Markdown manuals as the single online source of truth.
 */
export function TutorialCenterView({ locale }: PortalSectionProps) {
  const isZh = locale === 'zh';
  const baseId = useId();
  const { release, platform } = useLatestRelease();
  const { docsDevice, docsTopic, setDocsDevice, setDocsTopic, openHome, openDemo } =
    usePortalNavigation();

  const detectedDevice = resolveDefaultTutorialDevice(platform);
  const activeDevice: TutorialDeviceId = docsDevice ?? detectedDevice;
  const activeTopic: TutorialTopicId = docsTopic;

  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const deviceTrack =
    DEVICE_TUTORIAL_TRACKS.find((t) => t.id === activeDevice) ?? DEVICE_TUTORIAL_TRACKS[0]!;
  const deviceIds = DEVICE_TUTORIAL_TRACKS.map((t) => t.id);
  const topicIds = TUTORIAL_TOPIC_AREAS.map((t) => t.id);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredTopics = useMemo(
    () =>
      TUTORIAL_TOPIC_AREAS.map((t) => filterTopicArea(t, normalizedQuery)).filter(
        (t): t is TutorialTopicArea => t !== null,
      ),
    [normalizedQuery],
  );

  const filteredDeviceTracks = useMemo(() => {
    if (!normalizedQuery) return [];
    return DEVICE_TUTORIAL_TRACKS.filter(
      (track) =>
        textMatchesQuery(
          normalizedQuery,
          track.title.zh,
          track.title.en,
          track.subtitle.zh,
          track.subtitle.en,
          track.recommendedFor.zh,
          track.recommendedFor.en,
        ) ||
        track.steps.some((s) =>
          textMatchesQuery(
            normalizedQuery,
            s.title.zh,
            s.title.en,
            s.action.zh,
            s.action.en,
            s.verify.zh,
            s.verify.en,
            s.warning?.zh,
            s.warning?.en,
            s.command,
          ),
        ),
    );
  }, [normalizedQuery]);

  const currentTopic =
    TUTORIAL_TOPIC_AREAS.find((t) => t.id === activeTopic) ?? TUTORIAL_TOPIC_AREAS[0]!;

  const resolvedDownload = (() => {
    switch (deviceTrack.downloadKind) {
      case 'windows': {
        const a = release?.assets.windows ?? null;
        return {
          href: a?.url ?? VERIFIED_PORTAL_LINKS.githubLatestRelease,
          direct: Boolean(a),
          isPwa: false,
          size: a ? formatReleaseSize(a.size) : '',
          label: isZh ? '下载 Windows .msi' : 'Download Windows .msi',
        };
      }
      case 'mac-arm64': {
        const a = release?.assets.macArm64 ?? null;
        return {
          href: a?.url ?? VERIFIED_PORTAL_LINKS.githubLatestRelease,
          direct: Boolean(a),
          isPwa: false,
          size: a ? formatReleaseSize(a.size) : '',
          label: isZh ? '下载 macOS .dmg' : 'Download macOS .dmg',
        };
      }
      case 'android-foss': {
        const a = release?.assets.androidFoss ?? null;
        return {
          href: a?.url ?? VERIFIED_PORTAL_LINKS.cloudPwa,
          direct: Boolean(a),
          isPwa: !a,
          size: a ? formatReleaseSize(a.size) : '',
          label: a
            ? isZh
              ? '下载 FOSS 零 GMS .apk'
              : 'Download FOSS .apk'
            : isZh
              ? 'APK 即将发布 · 先用 Cloud PWA'
              : 'Open Cloud PWA (APK pending)',
        };
      }
      case 'android-full': {
        const a = release?.assets.androidFull ?? null;
        return {
          href: a?.url ?? VERIFIED_PORTAL_LINKS.cloudPwa,
          direct: Boolean(a),
          isPwa: !a,
          size: a ? formatReleaseSize(a.size) : '',
          label: a
            ? isZh
              ? '下载 Full .apk'
              : 'Download Full .apk'
            : isZh
              ? 'APK 即将发布 · 先用 Cloud PWA'
              : 'Open Cloud PWA (APK pending)',
        };
      }
      case 'pwa':
        return {
          href: VERIFIED_PORTAL_LINKS.cloudPwa,
          direct: false,
          isPwa: true,
          size: '',
          label: isZh ? '打开 Cloud PWA' : 'Launch Cloud PWA',
        };
    }
  })();

  const totalMatches = filteredDeviceTracks.length + filteredTopics.length;

  return (
    <div className="pt-24 sm:pt-28 pb-16 px-5 sm:px-8 lg:px-12">
      {/* Header & Instant Search */}
      <header className="mb-10 sm:mb-12">
        <button
          type="button"
          onClick={() => openHome('hero')}
          className="guide-tab-btn inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)] cursor-pointer mb-5"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isZh ? '返回首页' : 'Back to Home'}</span>
        </button>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 mb-3">
              <BookOpen className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
              <span className="mono-micro-label text-[var(--signal-live-ink)]">
                {isZh
                  ? '唯一官方教程真相源 · 已替代本地 Markdown 手册'
                  : 'SINGLE OFFICIAL TUTORIAL HUB · REPLACES LOCAL MD'}
              </span>
            </div>

            <h1
              className={`text-[34px] sm:text-[46px] font-medium tracking-[-0.025em] m-0 ${
                isZh ? 'leading-[1.08]' : 'leading-[0.98]'
              }`}
            >
              <span className="block text-[var(--foreground)]">
                {isZh ? '分机型保姆级教程。' : 'Device-first field manual.'}
              </span>
              <span className="block mt-1 heading-metallic-line">
                {isZh ? '按区域查找，即查即用。' : 'Pick your device, follow step by step.'}
              </span>
            </h1>

            <p className="mt-3 max-w-[66ch] text-sm sm:text-[15px] leading-relaxed text-[var(--text-secondary)] m-0">
              {isZh
                ? '涵盖 Windows / macOS / Android 国行 FOSS / Android 海外 Full / iOS 与纯血鸿蒙 5+ 全机型安装指南，以及 BIOBUZZ 正赛打分、展位侦察、Pit Hub 3D 与电池防虚电 5 大模型、NFC/USB、AI 助手与 14 条高频急救 Q&A。'
                : 'Complete step-by-step setup guides for Windows, macOS, China-ROM Android FOSS, International Android Full, and iOS / HarmonyOS 5+ PWA, plus BIOBUZZ scoring, Pit Scout, Pit Hub 3D & False-Charge Lab, NFC/USB, AI Copilot, and 14 FAQ fixes.'}
            </p>
          </div>

          <div className="w-full lg:w-[340px] shrink-0">
            <label htmlFor={`${baseId}-docs-search`} className="sr-only">
              {isZh ? '搜索教程内容' : 'Search tutorials'}
            </label>
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--muted-foreground)]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                id={`${baseId}-docs-search`}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isZh ? '搜索：Gatekeeper、虚电、NFC、鸿蒙…' : 'Search: Gatekeeper, NFC, IR, HarmonyOS…'}
                className="w-full min-h-11 rounded-xl border border-[var(--sp-border-strong)] bg-[var(--secondary)] pl-10 pr-9 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none focus:border-[var(--signal-live-border)] transition-[border-color] duration-[220ms] ease-out"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label={isZh ? '清除搜索' : 'Clear search'}
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer bg-transparent border-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {normalizedQuery ? (
              <div className="mt-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                {isZh
                  ? `匹配到 ${totalMatches} 个教程模块`
                  : `Matched ${totalMatches} tutorial module(s)`}
              </div>
            ) : (
              <div className="mt-1.5 font-mono text-[11px] text-[var(--muted-foreground)]">
                {isZh ? '快捷键 Ctrl+K / ⌘K 快速检索' : 'Press Ctrl+K / ⌘K to search'}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Search Results Mode */}
      {normalizedQuery ? (
        <section aria-label={isZh ? '搜索结果' : 'Search results'} className="space-y-8">
          {totalMatches === 0 ? (
            <div className="double-bezel">
              <div className="double-bezel-inner surface-machined-card p-8 text-center">
                <p className="text-sm text-[var(--text-secondary)] m-0">
                  {isZh
                    ? `未找到包含「${searchQuery}」的教程，请尝试更换关键词或清除搜索浏览全部分类。`
                    : `No tutorial matched "${searchQuery}". Try another keyword or clear search to browse all sections.`}
                </p>
              </div>
            </div>
          ) : null}

          {filteredDeviceTracks.map((track) => (
            <div key={track.id} className="double-bezel">
              <div className="double-bezel-inner surface-machined-card p-5 sm:p-7 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="mono-micro-label text-[var(--signal-live-ink)]">{track.badge}</div>
                    <h2 className="mt-1 text-xl font-medium text-[var(--foreground)] m-0">
                      {pickLocalized(track.title, locale)}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDocsDevice(track.id);
                      setSearchQuery('');
                    }}
                    className="guide-tab-btn min-h-9 px-3.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--card)] text-xs font-medium text-[var(--foreground)] cursor-pointer"
                  >
                    {isZh ? '只看此机型' : 'Open device guide'}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {track.steps.map((s) => (
                    <article
                      key={s.step}
                      className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--signal-live-ink)]">STEP {s.step}</span>
                        <h3 className="text-[14.5px] font-medium text-[var(--foreground)] m-0">
                          {pickLocalized(s.title, locale)}
                        </h3>
                      </div>
                      <p className="text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                        {pickLocalized(s.action, locale)}
                      </p>
                      {s.command ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2">
                          <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--foreground)] overflow-x-auto whitespace-nowrap">
                            {s.command}
                          </code>
                          <CopyCommandButton value={s.command} locale={locale} compact />
                        </div>
                      ) : null}
                    </article>
                  ))}
                </div>
              </div>
            </div>
          ))}

          {filteredTopics.map((topic) => (
            <div key={topic.id} className="double-bezel">
              <div className="double-bezel-inner surface-machined-card p-5 sm:p-7 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--sp-border)]">
                  <div>
                    <div className="mono-micro-label text-[var(--signal-live-ink)]">{topic.badge}</div>
                    <h2 className="mt-1 text-xl font-medium text-[var(--foreground)] m-0">
                      {pickLocalized(topic.title, locale)}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDocsTopic(topic.id);
                      setSearchQuery('');
                    }}
                    className="guide-tab-btn min-h-9 px-3.5 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--card)] text-xs font-medium text-[var(--foreground)] cursor-pointer"
                  >
                    {isZh ? '进入此专题' : 'Open topic'}
                  </button>
                </div>
                {topic.sections.map((sec) => (
                  <div key={sec.id} className="space-y-3">
                    <h3 className="text-base font-medium text-[var(--foreground)] m-0">
                      {pickLocalized(sec.title, locale)}
                    </h3>
                    {sec.blocks.map((block, bi) => renderBlock(block, `${sec.id}-${bi}`, locale))}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div className="space-y-14">
          {/* SECTION 1: Device-Specific Step-by-Step Setup Track */}
          <section aria-labelledby={`${baseId}-device-heading`}>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-5">
              <div>
                <div className="mono-micro-label text-[var(--signal-live-ink)]">
                  {isZh ? 'ZONE 01 · 按你的机型选择安装教程' : 'ZONE 01 · CHOOSE YOUR DEVICE'}
                </div>
                <h2
                  id={`${baseId}-device-heading`}
                  className="mt-1.5 text-2xl sm:text-[28px] font-medium tracking-[-0.02em] text-[var(--foreground)] m-0"
                >
                  {isZh ? '找到你手上的设备，4 步保姆级搞定' : 'Pick your exact device for step-by-step setup'}
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] px-3 py-1 font-mono text-[11px] text-[var(--signal-live-ink)] w-fit">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {isZh ? '已自动高亮你当前的访问机型' : 'Current visitor device auto-highlighted'}
                </span>
              </span>
            </div>

            <div
              role="tablist"
              aria-label={isZh ? '机型教程切换' : 'Device tutorial selector'}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 mb-5"
            >
              {DEVICE_TUTORIAL_TRACKS.map((track) => {
                const isActive = track.id === activeDevice;
                const isDetected = track.id === detectedDevice;
                return (
                  <button
                    key={track.id}
                    id={`${baseId}-dev-tab-${track.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`${baseId}-dev-panel`}
                    onClick={() => setDocsDevice(track.id)}
                    onKeyDown={(e) => handleTabKeys(e, deviceIds, track.id, setDocsDevice)}
                    className={`guide-tab-btn text-left rounded-xl border p-3.5 cursor-pointer flex flex-col gap-1.5 ${
                      isActive
                        ? 'border-[var(--signal-live-border)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                        : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] hover:bg-[var(--secondary)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-[13.5px] font-medium">
                        <DeviceTrackIcon id={track.id} />
                        <span>{pickLocalized(track.shortLabel, locale)}</span>
                      </span>
                    </div>
                    <div
                      className={`font-mono text-[10.5px] ${
                        isActive ? 'opacity-80' : 'text-[var(--muted-foreground)]'
                      }`}
                    >
                      {isDetected
                        ? isZh
                          ? '● 已匹配当前设备'
                          : '● YOUR DEVICE'
                        : track.badge}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="double-bezel">
              <div
                id={`${baseId}-dev-panel`}
                role="tabpanel"
                aria-labelledby={`${baseId}-dev-tab-${deviceTrack.id}`}
                key={deviceTrack.id}
                className="double-bezel-inner surface-machined-card guide-panel-transition p-5 sm:p-8"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-[var(--sp-border)]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className="mono-micro-label text-[var(--signal-live-ink)]">
                        {deviceTrack.badge}
                      </span>
                      <span className="text-[var(--muted-foreground)]" aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                        {pickLocalized(deviceTrack.recommendedFor, locale)}
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                      {pickLocalized(deviceTrack.title, locale)}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)] max-w-[70ch] m-0">
                      {pickLocalized(deviceTrack.subtitle, locale)}
                    </p>
                  </div>

                  <a
                    href={resolvedDownload.href}
                    {...(resolvedDownload.direct
                      ? { rel: 'noopener noreferrer' }
                      : { target: '_blank', rel: 'noopener noreferrer' })}
                    className="guide-action-btn shrink-0 inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--secondary)] text-sm font-medium text-[var(--foreground)] hover:border-[var(--signal-live-border)] hover:text-[var(--signal-live-ink)] no-underline whitespace-nowrap"
                  >
                    {resolvedDownload.direct ? (
                      <Download className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
                    ) : resolvedDownload.isPwa ? (
                      <Globe className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
                    )}
                    <span className="tabular-nums">
                      {resolvedDownload.label}
                      {resolvedDownload.size ? ` · ${resolvedDownload.size}` : ''}
                    </span>
                  </a>
                </div>

                <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {deviceTrack.steps.map((s) => (
                    <article
                      key={s.step}
                      className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-5 flex flex-col justify-between gap-4 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex items-center justify-center rounded-md border border-[var(--sp-border)] bg-[var(--card)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--signal-live-ink)] shrink-0">
                            STEP {s.step}
                          </span>
                          <h4 className="text-[15.5px] font-medium text-[var(--foreground)] m-0 leading-snug">
                            {pickLocalized(s.title, locale)}
                          </h4>
                        </div>

                        <p className="text-[13.5px] leading-relaxed text-[var(--text-secondary)] m-0">
                          {pickLocalized(s.action, locale)}
                        </p>

                        {s.command ? (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0">
                            <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--foreground)] overflow-x-auto whitespace-nowrap">
                              {s.command}
                            </code>
                            <CopyCommandButton value={s.command} locale={locale} compact />
                          </div>
                        ) : null}

                        {s.warning ? (
                          <div className="flex items-start gap-2 rounded-lg border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2 text-[12px] leading-relaxed text-[var(--status-warn-fg)]">
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                            <span>{pickLocalized(s.warning, locale)}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex items-start gap-2 pt-3 border-t border-[var(--sp-border)] text-[12.5px] leading-relaxed text-[var(--foreground)]">
                        <CheckCircle2
                          className="h-4 w-4 mt-0.5 shrink-0 text-[var(--signal-live-ink)]"
                          aria-hidden="true"
                        />
                        <span>
                          <strong className="font-medium">
                            {isZh ? '成功标志：' : 'Success check: '}
                          </strong>
                          <span className="text-[var(--text-secondary)]">
                            {pickLocalized(s.verify, locale)}
                          </span>
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* SECTION 2: Categorized Arena Playbook (Sidebar + Panel) */}
          <section aria-labelledby={`${baseId}-topic-heading`}>
            <div className="mb-5">
              <div className="mono-micro-label text-[var(--signal-live-ink)]">
                {isZh ? 'ZONE 02 · 按赛场功能区域查阅' : 'ZONE 02 · BROWSE BY ARENA WORKFLOW'}
              </div>
              <h2
                id={`${baseId}-topic-heading`}
                className="mt-1.5 text-2xl sm:text-[28px] font-medium tracking-[-0.02em] text-[var(--foreground)] m-0"
              >
                {isZh ? '分门别类全流程指南（含 Pit Hub & 急救箱）' : 'Categorized field playbook & FAQ'}
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Mobile horizontal pills / Desktop sticky sidebar */}
              <aside className="lg:col-span-3 lg:sticky lg:top-24">
                <div
                  role="tablist"
                  aria-label={isZh ? '教程专题分类' : 'Tutorial topic categories'}
                  className="flex lg:flex-col gap-2 overflow-x-auto pb-2 lg:pb-0"
                >
                  {TUTORIAL_TOPIC_AREAS.map((topic) => {
                    const isActive = topic.id === activeTopic;
                    return (
                      <button
                        key={topic.id}
                        id={`${baseId}-topic-tab-${topic.id}`}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={`${baseId}-topic-panel`}
                        onClick={() => setDocsTopic(topic.id)}
                        onKeyDown={(e) => handleTabKeys(e, topicIds, topic.id, setDocsTopic)}
                        className={`guide-tab-btn shrink-0 lg:w-full text-left rounded-xl border px-3.5 py-3 cursor-pointer flex flex-col gap-1 ${
                          isActive
                            ? 'border-[var(--signal-live-border)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                            : 'border-[var(--sp-border)] bg-[var(--card)] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] hover:bg-[var(--secondary)]'
                        }`}
                      >
                        <span className="text-[13.5px] font-medium whitespace-nowrap lg:whitespace-normal">
                          {pickLocalized(topic.shortLabel, locale)}
                        </span>
                        <span
                          className={`font-mono text-[10px] whitespace-nowrap ${
                            isActive ? 'opacity-75' : 'text-[var(--muted-foreground)]'
                          }`}
                        >
                          {topic.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </aside>

              {/* Main Topic Content Panel */}
              <div className="lg:col-span-9 min-w-0">
                <div className="double-bezel">
                  <div
                    id={`${baseId}-topic-panel`}
                    role="tabpanel"
                    aria-labelledby={`${baseId}-topic-tab-${currentTopic.id}`}
                    key={currentTopic.id}
                    className="double-bezel-inner surface-machined-card guide-panel-transition p-5 sm:p-8 space-y-8"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-6 border-b border-[var(--sp-border)]">
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-2 mono-micro-label text-[var(--signal-live-ink)]">
                          <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{currentTopic.badge}</span>
                        </div>
                        <h3 className="mt-2 text-xl sm:text-2xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                          {pickLocalized(currentTopic.title, locale)}
                        </h3>
                        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)] max-w-[68ch] m-0">
                          {pickLocalized(currentTopic.subtitle, locale)}
                        </p>
                      </div>

                      {currentTopic.demoTab ? (
                        <button
                          type="button"
                          onClick={() => openDemo(currentTopic.demoTab, false)}
                          className="guide-action-btn shrink-0 inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-full border border-[var(--signal-live-border)] bg-[var(--signal-live-bg)] text-xs font-medium text-[var(--signal-live-ink)] hover:brightness-105 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isZh ? '在 Demo 中实操' : 'Try in Live Demo'}</span>
                        </button>
                      ) : null}
                    </div>

                    {currentTopic.sections.map((section) => (
                      <section key={section.id} className="space-y-4">
                        <div>
                          <div className="mono-micro-label text-[var(--muted-foreground)]">
                            {section.badge}
                          </div>
                          <h4 className="mt-1 text-lg font-medium tracking-[-0.015em] text-[var(--foreground)] m-0">
                            {pickLocalized(section.title, locale)}
                          </h4>
                          <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--text-secondary)] m-0">
                            {pickLocalized(section.summary, locale)}
                          </p>
                        </div>

                        <div className="space-y-4">
                          {section.blocks.map((block, bi) =>
                            renderBlock(block, `${section.id}-${bi}`, locale),
                          )}
                        </div>
                      </section>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
