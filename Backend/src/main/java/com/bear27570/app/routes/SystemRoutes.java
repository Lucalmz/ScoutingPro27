package com.bear27570.app.routes;

import com.bear27570.app.db.AppConfig;
import com.bear27570.app.util.AppUpdateService;
import com.bear27570.app.util.NetworkUtil;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.config.RoutesConfig;
import io.javalin.http.Context;

import java.net.InetAddress;
import java.nio.file.Files;
import java.nio.file.StandardOpenOption;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Function;

public class SystemRoutes {
    public static final int MAX_REMOTE_LOG_CHARS = 16_384;
    public static final int MAX_REMOTE_LOG_BATCH_CHARS = 65_536;
    public static final int MAX_REMOTE_LOG_BATCH_ENTRIES = 100;
    public static final int MAX_REMOTE_LOG_ENTRY_CHARS = 4_096;

    private final Gson gson;
    private final Function<Context, String> remoteAddrResolver;
    private final AppUpdateService appUpdateService;
    private final Function<String, Boolean> externalUrlOpener;

    public SystemRoutes(Gson gson) {
        this(gson, ctx -> ctx.req().getRemoteAddr(), new AppUpdateService(), AppUpdateService::openExternalBrowser);
    }

    SystemRoutes(Gson gson, Function<Context, String> remoteAddrResolver) {
        this(gson, remoteAddrResolver, new AppUpdateService(), AppUpdateService::openExternalBrowser);
    }

    SystemRoutes(
            Gson gson,
            Function<Context, String> remoteAddrResolver,
            AppUpdateService appUpdateService,
            Function<String, Boolean> externalUrlOpener
    ) {
        this.gson = gson;
        this.remoteAddrResolver = remoteAddrResolver != null ? remoteAddrResolver : (ctx -> ctx.req().getRemoteAddr());
        this.appUpdateService = appUpdateService != null ? appUpdateService : new AppUpdateService();
        this.externalUrlOpener = externalUrlOpener != null ? externalUrlOpener : AppUpdateService::openExternalBrowser;
    }

