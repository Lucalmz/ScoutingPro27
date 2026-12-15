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
import { pickLocalized, type PortalSectionProps } from '@/types/portal';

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
      isSignal: i % 11 === 0,
    });
  }
  return list;
}

/**
 * Playbook Layer 4 closing CTA HTML5 Canvas 2D vertical streaming particles anchor.
 * Pauses offscreen via IntersectionObserver and renders one static frame under reduced motion.
 */
function ClosingParticlesCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [staticSvgFallback, setStaticSvgFallback] = useState(false);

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
      ctx.clearRect(0, 0, width, height);

      // Subtle architectural vertical stream guides
      ctx.strokeStyle = 'rgba(236, 235, 231, 0.035)';
      ctx.lineWidth = 1;
      const guideColumns = 8;
      for (let c = 1; c < guideColumns; c += 1) {
        const gx = Math.round((width / guideColumns) * c) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
      }

      // Vertical upward streaming particles with restrained 90/10 monochrome + #00c758 conservation
      for (const p of particles) {
        const px = p.xRatio * width;
        const py = p.y * height;
        const tailEnd = py + p.length;

        const gradient = ctx.createLinearGradient(px, py, px, tailEnd);
        if (p.isSignal) {
          gradient.addColorStop(0, `rgba(0, 199, 88, ${Math.min(0.75, p.alpha + 0.2)})`);
          gradient.addColorStop(1, 'rgba(0, 199, 88, 0)');
        } else {
          gradient.addColorStop(0, `rgba(236, 235, 231, ${p.alpha})`);
          gradient.addColorStop(1, 'rgba(236, 235, 231, 0)');
        }

        ctx.strokeStyle = gradient;
        ctx.lineWidth = p.isSignal ? 1.25 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, tailEnd);
        ctx.stroke();

        ctx.fillStyle = p.isSignal
          ? `rgba(0, 199, 88, ${Math.min(0.88, p.alpha + 0.35)})`
          : `rgba(236, 235, 231, ${Math.min(0.7, p.alpha + 0.16)})`;
        ctx.beginPath();
        ctx.arc(px, py, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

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
      pauseLoop();
      resizeObserver?.disconnect();
      io?.disconnect();
      container.removeEventListener('contentvisibilityautostatechange', handleContentVisibility);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {staticSvgFallback ? (
        <svg viewBox="0 0 800 400" className="h-full w-full opacity-25" fill="none">
          <line x1="200" y1="0" x2="200" y2="400" stroke="#ecebe7" strokeWidth="1" strokeDasharray="3 8" />
          <line x1="400" y1="0" x2="400" y2="400" stroke="#00c758" strokeWidth="1" strokeDasharray="3 10" />
          <line x1="600" y1="0" x2="600" y2="400" stroke="#ecebe7" strokeWidth="1" strokeDasharray="3 8" />
        </svg>
      ) : (
        <canvas ref={canvasRef} className="block h-full w-full" />
      )}
      <div
        className="absolute inset-0 bg-gradient-to-b from-[#000101] via-[#000101]/25 to-[#000101]"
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
  const [selectedDist, setSelectedDist] = useState<DistributionId>('installer');

  const activeDist =
    QUICKSTART_DISTRIBUTIONS.find((d) => d.id === selectedDist) ??
    QUICKSTART_DISTRIBUTIONS[0]!;
  const distIds = QUICKSTART_DISTRIBUTIONS.map((d) => d.id);

  return (
    <section
      id="quickstart"
      data-stage-slot="4"
      aria-labelledby="quickstart-heading"
      className="relative scroll-mt-20 px-5 sm:px-8 lg:px-12 py-20 sm:py-24 overflow-hidden"
    >
      {/* Closing Canvas 2D vertical streaming particles background */}
      <ClosingParticlesCanvas />

      <div className="relative z-10">
        {/* Closing Headline & Primary Action Anchor */}
        <div className="text-center max-w-5xl mx-auto">
          <div className="inline-flex items-center gap-2 mb-4">
            <span className="relative inline-flex h-2 w-2" aria-hidden="true">
              <span className="signal-dot-ring absolute inset-0 rounded-full" />
              <span className="signal-dot-core relative h-2 w-2 rounded-full" />
            </span>
            <span className="mono-micro-label text-[#9e998e]">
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
            <span className="block text-[#ecebe7]">
              {isZh ? '零云端，随时准备上场。' : 'Zero cloud. Built for match day.'}
            </span>
            <span className="block mt-1.5 bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
              {isZh
                ? '安装主机、打开 PWA 或源码构建。'
                : 'Run host, PWA, or build from source.'}
            </span>
          </h2>

          <p className="mt-4 max-w-[58ch] mx-auto text-sm sm:text-[15px] leading-relaxed text-[#9e998e]">
            {isZh
              ? '领队电脑一键安装 Windows .msi / macOS .dmg，看台手机免安装直开离线 PWA；源码开放全部契约与 1,208 项自动化测试。'
              : 'Run native Windows .msi or macOS .dmg on the Host laptop, hand bleacher scouts the zero-install PWA, or compile the full stack from source.'}
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <StarBorderButton
              href={VERIFIED_PORTAL_LINKS.githubReleases}
              target="_blank"
              rel="noopener noreferrer"
              size="md"
            >
              <span>{isZh ? '下载桌面安装包' : 'Download Releases'}</span>
              <ArrowUpRight className="h-4 w-4 text-[#00c758]" aria-hidden="true" />
            </StarBorderButton>

            <a
              href={VERIFIED_PORTAL_LINKS.cloudPwa}
              target="_blank"
              rel="noopener noreferrer"
              className="guide-tab-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-full border border-white/[0.14] bg-[#040608]/90 text-sm font-medium text-[#ecebe7] hover:border-white/30"
            >
              <Globe className="h-4 w-4 text-[#9e998e]" aria-hidden="true" />
              <span>{isZh ? '打开看台 Cloud PWA' : 'Launch Cloud PWA'}</span>
            </a>

            <a
              href={isZh ? VERIFIED_PORTAL_LINKS.userGuideZh : VERIFIED_PORTAL_LINKS.userGuideEn}
              target="_blank"
              rel="noopener noreferrer"
              className="guide-tab-btn inline-flex items-center gap-2 min-h-11 px-4 py-2.5 rounded-full border border-white/[0.1] bg-transparent text-sm font-medium text-[#b5b0a6] hover:text-[#ecebe7] hover:border-white/25"
            >
              <BookOpen className="h-4 w-4 text-[#757168]" aria-hidden="true" />
              <span>{isZh ? '图文使用手册' : 'User Guide'}</span>
            </a>
          </div>
        </div>

        {/* Quickstart Distribution Selector Panel */}
        <div className="mt-12 double-bezel">
          <div className="double-bezel-inner surface-machined-card p-5 sm:p-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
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
                          ? 'border-white/25 bg-[#ecebe7] text-[#000101]'
                          : 'border-white/[0.1] bg-[#040608] text-[#b5b0a6] hover:text-[#ecebe7] hover:border-white/20'
                      }`}
                    >
                      <DistributionIcon id={dist.id} />
                      <span>{pickLocalized(dist.tabLabel, locale)}</span>
                    </button>
                  );
                })}
              </div>

              <span className="mono-micro-label text-[#757168]">
                {activeDist.microBadge}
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
                <h3 className="text-lg sm:text-xl font-medium tracking-[-0.02em] text-[#ecebe7] m-0">
                  {pickLocalized(activeDist.headline, locale)}
                </h3>
                <p className="mt-1.5 text-sm text-[#9e998e] max-w-[66ch] m-0">
                  {pickLocalized(activeDist.summary, locale)}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {activeDist.items.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-xl border border-white/[0.08] bg-[#040608]/85 p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] min-w-0"
                  >
                    <div>
                      <div className="mono-micro-label text-[#757168]">{item.badge}</div>
                      <h4 className="mt-2 text-[15px] font-medium text-[#ecebe7] m-0">
                        {pickLocalized(item.title, locale)}
                      </h4>
                      <p className="mt-2 text-[13px] leading-relaxed text-[#9e998e] m-0">
                        {pickLocalized(item.description, locale)}
                      </p>
                    </div>

                    {item.command ? (
                      <div className="space-y-2 min-w-0">
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#020204] px-3 py-2 min-w-0">
                          <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[#ecebe7] overflow-x-auto whitespace-nowrap">
                            {item.command}
                          </code>
                          <CopyCommandButton
                            value={item.command}
                            locale={locale}
                            compact
                          />
                        </div>
                        {item.note ? (
                          <div className="font-mono text-[11px] text-[#757168] break-words">
                            {pickLocalized(item.note, locale)}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
