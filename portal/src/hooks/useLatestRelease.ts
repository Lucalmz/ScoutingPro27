import { useEffect, useState } from 'react';
import { VERIFIED_PORTAL_LINKS } from '@/data/portalContent';
import type { PortalLocale } from '@/types/portal';

const GITHUB_LATEST_API = 'https://api.github.com/repos/Lucalmz/ScoutingPro27/releases/latest';
const ALLOWED_RELEASE_URL_PREFIX = 'https://github.com/Lucalmz/ScoutingPro27/releases/';
const ALLOWED_DOWNLOAD_PREFIX = 'https://github.com/Lucalmz/ScoutingPro27/releases/download/';
const SESSION_CACHE_KEY = 'sp27_latest_release_v1';
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 6000;

export interface ReleaseAssetInfo {
  readonly name: string;
  readonly url: string;
  readonly size: number;
}

export interface LatestReleaseAssets {
  readonly windows: ReleaseAssetInfo | null;
  readonly macArm64: ReleaseAssetInfo | null;
  readonly userGuideEn: ReleaseAssetInfo | null;
  readonly userGuideZh: ReleaseAssetInfo | null;
}

export interface LatestReleaseData {
  readonly tagName: string;
  readonly version: string;
  readonly publishedAt: string | null;
  readonly releaseUrl: string;
  readonly stale?: boolean;
  readonly assets: LatestReleaseAssets;
}

export type VisitorPlatform = 'windows' | 'mac-arm64' | 'mac-intel' | 'mac-unknown' | 'other';

export interface LatestReleaseState {
  readonly status: 'loading' | 'ready' | 'fallback';
  readonly release: LatestReleaseData | null;
  readonly platform: VisitorPlatform;
}

interface NavigatorWithUAData extends Navigator {
  readonly userAgentData?: {
    readonly platform?: string;
    readonly getHighEntropyValues?: (
      hints: string[],
    ) => Promise<{ readonly architecture?: string; readonly platform?: string }>;
  };
}

interface CachedReleaseEntry {
  readonly fetchedAt: number;
  readonly data: LatestReleaseData;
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

function resolvePlatformHint(
  ua: string,
  platform: string,
  uaDataPlatform: string,
  maxTouchPoints: number,
): 'windows' | 'mac' | 'other' {
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return 'other';
  const platformHint = (uaDataPlatform || platform || ua).toLowerCase();
  // Why: iPadOS desktop-mode Safari reports `MacIntel` with multi-touch support (>1); exclude it from Mac desktop CTAs.
  if (platformHint.includes('mac')) {
    return maxTouchPoints > 1 ? 'other' : 'mac';
  }
  if (platformHint.includes('win')) return 'windows';
  return 'other';
}

/**
 * Synchronously detects desktop OS (and macOS architecture via WebGL heuristic when available).
 * Explicitly excludes mobile browsers (iOS/iPadOS/Android) so phone/tablet visitors are never
 * offered a desktop `.dmg` installer as their primary CTA.
 */
export function detectVisitorPlatform(override?: {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly uaDataPlatform?: string;
  readonly maxTouchPoints?: number;
  readonly webglRenderer?: string | null;
}): VisitorPlatform {
  if (!override && typeof navigator === 'undefined') return 'other';
  const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithUAData) : undefined;
  const ua = override?.userAgent ?? nav?.userAgent ?? '';
  const platform = override?.platform ?? nav?.platform ?? '';
  const uaDataPlatform = override?.uaDataPlatform ?? nav?.userAgentData?.platform ?? '';
  const maxTouchPoints = override?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;

  const base = resolvePlatformHint(ua, platform, uaDataPlatform, maxTouchPoints);
  if (base !== 'mac') return base;

  const renderer =
    override && 'webglRenderer' in override ? override.webglRenderer : probeWebGLRenderer();
  return classifyMacArch(null, renderer);
}

/**
 * Asynchronously refines macOS architecture via Chromium UA Client Hints (`architecture`),
 * falling back to WebGL renderer heuristics on Safari / Firefox or when UA-CH fails.
 */
