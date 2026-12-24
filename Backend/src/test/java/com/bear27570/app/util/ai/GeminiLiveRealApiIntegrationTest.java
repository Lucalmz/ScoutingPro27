package com.bear27570.app.util.ai;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Conditional integration tests against Google's live Gemini Live endpoints
 * ({@code gemini-live-1} via {@code BidiGenerateContent} and {@code gemini-live-duplex-1}
 * via Live Interactions API).
 * <p>
 * Reads {@code GEMINI_API_KEY} (plus optional {@code GEMINI_BASE_URL}, {@code GEMINI_PROXY_HOST},
 * {@code GEMINI_PROXY_PORT}) from a gitignored {@code .env.local} file (or environment/JVM properties).
 * Automatically skips live network assertions when no key/file is present.
 */
class GeminiLiveRealApiIntegrationTest {

    static Map<String, String> loadEnvMap() {
        return loadEnvMap(List.of(Path.of(".env.local"), Path.of("..", ".env.local")));
    }

    static Map<String, String> loadEnvMap(List<Path> candidates) {
        Map<String, String> env = new LinkedHashMap<>();
        if (candidates == null) {
            return env;
        }
        for (Path candidate : candidates) {
            if (candidate == null || !Files.isRegularFile(candidate)) {
                continue;
            }
            try {
                for (String rawLine : Files.readAllLines(candidate, StandardCharsets.UTF_8)) {
                    String line = rawLine.trim();
                    if (line.isEmpty() || line.startsWith("#")) {
                        continue;
                    }
                    if (line.startsWith("export ")) {
                        line = line.substring(7).trim();
                    }
                    int eq = line.indexOf('=');
                    if (eq <= 0) {
                        continue;
                    }
                    String key = line.substring(0, eq).trim();
                    String val = line.substring(eq + 1).trim();
                    if ((val.startsWith("\"") && val.endsWith("\"") && val.length() >= 2)
                            || (val.startsWith("'") && val.endsWith("'") && val.length() >= 2)) {
                        val = val.substring(1, val.length() - 1);
                    }
                    if (!key.isEmpty() && !val.isEmpty()) {
                        env.putIfAbsent(key, val);
                    }
                }
            } catch (Exception ignored) {
                // Treat unreadable local env files safely as absent
            }
        }
        return env;
    }

    private static String resolveConfig(Map<String, String> env, String key) {
        String fromFile = env.get(key);
        if (fromFile != null && !fromFile.isBlank()) {
            return fromFile.trim();
        }
        String fromSysEnv = System.getenv(key);
        if (fromSysEnv != null && !fromSysEnv.isBlank()) {
            return fromSysEnv.trim();
        }
        String fromProp = System.getProperty(key);
        return (fromProp != null && !fromProp.isBlank()) ? fromProp.trim() : null;
    }

