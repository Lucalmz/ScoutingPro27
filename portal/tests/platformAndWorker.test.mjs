import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectInAppBrowser,
  detectVisitorEnvironment,
  detectVisitorEnvironmentAsync,
  detectVisitorPlatform,
  detectVisitorPlatformAsync,
  isAndroidPlatform,
  isMobilePlatform,
  isSimplifiedChineseMainlandLocale,
  matchChineseOemFontName,
  probeChineseOemFontWithMeasurer,
} from '../src/utils/platformDetection.ts';
import worker, {
  FALLBACK_RELEASES_URL,
  parseGithubRelease,
  parseNormalizedRelease,
  resetMemoryCacheForTest,
} from '../cloudflare/_worker.js';

const DOWNLOAD_BASE = 'https://github.com/Lucalmz/ScoutingPro27/releases/download/v2.0.0/';

describe('platformDetection', () => {
  it('detects Windows and macOS architectures (sync WebGL + async UA-CH)', async () => {
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        platform: 'Win32',
      }),
      'windows',
    );
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
        platform: 'MacIntel',
        webglRenderer: 'Apple M3 Pro',
      }),
      'mac-arm64',
    );
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
        platform: 'MacIntel',
        webglRenderer: 'Intel(R) Iris(TM) Plus Graphics 655',
      }),
      'mac-intel',
    );
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
        platform: 'MacIntel',
        webglRenderer: null,
      }),
      'mac-unknown',
    );
    assert.equal(
      await detectVisitorPlatformAsync({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
        platform: 'MacIntel',
        uaData: {
          platform: 'macOS',
          getHighEntropyValues: async () => ({ architecture: 'arm' }),
        },
        webglRenderer: null,
      }),
      'mac-arm64',
    );
    const env = await detectVisitorEnvironmentAsync({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)',
      platform: 'MacIntel',
      uaData: {
        platform: 'macOS',
        getHighEntropyValues: async () => ({ architecture: 'x86' }),
      },
      webglRenderer: 'Apple M2',
    });
    assert.equal(env.platform, 'mac-intel');
    assert.equal(env.androidFossReason, null);
    assert.equal(env.inAppBrowser, null);
  });

  it('routes iPhone, iPad, and desktop-mode iPadOS Safari to ios (PWA)', () => {
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)',
        platform: 'iPhone',
      }),
      'ios',
    );
    assert.equal(
      detectVisitorPlatform({
        userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
        platform: 'iPad',
      }),
      'ios',
    );
    const ipadosDesktop = detectVisitorEnvironment({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    });
    assert.equal(ipadosDesktop.platform, 'ios');
    assert.equal(isMobilePlatform(ipadosDesktop.platform), true);
    assert.equal(isAndroidPlatform(ipadosDesktop.platform), false);
  });

  it('separates pure HarmonyOS 5+ (OpenHarmony) from legacy HarmonyOS 4.x / Huawei Android', () => {
    const harmonyNext = detectVisitorEnvironment({
      userAgent:
        'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0.0.300',
      language: 'zh-CN',
      timeZone: 'Asia/Shanghai',
    });
    assert.equal(harmonyNext.platform, 'harmony-next');
    assert.equal(harmonyNext.androidFossReason, null);
    assert.equal(isMobilePlatform(harmonyNext.platform), true);
    assert.equal(isAndroidPlatform(harmonyNext.platform), false);

    const harmony4 = detectVisitorEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 12; NOH-AN00 Build/HUAWEINOH-AN00; HarmonyOS 4.0) AppleWebKit/537.36 Mobile Safari/537.36',
      language: 'en-US',
      timeZone: 'America/Los_Angeles',
    });
    assert.equal(harmony4.platform, 'android-foss');
    assert.equal(harmony4.androidFossReason, 'huawei-legacy');
    assert.equal(isAndroidPlatform(harmony4.platform), true);

    const emuiHmscore = detectVisitorEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 10; ELS-AN00; HMSCore 6.13.0) AppleWebKit/537.36 Mobile Safari/537.36',
      language: 'en-US',
      timeZone: 'Europe/London',
    });
    assert.equal(emuiHmscore.platform, 'android-foss');
    assert.equal(emuiHmscore.androidFossReason, 'huawei-legacy');
  });

  it('classifies Android FOSS vs Full using primary system language and timezone', () => {
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-CN']), true);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-Hans']), true);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh_CN']), true);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh']), true);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-Hans-CN']), true);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-TW']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-HK']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-MO']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-SG']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-MY']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['zh-Hant-CN']), false);
    assert.equal(isSimplifiedChineseMainlandLocale(['en-US', 'zh-CN']), false);

    const genericAndroidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    for (const loc of ['zh-CN', 'zh-Hans', 'zh_CN', 'zh']) {
      const env = detectVisitorEnvironment({
        userAgent: genericAndroidUa,
        languages: [loc],
        timeZone: 'America/Los_Angeles',
      });
      assert.equal(env.platform, 'android-foss', `expected foss for locale ${loc}`);
      assert.equal(env.androidFossReason, 'zh-hans-locale');
    }

    for (const loc of ['zh-TW', 'zh-HK', 'zh-SG']) {
      const env = detectVisitorEnvironment({
        userAgent: genericAndroidUa,
        languages: [loc],
        timeZone: 'Asia/Taipei',
      });
      assert.equal(env.platform, 'android-full', `expected full for locale ${loc}`);
      assert.equal(env.androidFossReason, null);
    }

    const secondaryZh = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['en-US', 'zh-CN'],
      timeZone: 'America/Los_Angeles',
    });
    assert.equal(secondaryZh.platform, 'android-full');
    assert.equal(secondaryZh.androidFossReason, null);

    const cnTz = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['en-US'],
      timeZone: 'Asia/Shanghai',
    });
    assert.equal(cnTz.platform, 'android-foss');
    assert.equal(cnTz.androidFossReason, 'cn-timezone');

    // Timezone must take priority over Simplified Chinese system language.
    const tzOverLocale = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['zh-CN'],
      timeZone: 'Asia/Shanghai',
    });
    assert.equal(tzOverLocale.platform, 'android-foss');
    assert.equal(tzOverLocale.androidFossReason, 'cn-timezone');

    // Legacy Huawei UA must still win over Mainland China timezone.
    const huaweiOverTz = detectVisitorEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 12; NOH-AN00 Build/HUAWEINOH-AN00; HarmonyOS 4.0) AppleWebKit/537.36 Mobile Safari/537.36',
      languages: ['zh-CN'],
      timeZone: 'Asia/Shanghai',
    });
    assert.equal(huaweiOverTz.platform, 'android-foss');
    assert.equal(huaweiOverTz.androidFossReason, 'huawei-legacy');

    const intl = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['en-US'],
      timeZone: 'America/Los_Angeles',
    });
    assert.equal(intl.platform, 'android-full');
    assert.equal(intl.androidFossReason, null);
    assert.equal(intl.detectedOemFont, null);

    const linux = detectVisitorEnvironment({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      platform: 'Linux x86_64',
    });
    assert.equal(linux.platform, 'other');
    assert.equal(isMobilePlatform(linux.platform), false);
  });

  it('detects Chinese OEM system fonts via name matching and metric differentials with noise guard', () => {
    const genericAndroidUa =
      'Mozilla/5.0 (Linux; Android 14; Generic) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    for (const fontName of [
      'MiSans',
      'HarmonyOS Sans SC',
      'OPPO Sans',
      'vivo Sans',
      'HONOR Sans CN',
      'Flyme',
    ]) {
      const env = detectVisitorEnvironment({
        userAgent: genericAndroidUa,
        languages: ['en-US'],
        timeZone: 'America/Los_Angeles',
        detectedFonts: [fontName],
      });
      assert.equal(env.platform, 'android-foss', `expected foss for OEM font ${fontName}`);
      assert.equal(env.androidFossReason, 'cn-oem-font');
      assert.equal(env.detectedOemFont, fontName);
    }

    assert.equal(matchChineseOemFontName(['  misans  ']), 'MiSans');

    // Negative control: global Android/Pixel/OxygenOS fonts must not trigger FOSS.
    const globalFonts = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['en-US'],
      timeZone: 'America/Los_Angeles',
      detectedFonts: ['Roboto', 'Noto Sans CJK SC', 'OnePlus Sans'],
    });
    assert.equal(globalFonts.platform, 'android-full');
    assert.equal(globalFonts.androidFossReason, null);
    assert.equal(globalFonts.detectedOemFont, null);

    // Simplified Chinese locale must still win over OEM font.
    const localeOverFont = detectVisitorEnvironment({
      userAgent: genericAndroidUa,
      languages: ['zh-CN'],
      timeZone: 'America/Los_Angeles',
      detectedFonts: ['MiSans'],
    });
    assert.equal(localeOverFont.platform, 'android-foss');
    assert.equal(localeOverFont.androidFossReason, 'zh-hans-locale');
    assert.equal(localeOverFont.detectedOemFont, null);

    // Metric probe detects MiSans even when it equals the device's default `sans-serif` width,
    // because it still differs from `monospace` and `serif`.
    const detectedByMetrics = probeChineseOemFontWithMeasurer((fontCss) => {
      if (fontCss.includes('__sp27_nonexistent_font_9f3a__') || !fontCss.includes('"')) {
        if (fontCss.endsWith('monospace')) return { width: 900, ascent: 60, descent: 14 };
        if (fontCss.endsWith('serif')) return { width: 840, ascent: 58, descent: 15 };
        return { width: 812, ascent: 57, descent: 14 };
      }
      if (fontCss.includes('"MiSans"')) {
        return { width: 812, ascent: 57, descent: 14 };
      }
      if (fontCss.endsWith('monospace')) return { width: 900, ascent: 60, descent: 14 };
      if (fontCss.endsWith('serif')) return { width: 840, ascent: 58, descent: 15 };
      return { width: 812, ascent: 57, descent: 14 };
    });
    assert.equal(detectedByMetrics, 'MiSans');

    // All candidates falling back identically to baselines returns null.
    const noOemFont = probeChineseOemFontWithMeasurer((fontCss) => {
      if (fontCss.endsWith('monospace')) return { width: 900, ascent: 60, descent: 14 };
      if (fontCss.endsWith('serif')) return { width: 840, ascent: 58, descent: 15 };
      return { width: 810, ascent: 57, descent: 14 };
    });
    assert.equal(noOemFont, null);

    // Anti-fingerprinting canvas noise guard aborts when nonexistent sentinel diverges from baseline.
    const noisyProbe = probeChineseOemFontWithMeasurer((fontCss) => {
      if (fontCss.includes('__sp27_nonexistent_font_9f3a__')) {
        return { width: 900.25, ascent: 60, descent: 14 };
      }
      if (fontCss.includes('"MiSans"')) {
        return { width: 780, ascent: 55, descent: 12 };
      }
      if (fontCss.endsWith('monospace')) return { width: 900, ascent: 60, descent: 14 };
      if (fontCss.endsWith('serif')) return { width: 840, ascent: 58, descent: 15 };
      return { width: 810, ascent: 57, descent: 14 };
    });
    assert.equal(noisyProbe, null);
  });

  it('detects WeChat, QQ app WebView, and Weibo without false-matching standalone MQQBrowser', () => {
    assert.equal(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; MI 14) MicroMessenger/8.0.50 NetType/WIFI',
      ),
      'wechat',
    );
    assert.equal(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; Android 14; MI 14) V1_AND_SQ_9.0.15 QQ/9.0.15.16660 NetType/WIFI',
      ),
      'qq',
    );
    assert.equal(
      detectInAppBrowser(
        'Mozilla/5.0 (Linux; U; Android 14) MQQBrowser/15.0 Mobile Safari/537.36',
      ),
      null,
    );
    assert.equal(
      detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) Weibo (Xiaomi)'),
      'weibo',
    );
  });
});

