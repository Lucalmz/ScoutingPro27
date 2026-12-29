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

  function installMockAndroidHost() {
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
      routes: [{ path: '/', component: { template: '<div />' } }],
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    document.documentElement.classList.remove('sp27-boot-morphing')
    cleanup = null
  })

  afterEach(() => {
    cleanup?.()
    cleanup = null
    vi.useRealTimers()
    document.body.innerHTML = ''
    document.documentElement.classList.remove('sp27-boot-morphing')
    document.documentElement.classList.remove('sp27-boot-settled')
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
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue({
      x: 169,
      y: 235.5,
      left: 169,
      top: 235.5,
      right: 221,
      bottom: 287.5,
      width: 52,
      height: 52,
      toJSON: () => ({}),
    } as DOMRect)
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
    // Settled class stays so LoginView's entry animations never replay when morphing finishes.
    expect(document.documentElement.classList.contains('sp27-boot-settled')).toBe(true)
  })

  it('reports hasTarget=false and immediately unhides when login logo is absent', async () => {
    installMockAndroidHost()
    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    hideLoginLogoForBootHandoff()
    expect(document.documentElement.classList.contains('sp27-boot-morphing')).toBe(true)

    cleanup = runAndroidBootHandoff(router)
    await vi.advanceTimersByTimeAsync(100)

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
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 200,
      left: 100,
      top: 200,
      right: 152,
      bottom: 252,
      width: 52,
      height: 52,
      toJSON: () => ({}),
    } as DOMRect)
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
