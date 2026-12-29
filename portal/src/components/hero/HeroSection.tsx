import { AlertTriangle, ArrowDownRight, Compass, Download, Globe, Play } from 'lucide-react';
import { EcosystemMarquee } from '@/components/hero/EcosystemMarquee';
import { HeroWebGLCanvas } from '@/components/hero/HeroWebGLCanvas';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import { VERIFIED_PORTAL_LINKS } from '@/data/portalContent';
import {
  formatReleaseSize,
  isAndroidPlatform,
  useLatestRelease,
  type InAppBrowserKind,
} from '@/hooks/useLatestRelease';
import { PORTAL_MOTTO, usePortalNavigation, usePortalTheme, type PortalLocale } from '@/types/portal';

function formatInAppBrowserName(kind: Exclude<InAppBrowserKind, null>, isZh: boolean): string {
  switch (kind) {
    case 'wechat':
      return isZh ? '微信' : 'WeChat';
    case 'qq':
      return 'QQ';
    case 'weibo':
      return isZh ? '微博' : 'Weibo';
  }
}

export interface HeroSectionProps {
  readonly id?: string;
  readonly locale: PortalLocale;
}

export function HeroSection({ id = 'hero', locale }: HeroSectionProps) {
  const isZh = locale === 'zh';
  const { theme } = usePortalTheme();
  const { openDemo } = usePortalNavigation();
  const { release, platform, inAppBrowser } = useLatestRelease();

  const windowsAsset = release?.assets.windows ?? null;
  const macAsset = release?.assets.macArm64 ?? null;
  const androidFullAsset = release?.assets.androidFull ?? null;
  const androidFossAsset = release?.assets.androidFoss ?? null;

  const recommendedAsset =
    platform === 'windows'
      ? windowsAsset
      : platform === 'mac-arm64'
        ? macAsset
        : platform === 'android-foss'
          ? androidFossAsset
          : platform === 'android-full'
            ? androidFullAsset
            : null;
  const recommendedSize = recommendedAsset ? formatReleaseSize(recommendedAsset.size) : '';

  const secondaryAndroidLink = (() => {
    if (platform === 'android-foss' && androidFossAsset && androidFullAsset) {
      return {
        label: isZh ? '需要 Google 服务？Full 版' : 'Full (GMS)',
        href: androidFullAsset.url,
      };
    }
    if (platform === 'android-full' && androidFullAsset && androidFossAsset) {
      return {
        label: isZh ? '零 GMS 机型？FOSS 版' : 'No-GMS? FOSS',
        href: androidFossAsset.url,
      };
    }
    return null;
  })();

  const isPwaRoute =
    platform === 'harmony-next' ||
    platform === 'ios' ||
    (isAndroidPlatform(platform) && !recommendedAsset);

  const recommendedLabel = (() => {
    if (platform === 'windows' && windowsAsset) {
      return isZh
        ? `下载 Windows 版 (.msi${recommendedSize ? ` · ${recommendedSize}` : ''})`
        : `Download Windows (.msi${recommendedSize ? ` · ${recommendedSize}` : ''})`;
    }
    if (platform === 'mac-arm64' && macAsset) {
      return isZh
        ? `下载 macOS Apple Silicon (.dmg${recommendedSize ? ` · ${recommendedSize}` : ''})`
        : `Download macOS Apple Silicon (.dmg${recommendedSize ? ` · ${recommendedSize}` : ''})`;
    }
    if (platform === 'mac-intel') {
      return isZh
        ? 'Intel Mac：请从源码构建或使用 Cloud PWA'
        : 'Intel Mac: build from source or Cloud PWA';
    }
    if (platform === 'mac-unknown') {
      return isZh
        ? 'macOS 仅提供 Apple Silicon (.dmg) · 查看全部'
        : 'macOS: Apple Silicon (.dmg) only · All options';
    }
    if (platform === 'android-foss') {
      if (androidFossAsset) {
        return isZh
          ? `下载 Android FOSS 零 GMS (.apk${recommendedSize ? ` · ${recommendedSize}` : ''})`
          : `Download Android FOSS · No GMS (.apk${recommendedSize ? ` · ${recommendedSize}` : ''})`;
      }
      return isZh
        ? 'Android 推荐 FOSS · 先用 Cloud PWA'
        : 'Android (FOSS) · Launch Cloud PWA';
    }
    if (platform === 'android-full') {
      if (androidFullAsset) {
        return isZh
          ? `下载 Android Full (.apk${recommendedSize ? ` · ${recommendedSize}` : ''})`
          : `Download Android Full (.apk${recommendedSize ? ` · ${recommendedSize}` : ''})`;
      }
      return isZh
        ? 'Android 推荐 Full · 先用 Cloud PWA'
        : 'Android (Full) · Launch Cloud PWA';
    }
    if (platform === 'harmony-next') {
      return isZh
        ? 'HarmonyOS 5+ 已脱离 Android · 使用 Cloud PWA'
        : 'HarmonyOS 5+ (No AOSP) · Launch Cloud PWA';
    }
    if (platform === 'ios') {
      return isZh
        ? 'iOS / iPadOS · 打开 Cloud PWA'
        : 'iOS / iPadOS · Launch Cloud PWA';
    }
    return isZh ? '查看全部安装包' : 'All Installers';
  })();
  const isMacNonArm = platform === 'mac-intel' || platform === 'mac-unknown';
  const recommendedHref = recommendedAsset
    ? recommendedAsset.url
    : isPwaRoute
      ? VERIFIED_PORTAL_LINKS.cloudPwa
      : isMacNonArm
        ? '#quickstart'
        : (release?.releaseUrl ?? '#quickstart');
  const isExternalFallback =
    !recommendedAsset && (isPwaRoute || (!isMacNonArm && Boolean(release?.releaseUrl)));

  return (
    <section
      id={id}
      aria-labelledby="hero-heading"
      className="relative min-h-[calc(100dvh-2.5rem)] pt-24 sm:pt-28 flex flex-col justify-between overflow-hidden ambient-plum-top-glow"
    >
      {/* Full-bleed lightweight Three.js WebGL wireframe & particle anchor */}
      <HeroWebGLCanvas theme={theme} />

      {/* Center Stage Typography & Primary Action */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-3 sm:px-5 lg:px-8 py-12 sm:py-16">
        <p className="mb-5 font-mono italic text-[16px] sm:text-[18px] tracking-[0.02em] text-[var(--signal-live-ink)]">
          &ldquo;{PORTAL_MOTTO}&rdquo;
        </p>

        <h1
          id="hero-heading"
          tabIndex={-1}
          className={`w-full max-w-[1280px] text-[clamp(1.75rem,3.6vw,3.5rem)] tracking-[-0.025em] font-medium outline-none ${
            isZh ? 'leading-[1.14]' : 'leading-[1.08]'
          }`}
        >
          <span className="block text-[var(--foreground)]">
            {isZh ? '关键时刻，精准可靠。' : 'Exact when it counts.'}
          </span>
          <span className="block mt-1.5 pb-[0.08em] heading-metallic-line">
            {isZh ? '零云端侦察，无需懂技术即刻上手。' : '0-cloud scouting with no tech skills needed.'}
          </span>
        </h1>

        <p className="mt-5 font-mono text-[13px] sm:text-[14px] tracking-[0.03em] text-[var(--text-secondary)]">
          Built by <span className="text-[var(--foreground)] font-medium">FTC Team 27570</span>
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
          <StarBorderButton size="md" onClick={() => openDemo('scout', false)}>
            <Play className="h-3.5 w-3.5 text-[var(--signal-live)]" aria-hidden="true" />
            <span>{isZh ? '进入在线体验 Demo' : 'Launch Live Demo'}</span>
          </StarBorderButton>

          <button
            type="button"
            onClick={() => openDemo('scout', true)}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--card)] px-5 py-2.5 min-h-11 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--sp-tint-hover)] hover:border-[var(--signal-live-border)] hover:text-[var(--signal-live-ink)] transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer shadow-[inset_0_1px_0_var(--specular-highlight)]"
          >
            <Compass className="h-4 w-4 text-[var(--signal-live-ink)] shrink-0" aria-hidden="true" />
            <span>{isZh ? 'Guide 高光引导模式' : 'Guided Demo Mode'}</span>
          </button>

          <a
            href="#architecture"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-11 text-sm font-medium text-[var(--text-body)] hover:text-[var(--signal-live-ink)] transition-[color] duration-[220ms] ease-out rounded-full"
          >
            <span>{isZh ? '深入核心架构' : 'Inspect architecture'}</span>
            <ArrowDownRight className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
          </a>
        </div>

        {/* Compact zero-CLS latest release strip synced via Cloudflare Pages edge cache */}
        <div className="mt-5 min-h-9 inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 rounded-full border border-[var(--sp-border)] bg-[var(--card)]/85 px-3.5 py-1.5 text-[12px] shadow-[inset_0_1px_0_var(--specular-highlight)] backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[var(--signal-live-ink)] whitespace-nowrap">
            <span className="relative inline-flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              <span className="signal-dot-ring absolute inset-0 rounded-full" />
              <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
            </span>
            <span>
              {release
                ? release.tagName
                : isZh
                  ? '桌面主机安装包'
                  : 'Desktop Host Installers'}
            </span>
          </span>

          <span className="h-3 w-px bg-[var(--sp-border-strong)]" aria-hidden="true" />

          <a
            href={recommendedHref}
            {...(isExternalFallback ? { target: '_blank', rel: 'noopener noreferrer' } : { rel: 'noopener noreferrer' })}
            className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:text-[var(--signal-live-ink)] transition-[color] duration-[220ms] ease-out no-underline whitespace-nowrap"
          >
            {recommendedAsset ? (
              <Download className="h-3.5 w-3.5 shrink-0 text-[var(--signal-live-ink)]" aria-hidden="true" />
            ) : isPwaRoute ? (
              <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--signal-live-ink)]" aria-hidden="true" />
            ) : null}
            <span>{recommendedLabel}</span>
          </a>

          {secondaryAndroidLink ? (
            <>
              <span className="text-[var(--muted-foreground)]" aria-hidden="true">
                ·
              </span>
              <a
                href={secondaryAndroidLink.href}
                rel="noopener noreferrer"
                className="font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--signal-live-ink)] transition-[color] duration-[220ms] ease-out no-underline whitespace-nowrap"
              >
                {secondaryAndroidLink.label}
              </a>
            </>
          ) : null}

          <span className="text-[var(--muted-foreground)]" aria-hidden="true">
            ·
          </span>

          <a
            href="#quickstart"
            className="font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--foreground)] transition-[color] duration-[220ms] ease-out no-underline whitespace-nowrap"
          >
            {isZh ? '全部平台' : 'All platforms'}
          </a>
        </div>

        {inAppBrowser !== null && isAndroidPlatform(platform) ? (
          <p
            role="note"
            className="mt-2.5 inline-flex max-w-[60ch] items-center justify-center gap-1.5 rounded-full border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-1.5 text-[11.5px] leading-snug text-[var(--status-warn-fg)]"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {isZh
                ? `检测到${formatInAppBrowserName(inAppBrowser, true)}内置浏览器，可能会拦截 .apk 下载；请点右上角「···」→「在浏览器打开」。`
                : `Opened in ${formatInAppBrowserName(inAppBrowser, false)} in-app browser, which blocks direct .apk downloads. Tap "···" → Open in Browser.`}
            </span>
          </p>
        ) : null}
      </div>

      {/* Seamless Monochrome Bleached Stack Marquee */}
      <div className="relative z-10 w-full">
        <EcosystemMarquee locale={locale} />
      </div>
    </section>
  );
}
