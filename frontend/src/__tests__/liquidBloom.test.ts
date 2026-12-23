import { defineComponent } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installLiquidOriginTracker,
  consumeLiquidOrigin,
  resetLiquidOriginTracker
} from '@/utils/liquidOrigin'

interface AnimateCall {
  el: HTMLElement
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  handle: { cancel: ReturnType<typeof vi.fn> }
}

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({})
  } as DOMRect
}

function dispatchPointerDown(x: number, y: number): void {
  const EvtCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
  const event = new EvtCtor('pointerdown', {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y
  })
  document.dispatchEvent(event)
}

function dispatchKeyDown(key: string, code?: string): void {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key,
    code
  })
  document.dispatchEvent(event)
}

describe('liquidOrigin tracker', () => {
  beforeEach(() => {
    resetLiquidOriginTracker()
    installLiquidOriginTracker()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    resetLiquidOriginTracker()
  })

  it('installLiquidOriginTracker is idempotent and consumes pointerdown coords once', () => {
    resetLiquidOriginTracker()
    const addSpy = vi.spyOn(document, 'addEventListener')

    installLiquidOriginTracker()
    installLiquidOriginTracker()

    expect(addSpy).toHaveBeenCalledTimes(2)
    expect(addSpy).toHaveBeenNthCalledWith(1, 'pointerdown', expect.any(Function), {
      capture: true,
      passive: true
    })
    expect(addSpy).toHaveBeenNthCalledWith(2, 'keydown', expect.any(Function), {
      capture: true,
      passive: true
    })

    dispatchPointerDown(120, 80)
    expect(consumeLiquidOrigin()).toEqual({ x: 120, y: 80 })
    expect(consumeLiquidOrigin()).toBeNull()
  })

  it('expires recorded origin when age exceeds maxAgeMs (800ms)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'))

    dispatchPointerDown(120, 80)
    vi.advanceTimersByTime(800)
    expect(consumeLiquidOrigin()).toEqual({ x: 120, y: 80 })

    dispatchPointerDown(210, 140)
    vi.advanceTimersByTime(801)
    expect(consumeLiquidOrigin()).toBeNull()
    expect(consumeLiquidOrigin(5000)).toBeNull()
  })

  it('clears recorded origin on Enter and Space keydown, preserving it on other keys', () => {
    dispatchPointerDown(120, 80)
    dispatchKeyDown('Tab', 'Tab')
    expect(consumeLiquidOrigin()).toEqual({ x: 120, y: 80 })

    dispatchPointerDown(120, 80)
    dispatchKeyDown('Enter', 'Enter')
    expect(consumeLiquidOrigin()).toBeNull()

    dispatchPointerDown(120, 80)
    dispatchKeyDown(' ', 'Space')
    expect(consumeLiquidOrigin()).toBeNull()
  })

  it('resetLiquidOriginTracker removes listeners and clears pending origin', () => {
    dispatchPointerDown(50, 60)
    resetLiquidOriginTracker()
    expect(consumeLiquidOrigin()).toBeNull()

    dispatchPointerDown(70, 80)
    expect(consumeLiquidOrigin()).toBeNull()
  })
})

