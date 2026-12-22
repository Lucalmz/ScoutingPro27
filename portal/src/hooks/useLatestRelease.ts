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

export type VisitorPlatform = 'windows' | 'mac' | 'other';

export interface LatestReleaseState {
  readonly status: 'loading' | 'ready' | 'fallback';
  readonly release: LatestReleaseData | null;
  readonly platform: VisitorPlatform;
}

interface NavigatorWithUAData extends Navigator {
  readonly userAgentData?: {
    readonly platform?: string;
  };
}

interface CachedReleaseEntry {
  readonly fetchedAt: number;
  readonly data: LatestReleaseData;
}

/**
 * Detects desktop OS while explicitly excluding mobile browsers (iOS/iPadOS/Android)
 * so phone visitors are never offered a desktop `.dmg` installer as their primary CTA.
 */
export function detectVisitorPlatform(): VisitorPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const nav = navigator as NavigatorWithUAData;
  const ua = nav.userAgent ?? '';
  if (/iPhone|iPad|iPod|Android/i.test(ua)) return 'other';

  const platformHint = (nav.userAgentData?.platform ?? nav.platform ?? ua).toLowerCase();
  if (platformHint.includes('mac')) return 'mac';
  if (platformHint.includes('win')) return 'windows';
  return 'other';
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

// Module-level shared state ensures Hero, Quickstart, and Footer trigger a single network request.
let sharedState: { status: 'loading' | 'ready' | 'fallback'; release: LatestReleaseData | null } | null =
  null;
let inFlightPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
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
  const [platform] = useState<VisitorPlatform>(detectVisitorPlatform);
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
    listeners.add(sync);

    if (sharedState?.status === 'ready') {
      sync();
    } else if (!sharedState || sharedState.status === 'loading') {
      void loadLatestReleaseOnce();
    }

    return () => {
      listeners.delete(sync);
    };
  }, []);

  return {
    status: state.status,
    release: state.release,
    platform,
  };
}
