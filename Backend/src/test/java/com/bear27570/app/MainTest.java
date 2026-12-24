package com.bear27570.app;

import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.swing.*;
import java.awt.*;
import java.awt.geom.RoundRectangle2D;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class MainTest {

    @Test
    void testLoadAppIconsGeneratesMultiResHiDpiHierarchy() {
        List<Image> icons = Main.loadAppIcons();
        assertThat(icons).as("App icons list should not be empty").isNotEmpty();

        int[] requiredSizes = { 16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512 };
        for (int req : requiredSizes) {
            boolean hasSize = icons.stream()
                    .anyMatch(img -> img.getWidth(null) == req && img.getHeight(null) == req);
            assertThat(hasSize).as("Should contain an icon of exact size " + req + "x" + req).isTrue();
        }
    }

    @Test
    void appendsDesktopShellQueryWhenCustomTitleBarIsMounted() {
        assertThat(Main.buildLocalAppUrl(8080, true))
                .isEqualTo("http://localhost:8080/index.html?shell=desktop");
    }

    @Test
    void keepsPlainUrlWhenCustomTitleBarIsNotMounted() {
        assertThat(Main.buildLocalAppUrl(8080, false))
                .isEqualTo("http://localhost:8080/index.html");
    }

    @Test
    void ensureJcefBundlePreservesExistingBinariesAndWritesMarker(@TempDir Path tempDir) throws Exception {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (os.contains("win")) {
            for (String f : List.of(
                    "jcef.dll", "libcef.dll", "jcef_helper.exe",
                    "icudtl.dat", "chrome_elf.dll", "v8_context_snapshot.bin")) {
                Files.writeString(tempDir.resolve(f), "stub");
            }
            Files.createDirectories(tempDir.resolve("locales"));
            Files.writeString(tempDir.resolve("locales").resolve("en-US.pak"), "stub");
        } else if (os.contains("mac")) {
            Files.writeString(tempDir.resolve("libjcef.dylib"), "stub");
        } else {
            Files.writeString(tempDir.resolve("libjcef.so"), "stub");
            Files.writeString(tempDir.resolve("libcef.so"), "stub");
            Files.writeString(tempDir.resolve("icudtl.dat"), "stub");
        }
        Path sentinel = tempDir.resolve("existing-user-cache.txt");
        Files.writeString(sentinel, "keep-me");
        Path marker = tempDir.resolve(".extracted_v3_ok");
        assertThat(Files.exists(marker)).isFalse();

        File result = Main.ensureJcefBundle(tempDir.toFile());

        assertThat(result).isEqualTo(tempDir.toFile());
        assertThat(Files.exists(sentinel)).isTrue();
        assertThat(Files.readString(sentinel)).isEqualTo("keep-me");
        assertThat(Files.exists(marker)).isTrue();
    }

    @Test
    void ensureJcefBundleRejectsPartialWindowsExtraction(@TempDir Path tempDir) throws Exception {
        Files.writeString(tempDir.resolve("jcef.dll"), "stub");
        Files.writeString(tempDir.resolve("libcef.dll"), "stub");
        assertThat(Main.hasRequiredJcefRuntimeFiles(tempDir.toFile(), true, false)).isFalse();

        Files.writeString(tempDir.resolve("jcef_helper.exe"), "stub");
        Files.writeString(tempDir.resolve("icudtl.dat"), "stub");
        Files.writeString(tempDir.resolve("chrome_elf.dll"), "stub");
        Files.writeString(tempDir.resolve("v8_context_snapshot.bin"), "stub");
        assertThat(Main.hasRequiredJcefRuntimeFiles(tempDir.toFile(), true, false)).isFalse();

        Files.createDirectories(tempDir.resolve("locales"));
        assertThat(Main.hasRequiredJcefRuntimeFiles(tempDir.toFile(), true, false)).isFalse();

        Files.writeString(tempDir.resolve("locales").resolve("en-US.pak"), "stub");
        assertThat(Main.hasRequiredJcefRuntimeFiles(tempDir.toFile(), true, false)).isTrue();
    }

    @Test
    void createDownloadHandlerCancelsDownloadOnDialogDismiss() {
        AtomicReference<String> continuedPath = new AtomicReference<>();
        AtomicBoolean itemCancelled = new AtomicBoolean(false);
        AtomicBoolean isCanceledFlag = new AtomicBoolean(false);
        AtomicReference<File> nextChosen = new AtomicReference<>(null);

        var handler = Main.createDownloadHandler(name -> nextChosen.get(), Runnable::run);

        var item = (org.cef.callback.CefDownloadItem) java.lang.reflect.Proxy.newProxyInstance(
                MainTest.class.getClassLoader(),
                new Class<?>[]{ org.cef.callback.CefDownloadItem.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "getId" -> 42;
                    case "isCanceled" -> isCanceledFlag.get();
                    case "isComplete" -> false;
                    default -> null;
                }
        );
        var beforeCb = (org.cef.callback.CefBeforeDownloadCallback) java.lang.reflect.Proxy.newProxyInstance(
                MainTest.class.getClassLoader(),
                new Class<?>[]{ org.cef.callback.CefBeforeDownloadCallback.class },
                (proxy, method, args) -> {
                    if ("Continue".equals(method.getName())) {
                        continuedPath.set((String) args[0]);
                    }
                    return null;
                }
        );
        var itemCb = (org.cef.callback.CefDownloadItemCallback) java.lang.reflect.Proxy.newProxyInstance(
                MainTest.class.getClassLoader(),
                new Class<?>[]{ org.cef.callback.CefDownloadItemCallback.class },
                (proxy, method, args) -> {
                    if ("cancel".equals(method.getName())) {
                        itemCancelled.set(true);
                        isCanceledFlag.set(true);
                    }
                    return null;
                }
        );

        // 1. User cancels save dialog -> releases native callback with "" AND cancels item in onDownloadUpdated
        handler.onBeforeDownload(null, item, "export.csv", beforeCb);
        assertThat(continuedPath.get()).isEqualTo("");
        handler.onDownloadUpdated(null, item, itemCb);
        assertThat(itemCancelled.get()).isTrue();

        // 2. Subsequent approved download proceeds to chosen path without cancellation
        itemCancelled.set(false);
        isCanceledFlag.set(false);
        File chosen = new File("C:\\tmp\\report.csv");
        nextChosen.set(chosen);
        handler.onBeforeDownload(null, item, "report.csv", beforeCb);
        assertThat(continuedPath.get()).isEqualTo(chosen.getAbsolutePath());
        handler.onDownloadUpdated(null, item, itemCb);
        assertThat(itemCancelled.get()).isFalse();
    }

    @Test
    void isInstalledJcefBundleCompatibleChecksLockAndBuildMeta(@TempDir Path tempDir) throws Exception {
        assertThat(Main.isInstalledJcefBundleCompatible(tempDir.toFile())).isFalse();

        me.friwi.jcefmaven.CefBuildInfo expected = me.friwi.jcefmaven.CefBuildInfo.fromClasspath();
        String currentPlatform = me.friwi.jcefmaven.EnumPlatform.getCurrentPlatform().getIdentifier();

        // Missing install.lock -> incompatible
        String matchingMeta = String.format(
                "{\"jcef_url\":\"%s\",\"release_tag\":\"%s\",\"release_url\":\"%s\",\"platform\":\"%s\"}",
                expected.getJcefUrl(), expected.getReleaseTag(), expected.getReleaseUrl(), currentPlatform);
        Files.writeString(tempDir.resolve("build_meta.json"), matchingMeta);
        assertThat(Main.isInstalledJcefBundleCompatible(tempDir.toFile())).isFalse();

        // Both install.lock and matching build_meta.json -> compatible
        Files.writeString(tempDir.resolve("install.lock"), "");
        assertThat(Main.isInstalledJcefBundleCompatible(tempDir.toFile())).isTrue();

        // Stale release_tag -> incompatible
        String staleMeta = String.format(
                "{\"jcef_url\":\"%s\",\"release_tag\":\"jcef-old+cef-100.0.0\",\"release_url\":\"%s\",\"platform\":\"%s\"}",
                expected.getJcefUrl(), expected.getReleaseUrl(), currentPlatform);
        Files.writeString(tempDir.resolve("build_meta.json"), staleMeta);
        assertThat(Main.isInstalledJcefBundleCompatible(tempDir.toFile())).isFalse();
    }

    @Test
    void updateWindowShapeAppliesRoundedCornersOnlyOnWindowsNormalState() throws Exception {
        Assumptions.assumeFalse(GraphicsEnvironment.isHeadless(), "Swing JFrame test requires non-headless display");
        boolean isWindows = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
        AtomicReference<Throwable> failure = new AtomicReference<>();

        SwingUtilities.invokeAndWait(() -> {
            JFrame frame = new JFrame("ScoutingPro27");
            try {
                int w = 700;
                int h = 450;
                frame.setUndecorated(true);
                frame.setSize(w, h);

                Main.updateWindowShape(frame);
                if (!isWindows) {
                    assertThat(frame.getShape()).isNull();
                    return;
                }

                assertThat(frame.getShape()).isNotNull();
                assertThat(frame.getShape().getBounds()).isEqualTo(new Rectangle(0, 0, w, h));
                assertThat(frame.getShape().contains(1.0, 1.0)).isFalse();
                assertThat(frame.getShape().contains(w / 2.0, h / 2.0)).isTrue();

                frame.setExtendedState(JFrame.MAXIMIZED_BOTH);
                Main.updateWindowShape(frame);
                assertThat(frame.getShape()).isNull();

                frame.setExtendedState(JFrame.NORMAL);
                Main.updateWindowShape(frame);
                assertThat(frame.getShape()).isNotNull();
                assertThat(frame.getShape().getBounds()).isEqualTo(new Rectangle(0, 0, w, h));
                assertThat(frame.getShape().contains(1.0, 1.0)).isFalse();
                assertThat(frame.getShape().contains(w / 2.0, h / 2.0)).isTrue();
            } catch (Throwable t) {
                failure.set(t);
            } finally {
                frame.dispose();
            }
        });

        if (failure.get() != null) {
            throw new AssertionError("Swing updateWindowShape check failed", failure.get());
        }
    }

    @Test
    void awaitFrontendShutdownFlushRespectsMinDrainAndTimeoutCap() {
        // 1. Latch completes promptly -> returns true and waits at least minRtcDrainMs
        CountDownLatch completedLatch = new CountDownLatch(1);
        AtomicBoolean triggered = new AtomicBoolean(false);
        long t0 = System.nanoTime();
        boolean flushed = Main.awaitFrontendShutdownFlush(() -> {
            triggered.set(true);
            completedLatch.countDown();
        }, completedLatch, 80L, 1000L);
        long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
        assertThat(triggered.get()).isTrue();
        assertThat(flushed).isTrue();
        assertThat(elapsedMs).isGreaterThanOrEqualTo(60L);

        // 2. Latch never fires -> safely returns false after maxFlushWaitMs without hanging
        CountDownLatch stuckLatch = new CountDownLatch(1);
        long t1 = System.nanoTime();
        boolean timedOutResult = Main.awaitFrontendShutdownFlush(() -> {}, stuckLatch, 0L, 120L);
        long waitElapsedMs = (System.nanoTime() - t1) / 1_000_000L;
        assertThat(timedOutResult).isFalse();
        assertThat(waitElapsedMs).isGreaterThanOrEqualTo(100L);
        assertThat(waitElapsedMs).isLessThan(1500L);
    }

    @Test
    void resolveStaticResourcePathRejectsTraversalAndEncodings() {
        assertThat(Main.resolveStaticResourcePath("/")).isEqualTo("index.html");
        assertThat(Main.resolveStaticResourcePath("")).isEqualTo("index.html");
        assertThat(Main.resolveStaticResourcePath("/index.html?shell=desktop")).isEqualTo("index.html");
        assertThat(Main.resolveStaticResourcePath("/assets/logo-bear.png")).isEqualTo("assets/logo-bear.png");

        assertThat(Main.resolveStaticResourcePath("/../db/V1__init.sql")).isNull();
        assertThat(Main.resolveStaticResourcePath("/..%2fjwt.secret")).isNull();
        assertThat(Main.resolveStaticResourcePath("/%2e%2e/secret")).isNull();
        assertThat(Main.resolveStaticResourcePath("/assets\\logo-bear.png")).isNull();
        assertThat(Main.resolveStaticResourcePath("/public//index.html")).isNull();
    }

    @Test
    void createJavalinAppServesClasspathAssetsAndPreserves404And401(@TempDir Path tempDir) {
        String prevDataDir = System.getProperty("scouting.data.dir");
        System.setProperty("scouting.data.dir", tempDir.toAbsolutePath().toString());
        com.bear27570.app.util.JwtUtil.resetForTest();
        com.bear27570.app.util.AESUtil.resetForTest();

        String dbUrl = "jdbc:h2:mem:maintest_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        org.flywaydb.core.Flyway.configure()
                .dataSource(dbUrl, "sa", "")
                .locations("classpath:db")
                .load()
                .migrate();
        org.jdbi.v3.core.Jdbi jdbi = com.bear27570.app.db.JdbiConfig.create(dbUrl, "sa", "");
        com.bear27570.app.routes.ApiRoutes apiRoutes = new com.bear27570.app.routes.ApiRoutes(jdbi);
        io.javalin.Javalin app = Main.createJavalinApp(apiRoutes);

        try {
            io.javalin.testtools.JavalinTest.test(app, (server, client) -> {
                var httpClient = java.net.http.HttpClient.newHttpClient();

                // Why: Dedicated test-resources fixture guarantees /public/* serving is verified in
                // standalone backend CI (where Vite's gitignored public/index.html is absent) without
                // shadowing the real index.html or leaking into ScoutingPro27.jar.
                var fixtureRes = client.get("/test-static-fixture.html");
                assertThat(fixtureRes.code()).isEqualTo(200);
                assertThat(fixtureRes.headers().get("Content-Type")).anyMatch(ct -> ct.startsWith("text/html"));
                assertThat(fixtureRes.body().string()).contains("SP27 Static Fixture");

                var fixtureHeadReq = java.net.http.HttpRequest.newBuilder()
                        .uri(java.net.URI.create(client.getOrigin() + "/test-static-fixture.html"))
                        .method("HEAD", java.net.http.HttpRequest.BodyPublishers.noBody())
                        .build();
                var fixtureHeadRes = httpClient.send(fixtureHeadReq, java.net.http.HttpResponse.BodyHandlers.discarding());
                assertThat(fixtureHeadRes.statusCode()).isEqualTo(200);
                assertThat(fixtureHeadRes.headers().firstValue("Content-Type"))
                        .isPresent()
                        .get().asString().startsWith("text/html");

                if (Main.class.getResource("/public/index.html") != null) {
                    var rootRes = client.get("/");
                    assertThat(rootRes.code()).isEqualTo(200);
                    assertThat(rootRes.headers().get("Content-Type")).anyMatch(ct -> ct.startsWith("text/html"));
                    assertThat(rootRes.body().string()).contains("<!DOCTYPE html>");

                    var indexRes = client.get("/index.html?shell=desktop");
                    assertThat(indexRes.code()).isEqualTo(200);
                    assertThat(indexRes.headers().get("Content-Type")).anyMatch(ct -> ct.startsWith("text/html"));
                }

                var bearReq = java.net.http.HttpRequest.newBuilder()
                        .uri(java.net.URI.create(client.getOrigin() + "/assets/logo-bear.png"))
                        .GET()
                        .build();
                var bearRes = httpClient.send(bearReq, java.net.http.HttpResponse.BodyHandlers.ofByteArray());
                assertThat(bearRes.statusCode()).isEqualTo(200);
                assertThat(bearRes.headers().firstValue("Content-Type")).hasValue("image/png");
                byte[] pngBytes = bearRes.body();
                assertThat(pngBytes.length).isGreaterThan(8);
                assertThat(pngBytes[0]).isEqualTo((byte) 0x89);
                assertThat(pngBytes[1]).isEqualTo((byte) 'P');
                assertThat(pngBytes[2]).isEqualTo((byte) 'N');
                assertThat(pngBytes[3]).isEqualTo((byte) 'G');

                var traversalEncoded = client.get("/..%2fjwt.secret");
                assertThat(traversalEncoded.code()).isEqualTo(404);

                var traversalDb = client.get("/db/V1__init.sql");
                assertThat(traversalDb.code()).isEqualTo(404);

                var missing = client.get("/does-not-exist");
                assertThat(missing.code()).isEqualTo(404);
                assertThat(missing.body().string()).contains("Endpoint GET /does-not-exist not found");

                var unauthApi = client.get("/api/nonexistent");
                assertThat(unauthApi.code()).isEqualTo(401);
            });
        } finally {
            apiRoutes.shutdown();
            com.bear27570.app.db.JdbiConfig.closeDataSources();
            com.bear27570.app.util.JwtUtil.resetForTest();
            com.bear27570.app.util.AESUtil.resetForTest();
            if (prevDataDir == null) {
                System.clearProperty("scouting.data.dir");
            } else {
                System.setProperty("scouting.data.dir", prevDataDir);
            }
        }
    }
}
