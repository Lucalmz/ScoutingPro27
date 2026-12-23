import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import router from '@/router'
import App from '@/App.vue'
import EventView from '@/views/EventView.vue'
import TeamDetailView from '@/views/TeamDetailView.vue'
import AiCopilotDock from '@/components/ai/AiCopilotDock.vue'
import AiCopilotWorkspace from '@/components/ai/AiCopilotWorkspace.vue'
import AiChatComposer from '@/components/ai/AiChatComposer.vue'
import AiVoiceCallOverlay from '@/components/ai/voice/AiVoiceCallOverlay.vue'
import { resolveVoiceCapability } from '@/components/ai/voice/voiceCatalog'
import { useAiStore } from '@/stores/ai'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { DEFAULT_DOCK_WIDTH } from '@/components/ai/constants'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return {
    ...actual,
    listEvents: vi.fn().mockResolvedValue([]),
    listRecords: vi.fn().mockResolvedValue([]),
    fetchPitRecords: vi.fn().mockResolvedValue({ records: [], officialTeams: [] }),
    fetchEventTags: vi.fn().mockResolvedValue([]),
    fetchFtcMatches: vi.fn().mockResolvedValue([]),
    fetchFtcRankings: vi.fn().mockResolvedValue([]),
    fetchFtcAdvancement: vi.fn().mockResolvedValue([]),
    apiFetchBannedTeams: vi.fn().mockResolvedValue([]),
    fetchEventSchedule: vi.fn().mockResolvedValue([]),
    fetchEventAssignments: vi.fn().mockResolvedValue([]),
    fetchCustomFields: vi.fn().mockResolvedValue([])
  }
})

vi.mock('prometheus-sync/crdt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('prometheus-sync/crdt')>()
  return {
    ...actual,
    disposeEventCrdt: vi.fn().mockResolvedValue(undefined),
    getExistingEventCrdt: vi.fn().mockReturnValue(undefined)
  }
})

vi.mock('@/services/scoutingSync/crdtStoreBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/scoutingSync/crdtStoreBridge')>()
  return {
    ...actual,
    hydrateAndBindEventCrdt: vi.fn(async () => ({
      handle: {
        eventId: 'evt-anim-1',
        deviceId: 'dev-1',
        clock: { now: () => Date.now() },
        store: {
          getMergeableContent: () => [{}, {}, 0],
          getTable: () => ({})
        },
        flushNow: vi.fn().mockResolvedValue(undefined)
      },
      unbind: vi.fn()
    }))
  }
})

vi.mock('prometheus-sync/webrtc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('prometheus-sync/webrtc')>()
  return {
    ...actual,
    createWebRtcService: vi.fn(() => ({
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn(),
      isHostMode: () => false,
      getHostEpoch: () => 1,
      setEventMetadata: vi.fn(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      getPeerUserId: vi.fn().mockReturnValue(undefined)
    }))
  }
})

