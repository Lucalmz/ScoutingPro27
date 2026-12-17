import { ArrowDownRight, Compass, Play } from 'lucide-react';
import { EcosystemMarquee } from '@/components/hero/EcosystemMarquee';
import { HeroWebGLCanvas } from '@/components/hero/HeroWebGLCanvas';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import { PORTAL_MOTTO, usePortalNavigation, usePortalTheme, type PortalLocale } from '@/types/portal';

export interface HeroSectionProps {
  readonly id?: string;
  readonly locale: PortalLocale;
}

export function HeroSection({ id = 'hero', locale }: HeroSectionProps) {
  const isZh = locale === 'zh';
  const { theme } = usePortalTheme();
  const { openDemo } = usePortalNavigation();

  return (
    <section
      id={id}
      aria-labelledby="hero-heading"
      className="relative min-h-[calc(100dvh-2.5rem)] pt-24 sm:pt-28 flex flex-col justify-between overflow-hidden ambient-plum-top-glow"
    >
      {/* Full-bleed lightweight Three.js WebGL wireframe & particle anchor */}
      <HeroWebGLCanvas theme={theme} />

      {/* Center Stage Typography & Primary Action */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-5 sm:px-8 lg:px-14 py-12 sm:py-16">
        <p className="mb-5 font-mono italic text-[16px] sm:text-[18px] tracking-[0.02em] text-[var(--signal-live-ink)]">
          &ldquo;{PORTAL_MOTTO}&rdquo;
        </p>

        <h1
          id="hero-heading"
          tabIndex={-1}
          className={`max-w-5xl text-[clamp(2rem,4.6vw,4.5rem)] tracking-[-0.025em] font-medium outline-none ${
            isZh ? 'leading-[1.04]' : 'leading-[0.92]'
          }`}
        >
          <span className="block text-[var(--foreground)]">
            {isZh ? '无云端离线侦察。' : 'Zero-cloud scouting.'}
          </span>
          <span className="block mt-1.5 heading-metallic-line">
            {isZh ? '全队终端点对点合流。' : 'Every device merges in motion.'}
          </span>
        </h1>

        <p className="mt-5 font-mono text-[13px] sm:text-[14px] tracking-[0.03em] text-[var(--text-secondary)]">
          Built by <span className="text-[var(--foreground)] font-medium">FTC Team 27570</span>
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
          <StarBorderButton size="md" onClick={() => openDemo('scout', false)}>
            <Play className="h-3.5 w-3.5 text-[var(--signal-live)]" aria-hidden="true" />
            <span>{isZh ? '进入在线体验 Demo' : 'Launch Live Demo'}</span>
          </StarBorderButton>

          <button
            type="button"
            onClick={() => openDemo('scout', true)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--card)] px-5 py-2.5 min-h-11 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--sp-tint-hover)] hover:border-[var(--signal-live-border)] hover:text-[var(--signal-live-ink)] transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer shadow-[inset_0_1px_0_var(--specular-highlight)]"
          >
            <Compass className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
            <span>{isZh ? 'Guide 高光引导模式' : 'Guided Demo Mode'}</span>
          </button>

          <a
            href="#architecture"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-11 text-sm font-medium text-[var(--text-body)] hover:text-[var(--signal-live-ink)] transition-[color] duration-[220ms] ease-out rounded-full"
          >
            <span>{isZh ? '深入核心架构' : 'Inspect architecture'}</span>
            <ArrowDownRight className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Seamless Monochrome Bleached Stack Marquee */}
      <div className="relative z-10 w-full">
        <EcosystemMarquee locale={locale} />
      </div>
    </section>
  );
}
