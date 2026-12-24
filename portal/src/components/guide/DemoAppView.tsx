import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Compass, RotateCcw } from 'lucide-react';
import { DEMO_EVENT_ID } from '@/demo/providers/demoSeedData';
import {
  usePortalLocale,
  usePortalNavigation,
  type DemoTabId,
  type PortalLocale,
} from '@/types/portal';

export interface DemoAppViewProps {
  readonly locale?: PortalLocale;
}

const VALID_TABS = new Set<DemoTabId>([
  'scout',
  'pit',
  'pitbox',
  'schedule',
  'whiteboard',
  'rankings',
  'playoff',
  'history',
  'ai',
  'scouts',
]);

interface GuideProgress {
  readonly stepIndex: number;
  readonly totalSteps: number;
}

/**
 * Hosts the 100% original Vue 3 ScoutingPro27 web application inside an isolated iframe (`./demo.html`)
 * so every stylesheet (`frontend/src/assets/main.css` + all SFC scoped CSS), router transition,
 * responsive mobile/desktop switch, and interactive module runs identically to production,
 * backed solely by the in-memory Demo data provider (no sync kernel, AI/sync replaced by overviews).
 */
export function DemoAppView({ locale: propLocale }: DemoAppViewProps) {
  const localeCtx = usePortalLocale();
  const locale = propLocale ?? localeCtx.locale;
  const isZh = locale === 'zh';
  const { demoTab, setDemoTab, guideMode, setGuideMode, openHome } = usePortalNavigation();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeReadyRef = useRef(false);
  const lastIframeGuideRef = useRef<boolean | null>(null);
  const lastIframeLocaleRef = useRef<PortalLocale | null>(null);
  const lastIframeTabRef = useRef<DemoTabId | null>(null);

  const demoTabRef = useRef(demoTab);
  const guideModeRef = useRef(guideMode);
  const localeRef = useRef(locale);
  const setDemoTabRef = useRef(setDemoTab);
  const setGuideModeRef = useRef(setGuideMode);
  const setLocaleRef = useRef(localeCtx.setLocale);

  demoTabRef.current = demoTab;
  guideModeRef.current = guideMode;
  localeRef.current = locale;
  setDemoTabRef.current = setDemoTab;
  setGuideModeRef.current = setGuideMode;
  setLocaleRef.current = localeCtx.setLocale;

  const initialTab = VALID_TABS.has(demoTab) ? demoTab : 'scout';
  const [iframeSrc] = useState<string>(
    () =>
      `./demo.html?lang=${locale}${guideMode ? '&guide=1' : ''}#/event/${DEMO_EVENT_ID}?tab=${initialTab}`,
  );
  const [resetting, setResetting] = useState(false);
  const [guideProgress, setGuideProgress] = useState<GuideProgress | null>(() =>
    guideMode ? { stepIndex: 0, totalSteps: 10 } : null,
  );

  const postToDemo = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const targetOrigin =
      typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : '*';
    win.postMessage(payload, targetOrigin);
  }, []);

  // Sync Portal language switches into the running Vue Demo iframe (also replayed on ready)
  useEffect(() => {
    if (lastIframeLocaleRef.current === locale) return;
    lastIframeLocaleRef.current = locale;
    postToDemo({ type: 'sp27-demo:set-locale', locale });
  }, [locale, postToDemo]);

  // Sync Portal tab switches (e.g. browser back/forward) into the running Vue Demo iframe
  useEffect(() => {
    if (!iframeReadyRef.current) return;
    if (lastIframeTabRef.current === demoTab) return;
    lastIframeTabRef.current = demoTab;
    postToDemo({ type: 'sp27-demo:set-tab', tab: demoTab });
  }, [demoTab, postToDemo]);

  // Sync Portal guide toggle changes into the running Vue Demo iframe (guard against iframe echo)
  useEffect(() => {
    if (!iframeReadyRef.current) return;
    if (lastIframeGuideRef.current === guideMode) return;
    lastIframeGuideRef.current = guideMode;
    postToDemo({
      type: 'sp27-demo:set-guide',
      active: guideMode,
      restart: guideMode,
    });
  }, [guideMode, postToDemo]);

  // Listen once for ready / tab / locale / guide updates emitted from inside the Vue Demo iframe
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (
        typeof window !== 'undefined' &&
        window.location.origin &&
        window.location.origin !== 'null' &&
        e.origin &&
        e.origin !== 'null' &&
        e.origin !== window.location.origin
      ) {
        return;
      }
      const data = e.data as {
        type?: string;
        tab?: string;
        locale?: string;
        active?: boolean;
        stepIndex?: number;
        totalSteps?: number;
      } | null;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'sp27-demo:ready') {
        iframeReadyRef.current = true;
        const iframeGuideActive = Boolean(data.active);
        const iframeLocale: PortalLocale | null =
          data.locale === 'zh' || data.locale === 'en' ? data.locale : null;
        const iframeTab: DemoTabId | null =
          typeof data.tab === 'string' && VALID_TABS.has(data.tab as DemoTabId)
            ? (data.tab as DemoTabId)
            : null;

        lastIframeGuideRef.current = iframeGuideActive;
        lastIframeLocaleRef.current = iframeLocale;
        lastIframeTabRef.current = iframeTab;

        if (typeof data.stepIndex === 'number' && typeof data.totalSteps === 'number') {
          setGuideProgress({ stepIndex: data.stepIndex, totalSteps: data.totalSteps });
        }
        if (iframeLocale !== localeRef.current) {
          lastIframeLocaleRef.current = localeRef.current;
          postToDemo({ type: 'sp27-demo:set-locale', locale: localeRef.current });
        }
        if (iframeTab !== demoTabRef.current) {
          lastIframeTabRef.current = demoTabRef.current;
          postToDemo({ type: 'sp27-demo:set-tab', tab: demoTabRef.current });
        }
        if (guideModeRef.current !== iframeGuideActive) {
          lastIframeGuideRef.current = guideModeRef.current;
          postToDemo({
            type: 'sp27-demo:set-guide',
            active: guideModeRef.current,
            restart: guideModeRef.current,
          });
        }
      } else if (data.type === 'sp27-demo:guide-changed') {
        const nextActive = Boolean(data.active);
        lastIframeGuideRef.current = nextActive;
        if (typeof data.stepIndex === 'number' && typeof data.totalSteps === 'number') {
          setGuideProgress({ stepIndex: data.stepIndex, totalSteps: data.totalSteps });
        }
        if (nextActive !== guideModeRef.current) {
          setGuideModeRef.current(nextActive);
        }
      } else if (data.type === 'sp27-demo:tab-changed' && typeof data.tab === 'string') {
        const nextTab = data.tab as DemoTabId;
        if (VALID_TABS.has(nextTab)) {
          lastIframeTabRef.current = nextTab;
          if (nextTab !== demoTabRef.current) {
            setDemoTabRef.current(nextTab);
          }
        }
      } else if (
        data.type === 'sp27-demo:locale-changed' &&
        (data.locale === 'zh' || data.locale === 'en')
      ) {
        const nextLocale = data.locale as PortalLocale;
        lastIframeLocaleRef.current = nextLocale;
        if (nextLocale !== localeRef.current) {
          setLocaleRef.current(nextLocale);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [postToDemo]);

  const handleResetDemo = () => {
    setResetting(true);
    iframeReadyRef.current = false;
    postToDemo({ type: 'sp27-demo:reset', preserveGuide: guideMode });
    window.setTimeout(() => setResetting(false), 450);
  };

  const handleToggleGuide = () => {
    setGuideMode(!guideMode);
  };

  const stepDisplay =
    guideProgress && guideProgress.totalSteps > 0
      ? `${guideProgress.stepIndex + 1}/${guideProgress.totalSteps}`
      : '1/10';

  return (
    <div className="h-dvh w-full flex flex-col bg-[#0B0E10] text-[#E6EBEE] overflow-hidden">
      {/* Compact Portal Demo Shell Bar */}
      <div className="h-[42px] shrink-0 px-3 sm:px-4 border-b border-[#232A30] bg-[#07090A] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => openHome('hero')}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[#2C353C] bg-[#151A1E] text-[12px] font-medium text-[#E6EBEE] hover:border-[#39FF14]/60 transition-colors duration-[220ms] cursor-pointer shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isZh ? '返回介绍页' : 'Back to Portal'}</span>
          </button>

          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#24661A] bg-[#0E2210] px-2.5 py-0.5 font-mono text-[11px] text-[#8DF56E] truncate">
            <span className="h-1.5 w-1.5 rounded-full bg-[#39FF14] shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isZh
                ? '原版程序全量复用 · 预置默认数据（无同步内核 / AI 说明态）'
                : 'Full Original App · Pre-seeded Default Data (No Sync Kernel)'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleGuide}
            aria-pressed={guideMode}
            data-testid="portal-demo-guide-toggle"
            title={
              guideMode
                ? isZh
                  ? '关闭高光聚光灯引导'
                  : 'Exit Spotlight Guide'
                : isZh
                  ? '开启 10 步高光聚光灯引导'
                  : 'Start 10-Step Spotlight Guide'
            }
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border font-mono text-[11.5px] transition-colors duration-[220ms] cursor-pointer shrink-0 ${
              guideMode
                ? 'border-[#39FF14] bg-[#39FF14] text-[#07090A] font-semibold hover:brightness-105'
                : 'border-[#24661A] bg-[#0E2210] text-[#8DF56E] font-medium hover:border-[#39FF14]'
            }`}
          >
            <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {guideMode
                ? isZh
                  ? `Guide ${stepDisplay}`
                  : `Guide ${stepDisplay}`
                : isZh
                  ? 'Guide 引导'
                  : 'Guide Tour'}
            </span>
            {guideMode ? (
              <span className="hidden sm:inline opacity-80">
                {isZh ? '· 退出' : '· Exit'}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={localeCtx.toggleLocale}
            aria-label={isZh ? 'Switch to English' : '切换为中文'}
            className="h-7 px-2.5 rounded-md border border-[#2C353C] bg-[#151A1E] font-mono text-[11px] font-medium text-[#E6EBEE] hover:border-[#4B5660] transition-colors duration-[220ms] cursor-pointer"
          >
            {isZh ? 'EN' : '中文'}
          </button>

          <button
            type="button"
            onClick={handleResetDemo}
            disabled={resetting}
            title={isZh ? '恢复默认预置赛事数据' : 'Reset to Default Seed Data'}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[#2C353C] bg-[#151A1E] text-[11.5px] font-medium text-[#C3CBD1] hover:text-[#E6EBEE] hover:border-[#4B5660] transition-colors duration-[220ms] cursor-pointer disabled:opacity-60"
          >
            <RotateCcw
              className={`h-3 w-3 ${resetting ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{isZh ? '重置默认数据' : 'Reset Seed'}</span>
          </button>
        </div>
      </div>

      {/* 100% Isolated Original Vue 3 ScoutingPro27 App */}
      <iframe
        ref={iframeRef}
        src={iframeSrc}
        title={isZh ? 'ScoutingPro 27 原版交互演示' : 'ScoutingPro 27 Live Demo'}
        className="flex-1 w-full h-full border-0 bg-[#0B0E10]"
        allow="clipboard-write"
      />
    </div>
  );
}