    static boolean isLoopbackAddress(String rawAddr) {
        if (rawAddr == null || rawAddr.isBlank()) {
            return false;
        }
        String clean = rawAddr.trim();
        if (clean.startsWith("[") && clean.endsWith("]") && clean.length() > 2) {
            clean = clean.substring(1, clean.length() - 1);
        }
        int scopeIdx = clean.indexOf('%');
        if (scopeIdx >= 0) {
            clean = clean.substring(0, scopeIdx);
        }
        if ("127.0.0.1".equals(clean)
                || "::1".equals(clean)
                || "0:0:0:0:0:0:0:1".equals(clean)
                || "localhost".equalsIgnoreCase(clean)) {
            return true;
        }
        if (clean.startsWith("127.")) {
            try {
                return InetAddress.getByName(clean).isLoopbackAddress();
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    public void register(RoutesConfig routes) {
        routes.get("/api/system/network-info", ctx -> {
            NetworkUtil.NetworkInfo info = NetworkUtil.getCompleteNetworkInfo();
            int currentPort = ctx.port();
            String osType = NetworkUtil.getOsType();
            boolean firewallAllowed = NetworkUtil.isWindowsFirewallPortAllowed(currentPort);
            Map<String, Object> data = new HashMap<>();
            data.put("os", osType);
            data.put("isWindows", "windows".equals(osType));
            data.put("isMac", "macos".equals(osType));
            data.put("primaryIp", info.primaryIp());
            data.put("allIps", info.allIps());
            data.put("primaryIpv6", info.primaryIpv6());
            data.put("allIpv6s", info.allIpv6s());
            data.put("port", currentPort);
            data.put("firewallAllowed", firewallAllowed);
            data.put("firewallCommand", NetworkUtil.getFirewallCommand(currentPort));
            data.put("macFirewallCommand", NetworkUtil.getMacFirewallCommand(currentPort));
            data.put("joinBaseUrl", "http://" + info.primaryIp() + ":" + currentPort);
            data.put("devLogEnabled", !AppConfig.isProd());
            if (info.primaryIpv6() != null && !info.primaryIpv6().isBlank()) {
                data.put("joinBaseUrlIpv6", "http://[" + info.primaryIpv6() + "]:" + currentPort);
            }
            ctx.result(gson.toJson(data)).contentType("application/json");
        });

        routes.post("/api/system/open-firewall-cmd", ctx -> {
            String remoteAddr = remoteAddrResolver.apply(ctx);
            if (!isLoopbackAddress(remoteAddr)) {
                ctx.status(403)
                        .result("{\"error\":\"Firewall configuration is restricted to local host loopback\"}")
                        .contentType("application/json");
                return;
            }
            int currentPort = ctx.port();
            boolean success = NetworkUtil.openWindowsFirewallPrompt(currentPort);
            boolean allowed = NetworkUtil.isWindowsFirewallPortAllowed(currentPort);
            String cmd = NetworkUtil.getFirewallCommand(currentPort);
            Map<String, Object> resp = new HashMap<>();
            resp.put("success", success && allowed);
            resp.put("allowed", allowed);
            resp.put("command", cmd);
            resp.put("port", currentPort);
            resp.put("os", System.getProperty("os.name", "").toLowerCase());
            ctx.result(gson.toJson(resp)).contentType("application/json");
        });

        routes.post("/api/system/log", ctx -> {
            if (AppConfig.isProd()) {
                ctx.status(404)
                        .result("{\"error\":\"Remote log upload is disabled in production builds\"}")
                        .contentType("application/json");
                return;
            }
            String body = ctx.body();
            if (body != null && body.length() > MAX_REMOTE_LOG_CHARS) {
                ctx.status(400)
                        .result("{\"error\":\"Log payload exceeds 16 KB limit\"}")
                        .contentType("application/json");
                return;
            }
            if (body != null && !body.isBlank()) {
                java.io.File logFile = AppConfig.resolveLogFile();
                String time = LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
                String sanitizedBody = body.trim().replace("\r\n", "\\n").replace("\r", "\\n").replace("\n", "\\n");
                String remoteIp = remoteAddrResolver.apply(ctx);
                String formatted = String.format("[%s] [RemoteClient-%s] %s%n", time, remoteIp, sanitizedBody);
                synchronized (AppConfig.class) {
                    try {
                        Files.writeString(
                            logFile.toPath(),
                            formatted,
                            StandardOpenOption.CREATE,
                            StandardOpenOption.APPEND
                        );
                    } catch (Exception e) {
                        System.err.println("写入客户端上报日志失败: " + e.getMessage());
                    }
                }
            }
            ctx.result("{\"success\":true}").contentType("application/json");
        });

        routes.post("/api/system/log-batch", ctx -> {
            if (AppConfig.isProd()) {
                ctx.status(404)
                        .result("{\"error\":\"Remote log upload is disabled in production builds\"}")
                        .contentType("application/json");
                return;
            }
            String body = ctx.body();
            if (body == null || body.isBlank()) {
                ctx.result("{\"success\":true,\"written\":0}").contentType("application/json");
                return;
            }
            if (body.length() > MAX_REMOTE_LOG_BATCH_CHARS) {
                ctx.status(400)
                        .result("{\"error\":\"Log batch payload exceeds 64 KB limit\"}")
                        .contentType("application/json");
                return;
            }
            JsonObject parsed;
            try {
                JsonElement el = JsonParser.parseString(body);
                if (!el.isJsonObject()) {
                    ctx.status(400).result("{\"error\":\"Invalid JSON body\"}").contentType("application/json");
                    return;
                }
                parsed = el.getAsJsonObject();
            } catch (Exception e) {
                ctx.status(400).result("{\"error\":\"Invalid JSON body\"}").contentType("application/json");
                return;
            }

            JsonElement entriesEl = parsed.get("entries");
            if (entriesEl == null || !entriesEl.isJsonArray()) {
                ctx.status(400).result("{\"error\":\"entries array is required\"}").contentType("application/json");
                return;
            }
            JsonArray entries = entriesEl.getAsJsonArray();
            if (entries.size() > MAX_REMOTE_LOG_BATCH_ENTRIES) {
                ctx.status(400)
                        .result("{\"error\":\"Log batch exceeds max entries limit\"}")
                        .contentType("application/json");
                return;
            }

            String rawSource = parsed.has("source") && parsed.get("source").isJsonPrimitive()
                    ? parsed.get("source").getAsString()
                    : "";
            String cleanSource = rawSource == null ? "" : rawSource.trim()
                    .replace("\r", "")
                    .replace("\n", "")
                    .replace("[", "(")
                    .replace("]", ")");
            if (cleanSource.length() > 64) {
                cleanSource = cleanSource.substring(0, 64);
            }
            if (cleanSource.isEmpty()) {
                String remoteIp = remoteAddrResolver.apply(ctx);
                cleanSource = remoteIp != null && !remoteIp.isBlank() ? remoteIp : "client";
            }

            String time = LocalDateTime.now().format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
            StringBuilder out = new StringBuilder();
            int written = 0;
            for (JsonElement item : entries) {
                if (!item.isJsonPrimitive()) continue;
                String line = item.getAsString();
                if (line == null || line.isBlank()) continue;
                String sanitized = line.trim().replace("\r\n", "\\n").replace("\r", "\\n").replace("\n", "\\n");
                if (sanitized.length() > MAX_REMOTE_LOG_ENTRY_CHARS) {
                    sanitized = sanitized.substring(0, MAX_REMOTE_LOG_ENTRY_CHARS) + "...(truncated)";
                }
                out.append('[').append(time).append("] [MobilePWA-").append(cleanSource).append("] ")
                        .append(sanitized).append(System.lineSeparator());
                written++;
            }

            if (written > 0) {
                java.io.File logFile = AppConfig.resolveLogFile();
                synchronized (AppConfig.class) {
                    try {
                        Files.writeString(
                                logFile.toPath(),
                                out.toString(),
                                StandardOpenOption.CREATE,
                                StandardOpenOption.APPEND
                        );
                    } catch (Exception e) {
                        System.err.println("写入移动端批量上报日志失败: " + e.getMessage());
                    }
                }
            }
            Map<String, Object> resp = new HashMap<>();
            resp.put("success", true);
            resp.put("written", written);
            ctx.result(gson.toJson(resp)).contentType("application/json");
        });

        routes.get("/api/system/check-update", ctx -> {
            String remoteAddr = remoteAddrResolver.apply(ctx);
            if (!isLoopbackAddress(remoteAddr)) {
                ctx.status(403)
                        .result("{\"error\":\"Update check is restricted to local host loopback\"}")
                        .contentType("application/json");
                return;
            }
            boolean force = "true".equalsIgnoreCase(ctx.queryParam("force"));
            AppUpdateService.UpdateCheckResult result = appUpdateService.checkForUpdate(force);
            ctx.result(gson.toJson(result)).contentType("application/json");
        });

        routes.post("/api/system/open-external-url", ctx -> {
            String remoteAddr = remoteAddrResolver.apply(ctx);
            if (!isLoopbackAddress(remoteAddr)) {
                ctx.status(403)
                        .result("{\"error\":\"External browser launch is restricted to local host loopback\"}")
                        .contentType("application/json");
                return;
            }
            JsonObject parsed;
            try {
                JsonElement el = JsonParser.parseString(ctx.body());
                if (!el.isJsonObject()) {
                    ctx.status(400).result("{\"error\":\"Invalid JSON body\"}").contentType("application/json");
                    return;
                }
                parsed = el.getAsJsonObject();
            } catch (Exception e) {
                ctx.status(400).result("{\"error\":\"Invalid JSON body\"}").contentType("application/json");
                return;
            }
            String url = parsed.has("url") && parsed.get("url").isJsonPrimitive()
                    ? parsed.get("url").getAsString()
                    : null;
            if (!AppUpdateService.isAllowedExternalReleaseUrl(url)) {
                ctx.status(400)
                        .result("{\"error\":\"URL is not in the allowed GitHub Releases allowlist\"}")
                        .contentType("application/json");
                return;
            }
            String trimmedUrl = url.trim();
            boolean opened;
            try {
                opened = Boolean.TRUE.equals(externalUrlOpener.apply(trimmedUrl));
            } catch (Exception e) {
                opened = false;
            }
            Map<String, Object> resp = new HashMap<>();
            resp.put("success", opened);
            resp.put("url", trimmedUrl);
            if (!opened) {
                resp.put("error", "Failed to open system browser");
                ctx.status(500).result(gson.toJson(resp)).contentType("application/json");
                return;
            }
            ctx.result(gson.toJson(resp)).contentType("application/json");
        });
    }
}
