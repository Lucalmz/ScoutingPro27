import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { EcosystemMarquee } from '@/components/hero/EcosystemMarquee';
import { HeroWebGLCanvas } from '@/components/hero/HeroWebGLCanvas';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import type { PortalLocale } from '@/types/portal';

export interface HeroSectionProps {
  readonly id?: string;
  readonly locale: PortalLocale;
}

export function HeroSection({ id = 'hero', locale }: HeroSectionProps) {
  const isZh = locale === 'zh';

  return (
    <section
      id={id}
      aria-labelledby="hero-heading"
      className="relative min-h-[calc(100dvh-2.5rem)] pt-24 sm:pt-28 flex flex-col justify-between overflow-hidden ambient-plum-top-glow"
    >
      {/* Full-bleed lightweight Three.js WebGL wireframe & particle anchor */}
      <HeroWebGLCanvas />

      {/* Center Stage Typography & Primary Action */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-5 sm:px-8 lg:px-14 py-12 sm:py-16">
        <h1
          id="hero-heading"
          tabIndex={-1}
          className={`max-w-5xl text-[clamp(2rem,4.6vw,4.5rem)] tracking-[-0.025em] font-medium outline-none ${
            isZh ? 'leading-[1.04]' : 'leading-[0.92]'
          }`}
        >
          <span className="block text-[#ecebe7]">
            {isZh ? '无云端离线侦察。' : 'Zero-cloud scouting.'}
          </span>
          <span className="block mt-1.5 bg-gradient-to-b from-white via-zinc-300 to-zinc-500 bg-clip-text text-transparent">
            {isZh ? '全队终端点对点合流。' : 'Every device merges in motion.'}
          </span>
        </h1>

        <p className="mt-6 max-w-[54ch] text-[15px] sm:text-base leading-relaxed text-[#a8a39a]">
          {isZh
            ? '由 FTC Team 27570 B.E.A.R. 独立打造：TinyBase CRDT、WebRTC 点对点直连与 3D Pit Hub，为高干扰赛场构建零单点故障的分布式情报底座。'
            : 'Built by FTC Team 27570 B.E.A.R.: TinyBase CRDT, WebRTC P2P mesh, and 3D Pit Hub engineered for zero-SPOF offline robotics arenas.'}
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <StarBorderButton href="#guide" size="md">
            <span>{isZh ? '查看实战指南' : 'Explore Workflows'}</span>
            <ArrowUpRight className="h-4 w-4 text-[#00c758]" aria-hidden="true" />
          </StarBorderButton>

          <a
            href="#architecture"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-11 text-sm font-medium text-[#b5b0a6] hover:text-[#ecebe7] transition-[color] duration-[220ms] ease-out rounded-full"
          >
            <span>{isZh ? '深入核心架构' : 'Inspect architecture'}</span>
            <ArrowDownRight className="h-4 w-4 text-[#757168]" aria-hidden="true" />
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
