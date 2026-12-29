import { createContext, useContext } from 'react';
import type { TutorialDeviceId, TutorialTopicId } from '@/utils/tutorialRouting';

export type { TutorialDeviceId, TutorialTopicId };

export const PORTAL_MOTTO = "Make it extraordinary, or don't bother.";

export type PortalLocale = 'zh' | 'en';
export type PortalTheme = 'dark' | 'light';
export type PortalView = 'home' | 'docs' | 'demo';
export type DemoTabId =
  | 'scout'
  | 'pit'
  | 'pitbox'
  | 'schedule'
  | 'whiteboard'
  | 'rankings'
  | 'playoff'
  | 'history'
  | 'ai'
  | 'scouts';

export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export function pickLocalized(text: LocalizedText, locale: PortalLocale): string {
  return locale === 'zh' ? text.zh : text.en;
}

export interface PortalLocaleContextValue {
  readonly locale: PortalLocale;
  readonly setLocale: (next: PortalLocale) => void;
  readonly toggleLocale: () => void;
  readonly t: (text: LocalizedText) => string;
}

export const PortalLocaleContext = createContext<PortalLocaleContextValue | null>(null);

export function usePortalLocale(): PortalLocaleContextValue {
  const ctx = useContext(PortalLocaleContext);
  if (!ctx) {
    throw new Error('usePortalLocale must be used inside PortalLocaleContext.Provider');
  }
  return ctx;
}

export interface PortalThemeContextValue {
  readonly theme: PortalTheme;
  readonly setTheme: (next: PortalTheme) => void;
  readonly toggleTheme: () => void;
}

export const PortalThemeContext = createContext<PortalThemeContextValue | null>(null);

export function usePortalTheme(): PortalThemeContextValue {
  const ctx = useContext(PortalThemeContext);
  if (!ctx) {
    throw new Error('usePortalTheme must be used inside PortalThemeContext.Provider');
  }
  return ctx;
}

export type PortalSectionId = 'hero' | 'architecture' | 'capabilities' | 'guide' | 'quickstart';

export interface PortalNavigationContextValue {
  readonly view: PortalView;
  readonly demoTab: DemoTabId;
  readonly guideMode: boolean;
  readonly docsDevice: TutorialDeviceId | null;
  readonly docsTopic: TutorialTopicId;
  readonly setGuideMode: (next: boolean) => void;
  readonly setDemoTab: (tab: DemoTabId) => void;
  readonly openDemo: (tab?: DemoTabId, startGuide?: boolean) => void;
  readonly openDocs: (options?: { device?: TutorialDeviceId | null; topic?: TutorialTopicId }) => void;
  readonly setDocsDevice: (device: TutorialDeviceId) => void;
  readonly setDocsTopic: (topic: TutorialTopicId) => void;
  readonly openHome: (sectionId?: PortalSectionId) => void;
}

export const PortalNavigationContext = createContext<PortalNavigationContextValue | null>(null);

export function usePortalNavigation(): PortalNavigationContextValue {
  const ctx = useContext(PortalNavigationContext);
  if (!ctx) {
    throw new Error('usePortalNavigation must be used inside PortalNavigationContext.Provider');
  }
  return ctx;
}

export interface DemoTabSpec {
  readonly id: DemoTabId;
  readonly label: LocalizedText;
}

export const DEMO_TAB_SPECS: readonly DemoTabSpec[] = [
  { id: 'scout', label: { zh: '表单', en: 'Scout' } },
  { id: 'pit', label: { zh: '展位侦察', en: 'Pit Scout' } },
  { id: 'pitbox', label: { zh: '备战展台', en: 'Pit Hub' } },
  { id: 'schedule', label: { zh: '赛程排班', en: 'Schedule' } },
  { id: 'whiteboard', label: { zh: '战术白板', en: 'Whiteboard' } },
  { id: 'rankings', label: { zh: '排名', en: 'Rankings' } },
  { id: 'playoff', label: { zh: '季后赛推演', en: 'Playoff' } },
  { id: 'history', label: { zh: '历史', en: 'History' } },
  { id: 'scouts', label: { zh: '管理', en: 'Manage' } },
] as const;

export interface PortalNavItem {
  readonly id: PortalSectionId;
  readonly href: `#${PortalSectionId}`;
  readonly label: LocalizedText;
}

export interface PortalSectionProps {
  readonly locale: PortalLocale;
}

export type EcosystemIconKey =
  | 'java'
  | 'javalin'
  | 'jcef'
  | 'h2'
  | 'vue'
  | 'typescript'
  | 'vite'
  | 'tinybase'
  | 'sync'
  | 'webrtc'
  | 'mqtt'
  | 'three'
  | 'crypto'
  | 'ftc'
  | 'ai'
  | 'qa';

export interface EcosystemStackItem {
  readonly id: string;
  readonly name: string;
  readonly category: LocalizedText;
  readonly detail: LocalizedText;
  readonly iconKey: EcosystemIconKey;
}

export type DeploymentModeId = 'desktop-host' | 'mobile-pwa' | 'qr-airgapped';

export type GuideRoleId = 'head-scout' | 'field-scouter' | 'pit-crew' | 'strategist';

export interface PipelineNodeSpec {
  readonly id: string;
  readonly code: string;
  readonly title: LocalizedText;
  readonly subtitle: LocalizedText;
  readonly protocol: string;
  readonly active?: boolean;
}

export interface BentoFeatureSpec {
  readonly id: string;
  readonly badge: string;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  readonly metricLabel: LocalizedText;
  readonly metricValue: string;
}

export interface GuideStepSpec {
  readonly step: string;
  readonly title: LocalizedText;
  readonly body: LocalizedText;
  readonly commandOrAction?: string;
}

export const PORTAL_NAV_ITEMS: readonly PortalNavItem[] = [
  {
    id: 'architecture',
    href: '#architecture',
    label: { zh: '协同架构', en: 'Architecture' },
  },
  {
    id: 'capabilities',
    href: '#capabilities',
    label: { zh: '核心能力', en: 'Capabilities' },
  },
  {
    id: 'guide',
    href: '#guide',
    label: { zh: '上手指南', en: 'User Guide' },
  },
  {
    id: 'quickstart',
    href: '#quickstart',
    label: { zh: '部署启动', en: 'Quick Start' },
  },
] as const;
