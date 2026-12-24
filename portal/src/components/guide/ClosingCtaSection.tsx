import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, BookOpen, Download, Globe, Terminal } from 'lucide-react';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import { CopyCommandButton } from '@/components/guide/CopyCommandButton';
import '@/components/guide/guide.css';
import {
  QUICKSTART_DISTRIBUTIONS,
  VERIFIED_PORTAL_LINKS,
  type QuickstartDistributionSpec,
} from '@/data/portalContent';
import { formatReleaseDate, formatReleaseSize, useLatestRelease } from '@/hooks/useLatestRelease';
import { pickLocalized, usePortalTheme, type PortalSectionProps, type PortalTheme } from '@/types/portal';

type DistributionId = QuickstartDistributionSpec['id'];

interface StreamParticle {
  xRatio: number;
  y: number;
  speed: number;
  length: number;
  radius: number;
  alpha: number;
  isSignal: boolean;
}

function createParticleField(count: number): StreamParticle[] {
  const list: StreamParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const lane = ((i * 73 + 19) % 100) / 100;
    const seedA = ((i * 37 + 11) % 97) / 97;
    const seedB = ((i * 53 + 29) % 89) / 89;
    list.push({
      xRatio: 0.04 + lane * 0.92,
      y: seedA,
      speed: 0.035 + seedB * 0.055,
      length: 16 + seedA * 38,
      radius: i % 8 === 0 ? 1.65 : 1.05,
      alpha: 0.14 + seedB * 0.38,
      isSignal: i % 7 === 0,
    });
  }
  return list;
}

/**
 * Playbook Layer 4 closing CTA HTML5 Canvas 2D vertical streaming particles anchor.
 * Adapts particle & guide palette to Dark / Light theme, pauses offscreen via IntersectionObserver,
 * and renders one static frame under prefers-reduced-motion.
 */
