import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRouter, createMemoryHistory } from 'vue-router'
import { hideLoginLogoForBootHandoff, runAndroidBootHandoff } from '@/utils/androidBootHandoff'

describe('androidBootHandoff', () => {
  const originalFlag = (window as unknown as { __SP27_ANDROID_SHELL__?: boolean }).__SP27_ANDROID_SHELL__
  const originalHost = (window as unknown as { sp27AndroidHost?: unknown }).sp27AndroidHost
  let listeners: Set<(ev: MessageEvent) => void>
  let postedMessages: string[]
  let cleanup: (() => void) | null

  function emitNativeEvent(event: string, payload: unknown) {
    const data = JSON.stringify({ event, payload })
    for (const fn of listeners) {
      fn({ data } as MessageEvent)
    }
  }

  function installMockAndroidHost(
    insets = { top: 36, bottom: 24, left: 0, right: 0, imeBottom: 0 }
  ) {
    listeners = new Set()
    postedMessages = []
    ;(window as unknown as { __SP27_ANDROID_SHELL__?: boolean }).__SP27_ANDROID_SHELL__ = true
    ;(window as unknown as { sp27AndroidHost?: unknown }).sp27AndroidHost = {
      postMessage(msg: string) {
        postedMessages.push(msg)
        const req = JSON.parse(msg) as { id: string; method: string }
        if (req.method === 'system.bootReady') {
          queueMicrotask(() => {
            const resp = JSON.stringify({ id: req.id, ok: true, result: { accepted: true } })
            for (const fn of listeners) {
              fn({ data: resp } as MessageEvent)
            }
          })
        } else if (req.method === 'system.getInsets') {
          queueMicrotask(() => {
            const resp = JSON.stringify({ id: req.id, ok: true, result: insets })
            for (const fn of listeners) {
              fn({ data: resp } as MessageEvent)
            }
          })
        }
      },
      addEventListener(type: string, fn: (ev: MessageEvent) => void) {
        if (type === 'message') listeners.add(fn)
      },
      removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
        if (type === 'message') listeners.delete(fn)
      },
    }
  }

  function makeRouter() {
    return createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'login', component: { template: '<div />' } },
        { path: '/dashboard', name: 'dashboard', component: { template: '<div />' } },
        { path: '/event/:eventId', name: 'event', component: { template: '<div />' } },
      ],
    })
  }

  function stubRect(el: Element, left: number, top: number, width: number, height: number) {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      x: left,
      y: top,
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    document.body.innerHTML = ''
    document.documentElement.classList.remove('sp27-boot-morphing')
    document.documentElement.classList.remove('sp27-boot-settled')
    document.documentElement.style.removeProperty('--sat')
    document.documentElement.style.removeProperty('--sab')
    document.documentElement.style.removeProperty('--sal')
    document.documentElement.style.removeProperty('--sar')
    document.documentElement.style.removeProperty('--ime-inset-bottom')
    cleanup = null
  })

  afterEach(() => {
    cleanup?.()
    cleanup = null
    vi.useRealTimers()
    localStorage.clear()
    document.body.innerHTML = ''
    document.documentElement.classList.remove('sp27-boot-morphing')
    document.documentElement.classList.remove('sp27-boot-settled')
    document.documentElement.style.removeProperty('--sat')
    document.documentElement.style.removeProperty('--sab')
    document.documentElement.style.removeProperty('--sal')
    document.documentElement.style.removeProperty('--sar')
    document.documentElement.style.removeProperty('--ime-inset-bottom')
    ;(window as unknown as { __SP27_ANDROID_SHELL__?: boolean }).__SP27_ANDROID_SHELL__ = originalFlag
    if (originalHost === undefined) {
      delete (window as unknown as { sp27AndroidHost?: unknown }).sp27AndroidHost
    } else {
      ;(window as unknown as { sp27AndroidHost?: unknown }).sp27AndroidHost = originalHost
    }
  })

  it('does nothing outside Android shell', async () => {
    ;(window as unknown as { __SP27_ANDROID_SHELL__?: boolean }).__SP27_ANDROID_SHELL__ = false
    delete (window as unknown as { sp27AndroidHost?: unknown }).sp27AndroidHost
    const posted: string[] = []
    hideLoginLogoForBootHandoff()
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)

    cleanup = runAndroidBootHandoff(makeRouter())
    await vi.runAllTimersAsync()
    expect(posted).toHaveLength(0)
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
  })

  it('reports exact login logo rect on Android shell and clears class on bootSplashFinished', async () => {
    installMockAndroidHost()
    const img = document.createElement('img')
    img.className = 'login-brand-logo'
    stubRect(img, 169, 235.5, 52, 52)
    document.body.appendChild(img)

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)
    expect(document.documentElement.classList.contains('sp27-boot-settled')).toBe(true)

    cleanup = runAndroidBootHandoff(router)
    await vi.advanceTimersByTimeAsync(100)

    const bootCall = postedMessages
      .map((raw) => JSON.parse(raw) as { method: string; params: Record<string, unknown> })
      .find((m) => m.method === 'system.bootReady')
    expect(bootCall).toBeDefined()
    expect(bootCall?.params.hasTarget).toBe(true)
    expect(bootCall?.params.targetRect).toMatchObject({
      left: 169,
      top: 235.5,
      width: 52,
      height: 52,
    })
    // Class remains active until native emits system.bootSplashFinished.
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)

    emitNativeEvent('system.bootSplashFinished', { finished: true })
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
    // Settled class stays so landing entry animations never replay when morphing finishes.
    expect(document.documentElement.classList.contains('sp27-boot-settled')).toBe(true)
  })

  it('waits for auto-login redirect, applies --sat insets, and targets Dashboard top-left logo', async () => {
    installMockAndroidHost({ top: 36, bottom: 24, left: 0, right: 0, imeBottom: 0 })
    localStorage.setItem(
      'scoutingpro-user',
      JSON.stringify({ id: 'u1', username: 'alice', token: 'tok1' })
    )

    // Login logo exists initially while still on '/' to prove we do NOT prematurely measure it.
    const loginLogo = document.createElement('img')
    loginLogo.className = 'login-brand-logo'
    stubRect(loginLogo, 169, 235.5, 52, 52)
    document.body.appendChild(loginLogo)

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    cleanup = runAndroidBootHandoff(router)

    // Simulate LoginView.onMounted redirecting to /dashboard 30ms later.
    await vi.advanceTimersByTimeAsync(30)
    document.body.innerHTML = ''
    const dash = document.createElement('div')
    dash.className = 'dashboard'
    const dashLogo = document.createElement('img')
    dashLogo.className = 'brand-logo'
    stubRect(dashLogo, 12, 46, 24, 24)
    dash.appendChild(dashLogo)
    document.body.appendChild(dash)
    await router.replace('/dashboard')

    await vi.advanceTimersByTimeAsync(150)

    expect(document.documentElement.style.getPropertyValue('--sat')).toBe('36px')
    const bootCall = postedMessages
      .map((raw) => JSON.parse(raw) as { method: string; params: Record<string, unknown> })
      .find((m) => m.method === 'system.bootReady')
    expect(bootCall).toBeDefined()
    expect(bootCall?.params.hasTarget).toBe(true)
    expect(bootCall?.params.targetRect).toMatchObject({
      left: 12,
      top: 46,
      width: 24,
      height: 24,
    })
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)

    emitNativeEvent('system.bootSplashFinished', { finished: true })
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
    expect(document.documentElement.classList.contains('sp27-boot-settled')).toBe(true)
  })

  it('targets Dashboard top-left logo directly when already landed on /dashboard', async () => {
    installMockAndroidHost({ top: 32, bottom: 20, left: 0, right: 0, imeBottom: 0 })
    localStorage.setItem(
      'scoutingpro-user',
      JSON.stringify({ id: 'u1', username: 'alice', token: 'tok1' })
    )

    const dash = document.createElement('div')
    dash.className = 'dashboard'
    const dashLogo = document.createElement('img')
    dashLogo.className = 'brand-logo'
    stubRect(dashLogo, 12, 42, 24, 24)
    dash.appendChild(dashLogo)
    document.body.appendChild(dash)

    const router = makeRouter()
    await router.push('/dashboard')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    cleanup = runAndroidBootHandoff(router)
    await vi.advanceTimersByTimeAsync(150)

    expect(document.documentElement.style.getPropertyValue('--sat')).toBe('32px')
    const bootCall = postedMessages
      .map((raw) => JSON.parse(raw) as { method: string; params: Record<string, unknown> })
      .find((m) => m.method === 'system.bootReady')
    expect(bootCall?.params.hasTarget).toBe(true)
    expect(bootCall?.params.targetRect).toMatchObject({
      left: 12,
      top: 42,
      width: 24,
      height: 24,
    })
  })

  it('reports hasTarget=false when auto-login redirects to a non-landing route like /event/42', async () => {
    installMockAndroidHost()
    localStorage.setItem(
      'scoutingpro-user',
      JSON.stringify({ id: 'u1', username: 'alice', token: 'tok1' })
    )

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    cleanup = runAndroidBootHandoff(router)

    await vi.advanceTimersByTimeAsync(20)
    await router.replace('/event/42')
    await vi.advanceTimersByTimeAsync(100)

    const bootCall = postedMessages
      .map((raw) => JSON.parse(raw) as { method: string; params: Record<string, unknown> })
      .find((m) => m.method === 'system.bootReady')
    expect(bootCall).toBeDefined()
    expect(bootCall?.params.hasTarget).toBe(false)
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
  })

  it('reports hasTarget=false and immediately unhides when target logo is absent', async () => {
    installMockAndroidHost()
    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)

    cleanup = runAndroidBootHandoff(router)
    await vi.advanceTimersByTimeAsync(1000)

    const bootCall = postedMessages
      .map((raw) => JSON.parse(raw) as { method: string; params: Record<string, unknown> })
      .find((m) => m.method === 'system.bootReady')
    expect(bootCall).toBeDefined()
    expect(bootCall?.params.hasTarget).toBe(false)
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
  })

  it('clears sp27-boot-morphing via safety timeout if native never emits finished', async () => {
    installMockAndroidHost()
    const img = document.createElement('img')
    img.className = 'login-brand-logo'
    stubRect(img, 100, 200, 52, 52)
    document.body.appendChild(img)

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    cleanup = runAndroidBootHandoff(router)

    await vi.advanceTimersByTimeAsync(1000)
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)

    await vi.advanceTimersByTimeAsync(5200)
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(false)
  })
})
