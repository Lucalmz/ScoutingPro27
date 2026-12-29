/**
 * Cloudflare Pages Advanced Mode Worker (`_worker.js`).
 *
 * Why this exists:
 * - Proxies GitHub's latest Release API behind Cloudflare's edge cache so shared
 *   competition Wi-Fi / NAT networks never hit GitHub's 60 req/hr anonymous limit.
 * - Provides stable `/api/download/<target>` redirect endpoints decoupled from
 *   versioned installer filenames (`ScoutingPro27-<os>-<ver>.<ext>`).
 * - Paired with `_routes.json`, static assets stay on Cloudflare's free CDN and
 *   never invoke this Worker.
 */

export const REPO_OWNER = 'Lucalmz';
export const REPO_NAME = 'ScoutingPro27';
export const GITHUB_LATEST_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
export const FALLBACK_RELEASES_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
export const ALLOWED_RELEASE_URL_PREFIX = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/`;
export const ALLOWED_DOWNLOAD_PREFIX = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/`;

// Why: bumped to v2 so stale v1 edge-cache entries lacking Android APK / SHA256SUMS fields never mask new assets.
const CACHE_KEY_URL = 'https://sp27-release-cache.internal/v2/latest-release';
const FRESH_TTL_MS = 5 * 60 * 1000;
const STALE_TTL_MS = 24 * 60 * 60 * 1000;
// Why: we intentionally do NOT vary or inject per-visitor headers (such as `request.cf.country`) onto the
// publicly cached `/api/latest-release` response, preventing PoP cache poisoning across visitors.
const EDGE_CACHE_CONTROL = 'public, max-age=300, s-maxage=300, stale-while-revalidate=3600';
const STALE_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';

/** @type {{ payload: ReturnType<typeof parseGithubRelease>, fetchedAt: number } | null} */
let memoryCache = null;

/**
 * Clears the in-isolate cache (used by automated verification tests to assert cold-error behavior).
 */
export function resetMemoryCacheForTest() {
  memoryCache = null;
}

/**
 * Matches a validated GitHub release asset object.
 *
 * @param {Array<{ name: string, browser_download_url: string, size?: number }>} assets
 * @param {(asset: { name: string, browser_download_url: string, size?: number }) => boolean} predicate
 */
function pickAsset(assets, predicate) {
  const matched = assets.find(predicate);
  if (!matched) return null;
  const rawSize = typeof matched.size === 'number' && Number.isFinite(matched.size) && matched.size >= 0
    ? matched.size
    : 0;
  return {
    name: matched.name,
    url: matched.browser_download_url,
    size: rawSize,
  };
}

/**
 * Validates a single normalized release asset stored in Edge Cache.
 *
 * @param {unknown} raw
 * @returns {{ name: string, url: string, size: number } | null}
 */
function validateNormalizedAsset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const asset = /** @type {Record<string, unknown>} */ (raw);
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
  return {
    name: asset.name,
    url: asset.url,
    size,
  };
}

/**
 * Validates the normalized camelCase release payload stored in Cloudflare Edge Cache
 * (`tagName`, `version`, `publishedAt`, `releaseUrl`,
 * `assets.{windows,macArm64,androidFull,androidFoss,sha256Sums,userGuideEn,userGuideZh}`).
 *
 * @param {unknown} raw
 */
export function parseNormalizedRelease(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const data = /** @type {Record<string, unknown>} */ (raw);
  const tagName = typeof data.tagName === 'string' ? data.tagName.trim() : '';
  const version = typeof data.version === 'string' ? data.version.trim() : '';
  if (!tagName || !version || !data.assets || typeof data.assets !== 'object') {
    return null;
  }

  const publishedAt =
    typeof data.publishedAt === 'string' && data.publishedAt.trim()
      ? data.publishedAt.trim()
      : null;
  const releaseUrl =
    typeof data.releaseUrl === 'string' && data.releaseUrl.startsWith(ALLOWED_RELEASE_URL_PREFIX)
      ? data.releaseUrl
      : FALLBACK_RELEASES_URL;

  const assets = /** @type {Record<string, unknown>} */ (data.assets);
  return {
    tagName,
    version,
    publishedAt,
    releaseUrl,
    assets: {
      windows: validateNormalizedAsset(assets.windows),
      macArm64: validateNormalizedAsset(assets.macArm64),
      androidFull: validateNormalizedAsset(assets.androidFull),
      androidFoss: validateNormalizedAsset(assets.androidFoss),
      sha256Sums: validateNormalizedAsset(assets.sha256Sums),
      userGuideEn: validateNormalizedAsset(assets.userGuideEn),
      userGuideZh: validateNormalizedAsset(assets.userGuideZh),
    },
  };
}

/**
 * Normalizes a GitHub Release API payload and enforces official repository download URLs.
 *
 * @param {unknown} raw
 */
