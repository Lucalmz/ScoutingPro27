package com.bear27570.app.util;

import com.bear27570.app.Main;
import com.bear27570.app.db.AppConfig;
import com.bear27570.app.util.ai.AiProxyResolver;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.awt.Desktop;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.Locale;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Checks GitHub Releases for newer desktop builds, silently downloads and SHA-256-verifies
 * platform installers in the background, and launches a detached OS upgrade helper on demand.
 */
public class AppUpdateService {
    private static final Logger logger = LoggerFactory.getLogger(AppUpdateService.class);

    public static final String DEFAULT_REPO = "Lucalmz/ScoutingPro27";
    public static final String DEFAULT_LATEST_RELEASE_API_URL =
            "https://api.github.com/repos/" + DEFAULT_REPO + "/releases/latest";
    public static final String DEFAULT_PORTAL_LATEST_API_URL =
            "https://scoutingpro27.pages.dev/api/latest-release";
    public static final String DEFAULT_RELEASES_PAGE_URL =
            "https://github.com/" + DEFAULT_REPO + "/releases/latest";
    public static final java.util.List<String> ALLOWED_MIRROR_PREFIXES = java.util.List.of(
            "https://gh-proxy.com/",
            "https://hk.gh-proxy.com/",
            "https://gh-proxy.org/",
            "https://v6.gh-proxy.com/"
    );
    public static final java.util.List<MirrorEntry> DEFAULT_DOWNLOAD_MIRRORS = java.util.List.of(
            new MirrorEntry("github", ""),
            new MirrorEntry("gh-proxy.com", "https://gh-proxy.com/"),
            new MirrorEntry("hk.gh-proxy.com", "https://hk.gh-proxy.com/"),
            new MirrorEntry("gh-proxy.org", "https://gh-proxy.org/"),
            new MirrorEntry("v6.gh-proxy.com", "https://v6.gh-proxy.com/")
    );
    public static final long CACHE_TTL_MS = 10L * 60L * 1000L;
    public static final int MAX_RELEASE_NOTES_CHARS = 8_192;
    public static final long MAX_INSTALLER_BYTES = 512L * 1024L * 1024L;
    public static final int MAX_SUMS_BYTES = 256 * 1024;
    private static final int MAX_REDIRECTS = 5;
    private static final long PROGRESS_BYTES_STEP = 256L * 1024L;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(8);
    private static final Duration MIRROR_CONNECT_TIMEOUT = Duration.ofSeconds(8);
    private static final Duration SUMS_CONFIRM_CONNECT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration DOWNLOAD_READ_TIMEOUT = Duration.ofMinutes(3);
    private static final String ALLOWED_RELEASES_PREFIX = "/" + DEFAULT_REPO.toLowerCase(Locale.ROOT) + "/releases";
    private static final Pattern POM_VERSION_PATTERN = Pattern.compile("<version>\\s*([^<\\s]+)\\s*</version>");
    private static final Pattern SHA256_LINE_PATTERN = Pattern.compile("^([0-9a-fA-F]{64})\\s+\\*?(.+)$");
    private static final Set<String> STALE_EXTENSIONS = Set.of(
            ".msi", ".exe", ".dmg", ".pkg", ".appimage", ".deb", ".tar.gz", ".part", ".sha256"
    );

    public record FetchResponse(int statusCode, String body) {}

    public record MirrorEntry(String id, String prefix) {}

    public record SelectedAsset(String name, String downloadUrl, Long sizeBytes) {}

    public record UpdateCheckResult(
            String status,
            String currentVersion,
            String latestVersion,
            boolean hasUpdate,
            String os,
            String releaseName,
            String releaseNotes,
            String publishedAt,
            String releaseUrl,
            String assetName,
            String assetDownloadUrl,
            Long assetSizeBytes,
            String sha256SumsUrl,
            long checkedAt,
            boolean cached,
            String error
    ) {
        UpdateCheckResult asCachedCopy() {
            return new UpdateCheckResult(
                    status,
                    currentVersion,
                    latestVersion,
                    hasUpdate,
                    os,
                    releaseName,
                    releaseNotes,
                    publishedAt,
                    releaseUrl,
                    assetName,
                    assetDownloadUrl,
                    assetSizeBytes,
                    sha256SumsUrl,
                    checkedAt,
                    true,
                    error
            );
        }
    }

    public record DownloadState(
            String phase,
            String version,
            String assetName,
            long bytesDownloaded,
            long totalBytes,
            int percent,
            boolean readyToInstall,
            String sha256,
            String source,
            String errorCode,
            String error
    ) {
        static DownloadState idle() {
            return new DownloadState("idle", null, null, 0L, -1L, 0, false, null, null, null, null);
        }
    }

    public record ApplyUpdateResult(
            boolean ok,
            boolean restarting,
            String version,
            String assetName,
            String strategy,
            String errorCode,
            String error
    ) {}

    @FunctionalInterface
    public interface UpgradeLauncher {
        String launch(Path installerPath, String osType, Path updatesDir, long currentPid, String currentCommand)
                throws IOException;
    }

    private final Supplier<String> versionSupplier;
    private final Supplier<String> osSupplier;
    private final Function<String, FetchResponse> fetcher;
    private final LongSupplier clock;
    private final String apiUrl;
    private final String releasePageUrl;
    private final String portalApiUrl;
    private final java.util.List<MirrorEntry> downloadMirrors;
    private final Supplier<Path> updatesDirSupplier;
    private final UpgradeLauncher upgradeLauncher;
    private final boolean allowLoopbackForTest;
    private final boolean enableWebFallbackOnRateLimit;
    private final ExecutorService downloadExecutor;

    private UpdateCheckResult cachedResult;
    private long cachedAtMs;
    private volatile DownloadState downloadState = DownloadState.idle();
    private Path stagedFilePath;
    private String stagedExpectedSha256;
    private String stagedVersion;
    private String stagedAssetName;
    private String stagedOsType;

    public AppUpdateService() {
        this(
                AppUpdateService::resolveCurrentVersion,
                NetworkUtil::getOsType,
                AppUpdateService::fetchViaHttp,
                System::currentTimeMillis,
                DEFAULT_LATEST_RELEASE_API_URL,
                DEFAULT_RELEASES_PAGE_URL,
                () -> AppConfig.resolveUpdatesDir().toPath(),
                AppUpdateService::launchDefaultPlatformUpgrader,
                false,
                true,
                DEFAULT_PORTAL_LATEST_API_URL,
                DEFAULT_DOWNLOAD_MIRRORS
        );
    }

    public AppUpdateService(
            Supplier<String> versionSupplier,
            Supplier<String> osSupplier,
            Function<String, FetchResponse> fetcher,
            LongSupplier clock,
            String apiUrl,
            String releasePageUrl
    ) {
        this(
                versionSupplier,
                osSupplier,
                fetcher,
                clock,
                apiUrl,
                releasePageUrl,
                () -> AppConfig.resolveUpdatesDir().toPath(),
                AppUpdateService::launchDefaultPlatformUpgrader,
                false,
                false,
                null,
                java.util.List.of(new MirrorEntry("github", ""))
        );
    }

    AppUpdateService(
            Supplier<String> versionSupplier,
            Supplier<String> osSupplier,
            Function<String, FetchResponse> fetcher,
            LongSupplier clock,
            String apiUrl,
            String releasePageUrl,
            Supplier<Path> updatesDirSupplier,
            UpgradeLauncher upgradeLauncher,
            boolean allowLoopbackForTest
    ) {
        this(
                versionSupplier,
                osSupplier,
                fetcher,
                clock,
                apiUrl,
                releasePageUrl,
                updatesDirSupplier,
                upgradeLauncher,
                allowLoopbackForTest,
                false,
                null,
                java.util.List.of(new MirrorEntry("github", ""))
        );
    }

    AppUpdateService(
            Supplier<String> versionSupplier,
            Supplier<String> osSupplier,
            Function<String, FetchResponse> fetcher,
            LongSupplier clock,
            String apiUrl,
            String releasePageUrl,
            Supplier<Path> updatesDirSupplier,
            UpgradeLauncher upgradeLauncher,
            boolean allowLoopbackForTest,
            boolean enableWebFallbackOnRateLimit
    ) {
        this(
                versionSupplier,
                osSupplier,
                fetcher,
                clock,
                apiUrl,
                releasePageUrl,
                updatesDirSupplier,
                upgradeLauncher,
                allowLoopbackForTest,
                enableWebFallbackOnRateLimit,
                null,
                java.util.List.of(new MirrorEntry("github", ""))
        );
    }

