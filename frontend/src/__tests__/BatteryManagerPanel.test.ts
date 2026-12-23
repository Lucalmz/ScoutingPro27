import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import BatteryManagerPanel from '@/components/pitbox/BatteryManagerPanel.vue'
import { usePitBoxStore } from '@/stores/pitBox'
import { useUserStore } from '@/stores/user'
import { resetCrdtRegistryForTesting } from 'prometheus-sync/crdt'
import { resetClockRegistryForTesting } from 'prometheus-sync/clock'
import en from '@/locales/en.json'
import zh from '@/locales/zh.json'

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, zh }
  })
}

describe('BatteryManagerPanel required/optional forms & OpMode guide modal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'PitLead', token: 'tok' }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
  })

  it('splits add-battery form into required/optional sections with blank optional defaults', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-bat-1')

    const wrapper = mount(BatteryManagerPanel, {
      props: { eventId: 'evt-bat-1' },
      global: { plugins: [createTestI18n()] }
    })

    await wrapper.find('.btn-add-bat').trigger('click')
    await nextTick()

    expect(wrapper.find('[data-testid="add-bat-required-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="add-bat-optional-section"]').exists()).toBe(true)

    const textInputs = wrapper.findAll('.add-bat-form input[type="text"]')
    const selects = wrapper.findAll('.add-bat-form button.liquid-select-trigger')
    const numInputs = wrapper.findAll('.add-bat-form input[type="number"]')
    expect(textInputs).toHaveLength(2)
    expect(selects).toHaveLength(2)
    expect(wrapper.find('.add-bat-form select').exists()).toBe(false)
    expect(numInputs).toHaveLength(2)

    // Optional numeric inputs must NOT have fake prefilled defaults (13.4 / 80)
    expect((numInputs[0]!.element as HTMLInputElement).value).toBe('')
    expect((numInputs[1]!.element as HTMLInputElement).value).toBe('')

    // Submit required-only battery
    await textInputs[0]!.setValue('BAT-MIN')
    await wrapper.find('.add-bat-form').trigger('submit')
    await nextTick()

    const minBat = pitBoxStore.activeBatteries.find((b) => b.label === 'BAT-MIN')
    expect(minBat).toBeDefined()
    expect(minBat!.voltageV).toBe(-1)
    expect(minBat!.internalResistanceMOhm).toBe(-1)
    expect(minBat!.baselineIrMOhm).toBe(-1)

    const minBadge = wrapper.find('[data-testid="battery-verdict-badge"]')
    expect(minBadge.text()).toContain('UNVERIFIED')

    // Reopen and submit with optional measured values
    await wrapper.find('.btn-add-bat').trigger('click')
    await nextTick()
    const textInputs2 = wrapper.findAll('.add-bat-form input[type="text"]')
    const numInputs2 = wrapper.findAll('.add-bat-form input[type="number"]')
    await textInputs2[0]!.setValue('BAT-FULL')
    await numInputs2[0]!.setValue('13.45')
    await numInputs2[1]!.setValue('88')
    await wrapper.find('.add-bat-form').trigger('submit')
    await nextTick()

    const fullBat = pitBoxStore.activeBatteries.find((b) => b.label === 'BAT-FULL')
    expect(fullBat).toBeDefined()
    expect(fullBat!.voltageV).toBe(13.45)
    expect(fullBat!.internalResistanceMOhm).toBe(88)
    expect(fullBat!.baselineIrMOhm).toBe(88)
    expect(wrapper.text()).toContain('VERIFIED REAL')

    wrapper.unmount()
  })

  it('keeps load-test and charge-complete optional fields blank and avoids corrupting IR or mAh', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-bat-2')
    const bat = pitBoxStore.addBattery({
      label: 'BAT-01',
      status: 'READY',
      voltageV: 13.4,
      internalResistanceMOhm: 88
    })!

    const wrapper = mount(BatteryManagerPanel, {
      props: { eventId: 'evt-bat-2' },
      global: { plugins: [createTestI18n()] }
    })

    // 1. Load test inspector: optional fields start empty (including directIrMOhm)
    await wrapper.find('[data-testid="battery-inspector-toggle"]').trigger('click')
    await nextTick()

    expect(wrapper.find('[data-testid="load-required-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="load-optional-section"]').exists()).toBe(true)
    expect((wrapper.find('[data-testid="load-ocv-input"]').element as HTMLInputElement).value).toBe('13.4')
    expect((wrapper.find('[data-testid="load-volt-input"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.find('[data-testid="load-resistor-input"]').element as HTMLInputElement).value).toBe('')

    // Save OCV-only check: must NOT invent fake loaded voltage or corrupt existing 88 mOhm IR
    await wrapper.find('[data-testid="load-ocv-input"]').setValue('13.35')
    await wrapper.find('[data-testid="save-load-test-btn"]').trigger('click')
    await nextTick()

    const afterOcvOnly = pitBoxStore.activeBatteries.find((b) => b.id === bat.id)!
    expect(afterOcvOnly.voltageV).toBe(13.35)
    expect(afterOcvOnly.loadedVoltageV).toBe(-1)
    expect(afterOcvOnly.internalResistanceMOhm).toBe(88)

    // 2. Full load test: new resistor metrics compute new DCIR without old 88 mOhm override
    await wrapper.find('[data-testid="battery-inspector-toggle"]').trigger('click')
    await nextTick()
    await wrapper.find('[data-testid="load-ocv-input"]').setValue('13.2')
    await wrapper.find('[data-testid="load-volt-input"]').setValue('11.8')
    await wrapper.find('[data-testid="load-resistor-input"]').setValue('2')
    await wrapper.find('[data-testid="save-load-test-btn"]').trigger('click')
    await nextTick()

    const afterLoadTest = pitBoxStore.activeBatteries.find((b) => b.id === bat.id)!
    // I = 11.8 / 2 = 5.9A; R_int = (13.2 - 11.8) / 5.9 * 1000 = 237.3 mOhm
    expect(afterLoadTest.internalResistanceMOhm).toBeCloseTo(237.3, 1)

    // 3. Charge complete on CHARGING battery: postChargeVoltageV & chargedMah start empty -> saved as -1
    pitBoxStore.transitionBatteryStatus(bat.id, 'CHARGING')
    await nextTick()

    const finishBtn = wrapper
      .findAll('.bat-actions-row button')
      .find((b) => b.text().includes('Finish Charge'))
    expect(finishBtn).toBeDefined()
    await finishBtn!.trigger('click')
    await nextTick()

    expect(wrapper.find('[data-testid="charge-required-section"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="charge-optional-section"]').exists()).toBe(true)
    expect((wrapper.find('[data-testid="charge-post-v-input"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.find('[data-testid="charge-mah-input"]').element as HTMLInputElement).value).toBe('')

    await wrapper.find('[data-testid="charge-duration-input"]').setValue('40')
    await wrapper.find('[data-testid="save-charge-complete-btn"]').trigger('click')
    await nextTick()

    const afterCharge = pitBoxStore.activeBatteries.find((b) => b.id === bat.id)!
    expect(afterCharge.status).toBe('READY')
    expect(afterCharge.lastChargeDurationMin).toBe(40)
    expect(afterCharge.postChargeVoltageV).toBe(-1)
    expect(afterCharge.lastChargedMah).toBe(-1)

    wrapper.unmount()
  })

  it('opens the OpMode tutorial modal, switches code tabs, copies code, and closes', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-bat-3')

    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock }
    })

    const wrapper = mount(BatteryManagerPanel, {
      props: { eventId: 'evt-bat-3' },
      global: { plugins: [createTestI18n()] }
    })

    await wrapper.find('.btn-add-bat').trigger('click')
    await nextTick()

    await wrapper.find('[data-testid="battery-opmode-guide-btn"]').trigger('click')
    await nextTick()

    const modal = wrapper.find('[data-testid="battery-opmode-guide-modal"]')
    expect(modal.exists()).toBe(true)
    expect(modal.text()).toContain('BatterySelfCheckOpMode')
    expect(modal.text()).toContain('/sdcard/FIRST/battery_logs/battery_check_log.csv')
    expect(modal.text()).toContain('adb pull /sdcard/FIRST/battery_logs')

    await wrapper.find('[data-testid="copy-opmode-code-btn"]').trigger('click')
    await nextTick()
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    const copiedJava = writeTextMock.mock.calls[0]?.[0] as string
    expect(copiedJava).toContain('LynxModule')
    expect(copiedJava).toContain('AppUtil.FIRST_FOLDER')

    await wrapper.find('[data-testid="guide-tab-match"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="guide-code-viewer"]').text()).toContain('match_battery_log.csv')

    await wrapper.find('[data-testid="opmode-guide-close-btn"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="battery-opmode-guide-modal"]').exists()).toBe(false)

    wrapper.unmount()
  })
})
