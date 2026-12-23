package com.bear27570.app.util.ai;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

import java.net.http.WebSocket;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Bidirectional WebSocket relay for Google's Live Interactions API
 * ({@code wss://generativelanguage.googleapis.com/v1beta/interactions/live}),
 * required by full-duplex models such as {@code gemini-live-duplex-1}.
 * <p>
 * Implements {@code interaction.create} (with mandatory {@code store: false}, {@code speech_config},
 * {@code thinking_level}, and create-time silent history {@code input_mode: "silent"}),
 * {@code interaction.connect} resumption, continuous 200ms zero-PCM silence keepalives on
 * {@code input.audio.append}, and normalization of {@code step.delta}, {@code output.audio.delta},
 * {@code output.transcript.*}, {@code interaction.status_update}, and {@code interaction.requires_reconnection}
 * into the client voice protocol.
 */
public final class GeminiLiveInteractionsRelaySession extends AbstractVoiceWsRelay {
    /** Default full-duplex Gemini Live model ID. */
    public static final String DEFAULT_DUPLEX_MODEL = "gemini-live-duplex-1";
    /** Default natural conversational preset voice recommended for Duplex 1. */
    public static final String DEFAULT_DUPLEX_VOICE = "Fola";

    private static final String DEFAULT_WS_ENDPOINT =
            "wss://generativelanguage.googleapis.com/v1beta/interactions/live";
    private static final long SILENCE_KEEPALIVE_INTERVAL_MS = 200L;
    private static final long SILENCE_IDLE_THRESHOLD_MS = 180L;
    /** 200ms of 16kHz mono 16-bit PCM silence (3200 samples * 2 bytes = 6400 zero bytes). */
    private static final String SILENCE_200MS_PCM16_BASE64 =
            Base64.getEncoder().encodeToString(new byte[6400]);
    private static final int MAX_TRACKED_TRANSCRIPTS = 128;

    private final String model;
    private final String voice;
    private final String systemPrompt;
    private final List<Map<String, String>> history;
    private final String thinkingLevel;
    private final String resumptionHandle;
    private final List<JsonObject> tools;
    private final boolean enableSilenceKeepalive;
    private final AtomicBoolean readyEmitted = new AtomicBoolean(false);
    private final AtomicBoolean keepaliveStarted = new AtomicBoolean(false);
    private final ConcurrentHashMap<String, TranscriptTrack> activeTranscripts = new ConcurrentHashMap<>();
    private final Object keepaliveLock = new Object();

    private volatile long lastAudioSentAtMs = 0L;
    private volatile ScheduledExecutorService keepaliveExecutor;

    private record TranscriptTrack(String role, boolean interim) {}

    /**
     * Creates a Live Interactions relay session using default thinking level and a fresh session.
     */
    public GeminiLiveInteractionsRelaySession(
            String baseUrl,
            String rawApiKey,
            String modelName,
            String voiceName,
            String systemPrompt,
            List<Map<String, String>> history,
            String proxyHost,
            Integer proxyPort,
            RelayEventListener listener
    ) {
        this(baseUrl, rawApiKey, modelName, voiceName, systemPrompt, history,
                null, null, proxyHost, proxyPort, listener, true);
    }

    /**
     * Creates a Live Interactions relay session with configurable thinking level and optional interaction resumption ID.
     */
    public GeminiLiveInteractionsRelaySession(
            String baseUrl,
            String rawApiKey,
            String modelName,
            String voiceName,
            String systemPrompt,
            List<Map<String, String>> history,
            String thinkingLevel,
            String resumptionHandle,
            String proxyHost,
            Integer proxyPort,
            RelayEventListener listener
    ) {
        this(baseUrl, rawApiKey, modelName, voiceName, systemPrompt, history,
                thinkingLevel, resumptionHandle, null, proxyHost, proxyPort, listener, true);
    }

    public GeminiLiveInteractionsRelaySession(
            String baseUrl,
            String rawApiKey,
            String modelName,
            String voiceName,
            String systemPrompt,
            List<Map<String, String>> history,
            String thinkingLevel,
            String resumptionHandle,
            List<JsonObject> tools,
            String proxyHost,
            Integer proxyPort,
            RelayEventListener listener
    ) {
        this(baseUrl, rawApiKey, modelName, voiceName, systemPrompt, history,
                thinkingLevel, resumptionHandle, tools, proxyHost, proxyPort, listener, true);
    }

    GeminiLiveInteractionsRelaySession(
            String baseUrl,
            String rawApiKey,
            String modelName,
            String voiceName,
            String systemPrompt,
            List<Map<String, String>> history,
            String thinkingLevel,
            String resumptionHandle,
            String proxyHost,
            Integer proxyPort,
            RelayEventListener listener,
            boolean enableSilenceKeepalive
    ) {
        this(baseUrl, rawApiKey, modelName, voiceName, systemPrompt, history,
                thinkingLevel, resumptionHandle, null, proxyHost, proxyPort, listener, enableSilenceKeepalive);
    }

    GeminiLiveInteractionsRelaySession(
            String baseUrl,
            String rawApiKey,
            String modelName,
            String voiceName,
            String systemPrompt,
            List<Map<String, String>> history,
            String thinkingLevel,
            String resumptionHandle,
            List<JsonObject> tools,
            String proxyHost,
            Integer proxyPort,
            RelayEventListener listener,
            boolean enableSilenceKeepalive
    ) {
        super(resolveWebSocketUrl(baseUrl), rawApiKey, proxyHost, proxyPort, listener);
        String resolvedModel = (modelName != null && !modelName.isBlank()) ? modelName.trim() : DEFAULT_DUPLEX_MODEL;
        if (resolvedModel.startsWith("models/")) {
            resolvedModel = resolvedModel.substring(7);
        }
        this.model = resolvedModel;
        this.voice = (voiceName != null && !voiceName.isBlank()) ? voiceName.trim() : DEFAULT_DUPLEX_VOICE;
        this.systemPrompt = systemPrompt != null ? systemPrompt.trim() : "";
        this.history = trimRecentHistory(history);
        this.thinkingLevel = normalizeDuplexThinkingLevel(thinkingLevel);
        this.resumptionHandle = (resumptionHandle != null && !resumptionHandle.isBlank())
                ? resumptionHandle.trim()
                : null;
        this.tools = tools != null ? List.copyOf(tools) : List.of();
        this.enableSilenceKeepalive = enableSilenceKeepalive;
    }

    /**
     * Returns {@code true} for Gemini Live models that require the Live Interactions API
     * ({@code /v1beta/interactions/live}) instead of {@code BidiGenerateContent} (e.g. {@code gemini-live-duplex-1}).
     */
    public static boolean isLiveInteractionsRequiredModel(String modelName) {
        if (modelName == null || modelName.isBlank()) {
            return false;
        }
        String lower = modelName.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("models/")) {
            lower = lower.substring(7);
        }
        return lower.contains("duplex");
    }

    /**
     * Normalizes thinking level for Duplex 1 ({@code low}, {@code medium}, {@code high}),
     * defaulting {@code null}, {@code minimal}, or unrecognized values to {@code medium}.
     */
    public static String normalizeDuplexThinkingLevel(String rawLevel) {
        if (rawLevel == null || rawLevel.isBlank()) {
            return "medium";
        }
        String lower = rawLevel.trim().toLowerCase(Locale.ROOT);
        return switch (lower) {
            case "low", "medium", "high" -> lower;
            default -> "medium";
        };
    }

    /**
     * Resolves a configured Gemini REST base URL (or custom proxy URL) into the
     * {@code /<apiVersion>/interactions/live} WebSocket endpoint.
     */
    public static String resolveWebSocketUrl(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return DEFAULT_WS_ENDPOINT;
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.regionMatches(true, 0, "https://", 0, 8)) {
            bUrl = "wss://" + bUrl.substring(8);
        } else if (bUrl.regionMatches(true, 0, "http://", 0, 7)) {
            bUrl = "ws://" + bUrl.substring(7);
        }
        if (bUrl.contains("/interactions/live")) {
            return bUrl;
        }

        String apiVersion = "v1beta";
        String prefix = bUrl;
        if (bUrl.matches(".*/v[0-9]+[a-zA-Z0-9_-]*$")) {
            int slashIdx = bUrl.lastIndexOf('/');
            apiVersion = bUrl.substring(slashIdx + 1);
            prefix = bUrl.substring(0, slashIdx);
        }
        return prefix + "/" + apiVersion + "/interactions/live";
    }

    @Override
    protected String getRelayName() {
        return "GeminiLiveInteractionsRelay";
    }

    @Override
    protected void configureHeaders(WebSocket.Builder builder) {
        if (!rawApiKey.isEmpty()) {
            builder.header("x-goog-api-key", rawApiKey);
        }
    }

    /**
     * Initiates a fresh full-duplex session with {@code interaction.create} (mandating {@code store: false})
     * or re-attaches to an active interaction using {@code interaction.connect}.
     */
    @Override
    protected void onUpstreamConnected() {
        if (resumptionHandle != null) {
            JsonObject connectFrame = new JsonObject();
            connectFrame.addProperty("event_type", "interaction.connect");
            connectFrame.addProperty("id", resumptionHandle);
            sendJson(connectFrame);
            return;
        }

        JsonObject createFrame = new JsonObject();
        createFrame.addProperty("event_type", "interaction.create");
        createFrame.addProperty("model", model);
        createFrame.addProperty("store", false);

        if (!systemPrompt.isEmpty()) {
            createFrame.addProperty("system_instruction", systemPrompt);
        }

        JsonObject speechEntry = new JsonObject();
        speechEntry.addProperty("voice", voice);
        JsonArray speechConfig = new JsonArray();
        speechConfig.add(speechEntry);

        JsonObject generationConfig = new JsonObject();
        generationConfig.addProperty("thinking_level", thinkingLevel);
        generationConfig.add("speech_config", speechConfig);
        createFrame.add("generation_config", generationConfig);

        if (!tools.isEmpty()) {
            JsonArray decls = GeminiProtocolAdapter.buildFunctionDeclarations(tools);
            if (!decls.isEmpty()) {
                JsonArray toolsArr = new JsonArray();
                for (JsonElement d : decls) {
                    if (!d.isJsonObject()) continue;
                    JsonObject fn = d.getAsJsonObject();
                    JsonObject t = new JsonObject();
                    t.addProperty("type", "function");
                    t.addProperty("name", fn.get("name").getAsString());
                    if (fn.has("description")) t.addProperty("description", fn.get("description").getAsString());
                    if (fn.has("parameters")) t.add("parameters", fn.get("parameters").deepCopy());
                    toolsArr.add(t);
                }
                createFrame.add("tools", toolsArr);
            }
        }

        if (!history.isEmpty()) {
            JsonArray turns = new JsonArray();
            for (Map<String, String> item : history) {
                JsonObject turn = new JsonObject();
                turn.addProperty("role", "assistant".equals(item.get("role")) ? "model" : "user");
                JsonArray parts = new JsonArray();
                JsonObject part = new JsonObject();
                part.addProperty("text", item.get("content") != null ? item.get("content") : "");
                parts.add(part);
                turn.add("parts", parts);
                turns.add(turn);
            }
            JsonObject inputObj = new JsonObject();
            inputObj.addProperty("input_mode", "silent");
            inputObj.add("turns", turns);
            createFrame.add("input", inputObj);
        }

        sendJson(createFrame);
    }

    /**
     * Parses Live Interactions API {@code event_type} frames and normalizes them into
     * the unified client voice protocol expected by {@code useAiVoiceSession.ts}.
     */
    @Override
    protected void onUpstreamJsonMessage(JsonObject root) {
        String eventType = AiStreamSupport.getNonEmptyString(root, "event_type");
        if (eventType == null) {
            eventType = AiStreamSupport.getNonEmptyString(root, "type");
        }
        if (eventType == null) {
            if (root.has("error")) {
                emitUpstreamError(root);
            }
            return;
        }

        switch (eventType) {
            case "error" -> emitUpstreamError(root);
            case "interaction.created", "interaction.connected", "interaction.start" -> handleInteractionReady(root);
            case "step.delta" -> handleStepDelta(root);
            case "output.audio.delta" -> handleOutputAudioDelta(root);
            case "output.transcript.start" -> handleTranscriptStart(root);
            case "output.transcript.delta" -> handleTranscriptDelta(root);
            case "output.transcript.stop" -> handleTranscriptStop(root);
            case "interaction.status_update" -> handleStatusUpdate(root);
            case "interaction.requires_action" -> handleRequiresAction(root);
            case "output.interrupted" -> {
                JsonObject evt = new JsonObject();
                evt.addProperty("type", "interrupted");
                listener.onEvent(evt);
            }
            case "interaction.requires_reconnection", "go_away" -> handleGoAway(root);
            default -> {
                // Ignore informational step.start / step.stop / keepalive events
            }
        }
    }

    private void emitUpstreamError(JsonObject root) {
        String msg = null;
        if (root.has("error") && root.get("error").isJsonObject()) {
            JsonObject err = root.getAsJsonObject("error");
            msg = AiStreamSupport.getNonEmptyString(err, "message");
            if (msg == null) {
                msg = err.toString();
            }
        } else if (root.has("error") && root.get("error").isJsonPrimitive()) {
            msg = root.get("error").getAsString();
        }
        if (msg == null) {
            msg = AiStreamSupport.getNonEmptyString(root, "message");
        }
        listener.onError("UPSTREAM_ERROR", msg != null ? msg : root.toString());
    }

    private void handleInteractionReady(JsonObject root) {
        String interactionId = extractInteractionId(root);
        if (interactionId != null) {
            JsonObject resumeEvt = new JsonObject();
            resumeEvt.addProperty("type", "session_resumption");
            resumeEvt.addProperty("handle", interactionId);
            resumeEvt.addProperty("resumable", true);
            listener.onEvent(resumeEvt);
        }

        if (readyEmitted.compareAndSet(false, true)) {
            JsonObject readyEvent = new JsonObject();
            readyEvent.addProperty("type", "ready");
            readyEvent.addProperty("engine", "gemini-live");
            readyEvent.addProperty("model", model);
            readyEvent.addProperty("voice", voice);
            readyEvent.addProperty("duplex", true);
            readyEvent.addProperty("inputSampleRate", 16000);
            readyEvent.addProperty("outputSampleRate", 24000);
            runAfterPendingSends(() -> {
                startSilenceKeepalive();
                listener.onEvent(readyEvent);
            });
        }
    }

    private static String extractInteractionId(JsonObject root) {
        String directId = AiStreamSupport.getNonEmptyString(root, "id");
        if (directId != null) return directId;
        String snakeId = AiStreamSupport.getNonEmptyString(root, "interaction_id");
        if (snakeId != null) return snakeId;
        if (root.has("interaction") && root.get("interaction").isJsonObject()) {
            return AiStreamSupport.getNonEmptyString(root.getAsJsonObject("interaction"), "id");
        }
        return null;
    }

    private void handleStepDelta(JsonObject root) {
        if (!root.has("delta") || !root.get("delta").isJsonObject()) return;
        JsonObject delta = root.getAsJsonObject("delta");
        String deltaType = AiStreamSupport.getNonEmptyString(delta, "type");
        if (deltaType == null) return;

        if ("audio".equalsIgnoreCase(deltaType)) {
            String data = AiStreamSupport.getNonEmptyString(delta, "data");
            if (data != null) {
                String mime = AiStreamSupport.getNonEmptyString(delta, "mime_type");
                if (mime == null) {
                    mime = AiStreamSupport.getNonEmptyString(delta, "mimeType");
                }
                emitAudioEvent(data, mime);
            }
        } else if ("thought".equalsIgnoreCase(deltaType)) {
            String thoughtText = AiStreamSupport.getNonEmptyString(delta, "thought");
            if (thoughtText == null) {
                thoughtText = AiStreamSupport.getNonEmptyString(delta, "text");
            }
            if (thoughtText != null) {
                JsonObject thoughtEvt = new JsonObject();
                thoughtEvt.addProperty("type", "reasoning");
                thoughtEvt.addProperty("text", thoughtText);
                listener.onEvent(thoughtEvt);
            }
        } else if ("function_call".equalsIgnoreCase(deltaType) || "tool_call".equalsIgnoreCase(deltaType)) {
            JsonArray calls = new JsonArray();
            JsonObject call = extractToolCallEntry(delta);
            if (call != null) {
                calls.add(call);
                JsonObject evt = new JsonObject();
                evt.addProperty("type", "tool_calls");
                evt.add("calls", calls);
                listener.onEvent(evt);
            }
        }
    }

    private void handleRequiresAction(JsonObject root) {
        JsonArray calls = new JsonArray();
        JsonArray src = null;
        if (root.has("tool_calls") && root.get("tool_calls").isJsonArray()) {
            src = root.getAsJsonArray("tool_calls");
        } else if (root.has("function_calls") && root.get("function_calls").isJsonArray()) {
            src = root.getAsJsonArray("function_calls");
        } else if (root.has("required_action") && root.get("required_action").isJsonObject()) {
            JsonObject reqAct = root.getAsJsonObject("required_action");
            if (reqAct.has("tool_calls") && reqAct.get("tool_calls").isJsonArray()) {
                src = reqAct.getAsJsonArray("tool_calls");
            } else if (reqAct.has("function_calls") && reqAct.get("function_calls").isJsonArray()) {
                src = reqAct.getAsJsonArray("function_calls");
            }
        }
        if (src != null) {
            for (JsonElement el : src) {
                if (!el.isJsonObject()) continue;
                JsonObject call = extractToolCallEntry(el.getAsJsonObject());
                if (call != null) calls.add(call);
            }
        }
        if (!calls.isEmpty()) {
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "tool_calls");
            evt.add("calls", calls);
            listener.onEvent(evt);
        }
    }

    private static JsonObject extractToolCallEntry(JsonObject obj) {
        String name = AiStreamSupport.getNonEmptyString(obj, "name");
        if (name == null) return null;
        String callId = AiStreamSupport.getNonEmptyString(obj, "call_id");
        if (callId == null) callId = AiStreamSupport.getNonEmptyString(obj, "id");
        if (callId == null) callId = "duplex-call-" + UUID.randomUUID().toString().substring(0, 8);
        JsonObject call = new JsonObject();
        call.addProperty("callId", callId);
        call.addProperty("name", name);
        if (obj.has("arguments") && !obj.get("arguments").isJsonNull()) {
            call.add("arguments", obj.get("arguments").deepCopy());
        } else if (obj.has("args") && !obj.get("args").isJsonNull()) {
            call.add("arguments", obj.get("args").deepCopy());
        } else {
            call.add("arguments", new JsonObject());
        }
        return call;
    }

    private void handleOutputAudioDelta(JsonObject root) {
        String data = AiStreamSupport.getNonEmptyString(root, "data");
        if (data == null) {
            data = AiStreamSupport.getNonEmptyString(root, "delta");
        }
        if (data == null) return;
        String mime = AiStreamSupport.getNonEmptyString(root, "mime_type");
        if (mime == null) {
            mime = AiStreamSupport.getNonEmptyString(root, "mimeType");
        }
        emitAudioEvent(data, mime);
    }

    private void emitAudioEvent(String data, String mime) {
        String effectiveMime = (mime != null && !mime.isBlank()) ? mime : "audio/pcm;rate=24000";
        JsonObject audioEvt = new JsonObject();
        audioEvt.addProperty("type", "audio");
        audioEvt.addProperty("data", data);
        audioEvt.addProperty("sampleRate", parseSampleRate(effectiveMime, 24000));
        audioEvt.addProperty("mimeType", effectiveMime);
        listener.onEvent(audioEvt);
    }

    private void handleTranscriptStart(JsonObject root) {
        String transcriptId = AiStreamSupport.getNonEmptyString(root, "transcript_id");
        String source = AiStreamSupport.getNonEmptyString(root, "source");
        String role = "user".equalsIgnoreCase(source) ? "user" : "assistant";
        String transType = AiStreamSupport.getNonEmptyString(root, "transcription_type");
        boolean interim = "interim".equalsIgnoreCase(transType);

        if (transcriptId != null) {
            if (activeTranscripts.size() >= MAX_TRACKED_TRANSCRIPTS) {
                activeTranscripts.clear();
            }
            activeTranscripts.put(transcriptId, new TranscriptTrack(role, interim));
        }

        String text = AiStreamSupport.getNonEmptyString(root, "text");
        if (text != null) {
            emitTranscriptEvent(role, text, interim, false);
        }
    }

    private void handleTranscriptDelta(JsonObject root) {
        String transcriptId = AiStreamSupport.getNonEmptyString(root, "transcript_id");
        TranscriptTrack track = transcriptId != null ? activeTranscripts.get(transcriptId) : null;

        String source = AiStreamSupport.getNonEmptyString(root, "source");
        String role = track != null
                ? track.role()
                : ("user".equalsIgnoreCase(source) ? "user" : "assistant");

        String transType = AiStreamSupport.getNonEmptyString(root, "transcription_type");
        boolean interim = transType != null
                ? "interim".equalsIgnoreCase(transType)
                : (track != null && track.interim());

        String text = AiStreamSupport.getNonEmptyString(root, "text");
        if (text == null) {
            text = AiStreamSupport.getNonEmptyString(root, "delta");
        }
        if (text != null) {
            emitTranscriptEvent(role, text, interim, false);
        }
    }

    private void handleTranscriptStop(JsonObject root) {
        String transcriptId = AiStreamSupport.getNonEmptyString(root, "transcript_id");
        TranscriptTrack track = transcriptId != null ? activeTranscripts.remove(transcriptId) : null;

        String source = AiStreamSupport.getNonEmptyString(root, "source");
        String role = track != null
                ? track.role()
                : ("user".equalsIgnoreCase(source) ? "user" : "assistant");

        String text = AiStreamSupport.getNonEmptyString(root, "text");
        if (text != null) {
            emitTranscriptEvent(role, text, false, true);
        }
        if ("assistant".equals(role)) {
            JsonObject doneEvt = new JsonObject();
            doneEvt.addProperty("type", "turn_complete");
            doneEvt.addProperty("turnComplete", true);
            listener.onEvent(doneEvt);
        }
    }

    private void emitTranscriptEvent(String role, String text, boolean interim, boolean isFinal) {
        JsonObject evt = new JsonObject();
        evt.addProperty("type", "transcript");
        evt.addProperty("role", role);
        evt.addProperty("text", text);
        evt.addProperty("interim", interim);
        if (isFinal) {
            evt.addProperty("replace", true);
            evt.addProperty("final", true);
        }
        listener.onEvent(evt);
    }

    private void handleStatusUpdate(JsonObject root) {
        String rawStatus = AiStreamSupport.getNonEmptyString(root, "status");
        if (rawStatus == null && root.has("interaction") && root.get("interaction").isJsonObject()) {
            rawStatus = AiStreamSupport.getNonEmptyString(root.getAsJsonObject("interaction"), "status");
        }

        String mappedStatus = null;
        if (rawStatus != null) {
            String lower = rawStatus.trim().toLowerCase(Locale.ROOT);
            if ("in_progress".equals(lower) || "requires_action".equals(lower)) {
                mappedStatus = "IN_PROGRESS";
            } else if ("idle".equals(lower) || "completed".equals(lower)) {
                mappedStatus = "IDLE";
            } else {
                mappedStatus = rawStatus.trim().toUpperCase(Locale.ROOT);
            }

            JsonObject statusEvt = new JsonObject();
            statusEvt.addProperty("type", "status");
            statusEvt.addProperty("interactionStatus", mappedStatus);
            listener.onEvent(statusEvt);

            if ("IDLE".equals(mappedStatus)) {
                JsonObject doneEvt = new JsonObject();
                doneEvt.addProperty("type", "turn_complete");
                doneEvt.addProperty("turnComplete", true);
                doneEvt.addProperty("interactionStatus", "IDLE");
                listener.onEvent(doneEvt);
            }
        }

        JsonObject usageSrc = null;
        if (root.has("usage") && root.get("usage").isJsonObject()) {
            usageSrc = root.getAsJsonObject("usage");
        } else if (root.has("interaction") && root.get("interaction").isJsonObject()) {
            JsonObject inter = root.getAsJsonObject("interaction");
            if (inter.has("usage") && inter.get("usage").isJsonObject()) {
                usageSrc = inter.getAsJsonObject("usage");
            }
        }

        if (usageSrc != null) {
            int prompt = firstPositiveInt(usageSrc, "total_input_tokens", "input_tokens", "promptTokenCount");
            int output = firstPositiveInt(usageSrc, "total_output_tokens", "output_tokens", "candidatesTokenCount");
            int thoughts = firstPositiveInt(usageSrc, "total_thought_tokens", "thought_tokens", "thoughtsTokenCount");
            int total = firstPositiveInt(usageSrc, "total_tokens", "totalTokenCount");
            if (total <= 0) {
                total = prompt + output + thoughts;
            }
            if (prompt > 0 || output > 0 || thoughts > 0 || total > 0) {
                JsonObject usage = new JsonObject();
                usage.addProperty("promptTokens", prompt);
                usage.addProperty("completionTokens", output + thoughts);
                usage.addProperty("totalTokens", total);
                if (thoughts > 0) {
                    usage.addProperty("thoughtsTokens", thoughts);
                }
                JsonObject evt = new JsonObject();
                evt.addProperty("type", "usage");
                evt.add("usage", usage);
                listener.onEvent(evt);
            }
        }
    }

    private static int firstPositiveInt(JsonObject obj, String... keys) {
        for (String key : keys) {
            int val = AiStreamSupport.getIntOrDefault(obj, key, -1);
            if (val >= 0) {
                return val;
            }
        }
        return 0;
    }

    private void handleGoAway(JsonObject root) {
        JsonObject evt = new JsonObject();
        evt.addProperty("type", "go_away");
        String timeLeft = AiStreamSupport.getNonEmptyString(root, "time_left");
        if (timeLeft == null) {
            timeLeft = AiStreamSupport.getNonEmptyString(root, "timeLeft");
        }
        if (timeLeft == null) {
            timeLeft = AiStreamSupport.getNonEmptyString(root, "reason");
        }
        if (timeLeft != null) {
            evt.addProperty("timeLeft", timeLeft);
        }
        listener.onEvent(evt);
    }

    private void startSilenceKeepalive() {
        if (!enableSilenceKeepalive || isClosed() || !keepaliveStarted.compareAndSet(false, true)) {
            return;
        }
        lastAudioSentAtMs = System.currentTimeMillis();
        synchronized (keepaliveLock) {
            if (isClosed()) return;
            ScheduledExecutorService exec = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "gemini-duplex-silence-keepalive");
                t.setDaemon(true);
                return t;
            });
            this.keepaliveExecutor = exec;
            exec.scheduleAtFixedRate(() -> {
                if (isClosed()) return;
                long now = System.currentTimeMillis();
                if (now - lastAudioSentAtMs >= SILENCE_IDLE_THRESHOLD_MS) {
                    sendAudioChunkFrame(SILENCE_200MS_PCM16_BASE64);
                }
            }, SILENCE_KEEPALIVE_INTERVAL_MS, SILENCE_KEEPALIVE_INTERVAL_MS, TimeUnit.MILLISECONDS);
        }
    }

    private void sendAudioChunkFrame(String base64Pcm) {
        if (base64Pcm == null || base64Pcm.isBlank() || isClosed()) return;
        lastAudioSentAtMs = System.currentTimeMillis();
        JsonObject audioFrame = new JsonObject();
        audioFrame.addProperty("event_type", "input.audio.append");
        audioFrame.addProperty("data", base64Pcm);
        sendJson(audioFrame);
    }

    @Override
    public void sendAudio(String base64Pcm) {
        sendAudioChunkFrame(base64Pcm);
    }

    @Override
    public void sendAudioEnd(boolean commit) {
        // Duplex 1 uses a continuous audio stream with 200ms zero-PCM silence keepalives; no turn boundary flush needed.
    }

    @Override
    public void sendText(String text) {
        // Duplex 1 does not support mid-session discrete text turns (only create-time silent history).
    }

    @Override
    public void updateContext(String newSystemPrompt) {
        // Duplex 1 rejects mid-session system_instruction updates via interaction.update.
    }

    @Override
    public void sendToolResult(String callId, String name, JsonElement result) {
        if (isClosed() || callId == null || callId.isBlank()) return;
        JsonObject frame = new JsonObject();
        frame.addProperty("event_type", "input.tool_result");
        frame.addProperty("call_id", callId.trim());
        frame.addProperty("name", name != null ? name.trim() : "");
        frame.add("result", result != null ? result : JsonNull.INSTANCE);
        sendJson(frame);
    }

    @Override
    public void interrupt() {
        // Duplex 1 handles overlapping speech natively on the audio stream; client clears local shallow playback buffer.
    }

    @Override
    public void close() {
        ScheduledExecutorService exec;
        synchronized (keepaliveLock) {
            exec = this.keepaliveExecutor;
            this.keepaliveExecutor = null;
        }
        if (exec != null) {
            exec.shutdownNow();
        }
        super.close();
    }
}
