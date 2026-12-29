import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClosingCtaSection,
  DemoAppView,
  PortalFooter,
  TutorialCenterView,
  UserGuideSection,
} from '@/components/guide';
import { HeroSection } from '@/components/hero/HeroSection';
import { ArchitecturalFrame } from '@/components/layout/ArchitecturalFrame';
import { SectionDivider } from '@/components/layout/SectionDivider';
import { TopNav } from '@/components/layout/TopNav';
import { BentoSlicesSection, SyncPipelineSection } from '@/components/slices';
import { PortalSandboxProvider } from '@/sandbox/PortalSandboxContext';
import {
  DEMO_TAB_SPECS,
  PORTAL_NAV_ITEMS,
  PortalLocaleContext,
  PortalNavigationContext,
  PortalThemeContext,
  pickLocalized,
  type DemoTabId,
  type LocalizedText,
  type PortalLocale,
  type PortalSectionId,
  type PortalTheme,
  type PortalView,
  type TutorialDeviceId,
  type TutorialTopicId,
} from '@/types/portal';
import { buildDocsHash, parseDocsQuery } from '@/utils/tutorialRouting';

const VALID_DEMO_TABS = new Set<DemoTabId>([...DEMO_TAB_SPECS.map((t) => t.id), 'ai']);
const VALID_SECTION_IDS = new Set<PortalSectionId>([
  'hero',
  'architecture',
  'capabilities',
  'guide',
  'quickstart',
]);

function persistSharedLocale(next: PortalLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('sp27_portal_locale', next);
    window.localStorage.setItem('app-locale', next);
  } catch {
    // Ignore storage write restrictions
  }
}

function clearDemoNavPositions(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith('sp27_nav_pos_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access restrictions
  }
}

function getInitialLocale(): PortalLocale {
  if (typeof window === 'undefined') return 'zh';
  try {
    const stored = window.localStorage.getItem('sp27_portal_locale');
    if (stored === 'zh' || stored === 'en') return stored;
    const appLocale = window.localStorage.getItem('app-locale');
    if (appLocale === 'zh' || appLocale === 'en') return appLocale;
  } catch {
    // Ignore storage read restrictions
  }
  return window.navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function getInitialTheme(): PortalTheme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const stored = window.localStorage.getItem('sp27_portal_theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage read restrictions
  }
  return 'dark';
}

interface ParsedHashState {
  readonly view: PortalView;
  readonly demoTab: DemoTabId;
  readonly guideMode: boolean;
  readonly docsDevice: TutorialDeviceId | null;
  readonly docsTopic: TutorialTopicId;
  readonly sectionId: PortalSectionId;
}