export function parseGithubRelease(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const data = /** @type {Record<string, unknown>} */ (raw);
  const tagName = typeof data.tag_name === 'string' ? data.tag_name.trim() : '';
  if (!tagName) return null;

  const version = tagName.replace(/^v/i, '');
  const publishedAt =
    typeof data.published_at === 'string' && data.published_at.trim()
      ? data.published_at.trim()
      : null;
  const releaseUrl =
    typeof data.html_url === 'string' && data.html_url.startsWith(ALLOWED_RELEASE_URL_PREFIX)
      ? data.html_url
      : FALLBACK_RELEASES_URL;

  const rawAssets = Array.isArray(data.assets) ? data.assets : [];
  const validAssets = rawAssets.filter(
    /** @returns {item is { name: string, browser_download_url: string, size?: number }} */
    (item) => {
      if (!item || typeof item !== 'object') return false;
      const asset = /** @type {Record<string, unknown>} */ (item);
      return (
        typeof asset.name === 'string' &&
        asset.name.length > 0 &&
        typeof asset.browser_download_url === 'string' &&
        asset.browser_download_url.startsWith(ALLOWED_DOWNLOAD_PREFIX)
      );
    },
  );

  const windows =
    pickAsset(validAssets, (a) => /\.msi$/i.test(a.name) && /windows/i.test(a.name)) ??
    pickAsset(validAssets, (a) => /\.msi$/i.test(a.name));

  const macArm64 =
    pickAsset(validAssets, (a) => /\.dmg$/i.test(a.name) && /(mac|arm64)/i.test(a.name)) ??
    pickAsset(validAssets, (a) => /\.dmg$/i.test(a.name));

  // Why: exclude `foss` from the fallback matcher so a FOSS-only release is never misclassified as `androidFull`.
  const androidFull =
    pickAsset(validAssets, (a) => /\.apk$/i.test(a.name) && /full/i.test(a.name)) ??
    pickAsset(validAssets, (a) => /\.apk$/i.test(a.name) && !/foss/i.test(a.name));

  const androidFoss = pickAsset(validAssets, (a) => /\.apk$/i.test(a.name) && /foss/i.test(a.name));
  const sha256Sums = pickAsset(validAssets, (a) => /^sha256sums(\.txt)?$/i.test(a.name));

  const userGuideEn = pickAsset(validAssets, (a) => /userguide.*en\.pdf$/i.test(a.name));
  const userGuideZh = pickAsset(validAssets, (a) => /userguide.*zh\.pdf$/i.test(a.name));

  return {
    tagName,
    version,
    publishedAt,
    releaseUrl,
    assets: {
      windows,
      macArm64,
      androidFull,
      androidFoss,
      sha256Sums,
      userGuideEn,
      userGuideZh,
    },
  };
}

function getEdgeCache() {
  // Guarded so importing this module under Node / Vite dev middleware does not throw.
  if (typeof caches !== 'undefined' && caches && 'default' in caches && caches.default) {
    return caches.default;
  }
  return null;
}

/**
 * Resolves the latest release via 3 layers: isolate memory -> Cloudflare edge cache -> GitHub API.
 * Falls back to stale isolate data (up to 24h) if GitHub is temporarily unreachable or rate-limited.
 *
 * @param {{ GITHUB_TOKEN?: string } | undefined} env
 * @param {{ waitUntil?: (promise: Promise<unknown>) => void } | undefined} ctx
 * @param {typeof fetch} [fetchImpl]
 */
export async function resolveLatestRelease(env, ctx, fetchImpl = fetch) {
  const now = Date.now();

  if (memoryCache && now - memoryCache.fetchedAt < FRESH_TTL_MS && memoryCache.payload) {
    return {
      payload: { ...memoryCache.payload, stale: false },
      cacheStatus: 'hit-memory',
    };
  }

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(CACHE_KEY_URL, { method: 'GET' });

  if (edgeCache) {
    try {
      const cachedResp = await edgeCache.match(cacheKey);
      if (cachedResp && cachedResp.ok) {
        // Why: Edge Cache stores our normalized camelCase payload (`tagName`), not raw GitHub snake_case (`tag_name`).
        // Parsing with `parseNormalizedRelease` restores cross-isolate Edge Cache hits and stale-edge fallback while
        // still rejecting tampered URLs and tolerating raw GitHub payloads defensively.
        const cachedJson = await cachedResp.json();
        const parsedCached = parseNormalizedRelease(cachedJson) ?? parseGithubRelease(cachedJson);
        if (parsedCached) {
          // Use current time only if cached response lacks timestamp metadata so isolate TTL stays bounded.
          const cachedAtHeader = Number(cachedResp.headers.get('X-SP27-Fetched-At'));
          const fetchedAt = Number.isFinite(cachedAtHeader) && cachedAtHeader > 0 ? cachedAtHeader : now;
          if (now - fetchedAt < FRESH_TTL_MS) {
            memoryCache = { payload: parsedCached, fetchedAt };
            return {
              payload: { ...parsedCached, stale: false },
              cacheStatus: 'hit-edge',
            };
          }
          // Preserve older edge entry as stale fallback if the upcoming upstream refresh fails.
          if (!memoryCache || fetchedAt > memoryCache.fetchedAt) {
            memoryCache = { payload: parsedCached, fetchedAt };
          }
        }
      }
    } catch {
      // Edge cache lookup failures should degrade cleanly to upstream fetch.
    }
  }

  /** @type {Record<string, string>} */
  const headers = {
    'User-Agent': 'ScoutingPro27-Portal',
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = typeof env?.GITHUB_TOKEN === 'string' ? env.GITHUB_TOKEN.trim() : '';
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const upstream = await fetchImpl(GITHUB_LATEST_API, {
      headers,
      // `cf` is honored on Cloudflare Workers runtime and safely ignored by Node's fetch.
      // @ts-ignore - Workers-specific RequestInit extension
      cf: { cacheTtl: 300, cacheEverything: true },
    });

    if (!upstream.ok) {
      throw new Error(`GitHub API responded with HTTP ${upstream.status}`);
    }

    const parsed = parseGithubRelease(await upstream.json());
    if (!parsed) {
      throw new Error('GitHub release payload missing tag_name');
    }

    memoryCache = { payload: parsed, fetchedAt: now };

    if (edgeCache) {
      const storePayload = JSON.stringify(parsed);
      const cacheResponse = new Response(storePayload, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': EDGE_CACHE_CONTROL,
          'X-SP27-Fetched-At': String(now),
        },
      });
      const writePromise = edgeCache.put(cacheKey, cacheResponse).catch(() => {});
      if (typeof ctx?.waitUntil === 'function') {
        ctx.waitUntil(writePromise);
      } else {
        await writePromise;
      }
    }

    return {
      payload: { ...parsed, stale: false },
      cacheStatus: 'miss',
    };
  } catch {
    if (memoryCache && memoryCache.payload && now - memoryCache.fetchedAt < STALE_TTL_MS) {
      return {
        payload: { ...memoryCache.payload, stale: true },
        cacheStatus: 'stale-fallback',
      };
    }
    return {
      payload: null,
      cacheStatus: 'error',
    };
  }
}

