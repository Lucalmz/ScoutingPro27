import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import NextMatchCountdownCard from '@/components/pitbox/NextMatchCountdownCard.vue'
import ScheduleManager from '@/components/schedule/ScheduleManager.vue'
import { usePitBoxStore } from '@/stores/pitBox'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import en from '@/locales/en.json'
import type { OfficialMatch } from '@/types'

function buildI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: { en }
  })
}

function buildMatchesWithIncident(nowMs: number): OfficialMatch[] {
  // Anchored around nowMs so countdown and telemetry are deterministic
  const t0 = nowMs - 66 * 60_000
  const actuals = [0, 7.5, 15.0, 22.5, 50.5, 58.0, 65.5]
  const out: OfficialMatch[] = []
  for (let m = 1; m <= 9; m++) {
    const played = m <= 7
    out.push({
      matchNum: m,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      startTime: new Date(t0 + (m - 1) * 6 * 60_000).toISOString(),
      actualStartTime: played ? new Date(t0 + actuals[m - 1]! * 60_000).toISOString() : null,
      scores: played
        ? {
            red: { penaltyPointsCommitted: 0, totalPointsNp: 50, finalScore: 50 },
            blue: { penaltyPointsCommitted: 0, totalPointsNp: 30, finalScore: 30 }
          }
        : null,
      teams: [
        { teamNumber: m === 9 ? 27570 : 1000 + m, alliance: 'Red', station: 'Red1', onField: true },
        { teamNumber: 2000 + m, alliance: 'Red', station: 'Red2', onField: true },
        { teamNumber: 3000 + m, alliance: 'Blue', station: 'Blue1', onField: true },
        { teamNumber: 4000 + m, alliance: 'Blue', station: 'Blue2', onField: true }
      ]
    })
  }
  return out
}

describe('Schedule Delay & Outlier Forecast UI', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('renders delay, efficiency, outlier details, and upcoming forecast in NextMatchCountdownCard', async () => {
    const nowMs = Date.now()
    const recordStore = useRecordStore()
    recordStore.officialMatches = buildMatchesWithIncident(nowMs)

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-pace-1', { loadCadBinary: false })
    pitBoxStore.updateOpsState({ targetTeamNumber: 27570 })

    const wrapper = mount(NextMatchCountdownCard, {
      props: { eventId: 'evt-pace-1' },
      global: { plugins: [buildI18n()] }
    })

    const telemetryBox = wrapper.get('[data-testid="pace-telemetry-box"]')
    expect(telemetryBox.text()).toContain('30m behind')
    expect(telemetryBox.text()).toContain('Eff. 80%')

    const outlierBtn = wrapper.get('[data-testid="outlier-toggle-btn"]')
    expect(outlierBtn.text()).toContain('1 incident(s) excluded')
    await outlierBtn.trigger('click')
    expect(telemetryBox.text()).toContain('Q4 → Q5')

    const forecastBtn = wrapper.get('[data-testid="forecast-toggle-btn"]')
    await forecastBtn.trigger('click')
    const forecastList = wrapper.get('[data-testid="upcoming-forecast-list"]')
    expect(forecastList.text()).toContain('Q9')

    const toggleBtn = wrapper.get('[data-testid="auto-predict-toggle-btn"]')
    expect(toggleBtn.text()).toContain('Auto Forecast ON')
    await toggleBtn.trigger('click')
    expect(pitBoxStore.opsState.autoPredictEnabled).toBe(false)
    expect(toggleBtn.text()).toContain('Auto Forecast OFF')

    wrapper.unmount()
  })

  it('renders schedule pace banner, per-row predicted times, and outlier badge in ScheduleManager', async () => {
    const nowMs = Date.now()
    const recordStore = useRecordStore()
    const matches = buildMatchesWithIncident(nowMs)
    recordStore.officialMatches = matches

    const scheduleStore = useScheduleStore()
    scheduleStore.schedules = matches.map((m) => ({
      id: `s-${m.matchNum}`,
      eventId: 'evt-pace-2',
      matchNumber: m.matchNum,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      red1: m.teams[0]!.teamNumber,
      red2: m.teams[1]!.teamNumber,
      blue1: m.teams[2]!.teamNumber,
      blue2: m.teams[3]!.teamNumber
    }))

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }]
    })
    await router.push('/')
    await router.isReady()

    const wrapper = mount(ScheduleManager, {
      props: {
        event: { id: 'evt-pace-2', name: 'Test Event', inviteCode: 'ABC123', hostId: 'h1' },
        isHost: true
      },
      global: { plugins: [buildI18n(), router] }
    })

    const banner = wrapper.get('[data-testid="schedule-pace-banner"]')
    expect(banner.text()).toContain('30m behind')
    expect(banner.text()).toContain('Efficiency 80%')
    expect(banner.text()).toContain('1 spike filtered')

    expect(wrapper.findAll('.match-time-pill').length).toBe(9)
    expect(wrapper.find('.match-outlier-tag').exists()).toBe(true)
    expect(wrapper.get('.match-outlier-tag').text()).toContain('Incident +22m')

    wrapper.unmount()
  })
})
