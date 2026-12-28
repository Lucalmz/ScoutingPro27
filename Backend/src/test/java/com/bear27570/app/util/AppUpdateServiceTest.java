package com.bear27570.app.util;

import com.google.gson.JsonArray;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

class AppUpdateServiceTest {

    @Test
    void testCompareSemverHandlesNumericPrereleaseAndBuildMetadata() {
        assertThat(AppUpdateService.compareSemver("1.3.4", "1.3.10")).isNegative();
        assertThat(AppUpdateService.compareSemver("v1.4.0", "1.3.4")).isPositive();
        assertThat(AppUpdateService.compareSemver("1.4.0", "1.4.0-rc.1")).isPositive();
        assertThat(AppUpdateService.compareSemver("1.4.0-beta.2", "1.4.0-alpha.1")).isPositive();
        assertThat(AppUpdateService.compareSemver("1.4.0-alpha.1", "1.4.0-alpha.beta")).isNegative();
        assertThat(AppUpdateService.compareSemver("1.4.0-beta.2", "1.4.0-beta.11")).isNegative();
        assertThat(AppUpdateService.compareSemver("v1.3.4+build.99", "1.3.4")).isZero();
        assertThat(AppUpdateService.compareSemver("1.4", "1.4.0")).isZero();
    }

    @Test
    void testAllowlistRejectsArbitraryOrNonHttpsUrls() {
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://github.com/Lucalmz/ScoutingPro27/releases/latest")).isTrue();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0")).isTrue();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi")).isTrue();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://objects.githubusercontent.com/github-production-release-asset/123/installer.msi")).isTrue();

        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "http://github.com/Lucalmz/ScoutingPro27/releases/latest")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://evil.com/Lucalmz/ScoutingPro27/releases/latest")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://github.com/other/ScoutingPro27/releases/latest")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://user:pass@github.com/Lucalmz/ScoutingPro27/releases/latest")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl("javascript:alert(1)")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl("file:///C:/Windows/System32/cmd.exe")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl("")).isFalse();
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(null)).isFalse();
    }

    @Test
    void testSelectPlatformAssetPrefersMatchingInstallerAndSanitizesDisallowedUrl() {
        String assetsJson = """
                [
                  {
                    "name": "ScoutingPro27-mac-arm64-1.4.0.dmg",
                    "size": 99000111,
                    "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-mac-arm64-1.4.0.dmg"
                  },
                  {
                    "name": "ScoutingPro27-windows-1.4.0.msi",
                    "size": 120000222,
                    "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi"
                  },
                  {
                    "name": "ScoutingPro27-linux-1.4.0.AppImage",
                    "size": 88000333,
                    "browser_download_url": "https://evil.example/ScoutingPro27-linux-1.4.0.AppImage"
                  }
                ]
                """;
        JsonArray assets = JsonParser.parseString(assetsJson).getAsJsonArray();

        AppUpdateService.SelectedAsset win = AppUpdateService.selectPlatformAsset(assets, "windows");
        assertThat(win).isNotNull();
        assertThat(win.name()).isEqualTo("ScoutingPro27-windows-1.4.0.msi");
        assertThat(win.sizeBytes()).isEqualTo(120000222L);
        assertThat(win.downloadUrl()).startsWith("https://github.com/Lucalmz/ScoutingPro27/releases/download/");

        AppUpdateService.SelectedAsset mac = AppUpdateService.selectPlatformAsset(assets, "macos");
        assertThat(mac).isNotNull();
        assertThat(mac.name()).isEqualTo("ScoutingPro27-mac-arm64-1.4.0.dmg");

        AppUpdateService.SelectedAsset linux = AppUpdateService.selectPlatformAsset(assets, "linux");
        assertThat(linux).isNotNull();
        assertThat(linux.name()).isEqualTo("ScoutingPro27-linux-1.4.0.AppImage");
        assertThat(linux.downloadUrl()).isNull();

        assertThat(AppUpdateService.selectPlatformAsset(assets, "unknown")).isNull();
    }

    @Test
    void testCheckForUpdateCachesSuccessRespectsForceAndDoesNotCacheOffline() {
        AtomicInteger calls = new AtomicInteger(0);
        AtomicLong clock = new AtomicLong(1_000_000L);

        String releaseJson = """
                {
                  "tag_name": "v1.4.0",
                  "name": "ScoutingPro27 1.4.0",
                  "body": "### What's new\\n- Added update checker",
                  "html_url": "https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0",
                  "published_at": "2026-12-20T10:00:00Z",
                  "draft": false,
                  "prerelease": false,
                  "assets": [
                    {
                      "name": "ScoutingPro27-windows-1.4.0.msi",
                      "size": 1024000,
                      "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi"
                    }
                  ]
                }
                """;

        AppUpdateService service = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> {
                    int n = calls.incrementAndGet();
                    if (n == 1) {
                        throw new RuntimeException("offline");
                    }
                    return new AppUpdateService.FetchResponse(200, releaseJson);
                },
                clock::get,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );

        // First call fails offline and MUST NOT be cached
        var offline = service.checkForUpdate(false);
        assertThat(offline.status()).isEqualTo("offline");
        assertThat(offline.hasUpdate()).isFalse();
        assertThat(offline.cached()).isFalse();

        // Second call immediately retries network and succeeds
        var firstOk = service.checkForUpdate(false);
        assertThat(calls.get()).isEqualTo(2);
        assertThat(firstOk.status()).isEqualTo("update_available");
        assertThat(firstOk.hasUpdate()).isTrue();
        assertThat(firstOk.latestVersion()).isEqualTo("1.4.0");
        assertThat(firstOk.assetName()).isEqualTo("ScoutingPro27-windows-1.4.0.msi");
        assertThat(firstOk.cached()).isFalse();

        // Within 10 min TTL -> returns cached result without calling fetcher
        clock.addAndGet(5 * 60 * 1000L);
        var cachedHit = service.checkForUpdate(false);
        assertThat(calls.get()).isEqualTo(2);
        assertThat(cachedHit.cached()).isTrue();
        assertThat(cachedHit.latestVersion()).isEqualTo("1.4.0");

        // force=true bypasses cache
        var forced = service.checkForUpdate(true);
        assertThat(calls.get()).isEqualTo(3);
        assertThat(forced.cached()).isFalse();

        // After TTL expiry -> refreshes automatically
        clock.addAndGet(AppUpdateService.CACHE_TTL_MS + 1L);
        var expired = service.checkForUpdate(false);
        assertThat(calls.get()).isEqualTo(4);
        assertThat(expired.cached()).isFalse();
    }

    @Test
    void testHandlesUpToDateDraftPrereleaseNotFoundRateLimitAndMalformedJson() {
        String sameVer = """
                { "tag_name": "v1.3.4", "draft": false, "prerelease": false, "assets": [] }
                """;
        AppUpdateService upToDateSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, sameVer),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        var upToDate = upToDateSvc.checkForUpdate(true);
        assertThat(upToDate.status()).isEqualTo("up_to_date");
        assertThat(upToDate.hasUpdate()).isFalse();

        String prereleaseJson = """
                { "tag_name": "v2.0.0-beta.1", "draft": false, "prerelease": true, "assets": [] }
                """;
        AppUpdateService preSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, prereleaseJson),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(preSvc.checkForUpdate(true).hasUpdate()).isFalse();

        AppUpdateService noRelSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(404, "{}"),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(noRelSvc.checkForUpdate(true).status()).isEqualTo("no_releases");

        AppUpdateService rateSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(429, "{}"),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(rateSvc.checkForUpdate(true).status()).isEqualTo("rate_limited");

        AppUpdateService badJsonSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, "not-json"),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(badJsonSvc.checkForUpdate(true).status()).isEqualTo("error");
    }
}
