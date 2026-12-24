import { defineComponent, ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiquidModal from '@/components/common/LiquidModal.vue'
import {
  buildLiquidDetachCloseFrames,
  buildLiquidDetachOpenFrames,
  buildLiquidVtCloseFrames,
  buildLiquidVtOpenFrames
} from '@/utils/liquidDetach'
import {
  installLiquidOriginTracker,
  resetLiquidOriginTracker
} from '@/utils/liquidOrigin'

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

function dispatchPointerDownOn(target: Element, x: number, y: number): void {
  const EvtCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
  const event = new EvtCtor('pointerdown', {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y
  })
  target.dispatchEvent(event)
}

function setupMockVtSpy() {
  const docAny = document as Document & { startViewTransition?: any }
  const spy = vi.fn()
  docAny.startViewTransition = spy
  return { spy }
}

describe('liquidDetach & LiquidModal', () => {
  const docAny = document as Document & { startViewTransition?: any }
  const origStartVT = docAny.startViewTransition
  const origMatchMedia = window.matchMedia
  const origElAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')
  const wrappers: VueWrapper<any>[] = []

  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    resetLiquidOriginTracker()
    installLiquidOriginTracker()
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    document.body.innerHTML = ''
    resetLiquidOriginTracker()
    if (origStartVT === undefined) delete docAny.startViewTransition
    else docAny.startViewTransition = origStartVT
    window.matchMedia = origMatchMedia
    if (origElAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', origElAnimate)
    else delete (HTMLElement.prototype as { animate?: unknown }).animate
    delete document.documentElement.dataset.transitionType
    delete document.documentElement.dataset.vtScope
    vi.restoreAllMocks()
  })

  it('builds directional lift & crisp settle keyframes for LiquidModal and spherical-droplet VT keyframes for profile morph', () => {
    const btnRect = makeRect(1000, 20, 120, 36)
    const modalRect = makeRect(460, 180, 520, 420)

    const openFrames = buildLiquidDetachOpenFrames(btnRect, modalRect)
    expect(openFrames).toHaveLength(2)
    expect(openFrames[0]?.opacity).toBe(0)
    expect(String(openFrames[0]?.transform)).toContain('scale(0.94)')
    const openMatch = String(openFrames[0]?.transform).match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)/)
    expect(openMatch).not.toBeNull()
    expect(Number(openMatch![1])).toBeGreaterThan(0)
    expect(Number(openMatch![1])).toBeLessThanOrEqual(32)
    expect(Number(openMatch![2])).toBeLessThan(0)
    expect(Number(openMatch![2])).toBeGreaterThanOrEqual(-24)
    expect(openFrames[1]).toEqual({
      offset: 1,
      transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
      opacity: 1
    })
    for (const frame of openFrames) {
      expect(frame).not.toHaveProperty('width')
      expect(frame).not.toHaveProperty('height')
      expect(frame).not.toHaveProperty('borderRadius')
    }

    // Centered trigger falls back to subtle 12px upward settle
    const centeredOpen = buildLiquidDetachOpenFrames(makeRect(660, 370, 120, 40), modalRect)
    expect(centeredOpen[0]?.transform).toBe('translate3d(0px, 12px, 0) scale(0.94)')

    const closeFrames = buildLiquidDetachCloseFrames(modalRect, btnRect)
    expect(closeFrames).toHaveLength(2)
    expect(closeFrames[0]).toEqual({
      offset: 0,
      transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
      opacity: 1
    })
    expect(closeFrames[1]?.opacity).toBe(0)
    expect(String(closeFrames[1]?.transform)).toContain('scale(0.96)')
    for (const frame of closeFrames) {
      expect(frame).not.toHaveProperty('width')
      expect(frame).not.toHaveProperty('height')
      expect(frame).not.toHaveProperty('borderRadius')
    }

    // VT morph passes through an explicit equal-dimension spherical droplet stage (999px) with zero per-segment easing stalls
    const vtOpen = buildLiquidVtOpenFrames(btnRect, modalRect, '20px', '18px')
    expect(vtOpen).toHaveLength(4)
    expect(vtOpen[1]?.borderRadius).toBe('999px')
    expect(vtOpen[1]?.width).toBe(vtOpen[1]?.height)
    expect(vtOpen[3]).toMatchObject({ offset: 1, width: '520px', height: '420px', borderRadius: '18px' })
    for (const frame of vtOpen) {
      expect(frame.easing).toBeUndefined()
    }

    const vtClose = buildLiquidVtCloseFrames(modalRect, btnRect, '18px', '20px')
    expect(vtClose).toHaveLength(3)
    expect(vtClose[0]).toMatchObject({ offset: 0, width: '520px', height: '420px', borderRadius: '18px' })
    expect(vtClose[1]?.borderRadius).toBe('999px')
    expect(vtClose[1]?.width).toBe(vtClose[1]?.height)
    expect(vtClose[2]).toMatchObject({ offset: 1, width: '120px', height: '36px', borderRadius: '20px' })
    for (const frame of vtClose) {
      expect(frame.easing).toBeUndefined()
    }
  })

  it('detaches liquid droplet from clicked button without startViewTransition, inflates into modal page, and merges back + restores focus on close', async () => {
    const { spy } = setupMockVtSpy()
    const animateCalls: Array<{
      el: HTMLElement
      keyframes: Keyframe[]
      options?: KeyframeAnimationOptions
      resolveFinished: () => void
    }> = []

    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
        let resolveFinished!: () => void
        const finished = new Promise<void>((r) => {
          resolveFinished = r
        })
        animateCalls.push({ el: this, keyframes, options, resolveFinished })
        return { cancel: vi.fn(), finished } as unknown as Animation
      }
    })

    const Host = defineComponent({
      components: { LiquidModal },
      setup() {
        const open = ref(false)
        return { open }
      },
      template: `
        <div>
          <button type="button" class="open-trigger" @click="open = true">Open</button>
          <LiquidModal :open="open" size="large" @close="open = false">
            <h3 class="modal-heading" data-bloom-item>Modal Body</h3>
          </LiquidModal>
        </div>
      `
    })

    const origGetRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement): DOMRect {
        if (this.classList?.contains('open-trigger')) return makeRect(980, 24, 110, 36)
        if (this.classList?.contains('liquid-modal-card')) return makeRect(460, 180, 520, 360)
        return makeRect(0, 0, 0, 0)
      }
    })

    try {
      const wrapper = track(mount(Host, { attachTo: document.body }))
      const triggerBtn = wrapper.find('button.open-trigger').element as HTMLButtonElement

      dispatchPointerDownOn(triggerBtn, 1020, 40)
      await wrapper.find('button.open-trigger').trigger('click')
      await flushPromises()

      // Positive precondition: modal card mounted with zero startViewTransition and zero SVG overlay
      expect(spy).not.toHaveBeenCalled()
      const cardEl = document.body.querySelector('.liquid-modal-card') as HTMLElement | null
      expect(cardEl).toBeTruthy()
      expect(cardEl!.style.viewTransitionName || '').toBe('')
      expect(document.body.querySelectorAll('svg[data-liquid-bridge="true"]')).toHaveLength(0)
      expect(document.body.querySelectorAll('[data-liquid-overlay-host="true"]')).toHaveLength(0)

      // Zero trigger button deformation
      const triggerCalls = animateCalls.filter((c) => c.el === triggerBtn)
      expect(triggerCalls).toHaveLength(0)

      const cardOpenCalls = animateCalls.filter((c) => c.el === cardEl)
      expect(cardOpenCalls).toHaveLength(1)
      expect(cardOpenCalls[0]!.options?.duration).toBe(380)
      expect(cardOpenCalls[0]!.keyframes[0]?.opacity).toBe(0)
      expect(cardOpenCalls[0]!.keyframes[1]?.opacity).toBe(1)
      expect(String(cardOpenCalls[0]!.keyframes[0]?.transform)).toContain('translate3d(')
      // Transform origin is clamped toward the top-right trigger (520 * 0.8 = 416px, 360 * 0.2 = 72px)
      expect(cardEl!.style.transformOrigin).toBe('416px 72px')

      const itemEl = cardEl!.querySelector('.modal-heading') as HTMLElement
      const itemCalls = animateCalls.filter((c) => c.el === itemEl)
      expect(itemCalls).toHaveLength(1)
      expect(itemCalls[0]!.options?.duration).toBe(260)

      animateCalls.forEach((c) => c.resolveFinished())
      await flushPromises()
      expect(cardEl!.style.transformOrigin).toBe('')

      animateCalls.length = 0
      ;(document.body.querySelector('.liquid-modal-overlay') as HTMLElement).click()
      await flushPromises()

      expect(spy).not.toHaveBeenCalled()
      const cardCloseCall = animateCalls.find((c) => c.el === cardEl)
      expect(cardCloseCall).toBeDefined()
      expect(cardCloseCall!.options?.duration).toBe(240)
      expect(cardCloseCall!.keyframes[cardCloseCall!.keyframes.length - 1]?.opacity).toBe(0)

      animateCalls.forEach((c) => c.resolveFinished())
      await flushPromises()
      expect(document.body.querySelector('.liquid-modal-card')).toBeNull()
      expect(document.body.querySelectorAll('svg[data-liquid-bridge="true"]')).toHaveLength(0)
      expect(document.body.querySelectorAll('[data-liquid-overlay-host="true"]')).toHaveLength(0)
      expect(document.activeElement).toBe(triggerBtn)
    } finally {
      if (origGetRect) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRect)
      else delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
    }
  })

  it('skips WAAPI animations under reduced-motion while still opening and closing cleanly', async () => {
    const animateSpy = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: animateSpy
    })
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))

    const Host = defineComponent({
      components: { LiquidModal },
      setup() {
        const open = ref(false)
        return { open }
      },
      template: `
        <div>
          <button type="button" class="open-trigger" @click="open = true">Open</button>
          <LiquidModal :open="open" size="small" @close="open = false">
            <p class="modal-copy">Hello</p>
          </LiquidModal>
        </div>
      `
    })

    const wrapper = track(mount(Host, { attachTo: document.body }))
    const triggerBtn = wrapper.find('button.open-trigger').element as HTMLButtonElement
    vi.spyOn(triggerBtn, 'getBoundingClientRect').mockReturnValue(makeRect(100, 40, 90, 32))

    dispatchPointerDownOn(triggerBtn, 120, 52)
    await wrapper.find('button.open-trigger').trigger('click')
    await flushPromises()

    expect(animateSpy).not.toHaveBeenCalled()
    expect(document.body.querySelector('.modal-copy')).not.toBeNull()
    expect(document.body.querySelectorAll('svg[data-liquid-bridge="true"]')).toHaveLength(0)

    ;(document.body.querySelector('.liquid-modal-overlay') as HTMLElement).click()
    await flushPromises()
    expect(document.body.querySelector('.modal-copy')).toBeNull()
  })

  it('uses 300ms directional lift without item stagger for small modals and keeps zero SVG bridges', async () => {
    const animateCalls: Array<{
      el: HTMLElement
      keyframes: Keyframe[]
      options?: KeyframeAnimationOptions
      resolveFinished: () => void
    }> = []

    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
        let resolveFinished!: () => void
        const finished = new Promise<void>((r) => {
          resolveFinished = r
        })
        animateCalls.push({ el: this, keyframes, options, resolveFinished })
        return { cancel: vi.fn(), finished } as unknown as Animation
      }
    })

    const Host = defineComponent({
      components: { LiquidModal },
      setup() {
        const open = ref(false)
        return { open }
      },
      template: `
        <div>
          <button type="button" class="open-trigger" @click="open = true">Small</button>
          <LiquidModal :open="open" size="small" @close="open = false">
            <h3 class="small-heading" data-bloom-item>Confirm</h3>
          </LiquidModal>
        </div>
      `
    })

    const origGetRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement): DOMRect {
        if (this.classList?.contains('open-trigger')) return makeRect(80, 620, 100, 36)
        if (this.classList?.contains('liquid-modal-card')) return makeRect(480, 240, 400, 220)
        return makeRect(0, 0, 0, 0)
      }
    })

    try {
      const wrapper = track(mount(Host, { attachTo: document.body }))
      const triggerBtn = wrapper.find('button.open-trigger').element as HTMLButtonElement
      dispatchPointerDownOn(triggerBtn, 120, 635)
      await wrapper.find('button.open-trigger').trigger('click')
      await flushPromises()

      const cardEl = document.body.querySelector('.liquid-modal-card') as HTMLElement
      const itemEl = cardEl.querySelector('.small-heading') as HTMLElement
      const cardCall = animateCalls.find((c) => c.el === cardEl)
      expect(cardCall).toBeDefined()
      expect(cardCall!.options?.duration).toBe(300)
      expect(cardEl.style.transformOrigin).toBe('80px 176px')
      expect(animateCalls.filter((c) => c.el === itemEl)).toHaveLength(0)
      expect(animateCalls.filter((c) => c.el === triggerBtn)).toHaveLength(0)
      expect(document.body.querySelectorAll('svg[data-liquid-bridge="true"]')).toHaveLength(0)
      expect(document.body.querySelectorAll('[data-liquid-overlay-host="true"]')).toHaveLength(0)

      animateCalls.forEach((c) => c.resolveFinished())
      await flushPromises()
    } finally {
      if (origGetRect) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRect)
      else delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
    }
  })

  it('aborts in-flight closeDetach when reopened without a fresh pointerdown trigger so modal never locks out', async () => {
    const animateCalls: Array<{
      el: HTMLElement
      keyframes: Keyframe[]
      options?: KeyframeAnimationOptions
      cancel: ReturnType<typeof vi.fn>
      resolveFinished: () => void
    }> = []

    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, keyframes: Keyframe[], options?: KeyframeAnimationOptions) {
        let resolveFinished!: () => void
        const finished = new Promise<void>((r) => {
          resolveFinished = r
        })
        const cancel = vi.fn(() => resolveFinished())
        animateCalls.push({ el: this, keyframes, options, cancel, resolveFinished })
        return { cancel, finished } as unknown as Animation
      }
    })

    const Host = defineComponent({
      components: { LiquidModal },
      setup() {
        const open = ref(false)
        const closeCount = ref(0)
        return { open, closeCount }
      },
      template: `
        <div>
          <button type="button" class="open-trigger" @click="open = true">Open</button>
          <LiquidModal :open="open" size="large" @close="closeCount++; open = false">
            <h3 class="reopen-heading">Reopen Body</h3>
          </LiquidModal>
        </div>
      `
    })

    const origGetRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement): DOMRect {
        if (this.classList?.contains('open-trigger')) return makeRect(980, 24, 110, 36)
        if (this.classList?.contains('liquid-modal-card')) return makeRect(460, 180, 520, 360)
        return makeRect(0, 0, 0, 0)
      }
    })

    try {
      const wrapper = track(mount(Host, { attachTo: document.body }))
      const triggerBtn = wrapper.find('button.open-trigger').element as HTMLButtonElement

      // 1. Open via pointer click so closeDetach will animate back to triggerBtn
      dispatchPointerDownOn(triggerBtn, 1020, 40)
      await wrapper.find('button.open-trigger').trigger('click')
      await flushPromises()
      animateCalls.forEach((c) => c.resolveFinished())
      await flushPromises()
      expect(document.body.querySelector('.liquid-modal-overlay')).not.toBeNull()

      // 2. Start close animation (do NOT resolve yet)
      animateCalls.length = 0
      wrapper.vm.open = false
      await flushPromises()
      const closeAnim = animateCalls.find((c) => c.options?.duration === 240)
      expect(closeAnim).toBeDefined()

      // 3. Reopen programmatically (no pointerdown origin) mid-close
      resetLiquidOriginTracker()
      wrapper.vm.open = true
      await flushPromises()

      // Close animation must be cancelled and settling it must NOT wipe out renderedOpen
      expect(closeAnim!.cancel).toHaveBeenCalled()
      closeAnim!.resolveFinished()
      await flushPromises()
      expect(document.body.querySelector('.liquid-modal-overlay')).not.toBeNull()
      expect(document.body.querySelector('.reopen-heading')).not.toBeNull()

      // 4. Escape still closes cleanly
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(wrapper.vm.closeCount).toBe(1)
      expect(document.body.querySelector('.liquid-modal-overlay')).toBeNull()
    } finally {
      if (origGetRect) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', origGetRect)
      else delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
    }
  })

  it('runs handleOpenTransition on initial mount when open is true (latch-mount pattern)', async () => {
    const wrapper = track(
      mount(LiquidModal, {
        props: { open: true, size: 'small' },
        slots: { default: '<button type="button" class="auto-btn" autofocus>Inside</button>' },
        attachTo: document.body
      })
    )
    await flushPromises()
    const autoBtn = document.body.querySelector('.auto-btn') as HTMLButtonElement | null
    expect(autoBtn).not.toBeNull()
    expect(document.activeElement).toBe(autoBtn)
    wrapper.unmount()
  })
})
