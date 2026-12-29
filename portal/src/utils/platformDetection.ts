/**
 * Pure, zero-dependency environment detector for SP27 Portal downloads.
 *
 * Kept free of Vite aliases and non-erasable TypeScript syntax (no enums/namespaces)
 * so Node 24's native test runner (`node --test`) can import and verify it directly.
 */

export type VisitorPlatform =
  | 'windows'
  | 'mac-arm64'
  | 'mac-intel'
  | 'mac-unknown'
  | 'android-full'
  | 'android-foss'
  | 'harmony-next'
  | 'ios'
  | 'other';

export type AndroidFossReason =
  | 'huawei-legacy'
  | 'cn-timezone'
  | 'zh-hans-locale'
  | 'cn-oem-font';

export type InAppBrowserKind = 'wechat' | 'qq' | 'weibo' | null;

export interface VisitorEnvironment {
  readonly platform: VisitorPlatform;
  readonly androidFossReason: AndroidFossReason | null;
  readonly detectedOemFont: string | null;
  readonly inAppBrowser: InAppBrowserKind;
}

export interface FontMeasureMetrics {
  readonly width: number;
  readonly ascent?: number;
  readonly descent?: number;
}

export interface UaDataLike {
  readonly platform?: string;
  readonly getHighEntropyValues?: (
    hints: string[],
  ) => Promise<{ readonly architecture?: string; readonly platform?: string }>;
}

export interface PlatformDetectOverride {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly uaDataPlatform?: string;
  readonly maxTouchPoints?: number;
  readonly webglRenderer?: string | null;
  readonly language?: string;
  readonly languages?: readonly string[];
  readonly timeZone?: string | null;
  readonly detectedFonts?: readonly string[];
}

export interface PlatformDetectAsyncOverride {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly uaData?: UaDataLike;
  readonly maxTouchPoints?: number;
  readonly webglRenderer?: string | null;
  readonly language?: string;
  readonly languages?: readonly string[];
  readonly timeZone?: string | null;
  readonly detectedFonts?: readonly string[];
}

interface NavigatorWithUAData extends Navigator {
  readonly userAgentData?: UaDataLike;
}

const CHINA_MAINLAND_TIMEZONES = new Set([
  'Asia/Shanghai',
  'Asia/Chongqing',
  'Asia/Harbin',
  'Asia/Urumqi',
  'Asia/Kashgar',
]);

// Why: intentionally excludes `Noto Sans CJK SC` (bundled on every global Android/Pixel device)
// and `OnePlus Sans` (shipped worldwide on GMS-enabled OxygenOS) to avoid false FOSS recommendations.
export const CHINESE_OEM_FONT_FAMILIES: readonly string[] = [
  'HarmonyOS Sans SC',
  'HarmonyOS Sans',
  'HMOS Sans',
  'MiSans',
  'MiSans VF',
  'MiLanPro',
  'MiLanProVF',
  'OPPO Sans',
  'OPPOSans',
  'vivo Sans',
  'vivoType',
  'HONOR Sans CN',
  'HONOR Sans',
  'Flyme',
  'MZSans',
];

const NORMALIZED_OEM_FONT_MAP = new Map<string, string>(
  CHINESE_OEM_FONT_FAMILIES.map((family) => [normalizeFontName(family), family]),
);

const FONT_PROBE_TEXT = 'mmmmmmmmmmlli1027570永酬鸿蒙小米荣耀字体测宽@#&';
const FONT_FALLBACK_FAMILIES = ['monospace', 'serif', 'sans-serif'] as const;
const FONT_SENTINEL_FAMILY = '__sp27_nonexistent_font_9f3a__';
const FONT_NOISE_EPSILON = 0.01;
const FONT_DIFF_THRESHOLD = 0.5;

function normalizeFontName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function metricsDiffer(
  a: FontMeasureMetrics,
  b: FontMeasureMetrics,
  threshold: number,
): boolean {
  if (Math.abs(a.width - b.width) > threshold) return true;
  if (
    typeof a.ascent === 'number' &&
    typeof b.ascent === 'number' &&
    Number.isFinite(a.ascent) &&
    Number.isFinite(b.ascent) &&
    Math.abs(a.ascent - b.ascent) > threshold
  ) {
    return true;
  }
  if (
    typeof a.descent === 'number' &&
    typeof b.descent === 'number' &&
    Number.isFinite(a.descent) &&
    Number.isFinite(b.descent) &&
    Math.abs(a.descent - b.descent) > threshold
  ) {
    return true;
  }
  return false;
}

