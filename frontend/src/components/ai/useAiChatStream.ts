import { i18n } from '@/i18n'
import type {
  AiChatMessageInput,
  AiTokenUsage,
  AiToolDefinition,
  AiWireToolCall
} from '@/types'
import { aiFetch } from './constants'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  usage?: AiTokenUsage
}

export interface StreamAiChatRequest {
  token: string
  profileId?: string
  provider?: string
  modelName?: string
  temperature?: number
  enableThinking?: boolean
  thinkingBudget?: number
  reasoningEffort?: string
  systemPrompt?: string
  staticSystemPrefix?: string
  dynamicContext?: string
  tools?: AiToolDefinition[]
  toolChoice?: 'auto' | 'none' | 'required' | { type: 'tool'; name: string }
  messages: AiChatMessageInput[]
  idleTimeoutMs?: number
  signal: AbortSignal
  onRefreshedToken?: (token: string) => void
}

export interface StreamAiChatDelta {
  reasoning?: string
  thinkingSignature?: string
  text?: string
  toolCallStart?: { id: string; name: string; index?: number }
  toolCalls?: AiWireToolCall[]
  usage?: AiTokenUsage
  reasoningDurationMs?: number
}

export interface StreamAiChatHandlers {
  onDelta: (delta: StreamAiChatDelta) => void
  onPreflightError?: (message: string, statusCode?: number) => void
  onStreamError?: (message: string) => void
}

export interface StreamAiChatResult {
  preflightFailed: boolean
  statusCode?: number
  cancelled: boolean
  timedOut?: boolean
  hadText: boolean
  hadReasoning: boolean
  thinkingSignature?: string
  toolCalls?: AiWireToolCall[]
  usage?: AiTokenUsage
  reasoningDurationMs?: number
  durationMs: number
  error?: string
}

const DEFAULT_IDLE_TIMEOUT_MS = 35_000

const requestFrame = (cb: () => void): number => {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(() => cb())
  }
  return setTimeout(cb, 16) as unknown as number
}

const cancelFrame = (id: number): void => {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(id)
  } else {
    clearTimeout(id)
  }
}

function normalizeUsage(raw: Record<string, any>): AiTokenUsage {
  const usage: AiTokenUsage = {
    promptTokens: raw.promptTokens ?? raw.prompt_tokens ?? 0,
    completionTokens: raw.completionTokens ?? raw.completion_tokens ?? 0,
    totalTokens: raw.totalTokens ?? raw.total_tokens ?? 0,
    thoughtsTokens: raw.thoughtsTokens ?? raw.thoughts_tokens
  }
  const cached = raw.cachedTokens ?? raw.cached_tokens ?? raw.cache_read_input_tokens
  if (typeof cached === 'number' && Number.isFinite(cached) && cached > 0) {
    usage.cachedTokens = cached
  }
  const cacheCreation = raw.cacheCreationTokens ?? raw.cache_creation_tokens ?? raw.cache_creation_input_tokens
  if (typeof cacheCreation === 'number' && Number.isFinite(cacheCreation) && cacheCreation > 0) {
    usage.cacheCreationTokens = cacheCreation
  }
  return usage
}

function mergeToolCalls(target: AiWireToolCall[], incoming: unknown[]): AiWireToolCall[] {
  const next = [...target]
  const byId = new Map<string, number>()
  next.forEach((tc, idx) => {
    if (tc.id) byId.set(tc.id, idx)
  })

  for (let i = 0; i < incoming.length; i++) {
    const raw = incoming[i] as Record<string, any> | null
    if (!raw || typeof raw !== 'object') continue
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) continue
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `call_${Date.now()}_${next.length}_${i}`
    const argsStr =
      typeof raw.arguments === 'string'
        ? raw.arguments
        : raw.arguments && typeof raw.arguments === 'object'
          ? JSON.stringify(raw.arguments)
          : '{}'
    const normalized: AiWireToolCall = {
      id,
      name,
      arguments: argsStr,
      ...(typeof raw.thoughtSignature === 'string' && raw.thoughtSignature ? { thoughtSignature: raw.thoughtSignature } : {}),
      ...(raw.malformed ? { malformed: true } : {}),
      ...(typeof raw.parseError === 'string' && raw.parseError ? { parseError: raw.parseError } : {})
    }
    const existingIdx = byId.get(id)
    if (existingIdx !== undefined) {
      next[existingIdx] = normalized
    } else {
      byId.set(id, next.length)
      next.push(normalized)
    }
  }
  return next
}

/**
 * Unified rAF-throttled SSE client for OpenAI, Gemini & Anthropic streams.
 * Coalesces high-frequency reasoning/text deltas per animation frame, parses native tool calls,
 * and enforces an idle watchdog reset on every decoded SSE line (including `: heartbeat`).
 */
