package com.bear27570.app.util.ai;

import com.bear27570.app.model.AiProviderProfile;
import com.bear27570.app.util.AiClient.StreamChunk;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Protocol adapter for OpenAI / GPT-compatible chat completions and model discovery endpoints.
 */
public final class OpenAiProtocolAdapter {
    private static final Logger logger = LoggerFactory.getLogger(OpenAiProtocolAdapter.class);
    private static final Pattern REASONING_NO_TEMP_PATTERN = Pattern.compile(
            "^(o[134]([.-]|$)|gpt-5([.-]|$)|deepseek-reasoner|deepseek-r1|qwq|.*-thinking)",
            Pattern.CASE_INSENSITIVE
    );

    private OpenAiProtocolAdapter() {}

    /**
     * Strips provider namespace prefixes (e.g. {@code openai/o3-mini} -> {@code o3-mini})
     * and returns the trimmed, lowercased model tail.
     */
    public static String stripProviderPrefix(String model) {
        if (model == null) return "";
        String trimmed = model.trim();
        int slashIdx = trimmed.lastIndexOf('/');
        String tail = slashIdx >= 0 ? trimmed.substring(slashIdx + 1) : trimmed;
        return tail.trim().toLowerCase(Locale.ROOT);
    }

    public static boolean isReasoningOnlyTemperatureModel(String modelName) {
        if (modelName == null || modelName.isBlank()) {
            return false;
        }
        String tail = stripProviderPrefix(modelName);
        return !tail.isEmpty() && REASONING_NO_TEMP_PATTERN.matcher(tail).find();
    }

    private static boolean isOpenAiOSeries(String model) {
        String tail = stripProviderPrefix(model);
        return !tail.isEmpty() && tail.matches("^o[134]([.-].*|$)");
    }

    private static boolean isOpenAiGpt5Series(String model) {
        String tail = stripProviderPrefix(model);
        return !tail.isEmpty() && tail.matches("^gpt-5([.-].*|$)");
    }

    private static boolean isDashScopeEndpoint(String baseUrl) {
        return baseUrl != null && baseUrl.toLowerCase(Locale.ROOT).contains("dashscope.aliyuncs.com");
    }

    private static boolean isSiliconFlowEndpoint(String baseUrl) {
        return baseUrl != null && baseUrl.toLowerCase(Locale.ROOT).contains("siliconflow");
    }

    private static boolean isZhipuEndpoint(String baseUrl) {
        if (baseUrl == null) return false;
        String lower = baseUrl.toLowerCase(Locale.ROOT);
        return lower.contains("bigmodel.cn") || lower.contains("api.z.ai");
    }

    private static boolean isOpenRouterEndpoint(String baseUrl) {
        return baseUrl != null && baseUrl.toLowerCase(Locale.ROOT).contains("openrouter.ai");
    }

    private static boolean isDeepSeekEndpoint(String baseUrl) {
        return baseUrl != null && baseUrl.toLowerCase(Locale.ROOT).contains("deepseek.com");
    }

