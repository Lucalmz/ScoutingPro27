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
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * Protocol adapter for Anthropic / Claude Messages API
 * (`x-api-key`, `anthropic-version`, `cache_control`, extended thinking `signature_delta`, and native `tool_use`).
 */
public final class AnthropicProtocolAdapter {
    private static final Logger logger = LoggerFactory.getLogger(AnthropicProtocolAdapter.class);

    private AnthropicProtocolAdapter() {}

    /**
     * Stateful per-stream tracker for Anthropic usage tokens (including prompt caching),
     * active content block types, and streamed {@code tool_use} block assembly.
     */
    public static final class AnthropicStreamState {
        private static final class ToolBlockBuilder {
            final int index;
            String id = "";
            String name = "";
            final StringBuilder partialJson = new StringBuilder();

            ToolBlockBuilder(int index) {
                this.index = index;
            }
        }

        private int inputTokens = 0;
        private int cacheCreationTokens = 0;
        private int cacheReadTokens = 0;
        private final Map<Integer, String> blockTypes = new HashMap<>();
        private final Map<Integer, ToolBlockBuilder> activeTools = new TreeMap<>();
        private final List<JsonObject> completedToolCalls = new ArrayList<>();
        private boolean flushedTools = false;

        public int getInputTokens() { return inputTokens; }
        public int getCacheCreationTokens() { return cacheCreationTokens; }
        public int getCacheReadTokens() { return cacheReadTokens; }
    }

