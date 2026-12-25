package com.bear27570.app.util.ai;

import com.bear27570.app.routes.ai.AiUrlGuard;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Resolves effective HTTP proxies with loopback bypass and 30s local VPN proxy auto-detection caching.
 */
public final class AiProxyResolver {
    private static final Logger logger = LoggerFactory.getLogger(AiProxyResolver.class);

    // Common local proxy ports used by desktop VPN/tunnel clients
    private static final int[] COMMON_LOCAL_PROXY_PORTS = {7890, 7897, 10809, 10808, 7891, 1080};
    private static final long PROXY_SCAN_CACHE_TTL_MS = 30_000L;
    private static final int MAX_CACHED_CLIENTS = 8;
    private static final Object CLIENT_CACHE_LOCK = new Object();
    private static final Map<String, HttpClient> CLIENT_CACHE = new LinkedHashMap<>(16, 0.75f, true);
    private static volatile long cachedProxyScanAtMs = 0L;
    private static volatile int cachedAutoProxyPort = -1;

    private AiProxyResolver() {}

    public static boolean isLoopbackUrl(String targetUrl) {
        if (targetUrl == null || targetUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(targetUrl.trim());
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return false;
            }
            host = host.toLowerCase(Locale.ROOT);
            if (host.startsWith("[") && host.endsWith("]")) {
                host = host.substring(1, host.length() - 1);
            }
            return host.equals("localhost")
                    || host.equals("127.0.0.1")
                    || host.equals("::1")
                    || host.equals("0:0:0:0:0:0:0:1")
                    || host.equals("0.0.0.0")
                    || host.endsWith(".localhost");
        } catch (Exception e) {
            return false;
        }
    }

    public static Proxy resolveEffectiveProxy(String customHost, Integer customPort, String targetUrl) {
        // 1. Explicit proxy host/port takes highest precedence
        if (customPort != null) {
            if (customPort < 1 || customPort > 65535) {
                throw new IllegalArgumentException("Invalid proxy port: must be between 1 and 65535");
            }
            String host = (customHost != null && !customHost.isBlank()) ? customHost.trim() : "127.0.0.1";
            if (!AiUrlGuard.isSafeProxyHost(host)) {
                throw new IllegalArgumentException("Forbidden proxyHost: SSRF protection blocked access");
            }
            return new Proxy(Proxy.Type.HTTP, new InetSocketAddress(host, customPort));
        }

        // 1b. Local loopback targets bypass local VPN proxies automatically (Ollama / LM Studio / local tests)
        if (isLoopbackUrl(targetUrl)) {
            return Proxy.NO_PROXY;
        }

        // 2. Environment variables HTTPS_PROXY / HTTP_PROXY
        String envProxy = System.getenv("HTTPS_PROXY");
        if (envProxy == null || envProxy.isBlank()) {
            envProxy = System.getenv("HTTP_PROXY");
        }
        if (envProxy != null && !envProxy.isBlank()) {
            try {
                URI u = URI.create(envProxy.trim());
                if (u.getHost() != null && u.getPort() > 0) {
                    return new Proxy(Proxy.Type.HTTP, new InetSocketAddress(u.getHost(), u.getPort()));
                }
            } catch (Exception ignored) {}
        }

        // 3. Cached probe for local VPN proxy port
        int detectedPort = detectActiveLocalProxyPortCached();
        if (detectedPort > 0) {
            return new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", detectedPort));
        }

        // 4. Fallback to OS default proxy selector
        try {
            ProxySelector sysSelector = ProxySelector.getDefault();
            if (sysSelector != null) {
                URI sampleUri = (targetUrl != null && !targetUrl.isBlank())
                        ? URI.create(targetUrl.trim())
                        : URI.create("https://api.openai.com");
                List<Proxy> proxies = sysSelector.select(sampleUri);
                if (proxies != null && !proxies.isEmpty()) {
                    Proxy p = proxies.get(0);
                    if (p != null && p.type() != Proxy.Type.DIRECT) {
                        return p;
                    }
                }
            }
        } catch (Exception ignored) {}
        return Proxy.NO_PROXY;
    }

    private static int detectActiveLocalProxyPortCached() {
        long now = System.currentTimeMillis();
        if (cachedProxyScanAtMs > 0 && (now - cachedProxyScanAtMs) < PROXY_SCAN_CACHE_TTL_MS) {
            return cachedAutoProxyPort;
        }
        synchronized (AiProxyResolver.class) {
            now = System.currentTimeMillis();
            if (cachedProxyScanAtMs > 0 && (now - cachedProxyScanAtMs) < PROXY_SCAN_CACHE_TTL_MS) {
                return cachedAutoProxyPort;
            }
            int found = -1;
            for (int port : COMMON_LOCAL_PROXY_PORTS) {
                try (Socket s = new Socket()) {
                    s.connect(new InetSocketAddress("127.0.0.1", port), 35);
                    found = port;
                    logger.info("[AiClient] Auto-detected active local VPN proxy on 127.0.0.1:{}", port);
                    break;
                } catch (Exception ignored) {}
            }
            cachedAutoProxyPort = found;
            cachedProxyScanAtMs = System.currentTimeMillis();
            return found;
        }
    }

    public static ProxySelector resolveEffectiveProxySelector(String customHost, Integer customPort, String targetUrl) {
        if ((customPort == null || customPort <= 0) && isLoopbackUrl(targetUrl)) {
            return HttpClient.Builder.NO_PROXY;
        }
        Proxy proxy = resolveEffectiveProxy(customHost, customPort, targetUrl);
        if (proxy != null && proxy.type() != Proxy.Type.DIRECT && proxy.address() instanceof InetSocketAddress addr) {
            return ProxySelector.of(addr);
        }
        if (proxy == Proxy.NO_PROXY || (proxy != null && proxy.type() == Proxy.Type.DIRECT)) {
            return HttpClient.Builder.NO_PROXY;
        }
        ProxySelector sys = ProxySelector.getDefault();
        return sys != null ? sys : HttpClient.Builder.NO_PROXY;
    }

    public static HttpClient buildHttpClient(String proxyHost, Integer proxyPort, String targetUrl) {
        ProxySelector selector = resolveEffectiveProxySelector(proxyHost, proxyPort, targetUrl);
        String cacheKey;
        if (selector == HttpClient.Builder.NO_PROXY) {
            cacheKey = "NO_PROXY";
        } else {
            URI probeUri = parseProbeUri(targetUrl);
            String authority = formatAuthorityKey(probeUri);
            List<Proxy> selected = selector.select(probeUri);
            if (selected != null && !selected.isEmpty()) {
                Proxy first = selected.get(0);
                if (first != null && first.type() != Proxy.Type.DIRECT && first.address() instanceof InetSocketAddress addr) {
                    cacheKey = "PROXY:" + addr.getHostString() + ":" + addr.getPort();
                } else if (first != null && first.type() == Proxy.Type.DIRECT) {
                    cacheKey = "DIRECT:" + authority;
                } else {
                    cacheKey = "SYS_DEFAULT:" + authority;
                }
            } else {
                cacheKey = "SYS_DEFAULT:" + authority;
            }
        }
        HttpClient client;
        HttpClient evicted = null;
        synchronized (CLIENT_CACHE_LOCK) {
            client = CLIENT_CACHE.get(cacheKey);
            if (client == null) {
                client = HttpClient.newBuilder()
                        .connectTimeout(Duration.ofSeconds(15))
                        .proxy(selector)
                        .build();
                if (CLIENT_CACHE.size() >= MAX_CACHED_CLIENTS) {
                    var it = CLIENT_CACHE.entrySet().iterator();
                    if (it.hasNext()) {
                        evicted = it.next().getValue();
                        it.remove();
                    }
                }
                CLIENT_CACHE.put(cacheKey, client);
            }
        }
        closeHttpClientQuietly(evicted);
        return client;
    }

    public static void shutdownClients() {
        List<HttpClient> toClose;
        synchronized (CLIENT_CACHE_LOCK) {
            toClose = new ArrayList<>(CLIENT_CACHE.values());
            CLIENT_CACHE.clear();
        }
        for (HttpClient client : toClose) {
            closeHttpClientQuietly(client);
        }
    }

    static int getCachedClientCount() {
        synchronized (CLIENT_CACHE_LOCK) {
            return CLIENT_CACHE.size();
        }
    }

    private static URI parseProbeUri(String targetUrl) {
        if (targetUrl != null && !targetUrl.isBlank()) {
            try {
                URI u = URI.create(targetUrl.trim());
                if (u.getScheme() != null && u.getHost() != null) {
                    return u;
                }
            } catch (Exception ignored) {
            }
        }
        return URI.create("https://api.openai.com");
    }

    private static String formatAuthorityKey(URI uri) {
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "https";
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "api.openai.com";
        int port = uri.getPort();
        return port > 0 ? (scheme + "://" + host + ":" + port) : (scheme + "://" + host);
    }

    private static void closeHttpClientQuietly(HttpClient client) {
        if (client == null) return;
        try {
            // Why: graceful shutdown() prevents LRU eviction from killing active SSE/Voice streams in flight.
            client.shutdown();
        } catch (Throwable ignored) {}
    }
}
