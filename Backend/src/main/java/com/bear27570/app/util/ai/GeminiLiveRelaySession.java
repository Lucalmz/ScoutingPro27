package com.bear27570.app.util.ai;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

import java.net.http.WebSocket;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Bidirectional WebSocket relay for Google Gemini Live API ({@code BidiGenerateContent}).
 * <p>
 * Supports Gemini Live 1 ({@code gemini-live-1}, GA default) and Gemini 4 Live ({@code gemini-4-live})
 * unified fast-dialogue + configurable {@code thinkingLevel} (with {@code includeThoughts: true}),
 * mid-session {@code contextUpdate} instruction refreshes, {@code sessionResumptionUpdate} handle
 * tracking/resumption, sliding-window compression, audio/text/transcript/thought streaming,
 * barge-in interruptions, and legacy 3.8/3.1/2.5 compatibility.
 */
public final class GeminiLiveRelaySession extends AbstractVoiceWsRelay {
    /** Default unified Gemini Live 1 model ID (GA low-latency dialogue + configurable thinking). */
    public static final String DEFAULT_LIVE_MODEL = "gemini-live-1";
    /** Default HD preset voice for Gemini Live sessions. */
    public static final String DEFAULT_VOICE = "Kore";
    private static final String DEFAULT_WS_ENDPOINT =
            "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

    private final String model;
    private final String voice;
    private final String systemPrompt;
    private final List<Map<String, String>> history;
    private final String thinkingLevel;
    private final String resumptionHandle;
    private final List<JsonObject> tools;
    private final AtomicBoolean readyEmitted = new AtomicBoolean(false);