describe('Cloudflare Pages _worker.js release parsing and routes', () => {
  const sampleGithubRelease = {
    tag_name: 'v2.0.0',
    published_at: '2026-12-27T08:00:00Z',
    html_url: 'https://github.com/Lucalmz/ScoutingPro27/releases/tag/v2.0.0',
    assets: [
      {
        name: 'ScoutingPro27-windows-2.0.0.msi',
        browser_download_url: `${DOWNLOAD_BASE}ScoutingPro27-windows-2.0.0.msi`,
        size: 120000000,
      },
      {
        name: 'ScoutingPro27-mac-arm64-2.0.0.dmg',
        browser_download_url: `${DOWNLOAD_BASE}ScoutingPro27-mac-arm64-2.0.0.dmg`,
        size: 130000000,
      },
      {
        name: 'ScoutingPro27-android-full-2.0.0.apk',
        browser_download_url: `${DOWNLOAD_BASE}ScoutingPro27-android-full-2.0.0.apk`,
        size: 24000000,
      },
      {
        name: 'ScoutingPro27-android-foss-2.0.0.apk',
        browser_download_url: `${DOWNLOAD_BASE}ScoutingPro27-android-foss-2.0.0.apk`,
        size: 18000000,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url: `${DOWNLOAD_BASE}SHA256SUMS.txt`,
        size: 512,
      },
      {
        name: 'ScoutingPro27-android-evil.apk',
        browser_download_url: 'https://evil.example.com/ScoutingPro27-android-evil.apk',
        size: 1234,
      },
    ],
  };

  it('parses full, foss, and sha256 assets while rejecting untrusted URLs', () => {
    const parsed = parseGithubRelease(sampleGithubRelease);
    assert.ok(parsed);
    assert.equal(parsed.assets.androidFull?.name, 'ScoutingPro27-android-full-2.0.0.apk');
    assert.equal(parsed.assets.androidFoss?.name, 'ScoutingPro27-android-foss-2.0.0.apk');
    assert.equal(parsed.assets.sha256Sums?.name, 'SHA256SUMS.txt');

    const fossOnly = parseGithubRelease({
      tag_name: 'v2.0.1',
      assets: [
        {
          name: 'ScoutingPro27-android-foss-2.0.1.apk',
          browser_download_url:
            'https://github.com/Lucalmz/ScoutingPro27/releases/download/v2.0.1/ScoutingPro27-android-foss-2.0.1.apk',
          size: 18000000,
        },
      ],
    });
    assert.ok(fossOnly);
    assert.equal(fossOnly.assets.androidFoss?.name, 'ScoutingPro27-android-foss-2.0.1.apk');
    assert.equal(fossOnly.assets.androidFull, null);

    const untrustedOnly = parseGithubRelease({
      tag_name: 'v2.0.2',
      assets: [
        {
          name: 'ScoutingPro27-android-full-2.0.2.apk',
          browser_download_url: 'https://evil.example.com/fake.apk',
          size: 1000,
        },
      ],
    });
    assert.ok(untrustedOnly);
    assert.equal(untrustedOnly.assets.androidFull, null);
  });

  it('parses both v2 normalized payloads and backward-compatible v1 payloads', () => {
    const parsedV2 = parseNormalizedRelease({
      tagName: 'v2.0.0',
      version: '2.0.0',
      publishedAt: '2026-12-27T08:00:00Z',
      releaseUrl: 'https://github.com/Lucalmz/ScoutingPro27/releases/tag/v2.0.0',
      assets: {
        windows: null,
        macArm64: null,
        androidFull: {
          name: 'ScoutingPro27-android-full-2.0.0.apk',
          url: `${DOWNLOAD_BASE}ScoutingPro27-android-full-2.0.0.apk`,
          size: 24000000,
        },
        androidFoss: {
          name: 'ScoutingPro27-android-foss-2.0.0.apk',
          url: `${DOWNLOAD_BASE}ScoutingPro27-android-foss-2.0.0.apk`,
          size: 18000000,
        },
        sha256Sums: {
          name: 'SHA256SUMS.txt',
          url: `${DOWNLOAD_BASE}SHA256SUMS.txt`,
          size: 512,
        },
        userGuideEn: null,
        userGuideZh: null,
      },
    });
    assert.ok(parsedV2);
    assert.equal(parsedV2.assets.androidFull?.name, 'ScoutingPro27-android-full-2.0.0.apk');
    assert.equal(parsedV2.assets.androidFoss?.name, 'ScoutingPro27-android-foss-2.0.0.apk');
    assert.equal(parsedV2.assets.sha256Sums?.name, 'SHA256SUMS.txt');

    const parsedV1 = parseNormalizedRelease({
      tagName: 'v1.3.4',
      version: '1.3.4',
      publishedAt: '2026-12-20T00:00:00Z',
      releaseUrl: 'https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.3.4',
      assets: {
        windows: null,
        macArm64: null,
        userGuideEn: null,
        userGuideZh: null,
      },
    });
    assert.ok(parsedV1);
    assert.equal(parsedV1.assets.androidFull, null);
    assert.equal(parsedV1.assets.androidFoss, null);
    assert.equal(parsedV1.assets.sha256Sums, null);
  });

  it('serves /api/latest-release and /api/download/* routes with safe fallbacks', async () => {
    const originalFetch = globalThis.fetch;
    try {
      resetMemoryCacheForTest();
      globalThis.fetch = async () =>
        new Response(JSON.stringify(sampleGithubRelease), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      const latestRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/latest-release'),
        {},
        {},
      );
      assert.equal(latestRes.status, 200);
      const latestBody = await latestRes.json();
      assert.equal(latestBody.assets.androidFull.name, 'ScoutingPro27-android-full-2.0.0.apk');
      assert.equal(latestBody.assets.androidFoss.name, 'ScoutingPro27-android-foss-2.0.0.apk');
      assert.equal(latestBody.assets.sha256Sums.name, 'SHA256SUMS.txt');
      assert.equal(latestRes.headers.get('X-SP27-Visitor-Country'), null);

      const fullRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/android-full'),
        {},
        {},
      );
      assert.equal(fullRes.status, 302);
      assert.equal(
        fullRes.headers.get('Location'),
        `${DOWNLOAD_BASE}ScoutingPro27-android-full-2.0.0.apk`,
      );

      const aliasRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/android'),
        {},
        {},
      );
      assert.equal(aliasRes.status, 302);
      assert.equal(
        aliasRes.headers.get('Location'),
        `${DOWNLOAD_BASE}ScoutingPro27-android-full-2.0.0.apk`,
      );

      const fossRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/android-foss'),
        {},
        {},
      );
      assert.equal(fossRes.status, 302);
      assert.equal(
        fossRes.headers.get('Location'),
        `${DOWNLOAD_BASE}ScoutingPro27-android-foss-2.0.0.apk`,
      );

      const shaRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/sha256'),
        {},
        {},
      );
      assert.equal(shaRes.status, 302);
      assert.equal(shaRes.headers.get('Location'), `${DOWNLOAD_BASE}SHA256SUMS.txt`);

      const unknownRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/not-a-target'),
        {},
        {},
      );
      assert.equal(unknownRes.status, 404);

      resetMemoryCacheForTest();
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v1.3.4',
            assets: [
              {
                name: 'ScoutingPro27-windows-1.3.4.msi',
                browser_download_url:
                  'https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.3.4/ScoutingPro27-windows-1.3.4.msi',
                size: 100000000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );

      const missingApkRes = await worker.fetch(
        new Request('https://scoutingpro27.pages.dev/api/download/android-foss'),
        {},
        {},
      );
      assert.equal(missingApkRes.status, 302);
      assert.equal(missingApkRes.headers.get('Location'), FALLBACK_RELEASES_URL);
      assert.equal(missingApkRes.headers.get('Cache-Control'), 'no-store');
    } finally {
      globalThis.fetch = originalFetch;
      resetMemoryCacheForTest();
    }
  });
});