    public static String resolveChatEndpoint(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return "https://api.openai.com/v1/chat/completions";
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.endsWith("/chat/completions")) {
            return bUrl;
        }
        if (bUrl.matches(".*/v[0-9]+([a-zA-Z0-9_-]*)?$")) {
            return bUrl + "/chat/completions";
        }
        return bUrl + "/v1/chat/completions";
    }

    public static String resolveModelsEndpoint(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return "https://api.openai.com/v1/models";
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.endsWith("/models")) {
            return bUrl;
        }
        if (bUrl.endsWith("/chat/completions")) {
            bUrl = bUrl.substring(0, bUrl.lastIndexOf("/chat/completions"));
        }
        if (bUrl.matches(".*/v[0-9]+([a-zA-Z0-9_-]*)?$")) {
            return bUrl + "/models";
        }
        return bUrl + "/v1/models";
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
        streamChat(profile, apiKey, modelName, temperature, systemPrompt, messages, null, null, chunkConsumer, isCancelled);
    }

    public static void streamChat(
            AiProviderProfile profile,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt,
            List<Map<String, String>> messages,
            Boolean enableThinkingOverride,
            String reasoningEffortOverride,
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
                enableThinkingOverride, reasoningEffortOverride, null, null, chunkConsumer,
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
            Boolean enableThinkingOverride,
            String reasoningEffortOverride,
            List<JsonObject> tools,
            JsonElement toolChoice,
            Consumer<StreamChunk> chunkConsumer,
            AiStreamSupport.StreamCancelHandle cancelHandle
    ) throws Exception {
        String model = (modelName != null && !modelName.isBlank()) ? modelName.trim() : "gpt-4o";
        String endpoint = resolveChatEndpoint(profile.getBaseUrl());
        HttpClient client = AiProxyResolver.buildHttpClient(profile.getProxyHost(), profile.getProxyPort(), endpoint);

        JsonArray msgsArray = buildMessagesArray(systemPrompt, messages);

        boolean includeStreamOptions = true;
        boolean includeMaxTokens = profile.getMaxTokens() != null && profile.getMaxTokens() > 0;
        boolean includeThinkingParams = true;

        int transientRetries = 0;
        int schemaDowngrades = 0;
        HttpResponse<InputStream> response = null;

        while (true) {
            if (cancelHandle != null && cancelHandle.isCancelled()) {
                return;
            }
            JsonObject payload = buildStreamPayload(
                    model, msgsArray, temperature, profile.getMaxTokens(),
                    includeMaxTokens, includeStreamOptions,
                    profile.getBaseUrl(),
                    includeThinkingParams ? enableThinkingOverride : null,
                    includeThinkingParams ? reasoningEffortOverride : null,
                    tools, toolChoice
            );
            boolean hasThinkingParams = hasAnyThinkingParam(payload);

            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                    .uri(URI.create(endpoint))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(AiStreamSupport.GSON.toJson(payload)))
                    .timeout(Duration.ofSeconds(120));
            String cleanApiKey = com.bear27570.app.routes.ai.AiUrlGuard.stripControlChars(apiKey);
            if (!cleanApiKey.isEmpty()) {
                reqBuilder.header("Authorization", "Bearer " + cleanApiKey);
            }

            CompletableFuture<HttpResponse<InputStream>> activeFuture =
                    client.sendAsync(reqBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
            response = AiStreamSupport.awaitResponseWithCancellation(activeFuture, cancelHandle);
            if (response == null) {
                return;
            }

            int statusCode = response.statusCode();
            if (statusCode >= 200 && statusCode < 300) {
                break;
            }

            if (AiStreamSupport.isTransientRetryStatus(statusCode) && transientRetries < AiStreamSupport.MAX_TRANSIENT_RETRIES) {
                try (InputStream errIs = response.body()) {
                    errIs.readAllBytes();
                } catch (Exception ignored) {}
                long delayMs = AiStreamSupport.computeRetryDelayMs(response, transientRetries);
                transientRetries++;
                logger.info("[AiClient] OpenAI-compatible transient HTTP {} (retry {}/{}), sleeping {}ms.",
                        statusCode, transientRetries, AiStreamSupport.MAX_TRANSIENT_RETRIES, delayMs);
                if (!AiStreamSupport.sleepWithCancellation(delayMs, cancelHandle)) {
                    return;
                }
                continue;
            }

            String errorBody;
            try (InputStream is = response.body()) {
                errorBody = new String(is.readAllBytes(), StandardCharsets.UTF_8);
            }

            String lower = errorBody.toLowerCase(Locale.ROOT);
            if (schemaDowngrades < 4 && (statusCode == 400 || statusCode == 422)) {
                boolean canRetryStreamOptions = includeStreamOptions
                        && (lower.contains("stream_options") || lower.contains("include_usage"));
                boolean canRetryMaxTokens = includeMaxTokens
                        && (lower.contains("max_tokens") || lower.contains("max_completion_tokens"));
                boolean canRetryThinking = includeThinkingParams && hasThinkingParams
                        && (lower.contains("reasoning_effort") || lower.contains("enable_thinking")
                        || lower.contains("thinking") || lower.contains("reasoning"));

                if (canRetryStreamOptions || canRetryMaxTokens || canRetryThinking) {
                    if (canRetryStreamOptions) includeStreamOptions = false;
                    if (canRetryMaxTokens) includeMaxTokens = false;
                    if (canRetryThinking) includeThinkingParams = false;
                    schemaDowngrades++;
                    logger.info("[AiClient] OpenAI-compatible gateway rejected optional parameter (HTTP {}), retrying without it.", statusCode);
                    continue;
                }

                // Deterministic single-candidate fallback for generic "unrecognized / unknown field / extra inputs" errors
                boolean genericUnknown = lower.contains("unrecognized") || lower.contains("extra inputs") || lower.contains("unknown field");
                if (genericUnknown) {
                    if (includeStreamOptions) {
                        includeStreamOptions = false;
                        schemaDowngrades++;
                        logger.info("[AiClient] OpenAI-compatible gateway generic rejection (HTTP {}), stripping stream_options.", statusCode);
                        continue;
                    }
                    if (includeThinkingParams && hasThinkingParams) {
                        includeThinkingParams = false;
                        schemaDowngrades++;
                        logger.info("[AiClient] OpenAI-compatible gateway generic rejection (HTTP {}), stripping thinking params.", statusCode);
                        continue;
                    }
                }
            }

            throw new RuntimeException("OpenAI API Error (" + statusCode + "): " + errorBody);
        }

        if (response == null) return;

        ThinkTagStreamParser thinkParser = new ThinkTagStreamParser();
        ToolCallAccumulator toolAccumulator = new ToolCallAccumulator();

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
                List<StreamChunk> chunks = parseSseChunkInternal(line, toolAccumulator, chunkConsumer);
                for (StreamChunk chunk : chunks) {
                    if ("done".equals(chunk.kind())) {
                        for (StreamChunk flushed : thinkParser.flush()) {
                            chunkConsumer.accept(flushed);
                        }
                        toolAccumulator.flushIfPresent(chunkConsumer);
                        chunkConsumer.accept(chunk);
                        return;
                    }
                    if ("text".equals(chunk.kind()) && chunk.text() != null) {
                        for (StreamChunk parsed : thinkParser.feed(chunk.text())) {
                            chunkConsumer.accept(parsed);
                        }
                    } else {
                        chunkConsumer.accept(chunk);
                    }
                }
            }
            for (StreamChunk flushed : thinkParser.flush()) {
                chunkConsumer.accept(flushed);
            }
            toolAccumulator.flushIfPresent(chunkConsumer);
        } finally {
            if (cancelHandle != null) {
                cancelHandle.clearStream(is);
            }
        }
    }

    private static JsonArray buildMessagesArray(String systemPrompt, List<Map<String, Object>> messages) {
        JsonArray msgsArray = new JsonArray();
        if (systemPrompt != null && !systemPrompt.trim().isEmpty()) {
            JsonObject sysMsg = new JsonObject();
            sysMsg.addProperty("role", "system");
            sysMsg.addProperty("content", systemPrompt.trim());
            msgsArray.add(sysMsg);
        }
        if (messages == null) return msgsArray;

        for (Map<String, Object> msg : messages) {
            if (msg == null) continue;
            String role = msg.get("role") != null ? String.valueOf(msg.get("role")).trim().toLowerCase(Locale.ROOT) : "user";
            String content = msg.get("content") != null ? String.valueOf(msg.get("content")) : null;

            if ("tool".equals(role)) {
                String toolCallId = msg.get("toolCallId") != null ? String.valueOf(msg.get("toolCallId")) : null;
                if (toolCallId == null || toolCallId.isBlank()) continue;
                JsonObject m = new JsonObject();
                m.addProperty("role", "tool");
                m.addProperty("tool_call_id", toolCallId.trim());
                m.addProperty("content", content != null ? content : "");
                msgsArray.add(m);
                continue;
            }

            if ("assistant".equals(role) && msg.get("toolCalls") instanceof List<?> rawCalls && !rawCalls.isEmpty()) {
                JsonObject m = new JsonObject();
                m.addProperty("role", "assistant");
                if (content != null && !content.isBlank()) {
                    m.addProperty("content", content);
                } else {
                    m.add("content", JsonNull.INSTANCE);
                }
                JsonArray tcArr = new JsonArray();
                for (Object tcObj : rawCalls) {
                    JsonObject tc = toJsonObject(tcObj);
                    if (tc == null) continue;
                    String id = AiStreamSupport.getNonEmptyString(tc, "id");
                    String name = AiStreamSupport.getNonEmptyString(tc, "name");
                    if (id == null || name == null) continue;
                    String argsStr = tc.has("arguments") && !tc.get("arguments").isJsonNull()
                            ? (tc.get("arguments").isJsonPrimitive() ? tc.get("arguments").getAsString() : tc.get("arguments").toString())
                            : "{}";
                    JsonObject fn = new JsonObject();
                    fn.addProperty("name", name);
                    fn.addProperty("arguments", argsStr);
                    JsonObject callObj = new JsonObject();
                    callObj.addProperty("id", id);
                    callObj.addProperty("type", "function");
                    callObj.add("function", fn);
                    tcArr.add(callObj);
                }
                if (!tcArr.isEmpty()) {
                    m.add("tool_calls", tcArr);
                    msgsArray.add(m);
                    continue;
                }
            }

            if (content == null || content.isBlank()) {
                continue;
            }
            JsonObject m = new JsonObject();
            m.addProperty("role", role);
            m.addProperty("content", content);
            msgsArray.add(m);
        }
        return msgsArray;
    }

    private static JsonObject toJsonObject(Object obj) {
        if (obj instanceof JsonObject jo) return jo;
        if (obj instanceof Map<?, ?> map) {
            return AiStreamSupport.GSON.toJsonTree(map).getAsJsonObject();
        }
        return null;
    }

    private static boolean hasAnyThinkingParam(JsonObject payload) {
        return payload.has("reasoning_effort")
                || payload.has("enable_thinking")
                || payload.has("thinking")
                || payload.has("reasoning");
    }

    public static JsonObject buildStreamPayload(
            String model,
            JsonArray msgsArray,
            Double temperature,
            Integer maxTokens,
            boolean includeMaxTokens,
            boolean includeStreamOptions,
            String baseUrl,
            Boolean enableThinking,
            String reasoningEffort
    ) {
        return buildStreamPayload(
                model, msgsArray, temperature, maxTokens, includeMaxTokens, includeStreamOptions,
                baseUrl, enableThinking, reasoningEffort, null, null
        );
    }

    public static JsonObject buildStreamPayload(
            String model,
            JsonArray msgsArray,
            Double temperature,
            Integer maxTokens,
            boolean includeMaxTokens,
            boolean includeStreamOptions,
            String baseUrl,
            Boolean enableThinking,
            String reasoningEffort,
            List<JsonObject> tools,
            JsonElement toolChoice
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("model", model);
        payload.addProperty("stream", true);
        if (includeStreamOptions) {
            JsonObject streamOptions = new JsonObject();
            streamOptions.addProperty("include_usage", true);
            payload.add("stream_options", streamOptions);
        }
        if (temperature != null && !isReasoningOnlyTemperatureModel(model)) {
            payload.addProperty("temperature", temperature);
        }

        boolean oSeries = isOpenAiOSeries(model);
        boolean gpt5Series = isOpenAiGpt5Series(model);
        if (includeMaxTokens && maxTokens != null && maxTokens > 0) {
            if (oSeries || gpt5Series) {
                payload.addProperty("max_completion_tokens", maxTokens);
            } else {
                payload.addProperty("max_tokens", maxTokens);
            }
        }

        applyThinkingParams(payload, model, baseUrl, enableThinking, reasoningEffort);

        if (tools != null && !tools.isEmpty()) {
            JsonArray oaTools = new JsonArray();
            for (JsonObject t : tools) {
                if (t == null) continue;
                String name = AiStreamSupport.getNonEmptyString(t, "name");
                if (name == null) continue;
                JsonObject fn = new JsonObject();
                fn.addProperty("name", name);
                fn.addProperty("description", t.has("description") && !t.get("description").isJsonNull() ? t.get("description").getAsString() : "");
                if (t.has("parameters") && t.get("parameters").isJsonObject()) {
                    fn.add("parameters", t.getAsJsonObject("parameters").deepCopy());
                } else {
                    JsonObject emptyParams = new JsonObject();
                    emptyParams.addProperty("type", "object");
                    emptyParams.add("properties", new JsonObject());
                    fn.add("parameters", emptyParams);
                }
                JsonObject wrapper = new JsonObject();
                wrapper.addProperty("type", "function");
                wrapper.add("function", fn);
                oaTools.add(wrapper);
            }
            if (!oaTools.isEmpty()) {
                payload.add("tools", oaTools);
                if (toolChoice != null && !toolChoice.isJsonNull()) {
                    if (toolChoice.isJsonPrimitive()) {
                        payload.addProperty("tool_choice", toolChoice.getAsString());
                    } else if (toolChoice.isJsonObject()) {
                        JsonObject tcObj = toolChoice.getAsJsonObject();
                        String chosenName = AiStreamSupport.getNonEmptyString(tcObj, "name");
                        if (chosenName != null) {
                            JsonObject fn = new JsonObject();
                            fn.addProperty("name", chosenName);
                            JsonObject tc = new JsonObject();
                            tc.addProperty("type", "function");
                            tc.add("function", fn);
                            payload.add("tool_choice", tc);
                        }
                    }
                }
            }
        }

        payload.add("messages", msgsArray);
        return payload;
    }

    private static void applyThinkingParams(
            JsonObject payload,
            String model,
            String baseUrl,
            Boolean enableThinking,
            String reasoningEffort
    ) {
        String tail = stripProviderPrefix(model);
        String effort = reasoningEffort != null ? reasoningEffort.trim().toLowerCase(Locale.ROOT) : "";
        Boolean effectiveEnable = enableThinking;
        if (effectiveEnable == null && !effort.isEmpty()) {
            effectiveEnable = !("off".equals(effort) || "none".equals(effort));
        }

        // (1) o-series / gpt-5
        if (isOpenAiOSeries(model)) {
            if (effort.isEmpty() && effectiveEnable != null) {
                effort = effectiveEnable ? "medium" : "none";
            }
            if ("minimal".equals(effort)) {
                payload.addProperty("reasoning_effort", "low");
            } else if ("low".equals(effort) || "medium".equals(effort) || "high".equals(effort)) {
                payload.addProperty("reasoning_effort", effort);
            }
            // "off" / "none" -> omit reasoning_effort completely
            return;
        }
        if (isOpenAiGpt5Series(model)) {
            if (effort.isEmpty() && effectiveEnable != null) {
                effort = effectiveEnable ? "medium" : "none";
            }
            if ("off".equals(effort) || "none".equals(effort) || "minimal".equals(effort)) {
                payload.addProperty("reasoning_effort", "minimal");
            } else if ("low".equals(effort) || "medium".equals(effort) || "high".equals(effort)) {
                payload.addProperty("reasoning_effort", effort);
            }
            return;
        }

        boolean hasAnySignal = effectiveEnable != null || !effort.isEmpty();
        if (!hasAnySignal) {
            return;
        }

        // Vendor-specific gateways (SiliconFlow / DashScope) standardize on `enable_thinking` across hosted models
        if (isDashScopeEndpoint(baseUrl) || isSiliconFlowEndpoint(baseUrl)) {
            if (effectiveEnable != null) {
                payload.addProperty("enable_thinking", effectiveEnable);
            }
            return;
        }

        // (2) claude in stripped model tail
        if (tail.contains("claude")) {
            if (isOpenRouterEndpoint(baseUrl)) {
                addOpenRouterReasoning(payload, effectiveEnable, effort);
            } else if (effectiveEnable != null) {
                JsonObject thinking = new JsonObject();
                thinking.addProperty("type", effectiveEnable ? "enabled" : "disabled");
                payload.add("thinking", thinking);
            }
            return;
        }

        // (3) deepseek-r1 / deepseek-reasoner / glm / zhipu in stripped model tail
        if (tail.contains("deepseek-r1") || tail.contains("deepseek-reasoner")
                || tail.contains("glm") || tail.contains("zhipu")) {
            if (isOpenRouterEndpoint(baseUrl)) {
                addOpenRouterReasoning(payload, effectiveEnable, effort);
            } else if (effectiveEnable != null) {
                JsonObject thinking = new JsonObject();
                thinking.addProperty("type", effectiveEnable ? "enabled" : "disabled");
                payload.add("thinking", thinking);
            }
            return;
        }

        // (4) qwen / qwq in stripped model tail
        if (tail.contains("qwen") || tail.contains("qwq")) {
            if (effectiveEnable != null) {
                payload.addProperty("enable_thinking", effectiveEnable);
            }
            return;
        }

        // (5) Vendor URL fallbacks
        if (isDashScopeEndpoint(baseUrl) || isSiliconFlowEndpoint(baseUrl)) {
            if (effectiveEnable != null) {
                payload.addProperty("enable_thinking", effectiveEnable);
            }
            return;
        }
        if (isZhipuEndpoint(baseUrl) || isDeepSeekEndpoint(baseUrl)) {
            if (effectiveEnable != null) {
                JsonObject thinking = new JsonObject();
                thinking.addProperty("type", effectiveEnable ? "enabled" : "disabled");
                payload.add("thinking", thinking);
            }
            return;
        }
        if (isOpenRouterEndpoint(baseUrl)) {
            addOpenRouterReasoning(payload, effectiveEnable, effort);
            return;
        }

        // (6) Generic model on custom relay / NewAPI / LiteLLM / Ollama
        if ("low".equals(effort) || "medium".equals(effort) || "high".equals(effort)) {
            payload.addProperty("reasoning_effort", effort);
        } else if (enableThinking != null) {
            payload.addProperty("enable_thinking", enableThinking);
        } else if ("off".equals(effort) || "none".equals(effort)) {
            payload.addProperty("enable_thinking", false);
        }
    }

    private static void addOpenRouterReasoning(JsonObject payload, Boolean enableThinking, String effort) {
        String resolvedEffort = effort;
        if (resolvedEffort.isEmpty() && enableThinking != null) {
            resolvedEffort = enableThinking ? "medium" : "none";
        }
        JsonObject reasoning = new JsonObject();
        if ("off".equals(resolvedEffort) || "none".equals(resolvedEffort)) {
            reasoning.addProperty("exclude", true);
        } else if ("minimal".equals(resolvedEffort) || "low".equals(resolvedEffort)
                || "medium".equals(resolvedEffort) || "high".equals(resolvedEffort)) {
            reasoning.addProperty("effort", "minimal".equals(resolvedEffort) ? "low" : resolvedEffort);
        }
        if (!reasoning.isEmpty()) {
            payload.add("reasoning", reasoning);
        }
    }

    public static List<StreamChunk> parseSseChunk(String line) {
        return parseSseChunkInternal(line, null, null);
    }

    private static List<StreamChunk> parseSseChunkInternal(
            String line,
            ToolCallAccumulator toolAccumulator,
            Consumer<StreamChunk> earlyStartConsumer
    ) {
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
            JsonObject json = JsonParser.parseString(data).getAsJsonObject();
            if (json.has("error") && !json.get("error").isJsonNull()) {
                JsonElement errEl = json.get("error");
                String msg = errEl.isJsonObject() && errEl.getAsJsonObject().has("message")
                        ? errEl.getAsJsonObject().get("message").getAsString()
                        : errEl.toString();
                throw new RuntimeException("OpenAI Stream Error: " + msg);
            }
            if (json.has("choices") && json.get("choices").isJsonArray()) {
                JsonArray choices = json.getAsJsonArray("choices");
                if (!choices.isEmpty() && choices.get(0).isJsonObject()) {
                    JsonObject choice0 = choices.get(0).getAsJsonObject();
                    if (choice0.has("delta") && choice0.get("delta").isJsonObject()) {
                        JsonObject delta = choice0.getAsJsonObject("delta");
                        String reasoning = AiStreamSupport.getNonEmptyString(delta, "reasoning_content");
                        if (reasoning == null) {
                            reasoning = AiStreamSupport.getNonEmptyString(delta, "reasoning");
                        }
                        if (reasoning != null) {
                            results.add(new StreamChunk("reasoning", reasoning, null));
                        }
                        String content = AiStreamSupport.getNonEmptyString(delta, "content");
                        if (content != null) {
                            results.add(new StreamChunk("text", content, null));
                        }
                        if (toolAccumulator != null && delta.has("tool_calls") && delta.get("tool_calls").isJsonArray()) {
                            toolAccumulator.acceptDelta(delta.getAsJsonArray("tool_calls"), earlyStartConsumer != null ? earlyStartConsumer : results::add);
                        }
                    }
                    String finishReason = AiStreamSupport.getNonEmptyString(choice0, "finish_reason");
                    if (toolAccumulator != null && "tool_calls".equalsIgnoreCase(finishReason)) {
                        toolAccumulator.flushIfPresent(results::add);
                    }
                }
            }
            if (json.has("usage") && json.get("usage").isJsonObject()) {
                JsonObject rawUsage = json.getAsJsonObject("usage");
                results.add(new StreamChunk("usage", null, normalizeOpenAiUsage(rawUsage)));
            }
        } catch (RuntimeException re) {
            throw re;
        } catch (Exception ignored) {
        }
        return results;
    }

    static JsonObject normalizeOpenAiUsage(JsonObject rawUsage) {
        JsonObject normalized = new JsonObject();
        int prompt = AiStreamSupport.getIntOrDefault(rawUsage, "prompt_tokens", AiStreamSupport.getIntOrDefault(rawUsage, "promptTokens", 0));
        int completion = AiStreamSupport.getIntOrDefault(rawUsage, "completion_tokens", AiStreamSupport.getIntOrDefault(rawUsage, "completionTokens", 0));
        int total = AiStreamSupport.getIntOrDefault(rawUsage, "total_tokens", AiStreamSupport.getIntOrDefault(rawUsage, "totalTokens", prompt + completion));
        normalized.addProperty("promptTokens", prompt);
        normalized.addProperty("completionTokens", completion);
        normalized.addProperty("totalTokens", total);

        int reasoningTokens = 0;
        if (rawUsage.has("completion_tokens_details") && rawUsage.get("completion_tokens_details").isJsonObject()) {
            JsonObject details = rawUsage.getAsJsonObject("completion_tokens_details");
            reasoningTokens = AiStreamSupport.getIntOrDefault(details, "reasoning_tokens",
                    AiStreamSupport.getIntOrDefault(details, "reasoningTokens", 0));
        } else {
            reasoningTokens = AiStreamSupport.getIntOrDefault(rawUsage, "reasoningTokens", 0);
        }
        if (reasoningTokens > 0) {
            normalized.addProperty("thoughtsTokens", reasoningTokens);
        }

        int cachedTokens = 0;
        if (rawUsage.has("prompt_tokens_details") && rawUsage.get("prompt_tokens_details").isJsonObject()) {
            JsonObject details = rawUsage.getAsJsonObject("prompt_tokens_details");
            cachedTokens = AiStreamSupport.getIntOrDefault(details, "cached_tokens",
                    AiStreamSupport.getIntOrDefault(details, "cachedTokens", 0));
        } else {
            cachedTokens = AiStreamSupport.getIntOrDefault(rawUsage, "cachedTokens", 0);
        }
        if (cachedTokens > 0) {
            normalized.addProperty("cachedTokens", cachedTokens);
        }
        return normalized;
    }

    /**
     * Stateful per-stream parser extracting inline {@code <think>...</think>} tags from {@code text} chunks
     * across arbitrary SSE chunk boundaries, while cleanly ignoring stray {@code </think>} tags outside think blocks.
     */
    public static final class ThinkTagStreamParser {
        private static final String OPEN_TAG = "<think>";
        private static final String CLOSE_TAG = "</think>";

        private final StringBuilder buffer = new StringBuilder();
        private boolean inThink = false;

        public List<StreamChunk> feed(String text) {
            if (text == null || text.isEmpty()) {
                return Collections.emptyList();
            }
            buffer.append(text);
            List<StreamChunk> out = new ArrayList<>();

            while (buffer.length() > 0) {
                if (!inThink) {
                    int openIdx = buffer.indexOf(OPEN_TAG);
                    int closeIdx = buffer.indexOf(CLOSE_TAG);

                    if (closeIdx >= 0 && (openIdx < 0 || closeIdx < openIdx)) {
                        // Emit text before stray </think>, then drop stray </think>
                        if (closeIdx > 0) {
                            out.add(new StreamChunk("text", buffer.substring(0, closeIdx), null));
                        }
                        buffer.delete(0, closeIdx + CLOSE_TAG.length());
                        continue;
                    }
                    if (openIdx >= 0) {
                        if (openIdx > 0) {
                            out.add(new StreamChunk("text", buffer.substring(0, openIdx), null));
                        }
                        buffer.delete(0, openIdx + OPEN_TAG.length());
                        inThink = true;
                        continue;
                    }
                    // No complete tag found; hold longest trailing prefix of <think> or </think>
                    int hold = Math.max(trailingTagPrefixLength(buffer, OPEN_TAG), trailingTagPrefixLength(buffer, CLOSE_TAG));
                    int emitLen = buffer.length() - hold;
                    if (emitLen > 0) {
                        out.add(new StreamChunk("text", buffer.substring(0, emitLen), null));
                        buffer.delete(0, emitLen);
                    }
                    break;
                } else {
                    int closeIdx = buffer.indexOf(CLOSE_TAG);
                    if (closeIdx >= 0) {
                        if (closeIdx > 0) {
                            out.add(new StreamChunk("reasoning", buffer.substring(0, closeIdx), null));
                        }
                        buffer.delete(0, closeIdx + CLOSE_TAG.length());
                        inThink = false;
                        continue;
                    }
                    int hold = trailingTagPrefixLength(buffer, CLOSE_TAG);
                    int emitLen = buffer.length() - hold;
                    if (emitLen > 0) {
                        out.add(new StreamChunk("reasoning", buffer.substring(0, emitLen), null));
                        buffer.delete(0, emitLen);
                    }
                    break;
                }
            }
            return out;
        }

        public List<StreamChunk> flush() {
            if (buffer.isEmpty()) {
                return Collections.emptyList();
            }
            String rem = buffer.toString();
            buffer.setLength(0);
            if (!inThink && CLOSE_TAG.equals(rem)) {
                return Collections.emptyList();
            }
            return List.of(new StreamChunk(inThink ? "reasoning" : "text", rem, null));
        }

        private static int trailingTagPrefixLength(StringBuilder sb, String tag) {
            int maxCheck = Math.min(sb.length(), tag.length() - 1);
            for (int len = maxCheck; len >= 1; len--) {
                boolean match = true;
                int start = sb.length() - len;
                for (int i = 0; i < len; i++) {
                    if (sb.charAt(start + i) != tag.charAt(i)) {
                        match = false;
                        break;
                    }
                }
                if (match) {
                    return len;
                }
            }
            return 0;
        }
    }

    private static final class ToolCallAccumulator {
        private static final class Entry {
            final int index;
            String id = "";
            String name = "";
            final StringBuilder arguments = new StringBuilder();
            boolean startEmitted = false;

            Entry(int index) {
                this.index = index;
            }
        }

        private final Map<Integer, Entry> entries = new TreeMap<>();

        void acceptDelta(JsonArray deltas, Consumer<StreamChunk> startSink) {
            for (JsonElement el : deltas) {
                if (!el.isJsonObject()) continue;
                JsonObject item = el.getAsJsonObject();
                int idx = AiStreamSupport.getIntOrDefault(item, "index", 0);
                Entry entry = entries.computeIfAbsent(idx, Entry::new);

                String id = AiStreamSupport.getNonEmptyString(item, "id");
                if (id != null) {
                    entry.id = id;
                }
                if (item.has("function") && item.get("function").isJsonObject()) {
                    JsonObject fn = item.getAsJsonObject("function");
                    String name = AiStreamSupport.getNonEmptyString(fn, "name");
                    if (name != null) {
                        entry.name = entry.name.isEmpty() ? name : entry.name + name;
                    }
                    if (fn.has("arguments") && fn.get("arguments").isJsonPrimitive()) {
                        entry.arguments.append(fn.get("arguments").getAsString());
                    }
                }
                if (!entry.startEmitted && !entry.name.isEmpty()) {
                    entry.startEmitted = true;
                    JsonObject startObj = new JsonObject();
                    startObj.addProperty("id", !entry.id.isEmpty() ? entry.id : ("call_" + idx));
                    startObj.addProperty("name", entry.name);
                    startObj.addProperty("index", idx);
                    startSink.accept(new StreamChunk("tool_call_start", AiStreamSupport.GSON.toJson(startObj), null));
                }
            }
        }

        void flushIfPresent(Consumer<StreamChunk> sink) {
            if (entries.isEmpty()) return;
            JsonArray arr = new JsonArray();
            for (Entry e : entries.values()) {
                JsonObject tc = new JsonObject();
                tc.addProperty("id", !e.id.isEmpty() ? e.id : ("call_" + e.index));
                tc.addProperty("name", e.name);
                String rawArgs = e.arguments.toString();
                String normalizedArgs = rawArgs.isBlank() ? "{}" : rawArgs;
                tc.addProperty("arguments", normalizedArgs);
                String parseErr = AiStreamSupport.validateToolArgumentsObject(rawArgs);
                if (parseErr != null) {
                    tc.addProperty("malformed", true);
                    tc.addProperty("parseError", parseErr);
                }
                arr.add(tc);
            }
            entries.clear();
            sink.accept(new StreamChunk("tool_calls", AiStreamSupport.GSON.toJson(arr), null));
        }
    }

    public static String parseLegacySseLine(String line) {
        if (line == null) return null;
        String trimmed = line.trim();
        if (trimmed.isEmpty() || trimmed.startsWith(":")) {
            return null;
        }
        if (trimmed.startsWith("data:")) {
            String data = trimmed.substring(5).trim();
            if ("[DONE]".equals(data)) {
                return "[DONE]";
            }
            try {
                JsonObject json = JsonParser.parseString(data).getAsJsonObject();
                if (json.has("choices") && json.get("choices").isJsonArray()) {
                    JsonArray choices = json.getAsJsonArray("choices");
                    if (choices.size() > 0 && choices.get(0).isJsonObject()) {
                        JsonObject choice0 = choices.get(0).getAsJsonObject();
                        if (choice0.has("delta") && choice0.get("delta").isJsonObject()) {
                            JsonObject delta = choice0.getAsJsonObject("delta");
                            if (delta.has("content") && !delta.get("content").isJsonNull()) {
                                String c = delta.get("content").getAsString();
                                if (!c.isEmpty()) {
                                    return c;
                                }
                            }
                            if (delta.has("reasoning_content") && !delta.get("reasoning_content").isJsonNull()) {
                                String r = delta.get("reasoning_content").getAsString();
                                if (!r.isEmpty()) {
                                    return r;
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }
}
