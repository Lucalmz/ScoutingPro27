package com.bear27570.app;

import com.bear27570.app.db.JdbiConfig;
import com.bear27570.app.routes.ApiRoutes;
import com.bear27570.app.routes.ai.AiUrlGuard;
import com.bear27570.app.util.AESUtil;
import com.bear27570.app.util.JwtUtil;
import com.bear27570.app.util.ai.GeminiLiveInteractionsRelaySession;
import com.bear27570.app.util.ai.GeminiLiveRelaySession;
import com.bear27570.app.util.ai.OpenAiRealtimeRelaySession;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.javalin.Javalin;
import org.flywaydb.core.Flyway;
import org.jdbi.v3.core.Jdbi;
import org.jdbi.v3.sqlobject.SqlObjectPlugin;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

public class AiVoiceRoutesTest {

    @TempDir
    Path tempDir;

    private Jdbi jdbi;
    private ApiRoutes apiRoutes;
    private Javalin app;
    private Javalin mockUpstream;
    private String prevDataDir;

    @BeforeEach
    void setUp() throws Exception {
        prevDataDir = System.getProperty("scouting.data.dir");
        System.setProperty("scouting.data.dir", tempDir.toAbsolutePath().toString());
        JwtUtil.resetForTest();
        AESUtil.resetForTest();
        AESUtil.initMasterKey();

        String url = "jdbc:h2:mem:voice_test_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
        Flyway.configure()
                .dataSource(url, "sa", "")
                .locations("classpath:db")
                .load()
                .migrate();

        jdbi = Jdbi.create(url, "sa", "");
        jdbi.installPlugin(new SqlObjectPlugin());

        apiRoutes = new ApiRoutes(jdbi);
        app = Javalin.create(config -> {
            config.http.maxRequestSize = 15_000_000L;
            config.jetty.modifyWebSocketServletFactory(factory -> {
                factory.setMaxTextMessageSize(2 * 1024 * 1024);
                factory.setMaxBinaryMessageSize(2 * 1024 * 1024);
                factory.setIdleTimeout(Duration.ofMinutes(5));
            });
            apiRoutes.register(config.routes);
        }).start(0);
    }

    @AfterEach
    void tearDown() throws Exception {
        try {
            if (mockUpstream != null) {
                mockUpstream.stop();
            }
            if (apiRoutes != null) {
                apiRoutes.shutdown();
            }
            if (app != null) {
                app.stop();
            }
            JdbiConfig.closeDataSources();
        } finally {
            AESUtil.resetForTest();
            JwtUtil.resetForTest();
            if (prevDataDir == null) {
                System.clearProperty("scouting.data.dir");
            } else {
                System.setProperty("scouting.data.dir", prevDataDir);
            }
        }
    }