/**
 * Matches a list of known/injected font family names against Chinese OEM system fonts,
 * returning the canonical family name or `null`.
 */
export function matchChineseOemFontName(detectedFonts?: readonly string[] | null): string | null {
  if (!detectedFonts || detectedFonts.length === 0) return null;
  for (const candidate of detectedFonts) {
    const matched = NORMALIZED_OEM_FONT_MAP.get(normalizeFontName(candidate));
    if (matched) return matched;
  }
  return null;
}

/**
 * Probes for Chinese OEM proprietary system fonts via metric differentials across
 * `monospace`, `serif`, and `sans-serif` fallbacks.
 *
 * Includes a nonexistent-font sentinel check so anti-fingerprinting canvas noise
 * aborts cleanly instead of triggering false-positive font matches.
 */
export function probeChineseOemFontWithMeasurer(
  measure: (fontCss: string, text: string) => FontMeasureMetrics | null,
): string | null {
  const baselines: FontMeasureMetrics[] = [];
  for (const fallback of FONT_FALLBACK_FAMILIES) {
    const baseline = measure(`72px ${fallback}`, FONT_PROBE_TEXT);
    if (!baseline || !Number.isFinite(baseline.width)) return null;
    const sentinel = measure(`72px "${FONT_SENTINEL_FAMILY}", ${fallback}`, FONT_PROBE_TEXT);
    if (!sentinel || !Number.isFinite(sentinel.width)) return null;
    // Why: browsers injecting canvas randomization make even a nonexistent font diverge from baseline.
    if (metricsDiffer(sentinel, baseline, FONT_NOISE_EPSILON)) return null;
    baselines.push(baseline);
  }

  for (const family of CHINESE_OEM_FONT_FAMILIES) {
    for (let i = 0; i < FONT_FALLBACK_FAMILIES.length; i += 1) {
      const fallback = FONT_FALLBACK_FAMILIES[i]!;
      const baseline = baselines[i]!;
      const probe = measure(`72px "${family}", ${fallback}`, FONT_PROBE_TEXT);
      if (!probe || !Number.isFinite(probe.width)) continue;
      // Why: checking all 3 generic fallbacks catches an OEM font even when it is already
      // configured as the device default `sans-serif`, because it still differs from `monospace`/`serif`.
      if (metricsDiffer(probe, baseline, FONT_DIFF_THRESHOLD)) {
        return family;
      }
    }
  }
  return null;
}

function probeChineseOemFont(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    // Why: use a detached offscreen canvas so font probing causes zero DOM layout or CLS.
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    return probeChineseOemFontWithMeasurer((fontCss, text) => {
      ctx.font = fontCss;
      const metrics = ctx.measureText(text);
      return {
        width: metrics.width,
        ascent: Number.isFinite(metrics.actualBoundingBoxAscent)
          ? metrics.actualBoundingBoxAscent
          : undefined,
        descent: Number.isFinite(metrics.actualBoundingBoxDescent)
          ? metrics.actualBoundingBoxDescent
          : undefined,
      };
    });
  } catch {
    return null;
  }
}

export function isAndroidPlatform(
  platform: VisitorPlatform,
): platform is 'android-full' | 'android-foss' {
  return platform === 'android-full' || platform === 'android-foss';
}

export function isMobilePlatform(platform: VisitorPlatform): boolean {
  return (
    platform === 'android-full' ||
    platform === 'android-foss' ||
    platform === 'harmony-next' ||
    platform === 'ios'
  );
}

/**
 * Detects embedded social-app WebViews that commonly block direct `.apk` downloads.
 */
export function detectInAppBrowser(ua: string): InAppBrowserKind {
  if (/MicroMessenger/i.test(ua)) return 'wechat';
  // Why: do not match bare `MQQBrowser`, because standalone QQ Browser allows APK downloads
  // whereas only the embedded QQ app WebView emits `QQ/<version>`.
  if (/\bQQ\/[\d.]+/i.test(ua)) return 'qq';
  if (/\bWeibo\b/i.test(ua)) return 'weibo';
  return null;
}

