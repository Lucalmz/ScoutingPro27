import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'

const SAMPLE_OPTIONS: LiquidSelectOption[] = [
  { value: '', label: 'Unassigned' },
  { value: 's1', label: 'Alice (Online)', dotStatus: 'online' },
  { value: 's2', label: 'Bob (Offline)', dotStatus: 'offline' },
  { value: 's3', label: 'Locked Slot', disabled: true }
]

describe('LiquidSelect', () => {
  it('renders custom liquid trigger button with zero native <select> elements', () => {
    const wrapper = mount(LiquidSelect, {
      props: {
        modelValue: 's1',
        options: SAMPLE_OPTIONS,
        dataTestid: 'sample-select',
        triggerClass: 'scout-select'
      }
    })

    expect(wrapper.find('select').exists()).toBe(false)
    const trigger = wrapper.find('[data-testid="sample-select"]')
    expect(trigger.exists()).toBe(true)
    expect(trigger.classes()).toContain('scout-select')
    expect(trigger.text()).toContain('Alice (Online)')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
  })

  it('opens liquid morph popover on click, selects option, emits update:modelValue and change, and closes', async () => {
    const wrapper = mount(LiquidSelect, {
      props: {
        modelValue: '',
        options: SAMPLE_OPTIONS,
        dataTestid: 'sample-select'
      }
    })

    await wrapper.find('[data-testid="sample-select"]').trigger('click')
    await nextTick()

    const listbox = wrapper.find('[role="listbox"]')
    expect(listbox.exists()).toBe(true)
    expect(listbox.classes()).toContain('liquid-morph-popover')

    const opts = wrapper.findAll('[role="option"]')
    expect(opts).toHaveLength(4)
    expect(opts[3].attributes('disabled')).toBeDefined()

    // Clicking disabled option does not emit or close
    await opts[3].trigger('click')
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

    // Clicking enabled option emits and closes
    await opts[1].trigger('click')
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([['s1']])
    expect(wrapper.emitted('change')).toEqual([['s1']])
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
  })

  it('supports keyboard navigation (ArrowDown, Enter, Escape)', async () => {
    const wrapper = mount(LiquidSelect, {
      props: {
        modelValue: '',
        options: SAMPLE_OPTIONS
      }
    })

    const trigger = wrapper.find('button.liquid-select-trigger')
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true)

    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await trigger.trigger('keydown', { key: 'Enter' })
    await nextTick()
    expect(wrapper.emitted('update:modelValue')).toEqual([['s1']])
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)

    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true)
    await trigger.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
  })

  it('coordinates single open dropdown across multiple mounted LiquidSelect instances', async () => {
    const Host = {
      components: { LiquidSelect },
      data() {
        return { a: '', b: 's1', options: SAMPLE_OPTIONS }
      },
      template: `
        <div>
          <LiquidSelect v-model="a" :options="options" data-testid="sel-a" />
          <LiquidSelect v-model="b" :options="options" data-testid="sel-b" />
        </div>
      `
    }

    const wrapper = mount(Host)
    await wrapper.find('[data-testid="sel-a"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('[role="listbox"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="sel-a"]').attributes('aria-expanded')).toBe('true')

    await wrapper.find('[data-testid="sel-b"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('[role="listbox"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="sel-a"]').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[data-testid="sel-b"]').attributes('aria-expanded')).toBe('true')
  })
})
