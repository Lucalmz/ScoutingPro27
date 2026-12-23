import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref, nextTick } from 'vue'
import { i18n } from '@/i18n'
import type { AiChatMessage, AiChatThread, AiProviderProfile } from '@/types'
import { useUserStore } from '@/stores/user'
import { useAiStore } from '@/stores/ai'
import {
  GEMINI_LIVE_MODELS,
  GEMINI_VOICES,
  GEMINI_LIVE_THINKING_LEVELS,
  resolveVoiceCapability,
  findBestSttHelperProfiles,
  stripMarkdownForSpeech,
  isGemini4LiveModel,
  isGeminiDuplexModel,
  isGeminiUnifiedLiveModel,
  supportsGeminiContextUpdate,
  supportsGeminiThinkingLevel,
  normalizeGeminiThinkingLevel,
  loadVoicePrefs,
  saveVoicePrefs
} from '@/components/ai/voice/voiceCatalog'
import {
  downsampleFloat32ToInt16,
  int16ToBase64,
  base64ToInt16,
  encodeWavBase64,
  PcmAudioPlayer,
  StreamingSpeechSynthesizer
} from '@/components/ai/voice/audioEngine'
import { useAiVoiceSession } from '@/components/ai/voice/useAiVoiceSession'
import AiChatComposer from '@/components/ai/AiChatComposer.vue'
import AiVoiceCallOverlay from '@/components/ai/voice/AiVoiceCallOverlay.vue'
import AiMessageItem from '@/components/ai/AiMessageItem.vue'

function makeProfile(overrides: Partial<AiProviderProfile>): AiProviderProfile {
  return {
    id: 'prof-1',
    name: 'Test Profile',
    presetId: 'custom',
    protocol: 'OPENAI',
    apiKeyEncrypted: 'sk****************1234',
    hasApiKey: true,
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o',
    customModels: [],
    systemPrompt: '',
    temperature: 0.4,
    maxTokens: 4096,
    enableThinking: true,
    thinkingBudget: 4096,
    anthropicVersion: '2023-06-01',
    maxContextMsgs: 16,
    proxyHost: '',
    proxyPort: null,
    isActive: true,
    ...overrides
  }
}