/**
 * Returns true only when the visitor's primary system language indicates Mainland
 * Simplified Chinese (`zh-CN`, `zh-Hans`, `zh-Hans-CN`, or bare `zh`), excluding
 * GMS-enabled Traditional/overseas Chinese locales (`zh-TW`, `zh-HK`, `zh-MO`, `zh-SG`, `zh-MY`, `zh-Hant`).
 */
export function isSimplifiedChineseMainlandLocale(
  languages: readonly string[],
  language?: string,
): boolean {
  // Why: inspect only the primary system language so a secondary `zh-CN` keyboard/content
  // preference on an `en-US` GMS phone does not push the FOSS build over Full.
  const primaryRaw = languages.find((entry) => entry.trim().length > 0) ?? language ?? '';
  const primary = primaryRaw.trim().toLowerCase().replace(/_/g, '-');
  if (!primary || !/^zh(?:-|$)/.test(primary)) return false;
  if (/^zh(?:-(?:hant|tw|hk|mo|sg|my))\b/.test(primary)) return false;
  if (/-(?:hant|tw|hk|mo|sg|my)\b/.test(primary)) return false;
  return primary === 'zh' || /^zh-(?:cn|hans)(?:-|$)/.test(primary);
}

/**
 * Recommends `android-foss` (zero GMS) for:
 *   1. Legacy Huawei / HarmonyOS 4.x / EMUI (`huawei-legacy`)
 *   2. Mainland China timezone (`cn-timezone` — takes priority over system language)
 *   3. Mainland Simplified Chinese primary locale (`zh-hans-locale`)
 *   4. Chinese OEM proprietary system font (`cn-oem-font`)
 * Defaults to `android-full` (GMS Nearby + AOSP fallback).
 */
export function classifyAndroidVariant(
  ua: string,
  languages: readonly string[],
  language: string,
  timeZone: string | null,
  probeOemFont?: () => string | null,
): {
  readonly platform: 'android-foss' | 'android-full';
  readonly reason: AndroidFossReason | null;
  readonly detectedOemFont: string | null;
} {
  // Why: do not hardcode `HONOR` here because post-2021 global Honor devices ship GMS;
  // Mainland Honor devices are caught by timezone, locale, or OEM font rules below.
  if (/HMSCore|HuaweiBrowser|HarmonyOS|EMUI|\bHUAWEI\b/i.test(ua)) {
    return { platform: 'android-foss', reason: 'huawei-legacy', detectedOemFont: null };
  }
  // Why: device timezone reflects the user's physical/regional environment more reliably than
  // an English system language preference on Mainland phones, so it intentionally precedes locale.
  if (timeZone !== null && CHINA_MAINLAND_TIMEZONES.has(timeZone)) {
    return { platform: 'android-foss', reason: 'cn-timezone', detectedOemFont: null };
  }
  if (isSimplifiedChineseMainlandLocale(languages, language)) {
    return { platform: 'android-foss', reason: 'zh-hans-locale', detectedOemFont: null };
  }
  // Why: invoke font probing lazily so canvas measurement never runs when rules 1-3 already matched.
  const detectedOemFont = probeOemFont ? probeOemFont() : null;
  if (detectedOemFont) {
    return { platform: 'android-foss', reason: 'cn-oem-font', detectedOemFont };
  }
  return { platform: 'android-full', reason: null, detectedOemFont: null };
}

/**
 * Classifies macOS CPU architecture using authoritative UA-CH `architecture` first,
 * then WebGL unmasked renderer heuristics (for Safari / Firefox without UA-CH).
 */
export function classifyMacArch(
  architecture?: string | null,
  webglRenderer?: string | null,
): 'mac-arm64' | 'mac-intel' | 'mac-unknown' {
  const arch = (architecture ?? '').trim();
  if (arch) {
    if (/^arm/i.test(arch)) return 'mac-arm64';
    if (/^(x86|amd64|intel)/i.test(arch)) return 'mac-intel';
  }
  const renderer = (webglRenderer ?? '').trim();
  if (renderer) {
    if (/apple\s+(gpu|m[1-9])/i.test(renderer)) return 'mac-arm64';
    if (/\b(intel|amd|radeon|nvidia)\b/i.test(renderer)) return 'mac-intel';
  }
  return 'mac-unknown';
}

function getSystemTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.trim() ? tz.trim() : null;
  } catch {
    return null;
  }
}

function probeWebGLRenderer(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return null;
    try {
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = debugInfo
        ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
      return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    } finally {
      // Why: release the ephemeral probe context immediately so repeated checks never exhaust browser WebGL slots.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    return null;
  }
}

interface BaseEnvironment {
  readonly kind: 'windows' | 'mac' | 'android-full' | 'android-foss' | 'harmony-next' | 'ios' | 'other';
  readonly androidFossReason: AndroidFossReason | null;
  readonly detectedOemFont: string | null;
  readonly inAppBrowser: InAppBrowserKind;
}

function resolveBaseEnvironment(
  ua: string,
  platform: string,
  uaDataPlatform: string,
  maxTouchPoints: number,
  languages: readonly string[],
  language: string,
  timeZone: string | null,
  probeOemFont: () => string | null,
): BaseEnvironment {
  const inAppBrowser = detectInAppBrowser(ua);
  const platformHint = (uaDataPlatform || platform || ua).toLowerCase();

  // Why: HarmonyOS 5+ (NEXT / OpenHarmony) dropped the AOSP runtime and cannot install `.apk` files,
  // whereas HarmonyOS 2-4 still include `Android` in UA and fall through to Android FOSS below.
  if ((/OpenHarmony/i.test(ua) || /harmony/i.test(uaDataPlatform)) && !/Android/i.test(ua)) {
    return { kind: 'harmony-next', androidFossReason: null, detectedOemFont: null, inAppBrowser };
  }

  // Why: iPadOS desktop-mode Safari reports `MacIntel` with multi-touch support (>1); route it to Cloud PWA.
  if (/iPhone|iPad|iPod/i.test(ua) || (platformHint.includes('mac') && maxTouchPoints > 1)) {
    return { kind: 'ios', androidFossReason: null, detectedOemFont: null, inAppBrowser };
  }

  if (/Android/i.test(ua) || uaDataPlatform.toLowerCase() === 'android') {
    const android = classifyAndroidVariant(ua, languages, language, timeZone, probeOemFont);
    return {
      kind: android.platform,
      androidFossReason: android.reason,
      detectedOemFont: android.detectedOemFont,
      inAppBrowser,
    };
  }

  if (platformHint.includes('mac')) {
    return { kind: 'mac', androidFossReason: null, detectedOemFont: null, inAppBrowser };
  }

  if (platformHint.includes('win')) {
    return { kind: 'windows', androidFossReason: null, detectedOemFont: null, inAppBrowser };
  }

  return { kind: 'other', androidFossReason: null, detectedOemFont: null, inAppBrowser };
}

/**
 * Synchronously detects visitor OS, Android APK recommendation (`full` vs `foss`),
 * HarmonyOS 5+ vs legacy HarmonyOS 4.x, iOS/iPadOS, and embedded in-app browsers.
 */