    @Test
    void testUrlResolversAndWebSocketSsrfGuard() {
        assertThat(AiUrlGuard.isSafeWebSocketUrl("wss://generativelanguage.googleapis.com/ws/test")).isTrue();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("ws://localhost:8080/ws/test")).isTrue();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("ws://127.0.0.1:9000/ws/test")).isTrue();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("ws://192.168.1.50/ws/test")).isFalse();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("ws://10.0.0.5/ws/test")).isFalse();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("ws://169.254.169.254/latest")).isFalse();
        assertThat(AiUrlGuard.isSafeWebSocketUrl("https://api.openai.com")).isFalse();

        assertThat(GeminiLiveRelaySession.resolveWebSocketUrl(null))
                .isEqualTo("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent");
        assertThat(GeminiLiveRelaySession.resolveWebSocketUrl("https://proxy.example.com/v1alpha/"))
                .isEqualTo("wss://proxy.example.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent");
        assertThat(GeminiLiveInteractionsRelaySession.resolveWebSocketUrl(null))
                .isEqualTo("wss://generativelanguage.googleapis.com/v1beta/interactions/live");
        assertThat(GeminiLiveInteractionsRelaySession.resolveWebSocketUrl("https://proxy.example.com/v1beta/"))
                .isEqualTo("wss://proxy.example.com/v1beta/interactions/live");

        assertThat(OpenAiRealtimeRelaySession.resolveWebSocketUrl(null, "gpt-realtime"))
                .isEqualTo("wss://api.openai.com/v1/realtime?model=gpt-realtime");
        assertThat(OpenAiRealtimeRelaySession.resolveWebSocketUrl("http://localhost:9000/v1", "gpt-realtime-mini"))
                .isEqualTo("ws://localhost:9000/v1/realtime?model=gpt-realtime-mini");
    }

    @Test
    void testWsVoiceRejectsUnauthorizedAndSsrf() throws Exception {
        HttpClient http = HttpClient.newHttpClient();
        String wsUrl = "ws://localhost:" + app.port() + "/ws/ai/voice";

        BlockingQueue<String> unauthMsgs = new LinkedBlockingQueue<>();
        WebSocket unauthWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(unauthMsgs))
                .get(5, TimeUnit.SECONDS);

        unauthWs.sendText("{\"type\":\"start\",\"token\":\"bad.jwt.token\",\"provider\":\"GEMINI\"}", true).join();
        String unauthErr = unauthMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(unauthErr).isNotNull();
        JsonObject unauthJson = JsonParser.parseString(unauthErr).getAsJsonObject();
        assertThat(unauthJson.get("type").getAsString()).isEqualTo("error");
        assertThat(unauthJson.get("code").getAsString()).isEqualTo("UNAUTHORIZED");
        unauthWs.abort();

        // Register user & save profile with unsafe private IP via direct DB update? Wait: profile save blocks SSRF,
        // so test transcribe SSRF and missing profile on WS as well.
        String[] auth = registerUser("voice_sec_user", "secret123");
        String userId = auth[0];
        String token = auth[1];

        BlockingQueue<String> missingMsgs = new LinkedBlockingQueue<>();
        WebSocket missingWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(missingMsgs))
                .get(5, TimeUnit.SECONDS);
        missingWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"nonexistent\"}", true).join();
        String missingErr = missingMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(missingErr).isNotNull();
        assertThat(JsonParser.parseString(missingErr).getAsJsonObject().get("code").getAsString())
                .isEqualTo("PROFILE_NOT_FOUND");
        missingWs.abort();

        // Insert a private-IP profile directly in DB to ensure WS relay enforces SSRF defense-in-depth
        jdbi.useHandle(h -> h.execute(
                "INSERT INTO ai_provider_profiles (id, user_id, name, preset_id, protocol, api_key_encrypted, base_url, model_name, is_active) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                "prof-ssrf", userId, "Unsafe", "custom", "GEMINI", AESUtil.encrypt("AIzaDummyKey123456"), "http://192.168.1.99/v1beta", "gemini-3.8-live", false
        ));

        BlockingQueue<String> ssrfMsgs = new LinkedBlockingQueue<>();
        WebSocket ssrfWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(ssrfMsgs))
                .get(5, TimeUnit.SECONDS);
        ssrfWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"prof-ssrf\"}", true).join();
        String ssrfErr = ssrfMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(ssrfErr).isNotNull();
        assertThat(JsonParser.parseString(ssrfErr).getAsJsonObject().get("code").getAsString())
                .isEqualTo("FORBIDDEN_URL");
        ssrfWs.abort();
    }

    @Test
    void testGeminiLiveFullDuplexRelayWithBinaryFramesAndLargeContext() throws Exception {
        AtomicReference<String> capturedApiKeyHeader = new AtomicReference<>();
        List<JsonObject> upstreamReceived = new CopyOnWriteArrayList<>();

        mockUpstream = Javalin.create(cfg -> {
            cfg.jetty.modifyWebSocketServletFactory(f -> f.setMaxTextMessageSize(2 * 1024 * 1024));
            cfg.routes.ws("/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent", ws -> {
                ws.onConnect(ctx -> capturedApiKeyHeader.set(ctx.header("x-goog-api-key")));
                ws.onMessage(ctx -> {
                    JsonObject obj = JsonParser.parseString(ctx.message()).getAsJsonObject();
                    upstreamReceived.add(obj);
                    if (obj.has("setup")) {
                        // Send setupComplete as a BINARY UTF-8 frame (mirrors real Google Gemini Live behavior)
                        ctx.send(ByteBuffer.wrap("{\"setupComplete\":{}}".getBytes(StandardCharsets.UTF_8)));
                    } else if (obj.has("realtimeInput")) {
                        JsonObject rt = obj.getAsJsonObject("realtimeInput");
                        if (rt.has("audio")) {
                            String pcmOut = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3, 4});
                            String serverReply = "{"
                                    + "\"serverContent\":{"
                                    + "\"inputTranscription\":{\"text\":\"Compare Team 27570\"},"
                                    + "\"outputTranscription\":{\"text\":\"Team 27570 averages 148 points.\"},"
                                    + "\"modelTurn\":{\"parts\":[{\"inlineData\":{\"mimeType\":\"audio/pcm;rate=24000\",\"data\":\"" + pcmOut + "\"}}]},"
                                    + "\"turnComplete\":true"
                                    + "}"
                                    + "}";
                            ctx.send(ByteBuffer.wrap(serverReply.getBytes(StandardCharsets.UTF_8)));
                        } else if (rt.has("text")) {
                            String interruptedReply = "{\"serverContent\":{\"interrupted\":true}}";
                            ctx.send(ByteBuffer.wrap(interruptedReply.getBytes(StandardCharsets.UTF_8)));
                        }
                    }
                });
            });
        }).start(0);

        String[] auth = registerUser("gemini_live_user", "secret123");
        String userId = auth[0];
        String token = auth[1];

        String profileId = createProfile(userId, token, "Gemini Live Profile", "GEMINI",
                "AIzaSyTestLiveKey1234567890", "http://localhost:" + mockUpstream.port() + "/v1beta", "gemini-flash-latest");

        HttpClient http = HttpClient.newHttpClient();
        BlockingQueue<String> clientMsgs = new LinkedBlockingQueue<>();
        WebSocket clientWs = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(clientMsgs))
                .get(5, TimeUnit.SECONDS);

        // Include >70KB systemPrompt to also verify Jetty 2MB WS frame limit works end-to-end
        String largePrompt = "You are BIOBUZZ Tactical Copilot. " + "ContextLine ".repeat(6500);
        JsonObject startPayload = new JsonObject();
        startPayload.addProperty("type", "start");
        startPayload.addProperty("token", token);
        startPayload.addProperty("profileId", profileId);
        startPayload.addProperty("model", "gemini-3.8-live");
        startPayload.addProperty("voice", "Kore");
        startPayload.addProperty("systemPrompt", largePrompt);
        JsonArray history = new JsonArray();
        JsonObject h1 = new JsonObject();
        h1.addProperty("role", "user");
        h1.addProperty("content", "Prior scouting question");
        history.add(h1);
        startPayload.add("history", history);

        clientWs.sendText(startPayload.toString(), true).join();

        String readyRaw = clientMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(readyRaw).isNotNull();
        JsonObject ready = JsonParser.parseString(readyRaw).getAsJsonObject();
        assertThat(ready.get("type").getAsString()).isEqualTo("ready");
        assertThat(ready.get("engine").getAsString()).isEqualTo("gemini-live");
        assertThat(ready.get("model").getAsString()).isEqualTo("gemini-3.8-live");
        assertThat(ready.get("inputSampleRate").getAsInt()).isEqualTo(16000);
        assertThat(capturedApiKeyHeader.get()).isEqualTo("AIzaSyTestLiveKey1234567890");

        // Verify setup + seeded history sent to Gemini upstream
        assertThat(upstreamReceived).isNotEmpty();
        JsonObject setup = upstreamReceived.get(0).getAsJsonObject("setup");
        assertThat(setup.get("model").getAsString()).isEqualTo("models/gemini-3.8-live");
        assertThat(setup.getAsJsonObject("generationConfig").has("thinkingConfig")).isFalse();
        assertThat(setup.has("inputAudioTranscription")).isTrue();
        assertThat(setup.has("outputAudioTranscription")).isTrue();
        assertThat(setup.has("contextWindowCompression")).isTrue();

        // Stream audio chunk
        String pcmIn = Base64.getEncoder().encodeToString(new byte[]{10, 20, 30, 40});
        clientWs.sendText("{\"type\":\"audio\",\"data\":\"" + pcmIn + "\"}", true).join();

        boolean sawAudio = false;
        boolean sawUserTranscript = false;
        boolean sawAssistantTranscript = false;
        boolean sawTurnComplete = false;
        for (int i = 0; i < 6; i++) {
            String m = clientMsgs.poll(5, TimeUnit.SECONDS);
            assertThat(m).isNotNull();
            JsonObject evt = JsonParser.parseString(m).getAsJsonObject();
            String type = evt.get("type").getAsString();
            switch (type) {
                case "audio" -> {
                    sawAudio = true;
                    assertThat(evt.get("sampleRate").getAsInt()).isEqualTo(24000);
                }
                case "transcript" -> {
                    if ("user".equals(evt.get("role").getAsString())) {
                        sawUserTranscript = true;
                        assertThat(evt.get("text").getAsString()).contains("27570");
                    } else if ("assistant".equals(evt.get("role").getAsString())) {
                        sawAssistantTranscript = true;
                        assertThat(evt.get("text").getAsString()).contains("148");
                    }
                }
                case "turn_complete" -> sawTurnComplete = true;
            }
            if (sawAudio && sawUserTranscript && sawAssistantTranscript && sawTurnComplete) {
                break;
            }
        }
        assertThat(sawAudio).isTrue();
        assertThat(sawUserTranscript).isTrue();
        assertThat(sawAssistantTranscript).isTrue();
        assertThat(sawTurnComplete).isTrue();

        // Verify mid-call text & interrupted signal
        clientWs.sendText("{\"type\":\"text\",\"text\":\"Stop and focus on #12345\"}", true).join();
        String interruptedRaw = clientMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(interruptedRaw).isNotNull();
        assertThat(JsonParser.parseString(interruptedRaw).getAsJsonObject().get("type").getAsString())
                .isEqualTo("interrupted");

        clientWs.sendText("{\"type\":\"stop\"}", true).join();
        clientWs.abort();
    }

    @Test
    void testGeminiLive1DefaultModelThinkingResumptionAndContextUpdate() throws Exception {
        List<JsonObject> upstreamReceived = new CopyOnWriteArrayList<>();

        mockUpstream = Javalin.create(cfg -> {
            cfg.jetty.modifyWebSocketServletFactory(f -> f.setMaxTextMessageSize(2 * 1024 * 1024));
            cfg.routes.ws("/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent", ws -> {
                ws.onMessage(ctx -> {
                    JsonObject obj = JsonParser.parseString(ctx.message()).getAsJsonObject();
                    upstreamReceived.add(obj);
                    if (obj.has("setup")) {
                        ctx.send(ByteBuffer.wrap("{\"setupComplete\":{}}".getBytes(StandardCharsets.UTF_8)));
                        ctx.send(ByteBuffer.wrap(
                                "{\"sessionResumptionUpdate\":{\"newHandle\":\"gem-live1-handle-abc\",\"resumable\":true}}"
                                        .getBytes(StandardCharsets.UTF_8)));
                    } else if (obj.has("contextUpdate")) {
                        String reply = "{"
                                + "\"serverContent\":{"
                                + "\"interactionStatus\":\"IN_PROGRESS\","
                                + "\"modelTurn\":{\"parts\":[{\"thought\":true,\"text\":\"Analyzing alliance synergy for #27570\"}]},"
                                + "\"outputTranscription\":{\"text\":\"Partner with #12345.\"},"
                                + "\"turnComplete\":true"
                                + "}"
                                + "}";
                        ctx.send(ByteBuffer.wrap(reply.getBytes(StandardCharsets.UTF_8)));
                    }
                });
            });
        }).start(0);

        String[] auth = registerUser("gemini_live1_user", "secret123");
        String userId = auth[0];
        String token = auth[1];
        String profileId = createProfile(userId, token, "Gemini Live 1 Profile", "GEMINI",
                "AIzaSyTestGemLive1Key1234567890", "http://localhost:" + mockUpstream.port() + "/v1beta", "gemini-flash-latest");

        HttpClient http = HttpClient.newHttpClient();

        // Session 1: omit model -> defaults to gemini-live-1, thinkingLevel=high, verify context_update + reasoning + session_resumption
        BlockingQueue<String> msgs1 = new LinkedBlockingQueue<>();
        WebSocket ws1 = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(msgs1))
                .get(5, TimeUnit.SECONDS);

        JsonObject start1 = new JsonObject();
        start1.addProperty("type", "start");
        start1.addProperty("token", token);
        start1.addProperty("profileId", profileId);
        start1.addProperty("voice", "Orus");
        start1.addProperty("thinkingLevel", "high");
        start1.addProperty("systemPrompt", "Initial tactical prompt");
        JsonArray history = new JsonArray();
        JsonObject h1 = new JsonObject();
        h1.addProperty("role", "user");
        h1.addProperty("content", "Prior scouting turn");
        history.add(h1);
        start1.add("history", history);
        ws1.sendText(start1.toString(), true).join();

        JsonObject ready1 = null;
        boolean sawResumption = false;
        for (int i = 0; i < 4 && ready1 == null; i++) {
            String raw = msgs1.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            String evtType = evt.get("type").getAsString();
            if ("ready".equals(evtType)) {
                ready1 = evt;
            } else if ("session_resumption".equals(evtType)) {
                sawResumption = "gem-live1-handle-abc".equals(evt.get("handle").getAsString());
            }
        }
        assertThat(ready1).isNotNull();
        assertThat(ready1.get("model").getAsString()).isEqualTo("gemini-live-1");

        JsonObject setup1 = upstreamReceived.get(0).getAsJsonObject("setup");
        assertThat(setup1.get("model").getAsString()).isEqualTo("models/gemini-live-1");
        JsonObject thinkingCfg1 = setup1.getAsJsonObject("generationConfig").getAsJsonObject("thinkingConfig");
        assertThat(thinkingCfg1.get("thinkingLevel").getAsString()).isEqualTo("HIGH");
        assertThat(thinkingCfg1.get("includeThoughts").getAsBoolean()).isTrue();

        ws1.sendText("{\"type\":\"context_update\",\"systemPrompt\":\"Focus purely on Endgame hang\"}", true).join();

        boolean sawReasoning = false;
        boolean sawStatusInProgress = false;
        boolean sawTranscript = false;
        for (int i = 0; i < 6; i++) {
            String raw = msgs1.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            switch (evt.get("type").getAsString()) {
                case "session_resumption" -> {
                    sawResumption = "gem-live1-handle-abc".equals(evt.get("handle").getAsString());
                }
                case "reasoning" -> {
                    sawReasoning = "Analyzing alliance synergy for #27570".equals(evt.get("text").getAsString());
                }
                case "status" -> {
                    if (evt.has("interactionStatus") && "IN_PROGRESS".equals(evt.get("interactionStatus").getAsString())) {
                        sawStatusInProgress = true;
                    }
                }
                case "transcript" -> {
                    if ("assistant".equals(evt.get("role").getAsString())) {
                        sawTranscript = "Partner with #12345.".equals(evt.get("text").getAsString());
                    }
                }
            }
            if (sawResumption && sawReasoning && sawStatusInProgress && sawTranscript) {
                break;
            }
        }
        assertThat(sawResumption).isTrue();
        assertThat(sawReasoning).isTrue();
        assertThat(sawStatusInProgress).isTrue();
        assertThat(sawTranscript).isTrue();
        assertThat(upstreamReceived).anyMatch(f -> f.has("clientContent"));
        assertThat(upstreamReceived).anyMatch(f -> f.has("contextUpdate")
                && "Focus purely on Endgame hang".equals(
                f.getAsJsonObject("contextUpdate")
                        .getAsJsonObject("systemInstruction")
                        .getAsJsonArray("parts").get(0).getAsJsonObject()
                        .get("text").getAsString()));

        ws1.sendText("{\"type\":\"stop\"}", true).join();
        ws1.abort();

        // Session 2: minimal fast mode + resumptionHandle skips thinkingConfig and skips duplicate clientContent seeding
        upstreamReceived.clear();
        BlockingQueue<String> msgs2 = new LinkedBlockingQueue<>();
        WebSocket ws2 = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(msgs2))
                .get(5, TimeUnit.SECONDS);

        JsonObject start2 = new JsonObject();
        start2.addProperty("type", "start");
        start2.addProperty("token", token);
        start2.addProperty("profileId", profileId);
        start2.addProperty("model", "gemini-live-1");
        start2.addProperty("voice", "Orus");
        start2.addProperty("thinkingLevel", "minimal");
        start2.addProperty("resumptionHandle", "gem-live1-handle-abc");
        start2.add("history", history);
        ws2.sendText(start2.toString(), true).join();

        JsonObject ready2 = null;
        for (int i = 0; i < 4 && ready2 == null; i++) {
            String raw = msgs2.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            if ("ready".equals(evt.get("type").getAsString())) {
                ready2 = evt;
            }
        }
        assertThat(ready2).isNotNull();
        assertThat(ready2.get("model").getAsString()).isEqualTo("gemini-live-1");
        Thread.sleep(60);

        JsonObject setup2 = upstreamReceived.get(0).getAsJsonObject("setup");
        assertThat(setup2.getAsJsonObject("generationConfig").has("thinkingConfig")).isFalse();
        assertThat(setup2.getAsJsonObject("sessionResumption").get("handle").getAsString())
                .isEqualTo("gem-live1-handle-abc");
        assertThat(upstreamReceived).noneMatch(f -> f.has("clientContent"));

        ws2.sendText("{\"type\":\"stop\"}", true).join();
        ws2.abort();
    }

    @Test
    void testGeminiLiveDuplex1RoutesToLiveInteractionsEndpointRoundtrip() throws Exception {
        AtomicReference<String> capturedApiKeyHeader = new AtomicReference<>();
        List<JsonObject> upstreamReceived = new CopyOnWriteArrayList<>();

        mockUpstream = Javalin.create(cfg -> {
            cfg.jetty.modifyWebSocketServletFactory(f -> f.setMaxTextMessageSize(2 * 1024 * 1024));
            cfg.routes.ws("/v1beta/interactions/live", ws -> {
                ws.onConnect(ctx -> capturedApiKeyHeader.set(ctx.header("x-goog-api-key")));
                ws.onMessage(ctx -> {
                    JsonObject obj = JsonParser.parseString(ctx.message()).getAsJsonObject();
                    upstreamReceived.add(obj);
                    String evtType = obj.get("event_type").getAsString();
                    if ("interaction.create".equals(evtType)) {
                        ctx.send("{\"event_type\":\"interaction.created\",\"id\":\"duplex-int-99\"}");
                    } else if ("input.audio.append".equals(evtType)) {
                        String pcmOut = Base64.getEncoder().encodeToString(new byte[]{7, 8, 9, 10});
                        ctx.send("{\"event_type\":\"output.transcript.start\",\"transcript_id\":\"t-m1\",\"source\":\"model\",\"transcription_type\":\"final\"}");
                        ctx.send("{\"event_type\":\"step.delta\",\"delta\":{\"type\":\"audio\",\"data\":\"" + pcmOut + "\",\"mime_type\":\"audio/pcm;rate=24000\"}}");
                        ctx.send("{\"event_type\":\"output.transcript.delta\",\"transcript_id\":\"t-m1\",\"text\":\"Simultaneous reply for #27570.\"}");
                        ctx.send("{\"event_type\":\"output.transcript.stop\",\"transcript_id\":\"t-m1\"}");
                    }
                });
            });
        }).start(0);

        String[] auth = registerUser("gemini_duplex_user", "secret123");
        String userId = auth[0];
        String token = auth[1];
        String profileId = createProfile(userId, token, "Gemini Duplex Profile", "GEMINI",
                "AIzaSyDuplexKey1234567890", "http://localhost:" + mockUpstream.port() + "/v1beta", "gemini-live-duplex-1");

        HttpClient http = HttpClient.newHttpClient();
        BlockingQueue<String> msgs = new LinkedBlockingQueue<>();
        WebSocket clientWs = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(msgs))
                .get(5, TimeUnit.SECONDS);

        JsonObject start = new JsonObject();
        start.addProperty("type", "start");
        start.addProperty("token", token);
        start.addProperty("profileId", profileId);
        start.addProperty("systemPrompt", "Full duplex tactical coach");
        clientWs.sendText(start.toString(), true).join();

        JsonObject ready = null;
        boolean sawResume = false;
        for (int i = 0; i < 4 && ready == null; i++) {
            String raw = msgs.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            if ("ready".equals(evt.get("type").getAsString())) {
                ready = evt;
            } else if ("session_resumption".equals(evt.get("type").getAsString())) {
                sawResume = "duplex-int-99".equals(evt.get("handle").getAsString());
            }
        }
        assertThat(ready).isNotNull();
        assertThat(ready.get("model").getAsString()).isEqualTo("gemini-live-duplex-1");
        assertThat(ready.get("duplex").getAsBoolean()).isTrue();
        assertThat(ready.get("voice").getAsString()).isEqualTo("Fola");
        assertThat(capturedApiKeyHeader.get()).isEqualTo("AIzaSyDuplexKey1234567890");
        assertThat(sawResume).isTrue();

        JsonObject createFrame = upstreamReceived.get(0);
        assertThat(createFrame.get("event_type").getAsString()).isEqualTo("interaction.create");
        assertThat(createFrame.get("store").getAsBoolean()).isFalse();

        String pcmIn = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3, 4});
        clientWs.sendText("{\"type\":\"audio\",\"data\":\"" + pcmIn + "\"}", true).join();

        boolean sawAudio = false;
        boolean sawTranscript = false;
        boolean sawTurnComplete = false;
        for (int i = 0; i < 6; i++) {
            String raw = msgs.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            switch (evt.get("type").getAsString()) {
                case "audio" -> sawAudio = true;
                case "transcript" -> {
                    if ("assistant".equals(evt.get("role").getAsString())
                            && evt.get("text").getAsString().contains("27570")) {
                        sawTranscript = true;
                    }
                }
                case "turn_complete" -> sawTurnComplete = true;
            }
            if (sawAudio && sawTranscript && sawTurnComplete) break;
        }
        assertThat(sawAudio).isTrue();
        assertThat(sawTranscript).isTrue();
        assertThat(sawTurnComplete).isTrue();

        clientWs.sendText("{\"type\":\"stop\"}", true).join();
        clientWs.abort();
    }

    @Test
    void testOpenAiRealtimeGaRelayRoundtrip() throws Exception {
        AtomicReference<String> authHeader = new AtomicReference<>();
        AtomicReference<String> betaHeader = new AtomicReference<>();
        List<JsonObject> upstreamReceived = new CopyOnWriteArrayList<>();
        CountDownLatch sessionUpdateArrived = new CountDownLatch(1);

        mockUpstream = Javalin.create(cfg -> cfg.routes.ws("/v1/realtime", ws -> {
            ws.onConnect(ctx -> {
                authHeader.set(ctx.header("Authorization"));
                betaHeader.set(ctx.header("OpenAI-Beta"));
                ctx.send("{\"type\":\"session.created\",\"session\":{\"id\":\"sess_1\"}}");
            });
            ws.onMessage(ctx -> {
                JsonObject obj = JsonParser.parseString(ctx.message()).getAsJsonObject();
                upstreamReceived.add(obj);
                String t = obj.get("type").getAsString();
                if ("session.update".equals(t)) {
                    sessionUpdateArrived.countDown();
                } else if ("input_audio_buffer.append".equals(t)) {
                    String pcmOut = Base64.getEncoder().encodeToString(new byte[]{5, 6, 7, 8});
                    ctx.send("{\"type\":\"response.output_audio.delta\",\"delta\":\"" + pcmOut + "\"}");
                    ctx.send("{\"type\":\"response.output_audio_transcript.delta\",\"delta\":\"Pick Team 27570.\"}");
                    ctx.send("{\"type\":\"response.done\"}");
                } else if ("response.cancel".equals(t)) {
                    ctx.send("{\"type\":\"input_audio_buffer.speech_started\"}");
                }
            });
        })).start(0);

        String[] auth = registerUser("openai_rt_user", "secret123");
        String userId = auth[0];
        String token = auth[1];

        String profileId = createProfile(userId, token, "OpenAI Realtime", "OPENAI",
                "sk-proj-test-realtime-12345", "http://localhost:" + mockUpstream.port() + "/v1", "gpt-4o");

        HttpClient http = HttpClient.newHttpClient();
        BlockingQueue<String> clientMsgs = new LinkedBlockingQueue<>();
        WebSocket clientWs = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(clientMsgs))
                .get(5, TimeUnit.SECONDS);

        clientWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"" + profileId + "\",\"model\":\"gpt-realtime\",\"voice\":\"coral\",\"systemPrompt\":\"Be concise\"}", true).join();

        String readyRaw = clientMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(readyRaw).isNotNull();
        JsonObject ready = JsonParser.parseString(readyRaw).getAsJsonObject();
        assertThat(ready.get("type").getAsString()).isEqualTo("ready");
        assertThat(ready.get("engine").getAsString()).isEqualTo("openai-realtime");
        assertThat(ready.get("inputSampleRate").getAsInt()).isEqualTo(24000);
        assertThat(authHeader.get()).isEqualTo("Bearer sk-proj-test-realtime-12345");
        // GA models must NOT send OpenAI-Beta header
        assertThat(betaHeader.get()).isNull();

        // Confirm GA session.update schema
        assertThat(sessionUpdateArrived.await(5, TimeUnit.SECONDS)).isTrue();
        JsonObject sessionUpdate = upstreamReceived.stream()
                .filter(o -> "session.update".equals(o.get("type").getAsString()))
                .findFirst()
                .orElseThrow();
        JsonObject sessionObj = sessionUpdate.getAsJsonObject("session");
        assertThat(sessionObj.get("type").getAsString()).isEqualTo("realtime");
        assertThat(sessionObj.has("audio")).isTrue();
        assertThat(sessionObj.getAsJsonObject("audio").getAsJsonObject("output").get("voice").getAsString()).isEqualTo("coral");

        String pcmIn = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3, 4});
        clientWs.sendText("{\"type\":\"audio\",\"data\":\"" + pcmIn + "\"}", true).join();

        boolean sawAudio = false;
        boolean sawTranscript = false;
        boolean sawDone = false;
        for (int i = 0; i < 4; i++) {
            String m = clientMsgs.poll(5, TimeUnit.SECONDS);
            assertThat(m).isNotNull();
            JsonObject evt = JsonParser.parseString(m).getAsJsonObject();
            switch (evt.get("type").getAsString()) {
                case "audio" -> sawAudio = true;
                case "transcript" -> {
                    sawTranscript = true;
                    assertThat(evt.get("text").getAsString()).contains("27570");
                }
                case "turn_complete" -> sawDone = true;
            }
            if (sawAudio && sawTranscript && sawDone) break;
        }
        assertThat(sawAudio).isTrue();
        assertThat(sawTranscript).isTrue();
        assertThat(sawDone).isTrue();

        clientWs.sendText("{\"type\":\"interrupt\"}", true).join();
        String intMsg = clientMsgs.poll(5, TimeUnit.SECONDS);
        assertThat(JsonParser.parseString(intMsg).getAsJsonObject().get("type").getAsString()).isEqualTo("interrupted");

        clientWs.abort();
    }

    @Test
    void testAudioTranscribeEndpointForOpenAiGeminiAndAnthropic() throws Exception {
        AtomicReference<String> openAiMultipartBody = new AtomicReference<>();
        AtomicReference<String> geminiRequestBody = new AtomicReference<>();

        mockUpstream = Javalin.create(cfg -> {
            cfg.routes.post("/v1/audio/transcriptions", ctx -> {
                openAiMultipartBody.set(new String(ctx.bodyAsBytes(), StandardCharsets.UTF_8));
                ctx.status(200).result("{\"text\":\"Check team 27570 endgame\"}").contentType("application/json");
            });
            cfg.routes.post("/v1beta/models/gemini-flash-latest:generateContent", ctx -> {
                geminiRequestBody.set(ctx.body());
                ctx.status(200)
                        .result("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Gemini heard team 12345\"}]}}]}")
                        .contentType("application/json");
            });
        }).start(0);

        String[] auth = registerUser("stt_user", "secret123");
        String userId = auth[0];
        String token = auth[1];

        String openaiProfId = createProfile(userId, token, "OpenAI STT", "OPENAI",
                "sk-stt-12345", "http://localhost:" + mockUpstream.port() + "/v1", "gpt-4o");
        String geminiProfId = createProfile(userId, token, "Gemini STT", "GEMINI",
                "AIzaSttKey12345", "http://localhost:" + mockUpstream.port() + "/v1beta", "gemini-3.8-live");
        String anthropicProfId = createProfile(userId, token, "Claude", "ANTHROPIC",
                "sk-ant-12345", "https://api.anthropic.com", "claude-sonnet-4-20250514");

        HttpClient http = HttpClient.newHttpClient();
        String baseUrl = "http://localhost:" + app.port();
        String dummyAudio = Base64.getEncoder().encodeToString("RIFFfakewavbytes".getBytes(StandardCharsets.UTF_8));

        // 1. Unauthenticated -> 401
        HttpResponse<String> unauthRes = http.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/ai/audio/transcribe"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{\"provider\":\"OPENAI\",\"audioBase64\":\"" + dummyAudio + "\"}"))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(unauthRes.statusCode()).isEqualTo(401);

        // 2. OpenAI multipart transcription
        HttpResponse<String> oaRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + openaiProfId + "\",\"audioBase64\":\"" + dummyAudio + "\",\"mimeType\":\"audio/wav\",\"language\":\"en\"}");
        assertThat(oaRes.statusCode()).isEqualTo(200);
        assertThat(JsonParser.parseString(oaRes.body()).getAsJsonObject().get("text").getAsString())
                .isEqualTo("Check team 27570 endgame");
        assertThat(openAiMultipartBody.get()).contains("name=\"file\"; filename=\"recording.wav\"");
        assertThat(openAiMultipartBody.get()).contains("whisper-1");

        // 3. Gemini inline_data transcription (auto-falls back from gemini-3.8-live to gemini-flash-latest)
        HttpResponse<String> gemRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + geminiProfId + "\",\"audioBase64\":\"" + dummyAudio + "\",\"mimeType\":\"audio/wav\",\"language\":\"zh\"}");
        assertThat(gemRes.statusCode()).isEqualTo(200);
        assertThat(JsonParser.parseString(gemRes.body()).getAsJsonObject().get("text").getAsString())
                .isEqualTo("Gemini heard team 12345");
        assertThat(geminiRequestBody.get()).contains("inline_data");
        assertThat(geminiRequestBody.get()).contains("audio/wav");

        // 4. Anthropic rejected with 400
        HttpResponse<String> antRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + anthropicProfId + "\",\"audioBase64\":\"" + dummyAudio + "\"}");
        assertThat(antRes.statusCode()).isEqualTo(400);
        assertThat(antRes.body()).contains("Anthropic protocol does not support audio transcription");
    }

    @Test
    void testWsVoiceValidationErrorsAndTranscribeEdgeCases() throws Exception {
        AtomicReference<String> lastOpenAiMultipart = new AtomicReference<>();
        AtomicReference<Boolean> returnUpstreamError = new AtomicReference<>(false);
        mockUpstream = Javalin.create(cfg -> {
            cfg.routes.post("/v1/audio/transcriptions", ctx -> {
                if (Boolean.TRUE.equals(returnUpstreamError.get())) {
                    ctx.status(500).result("{\"error\":\"upstream down\"}");
                    return;
                }
                lastOpenAiMultipart.set(new String(ctx.bodyAsBytes(), StandardCharsets.UTF_8));
                ctx.status(200).result("{\"text\":\"Transcribed ok\"}").contentType("application/json");
            });
            cfg.routes.post("/v1beta/models/gemini-flash-latest:generateContent", ctx ->
                    ctx.status(200).result("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"internal\",\"thought\":true},{\"text\":\"Clean text\"}]}}]}").contentType("application/json"));
        }).start(0);

        String[] auth = registerUser("voice_edge_user", "secret123");
        String userId = auth[0];
        String token = auth[1];

        String openaiProfId = createProfile(userId, token, "OA Edge", "OPENAI",
                "sk-edge-123", "http://localhost:" + mockUpstream.port() + "/v1", "gpt-4o");
        String groqProfId = createProfile(userId, token, "Groq Edge", "OPENAI",
                "sk-groq-123", "http://localhost:" + mockUpstream.port() + "/v1", "llama");
        jdbi.useHandle(h -> h.createUpdate("UPDATE ai_provider_profiles SET preset_id = 'groq' WHERE id = :id").bind("id", groqProfId).execute());

        String gemProfId = createProfile(userId, token, "Gem Edge", "GEMINI",
                "AIzaEdge123", "http://localhost:" + mockUpstream.port() + "/v1beta", "gemini-flash-latest");
        String antProfId = createProfile(userId, token, "Ant Edge", "ANTHROPIC",
                "sk-ant-edge", "https://api.anthropic.com", "claude-sonnet-4-20250514");

        // WS protocol validation frames: INVALID_JSON, MISSING_TYPE, UNKNOWN_TYPE, NOT_STARTED, MISSING_PROFILE, UNSUPPORTED_PROTOCOL, KEY_DECRYPT_FAILED, API_KEY_REQUIRED
        HttpClient http = HttpClient.newHttpClient();
        String wsUrl = "ws://localhost:" + app.port() + "/ws/ai/voice";
        BlockingQueue<String> frames = new LinkedBlockingQueue<>();
        WebSocket ws = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(frames))
                .get(5, TimeUnit.SECONDS);

        ws.sendText("not-json", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("BAD_MESSAGE");

        ws.sendText("{not-json", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("INVALID_JSON");

        // Regression #18.6a: non-string token in start must return BAD_MESSAGE and allow subsequent valid start retry
        ws.sendText("{\"type\":\"start\",\"token\":[]}", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("BAD_MESSAGE");

        ws.sendText("{}", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("MISSING_TYPE");

        ws.sendText("{\"type\":\"audio\",\"data\":\"AAAA\"}", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("NOT_STARTED");

        ws.sendText("{\"type\":\"bogus\"}", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("UNKNOWN_TYPE");

        ws.sendText("{\"type\":\"start\",\"token\":\"" + token + "\"}", true).join();
        assertThat(JsonParser.parseString(frames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("MISSING_PROFILE");
        ws.abort();

        // Anthropic profile rejected on WS voice
        BlockingQueue<String> antFrames = new LinkedBlockingQueue<>();
        WebSocket antWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(antFrames))
                .get(5, TimeUnit.SECONDS);
        antWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"" + antProfId + "\"}", true).join();
        assertThat(JsonParser.parseString(antFrames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("UNSUPPORTED_PROTOCOL");
        antWs.abort();

        // Corrupted key on WS voice -> KEY_DECRYPT_FAILED
        jdbi.useHandle(h -> h.execute(
                "INSERT INTO ai_provider_profiles (id, user_id, name, preset_id, protocol, api_key_encrypted, base_url, model_name, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                "prof-corrupt-ws", userId, "Corrupt", "custom", "OPENAI", "corrupted-ciphertext", "https://api.openai.com/v1", "gpt-realtime", false));
        BlockingQueue<String> corruptFrames = new LinkedBlockingQueue<>();
        WebSocket corruptWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(corruptFrames))
                .get(5, TimeUnit.SECONDS);
        corruptWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"prof-corrupt-ws\"}", true).join();
        assertThat(JsonParser.parseString(corruptFrames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("KEY_DECRYPT_FAILED");
        corruptWs.abort();

        // Remote OpenAI with empty key -> API_KEY_REQUIRED
        jdbi.useHandle(h -> h.execute(
                "INSERT INTO ai_provider_profiles (id, user_id, name, preset_id, protocol, api_key_encrypted, base_url, model_name, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                "prof-nokey-ws", userId, "NoKey", "custom", "OPENAI", "", "https://api.openai.com/v1", "gpt-realtime", false));
        BlockingQueue<String> noKeyFrames = new LinkedBlockingQueue<>();
        WebSocket noKeyWs = http.newWebSocketBuilder()
                .buildAsync(URI.create(wsUrl), new QueueListener(noKeyFrames))
                .get(5, TimeUnit.SECONDS);
        noKeyWs.sendText("{\"type\":\"start\",\"token\":\"" + token + "\",\"profileId\":\"prof-nokey-ws\"}", true).join();
        assertThat(JsonParser.parseString(noKeyFrames.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString()).isEqualTo("API_KEY_REQUIRED");
        noKeyWs.abort();

        // Transcribe validation & format edge cases
        String baseUrl = "http://localhost:" + app.port();
        String dummyAudio = Base64.getEncoder().encodeToString("audio-bytes".getBytes(StandardCharsets.UTF_8));
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "[]").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{bad").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"audioBase64\":\"abc\"}").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"profileId\":\"" + openaiProfId + "\"}").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"profileId\":\"" + openaiProfId + "\",\"audioBase64\":\"a\"}").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"profileId\":\"" + openaiProfId + "\",\"audioBase64\":\"data:audio/wav;base64,\"}").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"profileId\":\"prof-corrupt-ws\",\"audioBase64\":\"" + dummyAudio + "\"}").statusCode()).isEqualTo(400);
        assertThat(postJson(http, baseUrl + "/api/ai/audio/transcribe", token, "{\"profileId\":\"prof-nokey-ws\",\"audioBase64\":\"" + dummyAudio + "\"}").statusCode()).isEqualTo(400);

        // Data URL prefix + webm mimeType + Groq preset model selection + Regression #18.6b CR/LF strip on modelOverride
        HttpResponse<String> groqRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + groqProfId + "\",\"audioBase64\":\"data:audio/webm;base64," + dummyAudio + "\",\"mimeType\":\"audio/webm\",\"model\":\"whisper-large-v3\\r\\nInjected: 1\"}");
        assertThat(groqRes.statusCode()).isEqualTo(200);
        assertThat(lastOpenAiMultipart.get()).contains("filename=\"recording.webm\"").contains("whisper-large-v3Injected: 1").doesNotContain("whisper-large-v3\r\nInjected");

        // Gemini ignores thought=true parts in STT response
        HttpResponse<String> gemRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + gemProfId + "\",\"audioBase64\":\"" + dummyAudio + "\"}");
        assertThat(gemRes.statusCode()).isEqualTo(200);
        assertThat(JsonParser.parseString(gemRes.body()).getAsJsonObject().get("text").getAsString()).isEqualTo("Clean text");

        // Upstream 500 maps to 502
        returnUpstreamError.set(true);
        HttpResponse<String> errRes = postJson(http, baseUrl + "/api/ai/audio/transcribe", token,
                "{\"profileId\":\"" + openaiProfId + "\",\"audioBase64\":\"" + dummyAudio + "\"}");
        assertThat(errRes.statusCode()).isEqualTo(502);
    }

    @Test
    void testWsVoiceEndToEndToolCallsAndToolResultRoundtrip() throws Exception {
        List<JsonObject> upstreamReceived = new CopyOnWriteArrayList<>();
        CountDownLatch sessionUpdateArrived = new CountDownLatch(1);
        CountDownLatch responseCreateAfterToolResult = new CountDownLatch(1);

        mockUpstream = Javalin.create(cfg -> cfg.routes.ws("/v1/realtime", ws -> {
            ws.onConnect(ctx -> ctx.send("{\"type\":\"session.created\",\"session\":{\"id\":\"sess_tools\"}}"));
            ws.onMessage(ctx -> {
                JsonObject obj = JsonParser.parseString(ctx.message()).getAsJsonObject();
                upstreamReceived.add(obj);
                String t = obj.get("type").getAsString();
                if ("session.update".equals(t)) {
                    sessionUpdateArrived.countDown();
                } else if ("input_audio_buffer.append".equals(t)) {
                    ctx.send("{\"type\":\"response.function_call_arguments.done\",\"call_id\":\"vc_1\",\"name\":\"get_team_profile\",\"arguments\":\"{\\\"teamNumber\\\":27570}\"}");
                    ctx.send("{\"type\":\"response.done\",\"response\":{\"usage\":{\"input_tokens\":5,\"output_tokens\":4,\"total_tokens\":9}}}");
                } else if ("response.create".equals(t)) {
                    responseCreateAfterToolResult.countDown();
                    ctx.send("{\"type\":\"response.output_audio_transcript.delta\",\"delta\":\"Team 27570 has 150 EPA.\"}");
                    ctx.send("{\"type\":\"response.done\"}");
                }
            });
        })).start(0);

        String[] auth = registerUser("voice_tools_e2e", "secret123");
        String userId = auth[0];
        String token = auth[1];
        String profileId = createProfile(userId, token, "OpenAI Voice Tools", "OPENAI",
                "sk-proj-voice-tools-1234", "http://localhost:" + mockUpstream.port() + "/v1", "gpt-realtime");

        HttpClient http = HttpClient.newHttpClient();
        BlockingQueue<String> clientMsgs = new LinkedBlockingQueue<>();
        WebSocket clientWs = http.newWebSocketBuilder()
                .buildAsync(URI.create("ws://localhost:" + app.port() + "/ws/ai/voice"), new QueueListener(clientMsgs))
                .get(5, TimeUnit.SECONDS);

        String startFrame = "{"
                + "\"type\":\"start\","
                + "\"token\":\"" + token + "\","
                + "\"profileId\":\"" + profileId + "\","
                + "\"tools\":[{\"name\":\"get_team_profile\",\"description\":\"Get team profile\",\"parameters\":{\"type\":\"object\",\"properties\":{\"teamNumber\":{\"type\":\"number\"}}}}]"
                + "}";
        clientWs.sendText(startFrame, true).join();
        assertThat(JsonParser.parseString(clientMsgs.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("type").getAsString()).isEqualTo("ready");
        assertThat(sessionUpdateArrived.await(5, TimeUnit.SECONDS)).isTrue();

        String pcmIn = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3, 4});
        clientWs.sendText("{\"type\":\"audio\",\"data\":\"" + pcmIn + "\"}", true).join();

        String msg1 = clientMsgs.poll(5, TimeUnit.SECONDS);
        String msg2 = clientMsgs.poll(5, TimeUnit.SECONDS);
        JsonObject e1 = JsonParser.parseString(msg1).getAsJsonObject();
        JsonObject e2 = JsonParser.parseString(msg2).getAsJsonObject();
        JsonObject toolCallsFrame = "tool_calls".equals(e1.get("type").getAsString()) ? e1 : e2;
        assertThat(toolCallsFrame.get("type").getAsString()).isEqualTo("tool_calls");
        assertThat(toolCallsFrame.getAsJsonArray("calls").get(0).getAsJsonObject().get("callId").getAsString()).isEqualTo("vc_1");
        // No premature turn_complete before tool_result
        assertThat(clientMsgs.poll(120, TimeUnit.MILLISECONDS)).isNull();

        // Missing callId -> BAD_MESSAGE
        clientWs.sendText("{\"type\":\"tool_result\",\"name\":\"get_team_profile\",\"result\":{}}", true).join();
        assertThat(JsonParser.parseString(clientMsgs.poll(5, TimeUnit.SECONDS)).getAsJsonObject().get("code").getAsString())
                .isEqualTo("BAD_MESSAGE");

        // Valid tool_result -> upstream receives function_call_output + response.create -> final turn_complete
        clientWs.sendText("{\"type\":\"tool_result\",\"callId\":\"vc_1\",\"name\":\"get_team_profile\",\"result\":{\"epa\":150}}", true).join();
        assertThat(responseCreateAfterToolResult.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(upstreamReceived).anyMatch(f -> "conversation.item.create".equals(f.get("type").getAsString())
                && "vc_1".equals(f.getAsJsonObject("item").get("call_id").getAsString()));

        boolean sawTranscript = false;
        boolean sawDone = false;
        for (int i = 0; i < 4; i++) {
            String raw = clientMsgs.poll(5, TimeUnit.SECONDS);
            assertThat(raw).isNotNull();
            JsonObject evt = JsonParser.parseString(raw).getAsJsonObject();
            if ("transcript".equals(evt.get("type").getAsString())) sawTranscript = true;
            if ("turn_complete".equals(evt.get("type").getAsString())) sawDone = true;
            if (sawTranscript && sawDone) break;
        }
        assertThat(sawTranscript).isTrue();
        assertThat(sawDone).isTrue();

        clientWs.sendText("{\"type\":\"stop\"}", true).join();
        clientWs.abort();
    }

    private String[] registerUser(String username, String password) throws Exception {
        HttpClient http = HttpClient.newHttpClient();
        HttpResponse<String> res = http.send(
                HttpRequest.newBuilder(URI.create("http://localhost:" + app.port() + "/api/user/register"))
                        .header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertThat(res.statusCode()).isEqualTo(200);
        JsonObject obj = JsonParser.parseString(res.body()).getAsJsonObject();
        return new String[]{obj.get("id").getAsString(), obj.get("token").getAsString()};
    }

    private String createProfile(String userId, String token, String name, String protocol, String apiKey, String baseUrl, String modelName) throws Exception {
        HttpClient http = HttpClient.newHttpClient();
        JsonObject body = new JsonObject();
        body.addProperty("name", name);
        body.addProperty("protocol", protocol);
        body.addProperty("apiKey", apiKey);
        body.addProperty("baseUrl", baseUrl);
        body.addProperty("modelName", modelName);
        body.addProperty("isActive", true);

        HttpResponse<String> res = postJson(http, "http://localhost:" + app.port() + "/api/users/" + userId + "/ai-profiles", token, body.toString());
        assertThat(res.statusCode()).isEqualTo(200);
        return JsonParser.parseString(res.body()).getAsJsonObject().get("id").getAsString();
    }

    private static HttpResponse<String> postJson(HttpClient http, String url, String token, String json) throws Exception {
        return http.send(
                HttpRequest.newBuilder(URI.create(url))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + token)
                        .POST(HttpRequest.BodyPublishers.ofString(json))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
    }

    private static final class QueueListener implements WebSocket.Listener {
        private final BlockingQueue<String> queue;
        private final StringBuilder buf = new StringBuilder();

        QueueListener(BlockingQueue<String> queue) {
            this.queue = queue;
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buf.append(data);
            if (last) {
                queue.offer(buf.toString());
                buf.setLength(0);
            }
            webSocket.request(1);
            return null;
        }
    }
}
