import { createApp, watch } from 'vue';
import { createPinia } from 'pinia';
import DemoRootApp from './DemoRootApp.vue';
import router from '@sp27/router';
import '@sp27/assets/main.css';
import { i18n, switchLanguage } from '@sp27/i18n';
import { installLiquidOriginTracker } from '@sp27/utils/liquidOrigin';
import { vLiquidBloom } from '@sp27/directives/liquidBloom';
import { useNavigationStore } from '@/stores/navigation';
import { useUserStore } from '@sp27/stores/user';
import { ensureDemoSeeded } from './bootstrapDemo';
import { DEMO_EVENT_ID } from './providers/demoSeedData';
import { DEMO_GUIDE_STEPS } from './guide/demoGuideSteps';
import { demoGuideState, startDemoGuide, stopDemoGuide } from './guide/demoGuideState';

const VALID_DEMO_TABS = new Set([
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

function persistSharedLocale(lang: 'zh' | 'en'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('sp27_portal_locale', lang);
    window.localStorage.setItem('app-locale', lang);
  } catch {
    // Ignore storage access errors
  }
}

function parseTabFromHash(): string | null {
  if (typeof window === 'undefined') return null;
  const h = window.location.hash || '';
  const qIdx = h.indexOf('?');
  if (qIdx < 0) return null;
  const rawTab = new URLSearchParams(h.slice(qIdx + 1)).get('tab');
  return rawTab && VALID_DEMO_TABS.has(rawTab) ? rawTab : null;
}

function clearSavedNavPositions(): void {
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
    // Ignore storage access errors
  }
}

function resolveInitialLocale(): 'zh' | 'en' {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const paramLang = params.get('lang');
    if (paramLang === 'zh' || paramLang === 'en') {
      return paramLang;
    }
    try {
      const portalLocale = window.localStorage.getItem('sp27_portal_locale');
      if (portalLocale === 'zh' || portalLocale === 'en') {
        return portalLocale;
      }
      const appLocale = window.localStorage.getItem('app-locale');
      if (appLocale === 'zh' || appLocale === 'en') {
        return appLocale;
      }
    } catch {
      // Ignore storage access errors
    }
    if (window.navigator.language.toLowerCase().startsWith('zh')) {
      return 'zh';
    }
  }
  return 'en';
}

function resolveInitialGuideFlag(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  const flag = params.get('guide');
  return flag === '1' || flag === 'true';
}

function normalizeInitialHash(): void {
  if (typeof window === 'undefined') return;
  const h = window.location.hash || '';
  if (!h || h === '#' || h === '#/' || h.startsWith('#/?')) {
    window.location.hash = `#/event/${DEMO_EVENT_ID}?tab=scout`;
  }
}

async function bootstrap() {
  installLiquidOriginTracker();
  const initialLocale = resolveInitialLocale();
  switchLanguage(initialLocale);
  persistSharedLocale(initialLocale);
  await ensureDemoSeeded();
  normalizeInitialHash();

  const initialHashTab = parseTabFromHash();
  if (initialHashTab) {
    clearSavedNavPositions();
  }

  if (resolveInitialGuideFlag()) {
    startDemoGuide(0, false);
  }

  const app = createApp(DemoRootApp);
  const pinia = createPinia();

  app.use(pinia);
  if (initialHashTab) {
    useNavigationStore().clearAllPositions();
  }
  useUserStore().restoreFromCache();
  app.use(router);
  app.use(i18n);
  app.directive('liquid-bloom', vLiquidBloom);

  app.mount('#app');

  // Notify parent Portal frame on ready / tab / locale / guide changes & accept commands from Portal bar
  const notifyParent = (payload: Record<string, unknown>) => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const targetOrigin =
      window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.parent.postMessage(payload, targetOrigin);
  };

  notifyParent({
    type: 'sp27-demo:ready',
    locale: initialLocale,
    tab: initialHashTab || 'scout',
    active: demoGuideState.active,
    stepIndex: demoGuideState.stepIndex,
    totalSteps: DEMO_GUIDE_STEPS.length,
  });

  watch(
    () => router.currentRoute.value.query.tab,
    (tab) => {
      if (typeof tab === 'string' && VALID_DEMO_TABS.has(tab)) {
        notifyParent({ type: 'sp27-demo:tab-changed', tab });
      }
    },
    { immediate: true },
  );

  watch(
    () => i18n.global.locale.value,
    (loc) => {
      const normalized = String(loc).startsWith('zh') ? 'zh' : 'en';
      persistSharedLocale(normalized);
      notifyParent({ type: 'sp27-demo:locale-changed', locale: normalized });
    },
  );

  window.addEventListener('storage', (e: StorageEvent) => {
    if (
      (e.key === 'sp27_portal_locale' || e.key === 'app-locale') &&
      (e.newValue === 'zh' || e.newValue === 'en')
    ) {
      const current = String(i18n.global.locale.value).startsWith('zh') ? 'zh' : 'en';
      if (current !== e.newValue) {
        switchLanguage(e.newValue);
      }
    }
  });

  watch(
    [() => demoGuideState.active, () => demoGuideState.stepIndex],
    ([active, stepIndex]) => {
      notifyParent({
        type: 'sp27-demo:guide-changed',
        active,
        stepIndex,
        totalSteps: DEMO_GUIDE_STEPS.length,
      });
    },
    { immediate: true },
  );

  window.addEventListener('message', async (e: MessageEvent) => {
    if (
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
      locale?: string;
      tab?: string;
      active?: boolean;
      restart?: boolean;
      preserveGuide?: boolean;
    } | null;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'sp27-demo:set-locale' && (data.locale === 'zh' || data.locale === 'en')) {
      const current = String(i18n.global.locale.value).startsWith('zh') ? 'zh' : 'en';
      persistSharedLocale(data.locale);
      if (current !== data.locale) {
        switchLanguage(data.locale);
      }
    } else if (
      data.type === 'sp27-demo:set-tab' &&
      typeof data.tab === 'string' &&
      VALID_DEMO_TABS.has(data.tab)
    ) {
      const currentEventId =
        (router.currentRoute.value.params.eventId as string | undefined) || DEMO_EVENT_ID;
      clearSavedNavPositions();
      useNavigationStore().clearAllPositions();
      await router.replace({
        path: `/event/${currentEventId}`,
        query: { tab: data.tab },
      });
    } else if (data.type === 'sp27-demo:set-guide') {
      if (data.active) {
        startDemoGuide(data.restart ? 0 : demoGuideState.stepIndex, true);
      } else {
        stopDemoGuide();
      }
    } else if (data.type === 'sp27-demo:reset') {
      clearSavedNavPositions();
      useNavigationStore().clearAllPositions();
      await ensureDemoSeeded({ forceReset: true });
      const lang = String(i18n.global.locale.value).startsWith('zh') ? 'zh' : 'en';
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('lang', lang);
      if (data.preserveGuide) {
        nextUrl.searchParams.set('guide', '1');
      } else {
        nextUrl.searchParams.delete('guide');
      }
      nextUrl.hash = `#/event/${DEMO_EVENT_ID}?tab=scout`;
      window.location.replace(nextUrl.toString());
      window.location.reload();
    }
  });
}

void bootstrap();
