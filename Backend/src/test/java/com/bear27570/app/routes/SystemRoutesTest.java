package com.bear27570.app.routes;

import com.bear27570.app.db.AppConfig;
import com.bear27570.app.util.AppUpdateService;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.Javalin;
import io.javalin.testtools.JavalinTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SystemRoutesTest {

    private String prevSkipFirewallCheck;
    private Javalin app;

    @BeforeEach
    void setUp() {
        prevSkipFirewallCheck = System.getProperty("SKIP_FIREWALL_CHECK");
        System.setProperty("SKIP_FIREWALL_CHECK", "true");
        app = Javalin.create(config -> new SystemRoutes(new Gson()).register(config.routes));
    }

    @AfterEach
    void tearDown() {
        AppConfig.clearEnvironmentOverride();
        if (prevSkipFirewallCheck == null) {
            System.clearProperty("SKIP_FIREWALL_CHECK");
        } else {
            System.setProperty("SKIP_FIREWALL_CHECK", prevSkipFirewallCheck);
        }
    }

    @Test
    void testNetworkInfoEndpointAndRemovedHealRoute() {
        JavalinTest.test(app, (server, client) -> {
            var infoRes = client.get("/api/system/network-info");
            assertThat(infoRes.code()).isEqualTo(200);
            String body = infoRes.body().string();
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            assertThat(json.has("primaryIp")).isTrue();
            assertThat(json.get("allIps").isJsonArray()).isTrue();
            assertThat(json.get("allIpv6s").isJsonArray()).isTrue();
            assertThat(json.has("firewallCommand")).isTrue();
            assertThat(json.has("port")).isTrue();
            assertThat(json.has("os")).isTrue();
            assertThat(json.has("joinBaseUrl")).isTrue();

            JsonArray allIpv6s = json.getAsJsonArray("allIpv6s");
            if (!allIpv6s.isEmpty()) {
                assertThat(json.has("primaryIpv6")).isTrue();
                assertThat(json.get("primaryIpv6").isJsonNull()).isFalse();
                assertThat(json.get("primaryIpv6").getAsString()).isNotBlank();
                assertThat(json.has("joinBaseUrlIpv6")).isTrue();
            } else {
                assertThat(!json.has("primaryIpv6") || json.get("primaryIpv6").isJsonNull()).isTrue();
            }

            var healRes = client.post("/api/system/heal-ipv6-routes");
            assertThat(healRes.code()).isEqualTo(404);
        });
    }

    @Test
    void testOpenFirewallCmdEndpoint() {
        JavalinTest.test(app, (server, client) -> {
            var res = client.post("/api/system/open-firewall-cmd");
            assertThat(res.code()).isEqualTo(200);
            String body = res.body().string();
            assertThat(body).contains("\"command\":");
            assertThat(body).contains("netsh advfirewall firewall add rule");
            assertThat(body).contains("\"os\":");
        });
    }

    @Test
    void testRemoteFirewallBlockedLogPayloadLimitNewlineEscapeAndTestCleanupFlag() throws Exception {
        String prevCleanup = System.getProperty("ENABLE_TEST_CLEANUP");
        try {
            System.setProperty("ENABLE_TEST_CLEANUP", "  TRUE  ");
            assertThat(ApiRoutes.isTestCleanupEnabled()).isTrue();
            System.setProperty("ENABLE_TEST_CLEANUP", "false");
            assertThat(ApiRoutes.isTestCleanupEnabled()).isFalse();
        } finally {
            if (prevCleanup == null) {
                System.clearProperty("ENABLE_TEST_CLEANUP");
            } else {
                System.setProperty("ENABLE_TEST_CLEANUP", prevCleanup);
            }
        }

        Javalin lanApp = Javalin.create(config ->
                new SystemRoutes(new Gson(), ctx -> "192.168.43.88").register(config.routes));

        JavalinTest.test(lanApp, (server, client) -> {
            // Even if remote peer spoofs X-Forwarded-For: 127.0.0.1, remoteAddr 192.168.43.88 MUST be rejected with 403
            var blockedFirewall = client.post("/api/system/open-firewall-cmd", "",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(blockedFirewall.code()).isEqualTo(403);
            assertThat(blockedFirewall.body().string()).contains("restricted to local host loopback");

            // > 16 KB remote log payload MUST be rejected with 400
            var oversizedLog = client.post("/api/system/log", "L".repeat(16_385));
            assertThat(oversizedLog.code()).isEqualTo(400);
            assertThat(oversizedLog.body().string()).contains("exceeds 16 KB limit");

            // Embedded CR/LF newlines MUST be escaped into a single log entry line
            String marker = "MARKER_" + System.nanoTime();
            var okLog = client.post("/api/system/log", marker + "_line1\r\n[2099-01-01] [FORGED] injected");
            assertThat(okLog.code()).isEqualTo(200);

            java.io.File logFile = com.bear27570.app.db.AppConfig.resolveLogFile();
            String logContent = java.nio.file.Files.readString(logFile.toPath(), java.nio.charset.StandardCharsets.UTF_8);
            String matchingLine = logContent.lines()
                    .filter(l -> l.contains(marker))
                    .findFirst()
                    .orElse("");
            assertThat(matchingLine).contains(marker + "_line1\\n[2099-01-01] [FORGED] injected");

            // Batch upload in DEV writes each entry on its own sanitized line
            String batchMarker = "BATCH_" + System.nanoTime();
            String batchPayload = new Gson().toJson(java.util.Map.of(
                    "source", "ScouterA[dev]",
                    "entries", java.util.List.of(
                            batchMarker + "_first",
                            batchMarker + "_second\r\n[FORGED] line"
                    )
            ));
            var okBatch = client.post("/api/system/log-batch", batchPayload);
            assertThat(okBatch.code()).isEqualTo(200);
            JsonObject batchResp = JsonParser.parseString(okBatch.body().string()).getAsJsonObject();
            assertThat(batchResp.get("success").getAsBoolean()).isTrue();
            assertThat(batchResp.get("written").getAsInt()).isEqualTo(2);

            String updatedLog = java.nio.file.Files.readString(logFile.toPath(), java.nio.charset.StandardCharsets.UTF_8);
            assertThat(updatedLog.lines().anyMatch(l ->
                    l.contains("[MobilePWA-ScouterA(dev)]") && l.contains(batchMarker + "_first"))).isTrue();
            assertThat(updatedLog.lines().anyMatch(l ->
                    l.contains("[MobilePWA-ScouterA(dev)]") && l.contains(batchMarker + "_second\\n[FORGED] line"))).isTrue();

            // Invalid / oversized batch rejected with 400
            assertThat(client.post("/api/system/log-batch", "not-json").code()).isEqualTo(400);
            assertThat(client.post("/api/system/log-batch", "{\"entries\":\"bad\"}").code()).isEqualTo(400);
        });
    }

    @Test
    void testRemoteLoggingStrictlyDisabledInPackagedProdEnvironment() {
        JavalinTest.test(app, (server, client) -> {
            AppConfig.setEnvironmentOverride(AppConfig.Environment.DEV);
            var devInfo = client.get("/api/system/network-info");
            assertThat(devInfo.code()).isEqualTo(200);
            JsonObject devJson = JsonParser.parseString(devInfo.body().string()).getAsJsonObject();
            assertThat(devJson.get("devLogEnabled").getAsBoolean()).isTrue();

            AppConfig.setEnvironmentOverride(AppConfig.Environment.PROD);
            var prodInfo = client.get("/api/system/network-info");
            assertThat(prodInfo.code()).isEqualTo(200);
            JsonObject prodJson = JsonParser.parseString(prodInfo.body().string()).getAsJsonObject();
            assertThat(prodJson.get("devLogEnabled").getAsBoolean()).isFalse();

            String marker = "PROD_BLOCKED_" + System.nanoTime();
            var logRes = client.post("/api/system/log", marker);
            assertThat(logRes.code()).isEqualTo(404);

            var batchRes = client.post("/api/system/log-batch", "{\"source\":\"mob\",\"entries\":[\"" + marker + "\"]}");
            assertThat(batchRes.code()).isEqualTo(404);
        });
    }

    @Test
    void testCheckUpdateAndOpenExternalUrlRoutesEnforceLoopbackAndAllowlist() {
        java.util.List<String> openedUrls = new java.util.ArrayList<>();
        AppUpdateService stubService = new AppUpdateService(
                () -> "1.3.4",
                () -> "windows",
                url -> new AppUpdateService.FetchResponse(200, """
                        {
                          "tag_name": "v1.4.0",
                          "name": "v1.4.0",
                          "body": "notes",
                          "html_url": "https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0",
                          "draft": false,
                          "prerelease": false,
                          "assets": [
                            {
                              "name": "ScoutingPro27-windows-1.4.0.msi",
                              "size": 123456,
                              "browser_download_url": "https://github.com/Lucalmz/ScoutingPro27/releases/download/v1.4.0/ScoutingPro27-windows-1.4.0.msi"
                            }
                          ]
                        }
                        """),
                () -> 1_000L,
                AppUpdateService.DEFAULT_LATEST_RELEASE_API_URL,
                AppUpdateService.DEFAULT_RELEASES_PAGE_URL
        );

        Javalin loopbackApp = Javalin.create(config ->
                new SystemRoutes(
                        new Gson(),
                        ctx -> "127.0.0.1",
                        stubService,
                        url -> {
                            openedUrls.add(url);
                            return true;
                        }
                ).register(config.routes));

        JavalinTest.test(loopbackApp, (server, client) -> {
            var checkRes = client.get("/api/system/check-update?force=true");
            assertThat(checkRes.code()).isEqualTo(200);
            JsonObject json = JsonParser.parseString(checkRes.body().string()).getAsJsonObject();
            assertThat(json.get("status").getAsString()).isEqualTo("update_available");
            assertThat(json.get("hasUpdate").getAsBoolean()).isTrue();
            assertThat(json.get("latestVersion").getAsString()).isEqualTo("1.4.0");
            assertThat(json.get("assetName").getAsString()).isEqualTo("ScoutingPro27-windows-1.4.0.msi");

            String allowedUrl = "https://github.com/Lucalmz/ScoutingPro27/releases/tag/v1.4.0";
            var okOpen = client.post("/api/system/open-external-url", "{\"url\":\"" + allowedUrl + "\"}");
            assertThat(okOpen.code()).isEqualTo(200);
            assertThat(openedUrls).containsExactly(allowedUrl);

            var badOpen = client.post("/api/system/open-external-url", "{\"url\":\"https://evil.example/payload\"}");
            assertThat(badOpen.code()).isEqualTo(400);
            assertThat(openedUrls).containsExactly(allowedUrl);
        });

        Javalin lanApp = Javalin.create(config ->
                new SystemRoutes(new Gson(), ctx -> "192.168.43.88").register(config.routes));

        JavalinTest.test(lanApp, (server, client) -> {
            var checkBlocked = client.get("/api/system/check-update",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(checkBlocked.code()).isEqualTo(403);

            var statusBlocked = client.get("/api/system/update-status",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(statusBlocked.code()).isEqualTo(403);

            var downloadBlocked = client.post("/api/system/download-update", "{}",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(downloadBlocked.code()).isEqualTo(403);

            var applyBlocked = client.post("/api/system/apply-update", "{}",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(applyBlocked.code()).isEqualTo(403);

            var openBlocked = client.post("/api/system/open-external-url",
                    "{\"url\":\"https://github.com/Lucalmz/ScoutingPro27/releases/latest\"}",
                    req -> req.header("X-Forwarded-For", "127.0.0.1"));
            assertThat(openBlocked.code()).isEqualTo(403);
        });
    }

    @Test
    void testUpdateStatusDownloadAndApplyRoutesTriggerShutdownOnVerifiedUpdate() throws Exception {
        java.nio.file.Path tempDir = java.nio.file.Files.createTempDirectory("sp27-sysroute-update-");
        byte[] payload = "route-test-msi-bytes".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
        byte[] dig = md.digest(payload);
        StringBuilder hex = new StringBuilder();
        for (byte b : dig) hex.append(String.format("%02x", b & 0xFF));
        String sha = hex.toString();

        com.sun.net.httpserver.HttpServer dlServer =
                com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        String dlBase = "http://127.0.0.1:" + dlServer.getAddress().getPort();
        dlServer.createContext("/pkg.msi", ex -> {
            ex.sendResponseHeaders(200, payload.length);
            try (java.io.OutputStream out = ex.getResponseBody()) {
                out.write(payload);
            }
        });
        dlServer.createContext("/SHA256SUMS.txt", ex -> {
            byte[] sums = (sha + "  ScoutingPro27-windows-1.5.0.msi\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, sums.length);
            try (java.io.OutputStream out = ex.getResponseBody()) {
                out.write(sums);
            }
        });
        dlServer.start();

        java.util.concurrent.CountDownLatch shutdownLatch = new java.util.concurrent.CountDownLatch(1);
        String releaseJson = """
                {
                  "tag_name": "v1.5.0",
                  "draft": false,
                  "prerelease": false,
                  "assets": [
                    { "name": "ScoutingPro27-windows-1.5.0.msi", "size": %d, "browser_download_url": "%s/pkg.msi" },
                    { "name": "SHA256SUMS.txt", "size": 100, "browser_download_url": "%s/SHA256SUMS.txt" }
                  ]
                }
                """.formatted(payload.length, dlBase, dlBase);

        try {
            var constructor = AppUpdateService.class.getDeclaredConstructor(
                    java.util.function.Supplier.class,
                    java.util.function.Supplier.class,
                    java.util.function.Function.class,
                    java.util.function.LongSupplier.class,
                    String.class,
                    String.class,
                    java.util.function.Supplier.class,
                    AppUpdateService.UpgradeLauncher.class,
                    boolean.class
            );
            constructor.setAccessible(true);
            AppUpdateService stubService = constructor.newInstance(
                    (java.util.function.Supplier<String>) () -> "1.3.4",
                    (java.util.function.Supplier<String>) () -> "windows",
                    (java.util.function.Function<String, AppUpdateService.FetchResponse>)
                            url -> new AppUpdateService.FetchResponse(200, releaseJson),
                    (java.util.function.LongSupplier) () -> 1_000L,
                    dlBase + "/latest",
                    dlBase + "/releases/latest",
                    (java.util.function.Supplier<java.nio.file.Path>) () -> tempDir,
                    (AppUpdateService.UpgradeLauncher) (installer, os, dir, pid, cmd) -> "windows_msi_passive",
                    true
            );

            Javalin loopbackApp = Javalin.create(config ->
                    new SystemRoutes(
                            new Gson(),
                            ctx -> "127.0.0.1",
                            stubService,
                            url -> true,
                            shutdownLatch::countDown
                    ).register(config.routes));

            try {
                JavalinTest.test(loopbackApp, (server, client) -> {
                    var idleRes = client.get("/api/system/update-status");
                    assertThat(idleRes.code()).isEqualTo(200);
                    assertThat(JsonParser.parseString(idleRes.body().string()).getAsJsonObject()
                            .get("phase").getAsString()).isEqualTo("idle");

                    var notReadyRes = client.post("/api/system/apply-update", "{}");
                    assertThat(notReadyRes.code()).isEqualTo(409);
                    assertThat(JsonParser.parseString(notReadyRes.body().string()).getAsJsonObject()
                            .get("errorCode").getAsString()).isEqualTo("UPDATE_NOT_READY");

                    var badJson = client.post("/api/system/download-update", "not-json");
                    assertThat(badJson.code()).isEqualTo(400);

                    var dlRes = client.post("/api/system/download-update", "{\"force\":true}");
                    assertThat(dlRes.code()).isIn(200, 202);

                    long deadline = System.currentTimeMillis() + 10_000L;
                    String phase = "";
                    while (System.currentTimeMillis() < deadline) {
                        var stRes = client.get("/api/system/update-status");
                        JsonObject stJson = JsonParser.parseString(stRes.body().string()).getAsJsonObject();
                        phase = stJson.get("phase").getAsString();
                        if ("ready".equals(phase) || "error".equals(phase)) break;
                        Thread.sleep(25L);
                    }
                    assertThat(phase).isEqualTo("ready");

                    var applyRes = client.post("/api/system/apply-update", "{}");
                    assertThat(applyRes.code()).isEqualTo(200);
                    JsonObject applyJson = JsonParser.parseString(applyRes.body().string()).getAsJsonObject();
                    assertThat(applyJson.get("ok").getAsBoolean()).isTrue();
                    assertThat(applyJson.get("restarting").getAsBoolean()).isTrue();
                    assertThat(applyJson.get("strategy").getAsString()).isEqualTo("windows_msi_passive");

                    assertThat(shutdownLatch.await(3, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                });
            } finally {
                stubService.shutdown();
            }
        } finally {
            dlServer.stop(0);
            try (var stream = java.nio.file.Files.walk(tempDir)) {
                stream.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                    try {
                        java.nio.file.Files.deleteIfExists(p);
                    } catch (Exception ignored) {
                    }
                });
            }
        }
    }
}
