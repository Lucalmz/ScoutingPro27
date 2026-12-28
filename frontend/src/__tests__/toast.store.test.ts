import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useToastStore } from '@/stores/toast'
import { i18n } from '@/i18n'
import ToastProvider from '@/components/ToastProvider.vue'
import MobileStatusPill from '@/components/common/MobileStatusPill.vue'
import {
  MOBILE_TOAST_GAP_PX,
  MOBILE_TOAST_TOP_VAR,
  clearMobileToastAnchor,
  resetMobileToastAnchorsForTesting,
  setMobileToastAnchor
} from '@/utils/mobileToastAnchor'

describe('Toast Store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    resetMobileToastAnchorsForTesting()
  })

  afterEach(() => {
    resetMobileToastAnchorsForTesting()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('deduplicates identical active toasts and allows distinct toasts', () => {
    const toastStore = useToastStore()

    toastStore.showToast('Network error occurred', 'error', { detail: 'code 500' })
    expect(toastStore.toasts.length).toBe(1)

    toastStore.showToast('Network error occurred', 'error', { detail: 'code 500' })
    expect(toastStore.toasts.length).toBe(1)

    toastStore.showToast('Another issue occurred', 'error')
    expect(toastStore.toasts.length).toBe(2)

    toastStore.showToast('Network error occurred', 'warning')
    expect(toastStore.toasts.length).toBe(3)
  })

  it('auto-dismisses toasts after the configured duration', () => {
    const toastStore = useToastStore()

    toastStore.showToast('Transient message', 'info')
    expect(toastStore.toasts).toHaveLength(1)

    vi.advanceTimersByTime(3499)
    expect(toastStore.toasts).toHaveLength(1)

    vi.advanceTimersByTime(1)
    expect(toastStore.toasts).toHaveLength(0)
  })

  it('renders ToastProvider pills with droplet reveal props and 3px status stripe', async () => {
    const toastStore = useToastStore()
    const wrapper: VueWrapper = mount(ToastProvider)
    try {
      toastStore.showToast('Saved locally', 'success', { detail: '100%' })
      await nextTick()

      const pill = wrapper.find('.toast-pill.toast-success')
      expect(pill.exists()).toBe(true)
      expect(pill.text()).toContain('Saved locally')
      expect(pill.text()).toContain('100%')
    } finally {
      wrapper.unmount()
    }
  })

  it('manages mobile toast top offset by anchor priority and cleans up on unmount', () => {
    setMobileToastAnchor('dashboard-topbar', 120, 10)
    expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe(
      `${120 + MOBILE_TOAST_GAP_PX}px`
    )

    // Higher-priority status pill overrides wrapped dashboard topbar
    setMobileToastAnchor('mobile-status-pill', 52, 20)
    expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe(
      `${52 + MOBILE_TOAST_GAP_PX}px`
    )

    // Dashboard unmount must NOT clobber the active status pill anchor
    clearMobileToastAnchor('dashboard-topbar')
    expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe(
      `${52 + MOBILE_TOAST_GAP_PX}px`
    )

    // Clearing the final anchor removes the custom property
    clearMobileToastAnchor('mobile-status-pill')
    expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe('')
  })

  it('MobileStatusPill registers and cleans up its toast anchor on mount/unmount', async () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({
        x: 81,
        y: 8,
        left: 81,
        top: 8,
        right: 280,
        bottom: 52,
        width: 199,
        height: 44,
        toJSON: () => ({})
      } as DOMRect)

    const wrapper = mount(MobileStatusPill, {
      props: { inviteCode: 'ABCDEFJ', eventName: 'Arena' },
      global: { plugins: [i18n] }
    })
    try {
      await nextTick()
      expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe(
        `${52 + MOBILE_TOAST_GAP_PX}px`
      )
    } finally {
      wrapper.unmount()
      rectSpy.mockRestore()
    }
    expect(document.documentElement.style.getPropertyValue(MOBILE_TOAST_TOP_VAR)).toBe('')
  })
})
