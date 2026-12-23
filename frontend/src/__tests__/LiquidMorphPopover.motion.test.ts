import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import { LIQUID_MS } from '@/utils/motion'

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

describe('LiquidMorphPopover box-morph transitions', () => {
  let reducedMotion = false

  beforeEach(() => {
    reducedMotion = false
    vi.stubEnv('MODE', 'development')
    vi.useFakeTimers()
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: reducedMotion,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList.contains('liquid-morph-popover')) {
        return makeRect(100, 120, 220, 180)
      }
      if (this.classList.contains('test-trigger')) {
        return makeRect(100, 80, 96, 32)
      }
      return makeRect(0, 0, 100, 32)
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  async function flushMorphOpen() {
    await nextTick()
    await nextTick()
    await nextTick()
  }

  it('opens from seed box to target dimensions, locks inner width, and clears inline size after settling', async () => {
    const wrapper = mount(LiquidMorphPopover, {
      props: { open: false, anchor: 'top-right' },
      attrs: { class: 'probe-popover' },
      slots: { default: '<div class="probe-item">Item</div>' },
      attachTo: document.body
    })

    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(false)

    await wrapper.setProps({ open: true })
    await flushMorphOpen()

    const shell = wrapper.find('.liquid-morph-popover')
    const inner = wrapper.find('.liquid-morph-inner')
    expect(shell.exists()).toBe(true)
    expect(shell.classes()).toContain('probe-popover')
    expect(shell.classes()).toContain('is-open')
    expect(shell.classes()).toContain('is-animating')
    expect(inner.exists()).toBe(true)
    expect(inner.classes()).toContain('is-visible')

    const shellEl = shell.element as HTMLElement
    expect(shellEl.style.transformOrigin).toBe('top right')
    expect(shellEl.style.width).toBe('220px')
    expect(shellEl.style.height).toBe('180px')
    expect(shellEl.style.borderRadius).toBe('10px')
    expect((inner.element as HTMLElement).style.width).toBe('220px')

    vi.advanceTimersByTime(LIQUID_MS.popover + 100)
    await nextTick()

    expect(shell.classes()).toContain('is-open')
    expect(shell.classes()).not.toContain('is-animating')
    expect(shellEl.style.width).toBe('')
    expect(shellEl.style.height).toBe('')
    expect((inner.element as HTMLElement).style.width).toBe('')

    wrapper.unmount()
  })

  it('hides content and removes is-open immediately on close, then unmounts after popoverExit + 100ms', async () => {
    const wrapper = mount(LiquidMorphPopover, {
      props: { open: true, anchor: 'top-left' },
      slots: { default: '<div class="probe-item">Item</div>' },
      attachTo: document.body
    })
    await flushMorphOpen()

    vi.advanceTimersByTime(LIQUID_MS.popover + 100)
    await nextTick()

    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(true)
    expect(wrapper.find('.liquid-morph-popover').classes()).toContain('is-open')
    expect(wrapper.find('.liquid-morph-inner').classes()).toContain('is-visible')

    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()

    const closingShell = wrapper.find('.liquid-morph-popover')
    expect(closingShell.exists()).toBe(true)
    expect(closingShell.classes()).not.toContain('is-open')
    expect(closingShell.classes()).toContain('is-animating')
    expect(wrapper.find('.liquid-morph-inner').classes()).not.toContain('is-visible')

    vi.advanceTimersByTime(LIQUID_MS.popoverExit + 99)
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(true)

    vi.advanceTimersByTime(1)
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(false)

    wrapper.unmount()
  })

  it('reverses smoothly in place on the same DOM shell when reopened mid-close', async () => {
    const wrapper = mount(LiquidMorphPopover, {
      props: { open: true, anchor: 'bottom-left' },
      slots: { default: '<div class="probe-item">Item</div>' },
      attachTo: document.body
    })
    await flushMorphOpen()

    const initialEl = wrapper.find('.liquid-morph-popover').element
    expect(wrapper.find('.liquid-morph-popover').classes()).toContain('is-open')

    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').classes()).not.toContain('is-open')

    vi.advanceTimersByTime(Math.floor(LIQUID_MS.popoverExit / 2))
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(true)

    await wrapper.setProps({ open: true })
    await nextTick()

    const reopened = wrapper.find('.liquid-morph-popover')
    expect(reopened.exists()).toBe(true)
    expect(reopened.element).toBe(initialEl)
    expect(reopened.classes()).toContain('is-open')
    expect(wrapper.find('.liquid-morph-inner').classes()).toContain('is-visible')

    vi.advanceTimersByTime(LIQUID_MS.popoverExit + 120)
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(true)
    expect(wrapper.find('.liquid-morph-popover').classes()).toContain('is-open')

    vi.advanceTimersByTime(LIQUID_MS.popover)
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').classes()).not.toContain('is-animating')

    wrapper.unmount()
  })

  it('toggles synchronously without animating state under prefers-reduced-motion', async () => {
    reducedMotion = true

    const wrapper = mount(LiquidMorphPopover, {
      props: { open: false, anchor: 'top-center' },
      slots: { default: '<div class="probe-item">Reduced</div>' },
      attachTo: document.body
    })

    await wrapper.setProps({ open: true })
    await nextTick()

    const shell = wrapper.find('.liquid-morph-popover')
    expect(shell.exists()).toBe(true)
    expect(shell.classes()).toContain('is-open')
    expect(shell.classes()).not.toContain('is-animating')
    expect(wrapper.find('.liquid-morph-inner').classes()).toContain('is-visible')

    await wrapper.setProps({ open: false })
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').exists()).toBe(false)

    wrapper.unmount()
  })

  it('derives seed dimensions from trigger geometry without mutating trigger inline styles', async () => {
    const triggerEl = document.createElement('button')
    triggerEl.className = 'test-trigger'
    triggerEl.style.borderRadius = '16px'
    document.body.appendChild(triggerEl)

    const wrapper = mount(LiquidMorphPopover, {
      props: { open: true, anchor: 'top-left', trigger: triggerEl },
      slots: { default: '<div class="probe-item">Triggered</div>' },
      attachTo: document.body
    })
    await flushMorphOpen()

    vi.advanceTimersByTime(LIQUID_MS.popover + 100)
    await nextTick()
    expect(wrapper.find('.liquid-morph-popover').classes()).toContain('is-open')

    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()

    const closingEl = wrapper.find('.liquid-morph-popover').element as HTMLElement
    expect(closingEl.style.width).toBe('72px')
    expect(closingEl.style.height).toBe('32px')
    expect(closingEl.style.borderRadius).toBe('16px')
    expect(triggerEl.style.transform).toBe('')
    expect(triggerEl.style.willChange).toBe('')

    wrapper.unmount()
  })
})