describe('v-liquid-bloom directive', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  const origAnimateDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
  const origGetRectDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
  const origMatchMedia = window.matchMedia

  let animateCalls: AnimateCall[] = []
  let activeCardRect: DOMRect = makeRect(200, 150, 400, 300)

  function mountBloomModal(opts: { size?: 'large' | 'small'; itemCount?: number } = {}) {
    const { size, itemCount = 0 } = opts
    const Comp = defineComponent({
      props: {
        bloomSize: {
          type: String as () => 'large' | 'small' | undefined,
          default: undefined
        },
        count: {
          type: Number,
          default: 0
        }
      },
      template:
        size === undefined
          ? `<div class="modal-card" v-liquid-bloom><div v-for="n in count" :key="n" data-bloom-item>item {{ n }}</div></div>`
          : `<div class="modal-card" v-liquid-bloom="bloomSize"><div v-for="n in count" :key="n" data-bloom-item>item {{ n }}</div></div>`
    })

    return track(
      mount(Comp, {
        attachTo: document.body,
        props: {
          bloomSize: size,
          count: itemCount
        }
      })
    )
  }

  beforeEach(() => {
    animateCalls = []
    activeCardRect = makeRect(200, 150, 400, 300)

    resetLiquidOriginTracker()
    installLiquidOriginTracker()

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))

    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement): DOMRect {
        if (this.classList?.contains('modal-card')) {
          return activeCardRect
        }
        return makeRect(0, 0, 0, 0)
      }
    })

    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (
        this: HTMLElement,
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions
      ): Animation {
        const handle = { cancel: vi.fn() }
        animateCalls.push({ el: this, keyframes, options, handle })
        return handle as unknown as Animation
      }
    })
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    document.body.innerHTML = ''
    resetLiquidOriginTracker()
    vi.useRealTimers()

    if (origAnimateDesc) {
      Object.defineProperty(HTMLElement.prototype, 'animate', origAnimateDesc)
    } else {
      delete (HTMLElement.prototype as { animate?: unknown }).animate
    }

    if (origGetRectDesc) {
      Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRectDesc)
    } else {
      delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
    }

    window.matchMedia = origMatchMedia
    vi.restoreAllMocks()
  })

  it('clamps outside pointerdown(120, 80) to card bounds and applies 0.12 translation offset', () => {
    activeCardRect = makeRect(200, 150, 400, 300) // center = (400, 300)
    dispatchPointerDown(120, 80)

    const wrapper = mountBloomModal()
    const cardEl = wrapper.find('.modal-card').element as HTMLElement

    expect(animateCalls).toHaveLength(1)
    const call = animateCalls[0]!
    expect(call.el).toBe(cardEl)
    expect(call.options.duration).toBe(700)
    expect(String(call.options.easing)).toContain('linear(')
    expect(call.options.fill).toBe('none')
    expect(cardEl.style.transformOrigin).toBe('0px 0px')

    expect(call.keyframes).toEqual([
      {
        transform: 'translate3d(-33.6px, -26.4px, 0) scale(0.88)',
        opacity: 0
      },
      {
        transform: 'translate3d(0px, 0px, 0) scale(1)',
        opacity: 1
      }
    ])
  })

  it('computes relative origin inside card without translation offset', () => {
    activeCardRect = makeRect(100, 50, 400, 300)
    dispatchPointerDown(120, 80) // relative (20, 30)

    const wrapper = mountBloomModal({ size: 'large' })
    const cardEl = wrapper.find('.modal-card').element as HTMLElement

    expect(animateCalls).toHaveLength(1)
    expect(cardEl.style.transformOrigin).toBe('20px 30px')
    expect(animateCalls[0]!.keyframes).toEqual([
      {
        transform: 'translate3d(0px, 0px, 0) scale(0.88)',
        opacity: 0
      },
      {
        transform: 'translate3d(0px, 0px, 0) scale(1)',
        opacity: 1
      }
    ])
  })

  it('animates up to 6 [data-bloom-item] children with 55ms stagger for large and skips items for small', () => {
    dispatchPointerDown(300, 250)
    const largeWrapper = mountBloomModal({ size: 'large', itemCount: 8 })
    const largeItems = largeWrapper.findAll('[data-bloom-item]').map((w) => w.element as HTMLElement)

    // 1 card + 6 children (items 7 and 8 are capped)
    expect(animateCalls).toHaveLength(7)
    expect(animateCalls[0]!.options.duration).toBe(700)

    for (let i = 0; i < 6; i++) {
      const itemCall = animateCalls[i + 1]!
      expect(itemCall.el).toBe(largeItems[i])
      expect(itemCall.keyframes).toEqual([
        {
          transform: 'translateY(10px)',
          opacity: 0
        },
        {
          transform: 'translateY(0px)',
          opacity: 1
        }
      ])
      expect(itemCall.options).toEqual({
        duration: 400,
        delay: 140 + i * 55,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'both'
      })
    }

    // Small size does NOT animate [data-bloom-item] children
    animateCalls = []
    dispatchPointerDown(300, 250)
    const smallWrapper = mountBloomModal({ size: 'small', itemCount: 4 })
    expect(animateCalls).toHaveLength(1)
    expect(animateCalls[0]!.el).toBe(smallWrapper.find('.modal-card').element)
    expect(animateCalls[0]!.options.duration).toBe(520)
  })

  it('does not call animate when prefers-reduced-motion is reduce', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))

    dispatchPointerDown(120, 80)
    mountBloomModal({ size: 'large', itemCount: 3 })

    expect(animateCalls).toHaveLength(0)
  })

  it('falls back to card center when origin is expired (>800ms) or cleared by Enter keydown', () => {
    activeCardRect = makeRect(200, 150, 400, 300) // center = (200, 150)

    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'))

    dispatchPointerDown(120, 80)
    vi.advanceTimersByTime(850)
    const expiredWrapper = mountBloomModal({ size: 'small' })

    expect(animateCalls).toHaveLength(1)
    expect((expiredWrapper.find('.modal-card').element as HTMLElement).style.transformOrigin).toBe('200px 150px')
    expect(animateCalls[0]!.keyframes[0]).toEqual({
      transform: 'translate3d(0px, 0px, 0) scale(0.88)',
      opacity: 0
    })

    // Enter keydown fallback
    animateCalls = []
    dispatchPointerDown(120, 80)
    dispatchKeyDown('Enter', 'Enter')
    const keyWrapper = mountBloomModal({ size: 'small' })

    expect(animateCalls).toHaveLength(1)
    expect((keyWrapper.find('.modal-card').element as HTMLElement).style.transformOrigin).toBe('200px 150px')
    expect(animateCalls[0]!.keyframes[0]).toEqual({
      transform: 'translate3d(0px, 0px, 0) scale(0.88)',
      opacity: 0
    })
  })

  it('cancels all active animations on unmount for clean interruption', () => {
    dispatchPointerDown(300, 250)
    const wrapper = mountBloomModal({ size: 'large', itemCount: 3 })

    expect(animateCalls).toHaveLength(4)
    for (const call of animateCalls) {
      expect(call.handle.cancel).not.toHaveBeenCalled()
    }

    wrapper.unmount()

    for (const call of animateCalls) {
      expect(call.handle.cancel).toHaveBeenCalledTimes(1)
    }
  })

  it('resolves v-liquid-bloom globally from vitest.setup without unresolved directive warnings', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mountBloomModal({ size: 'small' })

    const directiveWarnings = warnSpy.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes('Failed to resolve directive'))
    )
    expect(directiveWarnings).toHaveLength(0)
  })
})
