package com.bear27570.app.util;

import com.bear27570.app.model.AiProviderProfile;
import com.bear27570.app.model.AiSettings;
import com.bear27570.app.util.ai.AiProxyResolver;
import com.bear27570.app.util.ai.AiStreamSupport;
import com.bear27570.app.util.ai.AnthropicProtocolAdapter;
import com.bear27570.app.util.ai.GeminiProtocolAdapter;
import com.bear27570.app.util.ai.OpenAiProtocolAdapter;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.Proxy;
import java.net.ProxySelector;
import java.net.http.HttpClient;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * Facade delegating proxy resolution, multi-protocol streaming, and endpoint normalization
 * to cohesive protocol adapters in {@code com.bear27570.app.util.ai}.
 */
public class AiClient {

    public record StreamChunk(String kind, String text, JsonObject usage) {}

    public record ThinkingOptions(Boolean enableThinking, Integer thinkingBudget, String reasoningEffort) {}

    public record ChatResult(
            String reply,
            String reasoning,
            String thinkingSignature,
            JsonObject usage,
            List<JsonObject> toolCalls
    ) {}

    // ==================== Proxy Resolution & Bypass ====================

    public static boolean isLoopbackUrl(String targetUrl) {
        return AiProxyResolver.isLoopbackUrl(targetUrl);
    }

    public static Proxy resolveEffectiveProxy(String customHost, Integer customPort) {
        return AiProxyResolver.resolveEffectiveProxy(customHost, customPort, null);
    }

    public static Proxy resolveEffectiveProxy(String customHost, Integer customPort, String targetUrl) {
        return AiProxyResolver.resolveEffectiveProxy(customHost, customPort, targetUrl);
    }

    public static ProxySelector resolveEffectiveProxySelector(String customHost, Integer customPort, String targetUrl) {
        return AiProxyResolver.resolveEffectiveProxySelector(customHost, customPort, targetUrl);
    }

    public static HttpClient buildHttpClient(String proxyHost, Integer proxyPort, String targetUrl) {
        return AiProxyResolver.buildHttpClient(proxyHost, proxyPort, targetUrl);
    }

    // ==================== Legacy Entry Points ====================

    public static String chat(AiSettings settings, String systemPrompt, List<Map<String, String>> messages) throws Exception {
        AiProviderProfile profile = AiProviderProfile.fromLegacy(settings);
        profile.setEnableThinking(false);
        return chat(profile, systemPrompt, messages, null, null);
    }

    public static void chatStream(AiSettings settings, String systemPrompt, List<Map<String, String>> messages, Consumer<String> chunkConsumer, AtomicBoolean isCancelled) throws Exception {
        AiProviderProfile profile = AiProviderProfile.fromLegacy(settings);
        profile.setEnableThinking(false);
        chatStream(profile, systemPrompt, messages, null, null, chunk -> {
            if (("text".equals(chunk.kind()) || "reasoning".equals(chunk.kind())) && chunk.text() != null && !chunk.text().isEmpty()) {
                chunkConsumer.accept(chunk.text());
            }
        }, isCancelled);
    }

    // ==================== Unified Three-Protocol Entry Points ====================

    public static String chat(AiProviderProfile profile, String systemPrompt, List<Map<String, String>> messages) throws Exception {
        return chat(profile, systemPrompt, messages, null, null);
    }

    public static String chat(AiProviderProfile profile, String systemPrompt, List<Map<String, String>> messages, Double temperatureOverride, String modelOverride) throws Exception {
        return chat(profile, systemPrompt, messages, temperatureOverride, modelOverride, null);
    }

    public static String chat(
            AiProviderProfile profile,
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperatureOverride,
            String modelOverride,
            ThinkingOptions thinkingOverride
    ) throws Exception {
        return chatWithMeta(profile, systemPrompt, messages, temperatureOverride, modelOverride, thinkingOverride).reply();
    }

