import { ArrowUpRight } from 'lucide-react';
import brandIconUrl from '@/assets/brand/icon.svg';
import '@/components/guide/guide.css';
import { VERIFIED_PORTAL_LINKS } from '@/data/portalContent';
import { useLatestRelease } from '@/hooks/useLatestRelease';
import {
  PORTAL_MOTTO,
  PORTAL_NAV_ITEMS,
  pickLocalized,
  usePortalNavigation,
  type PortalSectionProps,
} from '@/types/portal';

/**
 * Compact theme-aware industrial footer inside Layer 1 ArchitecturalFrame.
 */
export function PortalFooter({ locale }: PortalSectionProps) {
  const isZh = locale === 'zh';
  const { openHome, openDocs, openDemo } = usePortalNavigation();
  const { release } = useLatestRelease();

  const releasesSuffix = release ? ` (${release.tagName})` : '';
  const docLinks = [
    {
      label: { zh: 'GitHub 开源仓库', en: 'GitHub Repository' },
      href: VERIFIED_PORTAL_LINKS.githubRepo,
    },
    {
      label: {
        zh: `Releases 安装包${releasesSuffix}`,
        en: `Release Installers${releasesSuffix}`,
      },
      href: release?.releaseUrl ?? VERIFIED_PORTAL_LINKS.githubReleases,
    },
    {
      label: { zh: '看台 Cloud PWA', en: 'Hosted Cloud PWA' },
      href: VERIFIED_PORTAL_LINKS.cloudPwa,
    },
    {
      label: { zh: 'API 与协议契约 (CONTRACT.md)', en: 'Architecture Contract' },
      href: VERIFIED_PORTAL_LINKS.contractMd,
    },
    {
      label: { zh: 'prometheus-sync (npm 0.3.1)', en: 'prometheus-sync (npm 0.3.1)' },
      href: VERIFIED_PORTAL_LINKS.prometheusSyncNpm,
    },
    {
      label: { zh: 'DEV.to 工程架构长文', en: 'DEV.to Architecture Post' },
      href: VERIFIED_PORTAL_LINKS.devToArticle,
    },
  ] as const;

  return (
    <footer
      aria-label={isZh ? '页脚导航与许可信息' : 'Portal footer'}
      className="relative px-5 sm:px-8 lg:px-12 pb-12 pt-6"
    >
      <div className="edge-fading-hairline w-full mb-10" aria-hidden="true" />

      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-10">
        {/* Brand, Motto & FTC Team 27570 Attribution */}
        <div className="md:col-span-5 min-w-0">
          <a
            href="#hero"
            onClick={(e) => {
              e.preventDefault();
              openHome('hero');
            }}
            className="inline-flex items-center gap-2.5 text-[var(--foreground)] no-underline min-h-10"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--sp-border-strong)] bg-[var(--secondary)] overflow-hidden shadow-[inset_0_1px_0_var(--specular-highlight)]">
              <img src={brandIconUrl} alt="" width={28} height={28} className="h-7 w-7 object-contain" />
            </span>
            <span className="flex flex-col">
              <span className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--foreground)] leading-none">
                ScoutingPro27
              </span>
              <span className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--muted-foreground)] leading-none">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)]" aria-hidden="true" />
                <span>FTC TEAM 27570 B.E.A.R.</span>
              </span>
            </span>
          </a>

          <p className="mt-3.5 max-w-[44ch] text-[13px] leading-relaxed text-[var(--text-secondary)] m-0">
            {isZh
              ? '由 FIRST Tech Challenge Team 27570 B.E.A.R. 学生团队独立设计与全栈研发的本地优先 WebRTC P2P + TinyBase CRDT 赛场协同平台。'
              : 'Independently conceived, architected, and full-stack built by students of FIRST Tech Challenge Team 27570 B.E.A.R. for offline robotics arenas.'}
          </p>

          <p className="mt-3 text-xs font-mono italic text-[var(--muted-foreground)] m-0">
            &ldquo;{PORTAL_MOTTO}&rdquo;
          </p>
        </div>

        {/* Section & Demo Anchors */}
        <div className="md:col-span-3 min-w-0">
          <div className="mono-micro-label text-[var(--muted-foreground)] mb-3">
            {isZh ? '页面章节与体验入口' : 'SECTIONS & LIVE DEMO'}
          </div>
          <ul className="list-none m-0 p-0 space-y-2">
            <li>
              <a
                href="#hero"
                onClick={(e) => {
                  e.preventDefault();
                  openHome('hero');
                }}
                className="guide-tab-btn inline-flex items-center min-h-8 text-[13px] text-[var(--text-secondary)] hover:text-[var(--foreground)] no-underline"
              >
                {isZh ? '总览首屏' : 'Overview'}
              </a>
            </li>
            {PORTAL_NAV_ITEMS.map((item) => (
              <li key={item.id}>
                <a
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    openHome(item.id);
                  }}
                  className="guide-tab-btn inline-flex items-center min-h-8 text-[13px] text-[var(--text-secondary)] hover:text-[var(--foreground)] no-underline"
                >
                  {pickLocalized(item.label, locale)}
                </a>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => openDocs({ topic: 'onboarding' })}
                className="guide-tab-btn inline-flex items-center gap-1 min-h-8 text-[13px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer bg-transparent border-0 p-0"
              >
                <span>{isZh ? '分机型使用教程中心' : 'Tutorial Center'}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => openDocs({ topic: 'pit-hub' })}
                className="guide-tab-btn inline-flex items-center gap-1 min-h-8 text-[13px] text-[var(--text-secondary)] hover:text-[var(--foreground)] cursor-pointer bg-transparent border-0 p-0"
              >
                <span>{isZh ? 'Pit Hub 3D/电池指南' : 'Pit Hub 3D & Battery Guide'}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => openDemo('scout', false)}
                className="guide-tab-btn inline-flex items-center gap-1 min-h-8 text-[13px] font-medium text-[var(--signal-live-ink)] hover:opacity-85 cursor-pointer bg-transparent border-0 p-0"
              >
                <span>{isZh ? '进入原版交互 Demo' : 'Launch Interactive Demo'}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => openDemo('scout', true)}
                className="guide-tab-btn inline-flex items-center gap-1 min-h-8 text-[13px] font-medium text-[var(--foreground)] hover:text-[var(--signal-live-ink)] cursor-pointer bg-transparent border-0 p-0"
              >
                <span>{isZh ? 'Guide 聚光灯引导模式' : 'Spotlight Guided Tour'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </div>

        {/* Verified Docs & Distributions */}
        <div className="md:col-span-4 min-w-0">
          <div className="mono-micro-label text-[var(--muted-foreground)] mb-3">
            {isZh ? '官方源码、手册与发行版' : 'RELEASES & DOCUMENTATION'}
          </div>
          <ul className="list-none m-0 p-0 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-1 gap-2">
            {docLinks.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="guide-tab-btn inline-flex items-center gap-1.5 min-h-8 text-[13px] text-[var(--text-secondary)] hover:text-[var(--foreground)] no-underline"
                >
                  <span>{pickLocalized(link.label, locale)}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="edge-fading-hairline w-full mt-10 mb-5" aria-hidden="true" />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11.5px] font-mono text-[var(--muted-foreground)]">
        <span>MIT License · Copyright (c) 2026 LucaLmz · FTC Team 27570 B.E.A.R.</span>
        <span>
          {isZh
            ? 'BIOBUZZ 2026–2027 · $0/yr 云端托管 · 1,408 单测 + 11 E2E'
            : 'BIOBUZZ 2026–2027 · $0/yr Cloud Hosting · 1,408 Unit + 11 E2E'}
        </span>
      </div>
    </footer>
  );
}
