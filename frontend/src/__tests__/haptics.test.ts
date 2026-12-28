import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { androidBridge } from '@/utils/androidBridge'
import {
  hapticFeedback,
  hapticHeavy,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
  hapticWarning
} from '@/utils/haptics'

describe('haptics', () => {
  const origFlag = window.__SP27_ANDROID_SHELL__
  const origHost = window.sp27AndroidHost
  const origVibrate = navigator.vibrate

  beforeEach(() => {
    delete window.__SP27_ANDROID_SHELL__
    delete window.sp27AndroidHost
    vi.restoreAllMocks()
  })

  afterEach(() => {
    if (origFlag !== undefined) window.__SP27_ANDROID_SHELL__ = origFlag
    else delete window.__SP27_ANDROID_SHELL__
    if (origHost !== undefined) window.sp27AndroidHost = origHost
    else delete window.sp27AndroidHost
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: origVibrate
    })
  })

  it('routes haptic helpers to native Android system.haptic bridge when running in Android Shell', () => {
    const hapticSpy = vi.spyOn(androidBridge.system, 'haptic').mockResolvedValue({ fired: true, style: 'medium' })
    const vibrateSpy = vi.fn(() => true)
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrateSpy
    })

    window.__SP27_ANDROID_SHELL__ = true
    window.sp27AndroidHost = { postMessage: vi.fn(), onmessage: null }

    hapticLight()
    hapticMedium()
    hapticHeavy()
    hapticSelection()
    hapticSuccess()
    hapticWarning()
    hapticFeedback(28)
    hapticFeedback([35, 45, 35])
    hapticFeedback([18, 45, 18])

    expect(hapticSpy.mock.calls.map((c) => c[0])).toEqual([
      'light',
      'medium',
      'heavy',
      'selection',
      'success',
      'warning',
      'heavy',
      'warning',
      'success'
    ])
    expect(vibrateSpy).not.toHaveBeenCalled()
  })

  it('falls back to navigator.vibrate on standard web / PWA outside Android Shell', () => {
    const hapticSpy = vi.spyOn(androidBridge.system, 'haptic').mockResolvedValue({ fired: true, style: 'light' })
    const vibrateSpy = vi.fn(() => true)
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrateSpy
    })

    hapticLight()
    hapticMedium()
    hapticHeavy()
    hapticSelection()
    hapticSuccess()
    hapticWarning()

    expect(hapticSpy).not.toHaveBeenCalled()
    expect(vibrateSpy.mock.calls).toEqual([
      [10],
      [18],
      [28],
      [12],
      [[18, 45, 18]],
      [[35, 45, 35]]
    ])
  })
})
