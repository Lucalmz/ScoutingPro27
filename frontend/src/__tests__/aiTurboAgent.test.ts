import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick } from 'vue'
import { i18n } from '@/i18n'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useScheduleStore } from '@/stores/schedule'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useNavigationStore } from '@/stores/navigation'
import { useAiStore } from '@/stores/ai'
import {
  AI_TOOL_DEFINITIONS,
  classifyToolBatch,
  executeAtomicToolBatch,
  executeReadTool,
  executeTurboActions,
  findTargetMatchRecord,
  getToolsForMode,
  rollbackUndoSnapshot
} from '@/components/ai/turboAgent'
import { exportThreadToMarkdown } from '@/components/ai/exportThread'
import AiCopilotDock from '@/components/ai/AiCopilotDock.vue'
import AiCopilotWorkspace from '@/components/ai/AiCopilotWorkspace.vue'

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  })
}

describe('Turbo Agent Native Tools, Risk Tiers, Atomicity, Undo & Navigation', () => {
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    delete document.documentElement.dataset.aiDockOverlay
    i18n.global.locale.value = 'en'
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    delete document.documentElement.dataset.aiDockOverlay
  })

  it('aligns EN/ZH tool schemas via AI_TOOL_DEFINITIONS, filters by series in findTargetMatchRecord, and clamps pollens/gardenBalls to [0, 12]', async () => {
    const enTools = getToolsForMode('turbo', true, 'en')
    const zhTools = getToolsForMode('turbo', true, 'zh')
    expect(enTools.map(t => t.name)).toEqual(zhTools.map(t => t.name))
    for (let i = 0; i < enTools.length; i++) {
      expect(enTools[i]!.parameters).toEqual(zhTools[i]!.parameters)
      expect(zhTools[i]!.description.trim().length).toBeGreaterThan(10)
    }
    expect(AI_TOOL_DEFINITIONS).toHaveLength(25)

    // Non-host turbo omits hostOnly tools; Ask returns only 5 read tools
    const memberTools = getToolsForMode('turbo', false, 'en').map(t => t.name)
    expect(memberTools).not.toContain('ban_team')
    expect(memberTools).not.toContain('assign_scout')
    expect(memberTools).not.toContain('create_custom_field')
    const askTools = getToolsForMode('ask', true, 'en').map(t => t.name)
    expect(askTools).toEqual(['get_event_overview', 'get_team_profile', 'search_records', 'get_schedule', 'get_playoff_state'])

    // findTargetMatchRecord respects series filter
    const playoffRecords = [
      {
        id: 'rec-s1',
        eventId: 'evt-ser',
        scoutId: 'u1',
        scoutName: 'alice',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 10,
        teleopScore: 20,
        endgameScore: 5,
        totalScore: 35,
        notes: 'Series 1',
        rawData: JSON.stringify({ tournamentLevel: 'PLAYOFF', matchSeries: 1 }),
        syncStatus: 'SYNCED' as const,
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      },
      {
        id: 'rec-s2',
        eventId: 'evt-ser',
        scoutId: 'u1',
        scoutName: 'alice',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 12,
        teleopScore: 22,
        endgameScore: 6,
        totalScore: 40,
        notes: 'Series 2',
        rawData: JSON.stringify({ tournamentLevel: 'PLAYOFF', matchSeries: 2 }),
        syncStatus: 'SYNCED' as const,
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
    ]
    const foundS2 = findTargetMatchRecord(
      playoffRecords,
      'evt-ser',
      { type: 'update_match_record', matchNumber: 1, teamNumber: 27570, tournamentLevel: 'PLAYOFF', series: 2 },
      'u1'
    )
    expect(foundS2?.id).toBe('rec-s2')

    // upsert_pit_record clamps claimedFlowerPollens & claimedGardenBalls to [0, 12]
    const pitStore = usePitScoutStore()
    pitStore.currentEventId = 'evt-clamp'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 })))
    await executeTurboActions({
      eventId: 'evt-clamp',
      userId: 'u1',
      username: 'alice',
      isHost: false,
      locale: 'en',
      actions: [
        {
          type: 'upsert_pit_record',
          teamNumber: 27570,
          patch: {
            claimedAutoScore: 10,
            claimedTeleopScore: 20,
            claimedFlowerPollens: 99,
            claimedGardenBalls: 50
          }
        }
      ]
    })
    const savedPit = pitStore.activeRecords.find(p => p.teamNumber === 27570)!
    expect(savedPit.claimedFlowerPollens).toBe(12)
    expect(savedPit.claimedGardenBalls).toBe(12)
    // Endgame = 12*2 + 12*1 = 36
    expect(savedPit.claimedEndgameScore).toBe(36)
  })

  it('does NOT execute legacy sp27-action blocks and routes native tool_calls safely per mode', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-scout-1', username: 'alice', token: 'jwt-1' } })

    const eventStore = useEventStore()
    eventStore.setCurrentEvent({
      id: 'evt-turbo',
      name: 'Regionals',
      inviteCode: 'ABC123',
      hostId: 'u-scout-1'
    })

    const recordStore = useRecordStore()
    const aiStore = useAiStore()

    let modeCase: 'legacy_text' | 'ask_write' | 'turbo_native' = 'legacy_text'
    let step = 0

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/users/u-scout-1/ai-profiles') {
          return new Response(
            JSON.stringify([
              { id: 'p-1', name: 'Test AI', protocol: 'OPENAI', baseUrl: 'https://api.openai.com/v1', modelName: 'gpt-4o', hasApiKey: true, isActive: true }
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/api/events/evt-turbo/ai-threads' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'th-1', eventId: 'evt-turbo', title: 'Chat', personaId: 'strategist', pinned: false, messages: [] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (url === '/api/ai/chat/stream') {
          step++
          if (modeCase === 'legacy_text') {
            return makeSseResponse([
              `data: ${JSON.stringify({
                text: 'Legacy.\n\n```sp27-action\n{"actions":[{"type":"add_tag","teamNumber":27570,"tag":"legacy-hack"}]}\n```'
              })}\n\n`,
              'data: [DONE]\n\n'
            ])
          }
          if (modeCase === 'ask_write') {
            if (step === 1) {
              return makeSseResponse([
                `data: ${JSON.stringify({
                  tool_calls: [{ id: 'c_w', name: 'add_tag', arguments: '{"teamNumber":27570,"tag":"ask-hack"}' }]
                })}\n\n`,
                'data: [DONE]\n\n'
              ])
            }
            return makeSseResponse(['data: {"text":"Cannot edit in Ask mode."}\n\ndata: [DONE]\n\n'])
          }
          if (step === 1) {
            return makeSseResponse([
              `data: ${JSON.stringify({
                tool_calls: [{ id: 'c_ok', name: 'add_tag', arguments: '{"teamNumber":27570,"tag":"turbo-verified","color":"green"}' }]
              })}\n\n`,
              'data: [DONE]\n\n'
            ])
          }
          return makeSseResponse(['data: {"text":"Tagging #27570 complete."}\n\ndata: [DONE]\n\n'])
        }
        if (url === '/api/events/evt-turbo/teams/27570/tags' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body || '{}'))
          return new Response(
            JSON.stringify({ id: 'tag-1', eventId: 'evt-turbo', teamNumber: 27570, tag: body.tag, color: body.color || 'green', isPreset: false, createdBy: 'u-scout-1' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
      })
    )

    await aiStore.fetchProfiles()
    await aiStore.createThread('evt-turbo')

    // 1. Legacy sp27-action text in Turbo mode must be ignored
    modeCase = 'legacy_text'
    step = 0
    aiStore.setAiMode('turbo')
    await aiStore.sendChatMessage({ eventId: 'evt-turbo', prompt: 'Tag 27570', effectiveSystemPrompt: 'sys' })
    expect(recordStore.teamTags).toHaveLength(0)

    // 2. Ask mode blocks hallucinated write tool_call
    modeCase = 'ask_write'
    step = 0
    aiStore.setAiMode('ask')
    await aiStore.sendChatMessage({ eventId: 'evt-turbo', prompt: 'Tag 27570', effectiveSystemPrompt: 'sys' })
    expect(recordStore.teamTags).toHaveLength(0)

    // 3. Turbo mode executes native tool_calls as user 'alice'
    modeCase = 'turbo_native'
    step = 0
    aiStore.setAiMode('turbo')
    await aiStore.sendChatMessage({ eventId: 'evt-turbo', prompt: 'Tag 27570', effectiveSystemPrompt: 'sys' })
    expect(recordStore.teamTags).toHaveLength(1)
    expect(recordStore.teamTags[0]?.tag).toBe('turbo-verified')
    const asstMsg = aiStore.getActiveThread('evt-turbo')?.messages.at(-1)
    expect(asstMsg?.turboActions?.[0]?.status).toBe('success')
    expect(asstMsg?.turboActions?.[0]?.actedAsUsername).toBe('alice')
  })

  it('executes 5 read-only query tools cleanly against store state', () => {
    const recordStore = useRecordStore()
    const pitStore = usePitScoutStore()
    const scheduleStore = useScheduleStore()
    const aiStore = useAiStore()

    pitStore.currentEventId = 'evt-read'
    recordStore.currentEventId = 'evt-read'
    aiStore.setMyTeamNumber('evt-read', 27570)
    recordStore.records = [
      {
        id: 'rec-r1',
        eventId: 'evt-read',
        scoutId: 'u1',
        scoutName: 'Alice',
        matchNumber: 3,
        teamNumber: 27570,
        autoScore: 14,
        teleopScore: 20,
        endgameScore: 10,
        totalScore: 44,
        notes: 'Good',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
    ]
    scheduleStore.schedules = [
      { id: 's3', eventId: 'evt-read', matchNumber: 3, tournamentLevel: 'QUALIFICATION', red1: 27570, red2: 19600, blue1: 1111, blue2: 2222 }
    ]

    const overview = executeReadTool({ eventId: 'evt-read', name: 'get_event_overview', args: {} })
    expect(overview.ok).toBe(true)
    expect((overview.data as any).myTeamNumber).toBe(27570)

    const profile = executeReadTool({ eventId: 'evt-read', name: 'get_team_profile', args: { teamNumber: 27570 } })
    expect(profile.ok).toBe(true)
    expect((profile.data as any).matchRecords).toHaveLength(1)

    const search = executeReadTool({ eventId: 'evt-read', name: 'search_records', args: { teamNumber: 27570, matchNumber: 3 } })
    expect(search.ok).toBe(true)
    expect((search.data as any).records[0].id).toBe('rec-r1')

    const sched = executeReadTool({ eventId: 'evt-read', name: 'get_schedule', args: { teamNumber: 27570 } })
    expect(sched.ok).toBe(true)
    expect((sched.data as any).matches).toHaveLength(1)

    const playoff = executeReadTool({ eventId: 'evt-read', name: 'get_playoff_state', args: {} })
    expect(playoff.ok).toBe(true)
    expect((playoff.data as any).bracketSize).toBeDefined()
  })

  it('enforces risk-tiered classification, pre-flight atomicity, reverse-order runtime rollback, and LWW single-turn Undo (including custom field failure)', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-host', username: 'captain', token: 'jwt-host' } })
    const eventStore = useEventStore()
    eventStore.$patch({
      events: [{ id: 'evt-atom', name: 'Atom Event', inviteCode: 'ATOM', hostId: 'u-host' }],
      currentEvent: { id: 'evt-atom', name: 'Atom Event', inviteCode: 'ATOM', hostId: 'u-host' }
    })

    const recordStore = useRecordStore()
    const pitStore = usePitScoutStore()
    const customFieldsStore = useCustomFieldsStore()
    const aiStore = useAiStore()
    pitStore.currentEventId = 'evt-atom'

    // 1. Risk classification checks
    expect(classifyToolBatch([{ callId: '1', name: 'get_team_profile', arguments: {} }]).requiresConfirmation).toBe(false)
    expect(classifyToolBatch([{ callId: '1', name: 'playoff_configure', arguments: {} }, { callId: '2', name: 'playoff_save_scenario', arguments: {} }]).requiresConfirmation).toBe(false)
    expect(classifyToolBatch([{ callId: '1', name: 'add_tag', arguments: {} }]).requiresConfirmation).toBe(false)
    expect(classifyToolBatch([{ callId: '1', name: 'ban_team', arguments: {} }]).reason).toBe('destructive')
    const bulkClass = classifyToolBatch([
      { callId: '1', name: 'add_tag', arguments: {} },
      { callId: '2', name: 'set_my_team', arguments: {} }
    ])
    expect(bulkClass.requiresConfirmation).toBe(true)
    expect(bulkClass.reason).toBe('bulk')

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/custom-fields') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body || '{}'))
        return new Response(
          JSON.stringify({
            id: 'cf-atom-1',
            eventId: 'evt-atom',
            ...b,
            optionsJson: b.options ? JSON.stringify(b.options) : null,
            configJson: JSON.stringify({ inputMode: 'slider' }),
            orderSeq: 0,
            isActive: true
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('/custom-fields/') && init?.method === 'PUT') {
        const b = JSON.parse(String(init.body || '{}'))
        return new Response(JSON.stringify({ ...b }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/teams/27570/tags') && init?.method === 'POST') {
        const b = JSON.parse(String(init.body || '{}'))
        return new Response(JSON.stringify({ id: 'tg-1', eventId: 'evt-atom', teamNumber: 27570, tag: b.tag, color: b.color, isPreset: false }), { status: 200 })
      }
      if (url === '/api/events/evt-atom/ai-threads') {
        return new Response(JSON.stringify({ id: 'th-atom', eventId: 'evt-atom', title: 'Atom', personaId: 'strategist', pinned: false, messages: [] }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }))

    // 2. Pre-flight failure in batch: ZERO mutations occur
    const preflightFail = await executeAtomicToolBatch({
      eventId: 'evt-atom',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'set_my_team', teamNumber: 27570 },
        { type: 'create_match_record', matchNumber: 0, teamNumber: 0 } // invalid!
      ]
    })
    expect(preflightFail.allSucceeded).toBe(false)
    expect(aiStore.getMyTeamNumber('evt-atom')).toBeNull()

    // 3. Mid-batch runtime failure rolls back earlier mutations in reverse order
    const addRecordSpy = vi.spyOn(pitStore, 'saveRecord').mockRejectedValueOnce(new Error('Disk I/O failed'))
    const runtimeFail = await executeAtomicToolBatch({
      eventId: 'evt-atom',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'set_my_team', teamNumber: 27570 },
        { type: 'create_match_record', matchNumber: 4, teamNumber: 27570, autoLeave: true },
        { type: 'upsert_pit_record', teamNumber: 27570, claimedAutoScore: 10 }
      ]
    })
    addRecordSpy.mockRestore()
    expect(runtimeFail.allSucceeded).toBe(false)
    expect(runtimeFail.rolledBack).toBe(true)
    expect(runtimeFail.results[0]?.status).toBe('rolled_back')
    expect(runtimeFail.results[1]?.status).toBe('rolled_back')
    expect(runtimeFail.results[2]?.status).toBe('error')
    expect(aiStore.getMyTeamNumber('evt-atom')).toBeNull()
    expect(recordStore.activeRecords).toHaveLength(0)

    // 4. Confirmation Card -> Confirm -> LWW Undo (with pitScout.softDeleteRecord & customFields optionsJson/configJson)
    await aiStore.fetchProfiles().catch(() => {})
    aiStore.profiles = [{ id: 'p-h', name: 'H', presetId: 'openai', protocol: 'OPENAI', apiKeyEncrypted: 'sk****1', hasApiKey: true, baseUrl: 'https://api.openai.com/v1', modelName: 'gpt-4o', customModels: [], systemPrompt: '', temperature: 0.4, maxTokens: 4096, enableThinking: false, thinkingBudget: 4096, anthropicVersion: '2023-06-01', maxContextMsgs: 16, proxyHost: '', proxyPort: null, isActive: true }]
    aiStore.activeProfileId = 'p-h'
    await aiStore.createThread('evt-atom')

    let streamTurn = 0
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/ai/chat/stream') {
        streamTurn++
        if (streamTurn === 1) {
          return makeSseResponse([
            `data: ${JSON.stringify({
              tool_calls: [
                { id: 'c_pit', name: 'upsert_pit_record', arguments: JSON.stringify({ teamNumber: 27570, claimedAutoScore: 15 }) },
                { id: 'c_rec', name: 'create_match_record', arguments: JSON.stringify({ matchNumber: 2, teamNumber: 27570, autoLeave: true }) }
              ]
            })}\n\n`,
            'data: [DONE]\n\n'
          ])
        }
        return makeSseResponse(['data: {"text":"Both saved."}\n\ndata: [DONE]\n\n'])
      }
      if (url.includes('/ai-threads/')) {
        return new Response(JSON.stringify({ id: 'th-atom' }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 })
    }))

    aiStore.setAiMode('turbo')
    await aiStore.sendChatMessage({ eventId: 'evt-atom', prompt: 'Save pit and match', effectiveSystemPrompt: 'sys' })
    const pausedMsg = aiStore.getActiveThread('evt-atom')?.messages.at(-1)!
    expect(pausedMsg.pendingConfirmation?.status).toBe('pending')
    expect(pausedMsg.pendingConfirmation?.reason).toBe('bulk')
    expect(pitStore.activeRecords).toHaveLength(0)

    // Confirm executes batch & resumes ReAct; second concurrent call returns false
    const pConf1 = aiStore.confirmPendingToolTurn({ eventId: 'evt-atom', messageId: pausedMsg.id })
    const pConf2 = await aiStore.confirmPendingToolTurn({ eventId: 'evt-atom', messageId: pausedMsg.id })
    expect(pConf2).toBe(false)
    expect(await pConf1).toBe(true)

    expect(pitStore.activeRecords).toHaveLength(1)
    expect(recordStore.activeRecords).toHaveLength(1)
    expect(pausedMsg.undoAvailable).toBe(true)
    expect(pausedMsg.content).toContain('Both saved.')

    // Undo restores pit (via softDeleteRecord) and match record (tombstone)
    const undoOk = await aiStore.undoTurboTurn({ eventId: 'evt-atom', messageId: pausedMsg.id })
    expect(undoOk).toBe(true)
    expect(pitStore.activeRecords).toHaveLength(0)
    expect(recordStore.activeRecords).toHaveLength(0)
    expect(pausedMsg.undone).toBe(true)
    expect(pausedMsg.undoAvailable).toBe(false)
    expect(pausedMsg.turboActions?.every(a => a.status === 'rolled_back')).toBe(true)

    // 5. Undo failure on custom field keeps undoAvailable: true & undone: false
    const existingCf = await customFieldsStore.createField('evt-atom', {
      name: 'Rating',
      target: 'MATCH',
      phase: 'overall',
      fieldKey: 'rating_cf',
      fieldType: 'select',
      options: [{ label: 'High', value: 'high' }],
      optionsJson: JSON.stringify([{ label: 'High', value: 'high' }]),
      configJson: JSON.stringify({ selectStyle: 'chips' }),
      isActive: true
    }).catch(() => null)
    // Inject locally if mocked fetch returned minimal object
    if (!existingCf) {
      customFieldsStore.fieldsByEvent['evt-atom'] = [{
        id: 'cf-x',
        eventId: 'evt-atom',
        name: 'Rating',
        target: 'MATCH',
        phase: 'overall',
        fieldKey: 'rating_cf',
        fieldType: 'select',
        optionsJson: JSON.stringify([{ label: 'High', value: 'high' }]),
        configJson: JSON.stringify({ selectStyle: 'chips' }),
        required: false,
        orderSeq: 0,
        isActive: true
      }]
    }
    const delBatch = await executeAtomicToolBatch({
      eventId: 'evt-atom',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'delete_custom_field', fieldKey: 'rating_cf' }]
    })
    expect(delBatch.allSucceeded).toBe(true)
    const thread = aiStore.getActiveThread('evt-atom')!
    thread.messages.push({
      id: 'asst-cf-undo',
      role: 'assistant',
      content: 'Deleted field.',
      undoAvailable: true,
      undone: false,
      undoSnapshot: delBatch.undoSnapshot,
      turboActions: delBatch.results
    })
    vi.spyOn(customFieldsStore, 'createField').mockRejectedValueOnce(new Error('Offline'))
    const cfUndoOk = await aiStore.undoTurboTurn({ eventId: 'evt-atom', messageId: 'asst-cf-undo' })
    expect(cfUndoOk).toBe(false)
    const cfMsg = thread.messages.find(m => m.id === 'asst-cf-undo')!
    expect(cfMsg.undoAvailable).toBe(true)
    expect(cfMsg.undone).toBe(false)
  })

  it('rejectPendingToolTurn transitions pending card to rejected cleanly without mutating or calling LLM', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-1', username: 'alice', token: 'jwt-1' } })
    const aiStore = useAiStore()
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'th-rej' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)

    aiStore.threadsByEvent['evt-rej'] = [{ id: 'th-rej', eventId: 'evt-rej', title: 'R', personaId: 'strategist', pinned: false, messageCount: 1, lastMessagePreview: '' }]
    aiStore.activeThreadIdByEvent['evt-rej'] = 'th-rej'
    aiStore.threadDetailsById['th-rej'] = {
      id: 'th-rej',
      eventId: 'evt-rej',
      title: 'R',
      personaId: 'strategist',
      pinned: false,
      contextConfig: { enabled: true, sections: { rankings: true, schedule: true, pit: true, matches: true, tags: true }, focusTeams: [], focusMatch: null },
      messages: [
        {
          id: 'm-rej',
          role: 'assistant',
          content: '',
          turboActions: [{ id: 'a1', callId: 'c1', type: 'ban_team', status: 'awaiting_confirmation', summary: 'Ban #111' }],
          pendingConfirmation: {
            id: 'conf-1',
            reason: 'destructive',
            status: 'pending',
            reactStep: 0,
            assistantToolCalls: [{ id: 'c1', name: 'ban_team', arguments: '{"teamNumber":111}' }],
            actions: [{ callId: 'c1', name: 'ban_team', arguments: { teamNumber: 111 }, summary: 'Ban #111', riskTier: 'confirm_required' }],
            createdAt: ''
          }
        }
      ]
    }

    const ok = await aiStore.rejectPendingToolTurn({ eventId: 'evt-rej', messageId: 'm-rej' })
    expect(ok).toBe(true)
    const msg = aiStore.threadDetailsById['th-rej']!.messages[0]!
    expect(msg.pendingConfirmation?.status).toBe('rejected')
    expect(msg.turboActions?.[0]?.status).toBe('rejected')
    expect(fetchSpy.mock.calls.some(c => c[0] === '/api/ai/chat/stream')).toBe(false)
  })

  it('marks html[data-ai-dock-overlay=true] in focus/expanded mode so Inbox FAB does not cover Send button', async () => {
    const origInnerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })

    try {
      const aiStore = useAiStore()
      aiStore.setDockOpen(true)
      aiStore.setDockExpanded(false)

      const wrapper = track(
        mount(AiCopilotDock, {
          props: { eventId: 'evt-dock' },
          global: {
            plugins: [i18n],
            stubs: { AiCopilotWorkspace: true }
          }
        })
      )

      await nextTick()
      expect(document.documentElement.dataset.aiDockOverlay).toBeUndefined()

      aiStore.setDockExpanded(true)
      await nextTick()
      expect(document.documentElement.dataset.aiDockOverlay).toBe('true')

      aiStore.setDockExpanded(false)
      await nextTick()
      expect(document.documentElement.dataset.aiDockOverlay).toBeUndefined()

      Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true, writable: true })
      window.dispatchEvent(new Event('resize'))
      await nextTick()
      expect(document.documentElement.dataset.aiDockOverlay).toBe('true')

      wrapper.unmount()
      expect(document.documentElement.dataset.aiDockOverlay).toBeUndefined()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, configurable: true, writable: true })
    }
  })

  it('navigates directly to /event/:eventId/team/:teamNumber when clicking a team chip in AI reply', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-1', username: 'alice', token: 'jwt-1' } })

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url === '/api/users/u-1/ai-profiles') {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      if (url === '/api/events/evt-nav/ai-threads') {
        return new Response(JSON.stringify([]), { status: 200 })
      }
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/event/:eventId', name: 'event', component: { template: '<div />' } },
        { path: '/event/:eventId/team/:teamNumber', name: 'team-detail', component: { template: '<div />' } }
      ]
    })
    await router.push('/event/evt-nav?tab=rankings')
    await router.isReady()
    const pushSpy = vi.spyOn(router, 'push')

    const aiStore = useAiStore()
    const navStore = useNavigationStore()
    aiStore.threadsByEvent['evt-nav'] = [
      {
        id: 'th-nav',
        eventId: 'evt-nav',
        title: 'Nav Test',
        personaId: 'strategist',
        pinned: false,
        messageCount: 1,
        lastMessagePreview: 'Team #27570'
      }
    ]
    aiStore.activeThreadIdByEvent['evt-nav'] = 'th-nav'
    aiStore.threadDetailsById['th-nav'] = {
      id: 'th-nav',
      eventId: 'evt-nav',
      title: 'Nav Test',
      personaId: 'strategist',
      pinned: false,
      contextConfig: {
        enabled: true,
        sections: { rankings: true, schedule: true, pit: true, matches: true, tags: true },
        focusTeams: [],
        focusMatch: null
      },
      messages: [
        {
          id: 'm-1',
          role: 'assistant',
          content: 'Recommend partnering with #27570 in playoffs.'
        }
      ]
    }

    const wrapper = track(
      mount(AiCopilotWorkspace, {
        props: { eventId: 'evt-nav', mode: 'dock' },
        global: {
          plugins: [i18n, router]
        }
      })
    )

    await nextTick()
    const chip = wrapper.find('[data-team="27570"]')
    expect(chip.exists()).toBe(true)
    await chip.trigger('click')

    expect(pushSpy).toHaveBeenCalledWith('/event/evt-nav/team/27570')
    expect(navStore.getEventPosition('evt-nav')?.teamNumber).toBe(27570)
  })

  it('exports clean markdown prose and action summaries via exportThreadToMarkdown', async () => {
    let exportedContent = ''
    const origCreateObjectURL = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    URL.createObjectURL = vi.fn((blob: Blob) => {
      void blob.text().then(t => {
        exportedContent = t
      })
      return 'blob:test'
    }) as any
    URL.revokeObjectURL = vi.fn()
    try {
      exportThreadToMarkdown({
        eventName: 'Regional',
        labels: { event: 'Event', persona: 'Persona', time: 'Time', reasoning: 'Reasoning', roleYou: 'You', roleCopilot: 'Copilot' },
        thread: {
          id: 'th-exp',
          eventId: 'evt-1',
          title: 'Export Test',
          personaId: 'strategist',
          pinned: false,
          contextConfig: { enabled: true, sections: { rankings: true, schedule: true, pit: true, matches: true, tags: true }, focusTeams: [], focusMatch: null },
          messages: [
            {
              id: 'a1',
              role: 'assistant',
              content: 'Prose reply.',
              turboActions: [{ id: 'act1', type: 'add_tag', status: 'success', summary: 'Added tag fast to #27570' }]
            }
          ]
        }
      })
      await new Promise(r => setTimeout(r, 10))
      expect(exportedContent).toContain('Prose reply.')
      expect(exportedContent).toContain('Added tag fast to #27570')
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevoke
    }
  })

  it('hardens preflight staging, contract checks, custom field rollback ID remapping, and tag color undo', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-host', username: 'captain', token: 'jwt-hardening' } })
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt-hard', name: 'Hardening', hostId: 'u-host', season: 2026 } as any
    const recordStore = useRecordStore()
    const customFieldsStore = useCustomFieldsStore()
    const aiStore = useAiStore()

    // Stateful mock backend for custom fields (enforces 404 on unknown ID) and tags/records
    let cfSeq = 0
    const serverFields = new Map<string, Record<string, any>>()
    const putIds: string[] = []
    const deleteIds: string[] = []

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase()
      if (url.endsWith('/custom-fields') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'))
        const id = `cf-${++cfSeq}`
        const created = { id, eventId: 'evt-hard', orderSeq: serverFields.size, isActive: true, ...body }
        serverFields.set(id, created)
        return new Response(JSON.stringify(created), { status: 201, headers: { 'Content-Type': 'application/json' } })
      }
      const cfItemMatch = url.match(/\/custom-fields\/([^/]+)$/)
      if (cfItemMatch && method === 'PUT') {
        const id = decodeURIComponent(cfItemMatch[1]!)
        putIds.push(id)
        if (!serverFields.has(id)) {
          return new Response(JSON.stringify({ error: 'Custom field not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
        }
        const patch = JSON.parse(String(init?.body || '{}'))
        const updated = { ...serverFields.get(id), ...patch, id }
        serverFields.set(id, updated)
        return new Response(JSON.stringify(updated), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (cfItemMatch && method === 'DELETE') {
        const id = decodeURIComponent(cfItemMatch[1]!)
        deleteIds.push(id)
        if (!serverFields.has(id)) {
          return new Response(JSON.stringify({ error: 'Custom field not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
        }
        serverFields.delete(id)
        return new Response(JSON.stringify({ success: true, id }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/tags') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'))
        return new Response(
          JSON.stringify({
            id: 'tg-fast',
            eventId: 'evt-hard',
            teamNumber: 27570,
            tag: body.tag,
            color: body.color,
            isPreset: false,
            createdBy: 'u-host'
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))

    // 1. Same-batch match record create -> update (moving coordinates) -> delete succeeds atomically
    const matchChainRes = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'create_match_record', matchNumber: 3, teamNumber: 27570, autoLeave: true, teleopBalls: 4 },
        { type: 'update_match_record', matchNumber: 3, teamNumber: 27570, patch: { matchNumber: 7, notes: 'moved' } },
        { type: 'delete_match_record', matchNumber: 7, teamNumber: 27570 }
      ]
    })
    expect(matchChainRes.allSucceeded).toBe(true)
    expect(recordStore.activeRecords).toHaveLength(0)

    // 2. Same-batch double delete and delete -> update fail in PREFLIGHT with zero mutations
    recordStore.records = [{
      id: 'rec-seed',
      eventId: 'evt-hard',
      scoutId: 'u-host',
      scoutName: 'captain',
      matchNumber: 5,
      teamNumber: 27570,
      autoScore: 3,
      teleopScore: 8,
      endgameScore: 0,
      totalScore: 11,
      notes: 'seed',
      rawData: JSON.stringify({ autoLeave: true, teleopCycles: [4] }),
      syncStatus: 'SYNCED',
      createdAt: '',
      updatedAt: '',
      isBroken: false,
      isDeleted: false,
      version: 1
    }]
    expect(recordStore.activeRecords).toHaveLength(1)

    const doubleDelRes = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'set_my_team', teamNumber: 27570 },
        { type: 'delete_match_record', recordId: 'rec-seed' },
        { type: 'delete_match_record', recordId: 'rec-seed' }
      ]
    })
    expect(doubleDelRes.allSucceeded).toBe(false)
    expect(doubleDelRes.rolledBack).toBe(false)
    expect(aiStore.getMyTeamNumber('evt-hard')).toBeNull()
    expect(recordStore.activeRecords).toHaveLength(1)

    const delThenUpdRes = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'set_my_team', teamNumber: 19600 },
        { type: 'delete_match_record', matchNumber: 5, teamNumber: 27570 },
        { type: 'update_match_record', matchNumber: 5, teamNumber: 27570, patch: { notes: 'after delete' } }
      ]
    })
    expect(delThenUpdRes.allSucceeded).toBe(false)
    expect(delThenUpdRes.rolledBack).toBe(false)
    expect(aiStore.getMyTeamNumber('evt-hard')).toBeNull()
    expect(recordStore.activeRecords).toHaveLength(1)

    // 3. Duplicate (target, fieldKey) fails in preflight (both same-batch and vs existing store)
    const dupBatchCf = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'set_my_team', teamNumber: 27570 },
        { type: 'create_custom_field', name: 'A', target: 'MATCH', fieldType: 'number', fieldKey: 'dup_key' },
        { type: 'create_custom_field', name: 'B', target: 'MATCH', fieldType: 'number', fieldKey: 'dup_key' }
      ]
    })
    expect(dupBatchCf.allSucceeded).toBe(false)
    expect(dupBatchCf.rolledBack).toBe(false)
    expect(aiStore.getMyTeamNumber('evt-hard')).toBeNull()
    expect(customFieldsStore.getFields('evt-hard')).toHaveLength(0)

    customFieldsStore.fieldsByEvent['evt-hard'] = [{
      id: 'cf-team-existing',
      eventId: 'evt-hard',
      name: 'Team Power',
      target: 'TEAM',
      phase: 'overall',
      fieldKey: 'team_power',
      fieldType: 'formula',
      formulaExpr: 'avgTotal',
      required: false,
      orderSeq: 0,
      isActive: true
    }]
    expect(customFieldsStore.getFields('evt-hard')).toHaveLength(1)

    const dupExistingCf = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'create_custom_field', name: 'Team Power Dup', target: 'TEAM', fieldType: 'formula', fieldKey: 'team_power', formulaExpr: 'avgTotal' }
      ]
    })
    expect(dupExistingCf.allSucceeded).toBe(false)
    expect(dupExistingCf.rolledBack).toBe(false)

    // 4. update_custom_field rejecting non-formula fieldType on TEAM target fails in preflight
    const badTeamTypeRes = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'update_custom_field', fieldKey: 'team_power', patch: { fieldType: 'number' } }
      ]
    })
    expect(badTeamTypeRes.allSucceeded).toBe(false)
    expect(badTeamTypeRes.rolledBack).toBe(false)
    expect(badTeamTypeRes.results[0]?.error).toContain('formula')

    // 5. rollbackUndoSnapshot remaps recreated custom field ID (cf-1 -> cf-2) across create -> update -> delete
    customFieldsStore.fieldsByEvent['evt-hard'] = []
    putIds.length = 0
    deleteIds.length = 0
    const cfChainBatch = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [
        { type: 'create_custom_field', name: 'Eff', target: 'MATCH', fieldType: 'formula', fieldKey: 'eff_remap', formulaExpr: 'match.autoScore + match.teleopScore' },
        { type: 'update_custom_field', fieldKey: 'eff_remap', patch: { name: 'Eff V2', formulaExpr: 'match.autoScore * 2' } },
        { type: 'delete_custom_field', fieldKey: 'eff_remap' }
      ]
    })
    expect(cfChainBatch.allSucceeded).toBe(true)
    expect(cfSeq).toBe(1) // created as cf-1
    expect(serverFields.size).toBe(0)
    expect(cfChainBatch.undoSnapshot).toBeDefined()

    putIds.length = 0
    deleteIds.length = 0
    const rollbackRes = await rollbackUndoSnapshot(cfChainBatch.undoSnapshot!)
    expect(rollbackRes).toEqual({ ok: true })
    expect(cfSeq).toBe(2) // recreated as cf-2
    expect(putIds).toEqual(['cf-2'])
    expect(deleteIds).toEqual(['cf-2'])
    expect(serverFields.size).toBe(0)
    expect(customFieldsStore.getFields('evt-hard')).toHaveLength(0)

    // 6. add_tag color overwrite captures previous color and restores it on rollback
    recordStore.teamTags = [{
      id: 'tg-fast',
      eventId: 'evt-hard',
      teamNumber: 27570,
      tag: 'fast',
      color: 'red',
      isPreset: false,
      createdBy: 'u-host'
    }]
    const tagBatch = await executeAtomicToolBatch({
      eventId: 'evt-hard',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'add_tag', teamNumber: 27570, tag: 'fast', color: 'green' }]
    })
    expect(tagBatch.allSucceeded).toBe(true)
    expect(recordStore.teamTags.find(t => t.tag === 'fast')?.color).toBe('green')
    expect(tagBatch.undoSnapshot).toBeDefined()

    const tagRollback = await rollbackUndoSnapshot(tagBatch.undoSnapshot!)
    expect(tagRollback).toEqual({ ok: true })
    expect(recordStore.teamTags.find(t => t.tag === 'fast')?.color).toBe('red')
  })

  it('rejects ambiguous fieldKey across targets on update/delete custom field and targets exact match when target is specified', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-host', username: 'captain', token: 'jwt-ambig' } })
    const customFieldsStore = useCustomFieldsStore()

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase()
      const cfItemMatch = url.match(/\/custom-fields\/([^/]+)$/)
      if (cfItemMatch && method === 'PUT') {
        return new Response(JSON.stringify(JSON.parse(String(init?.body || '{}'))), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (cfItemMatch && method === 'DELETE') {
        return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))

    customFieldsStore.fieldsByEvent['evt-ambig'] = [
      {
        id: 'cf-match-eff',
        eventId: 'evt-ambig',
        name: 'Match Eff',
        target: 'MATCH',
        phase: 'overall',
        fieldKey: 'eff',
        fieldType: 'number',
        required: false,
        orderSeq: 0,
        isActive: true
      },
      {
        id: 'cf-team-eff',
        eventId: 'evt-ambig',
        name: 'Team Eff',
        target: 'TEAM',
        phase: 'overall',
        fieldKey: 'eff',
        fieldType: 'formula',
        formulaExpr: 'match.avgRating',
        required: false,
        orderSeq: 1,
        isActive: true
      }
    ]

    // Tool schemas expose optional `target` for disambiguation
    const tools = getToolsForMode('turbo', true, 'en')
    const updSchema = tools.find(t => t.name === 'update_custom_field')!.parameters as any
    const delSchema = tools.find(t => t.name === 'delete_custom_field')!.parameters as any
    expect(updSchema.properties.target).toBeDefined()
    expect(delSchema.properties.target).toBeDefined()

    // Ambiguous update omitting target/id must fail without mutating either field
    const ambigUpd = await executeAtomicToolBatch({
      eventId: 'evt-ambig',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'update_custom_field', fieldKey: 'eff', patch: { name: 'Should Not Apply' } }]
    })
    expect(ambigUpd.allSucceeded).toBe(false)
    expect(ambigUpd.results[0]?.error).toMatch(/ambiguous|multiple/i)
    expect(customFieldsStore.getFields('evt-ambig').map(f => f.name)).toEqual(['Match Eff', 'Team Eff'])

    // Ambiguous delete omitting target/id must fail without deleting either field
    const ambigDel = await executeAtomicToolBatch({
      eventId: 'evt-ambig',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'delete_custom_field', fieldKey: 'eff' }]
    })
    expect(ambigDel.allSucceeded).toBe(false)
    expect(ambigDel.results[0]?.error).toMatch(/ambiguous|multiple/i)
    expect(customFieldsStore.getFields('evt-ambig')).toHaveLength(2)

    // Disambiguated update with target='TEAM' (and case-insensitive fieldKey) updates ONLY cf-team-eff
    const targetedUpd = await executeAtomicToolBatch({
      eventId: 'evt-ambig',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'update_custom_field', fieldKey: 'EFF', target: 'TEAM', patch: { name: 'Team Eff V2' } }]
    })
    expect(targetedUpd.allSucceeded).toBe(true)
    expect(customFieldsStore.getFields('evt-ambig').find(f => f.id === 'cf-match-eff')?.name).toBe('Match Eff')
    expect(customFieldsStore.getFields('evt-ambig').find(f => f.id === 'cf-team-eff')?.name).toBe('Team Eff V2')

    // Disambiguated delete with target='TEAM' deletes ONLY cf-team-eff
    const targetedDel = await executeAtomicToolBatch({
      eventId: 'evt-ambig',
      userId: 'u-host',
      username: 'captain',
      isHost: true,
      locale: 'en',
      actions: [{ type: 'delete_custom_field', fieldKey: 'eff', target: 'TEAM' }]
    })
    expect(targetedDel.allSucceeded).toBe(true)
    expect(customFieldsStore.getFields('evt-ambig').map(f => f.id)).toEqual(['cf-match-eff'])
  })
})