    private static Integer parseOptionalPort(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            int p = Integer.parseInt(raw.trim());
            return (p >= 1 && p <= 65535) ? p : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * Detect upstream Free Tier rate-limit / quota exhaustion responses so CI/local runs
     * skip gracefully rather than flagging an external quota wall as a relay protocol regression.
     */
    private static boolean isUpstreamQuotaExhausted(List<String> errors, String closedInfo) {
        String combined = (String.join(" | ", errors) + " | " + (closedInfo != null ? closedInfo : ""))
                .toLowerCase(java.util.Locale.ROOT);
        return combined.contains("rate limit exceeded")
                || combined.contains("quota exceeded")
                || combined.contains("resource_exhausted")
                || combined.contains("too many requests");
    }

    @Test
    void testMissingEnvFileReturnsEmptyMap(@TempDir Path tempDir) {
        Path missing = tempDir.resolve("nonexistent.env.local");
        Map<String, String> loaded = loadEnvMap(List.of(missing));
        assertThat(loaded).isEmpty();
    }

    @Test
    void testRealGeminiLive1BidiSession() throws Exception {
        Map<String, String> env = loadEnvMap();
        String apiKey = resolveConfig(env, "GEMINI_API_KEY");
        Assumptions.assumeTrue(
                apiKey != null && !apiKey.isBlank(),
                "Skipping live Gemini API test: .env.local or GEMINI_API_KEY not present"
        );

        String baseUrl = resolveConfig(env, "GEMINI_BASE_URL");
        if (baseUrl == null) {
            baseUrl = "https://generativelanguage.googleapis.com/v1beta";
        }
        String proxyHost = resolveConfig(env, "GEMINI_PROXY_HOST");
        Integer proxyPort = parseOptionalPort(resolveConfig(env, "GEMINI_PROXY_PORT"));

        BlockingQueue<JsonObject> events = new LinkedBlockingQueue<>();
        List<String> errors = new CopyOnWriteArrayList<>();
        AtomicReference<String> closedInfo = new AtomicReference<>();

        GeminiLiveRelaySession relay = new GeminiLiveRelaySession(
                baseUrl,
                apiKey,
                "gemini-live-1",
                "Kore",
                "You are a concise test assistant. Reply briefly.",
                List.of(),
                "minimal",
                null,
                proxyHost,
                proxyPort,
                new AiVoiceRelaySession.RelayEventListener() {
                    @Override
                    public void onEvent(JsonObject event) {
                        events.offer(event);
                    }

                    @Override
                    public void onError(String code, String message) {
                        errors.add(code + ": " + message);
                    }

                    @Override
                    public void onClosed(int statusCode, String reason) {
                        closedInfo.compareAndSet(null, "close(" + statusCode + "): " + reason);
                    }
                }
        );

        try {
            relay.connect();

            JsonObject ready = null;
            long readyDeadline = System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(20);
            while (System.currentTimeMillis() < readyDeadline && ready == null) {
                if (!errors.isEmpty() || closedInfo.get() != null) {
                    break;
                }
                JsonObject evt = events.poll(250, TimeUnit.MILLISECONDS);
                if (evt != null && "ready".equals(evt.get("type").getAsString())) {
                    ready = evt;
                }
            }

            Assumptions.assumeFalse(
                    isUpstreamQuotaExhausted(errors, closedInfo.get()),
                    "Skipping live gemini-live-1 test due to upstream quota/rate-limit: " + errors + " | " + closedInfo.get()
            );
            assertThat(errors)
                    .withFailMessage("Gemini Live 1 handshake errors: %s | closed: %s", errors, closedInfo.get())
                    .isEmpty();
            assertThat(ready)
                    .withFailMessage("Timed out waiting for ready on gemini-live-1 | closed: %s", closedInfo.get())
                    .isNotNull();
            assertThat(ready.get("model").getAsString()).isEqualTo("gemini-live-1");

            relay.sendText("Say hello in three words.");

            boolean sawAudioOrTranscript = false;
            boolean sawTurnComplete = false;
            long replyDeadline = System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(25);
            while (System.currentTimeMillis() < replyDeadline && !(sawAudioOrTranscript && sawTurnComplete)) {
                if (!errors.isEmpty()) {
                    break;
                }
                JsonObject evt = events.poll(250, TimeUnit.MILLISECONDS);
                if (evt == null) {
                    if (closedInfo.get() != null) break;
                    continue;
                }
                String type = evt.get("type").getAsString();
                if ("audio".equals(type) || ("transcript".equals(type) && "assistant".equals(evt.get("role").getAsString()))) {
                    sawAudioOrTranscript = true;
                } else if ("turn_complete".equals(type)) {
                    sawTurnComplete = true;
                }
            }

            Assumptions.assumeFalse(
                    isUpstreamQuotaExhausted(errors, closedInfo.get()),
                    "Skipping live gemini-live-1 test due to upstream quota/rate-limit: " + errors + " | " + closedInfo.get()
            );
            assertThat(errors)
                    .withFailMessage("Gemini Live 1 runtime errors: %s | closed: %s", errors, closedInfo.get())
                    .isEmpty();
            assertThat(sawAudioOrTranscript)
                    .withFailMessage("Expected audio or assistant transcript from gemini-live-1 | closed: %s", closedInfo.get())
                    .isTrue();
            assertThat(sawTurnComplete)
                    .withFailMessage("Expected turn_complete from gemini-live-1 | closed: %s", closedInfo.get())
                    .isTrue();
        } finally {
            relay.close();
        }
    }

    @Test
    void testRealGeminiLiveDuplex1InteractionsSession() throws Exception {
        Map<String, String> env = loadEnvMap();
        String apiKey = resolveConfig(env, "GEMINI_API_KEY");
        Assumptions.assumeTrue(
                apiKey != null && !apiKey.isBlank(),
                "Skipping live Gemini API test: .env.local or GEMINI_API_KEY not present"
        );

        String baseUrl = resolveConfig(env, "GEMINI_BASE_URL");
        if (baseUrl == null) {
            baseUrl = "https://generativelanguage.googleapis.com/v1beta";
        }
        String proxyHost = resolveConfig(env, "GEMINI_PROXY_HOST");
        Integer proxyPort = parseOptionalPort(resolveConfig(env, "GEMINI_PROXY_PORT"));

        BlockingQueue<JsonObject> events = new LinkedBlockingQueue<>();
        List<String> errors = new CopyOnWriteArrayList<>();
        AtomicReference<String> closedInfo = new AtomicReference<>();

        GeminiLiveInteractionsRelaySession relay = new GeminiLiveInteractionsRelaySession(
                baseUrl,
                apiKey,
                "gemini-live-duplex-1",
                "Fola",
                "Greet the user in three short words as soon as the session begins.",
                List.of(),
                "low",
                null,
                proxyHost,
                proxyPort,
                new AiVoiceRelaySession.RelayEventListener() {
                    @Override
                    public void onEvent(JsonObject event) {
                        events.offer(event);
                    }

                    @Override
                    public void onError(String code, String message) {
                        errors.add(code + ": " + message);
                    }

                    @Override
                    public void onClosed(int statusCode, String reason) {
                        closedInfo.compareAndSet(null, "close(" + statusCode + "): " + reason);
                    }
                }
        );

        try {
            relay.connect();

            JsonObject ready = null;
            boolean sawAnyFollowupEvent = false;
            long readyDeadline = System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(20);
            while (System.currentTimeMillis() < readyDeadline && ready == null) {
                if (!errors.isEmpty() || closedInfo.get() != null) {
                    break;
                }
                JsonObject evt = events.poll(250, TimeUnit.MILLISECONDS);
                if (evt == null) continue;
                String type = evt.get("type").getAsString();
                if ("ready".equals(type)) {
                    ready = evt;
                } else if ("session_resumption".equals(type) || "audio".equals(type) || "transcript".equals(type) || "status".equals(type)) {
                    sawAnyFollowupEvent = true;
                }
            }

            Assumptions.assumeFalse(
                    isUpstreamQuotaExhausted(errors, closedInfo.get()),
                    "Skipping live gemini-live-duplex-1 test due to upstream quota/rate-limit: " + errors + " | " + closedInfo.get()
            );
            assertThat(errors)
                    .withFailMessage("Gemini Live Duplex 1 handshake errors: %s | closed: %s", errors, closedInfo.get())
                    .isEmpty();
            assertThat(ready)
                    .withFailMessage("Timed out waiting for ready on gemini-live-duplex-1 | closed: %s", closedInfo.get())
                    .isNotNull();
            assertThat(ready.get("duplex").getAsBoolean()).isTrue();

            long streamDeadline = System.currentTimeMillis() + TimeUnit.SECONDS.toMillis(20);
            while (System.currentTimeMillis() < streamDeadline) {
                if (!errors.isEmpty() || closedInfo.get() != null) {
                    break;
                }
                JsonObject evt = events.poll(250, TimeUnit.MILLISECONDS);
                if (evt != null) {
                    String type = evt.get("type").getAsString();
                    if ("audio".equals(type) || "transcript".equals(type) || "status".equals(type) || "session_resumption".equals(type)) {
                        sawAnyFollowupEvent = true;
                        if ("audio".equals(type) || "transcript".equals(type)) {
                            break;
                        }
                    }
                }
            }

            Assumptions.assumeFalse(
                    isUpstreamQuotaExhausted(errors, closedInfo.get()),
                    "Skipping live gemini-live-duplex-1 test due to upstream quota/rate-limit: " + errors + " | " + closedInfo.get()
            );
            assertThat(errors)
                    .withFailMessage("Gemini Live Duplex 1 runtime errors: %s | closed: %s", errors, closedInfo.get())
                    .isEmpty();
            assertThat(sawAnyFollowupEvent)
                    .withFailMessage("Expected audio/transcript/status/session_resumption from gemini-live-duplex-1 | closed: %s", closedInfo.get())
                    .isTrue();
        } finally {
            relay.close();
        }
    }
}
