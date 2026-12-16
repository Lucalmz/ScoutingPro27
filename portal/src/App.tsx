import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClosingCtaSection, PortalFooter, UserGuideSection } from '@/components/guide';
import { HeroSection } from '@/components/hero/HeroSection';
import { ArchitecturalFrame } from '@/components/layout/ArchitecturalFrame';
import { SectionDivider } from '@/components/layout/SectionDivider';
import { TopNav } from '@/components/layout/TopNav';
import { BentoSlicesSection, SyncPipelineSection } from '@/components/slices';
import { PortalSandboxProvider } from '@/sandbox/PortalSandboxContext';
import {
  PORTAL_NAV_ITEMS,
  PortalLocaleContext,
  pickLocalized,
  type LocalizedText,
  type PortalLocale,
} from '@/types/portal';

function getInitialLocale(): PortalLocale {
  if (typeof window === 'undefined') return 'zh';
  const stored = window.localStorage.getItem('sp27_portal_locale');
  if (stored === 'zh' || stored === 'en') return stored;
  return window.navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

export function App() {
  const [locale, setLocaleState] = useState<PortalLocale>(getInitialLocale);

  const setLocale = useCallback((next: PortalLocale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('sp27_portal_locale', next);
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: PortalLocale = prev === 'zh' ? 'en' : 'zh';
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('sp27_portal_locale', next);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  const localeContextValue = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: (text: LocalizedText) => pickLocalized(text, locale),
    }),
    [locale, setLocale, toggleLocale],
  );

  const isZh = locale === 'zh';

  return (
    <PortalLocaleContext.Provider value={localeContextValue}>
      <PortalSandboxProvider locale={locale}>
        <div className="relative min-h-dvh bg-[#000101] text-[#ecebe7] overflow-x-clip">
        {/* Global subtle fractalNoise grain overlay (opacity 0.03, zero banding) */}
        <div
          className="pointer-events-none fixed inset-0 z-40 fractal-noise-overlay"
          aria-hidden="true"
        />

        {/* Keyboard Skip Link */}
        <a
          href="#hero-heading"
          className="visually-hidden fixed top-3 left-3 z-[60] rounded-md bg-[#ecebe7] px-3.5 py-2 text-sm font-medium text-[#000101]"
        >
          {isZh ? '跳至正文' : 'Skip to main content'}
        </a>

        {/* Fixed Top Navigation */}
        <TopNav sections={PORTAL_NAV_ITEMS} locale={locale} onChangeLocale={setLocale} />

        {/* Layer 1 Architectural Frame */}
        <ArchitecturalFrame>
          <main id="main-content">
            {/* Stage 2: Hero Section + WebGL Mesh + StarBorder CTA + Monochrome Marquee */}
            <HeroSection id="hero" locale={locale} />

            <SectionDivider />

            {/* Stage 3: Dual-Stack Sync Pipeline SVG + Match Timeline Gantt Coded UI Slices */}
            <SyncPipelineSection locale={locale} />

            <SectionDivider />

            {/* Stage 3: 2x2 Double-Bezel Bento Grid + Security Guardrails Depth Stack */}
            <BentoSlicesSection locale={locale} />

            <SectionDivider />

            {/* Stage 4: Interactive Deployment Mode Switcher + 4-Role Field Guide */}
            <UserGuideSection locale={locale} />

            <SectionDivider />

            {/* Stage 4: Closing Canvas 2D CTA Stage + Installers & Quickstart */}
            <ClosingCtaSection locale={locale} />
          </main>

          <SectionDivider />

          {/* Stage 4: Compact Industrial Footer inside Architectural Frame */}
          <PortalFooter locale={locale} />
        </ArchitecturalFrame>
        </div>
      </PortalSandboxProvider>
    </PortalLocaleContext.Provider>
  );
}

export default App;
