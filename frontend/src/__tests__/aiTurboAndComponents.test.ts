import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import { i18n } from '@/i18n'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useScheduleStore } from '@/stores/schedule'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useAiStore } from '@/stores/ai'
import {
  AI_TOOL_DEFINITIONS,
  executeAtomicToolBatch,
  executeTurboActions
} from '@/components/ai/turboAgent'
import { buildStaticSystemPrefix } from '@/components/ai/personas'
import AiChatComposer from '@/components/ai/AiChatComposer.vue'
import AiModelChipInput from '@/components/ai/settings/AiModelChipInput.vue'
import AiModelQuickSwitcher from '@/components/ai/workspace/AiModelQuickSwitcher.vue'
import AiTeamHoverCard from '@/components/ai/workspace/AiTeamHoverCard.vue'
import AiVoiceCallOverlay from '@/components/ai/voice/AiVoiceCallOverlay.vue'
import AiCopilotWorkspace from '@/components/ai/AiCopilotWorkspace.vue'
import { resolveVoiceCapability } from '@/components/ai/voice/voiceCatalog'
import { useAiVoiceSession } from '@/components/ai/voice/useAiVoiceSession'
import type { AiChatThread, AiProviderProfile } from '@/types'

const mockRouterPush = vi.fn()
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockRouterPush }),
  useRoute: () => ({ query: { tab: 'rankings' } })
}))

function makeProfile(overrides: Partial<AiProviderProfile> = {}): AiProviderProfile {
  return {
    id: 'p-oa',
    name: 'OpenAI',
    presetId: 'openai',
    protocol: 'OPENAI',
    apiKeyEncrypted: 'sk****1234',
    hasApiKey: true,
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o',
    customModels: ['gpt-4o', 'gpt-4.1'],
    systemPrompt: '',
    temperature: 0.4,
    maxTokens: 4096,
    enableThinking: false,
    thinkingBudget: 4096,
    anthropicVersion: '2023-06-01',
    maxContextMsgs: 16,
    proxyHost: '',
    proxyPort: null,
    isActive: true,
    ...overrides
  }
}

