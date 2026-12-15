import { createContext, useContext } from 'react';

export type PortalLocale = 'zh' | 'en';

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

export type PortalSectionId = 'hero' | 'architecture' | 'capabilities' | 'guide' | 'quickstart';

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