function parsePortalHash(rawHash: string): ParsedHashState {
  const cleaned = rawHash.replace(/^#/, '');
  if (cleaned === '/demo' || cleaned.startsWith('/demo?')) {
    const queryIdx = cleaned.indexOf('?');
    const params = queryIdx >= 0 ? new URLSearchParams(cleaned.slice(queryIdx + 1)) : null;
    const rawTab = params?.get('tab') as DemoTabId | null;
    const demoTab: DemoTabId = rawTab && VALID_DEMO_TABS.has(rawTab) ? rawTab : 'scout';
    const guideMode = params?.get('guide') === '1' || params?.get('guide') === 'true';
    return {
      view: 'demo',
      demoTab,
      guideMode,
      docsDevice: null,
      docsTopic: 'onboarding',
      sectionId: 'hero',
    };
  }
  if (cleaned === '/docs' || cleaned.startsWith('/docs?')) {
    const queryIdx = cleaned.indexOf('?');
    const parsed = parseDocsQuery(queryIdx >= 0 ? cleaned.slice(queryIdx + 1) : '');
    return {
      view: 'docs',
      demoTab: 'scout',
      guideMode: false,
      docsDevice: parsed.device,
      docsTopic: parsed.topic ?? 'onboarding',
      sectionId: 'hero',
    };
  }
  const maybeSection = cleaned as PortalSectionId;
  const sectionId: PortalSectionId = VALID_SECTION_IDS.has(maybeSection) ? maybeSection : 'hero';
  return {
    view: 'home',
    demoTab: 'scout',
    guideMode: false,
    docsDevice: null,
    docsTopic: 'onboarding',
    sectionId,
  };
}

function buildDemoHash(tab: DemoTabId, guideMode: boolean): string {
  const params = new URLSearchParams();
  if (tab !== 'scout') params.set('tab', tab);
  if (guideMode) params.set('guide', '1');
  const qs = params.toString();
  return qs ? `#/demo?${qs}` : '#/demo';
}

function scrollToSection(sectionId: PortalSectionId) {
  if (typeof window === 'undefined') return;
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior: ScrollBehavior = prefersReduced ? 'auto' : 'smooth';
  if (sectionId === 'hero') {
    window.scrollTo({ top: 0, behavior });
    return;
  }
  document.getElementById(sectionId)?.scrollIntoView({ behavior });
}

export function App() {
  const [locale, setLocaleState] = useState<PortalLocale>(getInitialLocale);
  const [theme, setThemeState] = useState<PortalTheme>(getInitialTheme);
  const [navState, setNavState] = useState<ParsedHashState>(() =>
    typeof window === 'undefined'
      ? {
          view: 'home',
          demoTab: 'scout',
          guideMode: false,
          docsDevice: null,
          docsTopic: 'onboarding',
          sectionId: 'hero',
        }
      : parsePortalHash(window.location.hash),
  );

  const setLocale = useCallback((next: PortalLocale) => {
    setLocaleState(next);
    persistSharedLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: PortalLocale = prev === 'zh' ? 'en' : 'zh';
      persistSharedLocale(next);
      return next;
    });
  }, []);

  const setTheme = useCallback((next: PortalTheme) => {
    setThemeState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('sp27_portal_theme', next);
      } catch {
        // Ignore storage write restrictions
      }
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: PortalTheme = prev === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('sp27_portal_theme', next);
        } catch {
          // Ignore storage write restrictions
        }
      }
      return next;
    });
  }, []);

  const openDemo = useCallback((tab: DemoTabId = 'scout', startGuide = false) => {
    const safeTab = VALID_DEMO_TABS.has(tab) ? tab : 'scout';
    clearDemoNavPositions();
    setNavState((prev) => ({
      ...prev,
      view: 'demo',
      demoTab: safeTab,
      guideMode: startGuide,
      sectionId: 'hero',
    }));
    if (typeof window !== 'undefined') {
      const nextHash = buildDemoHash(safeTab, startGuide);
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const openDocs = useCallback(
    (options?: { device?: TutorialDeviceId | null; topic?: TutorialTopicId }) => {
      const nextDevice = options?.device ?? null;
      const nextTopic: TutorialTopicId = options?.topic ?? 'onboarding';
      setNavState((prev) => ({
        ...prev,
        view: 'docs',
        docsDevice: nextDevice ?? prev.docsDevice,
        docsTopic: nextTopic,
        sectionId: 'hero',
      }));
      if (typeof window !== 'undefined') {
        const nextHash = buildDocsHash(nextDevice, nextTopic);
        if (window.location.hash !== nextHash) {
          window.history.pushState(null, '', nextHash);
        }
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [],
  );

  const setDocsDevice = useCallback((device: TutorialDeviceId) => {
    setNavState((prev) => {
      const nextHash = buildDocsHash(device, prev.docsTopic);
      if (typeof window !== 'undefined' && window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
      return { ...prev, view: 'docs', docsDevice: device };
    });
  }, []);

  const setDocsTopic = useCallback((topic: TutorialTopicId) => {
    setNavState((prev) => {
      const nextHash = buildDocsHash(prev.docsDevice, topic);
      if (typeof window !== 'undefined' && window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
      return { ...prev, view: 'docs', docsTopic: topic };
    });
  }, []);

  const openHome = useCallback((sectionId: PortalSectionId = 'hero') => {
    setNavState((prev) => ({
      ...prev,
      view: 'home',
      sectionId,
    }));
    if (typeof window !== 'undefined') {
      const nextHash = `#${sectionId}`;
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
      window.requestAnimationFrame(() => {
        scrollToSection(sectionId);
      });
    }
  }, []);

  const setDemoTab = useCallback((tab: DemoTabId) => {
    const safeTab = VALID_DEMO_TABS.has(tab) ? tab : 'scout';
    setNavState((prev) => {
      const nextHash = buildDemoHash(safeTab, prev.guideMode);
      if (typeof window !== 'undefined' && window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
      return { ...prev, view: 'demo', demoTab: safeTab };
    });
  }, []);

  const setGuideMode = useCallback((next: boolean) => {
    setNavState((prev) => {
      const nextHash = buildDemoHash(prev.demoTab, next);
      if (typeof window !== 'undefined' && window.location.hash !== nextHash) {
        window.history.replaceState(null, '', nextHash);
      }
      return { ...prev, guideMode: next };
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    persistSharedLocale(locale);
  }, [locale]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        (e.key === 'sp27_portal_locale' || e.key === 'app-locale') &&
        (e.newValue === 'zh' || e.newValue === 'en')
      ) {
        setLocaleState((prev) => (prev === e.newValue ? prev : e.newValue as PortalLocale));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#f8f7f3' : '#000101');
    }
  }, [theme]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parsePortalHash(window.location.hash);
      setNavState(parsed);
      if (parsed.view === 'home' && parsed.sectionId !== 'hero') {
        window.requestAnimationFrame(() => {
          scrollToSection(parsed.sectionId);
        });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const localeContextValue = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: (text: LocalizedText) => pickLocalized(text, locale),
    }),
    [locale, setLocale, toggleLocale],
  );

  const themeContextValue = useMemo(
    () => ({
      theme,
      setTheme,
      toggleTheme,
    }),
    [theme, setTheme, toggleTheme],
  );

  const navigationContextValue = useMemo(
    () => ({
      view: navState.view,
      demoTab: navState.demoTab,
      guideMode: navState.guideMode,
      docsDevice: navState.docsDevice,
      docsTopic: navState.docsTopic,
      setGuideMode,
      setDemoTab,
      openDemo,
      openDocs,
      setDocsDevice,
      setDocsTopic,
      openHome,
    }),
    [
      navState.view,
      navState.demoTab,
      navState.guideMode,
      navState.docsDevice,
      navState.docsTopic,
      setGuideMode,
      setDemoTab,
      openDemo,
      openDocs,
      setDocsDevice,
      setDocsTopic,
      openHome,
    ],
  );

  const isZh = locale === 'zh';

  return (
    <PortalThemeContext.Provider value={themeContextValue}>
      <PortalLocaleContext.Provider value={localeContextValue}>
        <PortalNavigationContext.Provider value={navigationContextValue}>
          <PortalSandboxProvider locale={locale}>
            <div className="relative min-h-dvh bg-[var(--background)] text-[var(--foreground)] overflow-x-clip">
              {/* Global subtle fractalNoise grain overlay (opacity 0.03, zero banding) */}
              <div
                className="pointer-events-none fixed inset-0 z-40 fractal-noise-overlay"
                aria-hidden="true"
              />

              {navState.view === 'demo' ? (
                <DemoAppView locale={locale} />
              ) : (
                <>
                  {/* Keyboard Skip Link */}
                  <a
                    href="#hero-heading"
                    className="visually-hidden fixed top-3 left-3 z-[60] rounded-md bg-[var(--primary)] px-3.5 py-2 text-sm font-medium text-[var(--primary-foreground)]"
                  >
                    {isZh ? '跳至正文' : 'Skip to main content'}
                  </a>

                  {/* Fixed Top Navigation */}
                  <TopNav sections={PORTAL_NAV_ITEMS} locale={locale} onChangeLocale={setLocale} />

                  {/* Layer 1 Architectural Frame */}
                  <ArchitecturalFrame>
                    <main id="main-content">
                      {navState.view === 'docs' ? (
                        <TutorialCenterView locale={locale} />
                      ) : (
                        <>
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
                        </>
                      )}
                    </main>

                    <SectionDivider />

                    {/* Stage 4: Compact Industrial Footer inside Architectural Frame */}
                    <PortalFooter locale={locale} />
                  </ArchitecturalFrame>
                </>
              )}
            </div>
          </PortalSandboxProvider>
        </PortalNavigationContext.Provider>
      </PortalLocaleContext.Provider>
    </PortalThemeContext.Provider>
  );
}

export default App;
