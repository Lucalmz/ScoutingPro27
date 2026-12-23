package com.bear27570.app.util.ai;

import com.bear27570.app.model.AiProviderProfile;
import com.bear27570.app.util.AiClient.StreamChunk;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Protocol adapter for Google Gemini v1beta API (header auth via `x-goog-api-key`,
 * rolling -latest aliases, unified {@code thinkingLevel} with 400 fallback ladder, and native function calling).
 */
public final class GeminiProtocolAdapter {
    private static final Logger logger = LoggerFactory.getLogger(GeminiProtocolAdapter.class);
    private static final String DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
    private static final List<String> GEMINI_LATEST_ORDER = Arrays.asList(
            "gemini-flash-latest",
            "gemini-pro-latest",
            "gemini-flash-lite-latest"
    );

    public enum ThinkingMode {
        THINKING_LEVEL,
        THINKING_BUDGET,
        OMIT
    }

    private GeminiProtocolAdapter() {}

    public static String resolveBaseUrl(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return DEFAULT_GEMINI_BASE_URL;
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.matches(".*/v[0-9]+([a-zA-Z0-9_-]*)?$")) {
            return bUrl;
        }
        return bUrl + "/v1beta";
    }

    public static String resolveGenerateEndpoint(String baseUrl, String modelName, boolean stream) {
        String base = resolveBaseUrl(baseUrl);
        String model = (modelName != null && !modelName.isBlank()) ? modelName.trim() : "gemini-flash-latest";
        if (model.startsWith("models/")) {
            model = model.substring(7);
        }
        String encodedModel = URLEncoder.encode(model, StandardCharsets.UTF_8).replace("+", "%20");
        return base + "/models/" + encodedModel + (stream ? ":streamGenerateContent?alt=sse" : ":generateContent");
    }

    public static String resolveModelsEndpoint(String baseUrl) {
        return resolveBaseUrl(baseUrl) + "/models";
    }

    public static void streamChat(
            AiProviderProfile profile,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt,
            List<Map<String, String>> messages,
            Consumer<StreamChunk> chunkConsumer,
            AtomicBoolean isCancelled
    ) throws Exception {
        streamChat(
                profile, apiKey, modelName, temperature, systemPrompt, messages,
                profile.getEnableThinking(), profile.getThinkingBudget(), chunkConsumer, isCancelled
        );
    }

    public static void streamChat(
            AiProviderProfile profile,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt,
            List<Map<String, String>> messages,
            boolean enableThinking,
            Integer thinkingBudget,
            Consumer<StreamChunk> chunkConsumer,
            AtomicBoolean isCancelled
    ) throws Exception {
        List<Map<String, Object>> richMessages = new ArrayList<>();
        if (messages != null) {
            for (Map<String, String> m : messages) {
                if (m == null) continue;
                Map<String, Object> copy = new LinkedHashMap<>();
                copy.put("role", m.get("role"));
                copy.put("content", m.get("content"));
                richMessages.add(copy);
            }
        }
        streamChatWithTools(
                profile, apiKey, modelName, temperature, systemPrompt, richMessages,
                enableThinking, thinkingBudget, null, null, null, chunkConsumer,
                isCancelled != null ? new AiStreamSupport.StreamCancelHandle(isCancelled) : null
        );
    }

    public static void streamChatWithTools(
            AiProviderProfile profile,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt,
            List<Map<String, Object>> messages,
            boolean enableThinking,
            Integer thinkingBudget,
            String reasoningEffort,
            List<JsonObject> tools,
            JsonElement toolChoice,
            Consumer<StreamChunk> chunkConsumer,
            AiStreamSupport.StreamCancelHandle cancelHandle
    ) throws Exception {
        String model = (modelName != null && !modelName.isBlank()) ? modelName.trim() : "gemini-flash-latest";
        String endpoint = resolveGenerateEndpoint(profile.getBaseUrl(), model, true);
        HttpClient client = AiProxyResolver.buildHttpClient(profile.getProxyHost(), profile.getProxyPort(), endpoint);

        ThinkingMode thinkingMode = ThinkingMode.THINKING_LEVEL;
        Integer currentBudget = enableThinking
                ? ((thinkingBudget != null && thinkingBudget > 0) ? thinkingBudget : 4096)
                : ((thinkingBudget != null && thinkingBudget > 0) ? thinkingBudget : 0);
        boolean effectiveThinking = enableThinking && !isOffEffort(reasoningEffort);

        int transientRetries = 0;
        int schemaTransitions = 0;
        HttpResponse<InputStream> response = null;

        while (true) {
            if (cancelHandle != null && cancelHandle.isCancelled()) {
                return;
            }
            JsonObject payload = buildPayloadWithTools(
                    systemPrompt, messages, temperature, profile.getMaxTokens(),
                    effectiveThinking, currentBudget, reasoningEffort, thinkingMode, tools, toolChoice
            );
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                    .uri(URI.create(endpoint))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(AiStreamSupport.GSON.toJson(payload)))
                    .timeout(Duration.ofSeconds(120));
            String cleanApiKey = com.bear27570.app.routes.ai.AiUrlGuard.stripControlChars(apiKey);
            if (!cleanApiKey.isEmpty()) {
                reqBuilder.header("x-goog-api-key", cleanApiKey);
            }

            CompletableFuture<HttpResponse<InputStream>> activeFuture =
                    client.sendAsync(reqBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
            response = AiStreamSupport.awaitResponseWithCancellation(activeFuture, cancelHandle);
            if (response == null) {
                return;
            }

            int code = response.statusCode();
            if (code >= 200 && code < 300) {
                break;
            }

            if (AiStreamSupport.isTransientRetryStatus(code) && transientRetries < AiStreamSupport.MAX_TRANSIENT_RETRIES) {
                try (InputStream errIs = response.body()) {
                    errIs.readAllBytes();
                } catch (Exception ignored) {}
                long delayMs = AiStreamSupport.computeRetryDelayMs(response, transientRetries);
                transientRetries++;
                logger.info("[AiClient] Gemini transient HTTP {} (retry {}/{}), sleeping {}ms.",
                        code, transientRetries, AiStreamSupport.MAX_TRANSIENT_RETRIES, delayMs);
                if (!AiStreamSupport.sleepWithCancellation(delayMs, cancelHandle)) {
                    return;
                }
                continue;
            }

            String body;
            try (InputStream is = response.body()) {
                body = new String(is.readAllBytes(), StandardCharsets.UTF_8);
            }

            String lower = body.toLowerCase(Locale.ROOT);
            if (code == 400 && thinkingMode != ThinkingMode.OMIT && schemaTransitions < 3) {
                if (lower.contains("thinkingconfig is not enabled") || lower.contains("thinking is not enabled")
                        || lower.contains("not enabled for this model")) {
                    thinkingMode = ThinkingMode.OMIT;
                    schemaTransitions++;
                    logger.info("[AiClient] Gemini model/gateway disabled thinkingConfig (HTTP 400), retrying without thinkingConfig.");
                    continue;
                }
                if (thinkingMode == ThinkingMode.THINKING_LEVEL
                        && (lower.contains("thinkinglevel") || lower.contains("thinking_level")
                        || lower.contains("level") || lower.contains("thinking")
                        || lower.contains("unknown") || lower.contains("unrecognized") || lower.contains("budget"))) {
                    thinkingMode = ThinkingMode.THINKING_BUDGET;
                    schemaTransitions++;
                    logger.info("[AiClient] Gemini rejected thinkingLevel (HTTP 400), falling back to thinkingBudget.");
                    continue;
                }
                if (thinkingMode == ThinkingMode.THINKING_BUDGET) {
                    if (!effectiveThinking && currentBudget == 0
                            && (lower.contains("budget") || lower.contains("minimum") || lower.contains("zero"))
                            && !lower.contains("not enabled")) {
                        currentBudget = 128;
                        schemaTransitions++;
                        logger.info("[AiClient] Gemini model rejected thinkingBudget=0 (HTTP 400), retrying with minimal thinkingBudget=128.");
                        continue;
                    }
                    if (lower.contains("thinking") || lower.contains("budget")) {
                        thinkingMode = ThinkingMode.OMIT;
                        schemaTransitions++;
                        logger.info("[AiClient] Gemini model/gateway rejected thinkingBudget (HTTP 400), retrying without thinkingConfig.");
                        continue;
                    }
                }
            }

            if (code == 404) {
                throw new RuntimeException("Gemini API (404 Not Found): model [" + model + "] is unavailable; check model ID or try gemini-flash-latest. Raw response: " + body);
            } else if (code == 403 || code == 401) {
                throw new RuntimeException("Gemini API (" + code + " Unauthorized): invalid API key or missing permission. Raw response: " + body);
            } else if (code == 429) {
                throw new RuntimeException("Gemini API (429 Rate Limit/Quota Exceeded): rate limit or quota exceeded. Raw response: " + body);
            } else {
                throw new RuntimeException("Gemini API Error (" + code + "): " + body);
            }
        }

        if (response == null) return;

        AtomicBoolean emittedAnyText = new AtomicBoolean(false);
        InputStream is = response.body();
        if (cancelHandle != null) {
            cancelHandle.registerStream(is);
        }
        try (is; BufferedReader reader = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (cancelHandle != null && cancelHandle.isCancelled()) {
                    break;
                }
                List<StreamChunk> chunks = parseSseChunk(line, emittedAnyText);
                for (StreamChunk chunk : chunks) {
                    chunkConsumer.accept(chunk);
                }
            }
        } finally {
            if (cancelHandle != null) {
                cancelHandle.clearStream(is);
            }
        }
    }

    private static boolean isOffEffort(String reasoningEffort) {
        if (reasoningEffort == null) return false;
        String lower = reasoningEffort.trim().toLowerCase(Locale.ROOT);
        return "none".equals(lower) || "off".equals(lower);
    }

    public static String resolveThinkingLevel(boolean enableThinking, Integer thinkingBudget, String reasoningEffort) {
        if (!enableThinking || isOffEffort(reasoningEffort)) {
            return "MINIMAL";
        }
        if (reasoningEffort != null && !reasoningEffort.isBlank()) {
            return switch (reasoningEffort.trim().toLowerCase(Locale.ROOT)) {
                case "minimal" -> "MINIMAL";
                case "low" -> "LOW";
                case "medium" -> "MEDIUM";
                case "high" -> "HIGH";
                default -> "MEDIUM";
            };
        }
        if (thinkingBudget != null && thinkingBudget > 0) {
            if (thinkingBudget <= 1024) return "LOW";
            if (thinkingBudget <= 4096) return "MEDIUM";
            return "HIGH";
        }
        return "MEDIUM";
    }

    public static JsonObject buildPayload(
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperature,
            Integer maxTokens,
            boolean enableThinking,
            Integer thinkingBudget,
            boolean includeThinkingConfig
    ) {
        List<Map<String, Object>> richMessages = new ArrayList<>();
        if (messages != null) {
            for (Map<String, String> m : messages) {
                if (m == null) continue;
                Map<String, Object> copy = new LinkedHashMap<>();
                copy.put("role", m.get("role"));
                copy.put("content", m.get("content"));
                richMessages.add(copy);
            }
        }
        return buildPayloadWithTools(
                systemPrompt, richMessages, temperature, maxTokens,
                enableThinking, thinkingBudget, null,
                includeThinkingConfig ? ThinkingMode.THINKING_LEVEL : ThinkingMode.OMIT,
                null, null
        );
    }

    public static JsonObject buildPayloadWithTools(
            String systemPrompt,
            List<Map<String, Object>> messages,
            Double temperature,
            Integer maxTokens,
            boolean enableThinking,
            Integer thinkingBudget,
            String reasoningEffort,
            ThinkingMode thinkingMode,
            List<JsonObject> tools,
            JsonElement toolChoice
    ) {
        JsonObject payload = new JsonObject();
        if (systemPrompt != null && !systemPrompt.trim().isEmpty()) {
            JsonObject sysInst = new JsonObject();
            JsonArray partsArray = new JsonArray();
            JsonObject part = new JsonObject();
            part.addProperty("text", systemPrompt.trim());
            partsArray.add(part);
            sysInst.add("parts", partsArray);
            payload.add("system_instruction", sysInst);
        }

        JsonArray contentsArray = buildGeminiContents(messages);
        payload.add("contents", contentsArray);

        if (tools != null && !tools.isEmpty()) {
            JsonArray funcDecls = buildFunctionDeclarations(tools);
            if (!funcDecls.isEmpty()) {
                JsonObject toolObj = new JsonObject();
                toolObj.add("functionDeclarations", funcDecls);
                JsonArray toolsArr = new JsonArray();
                toolsArr.add(toolObj);
                payload.add("tools", toolsArr);

                if (toolChoice != null && !toolChoice.isJsonNull()) {
                    JsonObject fcc = new JsonObject();
                    if (toolChoice.isJsonPrimitive()) {
                        String tc = toolChoice.getAsString().trim().toLowerCase(Locale.ROOT);
                        switch (tc) {
                            case "none" -> fcc.addProperty("mode", "NONE");
                            case "required" -> fcc.addProperty("mode", "ANY");
                            default -> fcc.addProperty("mode", "AUTO");
                        }
                    } else if (toolChoice.isJsonObject()) {
                        String chosenName = AiStreamSupport.getNonEmptyString(toolChoice.getAsJsonObject(), "name");
                        if (chosenName != null) {
                            fcc.addProperty("mode", "ANY");
                            JsonArray allowed = new JsonArray();
                            allowed.add(chosenName);
                            fcc.add("allowedFunctionNames", allowed);
                        }
                    }
                    if (!fcc.isEmpty()) {
                        JsonObject toolConfig = new JsonObject();
                        toolConfig.add("functionCallingConfig", fcc);
                        payload.add("toolConfig", toolConfig);
                    }
                }
            }
        }

        JsonObject generationConfig = new JsonObject();
        if (temperature != null) {
            generationConfig.addProperty("temperature", temperature);
        }
        if (maxTokens != null && maxTokens > 0) {
            generationConfig.addProperty("maxOutputTokens", maxTokens);
        }
        if (thinkingMode == ThinkingMode.THINKING_LEVEL) {
            boolean activeThoughts = enableThinking && !isOffEffort(reasoningEffort);
            JsonObject thinkingConfig = new JsonObject();
            thinkingConfig.addProperty("includeThoughts", activeThoughts);
            thinkingConfig.addProperty("thinkingLevel", resolveThinkingLevel(enableThinking, thinkingBudget, reasoningEffort));
            generationConfig.add("thinkingConfig", thinkingConfig);
        } else if (thinkingMode == ThinkingMode.THINKING_BUDGET) {
            boolean activeThoughts = enableThinking && !isOffEffort(reasoningEffort);
            JsonObject thinkingConfig = new JsonObject();
            if (activeThoughts) {
                int budget = (thinkingBudget != null && thinkingBudget > 0) ? thinkingBudget : 4096;
                thinkingConfig.addProperty("includeThoughts", true);
                thinkingConfig.addProperty("thinkingBudget", budget);
            } else {
                int budget = (thinkingBudget != null && thinkingBudget > 0) ? thinkingBudget : 0;
                thinkingConfig.addProperty("includeThoughts", false);
                thinkingConfig.addProperty("thinkingBudget", budget);
            }
            generationConfig.add("thinkingConfig", thinkingConfig);
        }
        if (generationConfig.size() > 0) {
            payload.add("generationConfig", generationConfig);
        }
        return payload;
    }

    public static JsonArray buildFunctionDeclarations(List<JsonObject> tools) {
        JsonArray funcDecls = new JsonArray();
        if (tools == null) return funcDecls;
        for (JsonObject t : tools) {
            if (t == null) continue;
            String name = AiStreamSupport.getNonEmptyString(t, "name");
            if (name == null) continue;
            JsonObject decl = new JsonObject();
            decl.addProperty("name", name);
            decl.addProperty("description", t.has("description") && !t.get("description").isJsonNull() ? t.get("description").getAsString() : "");
            if (t.has("parameters") && t.get("parameters").isJsonObject()) {
                decl.add("parameters", sanitizeGeminiSchema(t.getAsJsonObject("parameters")));
            }
            funcDecls.add(decl);
        }
        return funcDecls;
    }

    private static JsonObject sanitizeGeminiSchema(JsonObject schema) {
        JsonObject copy = new JsonObject();
        for (Map.Entry<String, JsonElement> entry : schema.entrySet()) {
            String key = entry.getKey();
            if ("$schema".equals(key) || "additionalProperties".equals(key) || "$id".equals(key)) {
                continue;
            }
            JsonElement val = entry.getValue();
            if (val.isJsonObject()) {
                copy.add(key, sanitizeGeminiSchema(val.getAsJsonObject()));
            } else if (val.isJsonArray()) {
                JsonArray arr = new JsonArray();
                for (JsonElement item : val.getAsJsonArray()) {
                    arr.add(item.isJsonObject() ? sanitizeGeminiSchema(item.getAsJsonObject()) : item.deepCopy());
                }
                copy.add(key, arr);
            } else {
                copy.add(key, val.deepCopy());
            }
        }
        return copy;
    }

    private static JsonArray buildGeminiContents(List<Map<String, Object>> messages) {
        List<JsonObject> turns = new ArrayList<>();
        Map<String, String> toolCallIdToName = new HashMap<>();

        if (messages != null) {
            for (Map<String, Object> msg : messages) {
                if (msg == null) continue;
                String rawRole = msg.get("role") != null ? String.valueOf(msg.get("role")).trim().toLowerCase(Locale.ROOT) : "user";
                String content = msg.get("content") != null ? String.valueOf(msg.get("content")) : null;

                if ("tool".equals(rawRole)) {
                    String tcId = msg.get("toolCallId") != null ? String.valueOf(msg.get("toolCallId")).trim() : "";
                    String tcName = msg.get("toolName") != null ? String.valueOf(msg.get("toolName")).trim() : "";
                    if (tcName.isEmpty() && !tcId.isEmpty()) {
                        tcName = toolCallIdToName.getOrDefault(tcId, "tool");
                    }
                    if (tcName.isEmpty()) tcName = "tool";
                    JsonObject respObj = new JsonObject();
                    JsonElement parsedResult = parseToolResultPayload(content);
                    respObj.add("result", parsedResult);

                    JsonObject fnResp = new JsonObject();
                    fnResp.addProperty("name", tcName);
                    fnResp.add("response", respObj);
                    JsonObject part = new JsonObject();
                    part.add("functionResponse", fnResp);

                    appendTurnPart(turns, "user", part);
                    continue;
                }

                // Map compacted `system` summary messages inside history safely to `user` turns.
                String role = ("model".equals(rawRole) || "assistant".equals(rawRole)) ? "model" : "user";
                List<JsonObject> turnParts = new ArrayList<>();
                if (content != null && !content.trim().isEmpty()) {
                    JsonObject textPart = new JsonObject();
                    textPart.addProperty("text", content.trim());
                    turnParts.add(textPart);
                }
                if ("model".equals(role) && msg.get("toolCalls") instanceof List<?> rawCalls) {
                    for (Object tcObj : rawCalls) {
                        JsonObject tc = toJsonObject(tcObj);
                        if (tc == null) continue;
                        String tcId = AiStreamSupport.getNonEmptyString(tc, "id");
                        String tcName = AiStreamSupport.getNonEmptyString(tc, "name");
                        if (tcName == null) continue;
                        if (tcId != null) {
                            toolCallIdToName.put(tcId, tcName);
                        }
                        String rawArgs = tc.has("arguments") && !tc.get("arguments").isJsonNull()
                                ? (tc.get("arguments").isJsonPrimitive() ? tc.get("arguments").getAsString() : tc.get("arguments").toString())
                                : "{}";
                        JsonObject fnCall = new JsonObject();
                        fnCall.addProperty("name", tcName);
                        fnCall.add("args", AiStreamSupport.parseToolArgumentsOrWrapRaw(rawArgs));
                        JsonObject part = new JsonObject();
                        part.add("functionCall", fnCall);
                        String thoughtSig = AiStreamSupport.getNonEmptyString(tc, "thoughtSignature");
                        if (thoughtSig != null) {
                            part.addProperty("thoughtSignature", thoughtSig);
                        }
                        turnParts.add(part);
                    }
                }
                for (JsonObject p : turnParts) {
                    appendTurnPart(turns, role, p);
                }
            }
        }

        if (!turns.isEmpty() && "model".equals(turns.get(0).get("role").getAsString())) {
            JsonObject initTurn = new JsonObject();
            initTurn.addProperty("role", "user");
            JsonArray parts = new JsonArray();
            JsonObject p = new JsonObject();
            p.addProperty("text", "Context init");
            parts.add(p);
            initTurn.add("parts", parts);
            turns.add(0, initTurn);
        }

        if (turns.isEmpty()) {
            JsonObject defaultTurn = new JsonObject();
            defaultTurn.addProperty("role", "user");
            JsonArray parts = new JsonArray();
            JsonObject p = new JsonObject();
            p.addProperty("text", "Hello");
            parts.add(p);
            defaultTurn.add("parts", parts);
            turns.add(defaultTurn);
        }

        JsonArray arr = new JsonArray();
        for (JsonObject t : turns) {
            arr.add(t);
        }
        return arr;
    }

    private static void appendTurnPart(List<JsonObject> turns, String role, JsonObject part) {
        if (!turns.isEmpty() && role.equals(turns.get(turns.size() - 1).get("role").getAsString())) {
            turns.get(turns.size() - 1).getAsJsonArray("parts").add(part);
        } else {
            JsonObject turn = new JsonObject();
            turn.addProperty("role", role);
            JsonArray parts = new JsonArray();
            parts.add(part);
            turn.add("parts", parts);
            turns.add(turn);
        }
    }

    private static JsonElement parseToolResultPayload(String content) {
        if (content == null) {
            return new com.google.gson.JsonPrimitive("");
        }
        try {
            JsonElement el = JsonParser.parseString(content);
            if (el.isJsonObject() || el.isJsonArray()) {
                return el;
            }
        } catch (Exception ignored) {
        }
        return new com.google.gson.JsonPrimitive(content);
    }

    private static JsonObject toJsonObject(Object obj) {
        if (obj instanceof JsonObject jo) return jo;
        if (obj instanceof Map<?, ?> map) {
            return AiStreamSupport.GSON.toJsonTree(map).getAsJsonObject();
        }
        return null;
    }

    public static List<StreamChunk> parseSseChunk(String line, AtomicBoolean emittedAnyText) {
        if (line == null) return Collections.emptyList();
        String trimmed = line.trim();
        if (trimmed.isEmpty() || trimmed.startsWith(":")) {
            return Collections.emptyList();
        }
        if (!trimmed.startsWith("data:")) {
            return Collections.emptyList();
        }
        String data = trimmed.substring(5).trim();
        if ("[DONE]".equals(data)) {
            return List.of(new StreamChunk("done", null, null));
        }

        List<StreamChunk> results = new ArrayList<>();
        try {
            JsonObject resObj = JsonParser.parseString(data).getAsJsonObject();
            if (resObj.has("error") && resObj.get("error").isJsonObject()) {
                JsonObject err = resObj.getAsJsonObject("error");
                String msg = err.has("message") ? err.get("message").getAsString() : err.toString();
                throw new RuntimeException("Gemini Stream Error: " + msg);
            }
            if (resObj.has("candidates") && resObj.get("candidates").isJsonArray()) {
                JsonArray candidates = resObj.getAsJsonArray("candidates");
                if (!candidates.isEmpty() && candidates.get(0).isJsonObject()) {
                    JsonObject candidate = candidates.get(0).getAsJsonObject();
                    boolean emittedInChunk = false;
                    boolean priorEmittedText = emittedAnyText != null && emittedAnyText.get();
                    JsonArray emittedToolCalls = new JsonArray();

                    if (candidate.has("content") && candidate.get("content").isJsonObject()) {
                        JsonObject content = candidate.getAsJsonObject("content");
                        if (content.has("parts") && content.get("parts").isJsonArray()) {
                            JsonArray parts = content.getAsJsonArray("parts");
                            int fcIdx = 0;
                            for (JsonElement pEl : parts) {
                                if (!pEl.isJsonObject()) continue;
                                JsonObject part = pEl.getAsJsonObject();

                                if (part.has("functionCall") && part.get("functionCall").isJsonObject()) {
                                    JsonObject fc = part.getAsJsonObject("functionCall");
                                    String name = AiStreamSupport.getNonEmptyString(fc, "name");
                                    if (name != null) {
                                        String callId = "gem-call-" + UUID.randomUUID().toString().substring(0, 8);
                                        JsonObject startObj = new JsonObject();
                                        startObj.addProperty("id", callId);
                                        startObj.addProperty("name", name);
                                        startObj.addProperty("index", fcIdx++);
                                        results.add(new StreamChunk("tool_call_start", AiStreamSupport.GSON.toJson(startObj), null));

                                        JsonObject tc = new JsonObject();
                                        tc.addProperty("id", callId);
                                        tc.addProperty("name", name);
                                        if (fc.has("args") && fc.get("args").isJsonObject()) {
                                            tc.addProperty("arguments", fc.getAsJsonObject("args").toString());
                                        } else if (fc.has("args") && !fc.get("args").isJsonNull()) {
                                            String rawArgs = fc.get("args").isJsonPrimitive() ? fc.get("args").getAsString() : fc.get("args").toString();
                                            tc.addProperty("arguments", rawArgs);
                                            String parseErr = AiStreamSupport.validateToolArgumentsObject(rawArgs);
                                            if (parseErr != null) {
                                                tc.addProperty("malformed", true);
                                                tc.addProperty("parseError", parseErr);
                                            }
                                        } else {
                                            tc.addProperty("arguments", "{}");
                                        }
                                        String thoughtSig = AiStreamSupport.getNonEmptyString(part, "thoughtSignature");
                                        if (thoughtSig != null) {
                                            tc.addProperty("thoughtSignature", thoughtSig);
                                        }
                                        emittedToolCalls.add(tc);
                                    }
                                    continue;
                                }

                                if (!part.has("text") || part.get("text").isJsonNull()) continue;
                                String text = part.get("text").getAsString();
                                if (text.isEmpty()) continue;
                                boolean isThought = part.has("thought") && !part.get("thought").isJsonNull() && part.get("thought").getAsBoolean();
                                if (isThought) {
                                    results.add(new StreamChunk("reasoning", text, null));
                                } else {
                                    emittedInChunk = true;
                                    if (emittedAnyText != null) emittedAnyText.set(true);
                                    results.add(new StreamChunk("text", text, null));
                                }
                            }
                        }
                    }

                    if (!emittedToolCalls.isEmpty()) {
                        results.add(new StreamChunk("tool_calls", AiStreamSupport.GSON.toJson(emittedToolCalls), null));
                    }

                    if (candidate.has("finishReason") && !candidate.get("finishReason").isJsonNull()) {
                        String reason = candidate.get("finishReason").getAsString();
                        if ("MAX_TOKENS".equalsIgnoreCase(reason)) {
                            if (!emittedInChunk && !priorEmittedText) {
                                if (emittedAnyText != null) emittedAnyText.set(true);
                                results.add(new StreamChunk("text", "[Response truncated: MAX_TOKENS reached before output; increase maxTokens or lower thinking level]", null));
                            } else {
                                results.add(new StreamChunk("text", "\n\n[Truncated: MAX_TOKENS limit reached]", null));
                            }
                        } else if (!emittedInChunk && !priorEmittedText && emittedToolCalls.isEmpty()
                                && ("SAFETY".equalsIgnoreCase(reason)
                                || "PROHIBITED_CONTENT".equalsIgnoreCase(reason)
                                || "RECITATION".equalsIgnoreCase(reason))) {
                            results.add(new StreamChunk("text", "[Blocked by Gemini Safety Filter: " + reason + "]", null));
                        }
                    }
                }
            }

            if (resObj.has("usageMetadata") && resObj.get("usageMetadata").isJsonObject()) {
                JsonObject meta = resObj.getAsJsonObject("usageMetadata");
                int prompt = AiStreamSupport.getIntOrDefault(meta, "promptTokenCount", 0);
                int candidates = AiStreamSupport.getIntOrDefault(meta, "candidatesTokenCount", 0);
                int thoughts = AiStreamSupport.getIntOrDefault(meta, "thoughtsTokenCount", 0);
                int cached = AiStreamSupport.getIntOrDefault(meta, "cachedContentTokenCount", 0);
                int completion = candidates + thoughts;
                int total = AiStreamSupport.getIntOrDefault(meta, "totalTokenCount", prompt + completion);
                JsonObject usageObj = new JsonObject();
                usageObj.addProperty("promptTokens", prompt);
                usageObj.addProperty("completionTokens", completion);
                usageObj.addProperty("totalTokens", total);
                if (thoughts > 0) {
                    usageObj.addProperty("thoughtsTokens", thoughts);
                }
                if (cached > 0) {
                    usageObj.addProperty("cachedTokens", cached);
                }
                results.add(new StreamChunk("usage", null, usageObj));
            }
        } catch (RuntimeException re) {
            throw re;
        } catch (Exception ignored) {
        }
        return results;
    }

    public static String parseLegacySseLine(String line) {
        if (line == null) return null;
        String trimmed = line.trim();
        if (trimmed.isEmpty() || trimmed.startsWith(":")) {
            return null;
        }
        if (trimmed.startsWith("data:")) {
            String data = trimmed.substring(5).trim();
            try {
                JsonObject resObj = JsonParser.parseString(data).getAsJsonObject();
                if (resObj.has("candidates") && resObj.get("candidates").isJsonArray()) {
                    JsonArray candidates = resObj.getAsJsonArray("candidates");
                    if (candidates.size() > 0 && candidates.get(0).isJsonObject()) {
                        JsonObject candidate = candidates.get(0).getAsJsonObject();
                        if (candidate.has("finishReason") && "SAFETY".equalsIgnoreCase(candidate.get("finishReason").getAsString())) {
                            return "[Blocked by Safety Filter]";
                        }
                        if (candidate.has("content") && candidate.get("content").isJsonObject()) {
                            JsonObject content = candidate.getAsJsonObject("content");
                            if (content.has("parts") && content.get("parts").isJsonArray()) {
                                JsonArray parts = content.getAsJsonArray("parts");
                                StringBuilder sb = new StringBuilder();
                                for (JsonElement p : parts) {
                                    if (p.isJsonObject() && p.getAsJsonObject().has("text")) {
                                        sb.append(p.getAsJsonObject().get("text").getAsString());
                                    }
                                }
                                if (sb.length() > 0) {
                                    return sb.toString();
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }

    public static List<Map<String, String>> normalizeMessages(List<Map<String, String>> messages) {
        List<Map<String, String>> result = new ArrayList<>();
        if (messages == null || messages.isEmpty()) {
            Map<String, String> defaultUser = new HashMap<>();
            defaultUser.put("role", "user");
            defaultUser.put("content", "Hello");
            result.add(defaultUser);
            return result;
        }

        for (Map<String, String> msg : messages) {
            String rawContent = msg.get("content");
            if (rawContent == null || rawContent.trim().isEmpty()) {
                continue;
            }
            String rawRole = msg.get("role");
            String role = ("model".equalsIgnoreCase(rawRole) || "assistant".equalsIgnoreCase(rawRole)) ? "model" : "user";

            if (!result.isEmpty() && result.get(result.size() - 1).get("role").equals(role)) {
                Map<String, String> last = result.get(result.size() - 1);
                last.put("content", last.get("content") + "\n\n" + rawContent.trim());
            } else {
                Map<String, String> item = new HashMap<>();
                item.put("role", role);
                item.put("content", rawContent.trim());
                result.add(item);
            }
        }

        if (!result.isEmpty() && "model".equals(result.get(0).get("role"))) {
            Map<String, String> initialUser = new HashMap<>();
            initialUser.put("role", "user");
            initialUser.put("content", "Context init");
            result.add(0, initialUser);
        }

        if (result.isEmpty()) {
            Map<String, String> defaultUser = new HashMap<>();
            defaultUser.put("role", "user");
            defaultUser.put("content", "Hello");
            result.add(defaultUser);
        }

        return result;
    }

    public static List<String> parseModelsResponse(String protocol, String responseBody) {
        if (responseBody == null || responseBody.isBlank()) {
            return Collections.emptyList();
        }
        String proto = protocol != null ? protocol.trim().toUpperCase(Locale.ROOT) : "OPENAI";
        try {
            JsonElement rootEl = JsonParser.parseString(responseBody);
            if (!rootEl.isJsonObject()) {
                return Collections.emptyList();
            }
            JsonObject root = rootEl.getAsJsonObject();

            if ("GEMINI".equals(proto)) {
                if (!root.has("models") || !root.get("models").isJsonArray()) {
                    return Collections.emptyList();
                }
                Set<String> sortedModels = new TreeSet<>();
                for (JsonElement el : root.getAsJsonArray("models")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject obj = el.getAsJsonObject();
                    if (!obj.has("name") || obj.get("name").isJsonNull()) continue;

                    if (obj.has("supportedGenerationMethods") && obj.get("supportedGenerationMethods").isJsonArray()) {
                        boolean supportsGenerateContent = false;
                        for (JsonElement m : obj.getAsJsonArray("supportedGenerationMethods")) {
                            if (m.isJsonPrimitive() && "generateContent".equals(m.getAsString())) {
                                supportsGenerateContent = true;
                                break;
                            }
                        }
                        if (!supportsGenerateContent) {
                            continue;
                        }
                    }

                    String name = obj.get("name").getAsString().trim();
                    if (name.startsWith("models/")) {
                        name = name.substring(7);
                    }
                    if (!name.isEmpty()) {
                        sortedModels.add(name);
                    }
                }

                LinkedHashSet<String> ordered = new LinkedHashSet<>();
                for (String preferred : GEMINI_LATEST_ORDER) {
                    if (sortedModels.contains(preferred)) {
                        ordered.add(preferred);
                    }
                }
                ordered.addAll(sortedModels);
                return new ArrayList<>(ordered);
            }

            if (root.has("data") && root.get("data").isJsonArray()) {
                Set<String> ids = new TreeSet<>();
                for (JsonElement el : root.getAsJsonArray("data")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject obj = el.getAsJsonObject();
                    if (obj.has("id") && !obj.get("id").isJsonNull()) {
                        String id = obj.get("id").getAsString().trim();
                        if (!id.isEmpty()) {
                            ids.add(id);
                        }
                    }
                }
                return new ArrayList<>(ids);
            }
        } catch (Exception e) {
            logger.warn("Failed to parse {} models response: {}", proto, e.getMessage());
        }
        return Collections.emptyList();
    }
}
