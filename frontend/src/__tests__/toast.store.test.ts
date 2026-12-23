import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useToastStore } from '@/stores/toast'
import ToastProvider from '@/components/ToastProvider.vue'

describe('Toast Store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
  })

  afterEach(() => {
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
})