function ClosingParticlesCanvas({ theme }: { readonly theme: PortalTheme }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeRef = useRef<PortalTheme>(theme);
  const redrawRef = useRef<(() => void) | null>(null);
  const [staticSvgFallback, setStaticSvgFallback] = useState(false);

  useEffect(() => {
    themeRef.current = theme;
    redrawRef.current?.();
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setStaticSvgFallback(true);
      return;
    }

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionQuery.matches;
    let isVisible = true;
    let isDocumentActive = document.visibilityState !== 'hidden';
    let disposed = false;
    let rafId = 0;
    let width = 1;
    let height = 1;

    const particles = createParticleField(68);

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = () => {
      const isLight = themeRef.current === 'light';
      ctx.clearRect(0, 0, width, height);

      // Subtle architectural vertical stream guides
      ctx.strokeStyle = isLight ? 'rgba(17, 18, 20, 0.055)' : 'rgba(236, 235, 231, 0.035)';
      ctx.lineWidth = 1;
      const guideColumns = 8;
      for (let c = 1; c < guideColumns; c += 1) {
        const gx = Math.round((width / guideColumns) * c) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
      }

      // Vertical upward streaming particles with restrained 90/10 monochrome + live signal conservation
      const inkRgb = isLight ? '17, 18, 20' : '236, 235, 231';
      const sigRgb = isLight ? '4, 138, 62' : '0, 199, 88';
      const alphaScale = isLight ? 0.68 : 1;

      for (const p of particles) {
        const px = p.xRatio * width;
        const py = p.y * height;
        const tailEnd = py + p.length;

        const gradient = ctx.createLinearGradient(px, py, px, tailEnd);
        if (p.isSignal) {
          gradient.addColorStop(0, `rgba(${sigRgb}, ${Math.min(0.75, (p.alpha + 0.2) * alphaScale)})`);
          gradient.addColorStop(1, `rgba(${sigRgb}, 0)`);
        } else {
          gradient.addColorStop(0, `rgba(${inkRgb}, ${p.alpha * alphaScale})`);
          gradient.addColorStop(1, `rgba(${inkRgb}, 0)`);
        }

        ctx.strokeStyle = gradient;
        ctx.lineWidth = p.isSignal ? 1.25 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, tailEnd);
        ctx.stroke();

        ctx.fillStyle = p.isSignal
          ? `rgba(${sigRgb}, ${Math.min(0.88, (p.alpha + 0.35) * alphaScale)})`
          : `rgba(${inkRgb}, ${Math.min(0.7, (p.alpha + 0.16) * alphaScale)})`;
        ctx.beginPath();
        ctx.arc(px, py, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    redrawRef.current = drawFrame;

    const pauseLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    let lastTime = performance.now();
    const tick = (now: number) => {
      if (disposed || reducedMotion || !isVisible || !isDocumentActive) {
        rafId = 0;
        return;
      }
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      for (const p of particles) {
        p.y -= p.speed * dt;
        if (p.y < -0.14) {
          p.y = 1.06;
        }
      }

      drawFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    const resumeOrRenderStatic = () => {
      if (disposed) return;
      if (reducedMotion || !isVisible || !isDocumentActive) {
        drawFrame();
        return;
      }
      if (rafId === 0) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    syncCanvasSize();
    resumeOrRenderStatic();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncCanvasSize();
            drawFrame();
          })
        : null;
    resizeObserver?.observe(container);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              if (!entry) return;
              isVisible = entry.isIntersecting;
              if (!isVisible) {
                pauseLoop();
              } else {
                resumeOrRenderStatic();
              }
            },
            { threshold: 0.01 },
          )
        : null;
    io?.observe(container);

    const handleContentVisibility = (event: Event) => {
      const skipped = (event as Event & { skipped?: boolean }).skipped;
      if (typeof skipped === 'boolean') {
        isVisible = !skipped;
        if (skipped) {
          pauseLoop();
        } else {
          resumeOrRenderStatic();
        }
      }
    };
    container.addEventListener('contentvisibilityautostatechange', handleContentVisibility);

    const handleVisibilityChange = () => {
      isDocumentActive = document.visibilityState !== 'hidden';
      if (!isDocumentActive) {
        pauseLoop();
      } else {
        resumeOrRenderStatic();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) {
        pauseLoop();
        drawFrame();
      } else {
        resumeOrRenderStatic();
      }
    };
    motionQuery.addEventListener('change', handleMotionChange);

    return () => {
      disposed = true;
      redrawRef.current = null;
      pauseLoop();
      resizeObserver?.disconnect();
      io?.disconnect();
      container.removeEventListener('contentvisibilityautostatechange', handleContentVisibility);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, []);

  const isLight = theme === 'light';

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {staticSvgFallback ? (
        <svg viewBox="0 0 800 400" className="h-full w-full opacity-25" fill="none">
          <line
            x1="200"
            y1="0"
            x2="200"
            y2="400"
            stroke="var(--foreground)"
            strokeWidth="1"
            strokeDasharray="3 8"
          />
          <line
            x1="400"
            y1="0"
            x2="400"
            y2="400"
            stroke="var(--signal-live)"
            strokeWidth="1"
            strokeDasharray="3 10"
          />
          <line
            x1="600"
            y1="0"
            x2="600"
            y2="400"
            stroke="var(--foreground)"
            strokeWidth="1"
            strokeDasharray="3 8"
          />
        </svg>
      ) : (
        <canvas ref={canvasRef} className="block h-full w-full" />
      )}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: isLight
            ? 'linear-gradient(to bottom, #f8f7f3 0%, rgba(248, 247, 243, 0.35) 50%, #f8f7f3 100%)'
            : 'linear-gradient(to bottom, #000101 0%, rgba(0, 1, 1, 0.25) 50%, #000101 100%)',
        }}
        aria-hidden="true"
      />
    </div>
  );
}

function DistributionIcon({ id }: { readonly id: DistributionId }) {
  switch (id) {
    case 'installer':
      return <Download className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'pwa':
      return <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />;
    case 'source':
      return <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
}

function handleDistributionTabKeys(
  event: KeyboardEvent<HTMLButtonElement>,
  ids: readonly DistributionId[],
  currentId: DistributionId,
  onSelect: (next: DistributionId) => void,
) {
  const index = ids.indexOf(currentId);
  if (index < 0) return;

  let nextIndex = -1;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % ids.length;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + ids.length) % ids.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = ids.length - 1;

  if (nextIndex >= 0) {
    event.preventDefault();
    const target = ids[nextIndex];
    if (target !== undefined) onSelect(target);
  }
}