/**
 * @param {string} target
 * @param {NonNullable<ReturnType<typeof parseGithubRelease>>['assets']} assets
 */
function pickTargetAsset(target, assets) {
  switch (target) {
    case 'windows':
      return { known: true, asset: assets.windows };
    case 'mac':
    case 'mac-arm64':
      return { known: true, asset: assets.macArm64 };
    case 'android':
    case 'android-full':
      return { known: true, asset: assets.androidFull };
    case 'android-foss':
      return { known: true, asset: assets.androidFoss };
    case 'sha256':
      return { known: true, asset: assets.sha256Sums };
    case 'guide-en':
      return { known: true, asset: assets.userGuideEn };
    case 'guide-zh':
      return { known: true, asset: assets.userGuideZh };
    default:
      return { known: false, asset: null };
  }
}

function isKnownDownloadTarget(target) {
  return (
    target === 'windows' ||
    target === 'mac' ||
    target === 'mac-arm64' ||
    target === 'android' ||
    target === 'android-full' ||
    target === 'android-foss' ||
    target === 'sha256' ||
    target === 'guide-en' ||
    target === 'guide-zh'
  );
}

/**
 * @param {Request} request
 * @param {{ GITHUB_TOKEN?: string, ASSETS?: { fetch: (req: Request) => Promise<Response> } } | undefined} env
 * @param {{ waitUntil?: (promise: Promise<unknown>) => void } | undefined} ctx
 */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/api/latest-release') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
          status: 405,
          headers: {
            Allow: 'GET, HEAD',
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      const result = await resolveLatestRelease(env, ctx);
      if (!result.payload) {
        const body =
          request.method === 'HEAD'
            ? null
            : JSON.stringify({
                error: 'upstream_unavailable',
                fallbackUrl: FALLBACK_RELEASES_URL,
              });
        return new Response(body, {
          status: 503,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Release-Cache': result.cacheStatus,
          },
        });
      }

      const body = request.method === 'HEAD' ? null : JSON.stringify(result.payload);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': result.payload.stale ? STALE_CACHE_CONTROL : EDGE_CACHE_CONTROL,
          'X-Release-Cache': result.cacheStatus,
        },
      });
    }

    if (pathname.startsWith('/api/download/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
          status: 405,
          headers: {
            Allow: 'GET, HEAD',
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      const target = pathname.slice('/api/download/'.length).replace(/\/+$/, '').toLowerCase();
      if (!isKnownDownloadTarget(target)) {
        const body =
          request.method === 'HEAD'
            ? null
            : JSON.stringify({ error: 'unknown_download_target' });
        return new Response(body, {
          status: 404,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      const result = await resolveLatestRelease(env, ctx);
      const resolved = result.payload ? pickTargetAsset(target, result.payload.assets) : null;
      const redirectUrl = resolved?.asset?.url ?? FALLBACK_RELEASES_URL;
      const isDirectAsset = Boolean(resolved?.asset?.url);

      return new Response(null, {
        status: 302,
        headers: {
          Location: redirectUrl,
          'Cache-Control': isDirectAsset ? 'public, max-age=300, s-maxage=300' : 'no-store',
          'X-Release-Cache': result.cacheStatus,
        },
      });
    }

    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not Found', { status: 404 });
  },
};