    public static ChatResult chatWithMeta(
            AiProviderProfile profile,
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperatureOverride,
            String modelOverride,
            ThinkingOptions thinkingOverride
    ) throws Exception {
        return chatWithMeta(
                profile, systemPrompt, null, null, toRichMessages(messages),
                temperatureOverride, modelOverride, thinkingOverride, null, null
        );
    }

    public static ChatResult chatWithMeta(
            AiProviderProfile profile,
            String systemPrompt,
            String staticSystemPrefix,
            String dynamicContext,
            List<Map<String, Object>> messages,
            Double temperatureOverride,
            String modelOverride,
            ThinkingOptions thinkingOverride,
            List<JsonObject> tools,
            JsonElement toolChoice
    ) throws Exception {
        StringBuilder answer = new StringBuilder();
        StringBuilder reasoning = new StringBuilder();
        StringBuilder signature = new StringBuilder();
        AtomicReference<JsonObject> lastUsage = new AtomicReference<>();
        List<JsonObject> collectedTools = new ArrayList<>();

        chatStream(
                profile, systemPrompt, staticSystemPrefix, dynamicContext, messages,
                temperatureOverride, modelOverride, thinkingOverride, tools, toolChoice,
                chunk -> {
                    if (chunk == null) return;
                    switch (chunk.kind()) {
                        case "text" -> {
                            if (chunk.text() != null) answer.append(chunk.text());
                        }
                        case "reasoning" -> {
                            if (chunk.text() != null) reasoning.append(chunk.text());
                        }
                        case "thinking_signature" -> {
                            if (chunk.text() != null) signature.append(chunk.text());
                        }
                        case "usage" -> {
                            if (chunk.usage() != null) lastUsage.set(chunk.usage());
                        }
                        case "tool_calls" -> {
                            if (chunk.text() != null && !chunk.text().isBlank()) {
                                try {
                                    JsonElement el = JsonParser.parseString(chunk.text());
                                    if (el.isJsonArray()) {
                                        for (JsonElement tc : el.getAsJsonArray()) {
                                            if (tc.isJsonObject()) {
                                                collectedTools.add(tc.getAsJsonObject());
                                            }
                                        }
                                    }
                                } catch (Exception ignored) {}
                            }
                        }
                    }
                },
                null
        );

        String finalReply = answer.length() > 0
                ? answer.toString()
                : (collectedTools.isEmpty() ? "[No Content Returned]" : "");
        String finalReasoning = reasoning.length() > 0 ? reasoning.toString() : null;
        String finalSignature = signature.length() > 0 ? signature.toString() : null;
        return new ChatResult(
                finalReply,
                finalReasoning,
                finalSignature,
                lastUsage.get(),
                collectedTools.isEmpty() ? null : List.copyOf(collectedTools)
        );
    }

    public static void chatStream(
            AiProviderProfile profile,
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperatureOverride,
            String modelOverride,
            Consumer<StreamChunk> chunkConsumer,
            AtomicBoolean isCancelled
    ) throws Exception {
        chatStream(profile, systemPrompt, messages, temperatureOverride, modelOverride, null, chunkConsumer, isCancelled);
    }

    public static void chatStream(
            AiProviderProfile profile,
            String systemPrompt,
            List<Map<String, String>> messages,
            Double temperatureOverride,
            String modelOverride,
            ThinkingOptions thinkingOverride,
            Consumer<StreamChunk> chunkConsumer,
            AtomicBoolean isCancelled
    ) throws Exception {
        chatStream(
                profile, systemPrompt, null, null, toRichMessages(messages),
                temperatureOverride, modelOverride, thinkingOverride, null, null, chunkConsumer,
                isCancelled != null ? new AiStreamSupport.StreamCancelHandle(isCancelled) : null
        );
    }

