import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { i18n } from '@/i18n'
import { createDefaultContextConfig } from '@/stores/ai'
import { AI_PERSONAS } from '@/components/ai/personas'
import AiContextRibbon from '@/components/ai/workspace/AiContextRibbon.vue'

const mountedWrappers: VueWrapper[] = []

function track<T extends VueWrapper>(wrapper: T): T {
  mountedWrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mountedWrappers.length > 0) {
    mountedWrappers.pop()?.unmount()
  }
})

function mountRibbon(activePersonaId = 'strategist') {
  return track(
    mount(AiContextRibbon, {
      attachTo: document.body,
      props: {
        activePersonaId,
        contextConfig: createDefaultContextConfig(),
        myTeamInput: '',
        contextBadgeLabel: '~100 tok · 0T/0M'
      },
      global: { plugins: [i18n] }
    })
  )
}

describe('AiContextRibbon liquid persona picker', () => {
  it('retires native <select> and opens liquid listbox popover with active pill and click/Esc dismissal', async () => {
    const wrapper = mountRibbon('strategist')

    // 正向断言新触发按钮已挂载后再断言原生 <select> 已彻底退役，防止空态假绿
    const trigger = wrapper.find('button.persona-select')
    expect(trigger.exists()).toBe(true)
    expect(trigger.attributes('aria-haspopup')).toBe('listbox')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.find('.persona-popover').exists()).toBe(false)

    // Click opens popover with all persona options and marks active persona
    await trigger.trigger('click')
    await nextTick()

    expect(trigger.attributes('aria-expanded')).toBe('true')
    const popover = wrapper.find('.persona-popover')
    expect(popover.exists()).toBe(true)
    const options = popover.findAll('.persona-option')
    expect(options).toHaveLength(AI_PERSONAS.length)

    const activeOpt = popover.find('.persona-option[data-persona="strategist"]')
    expect(activeOpt.exists()).toBe(true)
    expect(activeOpt.classes()).toContain('active')
    expect(activeOpt.attributes('aria-selected')).toBe('true')

    // Selecting another persona emits change-persona and closes popover
    await popover.find('.persona-option[data-persona="match_coach"]').trigger('click')
    await nextTick()
    expect(wrapper.emitted('change-persona')).toEqual([['match_coach']])
    expect(wrapper.find('.persona-popover').exists()).toBe(false)
    expect(trigger.attributes('aria-expanded')).toBe('false')

    // Re-open and click outside on document.body closes popover
    await trigger.trigger('click')
    await nextTick()
    expect(wrapper.find('.persona-popover').exists()).toBe(true)
    document.body.click()
    await nextTick()
    expect(wrapper.find('.persona-popover').exists()).toBe(false)

    // Re-open and press Escape closes popover
    await trigger.trigger('click')
    await nextTick()
    expect(wrapper.find('.persona-popover').exists()).toBe(true)
    await trigger.trigger('keydown.esc')
    await nextTick()
    expect(wrapper.find('.persona-popover').exists()).toBe(false)
  })
})