    AppUpdateService(
            Supplier<String> versionSupplier,
            Supplier<String> osSupplier,
            Function<String, FetchResponse> fetcher,
            LongSupplier clock,
            String apiUrl,
            String releasePageUrl,
            Supplier<Path> updatesDirSupplier,
            UpgradeLauncher upgradeLauncher,
            boolean allowLoopbackForTest,
            boolean enableWebFallbackOnRateLimit,
            String portalApiUrl,
            java.util.List<MirrorEntry> downloadMirrors
    ) {
        this.versionSupplier = versionSupplier;
        this.osSupplier = osSupplier;
        this.fetcher = fetcher;
        this.clock = clock;
        this.apiUrl = apiUrl;
        this.releasePageUrl = releasePageUrl;
        this.updatesDirSupplier = updatesDirSupplier;
        this.upgradeLauncher = upgradeLauncher;
        this.allowLoopbackForTest = allowLoopbackForTest;
        this.enableWebFallbackOnRateLimit = enableWebFallbackOnRateLimit;
        this.portalApiUrl = portalApiUrl;
        this.downloadMirrors = (downloadMirrors == null || downloadMirrors.isEmpty())
                ? java.util.List.of(new MirrorEntry("github", ""))
                : java.util.List.copyOf(downloadMirrors);
        this.downloadExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "app-update-downloader");
            t.setDaemon(true);
            return t;
        });
    }

    public void shutdown() {
        downloadExecutor.shutdownNow();
    }

    /**
     * Resolves the running desktop version in deterministic priority order:
     * jpackage system property -> JAR Manifest Implementation-Version -> pom.properties -> local pom.xml.
     */
    public static String resolveCurrentVersion() {
        String sysProp = normalizeRawVersion(System.getProperty("scouting.app.version"));
        if (sysProp != null) {
            return sysProp;
        }

        Package pkg = Main.class.getPackage();
        if (pkg != null) {
            String impl = normalizeRawVersion(pkg.getImplementationVersion());
            if (impl != null) {
                return impl;
            }
        }

        try (InputStream in = AppUpdateService.class.getResourceAsStream(
                "/META-INF/maven/io.github.bear27570.scoutingpro27/Backend/pom.properties")) {
            if (in != null) {
                Properties props = new Properties();
                props.load(in);
                String propVer = normalizeRawVersion(props.getProperty("version"));
                if (propVer != null) {
                    return propVer;
                }
            }
        } catch (IOException ignored) {
        }

        for (Path candidate : new Path[]{Path.of("Backend", "pom.xml"), Path.of("pom.xml")}) {
            String pomVer = readProjectVersionFromPom(candidate);
            if (pomVer != null) {
                return pomVer;
            }
        }

        return "0.0.0";
    }

    private static String normalizeRawVersion(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        if (trimmed.startsWith("v") || trimmed.startsWith("V")) {
            trimmed = trimmed.substring(1).trim();
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String readProjectVersionFromPom(Path pomPath) {
        try {
            if (!Files.isRegularFile(pomPath)) return null;
            String xml = Files.readString(pomPath, StandardCharsets.UTF_8);
            // Why: Only inspect the top-level <project> header before <properties>/<dependencies>
            // so a dependency's <version> is never mistaken for ScoutingPro27's own version.
            int cutIdx = xml.length();
            for (String section : new String[]{"<properties>", "<dependencies>", "<build>"}) {
                int idx = xml.indexOf(section);
                if (idx >= 0 && idx < cutIdx) {
                    cutIdx = idx;
                }
            }
            String header = xml.substring(0, cutIdx);
            Matcher matcher = POM_VERSION_PATTERN.matcher(header);
            if (matcher.find()) {
                return normalizeRawVersion(matcher.group(1));
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /**
     * Compares two SemVer strings (supports optional leading 'v', '+build' metadata, and '-prerelease').
     * Returns negative if a < b, 0 if equal, positive if a > b.
     */
    public static int compareSemver(String rawA, String rawB) {
        ParsedSemver a = ParsedSemver.parse(rawA);
        ParsedSemver b = ParsedSemver.parse(rawB);

        int maxCore = Math.max(a.core.length, b.core.length);
        for (int i = 0; i < maxCore; i++) {
            int segA = i < a.core.length ? a.core[i] : 0;
            int segB = i < b.core.length ? b.core[i] : 0;
            if (segA != segB) {
                return Integer.compare(segA, segB);
            }
        }

        boolean aPre = a.prerelease.length > 0;
        boolean bPre = b.prerelease.length > 0;
        if (!aPre && !bPre) return 0;
        if (!aPre) return 1;
        if (!bPre) return -1;

        int minPre = Math.min(a.prerelease.length, b.prerelease.length);
        for (int i = 0; i < minPre; i++) {
            String pa = a.prerelease[i];
            String pb = b.prerelease[i];
            if (pa.equals(pb)) continue;
            boolean na = isDigitsOnly(pa);
            boolean nb = isDigitsOnly(pb);
            if (na && nb) {
                try {
                    return Long.compare(Long.parseLong(pa), Long.parseLong(pb));
                } catch (NumberFormatException ignored) {
                    return pa.compareTo(pb);
                }
            }
            // Per SemVer 2.0.0 §11.4.3, numeric identifiers always have lower precedence than non-numeric.
            if (na) return -1;
            if (nb) return 1;
            return pa.compareTo(pb);
        }
        return Integer.compare(a.prerelease.length, b.prerelease.length);
    }

    private static boolean isDigitsOnly(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    private record ParsedSemver(int[] core, String[] prerelease) {
        static ParsedSemver parse(String raw) {
            String clean = normalizeRawVersion(raw);
            if (clean == null) {
                return new ParsedSemver(new int[]{0, 0, 0}, new String[0]);
            }
            int plusIdx = clean.indexOf('+');
            if (plusIdx >= 0) {
                clean = clean.substring(0, plusIdx);
            }
            String corePart = clean;
            String prePart = "";
            int dashIdx = clean.indexOf('-');
            if (dashIdx >= 0) {
                corePart = clean.substring(0, dashIdx);
                prePart = clean.substring(dashIdx + 1);
            }
            String[] coreTokens = corePart.split("\\.");
            int len = Math.max(3, coreTokens.length);
            int[] core = new int[len];
            for (int i = 0; i < coreTokens.length; i++) {
                String tok = coreTokens[i].trim();
                try {
                    core[i] = tok.isEmpty() ? 0 : Math.max(0, Integer.parseInt(tok));
                } catch (NumberFormatException e) {
                    core[i] = 0;
                }
            }
            String[] pre = prePart.isBlank() ? new String[0] : prePart.split("\\.");
            return new ParsedSemver(core, pre);
        }
    }

    /**
     * Strict allowlist for opening external update URLs in the OS browser.
     * Prevents turning the loopback helper endpoint into an arbitrary URL / file launcher.
     */
    public static boolean isAllowedExternalReleaseUrl(String rawUrl) {
        return isDirectAllowedReleaseOrDownloadUrl(rawUrl, false);
    }

    static boolean isAllowedReleaseOrDownloadUrl(String rawUrl, boolean allowLoopbackForTest) {
        if (rawUrl == null || rawUrl.isBlank()) return false;
        String trimmed = rawUrl.trim();
        if (DEFAULT_PORTAL_LATEST_API_URL.equalsIgnoreCase(trimmed)) {
            return true;
        }
        // Why: Only allow curated China proxy prefixes wrapping an official GitHub Releases HTTPS URL
        // (no double wrapping, no arbitrary hosts, no userInfo or traversal).
        for (String prefix : ALLOWED_MIRROR_PREFIXES) {
            if (trimmed.length() > prefix.length()
                    && trimmed.regionMatches(true, 0, prefix, 0, prefix.length())) {
                String inner = trimmed.substring(prefix.length());
                if (inner.contains("..") || !inner.regionMatches(true, 0, "https://", 0, 8)) {
                    return false;
                }
                return isDirectAllowedReleaseOrDownloadUrl(inner, false);
            }
        }
        return isDirectAllowedReleaseOrDownloadUrl(trimmed, allowLoopbackForTest);
    }

    private static boolean isDirectAllowedReleaseOrDownloadUrl(String rawUrl, boolean allowLoopbackForTest) {
        if (rawUrl == null || rawUrl.isBlank()) return false;
        URI uri;
        try {
            uri = URI.create(rawUrl.trim());
        } catch (Exception e) {
            return false;
        }
        String scheme = uri.getScheme();
        if (scheme == null) {
            return false;
        }
        if (uri.getRawUserInfo() != null) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            return false;
        }
        String lowerHost = host.toLowerCase(Locale.ROOT);
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);
        if (allowLoopbackForTest
                && "http".equals(lowerScheme)
                && ("127.0.0.1".equals(lowerHost) || "localhost".equals(lowerHost))) {
            return true;
        }
        if (!"https".equals(lowerScheme)) {
            return false;
        }
        if ("objects.githubusercontent.com".equals(lowerHost)
                || "release-assets.githubusercontent.com".equals(lowerHost)) {
            return true;
        }
        if ("github.com".equals(lowerHost)) {
            String path = uri.getPath();
            if (path == null) return false;
            String lowerPath = path.toLowerCase(Locale.ROOT);
            return lowerPath.equals(ALLOWED_RELEASES_PREFIX)
                    || lowerPath.startsWith(ALLOWED_RELEASES_PREFIX + "/");
        }
        return false;
    }

    static SelectedAsset selectPlatformAsset(JsonArray assets, String osType) {
        return selectPlatformAsset(assets, osType, false);
    }

    static SelectedAsset selectPlatformAsset(JsonArray assets, String osType, boolean allowLoopbackForTest) {
        if (assets == null || assets.isEmpty()) {
            return null;
        }
        String normalizedOs = osType == null ? "unknown" : osType.trim().toLowerCase(Locale.ROOT);
        SelectedAsset best = null;
        int bestPriority = Integer.MAX_VALUE;

        for (JsonElement el : assets) {
            if (!el.isJsonObject()) continue;
            JsonObject obj = el.getAsJsonObject();
            String name = getString(obj, "name");
            String url = getString(obj, "browser_download_url");
            if (name == null || name.isBlank()) continue;

            String lowerName = name.toLowerCase(Locale.ROOT);
            int priority = scoreAssetPriority(lowerName, normalizedOs);
            if (priority >= bestPriority) continue;

            String safeUrl = isAllowedReleaseOrDownloadUrl(url, allowLoopbackForTest) ? url.trim() : null;
            Long size = obj.has("size") && obj.get("size").isJsonPrimitive()
                    ? obj.get("size").getAsLong()
                    : null;
            bestPriority = priority;
            best = new SelectedAsset(name, safeUrl, size);
        }
        return best;
    }

    static SelectedAsset selectSha256SumsAsset(JsonArray assets, boolean allowLoopbackForTest) {
        if (assets == null || assets.isEmpty()) {
            return null;
        }
        for (JsonElement el : assets) {
            if (!el.isJsonObject()) continue;
            JsonObject obj = el.getAsJsonObject();
            String name = getString(obj, "name");
            if (name == null) continue;
            String lower = name.trim().toLowerCase(Locale.ROOT);
            if (!"sha256sums.txt".equals(lower) && !"sha256sums".equals(lower)) continue;
            String url = getString(obj, "browser_download_url");
            if (!isAllowedReleaseOrDownloadUrl(url, allowLoopbackForTest)) continue;
            Long size = obj.has("size") && obj.get("size").isJsonPrimitive()
                    ? obj.get("size").getAsLong()
                    : null;
            return new SelectedAsset(name.trim(), url.trim(), size);
        }
        return null;
    }

    public static String parseSha256Sums(String sumsText, String targetAssetName) {
        if (sumsText == null || targetAssetName == null || targetAssetName.isBlank()) {
            return null;
        }
        String wantName = targetAssetName.trim();
        String[] lines = sumsText.split("\\R");
        for (String line : lines) {
            Matcher m = SHA256_LINE_PATTERN.matcher(line.trim());
            if (!m.matches()) continue;
            String hash = m.group(1).toLowerCase(Locale.ROOT);
            String filePart = m.group(2).trim();
            int slash = Math.max(filePart.lastIndexOf('/'), filePart.lastIndexOf('\\'));
            if (slash >= 0) {
                filePart = filePart.substring(slash + 1);
            }
            if (wantName.equals(filePart)) {
                return hash;
            }
        }
        return null;
    }

    private static int scoreAssetPriority(String lowerName, String osType) {
        return switch (osType) {
            case "windows" -> {
                if (lowerName.endsWith(".msi") && lowerName.contains("win")) yield 1;
                if (lowerName.endsWith(".msi")) yield 2;
                if (lowerName.endsWith(".exe")) yield 3;
                yield Integer.MAX_VALUE;
            }
            case "macos" -> {
                if (lowerName.endsWith(".dmg") && (lowerName.contains("mac") || lowerName.contains("arm64"))) yield 1;
                if (lowerName.endsWith(".dmg")) yield 2;
                if (lowerName.endsWith(".pkg")) yield 3;
                yield Integer.MAX_VALUE;
            }
            case "linux" -> {
                if (lowerName.endsWith(".appimage")) yield 1;
                if (lowerName.endsWith(".deb")) yield 2;
                if (lowerName.endsWith(".tar.gz")) yield 3;
                yield Integer.MAX_VALUE;
            }
            default -> Integer.MAX_VALUE;
        };
    }

    public synchronized UpdateCheckResult checkForUpdate(boolean force) {
        long now = clock.getAsLong();
        if (!force && cachedResult != null && (now - cachedAtMs) >= 0 && (now - cachedAtMs) < CACHE_TTL_MS) {
            return cachedResult.asCachedCopy();
        }

        String currentVersion = normalizeRawVersion(versionSupplier.get());
        if (currentVersion == null) {
            currentVersion = "0.0.0";
        }
        String osType = osSupplier.get();
        if (osType == null || osType.isBlank()) {
            osType = "unknown";
        }

        FetchResponse resp;
        try {
            resp = fetcher.apply(apiUrl);
        } catch (Exception e) {
            logger.debug("[AppUpdate] Failed to reach GitHub Releases API: {}", e.getMessage());
            UpdateCheckResult fallback = tryResolveMetadataFallbacks(currentVersion, osType, now);
            if (fallback != null) {
                return fallback;
            }
            // Do not cache transient offline failures so users can immediately retry after reconnecting.
            return new UpdateCheckResult(
                    "offline",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    e.getMessage() != null ? e.getMessage() : "Network unreachable"
            );
        }

        if (resp == null) {
            UpdateCheckResult fallback = tryResolveMetadataFallbacks(currentVersion, osType, now);
            if (fallback != null) {
                return fallback;
            }
            return new UpdateCheckResult(
                    "offline",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    "Empty response"
            );
        }

        int code = resp.statusCode();
        if (code == 404) {
            UpdateCheckResult noRel = new UpdateCheckResult(
                    "no_releases",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    null
            );
            cachedResult = noRel;
            cachedAtMs = now;
            cleanupStaleInstallersIfIdle();
            return noRel;
        }

        if (code == 403 || code == 429) {
            UpdateCheckResult fallback = tryResolveMetadataFallbacks(currentVersion, osType, now);
            if (fallback != null) {
                return fallback;
            }
            return new UpdateCheckResult(
                    "rate_limited",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    "GitHub API rate limit reached"
            );
        }

        if (code >= 500) {
            UpdateCheckResult fallback = tryResolveMetadataFallbacks(currentVersion, osType, now);
            if (fallback != null) {
                return fallback;
            }
        }

        if (code < 200 || code >= 300 || resp.body() == null || resp.body().isBlank()) {
            return new UpdateCheckResult(
                    "error",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    "Unexpected HTTP status " + code
            );
        }

        JsonObject json;
        try {
            JsonElement el = JsonParser.parseString(resp.body());
            if (!el.isJsonObject()) {
                throw new IllegalStateException("GitHub release payload is not a JSON object");
            }
            json = el.getAsJsonObject();
        } catch (Exception e) {
            return new UpdateCheckResult(
                    "error",
                    currentVersion,
                    null,
                    false,
                    osType,
                    null,
                    null,
                    null,
                    releasePageUrl,
                    null,
                    null,
                    null,
                    null,
                    now,
                    false,
                    "Malformed release metadata"
            );
        }

        String tagName = getString(json, "tag_name");
        String latestVersion = normalizeRawVersion(tagName);
        boolean draft = getBoolean(json, "draft");
        boolean prerelease = getBoolean(json, "prerelease");
        String releaseName = getString(json, "name");
        String body = getString(json, "body");
        if (body != null && body.length() > MAX_RELEASE_NOTES_CHARS) {
            body = body.substring(0, MAX_RELEASE_NOTES_CHARS);
        }
        String publishedAt = getString(json, "published_at");
        String htmlUrl = getString(json, "html_url");
        String safeReleaseUrl = isAllowedReleaseOrDownloadUrl(htmlUrl, allowLoopbackForTest)
                ? htmlUrl.trim()
                : releasePageUrl;

        JsonArray assets = json.has("assets") && json.get("assets").isJsonArray()
                ? json.getAsJsonArray("assets")
                : null;
        SelectedAsset asset = selectPlatformAsset(assets, osType, allowLoopbackForTest);
        SelectedAsset sumsAsset = selectSha256SumsAsset(assets, allowLoopbackForTest);

        boolean hasUpdate = !draft
                && !prerelease
                && latestVersion != null
                && compareSemver(latestVersion, currentVersion) > 0;
        String status = hasUpdate ? "update_available" : "up_to_date";

        UpdateCheckResult result = new UpdateCheckResult(
                status,
                currentVersion,
                latestVersion,
                hasUpdate,
                osType,
                releaseName,
                body,
                publishedAt,
                safeReleaseUrl,
                asset != null ? asset.name() : null,
                asset != null ? asset.downloadUrl() : null,
                asset != null ? asset.sizeBytes() : null,
                sumsAsset != null ? sumsAsset.downloadUrl() : null,
                now,
                false,
                null
        );
        cachedResult = result;
        cachedAtMs = now;

        if (!hasUpdate) {
            cleanupStaleInstallersIfIdle();
        }
        return result;
    }

    public DownloadState getDownloadState() {
        return downloadState;
    }

    public DownloadState startBackgroundDownload(boolean force) {
        UpdateCheckResult info;
        synchronized (this) {
            info = (force || cachedResult == null) ? null : cachedResult;
        }
        if (info == null) {
            info = checkForUpdate(force);
        }

        synchronized (this) {
            if (!info.hasUpdate()) {
                return downloadState;
            }
            String assetName = info.assetName();
            String assetUrl = info.assetDownloadUrl();
            if (assetName == null || assetName.isBlank() || assetUrl == null || assetUrl.isBlank()) {
                DownloadState err = new DownloadState(
                        "error", info.latestVersion(), assetName, 0L, -1L, 0, false, null, null,
                        "NO_UPDATE_ASSET", "No matching installer asset available for " + info.os()
                );
                downloadState = err;
                return err;
            }

            DownloadState current = downloadState;
            String targetVersion = info.latestVersion();
            if (targetVersion != null && targetVersion.equals(current.version())) {
                if ("downloading".equals(current.phase())
                        || "verifying".equals(current.phase())
                        || "installing".equals(current.phase())) {
                    return current;
                }
                if ("ready".equals(current.phase())
                        && stagedFilePath != null
                        && Files.isRegularFile(stagedFilePath)) {
                    return current;
                }
            }

            if (!isDirectAllowedReleaseOrDownloadUrl(assetUrl, allowLoopbackForTest)) {
                DownloadState err = new DownloadState(
                        "error", targetVersion, assetName, 0L, -1L, 0, false, null, null,
                        "DISALLOWED_URL", "Refusing untrusted installer download URL"
                );
                downloadState = err;
                return err;
            }

            String sumsUrl = info.sha256SumsUrl();
            if (sumsUrl == null || sumsUrl.isBlank()
                    || !isDirectAllowedReleaseOrDownloadUrl(sumsUrl, allowLoopbackForTest)) {
                // Why: Fail-closed when SHA256SUMS.txt is absent; never stage or execute unverified binaries.
                DownloadState err = new DownloadState(
                        "error", targetVersion, assetName, 0L, -1L, 0, false, null, null,
                        "SHA256_MISSING", "Release is missing SHA256SUMS.txt"
                );
                downloadState = err;
                return err;
            }

            long totalHint = info.assetSizeBytes() != null && info.assetSizeBytes() > 0L
                    ? info.assetSizeBytes()
                    : -1L;
            DownloadState starting = new DownloadState(
                    "downloading", targetVersion, assetName, 0L, totalHint, 0, false, null, null, null, null
            );
            downloadState = starting;
            stagedFilePath = null;
            stagedExpectedSha256 = null;
            stagedVersion = null;
            stagedAssetName = null;
            stagedOsType = null;

            final UpdateCheckResult finalInfo = info;
            downloadExecutor.submit(() -> runDownloadTask(finalInfo));
            return starting;
        }
    }

    private void runDownloadTask(UpdateCheckResult info) {
        String version = info.latestVersion();
        String assetName = info.assetName();
        String assetUrl = info.assetDownloadUrl();
        String sumsUrl = info.sha256SumsUrl();
        long totalHint = info.assetSizeBytes() != null && info.assetSizeBytes() > 0L ? info.assetSizeBytes() : -1L;

        Path partFile = null;
        try {
            Path updatesDir = updatesDirSupplier.get().toAbsolutePath().normalize();
            Files.createDirectories(updatesDir);
            String safeName = sanitizeFileName(assetName);
            Path finalFile = resolveContainedChild(updatesDir, safeName);
            partFile = resolveContainedChild(updatesDir, safeName + ".part");
            Path sidecarFile = resolveContainedChild(updatesDir, safeName + ".sha256");

            ChecksumResolution checksum = fetchExpectedSha256AcrossMirrors(sumsUrl, assetName);
            String expectedSha256 = checksum.sha256();

            // Fast path: if a complete verified installer is already on disk, skip re-downloading.
            if (Files.isRegularFile(finalFile)) {
                downloadState = new DownloadState(
                        "verifying", version, assetName,
                        Files.size(finalFile), Files.size(finalFile), 100, false, null,
                        checksum.source(), null, null
                );
                String existingSha = computeFileSha256(finalFile);
                if (existingSha.equalsIgnoreCase(expectedSha256)) {
                    writeSidecar(sidecarFile, existingSha, version);
                    cleanupOtherFiles(updatesDir, Set.of(safeName, safeName + ".sha256"));
                    markReady(version, assetName, info.os(), finalFile, existingSha,
                            Files.size(finalFile), checksum.source());
                    return;
                }
                Files.deleteIfExists(finalFile);
                Files.deleteIfExists(sidecarFile);
            }

            java.util.List<MirrorEntry> candidates = candidateMirrorsForUrl(assetUrl);
            String lastErrorCode = "DOWNLOAD_FAILED";
            String lastErrorMsg = "All download mirrors failed";

            for (MirrorEntry mirror : candidates) {
                String candidateUrl = mirror.prefix().isEmpty() ? assetUrl : mirror.prefix() + assetUrl;
                deleteQuietly(partFile);
                downloadState = new DownloadState(
                        "downloading", version, assetName, 0L, totalHint, 0, false, null,
                        mirror.id(), null, null
                );
                try {
                    String actualSha256 = downloadStreamWithAllowedRedirects(
                            candidateUrl, partFile, version, assetName, totalHint, mirror.id(),
                            MIRROR_CONNECT_TIMEOUT
                    );
                    long finalSize = Files.size(partFile);
                    downloadState = new DownloadState(
                            "verifying", version, assetName, finalSize, finalSize, 100, false, null,
                            mirror.id(), null, null
                    );
                    if (!actualSha256.equalsIgnoreCase(expectedSha256)) {
                        deleteQuietly(partFile);
                        lastErrorCode = "SHA256_MISMATCH";
                        lastErrorMsg = "Downloaded installer checksum mismatch from " + mirror.id();
                        logger.warn("[AppUpdate] {}", lastErrorMsg);
                        continue;
                    }
                    moveReplacing(partFile, finalFile);
                    writeSidecar(sidecarFile, actualSha256, version);
                    cleanupOtherFiles(updatesDir, Set.of(safeName, safeName + ".sha256"));
                    markReady(version, assetName, info.os(), finalFile, actualSha256,
                            Files.size(finalFile), mirror.id());
                    return;
                } catch (DisallowedUrlException e) {
                    deleteQuietly(partFile);
                    lastErrorCode = "DISALLOWED_URL";
                    lastErrorMsg = e.getMessage();
                    logger.warn("[AppUpdate] Mirror {} rejected URL: {}", mirror.id(), e.getMessage());
                } catch (InterruptedException e) {
                    deleteQuietly(partFile);
                    Thread.currentThread().interrupt();
                    setDownloadError(version, assetName, totalHint, "DOWNLOAD_FAILED",
                            "Update download interrupted");
                    return;
                } catch (Exception e) {
                    deleteQuietly(partFile);
                    lastErrorCode = "DOWNLOAD_FAILED";
                    lastErrorMsg = e.getMessage() != null && !e.getMessage().isBlank()
                            ? e.getMessage()
                            : "Update download failed from " + mirror.id();
                    logger.warn("[AppUpdate] Mirror {} failed ({}); trying next mirror.",
                            mirror.id(), lastErrorMsg);
                }
            }
            setDownloadError(version, assetName, totalHint, lastErrorCode, lastErrorMsg);
        } catch (Sha256MismatchException e) {
            deleteQuietly(partFile);
            setDownloadError(version, assetName, totalHint, "SHA256_MISMATCH", e.getMessage());
        } catch (Sha256MissingException e) {
            deleteQuietly(partFile);
            setDownloadError(version, assetName, totalHint, "SHA256_MISSING", e.getMessage());
        } catch (DisallowedUrlException e) {
            deleteQuietly(partFile);
            setDownloadError(version, assetName, totalHint, "DISALLOWED_URL", e.getMessage());
        } catch (Exception e) {
            deleteQuietly(partFile);
            String msg = e.getMessage() != null && !e.getMessage().isBlank()
                    ? e.getMessage()
                    : "Update download failed";
            String code = msg.contains("SHA256SUMS") ? "SHA256_FETCH_FAILED" : "DOWNLOAD_FAILED";
            setDownloadError(version, assetName, totalHint, code, msg);
        }
    }

    private void markReady(
            String version,
            String assetName,
            String osType,
            Path finalFile,
            String sha256,
            long sizeBytes,
            String source
    ) {
        synchronized (this) {
            stagedFilePath = finalFile;
            stagedExpectedSha256 = sha256.toLowerCase(Locale.ROOT);
            stagedVersion = version;
            stagedAssetName = assetName;
            stagedOsType = osType;
            downloadState = new DownloadState(
                    "ready", version, assetName, sizeBytes, sizeBytes, 100, true,
                    sha256.toLowerCase(Locale.ROOT), source, null, null
            );
        }
        logger.info("[AppUpdate] Verified update v{} ready to install via {}: {}", version, source, finalFile);
    }

    private void setDownloadError(String version, String assetName, long totalBytes, String code, String msg) {
        synchronized (this) {
            downloadState = new DownloadState(
                    "error", version, assetName, 0L, totalBytes, 0, false, null, null, code, msg
            );
        }
        logger.warn("[AppUpdate] Download failed ({}): {}", code, msg);
    }

    public ApplyUpdateResult applyDownloadedUpdate() {
        final Path installer;
        final String expectedSha;
        final String version;
        final String assetName;
        final String osType;

        synchronized (this) {
            DownloadState current = downloadState;
            if ("installing".equals(current.phase())) {
                return new ApplyUpdateResult(true, true, current.version(), current.assetName(),
                        "already_installing", null, null);
            }
            if (!"ready".equals(current.phase()) || stagedFilePath == null || stagedExpectedSha256 == null) {
                return new ApplyUpdateResult(false, false, current.version(), current.assetName(),
                        null, "UPDATE_NOT_READY", "No verified update is ready to install");
            }
            installer = stagedFilePath;
            expectedSha = stagedExpectedSha256;
            version = stagedVersion;
            assetName = stagedAssetName;
            osType = stagedOsType != null ? stagedOsType : osSupplier.get();
            downloadState = new DownloadState(
                    "installing", version, assetName, current.bytesDownloaded(), current.totalBytes(),
                    100, true, expectedSha, current.source(), null, null
            );
        }

        // Why: Re-hash immediately before handing off to the OS installer to defeat TOCTOU file tampering.
        if (!Files.isRegularFile(installer)) {
            synchronized (this) {
                stagedFilePath = null;
                stagedExpectedSha256 = null;
                downloadState = new DownloadState(
                        "error", version, assetName, 0L, -1L, 0, false, null, null,
                        "FILE_MISSING", "Staged update installer was removed"
                );
            }
            return new ApplyUpdateResult(false, false, version, assetName, null,
                    "FILE_MISSING", "Staged update installer was removed");
        }

        try {
            String actualSha = computeFileSha256(installer);
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                deleteQuietly(installer);
                deleteQuietly(installer.resolveSibling(installer.getFileName().toString() + ".sha256"));
                synchronized (this) {
                    stagedFilePath = null;
                    stagedExpectedSha256 = null;
                    downloadState = new DownloadState(
                            "error", version, assetName, 0L, -1L, 0, false, null, null,
                            "SHA256_MISMATCH", "Staged installer failed integrity re-check"
                    );
                }
                return new ApplyUpdateResult(false, false, version, assetName, null,
                        "SHA256_MISMATCH", "Staged installer failed integrity re-check");
            }
        } catch (IOException e) {
            synchronized (this) {
                downloadState = new DownloadState(
                        "error", version, assetName, 0L, -1L, 0, false, null, null,
                        "SHA256_MISMATCH", "Failed to verify staged installer: " + e.getMessage()
                );
            }
            return new ApplyUpdateResult(false, false, version, assetName, null,
                    "SHA256_MISMATCH", "Failed to verify staged installer");
        }

        try {
            Path updatesDir = updatesDirSupplier.get().toAbsolutePath().normalize();
            long pid = ProcessHandle.current().pid();
            String currentCmd = ProcessHandle.current().info().command().orElse("");
            String strategy = upgradeLauncher.launch(installer, osType, updatesDir, pid, currentCmd);
            return new ApplyUpdateResult(true, true, version, assetName, strategy, null, null);
        } catch (Exception e) {
            String msg = e.getMessage() != null && !e.getMessage().isBlank()
                    ? e.getMessage()
                    : "Failed to launch update helper";
            // Restore ready state so the user can retry or open GitHub Releases manually.
            long size = 0L;
            try {
                size = Files.size(installer);
            } catch (IOException ignored) {
            }
            synchronized (this) {
                downloadState = new DownloadState(
                        "ready", version, assetName, size, size, 100, true, expectedSha,
                        downloadState.source(), "INSTALL_LAUNCH_FAILED", msg
                );
            }
            return new ApplyUpdateResult(false, false, version, assetName, null,
                    "INSTALL_LAUNCH_FAILED", msg);
        }
    }

    private UpdateCheckResult tryResolveMetadataFallbacks(String currentVersion, String osType, long now) {
        if (!enableWebFallbackOnRateLimit) {
            return null;
        }
        UpdateCheckResult portal = resolveLatestReleaseViaPortalApi(currentVersion, osType, now);
        if (portal != null) {
            cachedResult = portal;
            cachedAtMs = now;
            if (!portal.hasUpdate()) {
                cleanupStaleInstallersIfIdle();
            }
            return portal;
        }
        // Why: Shared VPN/proxy egress IPs routinely exhaust GitHub REST API's 60 req/hr quota;
        // /releases/latest 302 redirect + SHA256SUMS.txt bypass the REST limit while staying allowlisted.
        UpdateCheckResult web = resolveLatestReleaseViaWebFallback(currentVersion, osType, now);
        if (web != null) {
            cachedResult = web;
            cachedAtMs = now;
            if (!web.hasUpdate()) {
                cleanupStaleInstallersIfIdle();
            }
            return web;
        }
        return null;
    }

    private UpdateCheckResult resolveLatestReleaseViaPortalApi(
            String currentVersion,
            String osType,
            long now
    ) {
        if (portalApiUrl == null || portalApiUrl.isBlank()
                || !isAllowedReleaseOrDownloadUrl(portalApiUrl, allowLoopbackForTest)) {
            return null;
        }
        try {
            String raw = fetchTextWithAllowedRedirects(portalApiUrl, MAX_SUMS_BYTES, MIRROR_CONNECT_TIMEOUT);
            JsonObject obj = JsonParser.parseString(raw).getAsJsonObject();
            String tagName = getString(obj, "tagName");
            String latestVersion = normalizeRawVersion(tagName != null ? tagName : getString(obj, "version"));
            if (latestVersion == null) {
                return null;
            }
            String rawRelUrl = getString(obj, "releaseUrl");
            String safeRelUrl = isDirectAllowedReleaseOrDownloadUrl(rawRelUrl, allowLoopbackForTest)
                    ? rawRelUrl.trim()
                    : releasePageUrl;
            String publishedAt = getString(obj, "publishedAt");

            JsonObject assets = obj.has("assets") && obj.get("assets").isJsonObject()
                    ? obj.getAsJsonObject("assets")
                    : null;
            SelectedAsset selected = null;
            String sumsUrl = null;
            if (assets != null) {
                String normalizedOs = osType == null ? "unknown" : osType.trim().toLowerCase(Locale.ROOT);
                String osKey = switch (normalizedOs) {
                    case "windows" -> "windows";
                    case "macos" -> "macArm64";
                    default -> null;
                };
                if (osKey != null && assets.has(osKey) && assets.get(osKey).isJsonObject()) {
                    JsonObject a = assets.getAsJsonObject(osKey);
                    String name = getString(a, "name");
                    String url = getString(a, "url");
                    Long size = a.has("size") && a.get("size").isJsonPrimitive() ? a.get("size").getAsLong() : null;
                    if (name != null && isDirectAllowedReleaseOrDownloadUrl(url, allowLoopbackForTest)) {
                        selected = new SelectedAsset(name, url.trim(), size);
                    }
                }
                if (assets.has("sha256Sums") && assets.get("sha256Sums").isJsonObject()) {
                    String sUrl = getString(assets.getAsJsonObject("sha256Sums"), "url");
                    if (isDirectAllowedReleaseOrDownloadUrl(sUrl, allowLoopbackForTest)) {
                        sumsUrl = sUrl.trim();
                    }
                }
            }

            boolean hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
            logger.info("[AppUpdate] Resolved latest release v{} via portal edge API (asset={})",
                    latestVersion, selected != null ? selected.name() : null);
            return new UpdateCheckResult(
                    hasUpdate ? "update_available" : "up_to_date",
                    currentVersion,
                    latestVersion,
                    hasUpdate,
                    osType,
                    "ScoutingPro27 " + (tagName != null ? tagName : "v" + latestVersion),
                    null,
                    publishedAt,
                    safeRelUrl,
                    selected != null ? selected.name() : null,
                    selected != null ? selected.downloadUrl() : null,
                    selected != null ? selected.sizeBytes() : null,
                    sumsUrl,
                    now,
                    false,
                    null
            );
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            logger.debug("[AppUpdate] Portal edge API fallback failed: {}", e.getMessage());
            return null;
        }
    }

    private UpdateCheckResult resolveLatestReleaseViaWebFallback(
            String currentVersion,
            String osType,
            long now
    ) {
        if (!isAllowedReleaseOrDownloadUrl(releasePageUrl, allowLoopbackForTest)) {
            return null;
        }
        HttpClient client = HttpClient.newBuilder()
                .connectTimeout(REQUEST_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NEVER)
                .proxy(resolveProxyForHop(releasePageUrl))
                .build();
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(releasePageUrl))
                    .timeout(REQUEST_TIMEOUT)
                    .header("User-Agent", "ScoutingPro27-Desktop/" + resolveCurrentVersion())
                    .GET()
                    .build();
            HttpResponse<InputStream> resp = client.send(req, HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream ignored = resp.body()) {
            }
            if (!isRedirect(resp.statusCode())) {
                return null;
            }
            String location = resp.headers().firstValue("Location").orElse(null);
            if (location == null || location.isBlank()) {
                return null;
            }
            String resolvedLoc = URI.create(releasePageUrl).resolve(location.trim()).toString();
            if (!isAllowedReleaseOrDownloadUrl(resolvedLoc, allowLoopbackForTest)) {
                return null;
            }
            URI locUri = URI.create(resolvedLoc);
            String path = locUri.getPath();
            String marker = "/releases/tag/";
            int tagIdx = path != null ? path.toLowerCase(Locale.ROOT).indexOf(marker) : -1;
            if (tagIdx < 0) {
                return null;
            }
            String tagName = path.substring(tagIdx + marker.length()).trim();
            while (tagName.endsWith("/")) {
                tagName = tagName.substring(0, tagName.length() - 1);
            }
            if (tagName.isEmpty() || tagName.contains("/") || tagName.contains("..")) {
                return null;
            }
            String latestVersion = normalizeRawVersion(tagName);
            if (latestVersion == null) {
                return null;
            }

            String scheme = locUri.getScheme();
            String authority = locUri.getRawAuthority();
            String prefixPath = path.substring(0, tagIdx);
            String downloadBase = scheme + "://" + authority + prefixPath + "/releases/download/" + tagName;
            String sumsUrl = downloadBase + "/SHA256SUMS.txt";
            if (!isAllowedReleaseOrDownloadUrl(sumsUrl, allowLoopbackForTest)) {
                return null;
            }

            String sumsText = fetchTextWithAllowedRedirectsAcrossMirrors(sumsUrl, MAX_SUMS_BYTES);
            String normalizedOs = osType == null ? "unknown" : osType.trim().toLowerCase(Locale.ROOT);
            String bestAssetName = null;
            int bestPriority = Integer.MAX_VALUE;
            for (String line : sumsText.split("\\R")) {
                Matcher m = SHA256_LINE_PATTERN.matcher(line.trim());
                if (!m.matches()) continue;
                String filePart = m.group(2).trim();
                int slash = Math.max(filePart.lastIndexOf('/'), filePart.lastIndexOf('\\'));
                if (slash >= 0) filePart = filePart.substring(slash + 1);
                int prio = scoreAssetPriority(filePart.toLowerCase(Locale.ROOT), normalizedOs);
                if (prio < bestPriority) {
                    bestPriority = prio;
                    bestAssetName = filePart;
                }
            }
            String assetUrl = null;
            if (bestAssetName != null) {
                String candidate = downloadBase + "/" + bestAssetName;
                if (isAllowedReleaseOrDownloadUrl(candidate, allowLoopbackForTest)) {
                    assetUrl = candidate;
                }
            }

            boolean hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
            logger.info("[AppUpdate] Resolved latest release v{} via web redirect fallback (asset={})",
                    latestVersion, bestAssetName);
            return new UpdateCheckResult(
                    hasUpdate ? "update_available" : "up_to_date",
                    currentVersion,
                    latestVersion,
                    hasUpdate,
                    osType,
                    "ScoutingPro27 " + tagName,
                    null,
                    null,
                    resolvedLoc,
                    bestAssetName,
                    assetUrl,
                    null,
                    sumsUrl,
                    now,
                    false,
                    null
            );
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            logger.debug("[AppUpdate] Web redirect fallback failed: {}", e.getMessage());
            return null;
        } finally {
            closeQuietly(client);
        }
    }

    private ProxySelector resolveProxyForHop(String hopUrl) {
        if (allowLoopbackForTest) {
            try {
                String host = URI.create(hopUrl).getHost();
                if ("127.0.0.1".equals(host) || "localhost".equalsIgnoreCase(host)) {
                    return ProxySelector.of(null);
                }
            } catch (Exception ignored) {
            }
        }
        return AiProxyResolver.resolveEffectiveProxySelector(null, null, hopUrl);
    }

    private record ChecksumResolution(String sha256, String source) {}

    private java.util.List<MirrorEntry> candidateMirrorsForUrl(String canonicalUrl) {
        boolean isLoopback = canonicalUrl != null
                && (canonicalUrl.startsWith("http://127.0.0.1") || canonicalUrl.startsWith("http://localhost"));
        java.util.List<MirrorEntry> out = new java.util.ArrayList<>();
        for (MirrorEntry m : downloadMirrors) {
            if (isLoopback && !m.prefix().isEmpty()
                    && !m.prefix().startsWith("http://127.0.0.1")
                    && !m.prefix().startsWith("http://localhost")) {
                continue;
            }
            out.add(m);
        }
        return out.isEmpty() ? java.util.List.of(new MirrorEntry("github", "")) : out;
    }

    private String fetchTextWithAllowedRedirectsAcrossMirrors(String canonicalUrl, int maxBytes)
            throws IOException, InterruptedException {
        IOException last = null;
        for (MirrorEntry mirror : candidateMirrorsForUrl(canonicalUrl)) {
            String target = mirror.prefix().isEmpty() ? canonicalUrl : mirror.prefix() + canonicalUrl;
            try {
                return fetchTextWithAllowedRedirects(target, maxBytes, MIRROR_CONNECT_TIMEOUT);
            } catch (InterruptedException e) {
                throw e;
            } catch (IOException e) {
                last = e;
            }
        }
        throw last != null ? last : new IOException("Failed to fetch SHA256SUMS.txt");
    }

    private ChecksumResolution fetchExpectedSha256AcrossMirrors(String canonicalSumsUrl, String assetName)
            throws IOException, InterruptedException {
        java.util.List<MirrorEntry> candidates = candidateMirrorsForUrl(canonicalSumsUrl);
        ChecksumResolution firstMirrorMatch = null;
        String firstError = null;

        for (MirrorEntry mirror : candidates) {
            String target = mirror.prefix().isEmpty() ? canonicalSumsUrl : mirror.prefix() + canonicalSumsUrl;
            try {
                Duration connectTimeout = (firstMirrorMatch == null)
                        ? MIRROR_CONNECT_TIMEOUT
                        : SUMS_CONFIRM_CONNECT_TIMEOUT;
                String sumsText = fetchTextWithAllowedRedirects(target, MAX_SUMS_BYTES, connectTimeout);
                String sha = parseSha256Sums(sumsText, assetName);
                if (sha == null) {
                    if (mirror.prefix().isEmpty()) {
                        throw new Sha256MissingException("SHA256SUMS.txt does not contain checksum for " + assetName);
                    }
                    continue;
                }
                if (mirror.prefix().isEmpty()) {
                    // Official direct GitHub response is authoritative immediately.
                    return new ChecksumResolution(sha, mirror.id());
                }
                if (firstMirrorMatch == null) {
                    firstMirrorMatch = new ChecksumResolution(sha, mirror.id());
                } else {
                    // Why: When direct GitHub is unreachable, require any second responding mirror
                    // to agree on the checksum to detect a compromised single proxy (fail-closed).
                    if (!firstMirrorMatch.sha256().equalsIgnoreCase(sha)) {
                        throw new Sha256MismatchException("Mirror SHA256SUMS.txt disagreement between "
                                + firstMirrorMatch.source() + " and " + mirror.id());
                    }
                    return firstMirrorMatch;
                }
            } catch (Sha256MissingException | Sha256MismatchException e) {
                throw e;
            } catch (InterruptedException e) {
                throw e;
            } catch (Exception e) {
                firstError = e.getMessage();
                logger.debug("[AppUpdate] SHA256SUMS mirror {} failed: {}", mirror.id(), e.getMessage());
            }
        }

        if (firstMirrorMatch != null) {
            return firstMirrorMatch;
        }
        throw new IOException(firstError != null && !firstError.isBlank()
                ? "SHA256SUMS.txt fetch failed: " + firstError
                : "SHA256SUMS.txt unreachable across all mirrors");
    }

    private String fetchTextWithAllowedRedirects(String initialUrl, int maxBytes, Duration connectTimeout)
            throws IOException, InterruptedException {
        String currentUrl = initialUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedReleaseOrDownloadUrl(currentUrl, allowLoopbackForTest)) {
                throw new DisallowedUrlException("Blocked disallowed SHA256SUMS URL: " + currentUrl);
            }
            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(connectTimeout)
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .proxy(resolveProxyForHop(currentUrl))
                    .build();
            try {
                HttpRequest req = HttpRequest.newBuilder(URI.create(currentUrl))
                        .timeout(REQUEST_TIMEOUT)
                        .header("User-Agent", "ScoutingPro27-Desktop/" + resolveCurrentVersion())
                        .GET()
                        .build();
                HttpResponse<InputStream> resp = client.send(req, HttpResponse.BodyHandlers.ofInputStream());
                int code = resp.statusCode();
                if (isRedirect(code)) {
                    try (InputStream ignored = resp.body()) {
                    }
                    String location = resp.headers().firstValue("Location").orElse(null);
                    if (location == null || location.isBlank()) {
                        throw new IOException("SHA256SUMS redirect missing Location header");
                    }
                    currentUrl = URI.create(currentUrl).resolve(location.trim()).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    try (InputStream ignored = resp.body()) {
                    }
                    throw new IOException("Failed to fetch SHA256SUMS.txt (HTTP " + code + ")");
                }
                try (InputStream in = resp.body(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[8192];
                    int total = 0;
                    int read;
                    while ((read = in.read(buf)) >= 0) {
                        total += read;
                        if (total > maxBytes) {
                            throw new IOException("SHA256SUMS.txt exceeds size limit");
                        }
                        out.write(buf, 0, read);
                    }
                    return out.toString(StandardCharsets.UTF_8);
                }
            } finally {
                closeQuietly(client);
            }
        }
        throw new IOException("Too many redirects while fetching SHA256SUMS.txt");
    }

    private String downloadStreamWithAllowedRedirects(
            String initialUrl,
            Path partFile,
            String version,
            String assetName,
            long totalHint,
            String sourceId,
            Duration connectTimeout
    ) throws IOException, InterruptedException {
        String currentUrl = initialUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedReleaseOrDownloadUrl(currentUrl, allowLoopbackForTest)) {
                throw new DisallowedUrlException("Blocked disallowed installer redirect URL: " + currentUrl);
            }
            HttpClient client = HttpClient.newBuilder()
                    .connectTimeout(connectTimeout)
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .proxy(resolveProxyForHop(currentUrl))
                    .build();
            try {
                HttpRequest req = HttpRequest.newBuilder(URI.create(currentUrl))
                        .timeout(DOWNLOAD_READ_TIMEOUT)
                        .header("User-Agent", "ScoutingPro27-Desktop/" + resolveCurrentVersion())
                        .GET()
                        .build();
                HttpResponse<InputStream> resp = client.send(req, HttpResponse.BodyHandlers.ofInputStream());
                int code = resp.statusCode();
                if (isRedirect(code)) {
                    try (InputStream ignored = resp.body()) {
                    }
                    String location = resp.headers().firstValue("Location").orElse(null);
                    if (location == null || location.isBlank()) {
                        throw new IOException("Installer redirect missing Location header");
                    }
                    currentUrl = URI.create(currentUrl).resolve(location.trim()).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    try (InputStream ignored = resp.body()) {
                    }
                    throw new IOException("Installer download failed (HTTP " + code + ")");
                }

                long contentLength = resp.headers().firstValueAsLong("Content-Length").orElse(-1L);
                long effectiveTotal = contentLength > 0L ? contentLength : totalHint;
                MessageDigest digest = newSha256();
                long downloaded = 0L;
                int lastPct = -1;
                long lastBytesReported = 0L;

                try (InputStream in = resp.body(); OutputStream out = Files.newOutputStream(partFile)) {
                    byte[] buf = new byte[16 * 1024];
                    int read;
                    while ((read = in.read(buf)) >= 0) {
                        if (Thread.currentThread().isInterrupted()) {
                            throw new InterruptedException("Update download interrupted");
                        }
                        if (read == 0) continue;
                        downloaded += read;
                        if (downloaded > MAX_INSTALLER_BYTES) {
                            throw new IOException("Installer exceeds "
                                    + (MAX_INSTALLER_BYTES / (1024 * 1024)) + " MiB safety limit");
                        }
                        digest.update(buf, 0, read);
                        out.write(buf, 0, read);

                        int pct = effectiveTotal > 0L
                                ? (int) Math.min(100L, Math.max(0L, (downloaded * 100L) / effectiveTotal))
                                : 0;
                        if (pct != lastPct || downloaded - lastBytesReported >= PROGRESS_BYTES_STEP) {
                            lastPct = pct;
                            lastBytesReported = downloaded;
                            downloadState = new DownloadState(
                                    "downloading", version, assetName,
                                    downloaded, effectiveTotal, pct, false, null, sourceId, null, null
                            );
                        }
                    }
                    out.flush();
                }
                return toHexLower(digest.digest());
            } finally {
                closeQuietly(client);
            }
        }
        throw new IOException("Too many redirects while downloading installer");
    }

    private void cleanupStaleInstallersIfIdle() {
        String phase = downloadState.phase();
        if ("downloading".equals(phase) || "verifying".equals(phase) || "installing".equals(phase)) {
            return;
        }
        try {
            Path updatesDir = updatesDirSupplier.get().toAbsolutePath().normalize();
            cleanupOtherFiles(updatesDir, Set.of());
            stagedFilePath = null;
            stagedExpectedSha256 = null;
            stagedVersion = null;
            stagedAssetName = null;
            stagedOsType = null;
            if ("ready".equals(phase)) {
                downloadState = DownloadState.idle();
            }
        } catch (Exception ignored) {
        }
    }

    private static void cleanupOtherFiles(Path updatesDir, Set<String> keepNames) {
        if (!Files.isDirectory(updatesDir)) return;
        try (Stream<Path> stream = Files.list(updatesDir)) {
            stream.filter(Files::isRegularFile).forEach(file -> {
                String name = file.getFileName().toString();
                if (keepNames.contains(name)) return;
                String lower = name.toLowerCase(Locale.ROOT);
                for (String ext : STALE_EXTENSIONS) {
                    if (lower.endsWith(ext)) {
                        deleteQuietly(file);
                        break;
                    }
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static String launchDefaultPlatformUpgrader(
            Path installerPath,
            String osType,
            Path updatesDir,
            long currentPid,
            String currentCommand
    ) throws IOException {
        Files.createDirectories(updatesDir);
        String normalizedOs = osType == null ? "unknown" : osType.trim().toLowerCase(Locale.ROOT);
        Path logPath = updatesDir.resolve("apply-update.log");
        String lowerInstaller = installerPath.getFileName().toString().toLowerCase(Locale.ROOT);

        return switch (normalizedOs) {
            case "windows" -> {
                Path script = updatesDir.resolve("apply-update.ps1");
                Files.writeString(script, buildWindowsApplyScript(), StandardCharsets.US_ASCII);
                String relaunchExe = resolveWindowsRelaunchExe(currentCommand);
                new ProcessBuilder(
                        "powershell.exe",
                        "-NoProfile",
                        "-ExecutionPolicy", "Bypass",
                        "-WindowStyle", "Hidden",
                        "-File", script.toString(),
                        "-TargetPid", Long.toString(currentPid),
                        "-InstallerPath", installerPath.toAbsolutePath().toString(),
                        "-AppExe", relaunchExe,
                        "-LogPath", logPath.toAbsolutePath().toString()
                )
                        .redirectInput(ProcessBuilder.Redirect.DISCARD)
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                yield lowerInstaller.endsWith(".msi") ? "windows_msi_passive" : "windows_exe";
            }
            case "macos" -> {
                Path script = updatesDir.resolve("apply-update.sh");
                Files.writeString(script, buildMacApplyScript(), StandardCharsets.UTF_8);
                script.toFile().setExecutable(true, true);
                String appBundle = resolveMacAppBundle(currentCommand);
                new ProcessBuilder(
                        "/bin/sh",
                        script.toString(),
                        Long.toString(currentPid),
                        installerPath.toAbsolutePath().toString(),
                        appBundle,
                        logPath.toAbsolutePath().toString()
                )
                        .redirectInput(ProcessBuilder.Redirect.DISCARD)
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                yield !appBundle.isEmpty() && lowerInstaller.endsWith(".dmg")
                        ? "macos_dmg_replace"
                        : "macos_dmg_open";
            }
            case "linux" -> {
                Path script = updatesDir.resolve("apply-update.sh");
                Files.writeString(script, buildLinuxApplyScript(), StandardCharsets.UTF_8);
                script.toFile().setExecutable(true, true);
                String appImagePath = System.getenv("APPIMAGE");
                if (appImagePath == null) appImagePath = "";
                new ProcessBuilder(
                        "/bin/sh",
                        script.toString(),
                        Long.toString(currentPid),
                        installerPath.toAbsolutePath().toString(),
                        appImagePath,
                        logPath.toAbsolutePath().toString()
                )
                        .redirectInput(ProcessBuilder.Redirect.DISCARD)
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                yield !appImagePath.isEmpty() && lowerInstaller.endsWith(".appimage")
                        ? "linux_appimage_replace"
                        : "linux_xdg_open";
            }
            default -> throw new IOException("Unsupported OS for automatic upgrade: " + normalizedOs);
        };
    }

    // Why: Static script with param() prevents shell/PowerShell injection from file paths containing quotes or spaces.
    // PowerShell 5.1 does not auto-quote elements of Start-Process -ArgumentList for msiexec, so $quotedMsi is wrapped explicitly.
    static String buildWindowsApplyScript() {
        return """
                param(
                  [int]$TargetPid,
                  [string]$InstallerPath,
                  [string]$AppExe,
                  [string]$LogPath
                )
                function Write-Log([string]$msg) {
                  try {
                    Add-Content -LiteralPath $LogPath -Value ("[" + (Get-Date -Format o) + "] " + $msg) -Encoding UTF8
                  } catch {}
                }
                Write-Log ("Waiting for PID " + $TargetPid + " to exit...")
                for ($i = 0; $i -lt 60; $i++) {
                  if (-not (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue)) { break }
                  Start-Sleep -Milliseconds 500
                }
                if ($AppExe) {
                  $appDir = Split-Path -Parent $AppExe
                  if ($appDir) {
                    for ($j = 0; $j -lt 10; $j++) {
                      $helpers = Get-Process -Name 'jcef_helper' -ErrorAction SilentlyContinue | Where-Object {
                        try { $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) } catch { $false }
                      }
                      if (-not $helpers) { break }
                      Start-Sleep -Milliseconds 500
                    }
                  }
                }
                Start-Sleep -Milliseconds 500
                $exitCode = -1
                try {
                  if ($InstallerPath.ToLowerInvariant().EndsWith('.msi')) {
                    $quotedMsi = '"' + $InstallerPath.Replace('"', '""') + '"'
                    Write-Log ("Running msiexec /i " + $quotedMsi + " /passive /norestart")
                    $proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', $quotedMsi, '/passive', '/norestart') -Wait -PassThru
                    $exitCode = $proc.ExitCode
                  } else {
                    Write-Log ("Running installer: " + $InstallerPath)
                    $proc = Start-Process -FilePath $InstallerPath -Wait -PassThru
                    $exitCode = $proc.ExitCode
                  }
                  Write-Log ("Installer exited with code " + $exitCode)
                } catch {
                  Write-Log ("Installer failed: " + $_.Exception.Message)
                }
                if ($exitCode -eq 0 -or $exitCode -eq 3010) {
                  $relaunch = $AppExe
                  if (-not $relaunch -or -not (Test-Path -LiteralPath $relaunch)) {
                    $fallback = Join-Path $env:ProgramFiles 'ScoutingPro27\\ScoutingPro27.exe'
                    if (Test-Path -LiteralPath $fallback) {
                      $relaunch = $fallback
                    }
                  }
                  if ($relaunch -and (Test-Path -LiteralPath $relaunch)) {
                    Write-Log ("Relaunching " + $relaunch)
                    try {
                      Start-Process -FilePath $relaunch
                    } catch {
                      Write-Log ("Relaunch failed: " + $_.Exception.Message)
                    }
                  }
                }
                """;
    }

    static String buildMacApplyScript() {
        return """
                #!/bin/sh
                PID="$1"
                INSTALLER="$2"
                APP_BUNDLE="$3"
                LOG_PATH="$4"
                log() {
                  printf '[%s] %s\\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1" >> "$LOG_PATH" 2>/dev/null || true
                }
                log "Waiting for PID $PID to exit..."
                i=0
                while [ "$i" -lt 60 ]; do
                  if ! kill -0 "$PID" 2>/dev/null; then
                    break
                  fi
                  sleep 0.5
                  i=$((i + 1))
                done
                sleep 0.5
                case "$INSTALLER" in
                  *.dmg|*.DMG)
                    if [ -n "$APP_BUNDLE" ] && [ -d "$APP_BUNDLE" ] && [ -w "$(dirname "$APP_BUNDLE")" ]; then
                      MOUNT_DIR="$(mktemp -d)"
                      cleanup() {
                        hdiutil detach "$MOUNT_DIR" -force >/dev/null 2>&1 || true
                        rmdir "$MOUNT_DIR" >/dev/null 2>&1 || true
                      }
                      trap cleanup EXIT
                      if hdiutil attach "$INSTALLER" -mountpoint "$MOUNT_DIR" -nobrowse -readonly >/dev/null 2>&1; then
                        SRC_APP="$MOUNT_DIR/ScoutingPro27.app"
                        if [ -d "$SRC_APP" ]; then
                          BACKUP="$APP_BUNDLE.sp27-old"
                          rm -rf "$BACKUP"
                          if mv "$APP_BUNDLE" "$BACKUP"; then
                            if ditto "$SRC_APP" "$APP_BUNDLE"; then
                              xattr -dr com.apple.quarantine "$APP_BUNDLE" >/dev/null 2>&1 || true
                              rm -rf "$BACKUP"
                              log "Updated $APP_BUNDLE, relaunching"
                              open -n "$APP_BUNDLE" >/dev/null 2>&1 || true
                              exit 0
                            else
                              mv "$BACKUP" "$APP_BUNDLE" >/dev/null 2>&1 || true
                              log "ditto failed; restored backup"
                            fi
                          fi
                        fi
                      fi
                    fi
                    log "Falling back to opening DMG in Finder"
                    open "$INSTALLER" >/dev/null 2>&1 || true
                    ;;
                  *)
                    open "$INSTALLER" >/dev/null 2>&1 || true
                    ;;
                esac
                """;
    }

    static String buildLinuxApplyScript() {
        return """
                #!/bin/sh
                PID="$1"
                INSTALLER="$2"
                TARGET_APPIMAGE="$3"
                LOG_PATH="$4"
                log() {
                  printf '[%s] %s\\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$1" >> "$LOG_PATH" 2>/dev/null || true
                }
                i=0
                while [ "$i" -lt 60 ]; do
                  if ! kill -0 "$PID" 2>/dev/null; then
                    break
                  fi
                  sleep 0.5
                  i=$((i + 1))
                done
                sleep 0.5
                if [ -n "$TARGET_APPIMAGE" ] && [ -w "$(dirname "$TARGET_APPIMAGE")" ]; then
                  case "$INSTALLER" in
                    *.AppImage|*.appimage)
                      chmod +x "$INSTALLER"
                      mv -f "$INSTALLER" "$TARGET_APPIMAGE"
                      log "Replaced $TARGET_APPIMAGE, relaunching"
                      "$TARGET_APPIMAGE" >/dev/null 2>&1 &
                      exit 0
                      ;;
                  esac
                fi
                xdg-open "$INSTALLER" >/dev/null 2>&1 || true
                """;
    }

    static String resolveWindowsRelaunchExe(String currentCommand) {
        if (currentCommand != null && !currentCommand.isBlank()) {
            try {
                Path cmd = Path.of(currentCommand.trim());
                Path fileName = cmd.getFileName();
                if (fileName != null
                        && "scoutingpro27.exe".equalsIgnoreCase(fileName.toString())
                        && Files.isRegularFile(cmd)) {
                    return cmd.toAbsolutePath().toString();
                }
            } catch (Exception ignored) {
            }
        }
        Path defaultInstalled = Path.of("C:\\Program Files\\ScoutingPro27\\ScoutingPro27.exe");
        if (Files.isRegularFile(defaultInstalled)) {
            return defaultInstalled.toString();
        }
        return "";
    }

    static String resolveMacAppBundle(String currentCommand) {
        if (currentCommand == null || currentCommand.isBlank()) {
            return "";
        }
        int marker = currentCommand.indexOf(".app/Contents/MacOS/");
        if (marker > 0) {
            String bundle = currentCommand.substring(0, marker + 4);
            try {
                Path p = Path.of(bundle);
                if (Files.isDirectory(p)) {
                    return p.toAbsolutePath().toString();
                }
            } catch (Exception ignored) {
            }
        }
        return "";
    }

    private static FetchResponse fetchViaHttp(String url) {
        ProxySelector selector = AiProxyResolver.resolveEffectiveProxySelector(null, null, url);
        HttpClient client = HttpClient.newBuilder()
                .connectTimeout(REQUEST_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NORMAL)
                .proxy(selector)
                .build();
        HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                .timeout(REQUEST_TIMEOUT)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "ScoutingPro27-Desktop/" + resolveCurrentVersion())
                .GET()
                .build();
        try {
            HttpResponse<String> response = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            return new FetchResponse(response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RuntimeException("Update check interrupted", e);
        } catch (IOException e) {
            throw new RuntimeException(e.getMessage() != null ? e.getMessage() : "IO error", e);
        } finally {
            closeQuietly(client);
        }
    }

    /**
     * Opens an allowlisted GitHub Releases URL in the user's default system browser.
     */
    public static boolean openExternalBrowser(String rawUrl) {
        if (!isAllowedExternalReleaseUrl(rawUrl)) {
            return false;
        }
        String url = rawUrl.trim();
        try {
            if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
                Desktop.getDesktop().browse(URI.create(url));
                return true;
            }
        } catch (Exception e) {
            logger.warn("[AppUpdate] Desktop.browse failed, trying OS fallback: {}", e.getMessage());
        }

        String osType = NetworkUtil.getOsType();
        try {
            ProcessBuilder pb = switch (osType) {
                case "windows" -> new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", url);
                case "macos" -> new ProcessBuilder("open", url);
                case "linux" -> new ProcessBuilder("xdg-open", url);
                default -> null;
            };
            if (pb == null) return false;
            pb.start();
            return true;
        } catch (IOException e) {
            logger.warn("[AppUpdate] OS browser fallback failed: {}", e.getMessage());
            return false;
        }
    }

    private static String sanitizeFileName(String rawName) {
        String base = rawName.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) base = base.substring(slash + 1);
        String cleaned = base.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            throw new IllegalArgumentException("Invalid installer filename");
        }
        return cleaned;
    }

    private static Path resolveContainedChild(Path dir, String fileName) throws IOException {
        Path normalizedDir = dir.toAbsolutePath().normalize();
        Path child = normalizedDir.resolve(fileName).normalize();
        if (!child.startsWith(normalizedDir) || child.equals(normalizedDir)) {
            throw new IOException("Refusing path outside updates directory: " + fileName);
        }
        return child;
    }

    private static void moveReplacing(Path source, Path target) throws IOException {
        try {
            Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            Files.copy(source, target, StandardCopyOption.REPLACE_EXISTING);
            deleteQuietly(source);
        }
    }

    private static void writeSidecar(Path sidecarFile, String sha256, String version) throws IOException {
        String content = sha256.toLowerCase(Locale.ROOT) + "\n" + (version != null ? version : "");
        Files.writeString(sidecarFile, content, StandardCharsets.UTF_8);
    }

    static String computeFileSha256(Path file) throws IOException {
        MessageDigest digest = newSha256();
        try (InputStream in = Files.newInputStream(file)) {
            byte[] buf = new byte[16 * 1024];
            int read;
            while ((read = in.read(buf)) >= 0) {
                if (read > 0) digest.update(buf, 0, read);
            }
        }
        return toHexLower(digest.digest());
    }

    private static MessageDigest newSha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static String toHexLower(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static boolean isRedirect(int statusCode) {
        return statusCode == 301 || statusCode == 302 || statusCode == 303
                || statusCode == 307 || statusCode == 308;
    }

    private static void deleteQuietly(Path path) {
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
        }
    }

    private static void closeQuietly(HttpClient client) {
        try {
            client.close();
        } catch (Throwable ignored) {
        }
    }

    private static String getString(JsonObject obj, String key) {
        if (!obj.has(key) || obj.get(key).isJsonNull() || !obj.get(key).isJsonPrimitive()) {
            return null;
        }
        return obj.get(key).getAsString();
    }

    private static boolean getBoolean(JsonObject obj, String key) {
        if (!obj.has(key) || obj.get(key).isJsonNull() || !obj.get(key).isJsonPrimitive()) {
            return false;
        }
        try {
            return obj.get(key).getAsBoolean();
        } catch (Exception e) {
            return false;
        }
    }

    private static final class DisallowedUrlException extends IOException {
        DisallowedUrlException(String message) {
            super(message);
        }
    }

    private static final class Sha256MissingException extends IOException {
        Sha256MissingException(String message) {
            super(message);
        }
    }

    private static final class Sha256MismatchException extends IOException {
        Sha256MismatchException(String message) {
            super(message);
        }
    }
}
