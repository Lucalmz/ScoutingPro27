import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, VueWrapper } from '@vue/test-utils'
import MobileBottomNav from '../components/common/MobileBottomNav.vue'
import { useEventStore } from '../stores/events'
import { useNearbyStore } from '../stores/nearby'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => {
        const dict: Record<string, string> = {
          'bottom_nav.scout': 'Scout',
          'bottom_nav.pit': 'Pit',
          'bottom_nav.pitbox': 'Pit Hub',
          'bottom_nav.schedule': 'Schedule',
          'bottom_nav.rankings': 'Rankings',
          'bottom_nav.playoff': 'Playoff',
          'bottom_nav.whiteboard': 'Whiteboard',
          'bottom_nav.history': 'History',
          'bottom_nav.scouts': 'Scouts',
          'bottom_nav.ai': 'AI Chat',
          'bottom_nav.more': 'More'
        }
        return dict[key] || key
      }
    })
  }
})

describe('MobileBottomNav.vue', () => {
  const wrappers: VueWrapper[] = []
  const origMatchMedia = window.matchMedia
  const origElAnimate = Element.prototype.animate
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    document.body.innerHTML = ''
    delete window.__SP27_ANDROID_SHELL__
    window.matchMedia = origMatchMedia
    Element.prototype.animate = origElAnimate
    vi.restoreAllMocks()
  })

  it('renders and teleports nav to document.body with activeTab highlighted', () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'other_user' } as any

    track(mount(MobileBottomNav, {
      props: {
        activeTab: 'scout'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    expect(teleportedNav).not.toBeNull()

    const dockPill = teleportedNav!.querySelector('.nav-dock-pill') as HTMLElement | null
    expect(dockPill).not.toBeNull()
    expect(dockPill!.style.getPropertyValue('--nav-index')).toBe('0')

    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')
    expect(buttons.length).toBe(5) // scout, pit, schedule, rankings, more

    // First button (scout) should have is-active class
    expect(buttons[0].classList.contains('is-active')).toBe(true)
    expect(buttons[1].classList.contains('is-active')).toBe(false)
    expect(buttons[4].textContent).toContain('More')
  })

  it('tracks active slot index on .nav-dock-pill across primary tabs, secondary tabs, and More sheet', async () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'other_user' } as any

    const wrapper = track(mount(MobileBottomNav, {
      props: { activeTab: 'scout' }
    }))

    const dockPill = document.body.querySelector('.nav-dock-pill') as HTMLElement
    expect(dockPill.style.getPropertyValue('--nav-index')).toBe('0')

    await wrapper.setProps({ activeTab: 'rankings' })
    await nextTick()
    expect(dockPill.style.getPropertyValue('--nav-index')).toBe('3')

    await wrapper.setProps({ activeTab: 'history' })
    await nextTick()
    expect(dockPill.style.getPropertyValue('--nav-index')).toBe('4')

    await wrapper.setProps({ activeTab: 'pit' })
    await nextTick()
    expect(dockPill.style.getPropertyValue('--nav-index')).toBe('1')
    const buttons = document.body.querySelectorAll('.nav-item-btn')
    await (buttons[4] as HTMLButtonElement).click()
    await nextTick()
    expect(dockPill.style.getPropertyValue('--nav-index')).toBe('4')
    expect(dockPill.classList.contains('is-more')).toBe(true)
  })

  it('emits update:activeTab when button is clicked', async () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'other_user' } as any

    const wrapper = track(mount(MobileBottomNav, {
      props: {
        activeTab: 'scout'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')

    // Click on schedule button (index 2)
    await (buttons[2] as HTMLButtonElement).click()

    expect(wrapper.emitted('update:activeTab')).toBeTruthy()
    expect(wrapper.emitted('update:activeTab')![0]).toEqual(['schedule'])
  })

  it('opens more sheet when more button is clicked and emits when option selected', async () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'u1' } as any
    Object.defineProperty(eventStore, 'isHost', { get: () => true })

    const wrapper = track(mount(MobileBottomNav, {
      props: {
        activeTab: 'rankings'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')
    expect(buttons.length).toBe(5)
    expect(buttons[4].textContent).toContain('More')

    // Click the 5th "More" button
    await (buttons[4] as HTMLButtonElement).click()

    // More sheet should now be rendered
    const sheet = document.body.querySelector('.more-sheet')
    expect(sheet).not.toBeNull()

    const sheetBtns = sheet!.querySelectorAll('.sheet-item-btn')
    // Host has pitbox, whiteboard, playoff, history, ai, scouts
    expect(sheetBtns.length).toBe(6)
    expect(sheetBtns[0].textContent).toContain('Pit Hub')
    expect(sheetBtns[2].textContent).toContain('Playoff')
    expect(sheetBtns[5].textContent).toContain('Scouts')

    // Click playoff button in sheet
    await (sheetBtns[2] as HTMLButtonElement).click()
    expect(wrapper.emitted('update:activeTab')).toBeTruthy()
    expect(wrapper.emitted('update:activeTab')![0]).toEqual(['playoff'])
    expect(document.body.querySelector('.more-sheet')).toBeNull()
  })

  it('dynamically displays active sub-tab on 5th button', () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'u1' } as any

    track(mount(MobileBottomNav, {
      props: {
        activeTab: 'ai'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')
    expect(buttons.length).toBe(5)
    expect(buttons[4].textContent).toContain('AI Chat')
    expect(buttons[4].classList.contains('is-active')).toBe(true)
  })

  it('dynamically displays playoff on 5th button when activeTab is playoff', () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'u1' } as any

    track(mount(MobileBottomNav, {
      props: {
        activeTab: 'playoff'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')
    expect(buttons.length).toBe(5)
    expect(buttons[4].textContent).toContain('Playoff')
    expect(buttons[4].classList.contains('is-active')).toBe(true)
  })

  it('dynamically displays Pit Hub on 5th button when activeTab is pitbox', () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'u1' } as any

    track(mount(MobileBottomNav, {
      props: {
        activeTab: 'pitbox'
      }
    }))

    const teleportedNav = document.body.querySelector('.mobile-bottom-nav')
    const buttons = teleportedNav!.querySelectorAll('.nav-item-btn')
    expect(buttons.length).toBe(5)
    expect(buttons[4].textContent).toContain('Pit Hub')
    expect(buttons[4].classList.contains('is-active')).toBe(true)
  })

  it('stretches active dot into a pill on tab change and applies More sheet surface-tension WAAPI + item stagger', async () => {
    const animateCalls: Array<{ el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = []
    Element.prototype.animate = vi.fn(function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      animateCalls.push({
        el: this,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: (typeof options === 'object' && options ? options : {}) as KeyframeAnimationOptions
      })
      return { cancel: vi.fn() } as unknown as Animation
    })

    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_1', name: 'Test Event', hostId: 'u1' } as any
    Object.defineProperty(eventStore, 'isHost', { get: () => true })

    const wrapper = track(mount(MobileBottomNav, {
      props: { activeTab: 'scout' }
    }))

    expect(document.body.querySelector('.nav-active-dot-core')).not.toBeNull()

    await wrapper.setProps({ activeTab: 'rankings' })
    await nextTick()
    await nextTick()

    const dotCall = animateCalls.find((c) => c.el.classList.contains('nav-active-dot-core'))
    expect(dotCall).toBeDefined()
    expect(dotCall!.keyframes).toEqual([
      { transform: 'scaleX(1) scaleY(1)', offset: 0 },
      { transform: 'scaleX(2.6) scaleY(0.85)', offset: 0.4 },
      { transform: 'scaleX(1) scaleY(1)', offset: 1 }
    ])
    expect(dotCall!.options.duration).toBe(360)

    animateCalls.length = 0
    const buttons = document.body.querySelectorAll('.nav-item-btn')
    await (buttons[4] as HTMLButtonElement).click()
    await nextTick()
    await nextTick()

    const sheetCall = animateCalls.find((c) => c.el.classList.contains('more-sheet-surface'))
    expect(sheetCall).toBeDefined()
    expect(sheetCall!.keyframes).toEqual([
      { transform: 'translate3d(0, 18px, 0) scaleY(1.02)', opacity: 0.88 },
      { transform: 'translate3d(0, 0px, 0) scaleY(1)', opacity: 1 }
    ])
    expect(sheetCall!.options.duration).toBe(640)

    const itemCalls = animateCalls.filter(
      (c) =>
        c.el.classList.contains('sheet-user-card') ||
        c.el.classList.contains('sheet-item-btn') ||
        c.el.classList.contains('sheet-tool-row') ||
        c.el.classList.contains('btn-sheet-exit')
    )
    expect(itemCalls.length).toBeGreaterThanOrEqual(8)
    expect(itemCalls[0]!.options.delay).toBe(0)
    expect(itemCalls[1]!.options.delay).toBe(40)
    expect(itemCalls[8]!.options.delay).toBe(320)
    if (itemCalls.length > 9) {
      expect(itemCalls[9]!.options.delay).toBe(320)
    }

    // Reduced-motion guard skips WAAPI calls
    await (buttons[4] as HTMLButtonElement).click()
    await nextTick()
    animateCalls.length = 0
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    await (buttons[4] as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    expect(document.body.querySelector('.more-sheet-surface')).not.toBeNull()
    expect(animateCalls).toHaveLength(0)
  })

  it('renders profile card as single button with no nested button and closes More sheet on Escape', async () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_a11y', name: 'A11y Event', hostId: 'u_host' } as any

    track(mount(MobileBottomNav, {
      props: { activeTab: 'scout', isHost: false }
    }))

    const buttons = document.body.querySelectorAll('.nav-item-btn')
    expect(buttons).toHaveLength(5)
    await (buttons[4] as HTMLButtonElement).click()
    await nextTick()

    const userCard = document.body.querySelector('.sheet-user-card')
    expect(userCard).not.toBeNull()
    expect(userCard!.tagName).toBe('BUTTON')
    expect(userCard!.querySelector('button')).toBeNull()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(buttons[4]!.getAttribute('aria-expanded')).toBe('false')
    expect(document.body.querySelector('.more-sheet')).toBeNull()
  })

  it('hides Nearby tool row outside Android shell and emits openNearField inside Android shell', async () => {
    const eventStore = useEventStore()
    eventStore.currentEvent = { id: 'evt_nf', name: 'NF Event', hostId: 'u_host' } as any

    // Non-Android context: verify Tools section & USB row exist before negative assertion
    delete window.__SP27_ANDROID_SHELL__
    const webWrapper = track(mount(MobileBottomNav, {
      props: { activeTab: 'scout', isHost: false }
    }))
    await (document.body.querySelectorAll('.nav-item-btn')[4] as HTMLButtonElement).click()
    await nextTick()
    const webTools = document.body.querySelector('.sheet-tools-list')
    expect(webTools).not.toBeNull()
    expect(webTools!.querySelectorAll('.sheet-tool-row').length).toBeGreaterThanOrEqual(2)
    expect(webTools!.querySelector('.sheet-tool-nearby')).toBeNull()
    webWrapper.unmount()
    document.body.innerHTML = ''

    // Android shell context with connected peer
    window.__SP27_ANDROID_SHELL__ = true
    const nearbyStore = useNearbyStore()
    nearbyStore.status = 'active'
    nearbyStore.peers = {
      ep1: {
        endpointId: 'ep1',
        endpointName: 'Bob',
        displayName: 'Bob',
        engineId: 'aosp_wifi_direct_ble',
        state: 'connected',
        discoveredAt: Date.now(),
        connectedAt: Date.now()
      }
    }
    const androidWrapper = track(mount(MobileBottomNav, {
      props: { activeTab: 'scout', isHost: false }
    }))
    await (document.body.querySelectorAll('.nav-item-btn')[4] as HTMLButtonElement).click()
    await nextTick()
    const nearbyRow = document.body.querySelector('.sheet-tool-nearby') as HTMLButtonElement | null
    expect(nearbyRow).not.toBeNull()
    expect(nearbyRow!.querySelector('.sheet-tool-badge.is-connected')).not.toBeNull()
    nearbyRow!.click()
    await nextTick()
    expect(androidWrapper.emitted('openNearField')).toHaveLength(1)
    expect(document.body.querySelector('.more-sheet')).toBeNull()
  })
})