    public static void chatStream(
            AiProviderProfile profile,
            String systemPrompt,
            String staticSystemPrefix,
            String dynamicContext,
            List<Map<String, Object>> messages,
            Double temperatureOverride,
            String modelOverride,
            ThinkingOptions thinkingOverride,
            List<JsonObject> tools,
            JsonElement toolChoice,
            Consumer<StreamChunk> chunkConsumer,
            AiStreamSupport.StreamCancelHandle cancelHandle
    ) throws Exception {
        if (profile == null) {
            throw new IllegalArgumentException("AI profile cannot be null");
        }
        String protocol = profile.getProtocol() != null ? profile.getProtocol().trim().toUpperCase(Locale.ROOT) : "OPENAI";
        String rawKey = AESUtil.decrypt(profile.getApiKeyEncrypted());
        rawKey = rawKey == null ? "" : rawKey.trim();
        String effectiveModel = (modelOverride != null && !modelOverride.isBlank()) ? modelOverride.trim() : profile.getModelName();
        Double effectiveTemp = temperatureOverride != null ? temperatureOverride : profile.getTemperature();
        List<Map<String, Object>> compactedMessages = AiStreamSupport.compactContextMessages(messages, profile.getMaxContextMsgs());

        boolean effectiveEnableThinking = thinkingOverride != null && thinkingOverride.enableThinking() != null
                ? thinkingOverride.enableThinking()
                : profile.getEnableThinking();
        Integer effectiveThinkingBudget;
        if (thinkingOverride != null && thinkingOverride.thinkingBudget() != null) {
            effectiveThinkingBudget = Math.max(0, thinkingOverride.thinkingBudget());
        } else if (!effectiveEnableThinking) {
            effectiveThinkingBudget = 0;
        } else {
            effectiveThinkingBudget = profile.getThinkingBudget();
        }
        Boolean openAiThinkingOverride = thinkingOverride != null ? thinkingOverride.enableThinking() : null;
        String effectiveReasoningEffort = thinkingOverride != null ? thinkingOverride.reasoningEffort() : null;

        String joinedSystemPrompt = joinSystemPrompt(systemPrompt, staticSystemPrefix, dynamicContext);

        switch (protocol) {
            case "OPENAI" -> {
                String ep = OpenAiProtocolAdapter.resolveChatEndpoint(profile.getBaseUrl());
                if (!com.bear27570.app.routes.ai.AiUrlGuard.isSafeUrl(ep)) {
                    throw new IllegalArgumentException("Forbidden baseUrl: SSRF protection blocked access");
                }
                OpenAiProtocolAdapter.streamChatWithTools(
                        profile, rawKey, effectiveModel, effectiveTemp, joinedSystemPrompt, compactedMessages,
                        openAiThinkingOverride, effectiveReasoningEffort, tools, toolChoice, chunkConsumer, cancelHandle);
            }
            case "GEMINI" -> {
                String ep = GeminiProtocolAdapter.resolveGenerateEndpoint(profile.getBaseUrl(), effectiveModel, true);
                if (!com.bear27570.app.routes.ai.AiUrlGuard.isSafeUrl(ep)) {
                    throw new IllegalArgumentException("Forbidden baseUrl: SSRF protection blocked access");
                }
                GeminiProtocolAdapter.streamChatWithTools(
                        profile, rawKey, effectiveModel, effectiveTemp, joinedSystemPrompt, compactedMessages,
                        effectiveEnableThinking, effectiveThinkingBudget, effectiveReasoningEffort,
                        tools, toolChoice, chunkConsumer, cancelHandle);
            }
            case "ANTHROPIC" -> {
                String ep = AnthropicProtocolAdapter.resolveMessagesEndpoint(profile.getBaseUrl());
                if (!com.bear27570.app.routes.ai.AiUrlGuard.isSafeUrl(ep)) {
                    throw new IllegalArgumentException("Forbidden baseUrl: SSRF protection blocked access");
                }
                AnthropicProtocolAdapter.streamChatWithTools(
                        profile, rawKey, effectiveModel, effectiveTemp, systemPrompt,
                        staticSystemPrefix, dynamicContext, compactedMessages,
                        effectiveEnableThinking, effectiveThinkingBudget, tools, toolChoice, chunkConsumer, cancelHandle);
            }
            default -> throw new IllegalArgumentException("Unsupported AI protocol: " + protocol);
        }
    }

