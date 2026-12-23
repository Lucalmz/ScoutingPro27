import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import ScheduleImportModal from '@/components/schedule/ScheduleImportModal.vue'
import ScheduleAuditModal from '@/components/schedule/ScheduleAuditModal.vue'
import { createDirectionalSwap } from '@/utils/motion'
import fs from 'node:fs'
import path from 'node:path'

describe('ScheduleImportModal & Fixed Modal Stacking Invariants', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
  })

  it('renders ScheduleImportModal when visible and reveals CSV preview via MotionCollapse', async () => {
    const wrapper = track(
      mount(ScheduleImportModal, {
        props: {
          visible: true,
          event: {
            id: 'evt-1',
            name: 'Test Event',
            inviteCode: 'TEST',
            hostId: 'host-1',
            ftcYear: 2026,
            ftcEventCode: 'CNBEI'
          }
        },
        global: {
          plugins: [i18n]
        }
      })
    )

    expect(wrapper.find('.schedule-import-backdrop').exists()).toBe(true)
    expect(wrapper.find('.schedule-import-modal').exists()).toBe(true)

    const tabs = wrapper.findAll('.import-tabs .tab-btn')
    expect(tabs).toHaveLength(2)
    await tabs[1]!.trigger('click')

    const textarea = wrapper.find('.csv-textarea')
    expect(textarea.exists()).toBe(true)
    expect(wrapper.find('.preview-section').exists()).toBe(false)

    await textarea.setValue('1,111,222,333,444')
    expect(wrapper.find('.preview-section').exists()).toBe(true)
  })

  it('omits filter/scale from createDirectionalSwap so tab stages never create a fixed-modal containing block', () => {
    const swap = createDirectionalSwap(1, 22)
    expect('filter' in swap.initial).toBe(false)
    expect('filter' in swap.animate).toBe(false)
    expect('filter' in swap.exit).toBe(false)
    expect('scale' in swap.animate).toBe(false)
  })

  it('teleports fixed-backdrop modals to body so long scrolled lists cannot clip them', () => {
    const liquidModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/common/LiquidModal.vue'),
      'utf8'
    )
    expect(liquidModalSrc).toContain('<Teleport to="body"')

    const modalFiles = [
      'src/components/schedule/ScheduleImportModal.vue',
      'src/components/schedule/ScheduleAuditModal.vue',
      'src/components/common/OfflineSyncModal.vue',
      'src/components/customFields/CustomFieldsManagerModal.vue',
      'src/components/common/RenameModal.vue',
      'src/components/common/TakeoverPromptModal.vue'
    ]
    for (const relPath of modalFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8')
      const usesTeleportOrLiquidModal =
        content.includes('<Teleport to="body"') || content.includes('<LiquidModal')
      expect(usesTeleportOrLiquidModal).toBe(true)
    }
  })

  it('applies large v-liquid-bloom (700ms) and data-bloom-item stagger to ScheduleImportModal', async () => {
    const animateCalls: Array<{ el: Element; options: any }> = []
    const origAnimate = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = function (_keyframes: any, options?: any) {
      animateCalls.push({ el: this, options })
      return { cancel: vi.fn() } as unknown as Animation
    }

    try {
      const wrapper = track(
        mount(ScheduleImportModal, {
          props: {
            visible: true,
            event: {
              id: 'evt-1',
              name: 'Test Event',
              inviteCode: 'TEST',
              hostId: 'host-1'
            }
          },
          global: { plugins: [i18n] }
        })
      )

      expect(animateCalls.some((c) => c.el.classList.contains('schedule-import-modal') && c.options?.duration === 700)).toBe(true)
      expect(wrapper.findAll('[data-bloom-item]').length).toBe(4)

      animateCalls.length = 0
      const auditWrapper = track(
        mount(ScheduleAuditModal, {
          props: { visible: true },
          global: { plugins: [i18n] }
        })
      )
      expect(animateCalls.some((c) => c.el.classList.contains('audit-modal') && c.options?.duration === 700)).toBe(true)
      expect(auditWrapper.findAll('[data-bloom-item]').length).toBeGreaterThanOrEqual(3)
    } finally {
      HTMLElement.prototype.animate = origAnimate
    }
  })
})