    /**
     * Creates a Gemini Live relay session using default thinking level and a fresh session.
     */
    public GeminiLiveRelaySession(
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
                null, null, proxyHost, proxyPort, listener);
    }

    /**
     * Creates a Gemini Live relay session with optional Gemini 4 Live thinking depth and resumption handle.
     *
     * @param thinkingLevel    optional reasoning depth ({@code minimal}, {@code low}, {@code medium}, {@code high})
     * @param resumptionHandle optional {@code sessionResumptionUpdate.newHandle} token from an earlier connection
     */
    public GeminiLiveRelaySession(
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
                thinkingLevel, resumptionHandle, null, proxyHost, proxyPort, listener);
    }

    public GeminiLiveRelaySession(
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
        super(resolveWebSocketUrl(baseUrl), rawApiKey, proxyHost, proxyPort, listener);
        String resolvedModel = (modelName != null && !modelName.isBlank()) ? modelName.trim() : DEFAULT_LIVE_MODEL;
        // Strip resource prefix if caller passed `models/...`; setup re-attaches it canonically.
        if (resolvedModel.startsWith("models/")) {
            resolvedModel = resolvedModel.substring(7);
        }
        this.model = resolvedModel;
        this.voice = (voiceName != null && !voiceName.isBlank()) ? voiceName.trim() : DEFAULT_VOICE;
        this.systemPrompt = systemPrompt != null ? systemPrompt.trim() : "";
        this.history = trimRecentHistory(history);
        this.thinkingLevel = normalizeThinkingLevel(thinkingLevel);
        this.resumptionHandle = (resumptionHandle != null && !resumptionHandle.isBlank())
                ? resumptionHandle.trim()
                : null;
        this.tools = tools != null ? List.copyOf(tools) : List.of();
    }

    /**
     * Normalizes client-supplied thinking levels into canonical Gemini Live enum tokens.
     * {@code minimal}, {@code off}, and {@code none} collapse to {@code null} so fast mode omits {@code thinkingConfig}.
     */
    public static String normalizeThinkingLevel(String rawLevel) {
        if (rawLevel == null || rawLevel.isBlank()) {
            return null;
        }
        String upper = rawLevel.trim().toUpperCase(Locale.ROOT);
        return switch (upper) {
            case "LOW", "MEDIUM", "HIGH" -> upper;
            default -> null;
        };
    }

    /**
     * Identifies unified Gemini Live models ({@code gemini-live-1+}, {@code gemini-4-live+})
     * that support configurable {@code thinkingLevel} and mid-session {@code contextUpdate} frames
     * over {@code BidiGenerateContent}. Excludes full-duplex models that require the Live Interactions API.
     */
    public static boolean isUnifiedLiveModel(String modelName) {
        if (modelName == null || modelName.isBlank()) {
            return false;
        }
        String lower = modelName.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("models/")) {
            lower = lower.substring(7);
        }
        if (lower.contains("duplex")) {
            return false;
        }
        return lower.matches("^gemini-live-([1-9][0-9]*)(?:[.-].*)?$") || isGemini4OrNewerLiveModel(lower);
    }

    /**
     * Identifies Gemini 4+ Live models (e.g. {@code gemini-4-live}) for backwards compatibility.
     */
    public static boolean isGemini4OrNewerLiveModel(String modelName) {
        if (modelName == null || modelName.isBlank()) {
            return false;
        }
        String lower = modelName.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("models/")) {
            lower = lower.substring(7);
        }
        return lower.matches("^gemini-([4-9]|[1-9][0-9]+)(?:[.-].*)?$");
    }

    /**
     * Resolves a user-configured Gemini REST base URL (or custom proxy URL) into the
     * corresponding {@code BidiGenerateContent} WebSocket endpoint while preserving API version.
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
        if (bUrl.contains("BidiGenerateContent")) {
            return bUrl;
        }

        // Default to v1beta because Live BidiGenerateContent and Gemini Live 1 / 4 Live features target v1beta.
        String apiVersion = "v1beta";
        String prefix = bUrl;
        if (bUrl.endsWith("/v1alpha")) {
            apiVersion = "v1alpha";
            prefix = bUrl.substring(0, bUrl.length() - "/v1alpha".length());
        } else if (bUrl.endsWith("/v1beta")) {
            apiVersion = "v1beta";
            prefix = bUrl.substring(0, bUrl.length() - "/v1beta".length());
        } else if (bUrl.matches(".*/v[0-9]+[a-zA-Z0-9_-]*$")) {
            int slashIdx = bUrl.lastIndexOf('/');
            apiVersion = bUrl.substring(slashIdx + 1);
            prefix = bUrl.substring(0, slashIdx);
        }

        return prefix + "/ws/google.ai.generativelanguage." + apiVersion + ".GenerativeService.BidiGenerateContent";
    }

    @Override
    protected String getRelayName() {
        return "GeminiLiveRelay";
    }

    @Override
    protected void configureHeaders(WebSocket.Builder builder) {
        if (!rawApiKey.isEmpty()) {
            builder.header("x-goog-api-key", rawApiKey);
        }
    }

    /**
     * Sends the mandatory initial {@code BidiGenerateContentSetup} frame upon WebSocket handshake.
     * <p>
     * Thinking configuration rules differ across Live model generations:
     * <ul>
     *   <li>{@code *-extended-thinking} (Gemini 3.8): requires {@code thinkingLevel} in {@code LOW|MEDIUM|HIGH}.</li>
     *   <li>{@code gemini-live-1} / {@code gemini-4-live}: unified endpoints; attach {@code thinkingConfig}
     *       (with {@code includeThoughts: true}) when {@code LOW|MEDIUM|HIGH} is chosen and omit it
     *       in minimal/fast mode for lowest latency and reverse-proxy safety.</li>
     *   <li>Legacy non-thinking models (3.8 standard / 3.1 / 2.5): must omit {@code thinkingConfig} or server errors.</li>
     * </ul>
     */
    @Override
    protected void onUpstreamConnected() {
        JsonObject setup = new JsonObject();
        setup.addProperty("model", "models/" + model);

        JsonObject generationConfig = new JsonObject();
        JsonArray modalities = new JsonArray();
        modalities.add("AUDIO");
        generationConfig.add("responseModalities", modalities);

        JsonObject prebuiltVoice = new JsonObject();
        prebuiltVoice.addProperty("voiceName", voice);
        JsonObject voiceConfig = new JsonObject();
        voiceConfig.add("prebuiltVoiceConfig", prebuiltVoice);
        JsonObject speechConfig = new JsonObject();
        speechConfig.add("voiceConfig", voiceConfig);
        generationConfig.add("speechConfig", speechConfig);

        String lowerModel = model.toLowerCase(Locale.ROOT);
        if (lowerModel.contains("extended-thinking")) {
            JsonObject thinkingConfig = new JsonObject();
            thinkingConfig.addProperty("thinkingLevel", thinkingLevel != null ? thinkingLevel : "LOW");
            thinkingConfig.addProperty("includeThoughts", true);
            generationConfig.add("thinkingConfig", thinkingConfig);
        } else if (isUnifiedLiveModel(model) && thinkingLevel != null) {
            JsonObject thinkingConfig = new JsonObject();
            thinkingConfig.addProperty("thinkingLevel", thinkingLevel);
            thinkingConfig.addProperty("includeThoughts", true);
            generationConfig.add("thinkingConfig", thinkingConfig);
        }
        setup.add("generationConfig", generationConfig);

        if (!systemPrompt.isEmpty()) {
            setup.add("systemInstruction", buildTextContent(systemPrompt));
        }

        // Enable both user and assistant audio transcripts for live UI captions & thread persistence.
        setup.add("inputAudioTranscription", new JsonObject());
        setup.add("outputAudioTranscription", new JsonObject());

        // Sliding window compression keeps long coaching sessions past the 15-minute uncompressed cap.
        JsonObject compression = new JsonObject();
        compression.add("slidingWindow", new JsonObject());
        setup.add("contextWindowCompression", compression);

        // Always enable session resumption updates; attach prior handle when reconnecting.
        JsonObject resumption = new JsonObject();
        if (resumptionHandle != null) {
            resumption.addProperty("handle", resumptionHandle);
        }
        setup.add("sessionResumption", resumption);

        if (!tools.isEmpty()) {
            JsonArray decls = GeminiProtocolAdapter.buildFunctionDeclarations(tools);
            if (!decls.isEmpty()) {
                JsonObject toolObj = new JsonObject();
                toolObj.add("functionDeclarations", decls);
                JsonArray toolsArr = new JsonArray();
                toolsArr.add(toolObj);
                setup.add("tools", toolsArr);
            }
        }

        // Proactive audio is permanently enabled on Gemini 3.8+/4 Live; omit `proactivity`
        // unless explicit video proactivity is added so legacy endpoints never reject `proactiveAudio`.
        JsonObject wrapper = new JsonObject();
        wrapper.add("setup", setup);
        sendJson(wrapper);
    }

    /**
     * Parses upstream {@code BidiGenerateContentServerMessage} frames and translates them
     * into the normalized client protocol expected by {@code useAiVoiceSession.ts}.
     */
    @Override
    protected void onUpstreamJsonMessage(JsonObject root) {
        if (root.has("error") && root.get("error").isJsonObject()) {
            JsonObject err = root.getAsJsonObject("error");
            String msg = err.has("message") ? err.get("message").getAsString() : err.toString();
            listener.onError("UPSTREAM_ERROR", msg);
            return;
        }

        if (root.has("setupComplete")) {
            if (readyEmitted.compareAndSet(false, true)) {
                // Skip seeding history when resuming via handle so prior turns are not duplicated.
                if (resumptionHandle == null) {
                    seedInitialHistory();
                }
                JsonObject readyEvent = new JsonObject();
                readyEvent.addProperty("type", "ready");
                readyEvent.addProperty("engine", "gemini-live");
                readyEvent.addProperty("model", model);
                readyEvent.addProperty("voice", voice);
                readyEvent.addProperty("inputSampleRate", 16000);
                readyEvent.addProperty("outputSampleRate", 24000);
                // Ensure `ready` is delivered only after setup & initial history frames have flushed.
                runAfterPendingSends(() -> listener.onEvent(readyEvent));
            }
        }

        if (root.has("sessionResumptionUpdate") && root.get("sessionResumptionUpdate").isJsonObject()) {
            JsonObject update = root.getAsJsonObject("sessionResumptionUpdate");
            boolean resumable = update.has("resumable") && !update.get("resumable").isJsonNull()
                    && update.get("resumable").getAsBoolean();
            String newHandle = AiStreamSupport.getNonEmptyString(update, "newHandle");
            // Only forward resumable checkpoints with a concrete handle so transient tool-call windows keep the last valid handle.
            if (resumable && newHandle != null) {
                JsonObject evt = new JsonObject();
                evt.addProperty("type", "session_resumption");
                evt.addProperty("handle", newHandle);
                evt.addProperty("resumable", true);
                listener.onEvent(evt);
            }
        }

        if (root.has("goAway") && root.get("goAway").isJsonObject()) {
            JsonObject goAway = root.getAsJsonObject("goAway");
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "go_away");
            if (goAway.has("timeLeft") && !goAway.get("timeLeft").isJsonNull()) {
                evt.addProperty("timeLeft", goAway.get("timeLeft").getAsString());
            }
            listener.onEvent(evt);
        }

        if (root.has("usageMetadata") && root.get("usageMetadata").isJsonObject()) {
            JsonObject meta = root.getAsJsonObject("usageMetadata");
            int prompt = AiStreamSupport.getIntOrDefault(meta, "promptTokenCount", 0);
            int candidates = AiStreamSupport.getIntOrDefault(meta, "candidatesTokenCount", 0);
            int thoughts = AiStreamSupport.getIntOrDefault(meta, "thoughtsTokenCount", 0);
            int completion = candidates + thoughts;
            int total = AiStreamSupport.getIntOrDefault(meta, "totalTokenCount", prompt + completion);
            JsonObject usage = new JsonObject();
            usage.addProperty("promptTokens", prompt);
            usage.addProperty("completionTokens", completion);
            usage.addProperty("totalTokens", total);
            if (thoughts > 0) {
                usage.addProperty("thoughtsTokens", thoughts);
            }
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "usage");
            evt.add("usage", usage);
            listener.onEvent(evt);
        }

        if (root.has("toolCall") && root.get("toolCall").isJsonObject()) {
            handleToolCall(root.getAsJsonObject("toolCall"));
        }

        if (root.has("toolCallCancellation") && root.get("toolCallCancellation").isJsonObject()) {
            handleToolCallCancellation(root.getAsJsonObject("toolCallCancellation"));
        }

        String topInteractionStatus = AiStreamSupport.getNonEmptyString(root, "interactionStatus");

        if (root.has("serverContent") && root.get("serverContent").isJsonObject()) {
            handleServerContent(root.getAsJsonObject("serverContent"), topInteractionStatus);
        } else if (topInteractionStatus != null) {
            JsonObject statusEvt = new JsonObject();
            statusEvt.addProperty("type", "status");
            statusEvt.addProperty("interactionStatus", topInteractionStatus);
            listener.onEvent(statusEvt);
        }
    }

    /**
     * Seeds recent chat turns into the live session via {@code clientContent} (`turnComplete: false`)
     * so voice calls continue existing tactical threads seamlessly without triggering an unprompted reply.
     */
    private void seedInitialHistory() {
        if (history.isEmpty()) return;
        JsonArray turns = new JsonArray();
        for (Map<String, String> item : history) {
            JsonObject content = buildTextContent(item.get("content"));
            content.addProperty("role", "assistant".equals(item.get("role")) ? "model" : "user");
            turns.add(content);
        }
        JsonObject clientContent = new JsonObject();
        clientContent.add("turns", turns);
        clientContent.addProperty("turnComplete", false);
        JsonObject wrapper = new JsonObject();
        wrapper.add("clientContent", clientContent);
        sendJson(wrapper);
    }

    private static JsonObject buildTextContent(String text) {
        JsonObject content = new JsonObject();
        JsonArray parts = new JsonArray();
        JsonObject part = new JsonObject();
        part.addProperty("text", text != null ? text : "");
        parts.add(part);
        content.add("parts", parts);
        return content;
    }

    /**
     * Extracts barge-in interruptions, 24kHz PCM audio chunks, optional thought summaries,
     * user/assistant transcriptions, and {@code interactionStatus} lifecycle transitions.
     */
    private void handleServerContent(JsonObject sc, String topInteractionStatus) {
        if (sc.has("interrupted") && !sc.get("interrupted").isJsonNull() && sc.get("interrupted").getAsBoolean()) {
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "interrupted");
            listener.onEvent(evt);
        }

        if (sc.has("modelTurn") && sc.get("modelTurn").isJsonObject()) {
            JsonObject modelTurn = sc.getAsJsonObject("modelTurn");
            if (modelTurn.has("parts") && modelTurn.get("parts").isJsonArray()) {
                for (JsonElement el : modelTurn.getAsJsonArray("parts")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject part = el.getAsJsonObject();
                    if (part.has("inlineData") && part.get("inlineData").isJsonObject()) {
                        JsonObject inline = part.getAsJsonObject("inlineData");
                        String data = AiStreamSupport.getNonEmptyString(inline, "data");
                        String mime = AiStreamSupport.getNonEmptyString(inline, "mimeType");
                        if (data != null && (mime == null || mime.toLowerCase(Locale.ROOT).startsWith("audio/"))) {
                            String effectiveMime = mime != null ? mime : "audio/pcm;rate=24000";
                            JsonObject audioEvt = new JsonObject();
                            audioEvt.addProperty("type", "audio");
                            audioEvt.addProperty("data", data);
                            audioEvt.addProperty("sampleRate", parseSampleRate(effectiveMime, 24000));
                            audioEvt.addProperty("mimeType", effectiveMime);
                            listener.onEvent(audioEvt);
                        }
                    } else if (part.has("thought") && !part.get("thought").isJsonNull() && part.get("thought").getAsBoolean()) {
                        // Emit explicit thought summaries separately from spoken outputTranscript so reasoning never leaks into captions.
                        String thoughtText = AiStreamSupport.getNonEmptyString(part, "text");
                        if (thoughtText != null) {
                            JsonObject thoughtEvt = new JsonObject();
                            thoughtEvt.addProperty("type", "reasoning");
                            thoughtEvt.addProperty("text", thoughtText);
                            listener.onEvent(thoughtEvt);
                        }
                    }
                }
            }
        }

        emitTranscriptionIfPresent(sc, "interimInputTranscription", "user", true);
        emitTranscriptionIfPresent(sc, "inputTranscription", "user", false);
        emitTranscriptionIfPresent(sc, "outputTranscription", "assistant", false);

        String interactionStatus = AiStreamSupport.getNonEmptyString(sc, "interactionStatus");
        if (interactionStatus == null) {
            interactionStatus = topInteractionStatus;
        }
        if (interactionStatus != null) {
            JsonObject statusEvt = new JsonObject();
            statusEvt.addProperty("type", "status");
            statusEvt.addProperty("interactionStatus", interactionStatus);
            listener.onEvent(statusEvt);
        }

        boolean turnComplete = sc.has("turnComplete") && !sc.get("turnComplete").isJsonNull() && sc.get("turnComplete").getAsBoolean();
        boolean generationComplete = sc.has("generationComplete") && !sc.get("generationComplete").isJsonNull() && sc.get("generationComplete").getAsBoolean();
        if (turnComplete || generationComplete) {
            JsonObject doneEvt = new JsonObject();
            doneEvt.addProperty("type", "turn_complete");
            doneEvt.addProperty("turnComplete", turnComplete);
            doneEvt.addProperty("generationComplete", generationComplete);
            if (interactionStatus != null) {
                doneEvt.addProperty("interactionStatus", interactionStatus);
            }
            listener.onEvent(doneEvt);
        }
    }

    private void emitTranscriptionIfPresent(JsonObject sc, String field, String role, boolean interim) {
        if (!sc.has(field) || !sc.get(field).isJsonObject()) return;
        JsonObject trans = sc.getAsJsonObject(field);
        String text = AiStreamSupport.getNonEmptyString(trans, "text");
        if (text == null) return;
        JsonObject evt = new JsonObject();
        evt.addProperty("type", "transcript");
        evt.addProperty("role", role);
        evt.addProperty("text", text);
        evt.addProperty("interim", interim);
        listener.onEvent(evt);
    }

    @Override
    public void sendAudio(String base64Pcm) {
        if (base64Pcm == null || base64Pcm.isBlank() || isClosed()) return;
        JsonObject audio = new JsonObject();
        audio.addProperty("mimeType", "audio/pcm;rate=16000");
        audio.addProperty("data", base64Pcm);
        JsonObject realtimeInput = new JsonObject();
        realtimeInput.add("audio", audio);
        JsonObject wrapper = new JsonObject();
        wrapper.add("realtimeInput", realtimeInput);
        sendJson(wrapper);
    }

    @Override
    public void sendAudioEnd(boolean commit) {
        if (isClosed()) return;
        // Signal Hybrid VAD boundary so Gemini flushes the current speech turn immediately on mic mute or PTT release.
        JsonObject realtimeInput = new JsonObject();
        realtimeInput.addProperty("audioStreamEnd", true);
        JsonObject wrapper = new JsonObject();
        wrapper.add("realtimeInput", realtimeInput);
        sendJson(wrapper);
    }

    @Override
    public void sendText(String text) {
        if (text == null || text.isBlank() || isClosed()) return;
        // Gemini Live expects realtime text via `realtimeInput.text` rather than `media` or interrupting `clientContent`.
        JsonObject realtimeInput = new JsonObject();
        realtimeInput.addProperty("text", text.trim());
        JsonObject wrapper = new JsonObject();
        wrapper.add("realtimeInput", realtimeInput);
        sendJson(wrapper);
    }

    /**
     * Pushes updated system instructions mid-session via unified Gemini Live's {@code contextUpdate} frame,
     * allowing coaches to toggle focus teams or context sections without reconnecting the call.
     * Guarded to {@code gemini-live-1+} / {@code gemini-4-live+} models because legacy 3.x/2.5 endpoints
     * do not accept {@code contextUpdate}.
     */
    @Override
    public void updateContext(String newSystemPrompt) {
        if (isClosed() || newSystemPrompt == null || newSystemPrompt.isBlank() || !isUnifiedLiveModel(model)) {
            return;
        }
        JsonObject contextUpdate = new JsonObject();
        contextUpdate.add("systemInstruction", buildTextContent(newSystemPrompt.trim()));
        JsonObject wrapper = new JsonObject();
        wrapper.add("contextUpdate", contextUpdate);
        sendJson(wrapper);
    }

    private void handleToolCall(JsonObject toolCall) {
        if (!toolCall.has("functionCalls") || !toolCall.get("functionCalls").isJsonArray()) {
            return;
        }
        JsonArray calls = new JsonArray();
        for (JsonElement el : toolCall.getAsJsonArray("functionCalls")) {
            if (!el.isJsonObject()) continue;
            JsonObject fc = el.getAsJsonObject();
            String name = AiStreamSupport.getNonEmptyString(fc, "name");
            if (name == null) continue;
            String id = AiStreamSupport.getNonEmptyString(fc, "id");
            if (id == null) {
                id = "gem-live-" + UUID.randomUUID().toString().substring(0, 8);
            }
            JsonObject call = new JsonObject();
            call.addProperty("callId", id);
            call.addProperty("name", name);
            if (fc.has("args") && !fc.get("args").isJsonNull()) {
                call.add("arguments", fc.get("args").deepCopy());
            } else {
                call.add("arguments", new JsonObject());
            }
            calls.add(call);
        }
        if (!calls.isEmpty()) {
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "tool_calls");
            evt.add("calls", calls);
            listener.onEvent(evt);
        }
    }

    private void handleToolCallCancellation(JsonObject cancellation) {
        if (!cancellation.has("ids") || !cancellation.get("ids").isJsonArray()) {
            return;
        }
        JsonArray ids = cancellation.getAsJsonArray("ids").deepCopy();
        if (!ids.isEmpty()) {
            JsonObject evt = new JsonObject();
            evt.addProperty("type", "tool_call_cancelled");
            evt.add("ids", ids);
            listener.onEvent(evt);
        }
    }

    @Override
    public void sendToolResult(String callId, String name, JsonElement result) {
        if (isClosed() || callId == null || callId.isBlank()) return;
        JsonObject responseObj = new JsonObject();
        responseObj.add("output", result != null ? result : JsonNull.INSTANCE);

        JsonObject fnResp = new JsonObject();
        fnResp.addProperty("id", callId.trim());
        fnResp.addProperty("name", name != null ? name.trim() : "");
        fnResp.add("response", responseObj);

        JsonArray fnResps = new JsonArray();
        fnResps.add(fnResp);

        JsonObject toolResponse = new JsonObject();
        toolResponse.add("functionResponses", fnResps);

        JsonObject wrapper = new JsonObject();
        wrapper.add("toolResponse", toolResponse);
        sendJson(wrapper);
    }

    @Override
    public void interrupt() {
        // Gemini Live interrupts automatically when user speech arrives; client playback queue is cleared locally.
    }
}
