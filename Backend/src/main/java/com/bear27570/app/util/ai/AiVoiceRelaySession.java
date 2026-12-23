package com.bear27570.app.util.ai;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

/**
 * Bidirectional realtime voice relay session bridging client browser/JCEF WebSockets
 * to upstream native-audio AI WebSocket endpoints (Gemini Live, OpenAI Realtime).
 * <p>
 * Implementations are expected to serialize outbound upstream writes internally so
 * concurrent audio frames, control signals, and mid-session context updates remain thread-safe.
 */
public interface AiVoiceRelaySession {

    /**
     * Callback sink for normalized downstream events emitted by an upstream voice session.
     */
    interface RelayEventListener {
        /** Emits a normalized JSON event frame (e.g. ready, audio, transcript, status, usage, session_resumption). */
        void onEvent(JsonObject event);

        /** Reports a protocol, validation, or upstream transport error to the client. */
        void onError(String code, String message);

        /** Invoked once the upstream WebSocket connection closes cleanly or abnormally. */
        void onClosed(int statusCode, String reason);
    }

    /** Opens the upstream WebSocket connection and initiates the provider handshake. */
    void connect();

    /** Streams a Base64-encoded mono PCM16 audio chunk to the upstream model. */
    void sendAudio(String base64Pcm);

    /** Signals end of user speech (Hybrid VAD / Push-to-Talk turn completion). */
    void sendAudioEnd(boolean commit);

    /** Sends an in-call text message without tearing down the audio stream. */
    void sendText(String text);

    /**
     * Dynamically updates the session's system instructions mid-call without reconnecting.
     * Providers/models without live context-update support may safely treat this as a no-op.
     */
    default void updateContext(String systemPrompt) {}

    /** Interrupts active model generation/playback (barge-in). */
    void interrupt();

    /** Forwards a tool execution result back to the upstream realtime session. */
    default void sendToolResult(String callId, String name, JsonElement result) {}

    /** Closes the upstream WebSocket session and releases transport executors idempotently. */
    void close();
}