describe('AI Voice Catalog, Audio Engine, Components & Session', () => {
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }
  const originalLocale = i18n.global.locale.value

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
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
  })

  it('resolves Gemini Live, OpenAI Realtime, and Turn-Voice capabilities & STT helpers accurately', () => {
    const geminiChat = makeProfile({
      id: 'p-gem',
      protocol: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelName: 'gemini-flash-latest'
    })
    const gemCap = resolveVoiceCapability(geminiChat)
    expect(gemCap.tier).toBe('native-live')
    expect(gemCap.engine).toBe('gemini-live')
    expect(gemCap.defaultModel).toBe('gemini-live-1')

    expect(GEMINI_LIVE_MODELS[0].id).toBe('gemini-live-1')
    expect(GEMINI_LIVE_MODELS[1].id).toBe('gemini-live-duplex-1')
    expect(GEMINI_VOICES.map(v => v.id)).toEqual(
      expect.arrayContaining(['Kore', 'Fola', 'Orus', 'Umbriel', 'Erinome', 'Laomedeia'])
    )
    expect(GEMINI_LIVE_THINKING_LEVELS.map(l => l.id)).toEqual(['minimal', 'low', 'medium', 'high'])
    expect(isGeminiUnifiedLiveModel('gemini-live-1')).toBe(true)
    expect(isGeminiUnifiedLiveModel('gemini-4-live')).toBe(true)
    expect(isGeminiUnifiedLiveModel('gemini-live-duplex-1')).toBe(false)
    expect(isGeminiDuplexModel('gemini-live-duplex-1')).toBe(true)
    expect(isGemini4LiveModel('gemini-4-live')).toBe(true)
    expect(isGemini4LiveModel('gemini-3.8-live')).toBe(false)
    expect(supportsGeminiThinkingLevel('gemini-live-1')).toBe(true)
    expect(supportsGeminiThinkingLevel('gemini-live-duplex-1')).toBe(true)
    expect(supportsGeminiThinkingLevel('gemini-4-live')).toBe(true)
    expect(supportsGeminiThinkingLevel('gemini-3.8-live')).toBe(false)
    expect(supportsGeminiContextUpdate('gemini-live-1')).toBe(true)
    expect(supportsGeminiContextUpdate('gemini-4-live')).toBe(true)
    expect(supportsGeminiContextUpdate('gemini-live-duplex-1')).toBe(false)
    expect(normalizeGeminiThinkingLevel('HIGH')).toBe('high')
    expect(normalizeGeminiThinkingLevel(undefined)).toBe('minimal')

    // Legacy v1 (3.8) and v2 (4-live) defaults auto-migrate once to gemini-live-1; explicit v3+ choices stay untouched
    saveVoicePrefs({ ...loadVoicePrefs(), geminiModel: 'gemini-3.8-live', geminiThinkingLevel: 'minimal' })
    const prefsStorageKey = Object.keys(localStorage).find(k => localStorage.getItem(k)?.includes('geminiModel'))
    expect(prefsStorageKey).toBeTruthy()
    localStorage.setItem(
      prefsStorageKey!,
      JSON.stringify({ geminiModel: 'gemini-3.8-live', geminiVoice: 'Kore' })
    )
    const migratedV1 = loadVoicePrefs()
    expect(migratedV1.geminiModel).toBe('gemini-live-1')
    expect(migratedV1.geminiThinkingLevel).toBe('minimal')

    localStorage.setItem(
      prefsStorageKey!,
      JSON.stringify({ prefsVersion: 2, geminiModel: 'gemini-4-live', geminiVoice: 'Kore' })
    )
    const migratedV2 = loadVoicePrefs()
    expect(migratedV2.geminiModel).toBe('gemini-live-1')

    localStorage.setItem(
      prefsStorageKey!,
      JSON.stringify({ prefsVersion: 3, geminiModel: 'gemini-4-live', geminiVoice: 'Puck', geminiThinkingLevel: 'high' })
    )
    const explicitV3 = loadVoicePrefs()
    expect(explicitV3.geminiModel).toBe('gemini-4-live')
    expect(explicitV3.geminiThinkingLevel).toBe('high')

    const geminiThinking = makeProfile({
      id: 'p-gem-t',
      protocol: 'GEMINI',
      modelName: 'gemini-3.8-live-extended-thinking'
    })
    expect(resolveVoiceCapability(geminiThinking).defaultModel).toBe('gemini-3.8-live-extended-thinking')

    const openai = makeProfile({
      id: 'p-oa',
      protocol: 'OPENAI',
      presetId: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      modelName: 'gpt-4o'
    })
    const oaCap = resolveVoiceCapability(openai)
    expect(oaCap.tier).toBe('native-live')
    expect(oaCap.engine).toBe('openai-realtime')
    expect(oaCap.defaultModel).toBe('gpt-realtime')

    const deepseek = makeProfile({
      id: 'p-ds',
      protocol: 'OPENAI',
      presetId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      modelName: 'deepseek-chat'
    })
    const dsTurnCap = resolveVoiceCapability(deepseek, false)
    expect(dsTurnCap.tier).toBe('turn-voice')
    expect(dsTurnCap.engine).toBe('turn-voice')
    expect(dsTurnCap.canForceOpenAiRealtime).toBe(true)

    const dsForcedCap = resolveVoiceCapability(deepseek, true)
    expect(dsForcedCap.tier).toBe('native-live')
    expect(dsForcedCap.engine).toBe('openai-realtime')

    const claude = makeProfile({
      id: 'p-ant',
      protocol: 'ANTHROPIC',
      presetId: 'anthropic-official',
      baseUrl: 'https://api.anthropic.com',
      modelName: 'claude-sonnet-4-20250514'
    })
    const antCap = resolveVoiceCapability(claude)
    expect(antCap.tier).toBe('turn-voice')
    expect(antCap.directSttSupported).toBe(false)

    const groq = makeProfile({
      id: 'p-groq',
      protocol: 'OPENAI',
      presetId: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      isActive: false
    })
    const helpers = findBestSttHelperProfiles([claude, deepseek, groq, geminiChat])
    expect(helpers.map(p => p.id)).toEqual(['p-gem', 'p-groq', 'p-ds'])
  })

  it('strips Markdown syntax cleanly for spoken output and streams speech synthesis sentences', () => {
    const md = [
      '### Strategy for #27570',
      '',
      'Pick **Team 27570** — see [details](https://example.com).',
      '',
      '| Team | Auto |',
      '| --- | --- |',
      '| 27570 | 32 |',
      '',
      '```ts',
      'const x = 1',
      '```'
    ].join('\n')

    const clean = stripMarkdownForSpeech(md)
    expect(clean).not.toContain('```')
    expect(clean).not.toContain('https://')
    expect(clean).not.toContain('---')
    expect(clean).toContain('Strategy for 27570')
    expect(clean).toContain('Pick Team 27570')
    expect(clean).toContain('details')

    const spoken: string[] = []
    const cancelSpy = vi.fn()
    class FakeUtterance {
      text: string
      lang = ''
      rate = 1
      voice: any = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'en-US', name: 'EN' }],
      speak: (u: FakeUtterance) => {
        spoken.push(u.text)
        u.onend?.()
      },
      cancel: cancelSpy
    })

    const synth = new StreamingSpeechSynthesizer({ locale: 'en' })
    synth.pushDelta('First sentence')
    expect(spoken).toEqual([])
    synth.pushDelta('. Second ')
    expect(spoken).toEqual(['First sentence.'])
    synth.pushDelta('sentence')
    synth.flush()
    expect(spoken).toEqual(['First sentence.', 'Second sentence'])

    synth.stop()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
  })

  it('downsamples PCM16, converts Base64 roundtrip, and encodes valid WAV headers', () => {
    const input = new Float32Array(480)
    for (let i = 0; i < input.length; i++) {
      input[i] = Math.sin((i / 480) * Math.PI * 2) * 0.5
    }
    const downsampled = downsampleFloat32ToInt16(input, 48000, 16000)
    expect(downsampled.length).toBe(160)

    const b64 = int16ToBase64(downsampled)
    const decoded = base64ToInt16(b64)
    expect(Array.from(decoded)).toEqual(Array.from(downsampled))

    const wavB64 = encodeWavBase64([downsampled], 16000)
    const bin = atob(wavB64)
    expect(bin.slice(0, 4)).toBe('RIFF')
    expect(bin.slice(8, 12)).toBe('WAVE')
    expect(bin.slice(12, 16)).toBe('fmt ')
    expect(bin.slice(36, 40)).toBe('data')
    expect(bin.length).toBe(44 + downsampled.length * 2)
  })

  it('renders voice launch button in AiChatComposer and handles voice stage & mini-bar transitions', async () => {
    const composer = track(
      mount(AiChatComposer, {
        props: {
          modelValue: '',
          isStreaming: false,
          knownTeams: [],
          voiceSupported: true,
          voiceActive: false
        },
        global: { plugins: [i18n] }
      })
    )

    const voiceBtn = composer.find('.btn-voice-launch')
    expect(voiceBtn.exists()).toBe(true)
    expect(voiceBtn.text()).toContain('Voice')
    await voiceBtn.trigger('click')
    expect(composer.emitted('startVoice')).toHaveLength(1)

    await composer.setProps({ voiceActive: true })
    expect(voiceBtn.text()).toContain('Live')

    await composer.setProps({ voiceSupported: false })
    expect(composer.find('.btn-send-stop').exists()).toBe(true)
    expect(composer.find('.btn-voice-launch').exists()).toBe(false)

    // Voice Call Overlay expanded -> PTT -> Minimized
    const overlay = track(
      mount(AiVoiceCallOverlay, {
        props: {
          isActive: true,
          isMinimized: false,
          status: 'listening',
          engine: 'gemini-live',
          capability: resolveVoiceCapability(makeProfile({ protocol: 'GEMINI' })),
          isNativeLive: true,
          inputMode: 'ptt',
          isMuted: false,
          isPttHolding: false,
          inputLevel: 0.2,
          outputLevel: 0,
          elapsedSeconds: 65,
          selectedModel: 'gemini-3.8-live',
          selectedVoice: 'Kore',
          sttHelperProfileId: '',
          sttHelpers: [],
          activeSttProfile: null,
          autoSpeakTurnVoice: true,
          forceOpenAiRealtime: false,
          canUseBrowserSpeechRec: false,
          liveUserTranscript: 'Analyze #27570',
          liveAssistantTranscript: 'Team 27570 leads TeleOp cycles.',
          lastCompletedTurn: null,
          errorMessage: null,
          goAwayWarning: null
        },
        global: { plugins: [i18n] }
      })
    )

    expect(overlay.find('.voice-stage-overlay').exists()).toBe(true)
    expect(overlay.find('.voice-engine-badge').text()).toContain('Gemini Live')
    expect(overlay.find('.voice-timer').text()).toBe('01:05')
    expect(overlay.find('.voice-captions-box').text()).toContain('Analyze #27570')

    const pttBtn = overlay.find('.btn-ptt-hold')
    expect(pttBtn.exists()).toBe(true)
    await pttBtn.trigger('pointerdown')
    expect(overlay.emitted('beginPtt')).toHaveLength(1)

    await overlay.setProps({ isMinimized: true })
    expect(overlay.find('.voice-stage-overlay').exists()).toBe(false)
    expect(overlay.find('.voice-mini-bar').exists()).toBe(true)
    expect(overlay.find('.voice-mini-bar').text()).toContain('Team 27570 leads TeleOp cycles.')

    // Gemini 4 Live thinking selector (present when supportsThinkingLevel=true, absent on 3.8) & GoAway resume action
    await overlay.setProps({
      isMinimized: false,
      selectedModel: 'gemini-3.8-live',
      supportsThinkingLevel: false,
      thinkingLevel: 'minimal',
      canResumeSession: false,
      goAwayWarning: null
    })
    await overlay.find('.voice-hdr-actions button[aria-expanded]').trigger('click')
    expect(overlay.find('.voice-settings-panel').exists()).toBe(true)
    expect(overlay.find('#voice-model-select').exists()).toBe(true)
    expect(overlay.find('select').exists()).toBe(false)
    expect(overlay.find('[data-select-name="geminiThinkingLevel"]').exists()).toBe(false)

    await overlay.setProps({
      selectedModel: 'gemini-live-1',
      supportsThinkingLevel: true,
      thinkingLevel: 'minimal',
      canResumeSession: true,
      goAwayWarning: 'Connection expiring in 30s'
    })
    const thinkingTrigger = overlay.find('#voice-thinking-select')
    expect(thinkingTrigger.exists()).toBe(true)
    expect(thinkingTrigger.attributes('aria-haspopup')).toBe('listbox')
    expect(thinkingTrigger.attributes('aria-describedby')).toBe('voice-thinking-hint')
    await thinkingTrigger.trigger('click')
    const thinkingPopover = overlay.find('.voice-select-popover')
    expect(thinkingPopover.exists()).toBe(true)
    await thinkingPopover.find('button.voice-select-option[data-value="high"]').trigger('click')
    expect(overlay.emitted('update:thinkingLevel')?.[0]).toEqual(['high'])
    expect(overlay.emitted('applyAndReconnect')).toHaveLength(1)
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)

    const goAwayBanner = overlay.find('.voice-banner-warn')
    expect(goAwayBanner.exists()).toBe(true)
    expect(goAwayBanner.text()).toContain('Connection expiring in 30s')
    const resumeBtn = goAwayBanner.find('button.btn-resume-inline[type="button"]')
    expect(resumeBtn.exists()).toBe(true)
    await resumeBtn.trigger('click')
    expect(overlay.emitted('resume')).toHaveLength(1)

    // Full-Duplex mode: Duplex badge, minimal disabled & effective level medium, hidden mode pills & mid-call text form
    await overlay.setProps({
      selectedModel: 'gemini-live-duplex-1',
      isFullDuplex: true,
      supportsMidCallText: false,
      supportsThinkingLevel: true,
      thinkingLevel: 'minimal'
    })
    expect(overlay.find('.voice-engine-badge').text()).toContain('Gemini Live Duplex')
    expect(overlay.find('.voice-mode-pills').exists()).toBe(false)
    expect(overlay.find('.voice-text-inject').exists()).toBe(false)
    const duplexThinkingTrigger = overlay.find('#voice-thinking-select')
    expect(duplexThinkingTrigger.text()).toContain('Medium')
    await duplexThinkingTrigger.trigger('click')
    const minimalOpt = overlay.find('.voice-select-popover button.voice-select-option[data-value="minimal"]')
    expect(minimalOpt.exists()).toBe(true)
    expect(minimalOpt.attributes('disabled')).toBeDefined()
    await minimalOpt.trigger('click')
    expect(overlay.emitted('update:thinkingLevel')).toHaveLength(1)
  })

  it('displays voice badge and toggles Read Aloud on assistant messages in AiMessageItem', async () => {
    const spoken: string[] = []
    const cancelSpy = vi.fn()
    class FakeUtterance {
      text: string
      lang = ''
      rate = 1
      voice: any = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'en-US', name: 'EN' }],
      speak: (u: FakeUtterance) => {
        spoken.push(u.text)
      },
      cancel: cancelSpy
    })

    const voiceMsg: AiChatMessage = {
      id: 'm-voice-1',
      role: 'assistant',
      content: 'Pick **#27570** for strong Swarm RP.',
      viaVoice: true,
      modelName: 'gemini-3.8-live'
    }

    const wrapper = track(
      mount(AiMessageItem, {
        props: {
          message: voiceMsg,
          isStreaming: false,
          isLatestAssistant: true,
          knownTeamRegex: /\b(27570)\b/g
        },
        global: { plugins: [i18n] }
      })
    )

    expect(wrapper.find('.msg-role-bar').exists()).toBe(true)
    expect(wrapper.find('.msg-voice-pill').exists()).toBe(true)
    expect(wrapper.find('.msg-voice-pill').text()).toContain('Voice')

    const readBtn = wrapper.find('button[aria-label="Read aloud"]')
    expect(readBtn.exists()).toBe(true)
    await readBtn.trigger('click')
    expect(spoken).toEqual(['Pick 27570 for strong Swarm RP.'])
    expect(wrapper.find('button[aria-label="Stop reading"]').exists()).toBe(true)

    await wrapper.find('button[aria-label="Stop reading"]').trigger('click')
    expect(cancelSpy).toHaveBeenCalled()

    await wrapper.setProps({
      message: { ...voiceMsg, viaVoice: false }
    })
    expect(wrapper.find('.msg-role-bar').exists()).toBe(true)
    expect(wrapper.find('.msg-voice-pill').exists()).toBe(false)
  })

  it('connects useAiVoiceSession to /ws/ai/voice, handles transcripts, and commits turns into active thread', async () => {
    const userStore = useUserStore()
    userStore.$patch({
      user: { id: 'u-v-1', username: 'coach', token: 'jwt-voice-1' }
    })

    const aiStore = useAiStore()
    const geminiProfile = makeProfile({
      id: 'prof-gem-live',
      name: 'Gemini Official',
      protocol: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelName: 'gemini-flash-latest'
    })

    const thread: AiChatThread = {
      id: 'th-voice-1',
      eventId: 'evt-voice-1',
      title: 'New Tactical Chat',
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

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url === '/api/users/u-v-1/ai-profiles') {
          return new Response(JSON.stringify([geminiProfile]), { status: 200 })
        }
        if (url.includes('/ai-threads')) {
          return new Response(JSON.stringify(thread), { status: 200 })
        }
        return new Response('{}', { status: 200 })
      })
    )

    await aiStore.fetchProfiles()
    aiStore.threadsByEvent['evt-voice-1'] = [
      {
        id: thread.id,
        eventId: thread.eventId,
        title: thread.title,
        personaId: thread.personaId,
        pinned: false,
        messageCount: 0,
        lastMessagePreview: ''
      }
    ]
    aiStore.threadDetailsById[thread.id] = thread
    aiStore.activeThreadIdByEvent['evt-voice-1'] = thread.id

    const sentFrames: any[] = []
    let createdSocket: FakeWebSocket | null = null
    class FakeWebSocket {
      static OPEN = 1
      readyState = 1
      onopen: (() => void) | null = null
      onmessage: ((evt: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      onclose: ((evt: { code: number; reason: string }) => void) | null = null
      constructor(_url: string) {
        createdSocket = this
      }
      send(raw: string) {
        sentFrames.push(JSON.parse(raw))
      }
      close() {
        this.readyState = 3
      }
    }
    vi.stubGlobal('WebSocket', FakeWebSocket)
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: vi.fn() }]
        })
      }
    })
    class FakeAudioContext {
      sampleRate = 16000
      state = 'running'
      currentTime = 0
      resume = vi.fn().mockResolvedValue(undefined)
      close = vi.fn().mockResolvedValue(undefined)
      createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() })
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })
      createScriptProcessor = () => ({ onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() })
      createBuffer = () => ({ duration: 0.05, copyToChannel: vi.fn() })
      createBufferSource = () => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
        onended: null
      })
    }
    vi.stubGlobal('AudioContext', FakeAudioContext)

    const HostComp = {
      template: '<div></div>',
      setup() {
        return useAiVoiceSession({
          eventId: ref('evt-voice-1'),
          activeThread: ref(thread),
          buildEffectiveSystemPrompt: () => 'SYS_PROMPT',
          buildBriefContextLabel: () => '12T'
        })
      }
    }

    const host = track(mount(HostComp, { global: { plugins: [i18n] } }))
    const session = host.vm as any

    await session.startSession()
    expect(session.isActive).toBe(true)
    expect(createdSocket).not.toBeNull()

    createdSocket!.onopen?.()
    expect(sentFrames[0]).toMatchObject({
      type: 'start',
      token: 'jwt-voice-1',
      profileId: 'prof-gem-live',
      model: 'gemini-live-1',
      voice: 'Kore',
      thinkingLevel: 'minimal'
    })
    expect(sentFrames[0].systemPrompt).toContain('SYS_PROMPT')

    await createdSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'ready',
        engine: 'gemini-live',
        model: 'gemini-live-1',
        inputSampleRate: 16000,
        outputSampleRate: 24000
      })
    })
    expect(session.status).toBe('listening')

    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'transcript', role: 'user', text: 'Who pairs best with 27570?', interim: false })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'transcript', role: 'assistant', text: 'Team 12345 fits best.', interim: false })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'turn_complete', turnComplete: true })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'usage',
        usage: { promptTokens: 120, completionTokens: 45, totalTokens: 165 }
      })
    })
    await nextTick()

    expect(thread.messages).toHaveLength(2)
    expect(thread.messages[0]).toMatchObject({
      role: 'user',
      content: 'Who pairs best with 27570?',
      viaVoice: true
    })
    expect(thread.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Team 12345 fits best.',
      viaVoice: true,
      contextSummary: '12T',
      usage: { promptTokens: 120, completionTokens: 45, totalTokens: 165 }
    })

    // Second turn: usage frame arrives BEFORE turn_complete
    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'transcript', role: 'user', text: 'What about endgame?', interim: false })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'transcript', role: 'assistant', text: 'Strong flower nectars.', interim: false })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'usage',
        usage: { promptTokens: 140, completionTokens: 30, totalTokens: 182, thoughtsTokens: 12 }
      })
    })
    await createdSocket!.onmessage?.({
      data: JSON.stringify({ type: 'turn_complete', turnComplete: true })
    })
    await nextTick()

    expect(thread.messages).toHaveLength(4)
    expect(thread.messages[3]).toMatchObject({
      role: 'assistant',
      content: 'Strong flower nectars.',
      viaVoice: true,
      usage: { promptTokens: 140, completionTokens: 30, totalTokens: 182, thoughtsTokens: 12 }
    })

    session.stopSession()
    expect(session.isActive).toBe(false)
    expect(sentFrames.some(f => f.type === 'stop')).toBe(true)
  })

  it('coordinates global StreamingSpeechSynthesizer instances and cleans up PcmAudioCapture on start error', async () => {
    const cancelSpy = vi.fn()
    class FakeUtterance {
      text: string
      lang = ''
      rate = 1
      voice: any = null
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'en-US', name: 'EN' }],
      speak: () => {
        // intentionally keep utterance pending so synth1 remains speaking
      },
      cancel: cancelSpy
    })

    const states1: boolean[] = []
    const states2: boolean[] = []
    const synth1 = new StreamingSpeechSynthesizer({ locale: 'en', onSpeakingChange: s => states1.push(s) })
    const synth2 = new StreamingSpeechSynthesizer({ locale: 'en', onSpeakingChange: s => states2.push(s) })

    synth1.speakText('First speaker active.')
    expect(states1).toEqual([true])

    synth2.speakText('Second speaker interrupts.')
    expect(states1).toEqual([true, false])
    expect(states2).toEqual([true])
    expect(cancelSpy).toHaveBeenCalled()

    synth2.stop()
  })

  it('sends inputMode on start/mode toggle, passes forVoice=true, strips sp27-action, and cleans up capture on error', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-v2', username: 'VoiceUser', token: 'jwt-v2' } })
    const aiStore = useAiStore()
    aiStore.profiles = [
      makeProfile({
        id: 'p-gem-v2',
        protocol: 'GEMINI',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        modelName: 'gemini-flash-latest'
      })
    ]
    aiStore.activeProfileId = 'p-gem-v2'
    const thread: AiChatThread = {
      id: 'th-v2',
      eventId: 'evt-v2',
      title: 'Voice 2',
      personaId: 'strategist',
      pinned: false,
      messages: [],
      contextConfig: { enabled: true, sections: { rankings: true, schedule: true, pit: true, matches: true, tags: true }, focusTeams: [], focusMatch: null }
    }
    aiStore.threadDetailsById['th-v2'] = thread
    aiStore.activeThreadIdByEvent['evt-v2'] = 'th-v2'

    const sentFrames: any[] = []
    let createdSocket: any = null
    class FakeWebSocket {
      static OPEN = 1
      readyState = 1
      onopen: (() => void) | null = null
      onmessage: ((evt: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      onclose: ((evt: { code: number; reason?: string }) => void) | null = null
      constructor(_url: string) {
        createdSocket = this
        queueMicrotask(() => this.onopen?.())
      }
      send(raw: string) {
        sentFrames.push(JSON.parse(raw))
      }
      close() {}
    }
    vi.stubGlobal('WebSocket', FakeWebSocket as any)

    const trackStopSpy = vi.fn()
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: trackStopSpy }]
        })
      }
    })
    const ctxCloseSpy = vi.fn().mockResolvedValue(undefined)
    class FailingAudioContext {
      state = 'suspended'
      sampleRate = 48000
      destination = {}
      resume = vi.fn().mockRejectedValue(new Error('Audio resume failed'))
      close = ctxCloseSpy
    }
    vi.stubGlobal('AudioContext', FailingAudioContext as any)

    const promptCalls: Array<{ forVoice?: boolean } | undefined> = []
    const HostComp = {
      template: '<div></div>',
      setup() {
        return useAiVoiceSession({
          eventId: ref('evt-v2'),
          activeThread: ref(thread),
          buildEffectiveSystemPrompt: opts => {
            promptCalls.push(opts)
            return 'Sys'
          },
          buildBriefContextLabel: () => '10T'
        })
      }
    }
    const host = track(mount(HostComp, { global: { plugins: [i18n] } }))
    const session = host.vm as any

    await session.startSession()
    await nextTick()

    expect(promptCalls[0]).toEqual({ forVoice: true })
    expect(sentFrames[0]).toMatchObject({ type: 'start', inputMode: 'vad' })

    session.inputMode = 'ptt'
    expect(sentFrames.some(f => f.type === 'mode' && f.inputMode === 'ptt')).toBe(true)

    // Strip sp27-action block from assistant live voice transcript
    await createdSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'transcript',
        role: 'assistant',
        text: 'Pick #27570.\n```sp27-action\n{"actions":[{"type":"ban_team","teamNumber":111}]}\n```',
        interim: false
      })
    })
    expect(session.liveAssistantTranscript).toBe('Pick #27570.')

    // Ready triggers capture.start() which fails on resume() -> must stop stream track & close AudioContext
    await createdSocket!.onmessage?.({ data: JSON.stringify({ type: 'ready', inputSampleRate: 16000 }) })
    await nextTick()
    expect(session.status).toBe('error')
    expect(trackStopSpy).toHaveBeenCalled()
    expect(ctxCloseSpy).toHaveBeenCalled()
  })

  it('handles Gemini 4 Live thinkingLevel, reasoning, resumption handle, pre-ready error clearing, and debounced context_update', async () => {
    vi.useFakeTimers()
    try {
      const userStore = useUserStore()
      userStore.$patch({ user: { id: 'u-g4', username: 'strategist', token: 'jwt-g4' } })

      const aiStore = useAiStore()
      const geminiProfile = makeProfile({
        id: 'prof-g4',
        name: 'Gemini 4 Official',
        protocol: 'GEMINI',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        modelName: 'gemini-flash-latest'
      })
      const thread: AiChatThread = {
        id: 'th-g4',
        eventId: 'evt-g4',
        title: 'G4 Live Call',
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
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string) => {
          if (url === '/api/users/u-g4/ai-profiles') {
            return new Response(JSON.stringify([geminiProfile]), { status: 200 })
          }
          if (url.includes('/ai-threads')) {
            return new Response(JSON.stringify(thread), { status: 200 })
          }
          return new Response('{}', { status: 200 })
        })
      )
      await aiStore.fetchProfiles()
      aiStore.threadsByEvent['evt-g4'] = [
        { id: thread.id, eventId: thread.eventId, title: thread.title, personaId: thread.personaId, pinned: false, messageCount: 0, lastMessagePreview: '' }
      ]
      aiStore.threadDetailsById[thread.id] = thread
      aiStore.activeThreadIdByEvent['evt-g4'] = thread.id

      const sentFrames: any[] = []
      const sockets: any[] = []
      class FakeWebSocket {
        static OPEN = 1
        readyState = 1
        onopen: (() => void) | null = null
        onmessage: ((evt: { data: string }) => void) | null = null
        onerror: (() => void) | null = null
        onclose: ((evt: { code: number; reason: string }) => void) | null = null
        constructor(_url: string) {
          sockets.push(this)
        }
        send(raw: string) {
          sentFrames.push(JSON.parse(raw))
        }
        close() {
          this.readyState = 3
        }
      }
      vi.stubGlobal('WebSocket', FakeWebSocket as any)
      vi.stubGlobal('navigator', {
        mediaDevices: {
          getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })
        }
      })
      class FakeAudioContext {
        sampleRate = 16000
        state = 'running'
        currentTime = 0
        resume = vi.fn().mockResolvedValue(undefined)
        close = vi.fn().mockResolvedValue(undefined)
        createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() })
        createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() })
        createScriptProcessor = () => ({ onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() })
        createBuffer = () => ({ duration: 0.05, copyToChannel: vi.fn() })
        createBufferSource = () => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), onended: null })
      }
      vi.stubGlobal('AudioContext', FakeAudioContext as any)

      const dynamicFocusPrompt = ref('Base tactical context')
      const HostComp = {
        template: '<div></div>',
        setup() {
          return useAiVoiceSession({
            eventId: ref('evt-g4'),
            activeThread: ref(thread),
            buildEffectiveSystemPrompt: () => dynamicFocusPrompt.value,
            buildBriefContextLabel: () => '8T'
          })
        }
      }
      const host = track(mount(HostComp, { global: { plugins: [i18n] } }))
      const session = host.vm as any

      session.thinkingLevel = 'high'
      expect(session.supportsThinkingLevel).toBe(true)

      await session.startSession()
      const ws1 = sockets[0]
      ws1.onopen?.()
      expect(sentFrames[0]).toMatchObject({
        type: 'start',
        model: 'gemini-live-1',
        thinkingLevel: 'high'
      })

      await ws1.onmessage?.({
        data: JSON.stringify({
          type: 'ready',
          engine: 'gemini-live',
          model: 'gemini-live-1',
          inputSampleRate: 16000,
          outputSampleRate: 24000
        })
      })
      await ws1.onmessage?.({
        data: JSON.stringify({
          type: 'session_resumption',
          handle: 'gem4-resume-handle-1',
          resumable: true
        })
      })
      expect(session.canResumeSession).toBe(true)

      // generationComplete-only frame (turnComplete: false) while IN_PROGRESS must NOT prematurely end thinking or commit
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'status', interactionStatus: 'IN_PROGRESS' }) })
      expect(session.status).toBe('thinking')
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'transcript', role: 'user', text: 'Wait check', interim: false }) })
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'turn_complete', turnComplete: false, generationComplete: true }) })
      expect(session.status).toBe('thinking')
      expect(thread.messages).toHaveLength(0)
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'status', interactionStatus: 'IDLE' }) })
      expect(session.status).toBe('listening')
      expect(thread.messages).toHaveLength(1)
      thread.messages.length = 0

      // Live context mutation triggers debounced context_update after 450ms
      dynamicFocusPrompt.value = 'Focus on Team 27570 endgame climb'
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      const ctxFrame = sentFrames.find(f => f.type === 'context_update')
      expect(ctxFrame).toBeDefined()
      expect(ctxFrame.systemPrompt).toContain('Focus on Team 27570 endgame climb')

      // Reasoning trace is saved onto assistant message
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'reasoning', text: 'Inspecting climb rates...' }) })
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'transcript', role: 'user', text: 'Endgame pick?', interim: false }) })
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'transcript', role: 'assistant', text: 'Draft 27570.', interim: false }) })
      await ws1.onmessage?.({ data: JSON.stringify({ type: 'turn_complete', turnComplete: true }) })
      await nextTick()
      expect(thread.messages[1].reasoning).toBe('Inspecting climb rates...')

      // Resume uses stored handle; pre-ready error clears stale handle
      await session.resumeSession()
      const ws2 = sockets[1]
      expect(ws2).toBeDefined()
      ws2.onopen?.()
      const start2 = sentFrames.filter(f => f.type === 'start')[1]
      expect(start2.resumptionHandle).toBe('gem4-resume-handle-1')

      await ws2.onmessage?.({
        data: JSON.stringify({ type: 'error', code: 'UPSTREAM_ERROR', message: 'Expired handle' })
      })
      await nextTick()
      expect(session.canResumeSession).toBe(false)

      // Pre-ready abnormal onclose and onerror also clear stale resumptionHandle before retry
      await session.startSession()
      const ws3 = sockets[2]
      ws3.onopen?.()
      await ws3.onmessage?.({
        data: JSON.stringify({ type: 'ready', engine: 'gemini-live', model: 'gemini-4-live', inputSampleRate: 16000, outputSampleRate: 24000 })
      })
      await ws3.onmessage?.({
        data: JSON.stringify({ type: 'session_resumption', handle: 'gem4-handle-close-test', resumable: true })
      })
      expect(session.canResumeSession).toBe(true)

      await session.resumeSession()
      const ws4 = sockets[3]
      ws4.onopen?.()
      ws4.onclose?.({ code: 1008, reason: 'Invalid resumption handle' })
      await nextTick()
      expect(session.status).toBe('error')
      expect(session.canResumeSession).toBe(false)

      // Next retry via resumeSession must start fresh without stale resumptionHandle
      await session.resumeSession()
      const ws5 = sockets[4]
      ws5.onopen?.()
      const start5 = sentFrames.filter(f => f.type === 'start').at(-1)
      expect(start5.resumptionHandle).toBeUndefined()

      // Same guard on pre-ready socket.onerror
      await ws5.onmessage?.({
        data: JSON.stringify({ type: 'ready', engine: 'gemini-live', model: 'gemini-live-1', inputSampleRate: 16000, outputSampleRate: 24000 })
      })
      await ws5.onmessage?.({
        data: JSON.stringify({ type: 'session_resumption', handle: 'gem4-handle-err-test', resumable: true })
      })
      await session.resumeSession()
      const ws6 = sockets[5]
      ws6.onopen?.()
      ws6.onerror?.()
      await nextTick()
      expect(session.status).toBe('error')
      expect(session.canResumeSession).toBe(false)

      // Full-Duplex session guards: no context_update, no mid-call text, no audio_end on mute
      sentFrames.length = 0
      session.selectedModel = 'gemini-live-duplex-1'
      expect(session.isFullDuplex).toBe(true)
      expect(session.supportsMidCallText).toBe(false)
      await session.startSession()
      const ws7 = sockets[6]
      ws7.onopen?.()
      await ws7.onmessage?.({
        data: JSON.stringify({ type: 'ready', engine: 'gemini-live', model: 'gemini-live-duplex-1', duplex: true, inputSampleRate: 16000, outputSampleRate: 24000 })
      })
      dynamicFocusPrompt.value = 'Should not trigger context_update on Duplex 1'
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      await session.sendTextInCall('Should be ignored on Duplex 1')
      session.toggleMute()
      expect(sentFrames.some(f => f.type === 'context_update')).toBe(false)
      expect(sentFrames.some(f => f.type === 'text')).toBe(false)
      expect(sentFrames.some(f => f.type === 'audio_end')).toBe(false)
      session.stopSession()
    } finally {
      vi.useRealTimers()
    }
  })

  it('caps PcmAudioPlayer ahead buffer when maxBufferedSeconds is set for Duplex 1', () => {
    const stoppedCount = { n: 0 }
    class FakeAudioCtx {
      currentTime = 1.0
      state = 'running'
      createBuffer = (_c: number, len: number, sr: number) => ({
        duration: len / sr,
        copyToChannel: vi.fn()
      })
      createBufferSource = () => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: () => {
          stoppedCount.n += 1
        },
        disconnect: vi.fn(),
        onended: null
      })
      resume = vi.fn().mockResolvedValue(undefined)
      close = vi.fn().mockResolvedValue(undefined)
    }
    vi.stubGlobal('AudioContext', FakeAudioCtx as any)

    const player = new PcmAudioPlayer({ maxBufferedSeconds: 0.28 })
    // 4800 samples at 24kHz = 0.2s per chunk
    const b64Chunk = int16ToBase64(new Int16Array(4800))
    player.enqueue(b64Chunk, 24000) // nextPlayTime -> 1.225
    player.enqueue(b64Chunk, 24000) // nextPlayTime -> 1.425 (1.425 - 1.0 = 0.425 > 0.28)
    player.enqueue(b64Chunk, 24000) // clamps earlier sources to keep latency bounded
    expect(stoppedCount.n).toBe(2)
    player.close()
  })

  it('preserves .voice-banner-error visual styling tokens in AiVoiceCallOverlay.css', () => {
    const cssPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../components/ai/voice/AiVoiceCallOverlay.css')
    const css = fs.readFileSync(cssPath, 'utf8')
    expect(css).toMatch(/\.voice-banner-error\s*\{[\s\S]*?background:\s*var\(--status-error-bg\)/)
    expect(css).toMatch(/\.voice-banner-error\s*\{[\s\S]*?color:\s*var\(--status-error-text\)/)
    expect(css).toMatch(/\.voice-banner-error\s*\{[\s\S]*?border-bottom:\s*1px solid var\(--status-error-border\)/)
  })

  it('retires native <select> in AiVoiceCallOverlay and renders liquid listbox popovers for Model, Voice, and STT', async () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const vueSrc = fs.readFileSync(path.resolve(dir, '../components/ai/voice/AiVoiceCallOverlay.vue'), 'utf8')
    const cssSrc = fs.readFileSync(path.resolve(dir, '../components/ai/voice/AiVoiceCallOverlay.css'), 'utf8')
    expect(vueSrc).not.toContain('<select')
    expect(cssSrc).not.toContain('.voice-setting-row select')

    const capability = resolveVoiceCapability(makeProfile({ protocol: 'GEMINI' }))
    const overlay = track(
      mount(AiVoiceCallOverlay, {
        attachTo: document.body,
        props: {
          isActive: true,
          isMinimized: false,
          status: 'listening',
          engine: capability.engine,
          capability,
          isNativeLive: true,
          supportsThinkingLevel: true,
          thinkingLevel: 'minimal',
          inputMode: 'vad',
          isMuted: false,
          isPttHolding: false,
          inputLevel: 0,
          outputLevel: 0,
          elapsedSeconds: 40,
          selectedModel: 'gemini-live-1',
          selectedVoice: 'Kore',
          sttHelperProfileId: '',
          sttHelpers: [makeProfile({ id: 'stt-1', name: 'Groq Whisper', protocol: 'OPENAI' })],
          activeSttProfile: null,
          autoSpeakTurnVoice: true,
          forceOpenAiRealtime: false,
          canUseBrowserSpeechRec: true,
          liveUserTranscript: '',
          liveAssistantTranscript: '',
          lastCompletedTurn: null,
          errorMessage: null,
          goAwayWarning: null
        },
        global: { plugins: [i18n] }
      })
    )

    await overlay.find('.voice-hdr-actions button[aria-expanded]').trigger('click')
    await nextTick()
    expect(overlay.find('.voice-settings-panel').exists()).toBe(true)
    expect(overlay.find('select').exists()).toBe(false)

    // Voice selector opens all GEMINI_VOICES and emits update:selectedVoice + applyAndReconnect
    const voiceTrigger = overlay.find('#voice-speaker-select')
    expect(voiceTrigger.exists()).toBe(true)
    expect(voiceTrigger.attributes('aria-expanded')).toBe('false')
    await voiceTrigger.trigger('click')
    await nextTick()

    expect(voiceTrigger.attributes('aria-expanded')).toBe('true')
    const voicePopovers = overlay.findAll('.voice-select-popover')
    expect(voicePopovers).toHaveLength(1)
    expect(voicePopovers[0]!.findAll('.voice-select-option')).toHaveLength(capability.voices.length)

    await voicePopovers[0]!.find('.voice-select-option[data-value="Puck"]').trigger('click')
    await nextTick()
    expect(overlay.emitted('update:selectedVoice')).toEqual([['Puck']])
    expect(overlay.emitted('applyAndReconnect')).toHaveLength(1)
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)

    // Mutual exclusion: opening Model closes Voice when switching triggers
    await voiceTrigger.trigger('click')
    await nextTick()
    expect(voiceTrigger.attributes('aria-expanded')).toBe('true')

    const modelTrigger = overlay.find('#voice-model-select')
    await modelTrigger.trigger('click')
    await nextTick()
    expect(voiceTrigger.attributes('aria-expanded')).toBe('false')
    expect(modelTrigger.attributes('aria-expanded')).toBe('true')
    expect(overlay.findAll('.voice-select-popover')).toHaveLength(1)

    // Selecting __custom__ reveals custom model input and closes popover
    await overlay.find('.voice-select-popover .voice-select-option[data-value="__custom__"]').trigger('click')
    await nextTick()
    expect(overlay.find('.voice-custom-model-row').exists()).toBe(true)
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)

    // Outside document.body click closes open popover
    await voiceTrigger.trigger('click')
    await nextTick()
    expect(overlay.find('.voice-select-popover').exists()).toBe(true)
    document.body.click()
    await nextTick()
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)

    // Escape closes open popover
    await voiceTrigger.trigger('click')
    await nextTick()
    expect(overlay.find('.voice-select-popover').exists()).toBe(true)
    await voiceTrigger.trigger('keydown.esc')
    await nextTick()
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)

    // Turn-Voice STT selector also uses liquid listbox without <select>
    await overlay.setProps({ isNativeLive: false })
    await nextTick()
    const sttTrigger = overlay.find('#voice-stt-select')
    expect(sttTrigger.exists()).toBe(true)
    expect(overlay.find('select').exists()).toBe(false)
    await sttTrigger.trigger('click')
    await nextTick()
    await overlay.find('.voice-select-popover .voice-select-option[data-value="browser"]').trigger('click')
    await nextTick()
    expect(overlay.emitted('update:sttHelperProfileId')).toEqual([['browser']])
    expect(overlay.find('.voice-select-popover').exists()).toBe(false)
  })
})