describe('TeamDetailView Live Backdrop & AI Copilot Animations', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }
  const originalLocale = i18n.global.locale.value
  const origStartViewTransition = (document as any).startViewTransition

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    i18n.global.locale.value = 'en'
    document.documentElement.removeAttribute('data-direction')
    document.documentElement.removeAttribute('data-transition-type')
    document.documentElement.removeAttribute('data-to-type')
    document.documentElement.removeAttribute('data-from-type')
    document.documentElement.style.removeProperty('--ai-dock-right-offset')
    delete document.documentElement.dataset.aiDockOverlay
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })))
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    i18n.global.locale.value = originalLocale
    ;(document as any).startViewTransition = origStartViewTransition
    document.documentElement.removeAttribute('data-direction')
    document.documentElement.removeAttribute('data-transition-type')
    document.documentElement.removeAttribute('data-to-type')
    document.documentElement.removeAttribute('data-from-type')
    document.documentElement.style.removeProperty('--ai-dock-right-offset')
    delete document.documentElement.dataset.aiDockOverlay
    vi.unstubAllGlobals()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('nests team-detail under event and skips ViewTransition for same-event detail enter/leave while preserving dashboard->event ViewTransition', async () => {
    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u-1', username: 'alice', token: 'tok-1' }))

    const resolved = router.resolve('/event/evt-1/team/27570')
    expect(resolved.name).toBe('team-detail')
    expect(resolved.matched.map(m => m.name)).toEqual(['event', 'team-detail'])

    const startVtSpy = vi.fn((cb: () => Promise<void> | void) => {
      const done = Promise.resolve(cb())
      return {
        ready: done,
        updateCallbackDone: done,
        finished: done,
        skipTransition: vi.fn()
      }
    })
    ;(document as any).startViewTransition = startVtSpy

    await router.push('/dashboard')
    await router.isReady()
    await new Promise(r => setTimeout(r, 30))
    await flushPromises()
    startVtSpy.mockClear()

    // Cross-page navigation dashboard -> event SHOULD trigger ViewTransition
    await router.push('/event/evt-1')
    await new Promise(r => setTimeout(r, 30))
    await flushPromises()
    expect(startVtSpy).toHaveBeenCalledTimes(1)
    expect(document.documentElement.hasAttribute('data-to-type')).toBe(false)

    // Same-event navigation event -> team-detail MUST NOT trigger ViewTransition
    startVtSpy.mockClear()
    await router.push('/event/evt-1/team/27570')
    await flushPromises()
    expect(startVtSpy).not.toHaveBeenCalled()
    expect(document.documentElement.hasAttribute('data-to-type')).toBe(false)
    expect(document.documentElement.hasAttribute('data-direction')).toBe(false)

    // Same-event navigation team-detail -> event MUST NOT trigger ViewTransition
    await router.push('/event/evt-1')
    await flushPromises()
    expect(startVtSpy).not.toHaveBeenCalled()
    expect(document.documentElement.hasAttribute('data-from-type')).toBe(false)
  })

  it('keeps EventView mounted and toggles .is-detail-open when entering and exiting TeamDetailView', async () => {
    localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u-1', username: 'alice', token: 'tok-1' }))
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-1', username: 'alice', token: 'tok-1' } })
    const eventStore = useEventStore()
    eventStore.$patch({
      events: [{ id: 'evt-anim-1', name: 'Anim Event', inviteCode: 'ANIM01', hostId: 'u-1' }],
      currentEvent: { id: 'evt-anim-1', name: 'Anim Event', inviteCode: 'ANIM01', hostId: 'u-1' }
    })

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'login', component: { template: '<div>login</div>' } },
        {
          path: '/event/:eventId',
          name: 'event',
          component: EventView,
          props: true,
          children: [
            {
              path: 'team/:teamNumber',
              name: 'team-detail',
              component: TeamDetailView,
              props: true
            }
          ]
        }
      ]
    })

    await testRouter.push('/event/evt-anim-1')
    await testRouter.isReady()

    const appWrapper = track(
      mount(App, {
        global: {
          plugins: [testRouter, i18n]
        }
      })
    )
    await flushPromises()

    const eventEl = appWrapper.find('.event-view').element
    const shell = appWrapper.find('.event-stage-shell')
    expect(shell.exists()).toBe(true)
    expect(shell.classes()).not.toContain('is-detail-open')
    expect(appWrapper.find('.team-detail-backdrop').exists()).toBe(false)

    // Navigate into TeamDetailView: EventView stays mounted, shell gets .is-detail-open, sheet renders inside backdrop
    await testRouter.push('/event/evt-anim-1/team/27570')
    await flushPromises()
    await nextTick()

    expect(appWrapper.find('.event-view').element).toBe(eventEl)
    expect(appWrapper.find('.event-stage-shell').classes()).toContain('is-detail-open')
    expect(appWrapper.find('.event-stage-shell').attributes('aria-hidden')).toBe('true')
    expect(appWrapper.find('.team-detail-backdrop').exists()).toBe(true)
    expect(appWrapper.find('.team-detail-view').exists()).toBe(true)

    // Close TeamDetailView via close button: returns to /event/evt-anim-1 and removes .is-detail-open
    await appWrapper.find('.team-detail-view .btn-close').trigger('click')
    await flushPromises()
    await nextTick()

    expect(testRouter.currentRoute.value.name).toBe('event')
    expect(appWrapper.find('.event-view').element).toBe(eventEl)
    expect(appWrapper.find('.event-stage-shell').classes()).not.toContain('is-detail-open')
  })

  it('animates AiCopilotDock open/close (slide) and expand/collapse (inflate/shrink) with wide & narrow desktop modes', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 })

    const aiStore = useAiStore()
    aiStore.setDockOpen(false)
    aiStore.setDockExpanded(false)

    const wrapper = track(
      mount(AiCopilotDock, {
        props: { eventId: 'evt-dock-1' },
        global: {
          plugins: [i18n],
          stubs: {
            AiCopilotWorkspace: { template: '<div class="stub-workspace" />' }
          }
        }
      })
    )

    // Closed: spacer exists on wide desktop without .is-open, dock and backdrop hidden, right offset 0px
    expect(wrapper.find('.ai-dock-spacer').exists()).toBe(true)
    expect(wrapper.find('.ai-dock-spacer').classes()).not.toContain('is-open')
    expect(wrapper.find('.ai-copilot-dock').exists()).toBe(false)
    expect(wrapper.find('.dock-overlay-backdrop').exists()).toBe(false)
    expect(document.documentElement.style.getPropertyValue('--ai-dock-right-offset')).toBe('0px')

    // Open on wide desktop: dock slides in, spacer opens, no backdrop, right offset = dockWidth
    aiStore.setDockOpen(true)
    await nextTick()

    expect(wrapper.find('.ai-dock-spacer').classes()).toContain('is-open')
    expect(wrapper.find('.ai-copilot-dock').exists()).toBe(true)
    expect(wrapper.find('.ai-copilot-dock').classes()).not.toContain('is-expanded')
    expect(wrapper.find('.ai-copilot-dock').classes()).not.toContain('is-narrow-overlay')
    expect(wrapper.find('.dock-overlay-backdrop').exists()).toBe(false)
    expect(document.documentElement.style.getPropertyValue('--ai-dock-right-offset')).toBe(`${DEFAULT_DOCK_WIDTH}px`)

    // Splitter drag toggles .is-dragging on both spacer and dock, then clears on pointerup
    const splitter = wrapper.find('.dock-splitter')
    expect(splitter.exists()).toBe(true)
    await splitter.trigger('pointerdown', { clientX: 1000 })
    expect(wrapper.find('.ai-dock-spacer').classes()).toContain('is-dragging')
    expect(wrapper.find('.ai-copilot-dock').classes()).toContain('is-dragging')
    window.dispatchEvent(new Event('pointerup'))
    await nextTick()
    expect(wrapper.find('.ai-dock-spacer').classes()).not.toContain('is-dragging')
    expect(wrapper.find('.ai-copilot-dock').classes()).not.toContain('is-dragging')

    // Expand (inflate): .is-expanded + backdrop appear while spacer remains open so background stage stays steady
    aiStore.setDockExpanded(true)
    await nextTick()

    expect(wrapper.find('.ai-copilot-dock').classes()).toContain('is-expanded')
    expect(wrapper.find('.dock-overlay-backdrop').exists()).toBe(true)
    expect(wrapper.find('.ai-dock-spacer').classes()).toContain('is-open')
    expect(document.documentElement.dataset.aiDockOverlay).toBe('true')
    expect(document.documentElement.style.getPropertyValue('--ai-dock-right-offset')).toBe('0px')

    // Collapse (shrink): clicking backdrop shrinks dock back to side panel
    await wrapper.find('.dock-overlay-backdrop').trigger('click')
    await nextTick()

    expect(aiStore.isDockExpanded).toBe(false)
    expect(wrapper.find('.ai-copilot-dock').classes()).not.toContain('is-expanded')
    expect(wrapper.find('.dock-overlay-backdrop').exists()).toBe(false)
    expect(document.documentElement.dataset.aiDockOverlay).toBeUndefined()

    // Narrow desktop (960px): overlay drawer mode without wide spacer
    window.innerWidth = 960
    window.dispatchEvent(new Event('resize'))
    await nextTick()

    expect(wrapper.find('.ai-dock-spacer').exists()).toBe(false)
    expect(wrapper.find('.ai-copilot-dock').classes()).toContain('is-narrow-overlay')
    expect(wrapper.find('.dock-overlay-backdrop').exists()).toBe(true)
    expect(document.documentElement.dataset.aiDockOverlay).toBe('true')

    // Closing dock via backdrop hides dock & clears overlay attr
    await wrapper.find('.dock-overlay-backdrop').trigger('click')
    await nextTick()
    expect(aiStore.isDockOpen).toBe(false)
    expect(wrapper.find('.ai-copilot-dock').exists()).toBe(false)
    expect(document.documentElement.dataset.aiDockOverlay).toBeUndefined()
  })

  it('toggles AiThreadSidebar inside AiCopilotWorkspace and switches AiVoiceCallOverlay between full stage and mini bar', async () => {
    const aiStore = useAiStore()
    aiStore.threadSidebarOpen = false

    const wsWrapper = track(
      mount(AiCopilotWorkspace, {
        props: { eventId: 'evt-ws-1', mode: 'dock' },
        global: {
          plugins: [i18n]
        }
      })
    )
    await flushPromises()

    expect(wsWrapper.find('.thread-sidebar').exists()).toBe(false)
    const toggleBtn = wsWrapper.find('.hdr-icon-btn')
    await toggleBtn.trigger('click')
    await nextTick()
    expect(aiStore.threadSidebarOpen).toBe(true)
    expect(wsWrapper.find('.thread-sidebar').exists()).toBe(true)

    const capability = resolveVoiceCapability({
      id: 'p-gem',
      name: 'Gemini',
      presetId: 'gemini',
      protocol: 'GEMINI',
      apiKeyEncrypted: '****',
      hasApiKey: true,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      modelName: 'gemini-flash-latest',
      customModels: [],
      systemPrompt: '',
      temperature: 0.4,
      maxTokens: 4096,
      enableThinking: false,
      thinkingBudget: 0,
      anthropicVersion: '2023-06-01',
      maxContextMsgs: 16,
      proxyHost: '',
      proxyPort: null,
      isActive: true
    })

    const voiceWrapper = track(
      mount(AiVoiceCallOverlay, {
        props: {
          isActive: true,
          isMinimized: false,
          status: 'listening',
          engine: capability.engine,
          capability,
          isNativeLive: true,
          inputMode: 'vad',
          isMuted: false,
          isPttHolding: false,
          inputLevel: 0,
          outputLevel: 0,
          elapsedSeconds: 12,
          selectedModel: capability.defaultModel,
          selectedVoice: capability.voices[0]!.id,
          sttHelperProfileId: '',
          sttHelpers: [],
          activeSttProfile: null,
          autoSpeakTurnVoice: false,
          forceOpenAiRealtime: false,
          canUseBrowserSpeechRec: false,
          liveUserTranscript: '',
          liveAssistantTranscript: '',
          lastCompletedTurn: null,
          errorMessage: null,
          goAwayWarning: null
        },
        global: {
          plugins: [i18n]
        }
      })
    )

    expect(voiceWrapper.find('.voice-stage-overlay').exists()).toBe(true)
    expect(voiceWrapper.find('.voice-mini-bar').exists()).toBe(false)

    await voiceWrapper.setProps({ isMinimized: true })
    await nextTick()
    expect(voiceWrapper.find('.voice-stage-overlay').exists()).toBe(false)
    expect(voiceWrapper.find('.voice-mini-bar').exists()).toBe(true)

    await voiceWrapper.setProps({ isActive: false })
    await nextTick()
    expect(voiceWrapper.find('.voice-stage-overlay').exists()).toBe(false)
    expect(voiceWrapper.find('.voice-mini-bar').exists()).toBe(false)
  })

  it('applies pure-compositor WAAPI surface-tension transform to AiCopilotDock & AiThreadSidebar drawers and removes backdrop-filter from AiCopilotDock.css', async () => {
    const origAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origMatchMedia = window.matchMedia
    const animateCalls: Array<{ el: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []

    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        animateCalls.push({ el: this, keyframes, options })
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation
      }
    })

    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 960 })
      const aiStore = useAiStore()
      aiStore.setDockOpen(false)
      aiStore.setDockExpanded(false)

      const dockWrapper = track(
        mount(AiCopilotDock, {
          props: { eventId: 'evt-dock-surf' },
          global: {
            plugins: [i18n],
            stubs: {
              AiCopilotWorkspace: { template: '<div class="stub-workspace" />' }
            }
          }
        })
      )

      aiStore.setDockOpen(true)
      await nextTick()

      const dockEl = dockWrapper.find('.ai-copilot-dock')
      expect(dockEl.exists()).toBe(true)
      const dockCall = animateCalls.find((c) => c.el === dockEl.element)
      expect(dockCall).toBeDefined()
      expect(dockCall!.options.duration).toBe(640)
      expect(dockCall!.keyframes[0]?.transform).toBe('translate3d(24px, 0, 0) scaleX(0.975)')
      expect(dockCall!.keyframes[1]?.transform).toBe('translate3d(0px, 0, 0) scaleX(1)')

      // AiThreadSidebar drawer surface tension
      animateCalls.length = 0
      aiStore.threadSidebarOpen = false
      const wsWrapper = track(
        mount(AiCopilotWorkspace, {
          props: { eventId: 'evt-ws-surf', mode: 'dock' },
          global: { plugins: [i18n] }
        })
      )
      await flushPromises()
      await wsWrapper.find('.hdr-icon-btn').trigger('click')
      await nextTick()

      const sidebar = wsWrapper.find('.thread-sidebar')
      expect(sidebar.exists()).toBe(true)
      const sidebarCall = animateCalls.find((c) => c.el === sidebar.element)
      expect(sidebarCall).toBeDefined()
      expect(sidebarCall!.options.duration).toBe(640)
      expect(sidebarCall!.keyframes[0]?.transform).toBe('translate3d(-18px, 0, 0) scaleX(0.975)')
      expect(sidebarCall!.keyframes[1]?.transform).toBe('translate3d(0px, 0, 0) scaleX(1)')

      const dir = path.dirname(fileURLToPath(import.meta.url))
      const dockCss = fs.readFileSync(path.resolve(dir, '../components/ai/AiCopilotDock.css'), 'utf-8')
      expect(dockCss).not.toContain('backdrop-filter')
      expect(dockCss).not.toMatch(/width\s+\d+ms/)
    } finally {
      if (origAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origAnimate)
      else delete (HTMLElement.prototype as { animate?: unknown }).animate
      window.matchMedia = origMatchMedia
    }
  })

  it('animates AiChatComposer mode pill symmetrically in both ask->turbo and turbo->ask directions', async () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const composerSrc = fs.readFileSync(path.resolve(dir, '../components/ai/AiChatComposer.vue'), 'utf-8')
    expect(composerSrc).not.toContain('ai-composer-mode-pill')
    expect(composerSrc).not.toContain('LayoutGroup')

    const origAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
    const origMatchMedia = window.matchMedia
    let reducedMotion = false
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))

    const animateCalls: Array<{ el: HTMLElement; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        animateCalls.push({ el: this, keyframes, options })
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation
      }
    })

    const origOffsetLeft = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft')
    const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains('mode-seg-btn')) {
          return this.classList.contains('turbo') ? 36 : 2
        }
        return 0
      }
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList?.contains('mode-seg-btn')) {
          return this.classList.contains('turbo') ? 60 : 34
        }
        if (this.classList?.contains('mode-segmented')) return 100
        return 0
      }
    })

    try {
      const wrapper = track(
        mount(AiChatComposer, {
          props: {
            modelValue: '',
            isStreaming: false,
            knownTeams: [],
            aiMode: 'ask'
          },
          global: { plugins: [i18n] }
        })
      )
      await nextTick()

      // Positive preconditions: single persistent pill positioned on Ask button
      const pills = wrapper.findAll('.mode-seg-active-bg')
      expect(pills).toHaveLength(1)
      const pill = pills[0]!
      const pillEl = pill.element as HTMLElement
      expect(pill.classes()).toContain('is-positioned')
      expect(pill.classes()).not.toContain('is-turbo')
      expect(pillEl.style.left).toBe('2px')
      expect(pillEl.style.width).toBe('34px')

      // 1. ask -> turbo
      animateCalls.length = 0
      await wrapper.setProps({ aiMode: 'turbo' })
      await nextTick()
      await nextTick()

      expect(pill.classes()).toContain('is-turbo')
      expect(pillEl.style.left).toBe('36px')
      expect(pillEl.style.width).toBe('60px')
      const toTurboAnim = animateCalls.find((c) => c.el === pillEl)
      expect(toTurboAnim).toBeDefined()
      expect(Number(toTurboAnim!.options.duration)).toBeGreaterThanOrEqual(200)
      expect(String(toTurboAnim!.keyframes[0]?.transform)).toContain('translate3d(-34px, 0, 0)')
      expect(String(toTurboAnim!.keyframes[1]?.transform)).toBe('translate3d(0px, 0, 0) scale(1, 1)')

      // 2. turbo -> ask (the previously broken reverse direction)
      animateCalls.length = 0
      await wrapper.setProps({ aiMode: 'ask' })
      await nextTick()
      await nextTick()

      expect(pill.classes()).not.toContain('is-turbo')
      expect(pillEl.style.left).toBe('2px')
      expect(pillEl.style.width).toBe('34px')
      const toAskAnim = animateCalls.find((c) => c.el === pillEl)
      expect(toAskAnim).toBeDefined()
      expect(Number(toAskAnim!.options.duration)).toBeGreaterThanOrEqual(200)
      expect(String(toAskAnim!.keyframes[0]?.transform)).toContain('translate3d(34px, 0, 0)')
      expect(String(toAskAnim!.keyframes[1]?.transform)).toBe('translate3d(0px, 0, 0) scale(1, 1)')

      // 3. Reduced motion skips WAAPI while preserving target layout & state
      reducedMotion = true
      animateCalls.length = 0
      await wrapper.setProps({ aiMode: 'turbo' })
      await nextTick()
      await nextTick()
      expect(animateCalls.filter((c) => c.el === pillEl)).toHaveLength(0)
      expect(pill.classes()).toContain('is-turbo')
      expect(pillEl.style.left).toBe('36px')
    } finally {
      if (origOffsetLeft) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', origOffsetLeft)
      else delete (HTMLElement.prototype as { offsetLeft?: unknown }).offsetLeft
      if (origOffsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth)
      else delete (HTMLElement.prototype as { offsetWidth?: unknown }).offsetWidth
      if (origAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origAnimate)
      else delete (HTMLElement.prototype as { animate?: unknown }).animate
      window.matchMedia = origMatchMedia
    }
  })
})
