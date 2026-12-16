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
        <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-[var(--sp-border)] bg-[var(--secondary)]/90 px-3.5 py-1.5 text-[11px] sm:text-xs font-mono tracking-[0.04em] text-[var(--text-secondary)] shadow-[inset_0_1px_0_var(--specular-highlight)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)] shrink-0" aria-hidden="true" />
          <span className="italic">&ldquo;{PORTAL_MOTTO}&rdquo;</span>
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

        <p className="mt-6 max-w-[54ch] text-[15px] sm:text-base leading-relaxed text-[var(--text-body)]">
          {isZh
            ? '由 FTC Team 27570 B.E.A.R. 独立打造：TinyBase CRDT、WebRTC 点对点直连与 3D Pit Hub，为高干扰赛场构建零单点故障的分布式情报底座。'
            : 'Built by FTC Team 27570 B.E.A.R.: TinyBase CRDT, WebRTC P2P mesh, and 3D Pit Hub engineered for zero-SPOF offline robotics arenas.'}
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
          <StarBorderButton size="md" onClick={() => openDemo('scout', false)}>
            <Play className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
            <span>{isZh ? '进入单机体验 Demo' : 'Launch Live Demo'}</span>
          </StarBorderButton>

          <button
            type="button"
            onClick={() => openDemo('scout', true)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--card)] px-5 py-2.5 min-h-11 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--sp-tint-hover)] transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer shadow-[inset_0_1px_0_var(--specular-highlight)]"
          >
            <Compass className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
            <span>{isZh ? 'Guide 引导模式体验' : 'Guided Demo Mode'}</span>
          </button>

          <a
            href="#architecture"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-11 text-sm font-medium text-[var(--text-body)] hover:text-[var(--foreground)] transition-[color] duration-[220ms] ease-out rounded-full"
          >
            <span>{isZh ? '深入核心架构' : 'Inspect architecture'}</span>
            <ArrowDownRight className="h-4 w-4 text-[var(--muted-foreground)]" aria-hidden="true" />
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
