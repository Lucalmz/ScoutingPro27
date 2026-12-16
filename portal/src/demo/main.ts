import { createApp, watch } from 'vue';
import { createPinia } from 'pinia';
import App from '@sp27/App.vue';
import router from '@sp27/router';
import '@sp27/assets/main.css';
import { i18n, switchLanguage } from '@sp27/i18n';
import { useUserStore } from '@sp27/stores/user';
import { ensureDemoSeeded } from './bootstrapDemo';
import { DEMO_EVENT_ID } from './providers/demoSeedData';

const VALID_DEMO_TABS = new Set([
  'scout',
  'pit',
  'pitbox',
  'schedule',
  'whiteboard',
  'rankings',
  'playoff',
  'history',
  'scouts',
]);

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

function normalizeInitialHash(): void {
  if (typeof window === 'undefined') return;
  const h = window.location.hash || '';
  if (!h || h === '#' || h === '#/' || h.startsWith('#/?')) {
    window.location.hash = `#/event/${DEMO_EVENT_ID}?tab=scout`;
  }
}

async function bootstrap() {
  switchLanguage(resolveInitialLocale());
  await ensureDemoSeeded();
  normalizeInitialHash();

  const app = createApp(App);
  const pinia = createPinia();

  app.use(pinia);
  useUserStore().restoreFromCache();
  app.use(router);
  app.use(i18n);

  app.mount('#app');

  // Notify parent Portal frame on tab / locale changes & accept commands from Portal bar
  const notifyParent = (payload: Record<string, unknown>) => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const targetOrigin =
      window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.parent.postMessage(payload, targetOrigin);
  };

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
      notifyParent({ type: 'sp27-demo:locale-changed', locale: normalized });
    },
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
    const data = e.data as { type?: string; locale?: string; tab?: string } | null;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'sp27-demo:set-locale' && (data.locale === 'zh' || data.locale === 'en')) {
      switchLanguage(data.locale);
    } else if (
      data.type === 'sp27-demo:set-tab' &&
      typeof data.tab === 'string' &&
      VALID_DEMO_TABS.has(data.tab)
    ) {
      const currentEventId =
        (router.currentRoute.value.params.eventId as string | undefined) || DEMO_EVENT_ID;
      await router.replace({
        path: `/event/${currentEventId}`,
        query: { tab: data.tab },
      });
    } else if (data.type === 'sp27-demo:reset') {
      await ensureDemoSeeded({ forceReset: true });
      window.location.hash = `#/event/${DEMO_EVENT_ID}?tab=scout`;
      window.location.reload();
    }
  });
}

void bootstrap();
