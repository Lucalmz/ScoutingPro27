import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { useUserStore } from '@/stores/user'
import { useToastStore } from '@/stores/toast'
import { i18n } from '@/i18n'
import type {
  AiAssistantMode,
  AiChatMessage,
  AiChatMessageInput,
  AiChatThread,
  AiContextFocusMatch,
  AiPendingToolConfirmation,
  AiPendingToolConfirmationAction,
  AiProviderProfile,
  AiThinkingMode,
  AiTokenUsage,
  AiTurboActionResult,
  AiUndoEntry,
  AiWireToolCall,
  MatchScheduleItem
} from '@/types'
import { DEFAULT_THREAD_TITLES, THINKING_MODE_CONFIG } from '@/components/ai/constants'
import { DEFAULT_PRESET } from '@/components/ai/presets'
import { buildMatchBriefPrompt, buildStaticSystemPrefix, buildTeamAnalysisPrompt } from '@/components/ai/personas'
import { compactConversationHistory, resolvePromptContextBudgets } from '@/components/ai/contextBuilder'
import { streamAiChat } from '@/components/ai/useAiChatStream'
import {
  classifyToolBatch,
  executeAtomicToolBatch,
  executeReadTool,
  getToolCatalogEntry,
  getToolsForMode,
  resolveIsHostForEvent,
  rollbackUndoSnapshot,
  summarizeToolAction,
  type BatchToolCallInput
} from '@/components/ai/turboAgent'
import { normalizeContextConfig, type createAiThreadsModule } from './aiThreads'

export const MAX_REACT_STEPS = 5

function accumulateUsage(prev: AiTokenUsage | undefined, next: AiTokenUsage | undefined): AiTokenUsage | undefined {
  if (!next) return prev
  if (!prev) return { ...next }
  const out: AiTokenUsage = {
    promptTokens: (prev.promptTokens || 0) + (next.promptTokens || 0),
    completionTokens: (prev.completionTokens || 0) + (next.completionTokens || 0),
    totalTokens: (prev.totalTokens || 0) + (next.totalTokens || 0)
  }
  const thoughts = (prev.thoughtsTokens || 0) + (next.thoughtsTokens || 0)
  if (thoughts > 0) out.thoughtsTokens = thoughts
  const cached = (prev.cachedTokens || 0) + (next.cachedTokens || 0)
  if (cached > 0) out.cachedTokens = cached
  const cacheCreation = (prev.cacheCreationTokens || 0) + (next.cacheCreationTokens || 0)
  if (cacheCreation > 0) out.cacheCreationTokens = cacheCreation
  return out
}

function isToolsUnsupported400(statusCode?: number, errorMsg?: string): boolean {
  if (statusCode !== 400) return false
  return /tool|function_?declarations|tool_choice|tools/i.test(errorMsg || '')
}

function parseWireToolArguments(tc: AiWireToolCall): {
  ok: boolean
  args?: Record<string, unknown>
  error?: string
} {
  if (tc.malformed) {
    return {
      ok: false,
      error: tc.parseError || `Malformed JSON arguments for tool "${tc.name}"`
    }
  }
  const raw = (tc.arguments || '').trim()
  if (!raw) {
    return { ok: true, args: {} }
  }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: `Tool "${tc.name}" arguments must be a JSON object` }
    }
    return { ok: true, args: parsed as Record<string, unknown> }
  } catch (err: any) {
    return {
      ok: false,
      error: `Malformed JSON arguments for "${tc.name}": ${err?.message || String(err)}`
    }
  }
}