/**
 * Stage 4 Closing Canvas 2D CTA Anchor & Verified Quickstart Distribution Switcher (`#quickstart`).
 */
export function ClosingCtaSection({ locale }: PortalSectionProps) {
  const isZh = locale === 'zh';
  const baseId = useId();
  const { theme } = usePortalTheme();
  const { release, platform } = useLatestRelease();
  const [selectedDist, setSelectedDist] = useState<DistributionId>('installer');

  const activeDist =
    QUICKSTART_DISTRIBUTIONS.find((d) => d.id === selectedDist) ??
    QUICKSTART_DISTRIBUTIONS[0]!;
  const distIds = QUICKSTART_DISTRIBUTIONS.map((d) => d.id);

  const windowsAsset = release?.assets.windows ?? null;
  const macAsset = release?.assets.macArm64 ?? null;
  const releaseDateText = formatReleaseDate(release?.publishedAt ?? null, locale);

  const primaryCta = (() => {
    if (release && platform === 'windows' && windowsAsset) {
      return {
        kind: 'link' as const,
        label: isZh
          ? `下载 Windows ${release.tagName} (.msi)`
          : `Download Windows ${release.tagName} (.msi)`,
        href: windowsAsset.url,
        direct: true,
      };
    }
    if (release && platform === 'mac-arm64' && macAsset) {
      return {
        kind: 'link' as const,
        label: isZh
          ? `下载 macOS Apple Silicon ${release.tagName} (.dmg)`
          : `Download macOS Apple Silicon ${release.tagName} (.dmg)`,
        href: macAsset.url,
        direct: true,
      };
    }
    if (platform === 'mac-intel') {
      return {
        kind: 'source-tab' as const,
        label: isZh ? 'Intel Mac：查看源码构建方式' : 'Intel Mac: Build from Source',
        href: '#quickstart',
        direct: false,
      };
    }
    const suffix = release ? ` (${release.tagName})` : '';
    return {
      kind: 'link' as const,
      label: isZh ? `下载桌面安装包${suffix}` : `Download Releases${suffix}`,
      href: release?.releaseUrl ?? VERIFIED_PORTAL_LINKS.githubLatestRelease,
      direct: false,
    };
  })();

  return (
    <section
      id="quickstart"
      data-stage-slot="4"
      aria-labelledby="quickstart-heading"
      className="relative scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24 overflow-hidden"
    >
      {/* Closing Canvas 2D vertical streaming particles background */}
      <ClosingParticlesCanvas theme={theme} />

      <div className="relative z-10">
        {/* Closing Headline & Primary Action Anchor */}
        <div className="text-center max-w-5xl mx-auto">
          <div className="inline-flex items-center gap-2 mb-4">
            <span className="relative inline-flex h-2 w-2" aria-hidden="true">
              <span className="signal-dot-ring absolute inset-0 rounded-full" />
              <span className="signal-dot-core relative h-2 w-2 rounded-full" />
            </span>
            <span className="mono-micro-label text-[var(--signal-live-ink)]">
              {isZh
                ? 'MIT 开源 · FTC TEAM 27570 B.E.A.R. · BIOBUZZ 2026–2027'
                : 'MIT OPEN SOURCE · FTC TEAM 27570 B.E.A.R. · BIOBUZZ 2026–2027'}
            </span>
          </div>

          <h2
            id="quickstart-heading"
            className={`text-[37px] sm:text-[48px] tracking-[-0.025em] font-medium ${
              isZh ? 'leading-[1.06]' : 'leading-[0.95]'
            }`}
          >
            <span className="block text-[var(--foreground)]">
              {isZh ? '零云端，随时准备上场。' : 'Zero cloud. Built for match day.'}
            </span>
            <span className="block mt-1.5 heading-metallic-line">
              {isZh
                ? '安装主机、打开 PWA 或源码构建。'
                : 'Run host, PWA, or build from source.'}
            </span>
          </h2>

          <p className="mt-4 max-w-[58ch] mx-auto text-sm sm:text-[15px] leading-relaxed text-[var(--text-secondary)]">
            {isZh
              ? '赛队直接装 Windows .msi / macOS .dmg 主机与零安装 PWA；开发者可一行引入 prometheus-sync@0.3.1。全部契约开源，含 1,408 项单测与 11 套 E2E。'
              : 'Teams run Windows .msi or macOS .dmg hosts plus the zero-install PWA; developers can import prometheus-sync@0.3.1 directly — backed by 1,408 unit tests and 11 E2E suites.'}
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            {primaryCta.kind === 'source-tab' ? (
              <StarBorderButton
                onClick={() => {
                  setSelectedDist('source');
                  const tabEl = document.getElementById(`${baseId}-dist-tab-source`);
                  tabEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  tabEl?.focus({ preventScroll: true });
                }}
                size="md"
              >
                <Terminal className="h-4 w-4 text-[var(--signal-live)]" aria-hidden="true" />
                <span>{primaryCta.label}</span>
              </StarBorderButton>
            ) : (
              <StarBorderButton
                href={primaryCta.href}
                {...(primaryCta.direct
                  ? { rel: 'noopener noreferrer' }
                  : { target: '_blank', rel: 'noopener noreferrer' })}
                size="md"
              >
                {primaryCta.direct ? (
                  <Download className="h-4 w-4 text-[var(--signal-live)]" aria-hidden="true" />
                ) : null}
                <span className="tabular-nums">{primaryCta.label}</span>
                {!primaryCta.direct ? (
                  <ArrowUpRight className="h-4 w-4 text-[var(--signal-live)]" aria-hidden="true" />
                ) : null}
              </StarBorderButton>
            )}

            <a
              href={VERIFIED_PORTAL_LINKS.cloudPwa}
              target="_blank"
              rel="noopener noreferrer"
              className="guide-tab-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--secondary)] text-sm font-medium text-[var(--foreground)] hover:bg-[var(--sp-tint-hover)]"
            >
              <Globe className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
              <span>{isZh ? '打开看台 Cloud PWA' : 'Launch Cloud PWA'}</span>
            </a>

            <a
              href={isZh ? VERIFIED_PORTAL_LINKS.userGuideZh : VERIFIED_PORTAL_LINKS.userGuideEn}
              target="_blank"
              rel="noopener noreferrer"
              className="guide-tab-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-full border border-[var(--sp-border)] bg-transparent text-sm font-medium text-[var(--text-body)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)]"
            >
              <BookOpen className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
              <span>{isZh ? '图文使用手册' : 'User Guide'}</span>
            </a>
          </div>
        </div>

        {/* Quickstart Distribution Selector Panel */}
        <div className="mt-12 double-bezel">
          <div className="double-bezel-inner surface-machined-card p-5 sm:p-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-[var(--sp-border)]">
              <div
                role="tablist"
                aria-label={isZh ? '分发与启动方式' : 'Distribution channels'}
                className="flex flex-wrap items-center gap-2"
              >
                {QUICKSTART_DISTRIBUTIONS.map((dist) => {
                  const isActive = dist.id === selectedDist;
                  return (
                    <button
                      key={dist.id}
                      id={`${baseId}-dist-tab-${dist.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={`${baseId}-dist-panel`}
                      onClick={() => setSelectedDist(dist.id)}
                      onKeyDown={(e) =>
                        handleDistributionTabKeys(e, distIds, dist.id, setSelectedDist)
                      }
                      className={`guide-tab-btn inline-flex items-center gap-2 min-h-11 px-3.5 py-2 rounded-lg border text-[13px] font-medium cursor-pointer ${
                        isActive
                          ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                          : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--text-body)] hover:text-[var(--foreground)] hover:border-[var(--sp-border-strong)]'
                      }`}
                    >
                      <DistributionIcon id={dist.id} />
                      <span>{pickLocalized(dist.tabLabel, locale)}</span>
                    </button>
                  );
                })}
              </div>

              <span className="mono-micro-label text-[var(--muted-foreground)] tabular-nums inline-flex flex-wrap items-center gap-2">
                {activeDist.id === 'installer' && release ? (
                  <>
                    <span className="text-[var(--signal-live-ink)]">
                      {`LATEST ${release.tagName}${releaseDateText ? ` · ${releaseDateText}` : ''}`}
                    </span>
                    <a
                      href={release.releaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[var(--text-secondary)] hover:text-[var(--foreground)] transition-[color] duration-[220ms] ease-out no-underline"
                    >
                      <span>{isZh ? '更新日志' : 'Release notes'}</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </>
                ) : (
                  activeDist.microBadge
                )}
              </span>
            </div>

            <div
              id={`${baseId}-dist-panel`}
              role="tabpanel"
              aria-labelledby={`${baseId}-dist-tab-${activeDist.id}`}
              key={activeDist.id}
              className="guide-panel-transition pt-6"
            >
              <div className="mb-5">
                <h3 className="text-lg sm:text-xl font-medium tracking-[-0.02em] text-[var(--foreground)] m-0">
                  {pickLocalized(activeDist.headline, locale)}
                </h3>
                <p className="mt-1.5 text-sm text-[var(--text-secondary)] max-w-[66ch] m-0">
                  {pickLocalized(activeDist.summary, locale)}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {activeDist.items.map((item) => {
                  const isWinCard = item.id === 'win-msi';
                  const isMacCard = item.id === 'mac-dmg-settings';
                  const cardAsset = isWinCard ? windowsAsset : isMacCard ? macAsset : null;
                  const cardSize = cardAsset ? formatReleaseSize(cardAsset.size) : '';
                  const cardTitle =
                    isWinCard && release
                      ? `Windows (${windowsAsset?.name ?? `ScoutingPro27-windows-${release.version}.msi`})`
                      : pickLocalized(item.title, locale);

                  return (
                    <article
                      key={item.id}
                      className="rounded-xl border border-[var(--sp-border)] bg-[var(--secondary)] p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-[inset_0_1px_0_var(--specular-highlight)] min-w-0"
                    >
                      <div>
                        <div className="mono-micro-label text-[var(--muted-foreground)]">{item.badge}</div>
                        <h4 className="mt-2 text-[15px] font-medium text-[var(--foreground)] m-0 break-all sm:break-words">
                          {cardTitle}
                        </h4>
                        <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
                          {pickLocalized(item.description, locale)}
                        </p>
                      </div>

                      {isWinCard || isMacCard ? (
                        <a
                          href={cardAsset?.url ?? VERIFIED_PORTAL_LINKS.githubLatestRelease}
                          {...(cardAsset
                            ? { rel: 'noopener noreferrer' }
                            : { target: '_blank', rel: 'noopener noreferrer' })}
                          className="guide-action-btn inline-flex items-center justify-center gap-2 min-h-10 px-3.5 py-2 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--card)] text-[13px] font-medium text-[var(--foreground)] hover:border-[var(--signal-live-border)] hover:text-[var(--signal-live-ink)] no-underline tabular-nums"
                        >
                          {cardAsset ? (
                            <Download className="h-3.5 w-3.5 shrink-0 text-[var(--signal-live-ink)]" aria-hidden="true" />
                          ) : (
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--signal-live-ink)]" aria-hidden="true" />
                          )}
                          <span>
                            {isWinCard
                              ? isZh
                                ? `下载 Windows .msi${cardSize ? ` · ${cardSize}` : ''}`
                                : `Download Windows .msi${cardSize ? ` · ${cardSize}` : ''}`
                              : isZh
                                ? `下载 Apple Silicon .dmg${cardSize ? ` · ${cardSize}` : ''}`
                                : `Download Apple Silicon .dmg${cardSize ? ` · ${cardSize}` : ''}`}
                          </span>
                        </a>
                      ) : null}

                      {item.command ? (
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--card)] px-3 py-2 min-w-0">
                            <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--foreground)] overflow-x-auto whitespace-nowrap">
                              {item.command}
                            </code>
                            <CopyCommandButton
                              value={item.command}
                              locale={locale}
                              compact
                            />
                          </div>
                          {item.note ? (
                            <div className="font-mono text-[11px] text-[var(--muted-foreground)] break-words">
                              {pickLocalized(item.note, locale)}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
