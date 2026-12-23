package com.bear27570.app.util.ai;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.InputStream;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Shared HTTP cancellation, transient backoff, tool-JSON helpers, and context-window compaction
 * across AI protocol adapters.
 */
public final class AiStreamSupport {
    public static final Gson GSON = new Gson();
    public static final String DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
    public static final int MAX_TRANSIENT_RETRIES = 3;
    private static final int MAX_SUMMARY_CHARS = 2400;

    private AiStreamSupport() {}

    /**
     * Thread-safe cancellation handle that cancels both pending async HTTP futures
     * and active blocking stream reads immediately upon client disconnect or timeout.
     */
    public static final class StreamCancelHandle {
        private final AtomicBoolean cancelled;
        private volatile CompletableFuture<?> activeFuture;
        private volatile AutoCloseable activeStream;

        public StreamCancelHandle() {
            this(new AtomicBoolean(false));
        }

        public StreamCancelHandle(AtomicBoolean sharedFlag) {
            this.cancelled = sharedFlag != null ? sharedFlag : new AtomicBoolean(false);
        }

        public boolean isCancelled() {
            return cancelled.get();
        }

        public AtomicBoolean asAtomicBoolean() {
            return cancelled;
        }

        public void registerFuture(CompletableFuture<?> future) {
            this.activeFuture = future;
            if (cancelled.get() && future != null) {
                future.cancel(true);
            }
        }

        public void registerStream(AutoCloseable stream) {
            this.activeStream = stream;
            if (cancelled.get() && stream != null) {
                closeQuietly(stream);
            }
        }

        public void clearStream(AutoCloseable stream) {
            if (this.activeStream == stream) {
                this.activeStream = null;
            }
        }

        public void cancel() {
            cancelled.set(true);
            CompletableFuture<?> f = this.activeFuture;
            if (f != null) {
                f.cancel(true);
            }
            AutoCloseable s = this.activeStream;
            if (s != null) {
                closeQuietly(s);
            }
        }

        private static void closeQuietly(AutoCloseable closeable) {
            try {
                closeable.close();
            } catch (Exception ignored) {
            }
        }
    }

    public static List<Map<String, String>> trimContextMessages(List<Map<String, String>> messages, Integer maxContextMsgs) {
        if (messages == null || messages.isEmpty()) {
            return Collections.emptyList();
        }
        if (maxContextMsgs != null && maxContextMsgs > 0 && messages.size() > maxContextMsgs) {
            return new ArrayList<>(messages.subList(messages.size() - maxContextMsgs, messages.size()));
        }
        return messages;
    }

    /**
     * Compacts overflow older conversation turns into a leading {@code [Earlier Conversation Summary]}
     * message while keeping recent messages aligned on valid tool-call turn boundaries (never leaving
     * an orphan {@code role: "tool"} message without its preceding {@code assistant} {@code toolCalls}).
     */
    public static List<Map<String, Object>> compactContextMessages(List<Map<String, Object>> messages, Integer maxContextMsgs) {
        if (messages == null || messages.isEmpty()) {
            return Collections.emptyList();
        }
        if (maxContextMsgs == null || maxContextMsgs <= 0 || messages.size() <= maxContextMsgs) {
            return new ArrayList<>(messages);
        }

        int keepTarget = Math.max(1, maxContextMsgs - 1);
        int splitIdx = Math.max(0, messages.size() - keepTarget);

        // Never start the kept recent window on a `tool` result message without its owning assistant tool_calls turn.
        while (splitIdx > 0 && "tool".equalsIgnoreCase(asRole(messages.get(splitIdx)))) {
            splitIdx--;
        }
        if (splitIdx <= 0) {
            return new ArrayList<>(messages);
        }

        List<Map<String, Object>> older = messages.subList(0, splitIdx);
        List<Map<String, Object>> recent = messages.subList(splitIdx, messages.size());

        StringBuilder summary = new StringBuilder("[Earlier Conversation Summary]\n");
        for (Map<String, Object> msg : older) {
            if (msg == null) continue;
            String role = asRole(msg);
            Object rawContent = msg.get("content");
            String text = rawContent != null ? String.valueOf(rawContent).replaceAll("\\s+", " ").trim() : "";
            String linePrefix = switch (role.toLowerCase(Locale.ROOT)) {
                case "assistant", "model" -> "Assistant: ";
                case "tool" -> {
                    Object toolName = msg.get("toolName");
                    yield "Tool(" + (toolName != null ? toolName : "result") + "): ";
                }
                case "system" -> "System: ";
                default -> "User: ";
            };
            StringBuilder line = new StringBuilder(linePrefix);
            if (!text.isEmpty()) {
                line.append(text.length() > 180 ? text.substring(0, 180) + "..." : text);
            } else if (msg.get("toolCalls") instanceof List<?> calls && !calls.isEmpty()) {
                line.append("[called ").append(calls.size()).append(" tool(s)]");
            } else {
                continue;
            }
            if (summary.length() + line.length() + 1 > MAX_SUMMARY_CHARS) {
                summary.append("...");
                break;
            }
            summary.append(line).append('\n');
        }

        Map<String, Object> summaryMsg = new LinkedHashMap<>();
        summaryMsg.put("role", "system");
        summaryMsg.put("content", summary.toString().trim());

        List<Map<String, Object>> compacted = new ArrayList<>(1 + recent.size());
        compacted.add(summaryMsg);
        compacted.addAll(recent);
        return compacted;
    }

