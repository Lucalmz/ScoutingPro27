package com.bear27570.app.util;

import com.bear27570.app.Main;
import com.bear27570.app.util.ai.AiProxyResolver;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.awt.Desktop;
import java.io.IOException;
import java.io.InputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Locale;
import java.util.Properties;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks GitHub Releases for newer desktop builds with short-lived caching,
 * strict SemVer comparison, proxy auto-detection reuse, and URL allowlist enforcement.
 */
public class AppUpdateService {
    private static final Logger logger = LoggerFactory.getLogger(AppUpdateService.class);

    public static final String DEFAULT_REPO = "Lucalmz/ScoutingPro27";
    public static final String DEFAULT_LATEST_RELEASE_API_URL =
            "https://api.github.com/repos/" + DEFAULT_REPO + "/releases/latest";
    public static final String DEFAULT_RELEASES_PAGE_URL =
            "https://github.com/" + DEFAULT_REPO + "/releases/latest";
    public static final long CACHE_TTL_MS = 10L * 60L * 1000L;
    public static final int MAX_RELEASE_NOTES_CHARS = 8_192;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(8);
    private static final String ALLOWED_RELEASES_PREFIX = "/" + DEFAULT_REPO.toLowerCase(Locale.ROOT) + "/releases";
    private static final Pattern POM_VERSION_PATTERN = Pattern.compile("<version>\\s*([^<\\s]+)\\s*</version>");

    public record FetchResponse(int statusCode, String body) {}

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
                    checkedAt,
                    true,
                    error
            );
        }
    }

    private final Supplier<String> versionSupplier;
    private final Supplier<String> osSupplier;
    private final Function<String, FetchResponse> fetcher;
    private final LongSupplier clock;
    private final String apiUrl;
    private final String releasePageUrl;

    private UpdateCheckResult cachedResult;
    private long cachedAtMs;

    public AppUpdateService() {
        this(
                AppUpdateService::resolveCurrentVersion,
                NetworkUtil::getOsType,
                AppUpdateService::fetchViaHttp,
                System::currentTimeMillis,
                DEFAULT_LATEST_RELEASE_API_URL,
                DEFAULT_RELEASES_PAGE_URL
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
        this.versionSupplier = versionSupplier;
        this.osSupplier = osSupplier;
        this.fetcher = fetcher;
        this.clock = clock;
        this.apiUrl = apiUrl;
        this.releasePageUrl = releasePageUrl;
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
        if (rawUrl == null || rawUrl.isBlank()) return false;
        URI uri;
        try {
            uri = URI.create(rawUrl.trim());
        } catch (Exception e) {
            return false;
        }
        String scheme = uri.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme)) {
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
        if ("objects.githubusercontent.com".equals(lowerHost)) {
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

            String safeUrl = isAllowedExternalReleaseUrl(url) ? url.trim() : null;
            Long size = obj.has("size") && obj.get("size").isJsonPrimitive()
                    ? obj.get("size").getAsLong()
                    : null;
            bestPriority = priority;
            best = new SelectedAsset(name, safeUrl, size);
        }
        return best;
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
                    now,
                    false,
                    e.getMessage() != null ? e.getMessage() : "Network unreachable"
            );
        }

        if (resp == null) {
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
                    now,
                    false,
                    null
            );
            cachedResult = noRel;
            cachedAtMs = now;
            return noRel;
        }

        if (code == 403 || code == 429) {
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
                    now,
                    false,
                    "GitHub API rate limit reached"
            );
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
        String safeReleaseUrl = isAllowedExternalReleaseUrl(htmlUrl) ? htmlUrl.trim() : releasePageUrl;

        JsonArray assets = json.has("assets") && json.get("assets").isJsonArray()
                ? json.getAsJsonArray("assets")
                : null;
        SelectedAsset asset = selectPlatformAsset(assets, osType);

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
                now,
                false,
                null
        );
        cachedResult = result;
        cachedAtMs = now;
        return result;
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
            try {
                client.close();
            } catch (Throwable ignored) {
            }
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
}