export async function streamAiChat(
  req: StreamAiChatRequest,
  handlers: StreamAiChatHandlers
): Promise<StreamAiChatResult> {
  const startedAt = Date.now()
  const idleTimeoutMs =
    typeof req.idleTimeoutMs === 'number' && Number.isFinite(req.idleTimeoutMs) && req.idleTimeoutMs > 0
      ? req.idleTimeoutMs
      : DEFAULT_IDLE_TIMEOUT_MS

  let firstReasoningAt: number | null = null
  let reasoningDurationMs: number | undefined
  let finalUsage: AiTokenUsage | undefined
  let finalThinkingSignature = ''
  let finalToolCalls: AiWireToolCall[] = []
  let hadText = false
  let hadReasoning = false
  let streamErrMsg: string | undefined
  let timedOut = false

  let pendingText = ''
  let pendingReasoning = ''
  let pendingThinkingSignature = ''
  let pendingToolCalls: AiWireToolCall[] | undefined
  let pendingUsage: AiTokenUsage | undefined
  let rafId: number | null = null
  let watchdogTimer: ReturnType<typeof setInterval> | null = null

  const flushPending = () => {
    if (rafId !== null) {
      cancelFrame(rafId)
      rafId = null
    }
    if (
      !pendingText &&
      !pendingReasoning &&
      !pendingThinkingSignature &&
      !pendingToolCalls &&
      !pendingUsage &&
      reasoningDurationMs === undefined
    ) {
      return
    }
    const delta: StreamAiChatDelta = {}
    if (pendingReasoning) {
      delta.reasoning = pendingReasoning
      pendingReasoning = ''
    }
    if (pendingThinkingSignature) {
      delta.thinkingSignature = pendingThinkingSignature
      pendingThinkingSignature = ''
    }
    if (pendingText) {
      delta.text = pendingText
      pendingText = ''
    }
    if (pendingToolCalls) {
      delta.toolCalls = pendingToolCalls
      pendingToolCalls = undefined
    }
    if (pendingUsage) {
      delta.usage = pendingUsage
      pendingUsage = undefined
    }
    if (reasoningDurationMs !== undefined) {
      delta.reasoningDurationMs = reasoningDurationMs
    }
    handlers.onDelta(delta)
  }

  const scheduleFlush = () => {
    if (rafId === null) {
      rafId = requestFrame(() => {
        rafId = null
        flushPending()
      })
    }
  }

  const finalizeReasoningTimer = () => {
    if (firstReasoningAt !== null && reasoningDurationMs === undefined) {
      reasoningDurationMs = Math.max(100, Date.now() - firstReasoningAt)
    }
  }

  try {
    const requestPayload: Record<string, unknown> = {
      profileId: req.profileId || undefined,
      provider: req.provider || undefined,
      modelName: req.modelName || undefined,
      temperature: req.temperature,
      enableThinking: req.enableThinking,
      thinkingBudget: req.thinkingBudget,
      reasoningEffort: req.reasoningEffort || undefined,
      messages: req.messages
    }
    if (req.staticSystemPrefix !== undefined) {
      requestPayload.staticSystemPrefix = req.staticSystemPrefix
    }
    if (req.dynamicContext !== undefined) {
      requestPayload.dynamicContext = req.dynamicContext
    }
    if (req.systemPrompt !== undefined) {
      requestPayload.systemPrompt = req.systemPrompt
    }
    if (req.tools && req.tools.length > 0) {
      requestPayload.tools = req.tools
      if (req.toolChoice !== undefined) {
        requestPayload.toolChoice = req.toolChoice
      }
    } else if (req.toolChoice !== undefined) {
      requestPayload.toolChoice = req.toolChoice
    }

    const res = await aiFetch('/api/ai/chat/stream', {
      method: 'POST',
      token: req.token,
      onRefreshedToken: req.onRefreshedToken,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify(requestPayload),
      signal: req.signal
    })

    const contentType = res.headers.get('content-type') || ''
    if (!res.ok || !contentType.includes('text/event-stream')) {
      let errMsg = i18n.global.t('ai.err_connect_failed')
      const rawText = await res.text().catch(() => '')
      if (rawText.trim()) {
        try {
          const errJson = JSON.parse(rawText)
          errMsg = errJson.error || errJson.message || rawText.trim()
        } catch {
          errMsg = rawText.trim()
        }
      } else {
        errMsg = `HTTP ${res.status}`
      }
      handlers.onPreflightError?.(errMsg, res.status)
      return {
        preflightFailed: true,
        statusCode: res.status,
        cancelled: false,
        hadText: false,
        hadReasoning: false,
        durationMs: Date.now() - startedAt,
        error: errMsg
      }
    }

    if (!res.body) {
      throw new Error('ReadableStream not supported on this response')
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let lineBuffer = ''
    let seenDone = false
    let lastActivityAt = Date.now()

    const handleDataLine = (rawLine: string) => {
      lastActivityAt = Date.now()
      const trimmed = rawLine.trim()
      if (!trimmed || trimmed.startsWith(':')) return
      if (!trimmed.startsWith('data:')) return
      const dataStr = trimmed.substring(5).trim()
      if (dataStr === '[DONE]') {
        seenDone = true
        return
      }
      try {
        const parsed = JSON.parse(dataStr)
        if (parsed.error) {
          streamErrMsg = String(parsed.error)
          flushPending()
          handlers.onStreamError?.(streamErrMsg)
          return
        }
        if (typeof parsed.reasoning === 'string' && parsed.reasoning.length > 0) {
          hadReasoning = true
          if (firstReasoningAt === null) firstReasoningAt = Date.now()
          pendingReasoning += parsed.reasoning
          scheduleFlush()
        }
        if (typeof parsed.thinkingSignature === 'string' && parsed.thinkingSignature.length > 0) {
          finalThinkingSignature += parsed.thinkingSignature
          pendingThinkingSignature += parsed.thinkingSignature
          scheduleFlush()
        }
        if (typeof parsed.text === 'string' && parsed.text.length > 0) {
          hadText = true
          finalizeReasoningTimer()
          pendingText += parsed.text
          scheduleFlush()
        }
        if (parsed.tool_call_start && typeof parsed.tool_call_start === 'object') {
          const id = typeof parsed.tool_call_start.id === 'string' ? parsed.tool_call_start.id : ''
          const name = typeof parsed.tool_call_start.name === 'string' ? parsed.tool_call_start.name : ''
          const index = typeof parsed.tool_call_start.index === 'number' ? parsed.tool_call_start.index : undefined
          if (name) {
            flushPending()
            handlers.onDelta({ toolCallStart: { id, name, ...(index !== undefined ? { index } : {}) } })
          }
        }
        if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0) {
          finalizeReasoningTimer()
          finalToolCalls = mergeToolCalls(finalToolCalls, parsed.tool_calls)
          pendingToolCalls = [...finalToolCalls]
          scheduleFlush()
        }
        if (parsed.usage && typeof parsed.usage === 'object') {
          finalUsage = normalizeUsage(parsed.usage)
          pendingUsage = finalUsage
          scheduleFlush()
        }
      } catch {
        // Ignore malformed SSE JSON fragment
      }
    }

    const checkIntervalMs = Math.min(1000, Math.max(25, Math.floor(idleTimeoutMs / 4)))
    watchdogTimer = setInterval(() => {
      if (seenDone || timedOut || req.signal.aborted) return
      if (Date.now() - lastActivityAt > idleTimeoutMs) {
        timedOut = true
        if (watchdogTimer !== null) {
          clearInterval(watchdogTimer)
          watchdogTimer = null
        }
        streamErrMsg = i18n.global.t('ai.err_stream_timeout')
        flushPending()
        handlers.onStreamError?.(streamErrMsg)
        void reader.cancel().catch(() => {})
      }
    }, checkIntervalMs)

    while (!seenDone && !timedOut) {
      const { done, value } = await reader.read()
      if (timedOut) break
      if (done) {
        const tail = decoder.decode()
        if (tail) lineBuffer += tail
        break
      }
      lineBuffer += decoder.decode(value, { stream: true })
      const lines = lineBuffer.split('\n')
      lineBuffer = lines.pop() || ''
      for (const line of lines) {
        handleDataLine(line)
        if (seenDone || timedOut) break
      }
    }

    if (!timedOut && lineBuffer.trim()) {
      handleDataLine(lineBuffer)
    }

    finalizeReasoningTimer()
    flushPending()

    return {
      preflightFailed: false,
      cancelled: false,
      ...(timedOut ? { timedOut: true } : {}),
      hadText,
      hadReasoning,
      ...(finalThinkingSignature ? { thinkingSignature: finalThinkingSignature } : {}),
      ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
      usage: finalUsage,
      reasoningDurationMs,
      durationMs: Date.now() - startedAt,
      error: streamErrMsg
    }
  } catch (err: any) {
    finalizeReasoningTimer()
    flushPending()
    if (timedOut) {
      return {
        preflightFailed: false,
        cancelled: false,
        timedOut: true,
        hadText,
        hadReasoning,
        ...(finalThinkingSignature ? { thinkingSignature: finalThinkingSignature } : {}),
        ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
        usage: finalUsage,
        reasoningDurationMs,
        durationMs: Date.now() - startedAt,
        error: streamErrMsg || i18n.global.t('ai.err_stream_timeout')
      }
    }
    if (err?.name === 'AbortError' || req.signal.aborted) {
      return {
        preflightFailed: false,
        cancelled: true,
        hadText,
        hadReasoning,
        ...(finalThinkingSignature ? { thinkingSignature: finalThinkingSignature } : {}),
        ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
        usage: finalUsage,
        reasoningDurationMs,
        durationMs: Date.now() - startedAt
      }
    }
    const msg = err?.message || String(err)
    handlers.onStreamError?.(msg)
    return {
      preflightFailed: false,
      cancelled: false,
      hadText,
      hadReasoning,
      ...(finalThinkingSignature ? { thinkingSignature: finalThinkingSignature } : {}),
      ...(finalToolCalls.length > 0 ? { toolCalls: finalToolCalls } : {}),
      usage: finalUsage,
      reasoningDurationMs,
      durationMs: Date.now() - startedAt,
      error: msg
    }
  } finally {
    if (watchdogTimer !== null) {
      clearInterval(watchdogTimer)
      watchdogTimer = null
    }
  }
}