    private static String joinSystemPrompt(String systemPrompt, String staticSystemPrefix, String dynamicContext) {
        boolean hasPrefix = staticSystemPrefix != null && !staticSystemPrefix.trim().isEmpty();
        boolean hasDynamic = dynamicContext != null && !dynamicContext.trim().isEmpty();
        if (hasPrefix) {
            return hasDynamic ? (staticSystemPrefix.trim() + "\n\n" + dynamicContext.trim()) : staticSystemPrefix.trim();
        }
        return systemPrompt;
    }

    private static List<Map<String, Object>> toRichMessages(List<Map<String, String>> messages) {
        if (messages == null || messages.isEmpty()) return List.of();
        List<Map<String, Object>> rich = new ArrayList<>(messages.size());
        for (Map<String, String> m : messages) {
            if (m == null) continue;
            Map<String, Object> copy = new LinkedHashMap<>();
            copy.put("role", m.get("role"));
            copy.put("content", m.get("content"));
            rich.add(copy);
        }
        return rich;
    }

    // ==================== Protocol Resolvers & Parsers ====================

    public static boolean isReasoningOnlyTemperatureModel(String modelName) {
        return OpenAiProtocolAdapter.isReasoningOnlyTemperatureModel(modelName);
    }

    public static String resolveOpenAiChatEndpoint(String baseUrl) {
        return OpenAiProtocolAdapter.resolveChatEndpoint(baseUrl);
    }

    public static String resolveOpenAiModelsEndpoint(String baseUrl) {
        return OpenAiProtocolAdapter.resolveModelsEndpoint(baseUrl);
    }

    public static List<StreamChunk> parseOpenAiSseChunk(String line) {
        return OpenAiProtocolAdapter.parseSseChunk(line);
    }

    public static String resolveGeminiBaseUrl(String baseUrl) {
        return GeminiProtocolAdapter.resolveBaseUrl(baseUrl);
    }

    public static String resolveGeminiGenerateEndpoint(String baseUrl, String modelName, boolean stream) {
        return GeminiProtocolAdapter.resolveGenerateEndpoint(baseUrl, modelName, stream);
    }

    public static String resolveGeminiModelsEndpoint(String baseUrl) {
        return GeminiProtocolAdapter.resolveModelsEndpoint(baseUrl);
    }

    public static List<StreamChunk> parseGeminiSseChunk(String line, AtomicBoolean emittedAnyText) {
        return GeminiProtocolAdapter.parseSseChunk(line, emittedAnyText);
    }

    public static List<Map<String, String>> normalizeGeminiMessages(List<Map<String, String>> messages) {
        return GeminiProtocolAdapter.normalizeMessages(messages);
    }

    public static String resolveAnthropicMessagesEndpoint(String baseUrl) {
        return AnthropicProtocolAdapter.resolveMessagesEndpoint(baseUrl);
    }

    public static String resolveAnthropicModelsEndpoint(String baseUrl) {
        return AnthropicProtocolAdapter.resolveModelsEndpoint(baseUrl);
    }

    public static List<Map<String, String>> normalizeAnthropicMessages(List<Map<String, String>> messages) {
        return AnthropicProtocolAdapter.normalizeMessages(messages);
    }

    public static List<StreamChunk> parseAnthropicSseEvent(String currentEvent, String dataStr, AtomicInteger cachedInputTokens) {
        return AnthropicProtocolAdapter.parseSseEvent(currentEvent, dataStr, cachedInputTokens);
    }

    public static List<String> parseModelsResponse(String protocol, String responseBody) {
        return GeminiProtocolAdapter.parseModelsResponse(protocol, responseBody);
    }

    public static String parseOpenAiSseLine(String line) {
        return OpenAiProtocolAdapter.parseLegacySseLine(line);
    }

    public static String parseGeminiSseLine(String line) {
        return GeminiProtocolAdapter.parseLegacySseLine(line);
    }
}
