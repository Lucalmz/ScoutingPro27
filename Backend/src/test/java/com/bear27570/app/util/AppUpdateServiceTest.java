package com.bear27570.app.util;

import com.google.gson.JsonArray;
import com.google.gson.JsonParser;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class AppUpdateServiceTest {

    private static String sha256Hex(byte[] data) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format("%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static AppUpdateService.DownloadState awaitTerminalDownloadState(AppUpdateService service)
            throws InterruptedException {
        long deadline = System.currentTimeMillis() + 10_000L;
        while (System.currentTimeMillis() < deadline) {
            AppUpdateService.DownloadState state = service.getDownloadState();
            if ("ready".equals(state.phase()) || "error".equals(state.phase())) {
                return state;
            }
            Thread.sleep(25L);
        }
        return service.getDownloadState();
    }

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
                "https://release-assets.githubusercontent.com/github-production-release-asset/123/installer.msi")).isTrue();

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
    void testSelectSha256SumsAssetAndParseEdgeCases() {
        String assetsJson = """
                [
                  {
                    "name": "ScoutingPro27-windows-1.4.0.msi",
                    "size": 1000,
                    "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi"
                  },
                  {
                    "name": "SHA256SUMS.txt",
                    "size": 200,
                    "browser_download_url": "https://release-assets.githubusercontent.com/123/SHA256SUMS.txt"
                  }
                ]
                """;
        JsonArray assets = JsonParser.parseString(assetsJson).getAsJsonArray();
        var sums = AppUpdateService.selectSha256SumsAsset(assets, false);
        assertThat(sums).isNotNull();
        assertThat(sums.name()).isEqualTo("SHA256SUMS.txt");

        String digest = "0123456789ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef";
        String sumsBody = digest + " *artifacts\\ScoutingPro27-windows-1.4.0.msi\n"
                + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  dir/other.dmg\n";
        assertThat(AppUpdateService.parseSha256Sums(sumsBody, "ScoutingPro27-windows-1.4.0.msi"))
                .isEqualTo(digest.toLowerCase());
        assertThat(AppUpdateService.parseSha256Sums(sumsBody, "other.dmg"))
                .isEqualTo("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        assertThat(AppUpdateService.parseSha256Sums(sumsBody, "missing.msi")).isNull();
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

        try {
            var offline = service.checkForUpdate(false);
            assertThat(offline.status()).isEqualTo("offline");
            assertThat(offline.hasUpdate()).isFalse();
            assertThat(offline.cached()).isFalse();

            var firstOk = service.checkForUpdate(false);
            assertThat(calls.get()).isEqualTo(2);
            assertThat(firstOk.status()).isEqualTo("update_available");
            assertThat(firstOk.hasUpdate()).isTrue();
            assertThat(firstOk.latestVersion()).isEqualTo("1.4.0");
            assertThat(firstOk.assetName()).isEqualTo("ScoutingPro27-windows-1.4.0.msi");
            assertThat(firstOk.cached()).isFalse();

            clock.addAndGet(5 * 60 * 1000L);
            var cachedHit = service.checkForUpdate(false);
            assertThat(calls.get()).isEqualTo(2);
            assertThat(cachedHit.cached()).isTrue();
            assertThat(cachedHit.latestVersion()).isEqualTo("1.4.0");

            var forced = service.checkForUpdate(true);
            assertThat(calls.get()).isEqualTo(3);
            assertThat(forced.cached()).isFalse();

            clock.addAndGet(AppUpdateService.CACHE_TTL_MS + 1L);
            var expired = service.checkForUpdate(false);
            assertThat(calls.get()).isEqualTo(4);
            assertThat(expired.cached()).isFalse();
        } finally {
            service.shutdown();
        }
    }

    @Test
    void testHandlesUpToDateDraftPrereleaseNotFoundRateLimitMalformedJsonAndCleansStaleFiles(
            @TempDir Path tempDir
    ) throws Exception {
        Path staleMsi = tempDir.resolve("ScoutingPro27-windows-1.2.0.msi");
        Path stalePart = tempDir.resolve("ScoutingPro27-windows-1.2.0.msi.part");
        Path staleSha = tempDir.resolve("ScoutingPro27-windows-1.2.0.msi.sha256");
        Files.writeString(staleMsi, "old");
        Files.writeString(stalePart, "old-part");
        Files.writeString(staleSha, "old-sha");

        String sameVer = """
                { "tag_name": "v1.3.4", "draft": false, "prerelease": false, "assets": [] }
                """;
        AppUpdateService upToDateSvc = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, sameVer),
                () -> 1L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL,
                () -> tempDir,
                (p, os, dir, pid, cmd) -> "noop",
                false
        );
        try {
            var upToDate = upToDateSvc.checkForUpdate(true);
            assertThat(upToDate.status()).isEqualTo("up_to_date");
            assertThat(upToDate.hasUpdate()).isFalse();
            assertThat(Files.exists(staleMsi)).isFalse();
            assertThat(Files.exists(stalePart)).isFalse();
            assertThat(Files.exists(staleSha)).isFalse();
        } finally {
            upToDateSvc.shutdown();
        }

        String prereleaseJson = """
                { "tag_name": "v2.0.0-beta.1", "draft": false, "prerelease": true, "assets": [] }
                """;
        AppUpdateService preSvc = new AppUpdateService(
                () -> "1.3.4", () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, prereleaseJson),
                () -> 1L, AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL, AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(preSvc.checkForUpdate(true).hasUpdate()).isFalse();
        preSvc.shutdown();

        AppUpdateService noRelSvc = new AppUpdateService(
                () -> "1.3.4", () -> "windows",
                url -> new AppUpdateService.FetchResponse(404, "{}"),
                () -> 1L, AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL, AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(noRelSvc.checkForUpdate(true).status()).isEqualTo("no_releases");
        noRelSvc.shutdown();

        AppUpdateService rateSvc = new AppUpdateService(
                () -> "1.3.4", () -> "windows",
                url -> new AppUpdateService.FetchResponse(429, "{}"),
                () -> 1L, AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL, AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(rateSvc.checkForUpdate(true).status()).isEqualTo("rate_limited");
        rateSvc.shutdown();

        AppUpdateService badJsonSvc = new AppUpdateService(
                () -> "1.3.4", () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, "not-json"),
                () -> 1L, AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL, AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );
        assertThat(badJsonSvc.checkForUpdate(true).status()).isEqualTo("error");
        badJsonSvc.shutdown();
    }

    @Test
    void testSilentDownloadVerifiesRedirectAndSha256ReusesStagedFileAndDetectsToctou(@TempDir Path tempDir)
            throws Exception {
        byte[] payload = "ScoutingPro27-Installer-Binary-Payload-v1.4.0".getBytes(StandardCharsets.UTF_8);
        String expectedSha = sha256Hex(payload);
        String assetName = "ScoutingPro27-windows-1.4.0.msi";
        AtomicInteger downloadHits = new AtomicInteger(0);

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int port = server.getAddress().getPort();
        String baseUrl = "http://127.0.0.1:" + port;

        server.createContext("/download-redirect", ex -> {
            ex.getResponseHeaders().set("Location", baseUrl + "/download-final");
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        server.createContext("/download-final", ex -> {
            downloadHits.incrementAndGet();
            ex.sendResponseHeaders(200, payload.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(payload);
            }
        });
        server.createContext("/SHA256SUMS.txt", ex -> {
            byte[] sums = (expectedSha + "  " + assetName + "\n").getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, sums.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(sums);
            }
        });
        server.start();

        try {
            String releaseJson = """
                    {
                      "tag_name": "v1.4.0",
                      "name": "ScoutingPro27 1.4.0",
                      "html_url": "%s/releases/tag/v1.4.0",
                      "draft": false,
                      "prerelease": false,
                      "assets": [
                        { "name": "%s", "size": %d, "browser_download_url": "%s/download-redirect" },
                        { "name": "SHA256SUMS.txt", "size": 120, "browser_download_url": "%s/SHA256SUMS.txt" }
                      ]
                    }
                    """.formatted(baseUrl, assetName, payload.length, baseUrl, baseUrl);

            AtomicReference<Path> launchedPath = new AtomicReference<>();
            AtomicLong launchedPid = new AtomicLong();
            AppUpdateService svc = new AppUpdateService(
                    () -> "1.3.4",
                    () -> "windows",
                    url -> new AppUpdateService.FetchResponse(200, releaseJson),
                    () -> 10_000L,
                    baseUrl + "/latest",
                    baseUrl + "/releases/latest",
                    () -> tempDir,
                    (installer, os, dir, pid, cmd) -> {
                        launchedPath.set(installer);
                        launchedPid.set(pid);
                        return "windows_msi_passive";
                    },
                    true
            );
            try {
                // First download follows redirect, writes installer + sidecar, verifies SHA-256 -> READY
                svc.startBackgroundDownload(true);
                var ready = awaitTerminalDownloadState(svc);
                assertThat(ready.phase()).isEqualTo("ready");
                assertThat(ready.readyToInstall()).isTrue();
                assertThat(ready.percent()).isEqualTo(100);
                assertThat(ready.sha256()).isEqualTo(expectedSha);
                assertThat(downloadHits.get()).isEqualTo(1);
                assertThat(Files.isRegularFile(tempDir.resolve(assetName))).isTrue();
                assertThat(Files.isRegularFile(tempDir.resolve(assetName + ".sha256"))).isTrue();

                // Second call is idempotent and does not re-download
                var idempotent = svc.startBackgroundDownload(false);
                assertThat(idempotent.phase()).isEqualTo("ready");
                assertThat(downloadHits.get()).isEqualTo(1);

                // Valid apply invokes launcher with expected path and current PID
                var applied = svc.applyDownloadedUpdate();
                assertThat(applied.ok()).isTrue();
                assertThat(applied.restarting()).isTrue();
                assertThat(applied.strategy()).isEqualTo("windows_msi_passive");
                assertThat(launchedPath.get()).isEqualTo(tempDir.resolve(assetName));
                assertThat(launchedPid.get()).isEqualTo(ProcessHandle.current().pid());
            } finally {
                svc.shutdown();
            }

            // Fresh service instance reuses verified file on disk without re-downloading
            AppUpdateService reuseSvc = new AppUpdateService(
                    () -> "1.3.4",
                    () -> "windows",
                    url -> new AppUpdateService.FetchResponse(200, releaseJson),
                    () -> 20_000L,
                    baseUrl + "/latest",
                    baseUrl + "/releases/latest",
                    () -> tempDir,
                    (installer, os, dir, pid, cmd) -> {
                        throw new IOException("launcher boom");
                    },
                    true
            );
            try {
                reuseSvc.startBackgroundDownload(true);
                var reusedReady = awaitTerminalDownloadState(reuseSvc);
                assertThat(reusedReady.phase()).isEqualTo("ready");
                assertThat(downloadHits.get()).isEqualTo(1);

                // Launcher failure restores ready state for retry
                var launchErr = reuseSvc.applyDownloadedUpdate();
                assertThat(launchErr.ok()).isFalse();
                assertThat(launchErr.errorCode()).isEqualTo("INSTALL_LAUNCH_FAILED");
                assertThat(reuseSvc.getDownloadState().phase()).isEqualTo("ready");

                // TOCTOU tamper detection: corrupt staged file after READY -> apply refuses & deletes
                Files.writeString(tempDir.resolve(assetName), "tampered-bytes");
                var tampered = reuseSvc.applyDownloadedUpdate();
                assertThat(tampered.ok()).isFalse();
                assertThat(tampered.errorCode()).isEqualTo("SHA256_MISMATCH");
                assertThat(Files.exists(tempDir.resolve(assetName))).isFalse();
                assertThat(Files.exists(tempDir.resolve(assetName + ".sha256"))).isFalse();
            } finally {
                reuseSvc.shutdown();
            }
        } finally {
            server.stop(0);
        }
    }

    @Test
    void testDownloadFailsClosedOnMissingSumsMismatchAndDisallowedRedirect(@TempDir Path tempDir)
            throws Exception {
        byte[] payload = "legit-bytes".getBytes(StandardCharsets.UTF_8);
        String wrongSha = "f".repeat(64);
        String assetName = "ScoutingPro27-windows-1.4.0.msi";

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        int port = server.getAddress().getPort();
        String baseUrl = "http://127.0.0.1:" + port;

        server.createContext("/bad-redirect", ex -> {
            ex.getResponseHeaders().set("Location", "https://evil.example/payload.msi");
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        server.createContext("/payload", ex -> {
            ex.sendResponseHeaders(200, payload.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(payload);
            }
        });
        server.createContext("/wrong-sums", ex -> {
            byte[] sums = (wrongSha + "  " + assetName + "\n").getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, sums.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(sums);
            }
        });
        server.start();

        try {
            // 1. Missing SHA256SUMS.txt
            String missingSumsJson = """
                    {
                      "tag_name": "v1.4.0", "draft": false, "prerelease": false,
                      "assets": [
                        { "name": "%s", "size": 11, "browser_download_url": "%s/payload" }
                      ]
                    }
                    """.formatted(assetName, baseUrl);
            AppUpdateService noSumsSvc = new AppUpdateService(
                    () -> "1.3.4", () -> "windows",
                    url -> new AppUpdateService.FetchResponse(200, missingSumsJson),
                    () -> 1L, baseUrl + "/latest", baseUrl + "/rel",
                    () -> tempDir, (i, os, d, p, c) -> "noop", true
            );
            try {
                var st = noSumsSvc.startBackgroundDownload(true);
                assertThat(st.phase()).isEqualTo("error");
                assertThat(st.errorCode()).isEqualTo("SHA256_MISSING");
            } finally {
                noSumsSvc.shutdown();
            }

            // 2. SHA-256 mismatch deletes .part
            String mismatchJson = """
                    {
                      "tag_name": "v1.4.0", "draft": false, "prerelease": false,
                      "assets": [
                        { "name": "%s", "size": 11, "browser_download_url": "%s/payload" },
                        { "name": "SHA256SUMS.txt", "size": 100, "browser_download_url": "%s/wrong-sums" }
                      ]
                    }
                    """.formatted(assetName, baseUrl, baseUrl);
            AppUpdateService mismatchSvc = new AppUpdateService(
                    () -> "1.3.4", () -> "windows",
                    url -> new AppUpdateService.FetchResponse(200, mismatchJson),
                    () -> 1L, baseUrl + "/latest", baseUrl + "/rel",
                    () -> tempDir, (i, os, d, p, c) -> "noop", true
            );
            try {
                mismatchSvc.startBackgroundDownload(true);
                var st = awaitTerminalDownloadState(mismatchSvc);
                assertThat(st.phase()).isEqualTo("error");
                assertThat(st.errorCode()).isEqualTo("SHA256_MISMATCH");
                assertThat(Files.exists(tempDir.resolve(assetName))).isFalse();
                assertThat(Files.exists(tempDir.resolve(assetName + ".part"))).isFalse();
            } finally {
                mismatchSvc.shutdown();
            }

            // 3. Redirect to disallowed host is blocked
            String evilRedirectJson = """
                    {
                      "tag_name": "v1.4.0", "draft": false, "prerelease": false,
                      "assets": [
                        { "name": "%s", "size": 11, "browser_download_url": "%s/bad-redirect" },
                        { "name": "SHA256SUMS.txt", "size": 100, "browser_download_url": "%s/wrong-sums" }
                      ]
                    }
                    """.formatted(assetName, baseUrl, baseUrl);
            AppUpdateService evilSvc = new AppUpdateService(
                    () -> "1.3.4", () -> "windows",
                    url -> new AppUpdateService.FetchResponse(200, evilRedirectJson),
                    () -> 1L, baseUrl + "/latest", baseUrl + "/rel",
                    () -> tempDir, (i, os, d, p, c) -> "noop", true
            );
            try {
                evilSvc.startBackgroundDownload(true);
                var st = awaitTerminalDownloadState(evilSvc);
                assertThat(st.phase()).isEqualTo("error");
                assertThat(st.errorCode()).isEqualTo("DISALLOWED_URL");
            } finally {
                evilSvc.shutdown();
            }
        } finally {
            server.stop(0);
        }
    }

    @Test
    void testRateLimitFallsBackToWebRedirectAndSha256SumsAndDownloads(@TempDir Path tempDir) throws Exception {
        byte[] payload = "ScoutingPro27-v1.4.1-installer".getBytes(StandardCharsets.UTF_8);
        String sha = sha256Hex(payload);
        String assetName = "ScoutingPro27-windows-1.4.1.msi";

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();

        server.createContext("/Lucalmz/ScoutingPro27/releases/latest", ex -> {
            ex.getResponseHeaders().set("Location", baseUrl + "/Lucalmz/ScoutingPro27/releases/tag/v1.4.1");
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        server.createContext("/Lucalmz/ScoutingPro27/releases/download/v1.4.1/SHA256SUMS.txt", ex -> {
            String sums = "1111111111111111111111111111111111111111111111111111111111111111  ScoutingPro27-mac-arm64-1.4.1.dmg\n"
                    + sha + "  " + assetName + "\n";
            byte[] bytes = sums.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.createContext("/Lucalmz/ScoutingPro27/releases/download/v1.4.1/" + assetName, ex -> {
            ex.sendResponseHeaders(200, payload.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(payload);
            }
        });
        server.start();

        try {
            AppUpdateService svc = new AppUpdateService(
                    () -> "1.4.0",
                    () -> "windows",
                    url -> new AppUpdateService.FetchResponse(403, "{\"message\":\"API rate limit exceeded\"}"),
                    () -> 1_000L,
                    baseUrl + "/api-latest",
                    baseUrl + "/Lucalmz/ScoutingPro27/releases/latest",
                    () -> tempDir,
                    (p, os, d, pid, cmd) -> "windows_msi_passive",
                    true,
                    true
            );
            try {
                var check = svc.checkForUpdate(true);
                assertThat(check.status()).isEqualTo("update_available");
                assertThat(check.hasUpdate()).isTrue();
                assertThat(check.latestVersion()).isEqualTo("1.4.1");
                assertThat(check.assetName()).isEqualTo(assetName);
                assertThat(check.sha256SumsUrl()).isEqualTo(
                        baseUrl + "/Lucalmz/ScoutingPro27/releases/download/v1.4.1/SHA256SUMS.txt");

                svc.startBackgroundDownload(false);
                var state = awaitTerminalDownloadState(svc);
                assertThat(state.phase()).isEqualTo("ready");
                assertThat(state.readyToInstall()).isTrue();
                assertThat(state.sha256()).isEqualTo(sha);
            } finally {
                svc.shutdown();
            }
        } finally {
            server.stop(0);
        }
    }

    @Test
    void testPlatformUpgradeScriptsQuotePathsSafely() {
        String ps = AppUpdateService.buildWindowsApplyScript();
        assertThat(ps).contains("param(");
        assertThat(ps).contains("[string]$InstallerPath");
        assertThat(ps).contains("jcef_helper");
        assertThat(ps).contains("$env:ProgramFiles");
        assertThat(ps).contains("$quotedMsi = '\"' + $InstallerPath.Replace('\"', '\"\"') + '\"'");
        assertThat(ps).contains("'/passive', '/norestart'");
        assertThat(ps).contains("Test-Path -LiteralPath $relaunch");

        String mac = AppUpdateService.buildMacApplyScript();
        assertThat(mac).contains("hdiutil attach");
        assertThat(mac).contains("ditto \"$SRC_APP\" \"$APP_BUNDLE\"");
        assertThat(mac).contains("xattr -dr com.apple.quarantine");

        String linux = AppUpdateService.buildLinuxApplyScript();
        assertThat(linux).contains("TARGET_APPIMAGE");
        assertThat(linux).contains("xdg-open");

        assertThat(AppUpdateService.resolveWindowsRelaunchExe("C:\\Java\\bin\\java.exe"))
                .doesNotContain("java.exe");
        assertThat(AppUpdateService.resolveMacAppBundle("/usr/bin/java")).isEmpty();
    }

    @Test
    void testMirrorAllowlistAcceptsCuratedChinaPrefixesAndRejectsAbuse() {
        String validTarget = "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi";
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://gh-proxy.com/" + validTarget, false)).isTrue();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://hk.gh-proxy.com/" + validTarget, false)).isTrue();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://gh-proxy.org/" + validTarget, false)).isTrue();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://v6.gh-proxy.com/" + validTarget, false)).isTrue();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                AppUpdateService.DEFAULT_PORTAL_LATEST_API_URL, false)).isTrue();

        // Disallowed inner target, double-wrapped mirror, non-HTTPS inner URL, or unknown mirror prefix MUST fail
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://gh-proxy.com/https://evil.com/x.msi", false)).isFalse();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://gh-proxy.com/http://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/a.msi", false)).isFalse();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://gh-proxy.com/https://hk.gh-proxy.com/" + validTarget, false)).isFalse();
        assertThat(AppUpdateService.isAllowedReleaseOrDownloadUrl(
                "https://evil-mirror.example/" + validTarget, false)).isFalse();
        // External browser opener MUST remain strictly official GitHub Releases only
        assertThat(AppUpdateService.isAllowedExternalReleaseUrl(
                "https://gh-proxy.com/" + validTarget)).isFalse();
    }

    @Test
    void testPortalEdgeApiFallbackAndMultiMirrorFailoverAndChecksumDisagreement(@TempDir Path tempDir)
            throws Exception {
        byte[] goodPayload = "GOOD-MULTI-MIRROR-PAYLOAD-v1.4.1".getBytes(StandardCharsets.UTF_8);
        String goodSha = sha256Hex(goodPayload);
        String badSha = "9".repeat(64);
        String assetName = "ScoutingPro27-windows-1.4.1.msi";

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();

        server.createContext("/portal/api/latest-release", ex -> {
            String json = """
                    {
                      "tagName": "v1.4.1",
                      "version": "1.4.1",
                      "publishedAt": "2026-12-29T12:00:00Z",
                      "releaseUrl": "%s/releases/tag/v1.4.1",
                      "assets": {
                        "windows": { "name": "%s", "url": "%s/pkg/%s", "size": %d },
                        "sha256Sums": { "name": "SHA256SUMS.txt", "url": "%s/sums/SHA256SUMS.txt", "size": 100 }
                      }
                    }
                    """.formatted(baseUrl, assetName, baseUrl, assetName, goodPayload.length, baseUrl);
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json");
            ex.sendResponseHeaders(200, bytes.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(bytes);
            }
        });

        // Mirror 1 returns 502 on both sums & binary
        server.createContext("/m1/", ex -> {
            ex.sendResponseHeaders(502, -1);
            ex.close();
        });
        // Mirror 2 returns valid sums, corrupted binary
        server.createContext("/m2/", ex -> {
            String path = ex.getRequestURI().getPath();
            byte[] body = path.endsWith("SHA256SUMS.txt")
                    ? (goodSha + "  " + assetName + "\n").getBytes(StandardCharsets.UTF_8)
                    : "corrupted-bytes-from-m2".getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, body.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(body);
            }
        });
        // Mirror 3 returns matching sums and valid binary
        server.createContext("/m3/", ex -> {
            String path = ex.getRequestURI().getPath();
            byte[] body = path.endsWith("SHA256SUMS.txt")
                    ? (goodSha + "  " + assetName + "\n").getBytes(StandardCharsets.UTF_8)
                    : goodPayload;
            ex.sendResponseHeaders(200, body.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(body);
            }
        });
        // Mirror X returns conflicting SHA256SUMS.txt to test cross-mirror disagreement fail-closed
        server.createContext("/mx/", ex -> {
            byte[] body = (badSha + "  " + assetName + "\n").getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, body.length);
            try (OutputStream out = ex.getResponseBody()) {
                out.write(body);
            }
        });
        server.start();

        try {
            var mirrors = java.util.List.of(
                    new AppUpdateService.MirrorEntry("mirror-1", baseUrl + "/m1/"),
                    new AppUpdateService.MirrorEntry("mirror-2", baseUrl + "/m2/"),
                    new AppUpdateService.MirrorEntry("mirror-3", baseUrl + "/m3/")
            );
            AppUpdateService svc = new AppUpdateService(
                    () -> "1.4.0",
                    () -> "windows",
                    url -> {
                        throw new RuntimeException("offline");
                    },
                    () -> 1_000L,
                    baseUrl + "/api-offline",
                    baseUrl + "/releases/latest",
                    () -> tempDir,
                    (p, os, d, pid, cmd) -> "windows_msi_passive",
                    true,
                    true,
                    baseUrl + "/portal/api/latest-release",
                    mirrors
            );
            try {
                // Primary API threw offline -> Portal Edge API fallback succeeds
                var check = svc.checkForUpdate(true);
                assertThat(check.status()).isEqualTo("update_available");
                assertThat(check.latestVersion()).isEqualTo("1.4.1");
                assertThat(check.assetName()).isEqualTo(assetName);
                assertThat(check.assetSizeBytes()).isEqualTo((long) goodPayload.length);

                // Mirror 1 (502) -> Mirror 2 (corrupted) -> Mirror 3 (verified!)
                svc.startBackgroundDownload(false);
                var st = awaitTerminalDownloadState(svc);
                assertThat(st.phase()).isEqualTo("ready");
                assertThat(st.readyToInstall()).isTrue();
                assertThat(st.source()).isEqualTo("mirror-3");
                assertThat(st.sha256()).isEqualTo(goodSha);
            } finally {
                svc.shutdown();
            }

            // Cross-mirror SHA256SUMS.txt disagreement MUST fail-closed
            Path tempDir2 = Files.createTempDirectory("sp27-disagree-");
            var disagreeMirrors = java.util.List.of(
                    new AppUpdateService.MirrorEntry("mirror-2", baseUrl + "/m2/"),
                    new AppUpdateService.MirrorEntry("mirror-x", baseUrl + "/mx/")
            );
            AppUpdateService disagreeSvc = new AppUpdateService(
                    () -> "1.4.0",
                    () -> "windows",
                    url -> {
                        throw new RuntimeException("offline");
                    },
                    () -> 2_000L,
                    baseUrl + "/api-offline",
                    baseUrl + "/releases/latest",
                    () -> tempDir2,
                    (p, os, d, pid, cmd) -> "windows_msi_passive",
                    true,
                    true,
                    baseUrl + "/portal/api/latest-release",
                    disagreeMirrors
            );
            try {
                disagreeSvc.startBackgroundDownload(true);
                var err = awaitTerminalDownloadState(disagreeSvc);
                assertThat(err.phase()).isEqualTo("error");
                assertThat(err.errorCode()).isEqualTo("SHA256_MISMATCH");
                assertThat(err.error()).contains("disagreement");
            } finally {
                disagreeSvc.shutdown();
                Files.deleteIfExists(tempDir2);
            }
        } finally {
            server.stop(0);
        }
    }
}