export async function detectVisitorPlatformAsync(override?: {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly uaData?: NavigatorWithUAData['userAgentData'];
  readonly maxTouchPoints?: number;
  readonly webglRenderer?: string | null;
}): Promise<VisitorPlatform> {
  if (!override && typeof navigator === 'undefined') return 'other';
  const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithUAData) : undefined;
  const ua = override?.userAgent ?? nav?.userAgent ?? '';
  const platform = override?.platform ?? nav?.platform ?? '';
  const uaData = override && 'uaData' in override ? override.uaData : nav?.userAgentData;
  const uaDataPlatform = uaData?.platform ?? '';
  const maxTouchPoints = override?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;

  const base = resolvePlatformHint(ua, platform, uaDataPlatform, maxTouchPoints);
  if (base !== 'mac') return base;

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
  if (fromArch !== 'mac-unknown') return fromArch;

  const renderer =
    override && 'webglRenderer' in override ? override.webglRenderer : probeWebGLRenderer();
  return classifyMacArch(null, renderer);
}

export function formatReleaseSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${Math.round(mb)} MB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatReleaseDate(iso: string | null, locale: PortalLocale): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const day = String(parsed.getUTCDate()).padStart(2, '0');
  return locale === 'zh' ? `${year}-${month}-${day}` : `${year}-${month}-${day}`;
}

function validateAsset(raw: unknown): ReleaseAssetInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const asset = raw as Record<string, unknown>;
  if (
    typeof asset.name !== 'string' ||
    asset.name.length === 0 ||
    typeof asset.url !== 'string' ||
    !asset.url.startsWith(ALLOWED_DOWNLOAD_PREFIX)
  ) {
    return null;
  }
  const size = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
    ? asset.size
    : 0;
  return { name: asset.name, url: asset.url, size };
}

function validateWorkerPayload(raw: unknown): LatestReleaseData | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const tagName = typeof data.tagName === 'string' ? data.tagName.trim() : '';
  const version = typeof data.version === 'string' ? data.version.trim() : '';
  if (!tagName || !version || !data.assets || typeof data.assets !== 'object') {
    return null;
  }

  const assets = data.assets as Record<string, unknown>;
  const releaseUrl =
    typeof data.releaseUrl === 'string' && data.releaseUrl.startsWith(ALLOWED_RELEASE_URL_PREFIX)
      ? data.releaseUrl
      : VERIFIED_PORTAL_LINKS.githubLatestRelease;

  return {
    tagName,
    version,
    publishedAt: typeof data.publishedAt === 'string' && data.publishedAt.trim() ? data.publishedAt : null,
    releaseUrl,
    stale: data.stale === true,
    assets: {
      windows: validateAsset(assets.windows),
      macArm64: validateAsset(assets.macArm64),
      userGuideEn: validateAsset(assets.userGuideEn),
      userGuideZh: validateAsset(assets.userGuideZh),
    },
  };
}

function parseGithubApiFallback(raw: unknown): LatestReleaseData | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const tagName = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
  if (!tagName) return null;

  const rawAssets = Array.isArray(data.assets) ? data.assets : [];
  const validAssets: ReleaseAssetInfo[] = [];
  for (const item of rawAssets) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const normalized = validateAsset({
      name: entry.name,
      url: entry.browser_download_url,
      size: entry.size,
    });
    if (normalized) validAssets.push(normalized);
  }

  const pick = (predicate: (a: ReleaseAssetInfo) => boolean): ReleaseAssetInfo | null =>
    validAssets.find(predicate) ?? null;

  const releaseUrl =
    typeof data.html_url === 'string' && data.html_url.startsWith(ALLOWED_RELEASE_URL_PREFIX)
      ? data.html_url
      : VERIFIED_PORTAL_LINKS.githubLatestRelease;

  return {
    tagName,
    version: tagName.replace(/^v/i, ''),
    publishedAt: typeof data.published_at === 'string' && data.published_at.trim() ? data.published_at : null,
    releaseUrl,
    stale: false,
    assets: {
      windows:
        pick((a) => /\.msi$/i.test(a.name) && /windows/i.test(a.name)) ??
        pick((a) => /\.msi$/i.test(a.name)),
      macArm64:
        pick((a) => /\.dmg$/i.test(a.name) && /(mac|arm64)/i.test(a.name)) ??
        pick((a) => /\.dmg$/i.test(a.name)),
      userGuideEn: pick((a) => /userguide.*en\.pdf$/i.test(a.name)),
      userGuideZh: pick((a) => /userguide.*zh\.pdf$/i.test(a.name)),
    },
  };
}

