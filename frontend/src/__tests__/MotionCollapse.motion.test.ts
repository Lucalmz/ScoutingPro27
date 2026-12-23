import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import { LIQUID_MS } from '@/utils/motion'

describe('MotionCollapse CSS liquid disclosure transitions', () => {
  beforeEach(() => {
    vi.stubEnv('MODE', 'development')
    vi.useFakeTimers()
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
    )
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  function assertNoLiquidBridgeOverlay() {
    expect(
      document.body.querySelectorAll('[data-liquid-overlay-host="true"], svg[data-liquid-bridge="true"]')
    ).toHaveLength(0)
  }

  it('opens from seed state to is-open and keeps no SVG bridge overlay', async () => {
    const wrapper = mount(MotionCollapse, {
      props: { open: false },
      slots: { default: '<div class="probe-body">Content</div>' },
      attachTo: document.body
    })

    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(false)

    await wrapper.setProps({ open: true })
    await nextTick()
    await nextTick()

    const grid = wrapper.find('.motion-collapse-grid')
    expect(grid.exists()).toBe(true)
    expect(grid.classes()).toContain('is-open')
    expect(wrapper.find('.motion-collapse-inner').exists()).toBe(true)
    expect(wrapper.find('.probe-body').exists()).toBe(true)
    assertNoLiquidBridgeOverlay()

    wrapper.unmount()
  })

  it('removes is-open immediately on close and unmounts after disclosureExit + 120ms', async () => {
    const wrapper = mount(MotionCollapse, {
      props: { open: true },
      slots: { default: '<div class="probe-body">Content</div>' },
      attachTo: document.body
    })

    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(true)
    expect(wrapper.find('.motion-collapse-grid').classes()).toContain('is-open')

    await wrapper.setProps({ open: false })
    await nextTick()

    const closingGrid = wrapper.find('.motion-collapse-grid')
    expect(closingGrid.exists()).toBe(true)
    expect(closingGrid.classes()).not.toContain('is-open')
    assertNoLiquidBridgeOverlay()

    vi.advanceTimersByTime(LIQUID_MS.disclosureExit + 119)
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(true)

    vi.advanceTimersByTime(1)
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(false)
    assertNoLiquidBridgeOverlay()

    wrapper.unmount()
  })

  it('reverses smoothly in place without remounting when reopened mid-close', async () => {
    const wrapper = mount(MotionCollapse, {
      props: { open: true },
      slots: { default: '<div class="probe-body">Content</div>' },
      attachTo: document.body
    })

    const initialGridEl = wrapper.find('.motion-collapse-grid').element
    expect(wrapper.find('.motion-collapse-grid').classes()).toContain('is-open')

    await wrapper.setProps({ open: false })
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').classes()).not.toContain('is-open')

    vi.advanceTimersByTime(Math.floor(LIQUID_MS.disclosureExit / 2))
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(true)

    await wrapper.setProps({ open: true })
    await nextTick()

    const reopenedGrid = wrapper.find('.motion-collapse-grid')
    expect(reopenedGrid.exists()).toBe(true)
    expect(reopenedGrid.element).toBe(initialGridEl)
    expect(reopenedGrid.classes()).toContain('is-open')

    // Ensure the cancelled close timer does not unmount the reopened element later
    vi.advanceTimersByTime(LIQUID_MS.disclosureExit + 200)
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(true)
    expect(wrapper.find('.motion-collapse-grid').classes()).toContain('is-open')
    assertNoLiquidBridgeOverlay()

    wrapper.unmount()
  })

  it('toggles synchronously without close delay when instant is true', async () => {
    const wrapper = mount(MotionCollapse, {
      props: { open: false, instant: true },
      slots: { default: '<div class="probe-body">Instant</div>' },
      attachTo: document.body
    })

    await wrapper.setProps({ open: true })
    await nextTick()

    const grid = wrapper.find('.motion-collapse-grid')
    expect(grid.exists()).toBe(true)
    expect(grid.classes()).toContain('is-instant')
    expect(grid.classes()).toContain('is-open')

    await wrapper.setProps({ open: false })
    await nextTick()

    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(false)
    assertNoLiquidBridgeOverlay()

    wrapper.unmount()
  })

  it('releases overflow after settling or when forceOverflow is active when allowOverflowWhenOpen is true', async () => {
    const wrapper = mount(MotionCollapse, {
      props: { open: false, allowOverflowWhenOpen: true, forceOverflow: false },
      slots: { default: '<div class="probe-body">Popover Host</div>' },
      attachTo: document.body
    })

    await wrapper.setProps({ open: true })
    await nextTick()
    await nextTick()

    const grid = wrapper.find('.motion-collapse-grid')
    expect(grid.exists()).toBe(true)
    expect(grid.classes()).toContain('is-open')
    expect(grid.classes()).not.toContain('is-overflow-visible')

    // forceOverflow immediately permits nested popovers even before open transition settles
    await wrapper.setProps({ forceOverflow: true })
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').classes()).toContain('is-overflow-visible')

    await wrapper.setProps({ forceOverflow: false })
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').classes()).not.toContain('is-overflow-visible')

    // After disclosure settle timer elapses, overflow opens automatically
    vi.advanceTimersByTime(LIQUID_MS.disclosure + 60)
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').classes()).toContain('is-overflow-visible')

    // Closing immediately revokes is-overflow-visible and unmounts after exit timer
    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()
    const closingGrid = wrapper.find('.motion-collapse-grid')
    expect(closingGrid.exists()).toBe(true)
    expect(closingGrid.classes()).not.toContain('is-overflow-visible')
    expect(closingGrid.classes()).not.toContain('is-open')

    vi.advanceTimersByTime(LIQUID_MS.disclosureExit + 120)
    await nextTick()
    expect(wrapper.find('.motion-collapse-grid').exists()).toBe(false)

    wrapper.unmount()
  })
})