    public static String resolveMessagesEndpoint(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return "https://api.anthropic.com/v1/messages";
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.endsWith("/v1/messages") || bUrl.endsWith("/messages")) {
            return bUrl;
        }
        if (bUrl.matches(".*/v[0-9]+$")) {
            return bUrl + "/messages";
        }
        return bUrl + "/v1/messages";
    }

    public static String resolveModelsEndpoint(String baseUrl) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return "https://api.anthropic.com/v1/models";
        }
        String bUrl = com.bear27570.app.routes.ai.AiUrlGuard.stripQueryAndFragment(baseUrl);
        if (bUrl.endsWith("/models")) {
            return bUrl;
        }
        if (bUrl.endsWith("/v1/messages") || bUrl.endsWith("/messages")) {
            bUrl = bUrl.substring(0, bUrl.lastIndexOf("/messages"));
        }
        if (bUrl.matches(".*/v[0-9]+$")) {
            return bUrl + "/models";
        }
        return bUrl + "/v1/models";
    }

    public static List<Map<String, String>> normalizeMessages(List<Map<String, String>> messages) {
        List<Map<String, String>> result = new ArrayList<>();
        if (messages != null) {
            for (Map<String, String> msg : messages) {
                String rawContent = msg.get("content");
                if (rawContent == null || rawContent.trim().isEmpty()) {
                    continue;
                }
                String rawRole = msg.get("role");
                String role = ("assistant".equalsIgnoreCase(rawRole) || "model".equalsIgnoreCase(rawRole)) ? "assistant" : "user";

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
        }

        if (!result.isEmpty() && "assistant".equals(result.get(0).get("role"))) {
            Map<String, String> initialUser = new HashMap<>();
            initialUser.put("role", "user");
            initialUser.put("content", "Context init");
            result.add(0, initialUser);
        }

        while (!result.isEmpty() && "assistant".equals(result.get(result.size() - 1).get("role"))) {
            result.remove(result.size() - 1);
        }

        if (result.isEmpty()) {
            Map<String, String> defaultUser = new HashMap<>();
            defaultUser.put("role", "user");
            defaultUser.put("content", "Hello");
            result.add(defaultUser);
        }
        return result;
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
                profile, apiKey, modelName, temperature, systemPrompt, null, null,
                richMessages, enableThinking, thinkingBudget, null, null, chunkConsumer,
                isCancelled != null ? new AiStreamSupport.StreamCancelHandle(isCancelled) : null
        );
    }

    public static void streamChatWithTools(
            AiProviderProfile profile,
            String apiKey,
            String modelName,
            Double temperature,
            String systemPrompt,
            String staticSystemPrefix,
            String dynamicContext,
            List<Map<String, Object>> messages,
            boolean enableThinking,
            Integer thinkingBudget,
            List<JsonObject> tools,
            JsonElement toolChoice,
            Consumer<StreamChunk> chunkConsumer,
            AiStreamSupport.StreamCancelHandle cancelHandle
    ) throws Exception {
        String model = (modelName != null && !modelName.isBlank()) ? modelName.trim() : "claude-sonnet-4-20250514";
        String endpoint = resolveMessagesEndpoint(profile.getBaseUrl());
        String anthropicVersion = (profile.getAnthropicVersion() != null && !profile.getAnthropicVersion().isBlank())
                ? profile.getAnthropicVersion().trim()
                : AiStreamSupport.DEFAULT_ANTHROPIC_VERSION;
        HttpClient client = AiProxyResolver.buildHttpClient(profile.getProxyHost(), profile.getProxyPort(), endpoint);

        boolean tryThinking = enableThinking;
        boolean includeThinkingReplay = true;
        boolean cacheControlEnabled = true;

        int transientRetries = 0;
        int schemaDowngrades = 0;
        HttpResponse<InputStream> response = null;

        while (true) {
            if (cancelHandle != null && cancelHandle.isCancelled()) {
                return;
            }
            JsonObject payload = buildPayloadWithTools(
                    model, systemPrompt, staticSystemPrefix, dynamicContext, messages,
                    temperature, profile.getMaxTokens(), tryThinking, thinkingBudget,
                    includeThinkingReplay, cacheControlEnabled, tools, toolChoice
            );
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder()
                    .uri(URI.create(endpoint))
                    .header("content-type", "application/json")
                    .header("anthropic-version", com.bear27570.app.routes.ai.AiUrlGuard.stripControlChars(anthropicVersion))
                    .POST(HttpRequest.BodyPublishers.ofString(AiStreamSupport.GSON.toJson(payload)))
                    .timeout(Duration.ofSeconds(120));
            String cleanApiKey = com.bear27570.app.routes.ai.AiUrlGuard.stripControlChars(apiKey);
            if (!cleanApiKey.isEmpty()) {
                reqBuilder.header("x-api-key", cleanApiKey);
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
                logger.info("[AiClient] Anthropic transient HTTP {} (retry {}/{}), sleeping {}ms.",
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
            if (statusCode == 400 && schemaDowngrades < 3) {
                if (cacheControlEnabled && (lower.contains("cache_control") || lower.contains("ephemeral")
                        || (lower.contains("system") && (lower.contains("string") || lower.contains("invalid"))))) {
                    cacheControlEnabled = false;
                    schemaDowngrades++;
                    logger.info("[AiClient] Anthropic endpoint rejected cache_control/system blocks (HTTP 400), retrying with plain strings.");
                    continue;
                }
                if ((tryThinking || includeThinkingReplay) && (lower.contains("thinking") || lower.contains("signature"))) {
                    tryThinking = false;
                    includeThinkingReplay = false;
                    schemaDowngrades++;
                    logger.info("[AiClient] Anthropic endpoint rejected thinking/signature block (HTTP 400), retrying without thinking.");
                    continue;
                }
            }

            throw new RuntimeException("Anthropic API Error (" + statusCode + "): " + errorBody);
        }

        if (response == null) return;

        AnthropicStreamState streamState = new AnthropicStreamState();
        String currentEvent = null;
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
                String trimmed = line.trim();
                if (trimmed.isEmpty()) {
                    currentEvent = null;
                    continue;
                }
                if (trimmed.startsWith(":")) {
                    continue;
                }
                if (trimmed.startsWith("event:")) {
                    currentEvent = trimmed.substring(6).trim();
                    continue;
                }
                if (trimmed.startsWith("data:")) {
                    String data = trimmed.substring(5).trim();
                    List<StreamChunk> chunks = parseSseEventWithState(currentEvent, data, streamState);
                    for (StreamChunk chunk : chunks) {
                        if ("done".equals(chunk.kind())) {
                            chunkConsumer.accept(chunk);
                            return;
                        }
                        chunkConsumer.accept(chunk);
                    }
                }
            }
        } finally {
            if (cancelHandle != null) {
                cancelHandle.clearStream(is);
            }
        }
    }

    public static JsonObject buildPayload(
            String model,
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperature,
            Integer configuredMaxTokens,
            boolean enableThinking,
            Integer configuredThinkingBudget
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
                model, systemPrompt, null, null, richMessages,
                temperature, configuredMaxTokens, enableThinking, configuredThinkingBudget,
                true, true, null, null
        );
    }

    public static JsonObject buildPayloadWithTools(
            String model,
            String systemPrompt,
            String staticSystemPrefix,
            String dynamicContext,
            List<Map<String, Object>> messages,
            Double temperature,
            Integer configuredMaxTokens,
            boolean enableThinking,
            Integer configuredThinkingBudget,
            boolean includeThinkingReplay,
            boolean cacheControlEnabled,
            List<JsonObject> tools,
            JsonElement toolChoice
    ) {
        JsonObject payload = new JsonObject();
        payload.addProperty("model", model);
        payload.addProperty("stream", true);

        int maxTokens = (configuredMaxTokens != null && configuredMaxTokens > 0) ? configuredMaxTokens : 4096;
        if (enableThinking) {
            int budget = (configuredThinkingBudget != null && configuredThinkingBudget >= 1024) ? configuredThinkingBudget : 4096;
            if (maxTokens <= budget) {
                maxTokens = budget + 4096;
            }
            JsonObject thinking = new JsonObject();
            thinking.addProperty("type", "enabled");
            thinking.addProperty("budget_tokens", budget);
            payload.add("thinking", thinking);
        } else if (temperature != null) {
            payload.addProperty("temperature", temperature);
        }
        payload.addProperty("max_tokens", maxTokens);

        applySystemField(payload, systemPrompt, staticSystemPrefix, dynamicContext, cacheControlEnabled);

        if (tools != null && !tools.isEmpty()) {
            JsonArray antTools = new JsonArray();
            for (JsonObject t : tools) {
                if (t == null) continue;
                String name = AiStreamSupport.getNonEmptyString(t, "name");
                if (name == null) continue;
                JsonObject antTool = new JsonObject();
                antTool.addProperty("name", name);
                antTool.addProperty("description", t.has("description") && !t.get("description").isJsonNull() ? t.get("description").getAsString() : "");
                if (t.has("parameters") && t.get("parameters").isJsonObject()) {
                    antTool.add("input_schema", t.getAsJsonObject("parameters").deepCopy());
                } else {
                    JsonObject emptySchema = new JsonObject();
                    emptySchema.addProperty("type", "object");
                    emptySchema.add("properties", new JsonObject());
                    antTool.add("input_schema", emptySchema);
                }
                antTools.add(antTool);
            }
            if (!antTools.isEmpty()) {
                if (cacheControlEnabled) {
                    JsonObject lastTool = antTools.get(antTools.size() - 1).getAsJsonObject();
                    JsonObject cacheCtrl = new JsonObject();
                    cacheCtrl.addProperty("type", "ephemeral");
                    lastTool.add("cache_control", cacheCtrl);
                }
                payload.add("tools", antTools);

                if (toolChoice != null && !toolChoice.isJsonNull()) {
                    JsonObject tc = new JsonObject();
                    if (toolChoice.isJsonPrimitive()) {
                        String val = toolChoice.getAsString().trim().toLowerCase(Locale.ROOT);
                        switch (val) {
                            case "none" -> tc.addProperty("type", "none");
                            case "required" -> tc.addProperty("type", "any");
                            default -> tc.addProperty("type", "auto");
                        }
                    } else if (toolChoice.isJsonObject()) {
                        String chosenName = AiStreamSupport.getNonEmptyString(toolChoice.getAsJsonObject(), "name");
                        if (chosenName != null) {
                            tc.addProperty("type", "tool");
                            tc.addProperty("name", chosenName);
                        }
                    }
                    if (!tc.isEmpty()) {
                        payload.add("tool_choice", tc);
                    }
                }
            }
        }

        payload.add("messages", buildAnthropicMessages(messages, includeThinkingReplay));
        return payload;
    }

    private static void applySystemField(
            JsonObject payload,
            String systemPrompt,
            String staticSystemPrefix,
            String dynamicContext,
            boolean cacheControlEnabled
    ) {
        boolean hasPrefix = staticSystemPrefix != null && !staticSystemPrefix.trim().isEmpty();
        boolean hasDynamic = dynamicContext != null && !dynamicContext.trim().isEmpty();

        if (!cacheControlEnabled) {
            String joined;
            if (hasPrefix) {
                joined = hasDynamic ? (staticSystemPrefix.trim() + "\n\n" + dynamicContext.trim()) : staticSystemPrefix.trim();
            } else {
                joined = systemPrompt != null ? systemPrompt.trim() : "";
            }
            if (!joined.isEmpty()) {
                payload.addProperty("system", joined);
            }
            return;
        }

        JsonArray sysBlocks = new JsonArray();
        if (hasPrefix) {
            JsonObject prefixBlock = new JsonObject();
            prefixBlock.addProperty("type", "text");
            prefixBlock.addProperty("text", staticSystemPrefix.trim());
            JsonObject cacheCtrl = new JsonObject();
            cacheCtrl.addProperty("type", "ephemeral");
            prefixBlock.add("cache_control", cacheCtrl);
            sysBlocks.add(prefixBlock);
            if (hasDynamic) {
                JsonObject dynBlock = new JsonObject();
                dynBlock.addProperty("type", "text");
                dynBlock.addProperty("text", dynamicContext.trim());
                sysBlocks.add(dynBlock);
            }
        } else if (systemPrompt != null && !systemPrompt.trim().isEmpty()) {
            JsonObject sysBlock = new JsonObject();
            sysBlock.addProperty("type", "text");
            sysBlock.addProperty("text", systemPrompt.trim());
            JsonObject cacheCtrl = new JsonObject();
            cacheCtrl.addProperty("type", "ephemeral");
            sysBlock.add("cache_control", cacheCtrl);
            sysBlocks.add(sysBlock);
        }

        if (!sysBlocks.isEmpty()) {
            payload.add("system", sysBlocks);
        }
    }

    private static JsonArray buildAnthropicMessages(List<Map<String, Object>> messages, boolean includeThinkingReplay) {
        List<JsonObject> turns = new ArrayList<>();
        if (messages != null) {
            for (Map<String, Object> msg : messages) {
                if (msg == null) continue;
                String rawRole = msg.get("role") != null ? String.valueOf(msg.get("role")).trim().toLowerCase(Locale.ROOT) : "user";
                String content = msg.get("content") != null ? String.valueOf(msg.get("content")) : null;

                if ("tool".equals(rawRole)) {
                    String toolCallId = msg.get("toolCallId") != null ? String.valueOf(msg.get("toolCallId")).trim() : "";
                    if (toolCallId.isEmpty()) continue;
                    JsonObject toolResultBlock = new JsonObject();
                    toolResultBlock.addProperty("type", "tool_result");
                    toolResultBlock.addProperty("tool_use_id", toolCallId);
                    toolResultBlock.addProperty("content", content != null ? content : "");
                    appendBlockTurn(turns, "user", toolResultBlock);
                    continue;
                }

                // Map compacted `system` summary messages inside history safely to `user` turns.
                String role = ("assistant".equals(rawRole) || "model".equals(rawRole)) ? "assistant" : "user";
                List<JsonObject> blocks = new ArrayList<>();

                if ("assistant".equals(role)) {
                    String reasoning = msg.get("reasoning") != null ? String.valueOf(msg.get("reasoning")) : null;
                    String thinkingSig = msg.get("thinkingSignature") != null ? String.valueOf(msg.get("thinkingSignature")) : null;
                    // Never emit a thinking block without both non-empty reasoning and valid signature!
                    if (includeThinkingReplay && reasoning != null && !reasoning.isEmpty()
                            && thinkingSig != null && !thinkingSig.isBlank()) {
                        JsonObject thinkBlock = new JsonObject();
                        thinkBlock.addProperty("type", "thinking");
                        thinkBlock.addProperty("thinking", reasoning);
                        thinkBlock.addProperty("signature", thinkingSig);
                        blocks.add(thinkBlock);
                    }
                }

                if (content != null && !content.trim().isEmpty()) {
                    JsonObject textBlock = new JsonObject();
                    textBlock.addProperty("type", "text");
                    textBlock.addProperty("text", content.trim());
                    blocks.add(textBlock);
                }

                if ("assistant".equals(role) && msg.get("toolCalls") instanceof List<?> rawCalls) {
                    for (Object tcObj : rawCalls) {
                        JsonObject tc = toJsonObject(tcObj);
                        if (tc == null) continue;
                        String id = AiStreamSupport.getNonEmptyString(tc, "id");
                        String name = AiStreamSupport.getNonEmptyString(tc, "name");
                        if (id == null || name == null) continue;
                        String rawArgs = tc.has("arguments") && !tc.get("arguments").isJsonNull()
                                ? (tc.get("arguments").isJsonPrimitive() ? tc.get("arguments").getAsString() : tc.get("arguments").toString())
                                : "{}";
                        JsonObject toolUseBlock = new JsonObject();
                        toolUseBlock.addProperty("type", "tool_use");
                        toolUseBlock.addProperty("id", id);
                        toolUseBlock.addProperty("name", name);
                        toolUseBlock.add("input", AiStreamSupport.parseToolArgumentsOrWrapRaw(rawArgs));
                        blocks.add(toolUseBlock);
                    }
                }

                for (JsonObject b : blocks) {
                    appendBlockTurn(turns, role, b);
                }
            }
        }

        if (!turns.isEmpty() && "assistant".equals(turns.get(0).get("role").getAsString())) {
            JsonObject initTurn = new JsonObject();
            initTurn.addProperty("role", "user");
            JsonArray arr = new JsonArray();
            JsonObject text = new JsonObject();
            text.addProperty("type", "text");
            text.addProperty("text", "Context init");
            arr.add(text);
            initTurn.add("content", arr);
            turns.add(0, initTurn);
        }

        while (!turns.isEmpty() && "assistant".equals(turns.get(turns.size() - 1).get("role").getAsString())) {
            turns.remove(turns.size() - 1);
        }

        if (turns.isEmpty()) {
            JsonObject defaultTurn = new JsonObject();
            defaultTurn.addProperty("role", "user");
            JsonArray arr = new JsonArray();
            JsonObject text = new JsonObject();
            text.addProperty("type", "text");
            text.addProperty("text", "Hello");
            arr.add(text);
            defaultTurn.add("content", arr);
            turns.add(defaultTurn);
        }

        JsonArray result = new JsonArray();
        for (JsonObject t : turns) {
            // Keep simple single-text turns compact where no blocks are needed, or emit block array cleanly
            JsonArray contentBlocks = t.getAsJsonArray("content");
            if (contentBlocks.size() == 1 && "text".equals(contentBlocks.get(0).getAsJsonObject().get("type").getAsString())) {
                JsonObject simple = new JsonObject();
                simple.addProperty("role", t.get("role").getAsString());
                simple.addProperty("content", contentBlocks.get(0).getAsJsonObject().get("text").getAsString());
                result.add(simple);
            } else {
                result.add(t);
            }
        }
        return result;
    }

    private static void appendBlockTurn(List<JsonObject> turns, String role, JsonObject block) {
        if (!turns.isEmpty() && role.equals(turns.get(turns.size() - 1).get("role").getAsString())) {
            turns.get(turns.size() - 1).getAsJsonArray("content").add(block);
        } else {
            JsonObject turn = new JsonObject();
            turn.addProperty("role", role);
            JsonArray arr = new JsonArray();
            arr.add(block);
            turn.add("content", arr);
            turns.add(turn);
        }
    }

    private static JsonObject toJsonObject(Object obj) {
        if (obj instanceof JsonObject jo) return jo;
        if (obj instanceof Map<?, ?> map) {
            return AiStreamSupport.GSON.toJsonTree(map).getAsJsonObject();
        }
        return null;
    }

    public static List<StreamChunk> parseSseEvent(String currentEvent, String dataStr, AtomicInteger cachedInputTokens) {
        AnthropicStreamState tempState = new AnthropicStreamState();
        if (cachedInputTokens != null) {
            tempState.inputTokens = cachedInputTokens.get();
        }
        List<StreamChunk> chunks = parseSseEventWithState(currentEvent, dataStr, tempState);
        if (cachedInputTokens != null) {
            cachedInputTokens.set(tempState.inputTokens);
        }
        return chunks;
    }

    public static List<StreamChunk> parseSseEventWithState(String currentEvent, String dataStr, AnthropicStreamState state) {
        if (dataStr == null || dataStr.isBlank()) {
            return Collections.emptyList();
        }
        if ("[DONE]".equals(dataStr.trim())) {
            return List.of(new StreamChunk("done", null, null));
        }

        AnthropicStreamState st = state != null ? state : new AnthropicStreamState();
        List<StreamChunk> results = new ArrayList<>();
        try {
            JsonObject json = JsonParser.parseString(dataStr).getAsJsonObject();
            String eventType = (currentEvent != null && !currentEvent.isBlank())
                    ? currentEvent.trim()
                    : (json.has("type") && !json.get("type").isJsonNull() ? json.get("type").getAsString() : "");

            switch (eventType) {
                case "error" -> {
                    String errType = "error";
                    String errMsg = dataStr;
                    if (json.has("error") && json.get("error").isJsonObject()) {
                        JsonObject errObj = json.getAsJsonObject("error");
                        if (errObj.has("type") && !errObj.get("type").isJsonNull()) errType = errObj.get("type").getAsString();
                        if (errObj.has("message") && !errObj.get("message").isJsonNull()) errMsg = errObj.get("message").getAsString();
                    }
                    throw new RuntimeException("Anthropic API Error (" + errType + "): " + errMsg);
                }
                case "message_start" -> {
                    if (json.has("message") && json.get("message").isJsonObject()) {
                        JsonObject msgObj = json.getAsJsonObject("message");
                        if (msgObj.has("usage") && msgObj.get("usage").isJsonObject()) {
                            JsonObject usage = msgObj.getAsJsonObject("usage");
                            st.inputTokens = AiStreamSupport.getIntOrDefault(usage, "input_tokens", 0);
                            st.cacheCreationTokens = AiStreamSupport.getIntOrDefault(usage, "cache_creation_input_tokens", 0);
                            st.cacheReadTokens = AiStreamSupport.getIntOrDefault(usage, "cache_read_input_tokens", 0);
                        }
                    }
                }
                case "content_block_start" -> {
                    int idx = AiStreamSupport.getIntOrDefault(json, "index", 0);
                    if (json.has("content_block") && json.get("content_block").isJsonObject()) {
                        JsonObject cb = json.getAsJsonObject("content_block");
                        String cbType = AiStreamSupport.getNonEmptyString(cb, "type");
                        if (cbType != null) {
                            st.blockTypes.put(idx, cbType);
                            if ("tool_use".equals(cbType)) {
                                AnthropicStreamState.ToolBlockBuilder builder = new AnthropicStreamState.ToolBlockBuilder(idx);
                                String id = AiStreamSupport.getNonEmptyString(cb, "id");
                                String name = AiStreamSupport.getNonEmptyString(cb, "name");
                                builder.id = id != null ? id : ("toolu_" + idx);
                                builder.name = name != null ? name : "";
                                if (cb.has("input") && cb.get("input").isJsonObject() && !cb.getAsJsonObject("input").isEmpty()) {
                                    builder.partialJson.append(cb.getAsJsonObject("input").toString());
                                }
                                st.activeTools.put(idx, builder);
                                JsonObject startObj = new JsonObject();
                                startObj.addProperty("id", builder.id);
                                startObj.addProperty("name", builder.name);
                                startObj.addProperty("index", idx);
                                results.add(new StreamChunk("tool_call_start", AiStreamSupport.GSON.toJson(startObj), null));
                            }
                        }
                    }
                }
                case "content_block_delta" -> {
                    int idx = AiStreamSupport.getIntOrDefault(json, "index", 0);
                    if (json.has("delta") && json.get("delta").isJsonObject()) {
                        JsonObject delta = json.getAsJsonObject("delta");
                        String deltaType = AiStreamSupport.getNonEmptyString(delta, "type");
                        if ("thinking_delta".equals(deltaType)) {
                            String thinking = AiStreamSupport.getNonEmptyString(delta, "thinking");
                            if (thinking != null) {
                                results.add(new StreamChunk("reasoning", thinking, null));
                            }
                        } else if ("signature_delta".equals(deltaType)) {
                            String sig = AiStreamSupport.getNonEmptyString(delta, "signature");
                            if (sig != null) {
                                results.add(new StreamChunk("thinking_signature", sig, null));
                            }
                        } else if ("input_json_delta".equals(deltaType)) {
                            AnthropicStreamState.ToolBlockBuilder builder = st.activeTools.get(idx);
                            if (builder != null && delta.has("partial_json") && delta.get("partial_json").isJsonPrimitive()) {
                                builder.partialJson.append(delta.get("partial_json").getAsString());
                            }
                        } else if ("text_delta".equals(deltaType) || delta.has("text")) {
                            String text = AiStreamSupport.getNonEmptyString(delta, "text");
                            if (text != null) {
                                results.add(new StreamChunk("text", text, null));
                            }
                        }
                    }
                }
                case "content_block_stop" -> {
                    int idx = AiStreamSupport.getIntOrDefault(json, "index", 0);
                    AnthropicStreamState.ToolBlockBuilder builder = st.activeTools.remove(idx);
                    if (builder != null) {
                        JsonObject tc = new JsonObject();
                        tc.addProperty("id", builder.id);
                        tc.addProperty("name", builder.name);
                        String rawArgs = builder.partialJson.toString();
                        String normalizedArgs = rawArgs.isBlank() ? "{}" : rawArgs;
                        tc.addProperty("arguments", normalizedArgs);
                        String parseErr = AiStreamSupport.validateToolArgumentsObject(rawArgs);
                        if (parseErr != null) {
                            tc.addProperty("malformed", true);
                            tc.addProperty("parseError", parseErr);
                        }
                        st.completedToolCalls.add(tc);
                    }
                }
                case "message_delta" -> {
                    flushPendingToolCalls(st, results);
                    if (json.has("usage") && json.get("usage").isJsonObject()) {
                        JsonObject u = json.getAsJsonObject("usage");
                        int promptTokens = st.inputTokens + st.cacheCreationTokens + st.cacheReadTokens;
                        int outTokens = AiStreamSupport.getIntOrDefault(u, "output_tokens", 0);
                        JsonObject usageObj = new JsonObject();
                        usageObj.addProperty("promptTokens", promptTokens);
                        usageObj.addProperty("completionTokens", outTokens);
                        usageObj.addProperty("totalTokens", promptTokens + outTokens);
                        if (st.cacheReadTokens > 0) {
                            usageObj.addProperty("cachedTokens", st.cacheReadTokens);
                        }
                        if (st.cacheCreationTokens > 0) {
                            usageObj.addProperty("cacheCreationTokens", st.cacheCreationTokens);
                        }
                        results.add(new StreamChunk("usage", null, usageObj));
                    }
                }
                case "message_stop" -> {
                    flushPendingToolCalls(st, results);
                    results.add(new StreamChunk("done", null, null));
                }
                default -> {
                    // ping or unknown event safely ignored
                }
            }
        } catch (RuntimeException re) {
            throw re;
        } catch (Exception ignored) {
        }
        return results;
    }

    private static void flushPendingToolCalls(AnthropicStreamState st, List<StreamChunk> results) {
        if (!st.activeTools.isEmpty()) {
            for (AnthropicStreamState.ToolBlockBuilder builder : st.activeTools.values()) {
                JsonObject tc = new JsonObject();
                tc.addProperty("id", builder.id);
                tc.addProperty("name", builder.name);
                String rawArgs = builder.partialJson.toString();
                String normalizedArgs = rawArgs.isBlank() ? "{}" : rawArgs;
                tc.addProperty("arguments", normalizedArgs);
                String parseErr = AiStreamSupport.validateToolArgumentsObject(rawArgs);
                if (parseErr != null) {
                    tc.addProperty("malformed", true);
                    tc.addProperty("parseError", parseErr);
                }
                st.completedToolCalls.add(tc);
            }
            st.activeTools.clear();
        }
        if (!st.flushedTools && !st.completedToolCalls.isEmpty()) {
            st.flushedTools = true;
            JsonArray arr = new JsonArray();
            for (JsonObject tc : st.completedToolCalls) {
                arr.add(tc);
            }
            results.add(new StreamChunk("tool_calls", AiStreamSupport.GSON.toJson(arr), null));
        }
    }
}