function readSessionCache(): LatestReleaseData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedReleaseEntry>;
    if (typeof parsed.fetchedAt !== 'number' || Date.now() - parsed.fetchedAt >= CLIENT_CACHE_TTL_MS) {
      return null;
    }
    return validateWorkerPayload(parsed.data);
  } catch {
    return null;
  }
}

function writeSessionCache(data: LatestReleaseData): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: CachedReleaseEntry = { fetchedAt: Date.now(), data };
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string>): Promise<unknown> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new Error('Non-JSON response');
    }
    return await res.json();
  } finally {
    window.clearTimeout(timeoutId);
  }
}

// Module-level shared state ensures Hero, Quickstart, and Footer trigger a single network request
// and share a single UA-CH / WebGL platform detection pass.
let sharedState: { status: 'loading' | 'ready' | 'fallback'; release: LatestReleaseData | null } | null =
  null;
let sharedPlatform: VisitorPlatform | null = null;
let inFlightPromise: Promise<void> | null = null;
let platformInFlightPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();
const platformListeners = new Set<(next: VisitorPlatform) => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function notifyPlatformListeners(next: VisitorPlatform): void {
  for (const listener of platformListeners) {
    listener(next);
  }
}

async function resolvePlatformOnce(): Promise<void> {
  if (platformInFlightPromise) return platformInFlightPromise;
  platformInFlightPromise = (async () => {
    const refined = await detectVisitorPlatformAsync();
    if (sharedPlatform !== refined) {
      sharedPlatform = refined;
      notifyPlatformListeners(refined);
    }
  })().finally(() => {
    platformInFlightPromise = null;
  });
  return platformInFlightPromise;
}

async function loadLatestReleaseOnce(): Promise<void> {
  if (inFlightPromise) return inFlightPromise;

  const cached = readSessionCache();
  if (cached) {
    sharedState = { status: 'ready', release: cached };
    notifyListeners();
    return;
  }

  inFlightPromise = (async () => {
    try {
      const workerRaw = await fetchJsonWithTimeout('/api/latest-release', {
        Accept: 'application/json',
      });
      const workerData = validateWorkerPayload(workerRaw);
      if (workerData) {
        writeSessionCache(workerData);
        sharedState = { status: 'ready', release: workerData };
        return;
      }
    } catch {
      // Fall through to direct GitHub API once (e.g. static `vite preview` or temporary edge 503).
    }

    try {
      const ghRaw = await fetchJsonWithTimeout(GITHUB_LATEST_API, {
        Accept: 'application/vnd.github+json',
      });
      const ghData = parseGithubApiFallback(ghRaw);
      if (ghData) {
        writeSessionCache(ghData);
        sharedState = { status: 'ready', release: ghData };
        return;
      }
    } catch {
      // Leave release null so callers cleanly fall back to GitHub Releases without faking a version.
    }

    sharedState = { status: 'fallback', release: null };
  })().finally(() => {
    inFlightPromise = null;
    notifyListeners();
  });

  return inFlightPromise;
}

export function useLatestRelease(): LatestReleaseState {
  const [platform, setPlatform] = useState<VisitorPlatform>(() => {
    if (sharedPlatform !== null) return sharedPlatform;
    const initial = detectVisitorPlatform();
    sharedPlatform = initial;
    return initial;
  });
  const [state, setState] = useState<{
    status: 'loading' | 'ready' | 'fallback';
    release: LatestReleaseData | null;
  }>(() => {
    if (sharedState) return sharedState;
    const cached = readSessionCache();
    if (cached) {
      sharedState = { status: 'ready', release: cached };
      return sharedState;
    }
    return { status: 'loading', release: null };
  });

  useEffect(() => {
    const sync = () => {
      if (sharedState) {
        setState(sharedState);
      }
    };
    const syncPlatform = (next: VisitorPlatform) => {
      setPlatform(next);
    };
    listeners.add(sync);
    platformListeners.add(syncPlatform);

    if (sharedState?.status === 'ready') {
      sync();
    } else if (!sharedState || sharedState.status === 'loading') {
      void loadLatestReleaseOnce();
    }
    if (sharedPlatform === 'mac-unknown' || (sharedPlatform && sharedPlatform.startsWith('mac-'))) {
      void resolvePlatformOnce();
    }

    return () => {
      listeners.delete(sync);
      platformListeners.delete(syncPlatform);
    };
  }, []);

  return {
    status: state.status,
    release: state.release,
    platform,
  };
}
