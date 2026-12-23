import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import ScoutingForm from '../components/scouting/ScoutingForm.vue'
import { useRecordStore } from '../stores/records'
import type { ScoutingRecord } from '../../types'
import { installLiquidOriginTracker, resetLiquidOriginTracker } from '../utils/liquidOrigin'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, any>) =>
      params && 'sec' in params ? `${params.sec}s` : key,
    te: () => false
  }),
  createI18n: () => ({})
}))

describe('ScoutingForm', () => {
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  const defaultProps = {
    eventId: 'event-1',
    scoutId: 'scout-1',
    scoutName: 'Alice'
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    localStorage.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('switches between single and alliance mode via segmented control DOM buttons', async () => {
    const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
    expect(wrapper.findAll('.team-column')).toHaveLength(1)

    const modeBtns = wrapper.findAll('.settings-section .segmented-control button')
    expect(modeBtns).toHaveLength(2)

    await modeBtns[1].trigger('click')
    expect(modeBtns[1].classes()).toContain('active')
    expect(wrapper.findAll('.team-column')).toHaveLength(2)

    await modeBtns[0].trigger('click')
    expect(modeBtns[0].classes()).toContain('active')
    expect(wrapper.findAll('.team-column')).toHaveLength(1)
  })

  describe('Form validation on submit via DOM inputs', () => {
    it('blocks submit and renders error message when matchNumber <= 0 or allianceColor is none', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      const matchInput = wrapper.find('input[placeholder="1-999"]')
      const teamInput = wrapper.find('input[placeholder="e.g. 12345"]')

      // Valid team & alliance color, invalid matchNumber=0
      await wrapper.findAll('.spdt-labels span')[0].trigger('click') // red
      await teamInput.setValue('123')
      await matchInput.setValue('0')
      await wrapper.find('form.scouting-form').trigger('submit')
      expect(wrapper.emitted('submit')).toBeUndefined()
      expect(wrapper.find('.submit-status-msg.error').exists()).toBe(true)

      // Invalid matchNumber=-1
      await matchInput.setValue('-1')
      await wrapper.find('form.scouting-form').trigger('submit')
      expect(wrapper.emitted('submit')).toBeUndefined()

      // Valid matchNumber=1 submits cleanly
      await matchInput.setValue('1')
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()
      expect(wrapper.emitted('submit')).toHaveLength(1)
    })

    it('blocks submit when allianceColor is not chosen and succeeds once blue is clicked', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await wrapper.find('input[placeholder="1-999"]').setValue('1')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('123')

      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-none')
      await wrapper.find('form.scouting-form').trigger('submit')
      expect(wrapper.emitted('submit')).toBeUndefined()
      expect(wrapper.find('.submit-status-msg.error').exists()).toBe(true)

      await wrapper.findAll('.spdt-labels span')[1].trigger('click')
      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-blue')
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()
      expect(wrapper.emitted('submit')).toHaveLength(1)
    })

    it('blocks submit in alliance mode when both teams share the same teamNumber', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await wrapper.find('input[placeholder="1-999"]').setValue('1')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.findAll('.settings-section .segmented-control button')[1].trigger('click')

      const teamInputs = wrapper.findAll('input[placeholder="e.g. 12345"]')
      expect(teamInputs).toHaveLength(2)

      await teamInputs[0].setValue('123')
      await teamInputs[1].setValue('123')
      await wrapper.find('form.scouting-form').trigger('submit')
      expect(wrapper.emitted('submit')).toBeUndefined()
      expect(wrapper.find('.submit-status-msg.error').exists()).toBe(true)

      await teamInputs[1].setValue('456')
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()
      expect(wrapper.emitted('submit')).toHaveLength(1)
    })
  })

  it('previousScoutMode logic: reverts to alliance mode after submitting editRecord', async () => {
    const wrapper = track(mount(ScoutingForm, { props: defaultProps }))

    await wrapper.findAll('.settings-section .segmented-control button')[1].trigger('click')
    expect(wrapper.findAll('.team-column')).toHaveLength(2)

    const mockRecord: ScoutingRecord = {
      id: 'rec-1',
      eventId: 'event-1',
      scoutId: 'scout-1',
      scoutName: 'Alice',
      matchNumber: 2,
      teamNumber: 123,
      autoScore: 0,
      teleopScore: 0,
      endgameScore: 0,
      totalScore: 0,
      notes: '',
      rawData: JSON.stringify({
        matchNumber: 2,
        teamNumber: 123,
        allianceColor: 'blue',
        autoLeave: true,
        autoBalls: 1,
        autoPark: true,
        teleopCycles: [2, 3],
        flowerPlaced: false,
        flowerBottomBonus: false,
        teleopPark: true
      }),
      syncStatus: 'PENDING',
      createdAt: '2023-01-01T00:00:00Z',
      updatedAt: '2023-01-01T00:00:00Z'
    }

    await wrapper.setProps({ editRecord: mockRecord })
    expect(wrapper.findAll('.team-column')).toHaveLength(1)

    await wrapper.find('form.scouting-form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('submit')).toHaveLength(1)
    expect(wrapper.findAll('.team-column')).toHaveLength(2)
  })

  it('allows editing original match and team without conflict deadlock, while blocking duplicate collision', async () => {
    const recordStore = useRecordStore()
    const r1: ScoutingRecord = {
      id: 'r_rec_1',
      eventId: 'event-1',
      scoutId: 'scout-1',
      scoutName: 'Alice',
      matchNumber: 1,
      teamNumber: 27570,
      autoScore: 10,
      teleopScore: 20,
      endgameScore: 10,
      totalScore: 40,
      notes: '',
      rawData: JSON.stringify({ tournamentLevel: 'QUALIFICATION', allianceColor: 'red' }),
      syncStatus: 'SYNCED',
      createdAt: '2026-09-16T12:00:00Z',
      updatedAt: '2026-09-16T12:00:00Z',
      isBroken: false,
      isDeleted: false,
      version: 1
    }
    const r2Duplicate: ScoutingRecord = { ...r1, id: 'r_rec_2', updatedAt: '2026-09-16T12:01:00Z' }
    const r3Match2: ScoutingRecord = {
      ...r1,
      id: 'r_rec_3',
      matchNumber: 2,
      rawData: JSON.stringify({ matchNumber: 2, teamNumber: 27570, tournamentLevel: 'QUALIFICATION', allianceColor: 'red' })
    }

    recordStore.currentEventId = 'event-1'
    recordStore.records = [r1, r2Duplicate, r3Match2]

    const wrapper = track(mount(ScoutingForm, {
      props: { ...defaultProps, editRecord: r1 }
    }))
    await nextTick()

    expect(wrapper.find('.btn-submit').exists()).toBe(true)
    await wrapper.find('form.scouting-form').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('submit')).toHaveLength(1)
    expect(wrapper.find('.submit-status-msg.error').exists()).toBe(false)

    await wrapper.find('input[placeholder="1-999"]').setValue('2')
    await wrapper.find('form.scouting-form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.submit-status-msg.error').exists()).toBe(true)
    expect(wrapper.emitted('submit')).toHaveLength(1)
  })

  describe('Team Tags Integration', () => {
    it('renders TagPicker only when a valid positive teamNumber is entered via DOM input', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      expect(wrapper.find('form.scouting-form').exists()).toBe(true)
      const teamInput = wrapper.find('input[placeholder="e.g. 12345"]')

      expect(wrapper.findComponent({ name: 'TagPicker' }).exists()).toBe(false)

      await teamInput.setValue('0')
      expect(wrapper.find('form.scouting-form').exists()).toBe(true)
      expect(wrapper.findComponent({ name: 'TagPicker' }).exists()).toBe(false)

      await teamInput.setValue('12345')
      const tagPicker = wrapper.findComponent({ name: 'TagPicker' })
      expect(tagPicker.exists()).toBe(true)
      expect(tagPicker.props('eventId')).toBe('event-1')
      expect(tagPicker.props('teamNumber')).toBe(12345)
    })

    it('prevents TagPicker add/remove buttons inside ScoutingForm from triggering form submit', async () => {
      const recordStore = useRecordStore()
      recordStore.teamTags = [
        {
          id: 'tag-1',
          eventId: 'event-1',
          teamNumber: 27570,
          tag: 'fast-auto',
          color: 'blue',
          isPreset: false,
          createdAt: new Date().toISOString()
        }
      ] as any

      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

      const addBtn = wrapper.find('.btn-add-tag')
      const removeBtn = wrapper.find('.btn-tag-remove')
      expect(addBtn.exists()).toBe(true)
      expect(removeBtn.exists()).toBe(true)
      expect(addBtn.attributes('type')).toBe('button')
      expect(removeBtn.attributes('type')).toBe('button')

      await addBtn.trigger('click')
      expect(wrapper.find('.tag-edit-panel').exists()).toBe(true)
      expect(wrapper.emitted('submit')).toBeUndefined()
      expect(wrapper.find('.submit-status-msg').exists()).toBe(false)
    })
  })

  describe('Cycle Tracker Controls & Counter Animations', () => {
    it('records, increments/decrements with alternating bump classes, and undoes cycles via DOM', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      const teleop = wrapper.find('.phase-teleop')

      // Start cycle 1
      await teleop.find('.btn-action-new-cycle').trigger('click')
      const counterVal = teleop.find('.active-cycle-card .counter-val')
      const [minusBtn, plusBtn] = teleop.findAll('.active-cycle-card .counter-btn')
      expect(minusBtn.text()).toBe('-')
      expect(plusBtn.text()).toBe('+')
      expect(counterVal.text()).toBe('0')

      // Consecutive clicks alternate bump-up-a / bump-up-b
      await plusBtn.trigger('click')
      expect(counterVal.text()).toBe('1')
      expect(counterVal.classes()).toContain('bump-up-a')

      await plusBtn.trigger('click')
      expect(counterVal.text()).toBe('2')
      expect(counterVal.classes()).toContain('bump-up-b')
      expect(counterVal.classes()).not.toContain('bump-up-a')

      await plusBtn.trigger('click')
      expect(counterVal.text()).toBe('3')
      expect(counterVal.classes()).toContain('bump-up-a')

      await counterVal.trigger('animationend')
      expect(counterVal.classes()).not.toContain('bump-up-a')
      expect(counterVal.classes()).not.toContain('bump-up-b')

      // Cap at 4 balls
      await plusBtn.trigger('click')
      expect(counterVal.text()).toBe('4')
      expect((plusBtn.element as HTMLButtonElement).disabled).toBe(true)

      // Consecutive decrements continue global parity: bump-down-a / bump-down-b
      await minusBtn.trigger('click')
      expect(counterVal.text()).toBe('3')
      expect(counterVal.classes()).toContain('bump-down-a')

      await minusBtn.trigger('click')
      expect(counterVal.text()).toBe('2')
      expect(counterVal.classes()).toContain('bump-down-b')

      // Add a 2nd cycle with preset 3 balls (total 5 balls across 2 cycles)
      await teleop.find('.btn-action-new-cycle').trigger('click')
      await teleop.findAll('.chips-group .quick-ball-btn')[3].trigger('click') // 3 balls
      expect(teleop.findAll('.kpi-card .kpi-num')[0].text()).toBe('2')
      expect(teleop.findAll('.kpi-card .kpi-num')[1].text()).toBe('5')

      // Undo last ball action decreases cycle 2 balls from 3 to 2
      await teleop.find('.btn-action-undo').trigger('click')
      expect(teleop.findAll('.kpi-card .kpi-num')[1].text()).toBe('4')
    })

    it('updates autoBalls via auto stepper DOM clicks with alternating bump animations and chip selection', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      const autoPhase = wrapper.find('.phase-auto')
      const autoVal = autoPhase.find('.auto-stepper .counter-val')
      const [autoMinus, autoPlus] = autoPhase.findAll('.auto-stepper .counter-btn')

      expect(autoVal.text()).toBe('0')

      await autoPlus.trigger('click')
      expect(autoVal.text()).toBe('1')
      expect(autoVal.classes()).toContain('bump-up-a')

      await autoPlus.trigger('click')
      expect(autoVal.text()).toBe('2')
      expect(autoVal.classes()).toContain('bump-up-b')

      await autoMinus.trigger('click')
      expect(autoVal.text()).toBe('1')
      expect(autoVal.classes().some((c) => c.startsWith('bump-down-'))).toBe(true)

      // Chip preset 3 balls -> total inline score reflects 3 * 3 = 9
      await autoPhase.findAll('.chips-group .quick-ball-btn')[3].trigger('click')
      expect(autoVal.text()).toBe('3')
      expect(wrapper.find('.total-score-inline .total-value').text()).toBe('9')

      // Chip preset 0 balls resets auto to 0
      await autoPhase.findAll('.chips-group .quick-ball-btn')[0].trigger('click')
      expect(autoVal.text()).toBe('0')
      expect(wrapper.find('.total-score-inline .total-value').text()).toBe('0')
    })
  })

  describe('Draft Autosave, Restore & Rapid Keystroke Stress', () => {
    it('restores valid draft into DOM and clears on dismiss click, while discarding stale >24h draft', async () => {
      const freshDraft = {
        matchNumber: '42',
        allianceColor: 'blue',
        currentTournamentLevel: 'PLAYOFF',
        scoutMode: 'single',
        teamsData: [{
          teamNumber: '9999',
          autoLeave: true,
          autoBalls: 2,
          autoCycles: [2],
          autoMissedCycles: [],
          autoPark: true,
          teleopCycles: [3, 4],
          teleopMissedCycles: [],
          flowerPlaced: true,
          flowerBottomBonus: false,
          teleopPark: true,
          isBroken: false,
          notes: 'Restored from draft after screen sleep',
          customFields: {}
        }],
        savedAt: Date.now()
      }
      localStorage.setItem('sp27_active_draft_event-1', JSON.stringify(freshDraft))

      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()

      expect(wrapper.find('.draft-restored-banner').exists()).toBe(true)
      expect((wrapper.find('input[placeholder="1-999"]').element as HTMLInputElement).value).toBe('42')
      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-blue')
      expect((wrapper.find('input[placeholder="e.g. 12345"]').element as HTMLInputElement).value).toBe('9999')
      expect((wrapper.find('textarea.notes-input').element as HTMLTextAreaElement).value).toBe('Restored from draft after screen sleep')

      await wrapper.find('.draft-restored-banner .btn-load-task').trigger('click')
      expect(wrapper.find('.draft-restored-banner').exists()).toBe(false)
      expect(localStorage.getItem('sp27_active_draft_event-1')).toBeNull()
      wrapper.unmount()

      // Stale draft > 24h must be discarded
      localStorage.setItem('sp27_active_draft_event-1', JSON.stringify({
        matchNumber: '10',
        allianceColor: 'red',
        teamsData: [{ teamNumber: '1111', notes: 'ancient draft' }],
        savedAt: Date.now() - 25 * 60 * 60 * 1000
      }))
      const staleWrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()
      expect(staleWrapper.find('form.scouting-form').exists()).toBe(true)
      expect(staleWrapper.find('.draft-restored-banner').exists()).toBe(false)
      expect(localStorage.getItem('sp27_active_draft_event-1')).toBeNull()
    })

    it('saves draft via debounce when editing notes under assignedTask and flushes immediately on unmount', async () => {
      vi.useFakeTimers()
      try {
        const wrapper = track(mount(ScoutingForm, {
          props: {
            ...defaultProps,
            assignedTask: { matchNumber: 5, teamNumber: 27570, allianceColor: 'red', tournamentLevel: 'QUALIFICATION' }
          }
        }))
        await nextTick()

        await wrapper.find('textarea.notes-input').setValue('Great defense during match 5')
        vi.advanceTimersByTime(500)

        const saved = JSON.parse(localStorage.getItem('sp27_active_draft_event-1')!)
        expect(saved.matchNumber).toBe('5')
        expect(saved.teamsData[0].notes).toBe('Great defense during match 5')
        wrapper.unmount()

        // Immediate unmount flush before 400ms debounce expires
        localStorage.removeItem('sp27_active_draft_event-1')
        const w2 = track(mount(ScoutingForm, { props: defaultProps }))
        await nextTick()
        await w2.find('input[placeholder="e.g. 12345"]').setValue('27570')
        await w2.find('textarea.notes-input').setValue('Unmounting without waiting 400ms')
        w2.unmount()

        const flushed = JSON.parse(localStorage.getItem('sp27_active_draft_event-1')!)
        expect(flushed.teamsData[0].notes).toBe('Unmounting without waiting 400ms')
      } finally {
        vi.useRealTimers()
      }
    })

    it('resets submit button disabled state post-submit and advances matchNumber', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await wrapper.find('input[placeholder="1-999"]').setValue('1')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

      const submitBtn = wrapper.find('button.btn-submit')
      expect(submitBtn.attributes('disabled')).toBeUndefined()

      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()

      expect(submitBtn.attributes('disabled')).toBeUndefined()
      expect((wrapper.find('input[placeholder="1-999"]').element as HTMLInputElement).value).toBe('2')
      expect((wrapper.find('input[placeholder="e.g. 12345"]').element as HTMLInputElement).value).toBe('')
    })

    it.each([
      { delayAfterSubmitMs: 50, delayBeforeUnmountMs: 50 },
      { delayAfterSubmitMs: 250, delayBeforeUnmountMs: 200 }
    ])('preserves rapid keystrokes at %oms post-submit across immediate unmount/reload', async ({ delayAfterSubmitMs, delayBeforeUnmountMs }) => {
      vi.useFakeTimers()
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()

      await wrapper.find('input[placeholder="1-999"]').setValue('1')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('12345')
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()

      vi.advanceTimersByTime(delayAfterSubmitMs)
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('99999')
      await wrapper.find('textarea.notes-input').setValue(`Rapid post-submit ${delayAfterSubmitMs}ms`)
      vi.advanceTimersByTime(delayBeforeUnmountMs)
      wrapper.unmount()

      const draft = JSON.parse(localStorage.getItem('sp27_active_draft_event-1')!)
      expect(draft.matchNumber).toBe('2')
      expect(draft.teamsData[0].teamNumber).toBe('99999')
      expect(draft.teamsData[0].notes).toBe(`Rapid post-submit ${delayAfterSubmitMs}ms`)

      const reloaded = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()
      expect(reloaded.find('.draft-restored-banner').exists()).toBe(true)
      expect((reloaded.find('input[placeholder="1-999"]').element as HTMLInputElement).value).toBe('2')
      expect((reloaded.find('input[placeholder="e.g. 12345"]').element as HTMLInputElement).value).toBe('99999')
      expect((reloaded.find('textarea.notes-input').element as HTMLTextAreaElement).value).toBe(`Rapid post-submit ${delayAfterSubmitMs}ms`)
    })

    it('preserves keystrokes entered at 480ms post-submit via 400ms debounce and across 20 rapid submit cycles', async () => {
      vi.useFakeTimers()
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()

      await wrapper.find('input[placeholder="1-999"]').setValue('1')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('12345')
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()

      vi.advanceTimersByTime(480)
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('77777')
      vi.advanceTimersByTime(450)
      wrapper.unmount()

      const fresh = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()
      expect(fresh.find('.draft-restored-banner').exists()).toBe(true)
      expect((fresh.find('input[placeholder="e.g. 12345"]').element as HTMLInputElement).value).toBe('77777')
      await fresh.find('.draft-restored-banner .btn-load-task').trigger('click')
      fresh.unmount()

      for (let cycle = 1; cycle <= 20; cycle++) {
        const w = track(mount(ScoutingForm, { props: defaultProps }))
        await nextTick()

        await w.find('input[placeholder="1-999"]').setValue(String(cycle))
        await w.findAll('.spdt-labels span')[0].trigger('click')
        await w.find('input[placeholder="e.g. 12345"]').setValue(String(1000 + cycle))
        await w.find('form.scouting-form').trigger('submit')
        await flushPromises()

        expect((w.find('input[placeholder="1-999"]').element as HTMLInputElement).value).toBe(String(cycle + 1))

        vi.advanceTimersByTime(80)
        const nextTeamNumber = String(2000 + cycle)
        await w.find('input[placeholder="e.g. 12345"]').setValue(nextTeamNumber)
        await w.find('textarea.notes-input').setValue(`Cycle ${cycle} rapid input`)
        vi.advanceTimersByTime(70)
        w.unmount()

        const reloaded = track(mount(ScoutingForm, { props: defaultProps }))
        await nextTick()
        expect(reloaded.find('.draft-restored-banner').exists()).toBe(true)
        expect((reloaded.find('input[placeholder="1-999"]').element as HTMLInputElement).value).toBe(String(cycle + 1))
        expect((reloaded.find('input[placeholder="e.g. 12345"]').element as HTMLInputElement).value).toBe(nextTeamNumber)
        expect((reloaded.find('textarea.notes-input').element as HTMLTextAreaElement).value).toBe(`Cycle ${cycle} rapid input`)
        await reloaded.find('.draft-restored-banner .btn-load-task').trigger('click')
        reloaded.unmount()
      }
    }, 15000)
  })

  describe('Restored UI interactions & BIOBUZZ endgame scoring', () => {
    it('wires DOM clicks for alliance SPDT switch and toggle cards', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))

      const spdtLabels = wrapper.findAll('.spdt-labels span')
      expect(spdtLabels).toHaveLength(2)
      await spdtLabels[1].trigger('click')
      expect(wrapper.find('.scouting-wrapper').classes()).toContain('color-blue')
      await spdtLabels[0].trigger('click')
      expect(wrapper.find('.scouting-wrapper').classes()).toContain('color-red')

      const toggles = wrapper.findAll('.toggle-card')
      expect(toggles).toHaveLength(6)
      await toggles[0].find('input[type="checkbox"]').setValue(true) // autoLeave (+3)
      await toggles[2].find('input[type="checkbox"]').setValue(true) // teleopPark (+5)
      expect(toggles[0].classes()).toContain('is-active')
      expect(toggles[2].classes()).toContain('is-active')
      expect(wrapper.find('.total-score-inline .total-value').text()).toBe('8')
    })

    it('calculates BIOBUZZ Endgame scoring, clamps bottom bonus <= nectars, warns on unowned pollens and alliance nectar > 8', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))

      await wrapper.find('input[placeholder="1-999"]').setValue('3')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

      const stepperCards = wrapper.findAll('.endgame-stepper-card')
      expect(stepperCards).toHaveLength(4)
      const nectarChips = stepperCards[0].findAll('.quick-ball-btn')
      const bonusChips = stepperCards[1].findAll('.quick-ball-btn')
      const pollenChips = stepperCards[2].findAll('.quick-ball-btn')
      const gardenChips = stepperCards[3].findAll('.quick-ball-btn')

      // Set pollens = 2 while flowerNectars === 0 -> shows hint banner
      await pollenChips[1].trigger('click')
      expect(pollenChips[1].classes()).toContain('is-selected')
      expect(wrapper.find('.endgame-hint-banner').exists()).toBe(true)

      // Set flowerNectars = 2 -> hint disappears, bonus chips up to 2 become enabled
      await nectarChips[2].trigger('click')
      expect(nectarChips[2].classes()).toContain('is-selected')
      expect(wrapper.find('.endgame-hint-banner').exists()).toBe(false)

      // Set flowerBottomBonusCount = 2, then reduce flowerNectars to 1 -> auto-clamps bottom bonus to 1
      await bonusChips[2].trigger('click')
      expect(bonusChips[2].classes()).toContain('is-selected')
      await nectarChips[1].trigger('click') // flowerNectars = 1
      expect(bonusChips[1].classes()).toContain('is-selected')

      // Set gardenBalls = 3 via chip 2 (value 4) then '-' button (4 -> 3), enable teleopPark (+5)
      await gardenChips[2].trigger('click')
      await stepperCards[3].findAll('.counter-btn')[0].trigger('click')
      await wrapper.findAll('.toggle-card')[2].find('input[type="checkbox"]').setValue(true)

      // Endgame = park(5) + 1*2 + 1*5 + 2*2 + garden 3*1 = 19
      expect(wrapper.find('.total-score-inline .total-value').text()).toBe('19')

      // Switch to alliance mode, set team 1 nectar=8 (chip 4) and team 2 nectar=1 (chip 1) -> total 9 > 8 warning
      await wrapper.findAll('.settings-section .segmented-control button')[1].trigger('click')
      const allSteppers = wrapper.findAll('.endgame-stepper-card')
      await allSteppers[0].findAll('.quick-ball-btn')[4].trigger('click') // team 1 nectars = 8
      await allSteppers[4].findAll('.quick-ball-btn')[1].trigger('click') // team 2 nectars = 1
      expect(wrapper.find('.endgame-warn-banner').exists()).toBe(true)
    })

    it('passively collects teleopCycleTimestamps via DOM clicks, pops on undo, and computes predictCycleTime', async () => {
      vi.useFakeTimers()
      let now = 1_700_000_000_000
      vi.setSystemTime(now)

      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      await wrapper.find('input[placeholder="1-999"]').setValue('10')
      await wrapper.findAll('.spdt-labels span')[1].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

      const teleop = wrapper.find('.phase-teleop')
      const gaps = [0, 6000, 8000, 10000, 12000, 14000]
      for (const g of gaps) {
        now += g
        vi.setSystemTime(now)
        await teleop.find('.btn-action-new-cycle').trigger('click')
        await teleop.findAll('.chips-group .quick-ball-btn')[2].trigger('click') // 2 balls
      }

      // 6 cycles (5 intervals [6,8,10,12,14], drop min 6 -> avg(8,10,12,14) = 11.0s)
      expect(wrapper.find('.teleop-predict-bar .predict-val').text()).toBe('11s')

      // Adding an empty 7th cycle then undoing it keeps 11s without truncating cycle 6's timestamp
      now += 5000
      vi.setSystemTime(now)
      await teleop.find('.btn-action-new-cycle').trigger('click')
      await teleop.find('.btn-action-undo').trigger('click') // removes empty 7th cycle
      expect(wrapper.find('.teleop-predict-bar .predict-val').text()).toBe('11s')

      // Adding a stamped 7th cycle (+7s from 6th) shifts prediction; undoing ball + cycle pops timestamp and restores 11s
      now += 2000
      vi.setSystemTime(now)
      await teleop.find('.btn-action-new-cycle').trigger('click')
      await teleop.findAll('.chips-group .quick-ball-btn')[2].trigger('click') // stamps 7th cycle at +7s
      expect(wrapper.find('.teleop-predict-bar .predict-val').text()).toBe('9.3s')

      await teleop.find('.btn-action-undo').trigger('click') // 7th cycle balls 2 -> 1
      await teleop.find('.btn-action-undo').trigger('click') // 7th cycle balls 1 -> 0
      await teleop.find('.btn-action-undo').trigger('click') // removes empty 7th cycle + pops 7th timestamp
      expect(wrapper.find('.teleop-predict-bar .predict-val').text()).toBe('11s')
    })

    it('collects autoCycleTimestamps and computes autoCycleTimeSec on submit', async () => {
      vi.useFakeTimers()
      let now = 1_700_000_000_000
      vi.setSystemTime(now)

      try {
        const wrapper = track(mount(ScoutingForm, { props: defaultProps }))

        await wrapper.find('input[placeholder="1-999"]').setValue('5')
        await wrapper.findAll('.spdt-labels span')[1].trigger('click')
        await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

        const autoTracker = wrapper.find('.phase-auto')
        const newCycleBtn = autoTracker.find('.btn-action-new-cycle')

        // Record 3 auto cycles at 0s, +3s, +5s -> intervals [3, 5] -> avg 4.0s
        await autoTracker.findAll('.chips-group .quick-ball-btn')[1].trigger('click') // 1 ball
        now += 3000
        vi.setSystemTime(now)
        await newCycleBtn.trigger('click')
        await autoTracker.findAll('.chips-group .quick-ball-btn')[1].trigger('click')
        now += 5000
        vi.setSystemTime(now)
        await newCycleBtn.trigger('click')
        await autoTracker.findAll('.chips-group .quick-ball-btn')[1].trigger('click')

        await wrapper.find('form').trigger('submit.prevent')
        const emitted = wrapper.emitted('submit')
        expect(emitted).toBeTruthy()
        const rec = emitted![0][0] as ScoutingRecord
        const raw = JSON.parse(rec.rawData)
        expect(raw.autoCycleTimestamps).toHaveLength(3)
        expect(raw.autoCycleTimeSec).toBe(4.0)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('Phase 3 & 5.3 Liquid Motion (Split/Merge VT, SPDT, Submit Feedback)', () => {
    const docAny = document as Document & { startViewTransition?: any }
    const origStartVT = docAny.startViewTransition
    const origMatchMedia = window.matchMedia
    const origDocAnimate = document.documentElement.animate
    const origElAnimate = HTMLElement.prototype.animate

    function mockRect(el: Element | null | undefined, rect: Partial<DOMRect> = {}) {
      if (!el) return
      const left = rect.left ?? 0
      const top = rect.top ?? 0
      const width = rect.width ?? 100
      const height = rect.height ?? 40
      const full: DOMRect = {
        left,
        top,
        width,
        height,
        right: rect.right ?? left + width,
        bottom: rect.bottom ?? top + height,
        x: left,
        y: top,
        toJSON: () => ({})
      }
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(full)
    }

    function setupMockVt() {
      const deferreds: Array<{
        resolveReady: () => void
        resolveFinished: () => void
        skipTransition: ReturnType<typeof vi.fn>
      }> = []

      const spy = vi.fn((cb: () => Promise<void> | void) => {
        let resolveReady!: () => void
        let resolveFinished!: () => void
        const skipTransition = vi.fn()
        const ready = new Promise<void>((r) => {
          resolveReady = r
        })
        const finished = new Promise<void>((r) => {
          resolveFinished = r
        })
        deferreds.push({ resolveReady, resolveFinished, skipTransition })
        const updateCallbackDone = Promise.resolve(cb())
        return { ready, updateCallbackDone, finished, skipTransition }
      })

      docAny.startViewTransition = spy
      return { spy, deferreds }
    }

    beforeEach(() => {
      delete docAny.startViewTransition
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
      if (origStartVT === undefined) delete docAny.startViewTransition
      else docAny.startViewTransition = origStartVT
      window.matchMedia = origMatchMedia
      document.documentElement.animate = origDocAnimate
      HTMLElement.prototype.animate = origElAnimate
      delete document.documentElement.dataset.transitionType
      delete document.documentElement.dataset.vtScope
      resetLiquidOriginTracker()
    })

    it('runs 700ms pure-compositor spring FLIP + droplet emergence for Single <-> Alliance without startViewTransition or clip-path', async () => {
      const { spy: startVtSpy } = setupMockVt()
      const elAnimateCalls: Array<{
        el: HTMLElement
        keyframes: Keyframe[]
        options: KeyframeAnimationOptions
      }> = []
      HTMLElement.prototype.animate = vi.fn(function (
        this: HTMLElement,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions
      ) {
        elAnimateCalls.push({
          el: this,
          keyframes: Array.isArray(keyframes) ? keyframes : [],
          options: (typeof options === 'object' && options ? options : {}) as KeyframeAnimationOptions
        })
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation
      })

      const wrapper = track(mount(ScoutingForm, { attachTo: document.body, props: defaultProps }))
      await nextTick()

      const makeFullRect = (left: number, top: number, width: number, height: number): DOMRect => ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({})
      } as DOMRect)

      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const isAlliance = wrapper.find('.scouting-wrapper').classes().includes('alliance-mode')
        if (this.classList.contains('scouting-wrapper')) {
          return isAlliance ? makeFullRect(20, 10, 1240, 600) : makeFullRect(210, 10, 860, 600)
        }
        if (this.classList.contains('team-column')) {
          const cols = wrapper.findAll('.team-column').map((w) => w.element)
          const idx = cols.indexOf(this)
          if (idx === 0) {
            return isAlliance ? makeFullRect(40, 80, 580, 480) : makeFullRect(230, 80, 812, 480)
          }
          if (idx === 1) {
            return makeFullRect(640, 80, 580, 480)
          }
        }
        return makeFullRect(0, 0, 100, 40)
      })

      const modeBtns = wrapper.findAll('.settings-section .segmented-control button')
      const slider = wrapper.find('.mode-pill-slider')
      expect(modeBtns).toHaveLength(2)
      expect(slider.exists()).toBe(true)
      expect(slider.classes()).not.toContain('is-alliance')
      expect(wrapper.findAll('.team-column')).toHaveLength(1)
      expect(wrapper.findAll('.team-header')).toHaveLength(0)

      // Split: Single -> Alliance
      await modeBtns[1].trigger('click')
      await flushPromises()
      await nextTick()

      expect(startVtSpy).not.toHaveBeenCalled()
      expect(document.documentElement.hasAttribute('data-transition-type')).toBe(false)
      expect(slider.classes()).toContain('is-alliance')

      const splitCols = wrapper.findAll('.team-column')
      expect(splitCols).toHaveLength(2)
      expect(wrapper.findAll('.team-slot-badge')).toHaveLength(2)
      expect(wrapper.findAll('.team-header')).toHaveLength(0)
      expect((wrapper.find('.scouting-wrapper').element as HTMLElement).style.viewTransitionName || '').toBe('')
      expect((splitCols[0].element as HTMLElement).style.viewTransitionName || '').toBe('')

      const team0Anim = elAnimateCalls.find((c) => c.el === splitCols[0].element)
      const team1Anim = elAnimateCalls.find((c) => c.el === splitCols[1].element)
      const wrapperAnim = elAnimateCalls.find((c) => c.el.classList.contains('scouting-wrapper'))

      // Pure GPU compositor path skips clipping the huge outer wrapper
      expect(wrapperAnim).toBeUndefined()

      expect(team0Anim).toBeDefined()
      expect(team0Anim!.options.duration).toBe(700)
      expect(String(team0Anim!.options.easing)).toContain('linear(')
      expect(team0Anim!.keyframes[0]?.transform).toBe('translate3d(190px, 0px, 0)')
      expect(team0Anim!.keyframes[1]?.transform).toBe('translate3d(0px, 0px, 0)')

      expect(team1Anim).toBeDefined()
      expect(team1Anim!.options.duration).toBe(700)
      expect(String(team1Anim!.options.easing)).toContain('linear(')
      expect(team1Anim!.keyframes[0]?.transform).toBe('translate3d(-36px, 0, 0) scale(0.94, 0.985)')
      expect(team1Anim!.keyframes[0]?.opacity).toBe(0)
      expect(team1Anim!.keyframes[1]?.transform).toBe('translate3d(0px, 0, 0) scale(1, 1)')
      expect(team1Anim!.keyframes[1]?.opacity).toBe(1)

      // Merge back: Alliance -> Single glides smoothly at 700ms spring
      elAnimateCalls.length = 0
      await modeBtns[0].trigger('click')
      await flushPromises()
      await nextTick()

      expect(startVtSpy).not.toHaveBeenCalled()
      expect(slider.classes()).not.toContain('is-alliance')
      expect(wrapper.findAll('.team-column')).toHaveLength(1)
      expect(wrapper.findAll('.team-slot-badge')).toHaveLength(0)

      const mergeTeam0Anim = elAnimateCalls.find((c) => c.el === wrapper.findAll('.team-column')[0].element)
      expect(mergeTeam0Anim).toBeDefined()
      expect(mergeTeam0Anim!.options.duration).toBe(700)
      expect(String(mergeTeam0Anim!.options.easing)).toContain('linear(')
      expect(mergeTeam0Anim!.keyframes[0]?.transform).toBe('translate3d(-190px, 0px, 0)')
    })

    it('uses vertical top-down spring emergence for Team 2 on narrow stacked viewports', async () => {
      const elAnimateCalls: Array<{
        el: HTMLElement
        keyframes: Keyframe[]
        options: KeyframeAnimationOptions
      }> = []
      HTMLElement.prototype.animate = vi.fn(function (
        this: HTMLElement,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions
      ) {
        elAnimateCalls.push({
          el: this,
          keyframes: Array.isArray(keyframes) ? keyframes : [],
          options: (typeof options === 'object' && options ? options : {}) as KeyframeAnimationOptions
        })
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation
      })

      const wrapper = track(mount(ScoutingForm, { attachTo: document.body, props: defaultProps }))
      await nextTick()

      const makeFullRect = (left: number, top: number, width: number, height: number): DOMRect => ({
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({})
      } as DOMRect)

      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('team-column')) {
          const cols = wrapper.findAll('.team-column').map((w) => w.element)
          const idx = cols.indexOf(this)
          if (idx === 0) return makeFullRect(16, 100, 340, 400)
          if (idx === 1) return makeFullRect(16, 520, 340, 400)
        }
        return makeFullRect(16, 10, 360, 600)
      })

      await wrapper.findAll('.settings-section .segmented-control button')[1].trigger('click')
      await flushPromises()
      await nextTick()

      const cols = wrapper.findAll('.team-column')
      expect(cols).toHaveLength(2)
      const team1Anim = elAnimateCalls.find((c) => c.el === cols[1].element)
      expect(team1Anim).toBeDefined()
      expect(team1Anim!.options.duration).toBe(700)
      expect(team1Anim!.keyframes[0]?.transform).toBe('translate3d(0, -24px, 0) scale(0.985, 0.94)')
      expect(team1Anim!.keyframes[1]?.transform).toBe('translate3d(0px, 0px, 0) scale(1, 1)')
    })

    it('skips WAAPI calls when reduced-motion is preferred while switching Single <-> Alliance cleanly', async () => {
      const animateSpy = vi.fn()
      HTMLElement.prototype.animate = animateSpy
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))

      const wrapperReduced = track(mount(ScoutingForm, { props: defaultProps }))
      await nextTick()
      await wrapperReduced.findAll('.settings-section .segmented-control button')[1].trigger('click')
      await flushPromises()
      expect(animateSpy).not.toHaveBeenCalled()
      expect(wrapperReduced.findAll('.team-column')).toHaveLength(2)
    })

    it('applies SPDT liquid stretch classes when toggling between red and blue and clears on animationend', async () => {
      const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
      const labels = wrapper.findAll('.spdt-labels span')
      const thumb = wrapper.find('.spdt-thumb')
      expect(thumb.exists()).toBe(true)

      await labels[0].trigger('click') // none -> red
      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-red')
      expect(thumb.classes()).not.toContain('stretch-to-red')

      await labels[1].trigger('click') // red -> blue
      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-blue')
      expect(thumb.classes()).toContain('stretch-to-blue')

      await thumb.trigger('animationend')
      expect(thumb.classes()).not.toContain('stretch-to-blue')

      await labels[0].trigger('click') // blue -> red
      expect(wrapper.find('.spdt-switch').classes()).toContain('pos-red')
      expect(thumb.classes()).toContain('stretch-to-red')
    })

    it('runs circular success fill from pointerdown origin (without round), icon swap, 2s retract, and horizontal shake on error', async () => {
      vi.useFakeTimers()
      installLiquidOriginTracker()

      const animateCalls: Array<{
        el: HTMLElement
        keyframes: Keyframe[]
        options: KeyframeAnimationOptions
      }> = []
      HTMLElement.prototype.animate = vi.fn(function (
        this: HTMLElement,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions
      ) {
        const entry = {
          el: this,
          keyframes: (Array.isArray(keyframes) ? keyframes : []) as Keyframe[],
          options: (typeof options === 'object' && options ? options : {}) as KeyframeAnimationOptions
        }
        animateCalls.push(entry)
        return { cancel: vi.fn(), finished: Promise.resolve() } as unknown as Animation
      })

      const wrapper = track(mount(ScoutingForm, { attachTo: document.body, props: defaultProps }))
      await nextTick()

      const submitBtn = wrapper.find('button.btn-submit')
      const fillEl = wrapper.find('.btn-submit-liquid-fill')
      expect(submitBtn.exists()).toBe(true)
      expect(fillEl.exists()).toBe(true)

      // 1. Invalid submit triggers horizontal shake on .btn-submit (360ms, transform only)
      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()
      expect(wrapper.find('.submit-status-msg.error').exists()).toBe(true)
      const shakeCall = animateCalls.find((c) => c.el === submitBtn.element)
      expect(shakeCall).toBeDefined()
      expect(shakeCall!.options.duration).toBe(360)
      expect(shakeCall!.keyframes.map((k) => k.transform)).toEqual([
        'translateX(0px)',
        'translateX(-6px)',
        'translateX(6px)',
        'translateX(-4px)',
        'translateX(4px)',
        'translateX(0px)'
      ])

      // 2. Valid submit with pointerdown origin triggers circular clip-path fill (420ms, no round) + icon swap + 2s retract
      animateCalls.length = 0
      mockRect(submitBtn.element, { left: 100, top: 400, width: 180, height: 48 })
      await wrapper.find('input[placeholder="1-999"]').setValue('4')
      await wrapper.findAll('.spdt-labels span')[0].trigger('click')
      await wrapper.find('input[placeholder="e.g. 12345"]').setValue('27570')

      const EvtCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
      document.dispatchEvent(
        new EvtCtor('pointerdown', { bubbles: true, cancelable: true, clientX: 130, clientY: 424 })
      )

      await wrapper.find('form.scouting-form').trigger('submit')
      await flushPromises()

      expect(wrapper.emitted('submit')).toHaveLength(1)
      expect(submitBtn.classes()).toContain('is-submit-success')
      expect(submitBtn.find('.material-icons').text()).toBe('check')

      const fillCall = animateCalls.find((c) => c.el === fillEl.element)
      expect(fillCall).toBeDefined()
      expect(fillCall!.options.duration).toBe(420)
      expect(fillCall!.keyframes[0].clipPath).toBe('circle(0px at 30px 24px)')
      expect(String(fillCall!.keyframes[1].clipPath)).toMatch(/^circle\(\d+px at 30px 24px\)$/)
      expect(String(fillCall!.keyframes[1].clipPath)).not.toContain('round')

      // Advance 2000ms -> fill flows back over 340ms (LIQUID_MS.exit) and status resets
      animateCalls.length = 0
      vi.advanceTimersByTime(2000)
      await flushPromises()

      expect(submitBtn.classes()).not.toContain('is-submit-success')
      const retractCall = animateCalls.find((c) => c.el === fillEl.element)
      expect(retractCall).toBeDefined()
      expect(retractCall!.options.duration).toBe(340)
      expect(retractCall!.keyframes[1].clipPath).toBe('circle(0px at 30px 24px)')
    })
  })

  it('removes root keyframe animation fill-mode blocker for tab leave fade and wires directional assembly groups', () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url))
    const cssSrc = fs.readFileSync(path.resolve(testDir, '../components/scouting/ScoutingForm.css'), 'utf-8')
    const vueSrc = fs.readFileSync(path.resolve(testDir, '../components/scouting/ScoutingForm.vue'), 'utf-8')

    // Positive precondition: .scouting-wrapper rule exists in ScoutingForm.css
    const wrapperRuleMatch = cssSrc.match(/\.scouting-wrapper\s*\{[^}]*\}/)
    expect(wrapperRuleMatch).not.toBeNull()
    // Regression guard: never apply fill-mode animation on .scouting-wrapper root, which overrides Vue Transition leave opacity
    expect(wrapperRuleMatch![0]).not.toMatch(/tactical-stagger-rise|\banimation\s*:/)

    // Progressive 3-stage hydration + WAAPI directional assembly without fill: 'forwards'/'both'
    expect(vueSrc).toContain('assemblyStage >= 1')
    expect(vueSrc).toContain('assemblyStage >= 2')
    expect(vueSrc).toContain("runModuleAssemble('top-controls', 'top'")
    expect(vueSrc).toContain("runModuleAssemble('team-info-0', 'left'")
    expect(vueSrc).toContain("runModuleAssemble('auto-0', 'right'")
    expect(vueSrc).toContain("runModuleAssemble('teleop-0', 'left'")
    expect(vueSrc).toContain("runModuleAssemble('endgame-0', 'bottom'")
    expect(vueSrc).toContain("runModuleAssemble('submit-area', 'bottom'")
    const assembleFnBlock = vueSrc.slice(
      vueSrc.indexOf('function runModuleAssemble'),
      vueSrc.indexOf('function trackWillChange')
    )
    expect(assembleFnBlock).toContain("fill: 'backwards'")
    expect(assembleFnBlock).not.toContain("fill: 'forwards'")
    expect(assembleFnBlock).not.toContain("fill: 'both'")

    // Positive DOM precondition: all assembly sections mount synchronously under test mode
    const wrapper = track(mount(ScoutingForm, { props: defaultProps }))
    expect(wrapper.find('.scouting-wrapper').exists()).toBe(true)
    expect(wrapper.find('.scout-top-controls').exists()).toBe(true)
    expect(wrapper.find('.phase-team-info').exists()).toBe(true)
    expect(wrapper.find('.phase-auto').exists()).toBe(true)
    expect(wrapper.find('.phase-teleop').exists()).toBe(true)
    expect(wrapper.find('.phase-endgame').exists()).toBe(true)
    expect(wrapper.find('.submit-area').exists()).toBe(true)
  })
})