    private static String asRole(Map<String, Object> msg) {
        if (msg == null) return "user";
        Object r = msg.get("role");
        return r != null ? String.valueOf(r).trim() : "user";
    }

    public static String getNonEmptyString(JsonObject obj, String field) {
        if (obj == null || !obj.has(field) || obj.get(field).isJsonNull()) {
            return null;
        }
        JsonElement el = obj.get(field);
        if (!el.isJsonPrimitive()) {
            return null;
        }
        String val = el.getAsString();
        return val.isEmpty() ? null : val;
    }

    public static int getIntOrDefault(JsonObject obj, String field, int defaultVal) {
        if (obj == null || !obj.has(field) || obj.get(field).isJsonNull()) {
            return defaultVal;
        }
        try {
            return obj.get(field).getAsInt();
        } catch (Exception e) {
            return defaultVal;
        }
    }

    public static boolean isTransientRetryStatus(int statusCode) {
        return statusCode == 429 || statusCode == 500 || statusCode == 502 || statusCode == 503 || statusCode == 529;
    }

    public static long computeRetryDelayMs(HttpResponse<?> response, int transientRetryIndex) {
        if (response != null) {
            Optional<String> retryAfter = response.headers().firstValue("Retry-After");
            if (retryAfter.isPresent()) {
                try {
                    long seconds = Long.parseLong(retryAfter.get().trim());
                    return Math.max(200L, Math.min(10_000L, seconds * 1000L));
                } catch (NumberFormatException ignored) {
                }
            }
        }
        long base = 500L * (1L << Math.min(Math.max(0, transientRetryIndex), 4));
        int jitter = ThreadLocalRandom.current().nextInt(251);
        return Math.min(10_000L, base + jitter);
    }

    public static boolean sleepWithCancellation(long delayMs, AtomicBoolean isCancelled) {
        return sleepWithCancellation(delayMs, isCancelled != null ? new StreamCancelHandle(isCancelled) : null);
    }

    public static boolean sleepWithCancellation(long delayMs, StreamCancelHandle cancelHandle) {
        if (delayMs <= 0) {
            return cancelHandle == null || !cancelHandle.isCancelled();
        }
        long remaining = delayMs;
        while (remaining > 0) {
            if (cancelHandle != null && cancelHandle.isCancelled()) {
                return false;
            }
            long step = Math.min(50L, remaining);
            try {
                Thread.sleep(step);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                return false;
            }
            remaining -= step;
        }
        return cancelHandle == null || !cancelHandle.isCancelled();
    }

    public static HttpResponse<InputStream> awaitResponseWithCancellation(
            CompletableFuture<HttpResponse<InputStream>> future,
            AtomicBoolean isCancelled
    ) throws Exception {
        return awaitResponseWithCancellation(future, isCancelled != null ? new StreamCancelHandle(isCancelled) : null);
    }

    public static HttpResponse<InputStream> awaitResponseWithCancellation(
            CompletableFuture<HttpResponse<InputStream>> future,
            StreamCancelHandle cancelHandle
    ) throws Exception {
        if (cancelHandle != null) {
            cancelHandle.registerFuture(future);
        }
        try {
            while (!future.isDone()) {
                if (cancelHandle != null && cancelHandle.isCancelled()) {
                    future.cancel(true);
                    return null;
                }
                try {
                    return future.get(250, TimeUnit.MILLISECONDS);
                } catch (TimeoutException te) {
                    // poll cancellation flag periodically
                }
            }
            return future.get();
        } catch (Exception e) {
            if (cancelHandle != null && cancelHandle.isCancelled()) {
                future.cancel(true);
                return null;
            }
            throw e;
        }
    }

    public static String validateToolArgumentsObject(String rawArgs) {
        if (rawArgs == null || rawArgs.isBlank()) {
            return null;
        }
        try {
            JsonElement parsed = JsonParser.parseString(rawArgs);
            if (!parsed.isJsonObject()) {
                return "Tool arguments must be a JSON object";
            }
            return null;
        } catch (Exception e) {
            return e.getMessage() != null ? e.getMessage() : "Invalid JSON";
        }
    }

    public static JsonObject parseToolArgumentsOrWrapRaw(String rawArgs) {
        if (rawArgs == null || rawArgs.isBlank()) {
            return new JsonObject();
        }
        try {
            JsonElement parsed = JsonParser.parseString(rawArgs);
            if (parsed.isJsonObject()) {
                return parsed.getAsJsonObject();
            }
        } catch (Exception ignored) {
        }
        JsonObject wrapped = new JsonObject();
        wrapped.addProperty("_raw", rawArgs);
        return wrapped;
    }
}