export function createAiStreamingModule(deps: {
  userStore: ReturnType<typeof useUserStore>
  activeProfile: ComputedRef<AiProviderProfile | null>
  canSendWithActiveProfile: ComputedRef<boolean>
  aiMode?: Ref<AiAssistantMode>
  thinkingMode?: Ref<AiThinkingMode>
  setDockOpen: (open: boolean) => void
  openSettingsModal: (profileId?: string) => void
  threads: ReturnType<typeof createAiThreadsModule>
}) {
  const { userStore, activeProfile, canSendWithActiveProfile, aiMode, thinkingMode, setDockOpen, openSettingsModal, threads } = deps

  const streamingByThread = ref<Record<string, { messageId: string; startedAt: number; activeToolName?: string }>>({})
  const abortControllersByThread = new Map<string, AbortController>()
  const pendingToolLocks = new Set<string>()

  const isAnyStreaming = computed(() => Object.keys(streamingByThread.value).length > 0)

  function isThreadStreaming(threadId?: string | null): boolean {
    if (!threadId) return false
    return Boolean(streamingByThread.value[threadId])
  }

  function getStreamingMessageId(threadId?: string | null): string | null {
    if (!threadId) return null
    return streamingByThread.value[threadId]?.messageId || null
  }

  function stopStreaming(threadId?: string | null) {
    if (threadId) {
      const ctrl = abortControllersByThread.get(threadId)
      if (ctrl) {
        ctrl.abort()
        abortControllersByThread.delete(threadId)
      }
      const next = { ...streamingByThread.value }
      delete next[threadId]
      streamingByThread.value = next
      return
    }
    for (const [id, ctrl] of abortControllersByThread.entries()) {
      ctrl.abort()
      abortControllersByThread.delete(id)
    }
    streamingByThread.value = {}
  }

  function maybeAutoTitleThread(thread: AiChatThread, userText: string) {
    const isDefaultTitle =
      !thread.title.trim() ||
      DEFAULT_THREAD_TITLES.includes(thread.title as (typeof DEFAULT_THREAD_TITLES)[number])
    if (thread.messages.filter(m => m.role === 'user').length <= 1 && isDefaultTitle) {
      const cleaned = userText.replace(/\s+/g, ' ').trim()
      thread.title = cleaned.length > 36 ? cleaned.slice(0, 36) + '...' : cleaned
    }
  }

  function buildCompactedHistoryForThread(
    thread: AiChatThread,
    excludeMessageId: string,
    profile: AiProviderProfile
  ): AiChatMessageInput[] {
    const maxMsgs = profile.maxContextMsgs > 0 ? profile.maxContextMsgs : 16
    const budgets = resolvePromptContextBudgets({
      modelName: profile.modelName,
      maxOutputTokens: profile.maxTokens
    })

    const rawHistory: AiChatMessageInput[] = thread.messages
      .filter(m => m.id !== excludeMessageId && !m.error)
      .map(m => {
        if (m.role !== 'assistant') {
          return { role: m.role, content: m.content }
        }
        const clean = (m.content || '').trim()
        if (clean) {
          if (m.turboActions && m.turboActions.length > 0) {
            const actionLine = m.turboActions.map(a => `${a.type}(${a.status}): ${a.summary}`).join('; ')
            return { role: 'assistant', content: `${clean}\n[Actions: ${actionLine}]` }
          }
          return { role: 'assistant', content: clean }
        }
        if (m.turboActions && m.turboActions.length > 0) {
          const actionLine = m.turboActions.map(a => `${a.type}(${a.status}): ${a.summary}`).join('; ')
          return { role: 'assistant', content: `[Executed actions: ${actionLine}]` }
        }
        return { role: 'assistant', content: '' }
      })

    const compacted = compactConversationHistory({
      messages: rawHistory,
      maxContextMsgs: maxMsgs,
      historyTokenBudget: budgets.historyTokenBudget,
      existingSummary: thread.compactedSummary
    })
    if (compacted.wasCompacted && compacted.compactedSummary) {
      thread.compactedSummary = compacted.compactedSummary
    }
    return compacted.messages
  }

  async function executeReactLoop(params: {
    eventId: string
    thread: AiChatThread
    asstMsgId: string
    profile: AiProviderProfile
    effectiveAiMode: AiAssistantMode
    effectiveThinkingMode: AiThinkingMode
    effectiveSystemPrompt: string
    staticSystemPrefix?: string
    dynamicContext?: string
    workingMessages: AiChatMessageInput[]
    startStep: number
    rollbackUserMessageOnPreflight?: { messageId: string; originalContent: string }
    rollbackMessagesSnapshot?: { messages: AiChatMessage[]; updatedAt?: string }
    errorPrefix?: string
  }): Promise<boolean> {
    const {
      eventId,
      thread,
      asstMsgId,
      profile,
      effectiveAiMode,
      effectiveThinkingMode,
      effectiveSystemPrompt,
      staticSystemPrefix,
      dynamicContext,
      workingMessages,
      startStep,
      errorPrefix = ''
    } = params

    const token = userStore.token
    if (!token) return false

    const thinkingCfg = THINKING_MODE_CONFIG[effectiveThinkingMode] || THINKING_MODE_CONFIG.off
    const profileBudget = profile.thinkingBudget >= 1024 ? profile.thinkingBudget : 4096
    const effectiveThinkingBudget =
      effectiveThinkingMode === 'off'
        ? 0
        : effectiveThinkingMode === 'low'
          ? thinkingCfg.thinkingBudget
          : effectiveThinkingMode === 'medium'
            ? profileBudget
            : Math.max(thinkingCfg.thinkingBudget, profileBudget)

    const locale = i18n.global.locale.value
    const isHost = resolveIsHostForEvent(eventId, userStore.userId)
    const actingUser = userStore.username || 'User'

    const abortController = new AbortController()
    abortControllersByThread.set(thread.id, abortController)
    streamingByThread.value = {
      ...streamingByThread.value,
      [thread.id]: { messageId: asstMsgId, startedAt: Date.now() }
    }
    threads.syncSummaryFromThread(thread)

    const resolveThread = () => threads.threadDetailsById.value[thread.id] || thread
    const findAsst = () => resolveThread().messages.find(m => m.id === asstMsgId)

    let includeTools = true
    let retriedAskWithoutTools = false
    let nonFatalAskWarning = ''
    let step = startStep

    try {
      while (step < MAX_REACT_STEPS) {
        if (abortController.signal.aborted) {
          const target = findAsst()
          if (target) target.stopped = true
          break
        }

        const toolsForTurn = includeTools ? getToolsForMode(effectiveAiMode, isHost, locale) : []
        const targetBeforeStep = findAsst()
        const hadProseBeforeStep = Boolean(targetBeforeStep?.content.trim())
        let stepText = ''
        let stepReasoning = ''
        let stepThinkingSignature = ''
        let needsStepSeparator = hadProseBeforeStep
        let preflightErrMsg = ''
        let preflightStatusCode: number | undefined

        const res = await streamAiChat(
          {
            token,
            profileId: profile.id,
            provider: profile.protocol,
            modelName: profile.modelName,
            temperature: profile.temperature,
            enableThinking: thinkingCfg.enableThinking,
            thinkingBudget: effectiveThinkingBudget,
            reasoningEffort: thinkingCfg.reasoningEffort,
            systemPrompt: effectiveSystemPrompt,
            ...(staticSystemPrefix !== undefined ? { staticSystemPrefix } : {}),
            ...(dynamicContext !== undefined ? { dynamicContext } : {}),
            ...(toolsForTurn.length > 0 ? { tools: toolsForTurn, toolChoice: 'auto' as const } : {}),
            messages: workingMessages,
            signal: abortController.signal,
            onRefreshedToken: newToken => {
              if (userStore.user) {
                userStore.user = { ...userStore.user, token: newToken }
              }
            }
          },
          {
            onDelta(delta) {
              const target = findAsst()
              if (!target) return
              if (delta.reasoning) {
                stepReasoning += delta.reasoning
                target.reasoning = (target.reasoning || '') + delta.reasoning
              }
              if (delta.thinkingSignature) {
                stepThinkingSignature += delta.thinkingSignature
                target.thinkingSignature = (target.thinkingSignature || '') + delta.thinkingSignature
              }
              if (delta.text) {
                if (needsStepSeparator && !target.content.endsWith('\n')) {
                  target.content += '\n\n'
                }
                needsStepSeparator = false
                stepText += delta.text
                target.content += delta.text
              }
              if (delta.toolCallStart?.name) {
                const cur = streamingByThread.value[thread.id]
                if (cur) {
                  streamingByThread.value = {
                    ...streamingByThread.value,
                    [thread.id]: { ...cur, activeToolName: delta.toolCallStart.name }
                  }
                }
              }
              if (delta.usage) {
                target.usage = delta.usage
              }
              if (delta.reasoningDurationMs !== undefined) {
                target.reasoningDurationMs = delta.reasoningDurationMs
              }
            },
            onPreflightError(msg, statusCode) {
              preflightErrMsg = msg
              preflightStatusCode = statusCode
            },
            onStreamError(msg) {
              const target = findAsst()
              if (target) {
                target.error = msg
              }
              useToastStore().showError(`${errorPrefix}${msg}`)
            }
          }
        )

        const liveTarget = findAsst()
        if (liveTarget) {
          liveTarget.durationMs = (liveTarget.durationMs || 0) + res.durationMs
          if (res.reasoningDurationMs !== undefined) {
            liveTarget.reasoningDurationMs = res.reasoningDurationMs
          }
          if (res.usage) {
            const baseUsage = step === startStep ? undefined : liveTarget.usage
            liveTarget.usage = accumulateUsage(baseUsage, res.usage)
          }
          if (res.thinkingSignature && !liveTarget.thinkingSignature) {
            liveTarget.thinkingSignature = res.thinkingSignature
          }
        }

        if (res.preflightFailed) {
          if (includeTools && isToolsUnsupported400(preflightStatusCode ?? res.statusCode, preflightErrMsg || res.error)) {
            if (effectiveAiMode === 'ask' && !retriedAskWithoutTools) {
              includeTools = false
              retriedAskWithoutTools = true
              nonFatalAskWarning = i18n.global.t('ai.warn_tools_unsupported_ask')
              continue
            }
            if (effectiveAiMode === 'turbo') {
              const explicitErr = i18n.global.t('ai.err_tools_unsupported_turbo')
              if (step === 0) {
                const aIdx = thread.messages.findIndex(m => m.id === asstMsgId)
                if (aIdx !== -1) thread.messages.splice(aIdx, 1)
                if (params.rollbackMessagesSnapshot) {
                  thread.messages = [...params.rollbackMessagesSnapshot.messages]
                  thread.updatedAt = params.rollbackMessagesSnapshot.updatedAt
                  threads.syncSummaryFromThread(thread)
                } else if (params.rollbackUserMessageOnPreflight) {
                  const uIdx = thread.messages.findIndex(m => m.id === params.rollbackUserMessageOnPreflight!.messageId)
                  if (uIdx !== -1) thread.messages.splice(uIdx, 1)
                  threads.draftPromptByEvent.value = {
                    ...threads.draftPromptByEvent.value,
                    [eventId]: params.rollbackUserMessageOnPreflight.originalContent
                  }
                }
                threads.scheduleSaveThread(thread)
              } else if (liveTarget) {
                liveTarget.error = explicitErr
              }
              useToastStore().showError(`${errorPrefix}${explicitErr}`)
              return false
            }
          }

          if (step === 0) {
            const aIdx = thread.messages.findIndex(m => m.id === asstMsgId)
            if (aIdx !== -1) thread.messages.splice(aIdx, 1)
            if (params.rollbackMessagesSnapshot) {
              thread.messages = [...params.rollbackMessagesSnapshot.messages]
              thread.updatedAt = params.rollbackMessagesSnapshot.updatedAt
              threads.syncSummaryFromThread(thread)
            } else if (params.rollbackUserMessageOnPreflight) {
              const uIdx = thread.messages.findIndex(m => m.id === params.rollbackUserMessageOnPreflight!.messageId)
              if (uIdx !== -1) thread.messages.splice(uIdx, 1)
              threads.draftPromptByEvent.value = {
                ...threads.draftPromptByEvent.value,
                [eventId]: params.rollbackUserMessageOnPreflight.originalContent
              }
            }
            useToastStore().showError(`${errorPrefix}${preflightErrMsg || res.error || ''}`)
            threads.scheduleSaveThread(thread)
          } else if (liveTarget) {
            liveTarget.error = preflightErrMsg || res.error
            useToastStore().showError(`${errorPrefix}${liveTarget.error}`)
            const latestThread = resolveThread()
            if (threads.threadDetailsById.value[latestThread.id]) {
              await threads.persistThreadNow(latestThread)
            }
          }
          return false
        }

        if (res.cancelled) {
          if (liveTarget) {
            liveTarget.stopped = true
          }
          const latestThread = resolveThread()
          if (threads.threadDetailsById.value[latestThread.id]) {
            await threads.persistThreadNow(latestThread)
          }
          return false
        }

        if (res.error) {
          if (liveTarget && !liveTarget.error) {
            liveTarget.error = res.error
          }
          const latestThread = resolveThread()
          if (threads.threadDetailsById.value[latestThread.id]) {
            await threads.persistThreadNow(latestThread)
          }
          return false
        }

        const stepToolCalls = res.toolCalls || []
        if (stepToolCalls.length === 0) {
          if (liveTarget) {
            if (nonFatalAskWarning) {
              liveTarget.content = liveTarget.content.trim()
                ? `${liveTarget.content.trim()}\n\n> ${nonFatalAskWarning}`
                : nonFatalAskWarning
            }
            const hasProse = Boolean(liveTarget.content.trim())
            const hasExecutedActions = Boolean(liveTarget.turboActions && liveTarget.turboActions.length > 0)
            if (!hasProse && !hasExecutedActions && !liveTarget.error && !liveTarget.reasoning?.trim()) {
              liveTarget.content = i18n.global.t('ai.no_content_returned')
            } else {
              liveTarget.content = liveTarget.content.trim()
            }
          }
          const latestThread = resolveThread()
          if (threads.threadDetailsById.value[latestThread.id]) {
            await threads.persistThreadNow(latestThread)
          }
          return true
        }

        // Parse tool calls and handle malformed JSON payloads
        const parsedCalls: BatchToolCallInput[] = []
        const parseErrorsByCallId = new Map<string, string>()

        for (const tc of stepToolCalls) {
          const parsed = parseWireToolArguments(tc)
          if (!parsed.ok) {
            parseErrorsByCallId.set(tc.id, parsed.error || 'Malformed JSON arguments')
          } else {
            parsedCalls.push({ callId: tc.id, name: tc.name, arguments: parsed.args || {} })
          }
        }

        if (parseErrorsByCallId.size > 0) {
          const firstErr = Array.from(parseErrorsByCallId.values())[0]!
          if (step + 1 >= MAX_REACT_STEPS) {
            if (liveTarget) {
              liveTarget.error = firstErr
            }
            useToastStore().showError(`${errorPrefix}${firstErr}`)
            const latestThread = resolveThread()
            if (threads.threadDetailsById.value[latestThread.id]) {
              await threads.persistThreadNow(latestThread)
            }
            return false
          }

          workingMessages.push({
            role: 'assistant',
            content: stepText || null,
            ...(stepReasoning ? { reasoning: stepReasoning } : {}),
            ...(stepThinkingSignature ? { thinkingSignature: stepThinkingSignature } : {}),
            toolCalls: stepToolCalls
          })
          for (const tc of stepToolCalls) {
            const err = parseErrorsByCallId.get(tc.id)
            workingMessages.push({
              role: 'tool',
              toolCallId: tc.id,
              toolName: tc.name,
              content: JSON.stringify({
                ok: false,
                error: err || 'Skipped because another tool call in this turn had malformed JSON arguments'
              })
            })
          }
          step++
          continue
        }

        // Ask mode: read-only tools only; reject hallucinated writes/sandbox without mutating
        if (effectiveAiMode === 'ask') {
          workingMessages.push({
            role: 'assistant',
            content: stepText || null,
            ...(stepReasoning ? { reasoning: stepReasoning } : {}),
            ...(stepThinkingSignature ? { thinkingSignature: stepThinkingSignature } : {}),
            toolCalls: stepToolCalls
          })

          for (const call of parsedCalls) {
            const entry = getToolCatalogEntry(call.name)
            if (entry?.riskTier === 'read') {
              const out = executeReadTool({ eventId, name: call.name, args: call.arguments })
              workingMessages.push({
                role: 'tool',
                toolCallId: call.callId,
                toolName: call.name,
                content: JSON.stringify(out)
              })
            } else {
              workingMessages.push({
                role: 'tool',
                toolCallId: call.callId,
                toolName: call.name,
                content: JSON.stringify({
                  ok: false,
                  error: 'Write/sandbox tools are disabled in Ask mode'
                })
              })
            }
          }
          step++
          continue
        }

        // Turbo mode: risk-classify batch
        const classification = classifyToolBatch(parsedCalls)
        const toolResultsByCallId = new Map<string, unknown>()
        const readOutputs: Array<{ callId: string; name: string; result: unknown }> = []

        for (const rc of classification.readCalls) {
          const readRes = executeReadTool({ eventId, name: rc.name, args: rc.arguments })
          toolResultsByCallId.set(rc.callId, readRes)
          readOutputs.push({ callId: rc.callId, name: rc.name, result: readRes })
        }

        if (classification.mutationCalls.length > 0) {
          if (classification.requiresConfirmation) {
            // Pause BEFORE mutating any write/sandbox tools and attach confirmation card
            const pendingActions: AiPendingToolConfirmationAction[] = classification.mutationCalls.map(mc => ({
              callId: mc.callId,
              name: mc.name,
              arguments: mc.arguments,
              summary: summarizeToolAction(mc.name, mc.arguments, locale),
              riskTier: classification.riskByCallId[mc.callId] || 'confirm_required'
            }))
            const confirmation: AiPendingToolConfirmation = {
              id: `conf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              reason: classification.reason || 'destructive',
              actions: pendingActions,
              status: 'pending',
              reactStep: step,
              assistantToolCalls: stepToolCalls,
              ...(readOutputs.length > 0 ? { toolResultsBeforePause: readOutputs } : {}),
              createdAt: new Date().toISOString()
            }
            const awaitingResults: AiTurboActionResult[] = pendingActions.map((pa, idx) => ({
              id: `await_${Date.now()}_${idx}`,
              callId: pa.callId,
              type: pa.name,
              status: 'awaiting_confirmation',
              riskTier: pa.riskTier,
              summary: pa.summary,
              actedAsUsername: actingUser
            }))
            if (liveTarget) {
              liveTarget.turboActions = [...(liveTarget.turboActions || []), ...awaitingResults]
              liveTarget.pendingConfirmation = confirmation
              liveTarget.toolCalls = stepToolCalls
            }
            const latestThread = resolveThread()
            if (threads.threadDetailsById.value[latestThread.id]) {
              await threads.persistThreadNow(latestThread)
            }
            return true
          }

          // Safe batch (sandbox or single low_write): execute atomically with Undo capture
          const batchRes = await executeAtomicToolBatch({
            eventId,
            actions: classification.mutationCalls.map(mc => ({
              ...mc.arguments,
              type: mc.name,
              callId: mc.callId
            })),
            userId: userStore.userId,
            username: actingUser,
            isHost,
            locale
          })

          for (const out of batchRes.toolOutputs) {
            toolResultsByCallId.set(out.callId, out.result)
          }

          if (liveTarget) {
            liveTarget.turboActions = [...(liveTarget.turboActions || []), ...batchRes.results]
            if (batchRes.undoSnapshot && batchRes.undoSnapshot.entries.length > 0) {
              const prevEntries: AiUndoEntry[] = liveTarget.undoSnapshot?.entries || []
              liveTarget.undoSnapshot = {
                eventId,
                capturedAt: new Date().toISOString(),
                entries: [...prevEntries, ...batchRes.undoSnapshot.entries]
              }
              liveTarget.undoAvailable = true
              liveTarget.undone = false
            }
          }

          const toastStore = useToastStore()
          const okCount = batchRes.results.filter(item => item.status === 'success').length
          const errCount = batchRes.results.filter(item => item.status === 'error' || item.status === 'rolled_back').length
          if (errCount === 0 && okCount > 0) {
            toastStore.showToast(i18n.global.t('ai.turbo_toast_success', { count: okCount }), 'success')
          } else if (errCount > 0) {
            toastStore.showToast(i18n.global.t('ai.turbo_toast_failed', { fail: errCount }), 'error')
          }
        }

        // Feed assistant(toolCalls) + tool results into workingMessages and continue ReAct loop
        workingMessages.push({
          role: 'assistant',
          content: stepText || null,
          ...(stepReasoning ? { reasoning: stepReasoning } : {}),
          ...(stepThinkingSignature ? { thinkingSignature: stepThinkingSignature } : {}),
          toolCalls: stepToolCalls
        })
        for (const tc of stepToolCalls) {
          const toolOut = toolResultsByCallId.get(tc.id) ?? { ok: false, error: 'Missing tool output' }
          workingMessages.push({
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify(toolOut)
          })
        }
        step++
      }

      // Hit MAX_REACT_STEPS with unresolved tool calls
      const finalTarget = findAsst()
      if (finalTarget) {
        const notice = i18n.global.t('ai.react_max_steps_reached', { max: MAX_REACT_STEPS })
        finalTarget.content = finalTarget.content.trim()
          ? `${finalTarget.content.trim()}\n\n> ${notice}`
          : notice
        finalTarget.stopped = true
      }
      const latestThread = resolveThread()
      if (threads.threadDetailsById.value[latestThread.id]) {
        await threads.persistThreadNow(latestThread)
      }
      return true
    } finally {
      if (abortControllersByThread.get(thread.id) === abortController) {
        abortControllersByThread.delete(thread.id)
      }
      const nextStream = { ...streamingByThread.value }
      delete nextStream[thread.id]
      streamingByThread.value = nextStream
    }
  }

  async function runAssistantTurn(params: {
    eventId: string
    thread: AiChatThread
    effectiveSystemPrompt: string
    staticSystemPrefix?: string
    dynamicContext?: string
    contextSummary?: string
    aiMode?: AiAssistantMode
    thinkingMode?: AiThinkingMode
    rollbackUserMessageOnPreflight?: { messageId: string; originalContent: string }
    rollbackMessagesSnapshot?: { messages: AiChatMessage[]; updatedAt?: string }
    errorPrefix?: string
  }): Promise<boolean> {
    const { thread, effectiveSystemPrompt, staticSystemPrefix, dynamicContext, contextSummary, errorPrefix = '' } = params
    const effectiveAiMode: AiAssistantMode = params.aiMode ?? aiMode?.value ?? 'ask'
    const effectiveThinkingMode: AiThinkingMode = params.thinkingMode ?? thinkingMode?.value ?? 'off'
    const token = userStore.token
    if (!token) return false

    const profile = activeProfile.value
    if (!profile) {
      openSettingsModal()
      return false
    }

    if (isThreadStreaming(thread.id)) {
      return false
    }

    const asstMsgId = `asst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const assistantMsg: AiChatMessage = {
      id: asstMsgId,
      role: 'assistant',
      content: '',
      reasoning: '',
      createdAt: new Date().toISOString(),
      modelName: profile.modelName || DEFAULT_PRESET.defaultModel,
      profileName: profile.name,
      contextSummary,
      aiMode: effectiveAiMode
    }
    thread.messages.push(assistantMsg)

    const workingMessages = buildCompactedHistoryForThread(thread, asstMsgId, profile)

    return await executeReactLoop({
      eventId: params.eventId,
      thread,
      asstMsgId,
      profile,
      effectiveAiMode,
      effectiveThinkingMode,
      effectiveSystemPrompt,
      staticSystemPrefix,
      dynamicContext,
      workingMessages,
      startStep: 0,
      rollbackUserMessageOnPreflight: params.rollbackUserMessageOnPreflight,
      rollbackMessagesSnapshot: params.rollbackMessagesSnapshot,
      errorPrefix
    })
  }

  async function confirmPendingToolTurn(params: {
    eventId: string
    messageId: string
    effectiveSystemPrompt?: string
    staticSystemPrefix?: string
    dynamicContext?: string
    thinkingMode?: AiThinkingMode
    errorPrefix?: string
  }): Promise<boolean> {
    const { eventId, messageId, errorPrefix = '' } = params
    const thread = threads.getActiveThread(eventId)
    if (!thread) return false
    const lockKey = `${thread.id}:${messageId}`
    if (pendingToolLocks.has(lockKey) || isThreadStreaming(thread.id)) {
      return false
    }

    const msg = thread.messages.find(m => m.id === messageId)
    const pending = msg?.pendingConfirmation
    if (!msg || !pending || pending.status !== 'pending') {
      return false
    }

    const profile = activeProfile.value
    if (!profile) {
      openSettingsModal()
      return false
    }

    // Immediate synchronous transition to prevent double-click / concurrent confirm
    pending.status = 'confirmed'
    pending.resolvedAt = new Date().toISOString()
    pendingToolLocks.add(lockKey)

    try {
      const locale = i18n.global.locale.value
      const isHost = resolveIsHostForEvent(eventId, userStore.userId)
      const actingUser = userStore.username || 'User'

      const batchRes = await executeAtomicToolBatch({
        eventId,
        actions: pending.actions.map(a => ({
          ...a.arguments,
          type: a.name,
          callId: a.callId
        })),
        userId: userStore.userId,
        username: actingUser,
        isHost,
        locale
      })

      const priorNonAwaiting = (msg.turboActions || []).filter(a => a.status !== 'awaiting_confirmation')
      msg.turboActions = [...priorNonAwaiting, ...batchRes.results]

      if (batchRes.undoSnapshot && batchRes.undoSnapshot.entries.length > 0) {
        const prevEntries: AiUndoEntry[] = msg.undoSnapshot?.entries || []
        msg.undoSnapshot = {
          eventId,
          capturedAt: new Date().toISOString(),
          entries: [...prevEntries, ...batchRes.undoSnapshot.entries]
        }
        msg.undoAvailable = true
        msg.undone = false
      }

      const toastStore = useToastStore()
      const okCount = batchRes.results.filter(item => item.status === 'success').length
      const errCount = batchRes.results.filter(item => item.status === 'error' || item.status === 'rolled_back').length
      if (errCount === 0 && okCount > 0) {
        toastStore.showToast(i18n.global.t('ai.turbo_toast_success', { count: okCount }), 'success')
      } else if (errCount > 0) {
        toastStore.showToast(i18n.global.t('ai.turbo_toast_failed', { fail: errCount }), 'error')
      }

      await threads.persistThreadNow(thread)

      // Reconstruct ReAct conversation up to the paused step and resume from reactStep + 1
      const baseHistory = buildCompactedHistoryForThread(thread, msg.id, profile)
      const workingMessages: AiChatMessageInput[] = [
        ...baseHistory,
        {
          role: 'assistant',
          content: msg.content || null,
          ...(msg.reasoning ? { reasoning: msg.reasoning } : {}),
          ...(msg.thinkingSignature ? { thinkingSignature: msg.thinkingSignature } : {}),
          toolCalls: pending.assistantToolCalls
        }
      ]
      const outMap = new Map<string, unknown>()
      for (const ro of pending.toolResultsBeforePause || []) {
        outMap.set(ro.callId, ro.result)
      }
      for (const bo of batchRes.toolOutputs) {
        outMap.set(bo.callId, bo.result)
      }
      for (const tc of pending.assistantToolCalls) {
        workingMessages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(outMap.get(tc.id) ?? { ok: false, error: 'Missing tool output' })
        })
      }

      const effectiveThinkingMode = params.thinkingMode ?? thinkingMode?.value ?? 'off'
      const fallbackStatic = buildStaticSystemPrefix({
        personaId: thread.personaId,
        profileSystemPrompt: profile.systemPrompt,
        aiMode: msg.aiMode || 'turbo',
        isHost,
        locale
      })
      const effectiveStatic = params.staticSystemPrefix ?? (params.effectiveSystemPrompt ? undefined : fallbackStatic)
      const effectiveSystemPrompt = params.effectiveSystemPrompt ?? fallbackStatic

      return await executeReactLoop({
        eventId,
        thread,
        asstMsgId: msg.id,
        profile,
        effectiveAiMode: msg.aiMode || 'turbo',
        effectiveThinkingMode,
        effectiveSystemPrompt,
        ...(effectiveStatic !== undefined ? { staticSystemPrefix: effectiveStatic } : {}),
        ...(params.dynamicContext !== undefined ? { dynamicContext: params.dynamicContext } : {}),
        workingMessages,
        startStep: pending.reactStep + 1,
        errorPrefix
      })
    } finally {
      pendingToolLocks.delete(lockKey)
    }
  }

  async function rejectPendingToolTurn(params: {
    eventId: string
    messageId: string
  }): Promise<boolean> {
    const thread = threads.getActiveThread(params.eventId)
    if (!thread) return false
    const lockKey = `${thread.id}:${params.messageId}`
    if (pendingToolLocks.has(lockKey) || isThreadStreaming(thread.id)) {
      return false
    }

    const msg = thread.messages.find(m => m.id === params.messageId)
    const pending = msg?.pendingConfirmation
    if (!msg || !pending || pending.status !== 'pending') {
      return false
    }

    pendingToolLocks.add(lockKey)
    try {
      pending.status = 'rejected'
      pending.resolvedAt = new Date().toISOString()
      if (msg.turboActions) {
        msg.turboActions = msg.turboActions.map(a =>
          a.status === 'awaiting_confirmation'
            ? { ...a, status: 'rejected' as const }
            : a
        )
      }
      if (!msg.content.trim()) {
        msg.content = i18n.global.t('ai.confirm_tools_rejected')
      }
      await threads.persistThreadNow(thread)
      return true
    } finally {
      pendingToolLocks.delete(lockKey)
    }
  }

  async function undoTurboTurn(params: {
    eventId: string
    messageId: string
  }): Promise<boolean> {
    const thread = threads.getActiveThread(params.eventId)
    if (!thread) return false
    const lockKey = `${thread.id}:${params.messageId}`
    if (pendingToolLocks.has(lockKey) || isThreadStreaming(thread.id)) {
      return false
    }

    const msg = thread.messages.find(m => m.id === params.messageId)
    if (!msg || !msg.undoAvailable || msg.undone || !msg.undoSnapshot) {
      return false
    }

    pendingToolLocks.add(lockKey)
    try {
      const res = await rollbackUndoSnapshot(msg.undoSnapshot)
      const toastStore = useToastStore()
      if (!res.ok) {
        msg.undoAvailable = true
        msg.undone = false
        toastStore.showError(i18n.global.t('ai.undo_failed', { error: res.error || 'Unknown error' }))
        return false
      }

      msg.undone = true
      msg.undoAvailable = false
      if (msg.turboActions) {
        msg.turboActions = msg.turboActions.map(a =>
          a.status === 'success' ? { ...a, status: 'rolled_back' as const } : a
        )
      }
      toastStore.showToast(i18n.global.t('ai.undo_success'), 'info')
      await threads.persistThreadNow(thread)
      return true
    } finally {
      pendingToolLocks.delete(lockKey)
    }
  }

  async function sendChatMessage(params: {
    eventId: string
    prompt: string
    effectiveSystemPrompt: string
    staticSystemPrefix?: string
    dynamicContext?: string
    contextSummary?: string
    aiMode?: AiAssistantMode
    thinkingMode?: AiThinkingMode
    errorPrefix?: string
  }): Promise<boolean> {
    const clean = params.prompt.trim()
    if (!clean) return false
    if (!activeProfile.value) {
      openSettingsModal()
      return false
    }
    const thread = await threads.ensureActiveThread(params.eventId)
    if (!thread) return false
    if (isThreadStreaming(thread.id)) return false

    const userMsg: AiChatMessage = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: clean,
      createdAt: new Date().toISOString()
    }
    thread.messages.push(userMsg)
    maybeAutoTitleThread(thread, clean)
    threads.scheduleSaveThread(thread)

    return await runAssistantTurn({
      eventId: params.eventId,
      thread,
      effectiveSystemPrompt: params.effectiveSystemPrompt,
      staticSystemPrefix: params.staticSystemPrefix,
      dynamicContext: params.dynamicContext,
      contextSummary: params.contextSummary,
      aiMode: params.aiMode,
      thinkingMode: params.thinkingMode,
      rollbackUserMessageOnPreflight: { messageId: userMsg.id, originalContent: clean },
      errorPrefix: params.errorPrefix
    })
  }

  async function regenerateAssistantMessage(params: {
    eventId: string
    messageId: string
    effectiveSystemPrompt: string
    staticSystemPrefix?: string
    dynamicContext?: string
    contextSummary?: string
    aiMode?: AiAssistantMode
    thinkingMode?: AiThinkingMode
    errorPrefix?: string
  }): Promise<boolean> {
    const thread = threads.getActiveThread(params.eventId)
    if (!thread || isThreadStreaming(thread.id)) return false
    const idx = thread.messages.findIndex(m => m.id === params.messageId)
    if (idx === -1) return false

    const prevMessages = [...thread.messages]
    const prevUpdatedAt = thread.updatedAt
    thread.messages = thread.messages.slice(0, idx)
    threads.scheduleSaveThread(thread)

    return await runAssistantTurn({
      eventId: params.eventId,
      thread,
      effectiveSystemPrompt: params.effectiveSystemPrompt,
      staticSystemPrefix: params.staticSystemPrefix,
      dynamicContext: params.dynamicContext,
      contextSummary: params.contextSummary,
      aiMode: params.aiMode,
      thinkingMode: params.thinkingMode,
      rollbackMessagesSnapshot: { messages: prevMessages, updatedAt: prevUpdatedAt },
      errorPrefix: params.errorPrefix
    })
  }

  async function editAndResendUserMessage(params: {
    eventId: string
    messageId: string
    newContent: string
    effectiveSystemPrompt: string
    staticSystemPrefix?: string
    dynamicContext?: string
    contextSummary?: string
    aiMode?: AiAssistantMode
    thinkingMode?: AiThinkingMode
    errorPrefix?: string
  }): Promise<boolean> {
    const clean = params.newContent.trim()
    if (!clean) return false
    const thread = threads.getActiveThread(params.eventId)
    if (!thread || isThreadStreaming(thread.id)) return false
    const idx = thread.messages.findIndex(m => m.id === params.messageId)
    if (idx === -1) return false

    const prevMessages = [...thread.messages]
    const prevUpdatedAt = thread.updatedAt
    thread.messages = thread.messages.slice(0, idx)
    const editedMsg: AiChatMessage = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: clean,
      createdAt: new Date().toISOString()
    }
    thread.messages.push(editedMsg)
    threads.scheduleSaveThread(thread)

    return await runAssistantTurn({
      eventId: params.eventId,
      thread,
      effectiveSystemPrompt: params.effectiveSystemPrompt,
      staticSystemPrefix: params.staticSystemPrefix,
      dynamicContext: params.dynamicContext,
      contextSummary: params.contextSummary,
      aiMode: params.aiMode,
      thinkingMode: params.thinkingMode,
      rollbackMessagesSnapshot: { messages: prevMessages, updatedAt: prevUpdatedAt },
      errorPrefix: params.errorPrefix
    })
  }

  function clearPendingAutoSend(eventId: string) {
    const next = { ...threads.pendingAutoSendByEvent.value }
    delete next[eventId]
    threads.pendingAutoSendByEvent.value = next
  }

  async function openCopilotForTeam(
    eventId: string,
    teamNumber: number,
    customPrompt?: string,
    locale = 'zh'
  ) {
    if (!eventId || !teamNumber) return
    setDockOpen(true)
    const thread = await threads.ensureActiveThread(eventId)
    if (thread) {
      thread.contextConfig = normalizeContextConfig({
        ...thread.contextConfig,
        enabled: true,
        focusTeams: [teamNumber]
      })
      threads.scheduleSaveThread(thread)
    }

    const prompt = customPrompt || buildTeamAnalysisPrompt(teamNumber, locale)
    if (canSendWithActiveProfile.value) {
      threads.pendingAutoSendByEvent.value = {
        ...threads.pendingAutoSendByEvent.value,
        [eventId]: { prompt, focusTeams: [teamNumber] }
      }
    } else {
      threads.draftPromptByEvent.value = { ...threads.draftPromptByEvent.value, [eventId]: prompt }
    }
  }

  async function openCopilotForMatch(
    eventId: string,
    sched: MatchScheduleItem,
    customPrompt?: string,
    locale = 'zh'
  ) {
    if (!eventId || !sched) return
    setDockOpen(true)
    const teams = [sched.red1, sched.red2, sched.blue1, sched.blue2].filter(n => n > 0)
    const focusMatch: AiContextFocusMatch = {
      matchNumber: sched.matchNumber,
      tournamentLevel: sched.tournamentLevel || 'QUALIFICATION',
      ...(sched.series ? { series: sched.series } : {})
    }
    const thread = await threads.ensureActiveThread(eventId)
    if (thread) {
      thread.personaId = 'match_coach'
      thread.contextConfig = normalizeContextConfig({
        ...thread.contextConfig,
        enabled: true,
        focusTeams: teams,
        focusMatch
      })
      threads.scheduleSaveThread(thread)
    }

    const prompt = customPrompt || buildMatchBriefPrompt(sched, locale)
    if (canSendWithActiveProfile.value) {
      threads.pendingAutoSendByEvent.value = {
        ...threads.pendingAutoSendByEvent.value,
        [eventId]: { prompt, focusTeams: teams, focusMatch }
      }
    } else {
      threads.draftPromptByEvent.value = { ...threads.draftPromptByEvent.value, [eventId]: prompt }
    }
  }

  async function openCopilotForPlayoff(
    eventId: string,
    prompt: string,
    options?: {
      focusTeams?: number[]
      focusMatch?: AiContextFocusMatch | null
      personaId?: string
      autoSend?: boolean
    }
  ): Promise<void> {
    if (!eventId) return
    setDockOpen(true)
    const cleanPrompt = (prompt || '').trim()
    const hasFocusTeamsOpt = options?.focusTeams !== undefined
    const focusTeams = Array.isArray(options?.focusTeams)
      ? Array.from(new Set(options.focusTeams.map(Number).filter(n => !isNaN(n) && n > 0)))
      : []
    const hasFocusMatchOpt = options?.focusMatch !== undefined
    const normalizedFocusMatch: AiContextFocusMatch | null | undefined = hasFocusMatchOpt
      ? options?.focusMatch && typeof options.focusMatch.matchNumber === 'number'
        ? {
            matchNumber: options.focusMatch.matchNumber,
            tournamentLevel: options.focusMatch.tournamentLevel || 'PLAYOFF',
            ...(typeof options.focusMatch.series === 'number' ? { series: options.focusMatch.series } : {})
          }
        : null
      : undefined

    const thread = await threads.ensureActiveThread(eventId)
    if (thread) {
      if (options?.personaId) {
        thread.personaId = options.personaId
      }
      thread.contextConfig = normalizeContextConfig({
        ...thread.contextConfig,
        enabled: true,
        sections: {
          ...thread.contextConfig.sections,
          playoff: true
        },
        ...(hasFocusTeamsOpt ? { focusTeams } : {}),
        ...(hasFocusMatchOpt ? { focusMatch: normalizedFocusMatch } : {})
      })
      threads.scheduleSaveThread(thread)
    }

    if (!cleanPrompt) return
    if (options?.autoSend !== false && canSendWithActiveProfile.value) {
      threads.pendingAutoSendByEvent.value = {
        ...threads.pendingAutoSendByEvent.value,
        [eventId]: {
          prompt: cleanPrompt,
          ...(focusTeams.length > 0 ? { focusTeams } : {}),
          ...(normalizedFocusMatch ? { focusMatch: normalizedFocusMatch } : {})
        }
      }
    } else {
      threads.draftPromptByEvent.value = {
        ...threads.draftPromptByEvent.value,
        [eventId]: cleanPrompt
      }
    }
  }

  return {
    streamingByThread,
    isAnyStreaming,
    isThreadStreaming,
    getStreamingMessageId,
    stopStreaming,
    sendChatMessage,
    regenerateAssistantMessage,
    editAndResendUserMessage,
    confirmPendingToolTurn,
    rejectPendingToolTurn,
    undoTurboTurn,
    clearPendingAutoSend,
    openCopilotForTeam,
    openCopilotForMatch,
    openCopilotForPlayoff
  }
}