describe('Turbo Agent branches, AiChatComposer, AiVoiceCallOverlay & AiCopilotWorkspace', () => {
  const originalLocale = i18n.global.locale.value
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    mockRouterPush.mockClear()
    i18n.global.locale.value = 'en'
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    i18n.global.locale.value = originalLocale
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('builds cache-stable static system prefix without sp27-action and exposes unified AI_TOOL_DEFINITIONS', () => {
    const zhPrompt = buildStaticSystemPrefix({ personaId: 'strategist', aiMode: 'turbo', isHost: true, locale: 'zh' })
    expect(zhPrompt).toContain('TURBO')
    expect(zhPrompt).not.toContain('sp27-action')

    const enPrompt = buildStaticSystemPrefix({ personaId: 'strategist', aiMode: 'turbo', isHost: false, locale: 'en' })
    expect(enPrompt).toContain('Event Member')
    expect(enPrompt).not.toContain('sp27-action')
    expect(AI_TOOL_DEFINITIONS.length).toBe(25)
  })

  it('executes all Turbo action validation, permission & edge branches', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-scout', username: 'alice', token: 'jwt-a' } })

    const recordStore = useRecordStore()
    const pitStore = usePitScoutStore()
    const scheduleStore = useScheduleStore()
    const customFieldsStore = useCustomFieldsStore()
    const aiStore = useAiStore()

    pitStore.currentEventId = 'evt-turbo'
    recordStore.records = [
      {
        id: 'rec-own',
        eventId: 'evt-turbo',
        scoutId: 'u-scout',
        scoutName: 'alice',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 8,
        teleopScore: 10,
        endgameScore: 5,
        totalScore: 23,
        notes: 'Initial',
        rawData: JSON.stringify({ autoLeave: true, autoBalls: 1, teleopCycles: [5], teleopPark: true }),
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      },
      {
        id: 'rec-other',
        eventId: 'evt-turbo',
        scoutId: 'u-other',
        scoutName: 'bob',
        matchNumber: 2,
        teamNumber: 19600,
        autoScore: 5,
        teleopScore: 5,
        endgameScore: 0,
        totalScore: 10,
        notes: 'Bob',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
    ]
    recordStore.teamTags = [
      { id: 'tg-other', eventId: 'evt-turbo', teamNumber: 27570, tag: 'locked', color: 'red', isPreset: false, createdBy: 'u-other' }
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/custom-fields') && init?.method === 'POST') {
          const b = JSON.parse(String(init.body || '{}'))
          return new Response(JSON.stringify({ id: 'cf-new', eventId: 'evt-turbo', ...b, orderSeq: 0, isActive: true }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' }
          })
        }
        if (url.includes('/custom-fields/') && init?.method === 'PUT') {
          const b = JSON.parse(String(init.body || '{}'))
          return new Response(JSON.stringify({ ...b }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          })
        }
        if (url.includes('/tags') && init?.method === 'POST') {
          const b = JSON.parse(String(init.body || '{}'))
          return new Response(
            JSON.stringify({
              id: 'tg-1',
              eventId: 'evt-turbo',
              teamNumber: 27570,
              tag: b.tag,
              color: b.color,
              isPreset: false,
              createdBy: 'u-scout'
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      })
    )

    // Non-host valid batch succeeds
    const validScoutRes = await executeAtomicToolBatch({
      eventId: 'evt-turbo',
      userId: 'u-scout',
      username: 'alice',
      isHost: false,
      locale: 'en',
      actions: [
        { type: 'add_tag', teamNumber: 27570, tag: 'clean-tag', color: 'unknown-color' },
        { type: 'create_match_record', matchNumber: 4, teamNumber: 27570, autoLeave: true, autoBalls: 2, teleopBalls: 6, flowerNectars: 2, flowerBottomBonusCount: 4, allianceColor: 'blue' },
        { type: 'update_match_record', matchNumber: 1, teamNumber: 27570, patch: { notes: 'Updated note', autoScore: 12 } },
        { type: 'upsert_pit_record', teamNumber: 27570, patch: { drivetrainType: 'swerve', claimedAutoScore: 15, claimedTeleopScore: 30, claimedTeleopPark: true, claimedFlowerNectars: 2, customFields: { intake: 'claw' } } },
        { type: 'set_my_team', teamNumber: 27570 },
        { type: 'set_my_team', teamNumber: null }
      ]
    })
    expect(validScoutRes.allSucceeded).toBe(true)
    expect(validScoutRes.results[1]?.summary).toContain('Total 35')
    expect(pitStore.activeRecords.find(p => p.teamNumber === 27570)?.claimedEndgameScore).toBe(9)
    expect(aiStore.getMyTeamNumber('evt-turbo')).toBeNull()

    // Non-host invalid / permission-denied actions fail pre-flight cleanly
    const invalidCases = [
      { type: 'add_tag', teamNumber: 27570, tag: 'bad.tag' },
      { type: 'add_tag', teamNumber: 0, tag: '' },
      { type: 'remove_tag', teamNumber: 27570, tag: 'locked' },
      { type: 'create_match_record', matchNumber: 0, teamNumber: 0 },
      { type: 'update_match_record', recordId: 'rec-other', patch: { notes: 'hack' } },
      { type: 'update_match_record', recordId: 'missing-id', patch: { notes: 'nope' } },
      { type: 'delete_match_record', recordId: 'rec-other' },
      { type: 'ban_team', teamNumber: 19600 },
      { type: 'unban_team', teamNumber: 19600 },
      { type: 'assign_scout', matchNumber: 1, station: 'red1', scoutId: 'self' },
      { type: 'create_custom_field', name: 'F', target: 'MATCH', fieldType: 'number' },
      { type: 'update_custom_field', id: 'cf-1', patch: { name: 'X' } },
      { type: 'delete_custom_field', id: 'cf-1' },
      { type: 'unknown_op' }
    ]
    for (const act of invalidCases) {
      const r = await executeTurboActions({
        eventId: 'evt-turbo',
        userId: 'u-scout',
        username: 'alice',
        isHost: false,
        locale: 'en',
        actions: [act]
      })
      expect(r[0]?.status).toBe('error')
    }

    // Host execution: invalid formula rejects cleanly; valid host batch succeeds
    vi.spyOn(scheduleStore, 'assignStation').mockResolvedValue(undefined as any)
    vi.spyOn(customFieldsStore, 'deleteField').mockResolvedValue(undefined as any)

    const badFormulaRes = await executeTurboActions({
      eventId: 'evt-turbo',
      userId: 'u-host',
      username: 'Host',
      isHost: true,
      locale: 'zh',
      actions: [{ type: 'create_custom_field', name: 'Bad Formula', target: 'TEAM', fieldType: 'formula', formulaExpr: '' }]
    })
    expect(badFormulaRes[0]?.status).toBe('error')

    const hostRes = await executeTurboActions({
      eventId: 'evt-turbo',
      userId: 'u-host',
      username: 'Host',
      isHost: true,
      locale: 'zh',
      actions: [
        { type: 'ban_team', teamNumber: 19600 },
        { type: 'unban_team', teamNumber: 19600 },
        { type: 'assign_scout', matchNumber: 5, station: 'red1', tournamentLevel: 'PLAYOFF', scoutName: 'bob' },
        { type: 'assign_scout', matchNumber: 5, station: 'red1', scoutName: null },
        { type: 'create_custom_field', name: 'Eff', target: 'MATCH', fieldType: 'formula', fieldKey: 'eff_score', formulaExpr: 'match.autoScore + match.teleopScore' },
        { type: 'update_custom_field', fieldKey: 'eff_score', patch: { name: 'Eff V2', formulaExpr: 'match.autoScore * 2' } },
        { type: 'delete_custom_field', fieldKey: 'eff_score' },
        { type: 'delete_match_record', recordId: 'rec-other' }
      ]
    })

    expect(hostRes.every(r => r.status === 'success')).toBe(true)
    expect(hostRes[2]!.summary).toContain('P5 red1')
    expect(hostRes[3]!.summary).toContain('清空')
  })

  it('handles AiChatComposer @team and /slash keyboard navigation, IME guard, and mode/thinking emits', async () => {
    const composer = track(
      mount(AiChatComposer, {
        props: {
          modelValue: '@275',
          isStreaming: false,
          knownTeams: [
            { teamNumber: 27570, name: 'BEAR' },
            { teamNumber: 27001, name: 'Test' },
            { teamNumber: 19600, name: 'Other' }
          ],
          aiMode: 'ask',
          thinkingMode: 'off'
        },
        global: { plugins: [i18n] }
      })
    )

    expect(composer.find('.composer-popover').exists()).toBe(true)
    const popItems = composer.findAll('.popover-item')
    expect(popItems).toHaveLength(1)
    expect(popItems[0]!.text()).toContain('#27570')

    const textarea = composer.find('textarea')
    await textarea.trigger('keydown', { key: 'Enter' })
    expect(composer.emitted('update:modelValue')?.[0]).toEqual(['#27570 '])
    expect(composer.emitted('addFocusTeam')?.[0]).toEqual([27570])

    // Slash command popover + ArrowDown + Tab selection
    await composer.setProps({ modelValue: '/p' })
    await nextTick()
    expect(composer.find('.composer-popover').text()).toContain('/pick')
    await textarea.trigger('keydown', { key: 'Tab' })
    const slashVal = composer.emitted('update:modelValue')?.at(-1)?.[0] as string
    expect(slashVal.length).toBeGreaterThan(10)

    // IME composing blocks Enter send
    await composer.setProps({ modelValue: 'Hello team' })
    await textarea.trigger('compositionstart')
    await textarea.trigger('keydown', { key: 'Enter' })
    expect(composer.emitted('send')).toBeUndefined()

    await textarea.trigger('compositionend')
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(composer.emitted('send')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter' })
    expect(composer.emitted('send')?.[0]).toEqual(['Hello team'])

    // Mode toggle & liquid thinking-intensity expansion box
    await composer.find('.mode-seg-btn.turbo').trigger('click')
    expect(composer.emitted('update:aiMode')?.[0]).toEqual(['turbo'])
    expect(composer.find('.thinking-select').exists()).toBe(false)
    const thinkingBtn = composer.find('.thinking-pill')
    expect(thinkingBtn.exists()).toBe(true)
    expect(composer.find('.thinking-popover').exists()).toBe(false)

    // Open expansion box, verify options & select 'high'
    await thinkingBtn.trigger('click')
    await nextTick()
    const thinkingPop = composer.find('.thinking-popover')
    expect(thinkingPop.exists()).toBe(true)
    expect((thinkingPop.element as HTMLElement).style.transformOrigin).toBe('bottom left')
    expect(thinkingPop.findAll('[role="option"]')).toHaveLength(4)
    await thinkingPop.find('[data-thinking-mode="high"]').trigger('click')
    await nextTick()
    expect(composer.emitted('update:thinkingMode')?.[0]).toEqual(['high'])
    expect(composer.find('.thinking-popover').exists()).toBe(false)

    // Keyboard navigation (ArrowDown + Enter) and Escape/outside-click dismissal
    await thinkingBtn.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    expect(composer.find('.thinking-popover').exists()).toBe(true)
    await thinkingBtn.trigger('keydown', { key: 'ArrowDown' })
    await thinkingBtn.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(composer.emitted('update:thinkingMode')?.[1]).toEqual(['low'])
    expect(composer.find('.thinking-popover').exists()).toBe(false)

    await thinkingBtn.trigger('click')
    await nextTick()
    expect(composer.find('.thinking-popover').exists()).toBe(true)
    await thinkingBtn.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(composer.find('.thinking-popover').exists()).toBe(false)

    await thinkingBtn.trigger('click')
    await nextTick()
    expect(composer.find('.thinking-popover').exists()).toBe(true)
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(composer.find('.thinking-popover').exists()).toBe(false)
  })

  it('handles AiVoiceCallOverlay settings drawer, custom model, global Space PTT, quickText & errors', async () => {
    const overlay = track(
      mount(AiVoiceCallOverlay, {
        props: {
          isActive: true,
          isMinimized: false,
          status: 'listening',
          engine: 'openai-realtime',
          capability: resolveVoiceCapability(makeProfile()),
          isNativeLive: true,
          inputMode: 'ptt',
          isMuted: false,
          isPttHolding: false,
          inputLevel: 0.4,
          outputLevel: 0,
          elapsedSeconds: 12,
          selectedModel: 'gpt-realtime',
          selectedVoice: 'alloy',
          sttHelperProfileId: '',
          sttHelpers: [makeProfile({ id: 'h-1', name: 'Helper' })],
          activeSttProfile: null,
          autoSpeakTurnVoice: true,
          forceOpenAiRealtime: false,
          canUseBrowserSpeechRec: true,
          liveUserTranscript: '',
          liveAssistantTranscript: '',
          lastCompletedTurn: { user: 'Hi', assistant: 'Hello' },
          errorMessage: 'Connection lost',
          goAwayWarning: 'Closing soon'
        },
        global: { plugins: [i18n] }
      })
    )

    expect(overlay.find('.voice-banner-warn').text()).toContain('Closing soon')
    expect(overlay.find('.voice-banner-error').text()).toContain('Connection lost')
    await overlay.find('.btn-retry-inline').trigger('click')
    expect(overlay.emitted('retry')).toHaveLength(1)

    // Open settings drawer and test model/custom model/voice change
    await overlay.findAll('.voice-hdr-btn')[0]!.trigger('click')
    expect(overlay.find('.voice-settings-panel').exists()).toBe(true)
    expect(overlay.find('select').exists()).toBe(false)
    await overlay.find('#voice-model-select').trigger('click')
    await overlay.find('.voice-select-popover .voice-select-option[data-value="__custom__"]').trigger('click')
    const customInput = overlay.find('.voice-custom-model-row input')
    expect(customInput.exists()).toBe(true)
    await customInput.setValue('gpt-realtime-custom')
    await overlay.find('.btn-voice-apply').trigger('click')
    expect(overlay.emitted('update:selectedModel')?.[0]).toEqual(['gpt-realtime-custom'])
    expect(overlay.emitted('applyAndReconnect')).toHaveLength(1)

    await overlay.find('#voice-speaker-select').trigger('click')
    await overlay.find('.voice-select-popover .voice-select-option[data-value="coral"]').trigger('click')
    expect(overlay.emitted('update:selectedVoice')?.[0]).toEqual(['coral'])

    // Spacebar global PTT
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
    expect(overlay.emitted('beginPtt')).toHaveLength(1)
    await overlay.setProps({ isPttHolding: true })
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }))
    expect(overlay.emitted('endPtt')).toHaveLength(1)

    // Quick text submit
    const quickInput = overlay.find('.voice-text-inject input')
    await quickInput.setValue('Check #27570')
    await overlay.find('.voice-text-inject').trigger('submit')
    expect(overlay.emitted('sendText')?.[0]).toEqual(['Check #27570'])
  })

  it('wires AiCopilotWorkspace context ribbon, starter cards, team click navigation & clear/export actions', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-w', username: 'coach', token: 'jwt-w' } })
    const eventStore = useEventStore()
    eventStore.setCurrentEvent({ id: 'evt-w', name: 'Worlds', inviteCode: 'WRLD', hostId: 'u-w' })
    const recordStore = useRecordStore()
    recordStore.records = [
      {
        id: 'rec-w-1',
        eventId: 'evt-w',
        scoutId: 'u-w',
        scoutName: 'coach',
        matchNumber: 1,
        teamNumber: 27570,
        autoScore: 15,
        teleopScore: 30,
        endgameScore: 10,
        totalScore: 55,
        notes: '',
        rawData: '{}',
        syncStatus: 'SYNCED',
        createdAt: '',
        updatedAt: '',
        isBroken: false,
        version: 1
      }
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/users/u-w/ai-profiles') {
          return new Response(JSON.stringify([makeProfile({ userId: 'u-w' })]), { status: 200 })
        }
        if (url === '/api/events/evt-w/ai-threads' && (!init?.method || init.method === 'GET')) {
          return new Response(
            JSON.stringify([{ id: 'th-w', eventId: 'evt-w', title: 'Chat', personaId: 'strategist', pinned: false, messageCount: 0, lastMessagePreview: '' }]),
            { status: 200 }
          )
        }
        if (url === '/api/events/evt-w/ai-threads/th-w' && (!init?.method || init.method === 'GET')) {
          return new Response(
            JSON.stringify({ id: 'th-w', eventId: 'evt-w', title: 'Chat', personaId: 'strategist', pinned: false, messages: [] }),
            { status: 200 }
          )
        }
        if (url === '/api/ai/chat/stream') {
          const enc = new TextEncoder()
          return new Response(
            new ReadableStream({
              start(ctrl) {
                ctrl.enqueue(enc.encode('data: {"text":"Pick #27570!"}\n\ndata: [DONE]\n\n'))
                ctrl.close()
              }
            }),
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
          )
        }
        return new Response(JSON.stringify({ id: 'th-w' }), { status: 200 })
      })
    )

    const ws = track(
      mount(AiCopilotWorkspace, {
        props: { eventId: 'evt-w', mode: 'dock' },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    const aiStore = useAiStore()
    expect(aiStore.activeProfile?.id).toBe('p-oa')
    expect(ws.find('.starter-card').exists()).toBe(true)

    // Update persona & myTeamInput via AiContextRibbon
    await ws.find('.persona-select').trigger('click')
    await ws.find('.persona-option[data-persona="brag_auditor"]').trigger('click')
    await flushPromises()
    expect(aiStore.getActiveThread('evt-w')?.personaId).toBe('brag_auditor')
    await ws.find('.my-team-box input').setValue('27570')
    expect(aiStore.getMyTeamNumber('evt-w')).toBe(27570)

    // Click starter card -> streams response -> renders team chip -> clicking team chip navigates
    await ws.findAll('.starter-card')[0]!.trigger('click')
    await flushPromises()

    const chip = ws.find('.team-chip[data-team="27570"]')
    expect(chip.exists()).toBe(true)
    await chip.trigger('click')
    expect(mockRouterPush).toHaveBeenCalledWith('/event/evt-w/team/27570')
  })

  it('prevents post-hangup TTS leak and stale STT/WebSpeech continuation when stopSession runs mid-flight (BUG #1)', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-v-turn', username: 'coach', token: 'jwt-turn' } })

    const aiStore = useAiStore()
    const deepseekProfile = makeProfile({
      id: 'p-ds-turn',
      protocol: 'OPENAI',
      presetId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      modelName: 'deepseek-chat'
    })
    const geminiSttHelper = makeProfile({
      id: 'p-gem-stt',
      protocol: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelName: 'gemini-flash-latest',
      isActive: false
    })
    aiStore.profiles = [deepseekProfile, geminiSttHelper]
    aiStore.activeProfileId = 'p-ds-turn'

    const thread: AiChatThread = {
      id: 'th-turn',
      eventId: 'evt-turn',
      title: 'Turn Voice',
      personaId: 'strategist',
      pinned: false,
      messages: [],
      contextConfig: {
        enabled: true,
        sections: { rankings: true, schedule: true, pit: true, matches: true, tags: true },
        focusTeams: [],
        focusMatch: null
      }
    }
    aiStore.threadsByEvent['evt-turn'] = [
      { id: thread.id, eventId: thread.eventId, title: thread.title, personaId: thread.personaId, pinned: false, messageCount: 0, lastMessagePreview: '' }
    ]
    aiStore.threadDetailsById[thread.id] = thread
    aiStore.activeThreadIdByEvent['evt-turn'] = thread.id

    const speakSpy = vi.fn()
    const cancelSpy = vi.fn()
    class FakeUtterance {
      text: string
      lang = ''
      rate = 1
      voice: any = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(t: string) {
        this.text = t
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'en-US', name: 'EN' }],
      speak: (u: FakeUtterance) => {
        speakSpy(u.text)
        u.onend?.()
      },
      cancel: cancelSpy
    })

    const audioRef: { cb: ((evt: any) => void) | null } = { cb: null }
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }]
        })
      }
    })
    class FakeAudioCtx {
      sampleRate = 16000
      state = 'running'
      resume = vi.fn().mockResolvedValue(undefined)
      close = vi.fn().mockResolvedValue(undefined)
      createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() })
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })
      createScriptProcessor = () => ({
        set onaudioprocess(fn: any) {
          audioRef.cb = fn
        },
        connect: vi.fn(),
        disconnect: vi.fn()
      })
    }
    vi.stubGlobal('AudioContext', FakeAudioCtx)

    const createDeferred = <T,>() => {
      let resolve!: (v: T) => void
      const promise = new Promise<T>(r => {
        resolve = r
      })
      return { promise, resolve }
    }
    let transcribeDef = createDeferred<Response>()
    let chatStreamDef = createDeferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url === '/api/ai/audio/transcribe') {
          transcribeDef = createDeferred<Response>()
          return await transcribeDef.promise
        }
        if (url === '/api/ai/chat/stream') {
          chatStreamDef = createDeferred<Response>()
          return await chatStreamDef.promise
        }
        return new Response(JSON.stringify({ id: 'th-turn' }), { status: 200 })
      })
    )

    const host = track(
      mount(
        {
          template: '<div></div>',
          setup() {
            return useAiVoiceSession({
              eventId: ref('evt-turn'),
              activeThread: ref(thread),
              buildEffectiveSystemPrompt: () => 'SYS',
              buildBriefContextLabel: () => '1T'
            })
          }
        },
        { global: { plugins: [i18n] } }
      )
    )
    const session = host.vm as any

    // 1. Positive precondition: active turn-voice call transcribes, streams reply, and speaks TTS
    await session.startSession()
    expect(session.isActive).toBe(true)
    expect(session.isNativeLive).toBe(false)
    await session.beginPtt()
    audioRef.cb?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) } })
    const pEndOk = session.endPtt()
    await flushPromises()
    transcribeDef.resolve(new Response(JSON.stringify({ text: 'Check 27570' }), { status: 200 }))
    await flushPromises()
    const enc = new TextEncoder()
    chatStreamDef.resolve(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode('data: {"text":"Team 27570 is strong."}\n\ndata: [DONE]\n\n'))
            c.close()
          }
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    )
    await pEndOk
    expect(speakSpy).toHaveBeenCalledTimes(1)
    expect(session.status).toBe('listening')

    // 2. Hangup while /api/ai/audio/transcribe is in flight -> no submit, no TTS, status stays idle
    speakSpy.mockClear()
    await session.beginPtt()
    audioRef.cb?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) } })
    const pEndAbortedStt = session.endPtt()
    await flushPromises()
    session.stopSession()
    expect(session.isActive).toBe(false)
    expect(session.status).toBe('idle')

    transcribeDef.resolve(new Response(JSON.stringify({ text: 'Late transcript' }), { status: 200 }))
    await pEndAbortedStt
    await flushPromises()
    expect(session.status).toBe('idle')
    expect(speakSpy).not.toHaveBeenCalled()

    // 3. Hangup while sendChatMessage stream is in flight -> aborts stream, no TTS leak, status stays idle
    await session.startSession()
    const stopStreamSpy = vi.spyOn(aiStore, 'stopStreaming')
    const pSend = session.sendTextInCall('Quick question')
    await flushPromises()
    session.stopSession()
    expect(stopStreamSpy).toHaveBeenCalledWith('th-turn')

    chatStreamDef.resolve(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode('data: {"text":"Should not speak."}\n\ndata: [DONE]\n\n'))
            c.close()
          }
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    )
    await pSend
    expect(speakSpy).not.toHaveBeenCalled()
    expect(session.status).toBe('idle')
  })

  it('sets explicit trigger-facing transformOrigin across AI popovers (AiChatComposer, AiModelChipInput, AiModelQuickSwitcher, AiTeamHoverCard)', async () => {
    // 1. AiChatComposer @team and /slash popovers -> bottom center
    const composer = track(
      mount(AiChatComposer, {
        props: {
          modelValue: '@275',
          isStreaming: false,
          knownTeams: [{ teamNumber: 27570, name: 'BEAR' }]
        },
        global: { plugins: [i18n] }
      })
    )
    const composerPop = composer.find('.composer-popover')
    expect(composerPop.exists()).toBe(true)
    expect((composerPop.element as HTMLElement).style.transformOrigin).toBe('bottom center')

    await composer.setProps({ modelValue: '/p' })
    await nextTick()
    const slashPop = composer.find('.composer-popover')
    expect(slashPop.exists()).toBe(true)
    expect((slashPop.element as HTMLElement).style.transformOrigin).toBe('bottom center')

    // 2. AiModelChipInput fetched-models-drawer -> top center
    const chipInput = track(
      mount(AiModelChipInput, {
        props: {
          modelValue: '',
          protocol: 'OPENAI',
          customModels: [],
          combinedDatalistModels: [],
          fetchedModels: ['gpt-4o'],
          showPicker: true,
          isFetchingModels: false
        },
        global: { plugins: [i18n] }
      })
    )
    const chipDrawer = chipInput.find('.fetched-models-drawer')
    expect(chipDrawer.exists()).toBe(true)
    expect((chipDrawer.element as HTMLElement).style.transformOrigin).toBe('top center')

    // 3. AiModelQuickSwitcher -> top left
    const switcher = track(
      mount(AiModelQuickSwitcher, {
        props: {
          profiles: [makeProfile()],
          activeProfile: makeProfile()
        },
        global: { plugins: [i18n] }
      })
    )
    await switcher.find('.model-switcher-pill').trigger('click')
    await nextTick()
    const quickPop = switcher.find('.model-quick-popover')
    expect(quickPop.exists()).toBe(true)
    expect((quickPop.element as HTMLElement).style.transformOrigin).toBe('top left')

    // 4. AiTeamHoverCard -> top left
    const hoverCard = track(
      mount(AiTeamHoverCard, {
        props: {
          preview: {
            teamNumber: 27570,
            left: 120,
            top: 240,
            tags: ['Fast']
          }
        },
        global: { plugins: [i18n] }
      })
    )
    const hoverEl = hoverCard.find('.team-hover-card')
    expect(hoverEl.exists()).toBe(true)
    expect((hoverEl.element as HTMLElement).style.transformOrigin).toBe('top left')

    // 5. AiChatComposer thinking-popover -> bottom left
    await composer.find('.thinking-pill').trigger('click')
    await nextTick()
    const thinkingPopEl = composer.find('.thinking-popover')
    expect(thinkingPopEl.exists()).toBe(true)
    expect((thinkingPopEl.element as HTMLElement).style.transformOrigin).toBe('bottom left')
  })

  it('ignores Enter keydown during Safari IME fallback (keyCode 229) without emitting send', async () => {
    const composer = track(mount(AiChatComposer, {
      props: {
        modelValue: '你好',
        isStreaming: false,
        knownTeams: [],
        aiMode: 'ask',
        thinkingMode: 'off'
      },
      global: { plugins: [i18n] }
    }))

    const textarea = composer.find('textarea')
    expect(textarea.exists()).toBe(true)
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false, keyCode: 229 })
    expect(composer.emitted('send')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter', shiftKey: false, keyCode: 13 })
    expect(composer.emitted('send')).toHaveLength(1)
  })
})