export function detectVisitorEnvironment(override?: PlatformDetectOverride): VisitorEnvironment {
  // Why: when `override` is supplied (unit tests / simulations), do not fall back to global `navigator`,
  // host timezone, or host canvas font probing so synthetic checks stay deterministic across runtimes.
  const nav = override
    ? undefined
    : typeof navigator !== 'undefined'
      ? (navigator as NavigatorWithUAData)
      : undefined;
  const ua = override ? (override.userAgent ?? '') : (nav?.userAgent ?? '');
  const platform = override ? (override.platform ?? '') : (nav?.platform ?? '');
  const uaDataPlatform = override
    ? (override.uaDataPlatform ?? '')
    : (nav?.userAgentData?.platform ?? '');
  const maxTouchPoints = override ? (override.maxTouchPoints ?? 0) : (nav?.maxTouchPoints ?? 0);
  const language = override ? (override.language ?? '') : (nav?.language ?? '');
  const languages = override
    ? (override.languages ?? (override.language !== undefined ? [override.language] : []))
    : (nav?.languages ?? []);
  const timeZone = override
    ? (override.timeZone ?? null)
    : getSystemTimeZone();
  const oemFontResolver = override
    ? () => matchChineseOemFontName(override.detectedFonts)
    : probeChineseOemFont;

  const base = resolveBaseEnvironment(
    ua,
    platform,
    uaDataPlatform,
    maxTouchPoints,
    languages,
    language,
    timeZone,
    oemFontResolver,
  );
  if (base.kind !== 'mac') {
    return {
      platform: base.kind,
      androidFossReason: base.androidFossReason,
      detectedOemFont: base.detectedOemFont,
      inAppBrowser: base.inAppBrowser,
    };
  }

  const renderer =
    override && 'webglRenderer' in override ? override.webglRenderer : probeWebGLRenderer();
  return {
    platform: classifyMacArch(null, renderer),
    androidFossReason: null,
    detectedOemFont: null,
    inAppBrowser: base.inAppBrowser,
  };
}

/**
 * Asynchronously refines macOS architecture via Chromium UA Client Hints (`architecture`),
 * falling back to WebGL renderer heuristics on Safari / Firefox or when UA-CH fails.
 */
export async function detectVisitorEnvironmentAsync(
  override?: PlatformDetectAsyncOverride,
): Promise<VisitorEnvironment> {
  const nav = override
    ? undefined
    : typeof navigator !== 'undefined'
      ? (navigator as NavigatorWithUAData)
      : undefined;
  const ua = override ? (override.userAgent ?? '') : (nav?.userAgent ?? '');
  const platform = override ? (override.platform ?? '') : (nav?.platform ?? '');
  const uaData = override ? override.uaData : nav?.userAgentData;
  const uaDataPlatform = uaData?.platform ?? '';
  const maxTouchPoints = override ? (override.maxTouchPoints ?? 0) : (nav?.maxTouchPoints ?? 0);
  const language = override ? (override.language ?? '') : (nav?.language ?? '');
  const languages = override
    ? (override.languages ?? (override.language !== undefined ? [override.language] : []))
    : (nav?.languages ?? []);
  const timeZone = override
    ? (override.timeZone ?? null)
    : getSystemTimeZone();
  const oemFontResolver = override
    ? () => matchChineseOemFontName(override.detectedFonts)
    : probeChineseOemFont;

  const base = resolveBaseEnvironment(
    ua,
    platform,
    uaDataPlatform,
    maxTouchPoints,
    languages,
    language,
    timeZone,
    oemFontResolver,
  );
  if (base.kind !== 'mac') {
    return {
      platform: base.kind,
      androidFossReason: base.androidFossReason,
      detectedOemFont: base.detectedOemFont,
      inAppBrowser: base.inAppBrowser,
    };
  }

  let architecture: string | null = null;
  if (typeof uaData?.getHighEntropyValues === 'function') {
    try {
      const entropy = await uaData.getHighEntropyValues(['architecture']);
      if (typeof entropy?.architecture === 'string' && entropy.architecture.trim()) {
        architecture = entropy.architecture.trim();
      }
    } catch {
      // Permission-restricted or unsupported browsers fall back to WebGL renderer detection below.
    }
  }

  const fromArch = classifyMacArch(architecture, null);
  if (fromArch !== 'mac-unknown') {
    return {
      platform: fromArch,
      androidFossReason: null,
      detectedOemFont: null,
      inAppBrowser: base.inAppBrowser,
    };
  }

  const renderer =
    override && 'webglRenderer' in override ? override.webglRenderer : probeWebGLRenderer();
  return {
    platform: classifyMacArch(null, renderer),
    androidFossReason: null,
    detectedOemFont: null,
    inAppBrowser: base.inAppBrowser,
  };
}

export function detectVisitorPlatform(override?: PlatformDetectOverride): VisitorPlatform {
  return detectVisitorEnvironment(override).platform;
}

export async function detectVisitorPlatformAsync(
  override?: PlatformDetectAsyncOverride,
): Promise<VisitorPlatform> {
  return (await detectVisitorEnvironmentAsync(override)).platform;
}
