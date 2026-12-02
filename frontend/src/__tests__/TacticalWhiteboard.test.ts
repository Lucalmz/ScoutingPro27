import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import zh from '@/locales/zh.json'
import en from '@/locales/en.json'
import {
  fieldToViewCoords,
  viewToFieldCoords,
  distanceToSegment,
  isStrokeHitByEraser,
  hitTestTopStroke,
  hitTestRobotToken,
  formatFieldTileCoord,
  snapToFieldGrid,
  interpolatePointAlongPolyline,
  createDefaultPhaseRobots,
  useTacticalWhiteboard,
  findEndpointSnapTarget,
  buildStrokeChains,
  getStrokeStepBadges,
  evaluateChainAtProgress,
  resolveRobotChainForStation,
  hitTestStrokeEndpointHandle,
  type FieldRotation,
  type WhiteboardStroke
} from '@/components/whiteboard/useTacticalWhiteboard'
import TacticalWhiteboardView from '@/components/whiteboard/TacticalWhiteboardView.vue'
import { useScheduleStore } from '@/stores/schedule'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import type { MatchScheduleItem, OfficialMatch, ScoutingRecord, PitScoutingRecord } from '@/types'

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn()
  }),
  useRoute: () => ({
    params: { eventId: 'evt-wb-test' },
    query: {}
  })
}))

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh',
    fallbackLocale: 'en',
    messages: { zh, en }
  })
}

describe('Tactical Whiteboard Core Geometry & Hit-Testing', () => {
  it('accurately round-trips fieldToViewCoords and viewToFieldCoords across all rotations and flip states', () => {
    const rotations: FieldRotation[] = [0, 90, 180, 270]
    const flips = [false, true]
    const samplePoints = [
      { x: 0.12, y: 0.34 },
      { x: 0.85, y: 0.19 },
      { x: 0.5, y: 0.5 },
      { x: 0.0, y: 1.0 }
    ]

    for (const rot of rotations) {
      for (const flip of flips) {
        for (const pt of samplePoints) {
          const viewPt = fieldToViewCoords(pt.x, pt.y, rot, flip)
          const backPt = viewToFieldCoords(viewPt.x, viewPt.y, rot, flip)
          expect(backPt.x).toBeCloseTo(pt.x, 6)
          expect(backPt.y).toBeCloseTo(pt.y, 6)
        }
      }
    }
  })

  it('computes distanceToSegment and hit-tests pen, arrow, rect, circle, and text strokes with eraser', () => {
    expect(distanceToSegment(0.5, 0.2, 0.2, 0.2, 0.8, 0.2)).toBeCloseTo(0, 6)
    expect(distanceToSegment(0.5, 0.5, 0.2, 0.2, 0.8, 0.2)).toBeCloseTo(0.3, 6)

    const penStroke: WhiteboardStroke = {
      id: 's-pen',
      type: 'pen',
      color: '#ef4444',
      width: 5,
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.4, y: 0.2 },
        { x: 0.4, y: 0.6 }
      ],
      createdAt: Date.now()
    }
    expect(isStrokeHitByEraser(penStroke, { x: 0.25, y: 0.21 }, 0.03)).toBe(true)
    expect(isStrokeHitByEraser(penStroke, { x: 0.8, y: 0.8 }, 0.03)).toBe(false)

    const rectStroke: WhiteboardStroke = {
      id: 's-rect',
      type: 'rect',
      color: '#3b82f6',
      width: 4,
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.6, y: 0.6 }
      ],
      createdAt: Date.now()
    }
    // Hit top border of rect
    expect(isStrokeHitByEraser(rectStroke, { x: 0.4, y: 0.21 }, 0.03)).toBe(true)
    // Far inside center of hollow rect should not be hit
    expect(isStrokeHitByEraser(rectStroke, { x: 0.4, y: 0.4 }, 0.03)).toBe(false)

    const circleStroke: WhiteboardStroke = {
      id: 's-circle',
      type: 'circle',
      color: '#39ff14',
      width: 4,
      points: [
        { x: 0.5, y: 0.5 },
        { x: 0.7, y: 0.5 }
      ],
      createdAt: Date.now()
    }
    // Point on circumference (radius = 0.2)
    expect(isStrokeHitByEraser(circleStroke, { x: 0.5, y: 0.7 }, 0.03)).toBe(true)
    expect(isStrokeHitByEraser(circleStroke, { x: 0.5, y: 0.5 }, 0.03)).toBe(false)

    const textStroke: WhiteboardStroke = {
      id: 's-text',
      type: 'text',
      color: '#eab308',
      width: 4,
      points: [{ x: 0.3, y: 0.3 }],
      text: 'Block Corridor',
      createdAt: Date.now()
    }
    expect(isStrokeHitByEraser(textStroke, { x: 0.32, y: 0.31 }, 0.03)).toBe(true)
    expect(isStrokeHitByEraser(textStroke, { x: 0.9, y: 0.9 }, 0.03)).toBe(false)
  })

  it('hit-tests robot tokens in top-most render priority order', () => {
    const robots = createDefaultPhaseRobots('auto', {
      red1: 27001,
      red2: 27002,
      blue1: 27003,
      blue2: 27004
    })
    expect(hitTestRobotToken(robots, 0.14, 0.30)).toBe('red1')
    expect(hitTestRobotToken(robots, 0.86, 0.70)).toBe('blue2')
    expect(hitTestRobotToken(robots, 0.50, 0.50)).toBeNull()
  })

  it('formats field tile coordinates (A1-F6), snaps to magnetic grid, hit-tests top stroke, and interpolates along polylines', () => {
    expect(formatFieldTileCoord(0.05, 0.05)).toBe('A1')
    expect(formatFieldTileCoord(0.95, 0.95)).toBe('F6')
    expect(formatFieldTileCoord(0.42, 0.42)).toBe('C3')

    const snapped = snapToFieldGrid(0.241, 0.512, 12)
    expect(snapped.x).toBeCloseTo(3 / 12, 5)
    expect(snapped.y).toBeCloseTo(6 / 12, 5)

    const strokes: WhiteboardStroke[] = [
      {
        id: 'bottom-stroke',
        type: 'line',
        color: '#ef4444',
        width: 4,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 }
        ],
        createdAt: 1
      },
      {
        id: 'top-stroke',
        type: 'arrow',
        color: '#3b82f6',
        width: 4,
        points: [
          { x: 0.5, y: 0.1 },
          { x: 0.5, y: 0.5 }
        ],
        createdAt: 2
      }
    ]
    // Intersection at (0.5, 0.2) should hit the top-most stroke first
    expect(hitTestTopStroke(strokes, { x: 0.5, y: 0.2 }, 0.03)).toBe('top-stroke')

    // Polyline interpolation for Tactical Simulation Playback
    const poly = [
      { x: 0.1, y: 0.2 },
      { x: 0.5, y: 0.2 },
      { x: 0.5, y: 0.6 }
    ]
    const mid = interpolatePointAlongPolyline(poly, 0.5)
    expect(mid.x).toBeCloseTo(0.5, 5)
    expect(mid.y).toBeCloseTo(0.2, 5)
    expect(mid.partialPoints.length).toBeGreaterThanOrEqual(2)

    const threeQuarter = interpolatePointAlongPolyline(poly, 0.75)
    expect(threeQuarter.x).toBeCloseTo(0.5, 5)
    expect(threeQuarter.y).toBeCloseTo(0.4, 5)
    expect(threeQuarter.angleDeg).toBeCloseTo(90, 2)
  })
})

describe('useTacticalWhiteboard Composable State & Persistence', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
  })

  it('automatically populates 4 teams on match selection, supports Undo/Redo, phase robot sync, and localStorage recovery', () => {
    const eventId = ref('evt-wb-1')
    const schedules = ref<MatchScheduleItem[]>([
      {
        eventId: 'evt-wb-1',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 11111,
        red2: 22222,
        blue1: 33333,
        blue2: 44444
      },
      {
        eventId: 'evt-wb-1',
        matchNumber: 2,
        tournamentLevel: 'QUALIFICATION',
        red1: 55555,
        red2: 66666,
        blue1: 77777,
        blue2: 88888
      }
    ])
    const officialMatches = ref<OfficialMatch[]>([])

    const wb = useTacticalWhiteboard({
      eventId,
      schedules,
      officialMatches
    })

    // Auto-selects first match Q1
    expect(wb.selectedMatchKey.value).toBe('QUALIFICATION_1')
    expect(wb.currentTeams.value).toEqual({
      red1: 11111,
      red2: 22222,
      blue1: 33333,
      blue2: 44444
    })

    // Add two strokes in Auto phase and verify Undo/Redo
    wb.addStroke({
      id: 'st-1',
      type: 'arrow',
      color: '#ef4444',
      width: 5,
      points: [
        { x: 0.14, y: 0.3 },
        { x: 0.45, y: 0.45 }
      ],
      createdAt: 1000
    })
    wb.addStroke({
      id: 'st-2',
      type: 'rect',
      color: '#3b82f6',
      width: 5,
      points: [
        { x: 0.4, y: 0.4 },
        { x: 0.6, y: 0.6 }
      ],
      createdAt: 1001
    })

    expect(wb.currentPhaseBoard.value.strokes).toHaveLength(2)
    expect(wb.canUndo.value).toBe(true)

    wb.undo()
    expect(wb.currentPhaseBoard.value.strokes).toHaveLength(1)
    expect(wb.canRedo.value).toBe(true)

    wb.redo()
    expect(wb.currentPhaseBoard.value.strokes).toHaveLength(2)

    // Move Red 1 in Auto phase and sync into TeleOp phase
    wb.moveRobotToken('red1', 0.48, 0.52)
    expect(wb.currentPhaseBoard.value.robots.red1.x).toBeCloseTo(0.48, 5)
    expect(wb.currentPhaseBoard.value.robots.red1.y).toBeCloseTo(0.52, 5)

    wb.activePhase.value = 'teleop'
    expect(wb.syncRobotsFromPreviousPhase()).toBe(true)
    expect(wb.currentPhaseBoard.value.robots.red1.x).toBeCloseTo(0.48, 5)
    expect(wb.currentPhaseBoard.value.robots.red1.y).toBeCloseTo(0.52, 5)

    // Set role and verify cross-phase role propagation
    wb.setRobotRole('blue2', 'defense')
    expect(wb.currentPlan.value.phases.auto.robots.blue2.role).toBe('defense')
    expect(wb.currentPlan.value.phases.teleop.robots.blue2.role).toBe('defense')
    expect(wb.currentPlan.value.phases.endgame.robots.blue2.role).toBe('defense')

    // Step to next match Q2 and verify 4 teams update automatically
    wb.stepMatch(1)
    expect(wb.selectedMatchKey.value).toBe('QUALIFICATION_2')
    expect(wb.currentTeams.value).toEqual({
      red1: 55555,
      red2: 66666,
      blue1: 77777,
      blue2: 88888
    })

    // Flush debounced localStorage save and verify reload
    vi.advanceTimersByTime(400)
    const rawSaved = localStorage.getItem('sp27_whiteboard_v1_evt-wb-1')
    expect(rawSaved).toBeTruthy()

    const wbReloaded = useTacticalWhiteboard({
      eventId,
      schedules,
      officialMatches
    })
    expect(wbReloaded.currentPlan.value.phases.auto.strokes).toHaveLength(2)
    expect(wbReloaded.currentPlan.value.phases.auto.robots.blue2.role).toBe('defense')
    vi.useRealTimers()
  })

  it('gracefully recovers when localStorage contains corrupted JSON', () => {
    localStorage.setItem('sp27_whiteboard_v1_evt-corrupt', '{not-valid-json')
    const wb = useTacticalWhiteboard({
      eventId: ref('evt-corrupt'),
      schedules: ref([]),
      officialMatches: ref([])
    })
    expect(wb.selectedMatchKey.value).toBe('CUSTOM')
    expect(wb.currentPhaseBoard.value.strokes).toEqual([])
  })

  it('supports stroke translation in Select mode with Undo/Redo snapshot recovery', () => {
    const wb = useTacticalWhiteboard({
      eventId: ref('evt-translate'),
      schedules: ref([]),
      officialMatches: ref([])
    })

    wb.addStroke({
      id: 'st-drag',
      type: 'arrow',
      color: '#ef4444',
      width: 5,
      points: [
        { x: 0.2, y: 0.3 },
        { x: 0.4, y: 0.5 }
      ],
      createdAt: 100
    })

    expect(wb.beginStrokeTranslate('st-drag')).toBe(true)
    wb.translateStrokeById('st-drag', 0.1, 0.05)
    expect(wb.currentPhaseBoard.value.strokes[0]!.points[0]!.x).toBeCloseTo(0.3, 5)
    expect(wb.currentPhaseBoard.value.strokes[0]!.points[0]!.y).toBeCloseTo(0.35, 5)

    // Undo restores the original position before drag
    wb.undo()
    expect(wb.currentPhaseBoard.value.strokes[0]!.points[0]!.x).toBeCloseTo(0.2, 5)
    expect(wb.currentPhaseBoard.value.strokes[0]!.points[0]!.y).toBeCloseTo(0.3, 5)
  })

  it('applies initialMatch.teams for projected Playoff matches (not in availableMatches, matchNumber 0, or series >= 0) and preserves them when schedule loads', async () => {
    const eventId = ref('evt-wb-playoff')
    const schedules = ref<MatchScheduleItem[]>([])
    const officialMatches = ref<OfficialMatch[]>([])
    const initialMatch = ref<{
      matchNumber: number
      tournamentLevel?: string
      series?: number
      teams?: { red1: number; red2: number; blue1: number; blue2: number }
    } | null>({
      matchNumber: 0,
      tournamentLevel: 'PLAYOFF',
      series: 0,
      teams: { red1: 27570, red2: 19600, blue1: 24068, blue2: 11111 }
    })

    const wb = useTacticalWhiteboard({
      eventId,
      schedules,
      officialMatches,
      initialMatch
    })

    expect(wb.selectedMatchKey.value).toBe('PLAYOFF_0')
    expect(wb.currentTeams.value).toEqual({
      red1: 27570,
      red2: 19600,
      blue1: 24068,
      blue2: 11111
    })

    // Updating initialMatch reactively to another projected series match applies the new 4 teams
    initialMatch.value = {
      matchNumber: 1,
      tournamentLevel: 'PLAYOFF',
      series: 3,
      teams: { red1: 30001, red2: 30002, blue1: 30003, blue2: 30004 }
    }
    await nextTick()

    expect(wb.selectedMatchKey.value).toBe('PLAYOFF_S3_1')
    expect(wb.currentTeams.value).toEqual({
      red1: 30001,
      red2: 30002,
      blue1: 30003,
      blue2: 30004
    })

    // Loading Qualification schedule afterwards must NOT overwrite the projected Playoff 4-team handoff
    schedules.value = [
      {
        eventId: 'evt-wb-playoff',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 90001,
        red2: 90002,
        blue1: 90003,
        blue2: 90004
      }
    ]
    await nextTick()
    expect(wb.selectedMatchKey.value).toBe('PLAYOFF_S3_1')
    expect(wb.currentTeams.value).toEqual({
      red1: 30001,
      red2: 30002,
      blue1: 30003,
      blue2: 30004
    })
  })
})

describe('TacticalWhiteboardView Component Integration (Match -> 4 Teams -> Sidebar Detail)', () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext
  const mountedWrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    mountedWrappers.push(w)
    return w
  }

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())

    // Mock HTMLCanvasElement.prototype.getContext for jsdom
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      fillText: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 48 }),
      createLinearGradient: vi.fn().mockReturnValue({
        addColorStop: vi.fn()
      })
    }) as any
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    HTMLCanvasElement.prototype.getContext = origGetContext
    localStorage.clear()
  })

  it('renders 4 match teams, switches matches, and shows deep-dive team intel in the sidebar', async () => {
    const scheduleStore = useScheduleStore()
    const recordStore = useRecordStore()
    const pitStore = usePitScoutStore()

    scheduleStore.schedules = [
      {
        eventId: 'evt-wb-test',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 19234,
        red2: 19235,
        blue1: 20401,
        blue2: 20402
      },
      {
        eventId: 'evt-wb-test',
        matchNumber: 2,
        tournamentLevel: 'QUALIFICATION',
        red1: 28881,
        red2: 28882,
        blue1: 29991,
        blue2: 29992
      }
    ]

    const sampleRecord: ScoutingRecord = {
      id: 'rec-19234-q1',
      eventId: 'evt-wb-test',
      matchNumber: 1,
      teamNumber: 19234,
      scoutId: 's-1',
      scoutName: 'Alice',
      isBroken: false,
      notes: 'Fast cycle along left wall',
      rawData: JSON.stringify({
        tournamentLevel: 'QUALIFICATION',
        autoLeave: true,
        teleopPark: true,
        flowerPlaced: true
      }),
      autoScore: 22,
      teleopScore: 34,
      endgameScore: 15,
      totalScore: 71,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      syncStatus: 'SYNCED',
      version: 1
    }
    recordStore.records = [sampleRecord]

    const samplePit: PitScoutingRecord = {
      id: 'pit-19234',
      eventId: 'evt-wb-test',
      teamNumber: 19234,
      scoutId: 's-1',
      scoutName: 'Alice',
      robotName: 'ViperStrike',
      drivetrainType: 'swerve',
      odometryType: 'pinpoint',
      ballCompatibility: 'universal',
      claimedAutoStrategy: '4 classified + leave',
      claimedAutoScore: 24,
      claimedTeleopScore: 36,
      claimedEndgameScore: 15,
      claimedTotalScore: 75,
      notes: 'Dual intake roller',
      photos: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      syncStatus: 'SYNCED'
    }
    pitStore.records = [samplePit]

    const wrapper = track(mount(TacticalWhiteboardView, {
      props: {
        eventId: 'evt-wb-test',
        initialMatch: { matchNumber: 1, tournamentLevel: 'QUALIFICATION' }
      },
      global: {
        plugins: [createTestI18n()]
      }
    }))

    await nextTick()

    // Verify all 4 teams from Q1 are automatically displayed
    const html = wrapper.text()
    expect(html).toContain('#19234')
    expect(html).toContain('#19235')
    expect(html).toContain('#20401')
    expect(html).toContain('#20402')

    // Click Red 1 chip in the 4-team quick strip to open Single-Team Deep-Dive in Sidebar
    const quickChips = wrapper.findAll('.wb-strip-pill')
    expect(quickChips.length).toBe(4)
    await quickChips[0]!.trigger('click')
    await nextTick()

    // Verify Sidebar switches to single-team detail mode and shows Pit specs + match stats
    const detailText = wrapper.text()
    expect(detailText).toContain('ViperStrike')
    expect(detailText).toContain('71')
    expect(detailText).toContain('Fast cycle along left wall')
    expect(detailText).toContain('4 classified + leave')

    // Switch to Match Q2 via Next Match button and verify 4 new teams populate automatically
    const nextMatchBtn = wrapper.find('[data-testid="wb-next-match"]')
    expect(nextMatchBtn.exists()).toBe(true)
    await nextMatchBtn.trigger('click')
    await nextTick()

    const q2Text = wrapper.text()
    expect(q2Text).toContain('#28881')
    expect(q2Text).toContain('#28882')
    expect(q2Text).toContain('#29991')
    expect(q2Text).toContain('#29992')

    // Toggle Magnetic Grid Snap button and Shortcuts modal
    const snapBtn = wrapper.find('[data-testid="wb-btn-snap-grid"]')
    expect(snapBtn.exists()).toBe(true)
    expect(snapBtn.classes()).not.toContain('active')
    await snapBtn.trigger('click')
    await nextTick()
    expect(snapBtn.classes()).toContain('active')

    const shortcutsBtn = wrapper.find('[data-testid="wb-btn-shortcuts"]')
    expect(shortcutsBtn.exists()).toBe(true)
    await shortcutsBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('.wb-shortcuts-panel').exists()).toBe(true)
  })

  it('splits autoParkRate vs teleopParkRate, displays Swarm RP >=16 & 8 Nectar budget, and computes Predict Cycle Time', async () => {
    setActivePinia(createPinia())
    localStorage.clear()

    const scheduleStore = useScheduleStore()
    const recordStore = useRecordStore()
    const pitStore = usePitScoutStore()

    scheduleStore.schedules = [
      {
        id: 'sch-bb-1',
        eventId: 'evt-wb-bb',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 27570,
        red2: 19235,
        blue1: 20401,
        blue2: 20402
      }
    ]

    const baseMs = 1_700_000_000_000
    const tsQual = [0, 5, 8, 8, 10, 10].reduce<number[]>((acc, g, idx) => {
      acc.push(idx === 0 ? baseMs : acc[idx - 1]! + g * 1000)
      return acc
    }, [])

    recordStore.records = [
      {
        id: 'rec-bb-27570',
        eventId: 'evt-wb-bb',
        scoutId: 's1',
        scoutName: 'Alice',
        matchNumber: 1,
        teamNumber: 27570,
        notes: 'Park split verification',
        rawData: JSON.stringify({
          tournamentLevel: 'QUALIFICATION',
          autoLeave: true,
          autoPark: true, // Auto Park only! Must NOT inflate teleopParkRate!
          teleopPark: false,
          flowerNectars: 5,
          flowerBottomBonusCount: 2,
          teleopCycles: [2, 2, 2, 2, 2, 2],
          teleopCycleTimestamps: tsQual
        }),
        autoScore: 20,
        teleopScore: 30,
        endgameScore: 20,
        totalScore: 70,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        syncStatus: 'SYNCED',
        version: 1
      },
      {
        id: 'rec-bb-19235',
        eventId: 'evt-wb-bb',
        scoutId: 's2',
        scoutName: 'Bob',
        matchNumber: 1,
        teamNumber: 19235,
        notes: 'Alliance partner',
        rawData: JSON.stringify({
          tournamentLevel: 'QUALIFICATION',
          autoLeave: true,
          autoPark: false,
          teleopPark: true, // Endgame Park only! (3+5=8 Mobility RP -> Red total 8+8=16 >= 16!)
          flowerNectars: 4 // Red sum = 5+4 = 9 > 8 Nectar budget warning!
        }),
        autoScore: 15,
        teleopScore: 25,
        endgameScore: 13,
        totalScore: 53,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        syncStatus: 'SYNCED',
        version: 1
      }
    ]

    pitStore.records = [
      {
        id: 'pit-bb-27570',
        eventId: 'evt-wb-bb',
        teamNumber: 27570,
        scoutId: 's1',
        scoutName: 'Alice',
        drivetrainType: 'swerve',
        chassisSize: 'compact_small',
        odometryType: 'pinpoint',
        ballCompatibility: 'universal',
        claimedAutoScore: 20,
        claimedTeleopCycles: 6,
        claimedTeleopScore: 30,
        claimedEndgameScore: 20,
        claimedTotalScore: 70,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        syncStatus: 'SYNCED'
      }
    ]

    const wrapper = track(mount(TacticalWhiteboardView, {
      props: {
        eventId: 'evt-wb-bb',
        initialMatch: { matchNumber: 1, tournamentLevel: 'QUALIFICATION' }
      },
      global: {
        plugins: [createTestI18n()]
      }
    }))
    await nextTick()

    // Swarm RP forecast strip & 8 Nectar budget rendered
    const rpStrip = wrapper.find('[data-testid="wb-swarm-rp-strip"]')
    expect(rpStrip.exists()).toBe(true)
    expect(rpStrip.text()).toContain('16/16')
    expect(rpStrip.text()).toContain('9/8')

    // Red1 overview card: teleopParkRate must be 0% (NOT 100% from autoPark!), predictCycleTime = 9s
    const red1Card = wrapper.find('[data-testid="wb-team-card-red1"]')
    expect(red1Card.text()).toContain('0%')
    expect(red1Card.find('[data-testid="wb-card-predict-cycle"]').text()).toContain('9s')

    // Red2 has <5 cycle intervals -> shows insufficient placeholder
    const red2Card = wrapper.find('[data-testid="wb-team-card-red2"]')
    expect(red2Card.find('[data-testid="wb-card-predict-cycle"]').text()).toContain('样本不足')

    // Open Deep-Dive for Red1 and verify split Auto Park 100% vs Endgame Park 0% + chassisSize
    await wrapper.findAll('.wb-strip-pill')[0]!.trigger('click')
    await nextTick()
    const detailText = wrapper.text()
    expect(detailText).toContain('自动停泊率')
    expect(detailText).toContain('终局停泊率0%')
    expect(detailText).toContain('100%')
    expect(detailText).toContain('紧凑小车')
  })

  it('renders 4 robots immediately in TacticalWhiteboardView when jumped from a projected Playoff match with teams', async () => {
    const wrapper = track(mount(TacticalWhiteboardView, {
      props: {
        eventId: 'evt-wb-proj',
        initialMatch: {
          matchNumber: 1,
          tournamentLevel: 'PLAYOFF',
          series: 2,
          teams: { red1: 27570, red2: 19600, blue1: 24068, blue2: 11111 }
        }
      },
      global: {
        plugins: [createTestI18n()]
      }
    }))
    await nextTick()

    const text = wrapper.text()
    expect(text).toContain('#27570')
    expect(text).toContain('#19600')
    expect(text).toContain('#24068')
    expect(text).toContain('#11111')
    expect(wrapper.find('[data-testid="wb-custom-teams-editor"]').exists()).toBe(false)
  })
})

describe('Multi-Stroke Chaining Engine & Sequential Playback', () => {
  it('snaps to endpoints within radius, preferring end anchors and matching colors', () => {
    const strokes: WhiteboardStroke[] = [
      {
        id: 's1',
        type: 'arrow',
        color: '#FF5D52',
        width: 5,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.4, y: 0.4 }
        ],
        createdAt: 10
      },
      {
        id: 's2',
        type: 'arrow',
        color: '#4FA3FF',
        width: 5,
        points: [
          { x: 0.41, y: 0.41 },
          { x: 0.7, y: 0.7 }
        ],
        createdAt: 20
      }
    ]

    // Near (0.405, 0.405) both s1.end and s2.start are within 0.045; preferEnd prioritizes s1.end
    const snapEnd = findEndpointSnapTarget(strokes, { x: 0.405, y: 0.405 }, {
      activeColor: '#FF5D52',
      preferEnd: true
    })
    expect(snapEnd).not.toBeNull()
    expect(snapEnd!.strokeId).toBe('s1')
    expect(snapEnd!.which).toBe('end')

    // Far away returns null
    const farSnap = findEndpointSnapTarget(strokes, { x: 0.9, y: 0.1 })
    expect(farSnap).toBeNull()
  })

  it('builds ordered multi-stroke chains (welded & bridged) and evaluates sequential progress 1 -> 2 -> 3', () => {
    const strokes: WhiteboardStroke[] = [
      {
        id: 'a1',
        type: 'arrow',
        color: '#FF5D52',
        width: 5,
        points: [
          { x: 0.1, y: 0.3 },
          { x: 0.3, y: 0.3 }
        ],
        chainId: 'ch-1',
        order: 1,
        createdAt: 1
      },
      {
        id: 'a2',
        type: 'arrow',
        color: '#FF5D52',
        width: 5,
        points: [
          { x: 0.3, y: 0.3 },
          { x: 0.5, y: 0.3 }
        ],
        chainId: 'ch-1',
        order: 2,
        linkedFromId: 'a1',
        createdAt: 2
      },
      {
        id: 'a3',
        type: 'dashed-arrow',
        color: '#FF5D52',
        width: 5,
        points: [
          { x: 0.55, y: 0.3 },
          { x: 0.55, y: 0.6 }
        ],
        chainId: 'ch-1',
        order: 3,
        linkedFromId: 'a2',
        createdAt: 3
      }
    ]

    const chains = buildStrokeChains(strokes)
    expect(chains).toHaveLength(1)
    const ch = chains[0]!
    expect(ch.strokes.map((s) => s.id)).toEqual(['a1', 'a2', 'a3'])
    // Should include bridge between a2.end (0.5, 0.3) and a3.start (0.55, 0.3)
    expect(ch.segments.some((seg) => seg.kind === 'bridge')).toBe(true)

    const badges = getStrokeStepBadges(chains)
    expect(badges.get('a1')).toEqual({ chainId: 'ch-1', step: 1, total: 3, isChained: true })
    expect(badges.get('a3')).toEqual({ chainId: 'ch-1', step: 3, total: 3, isChained: true })

    // At t = 0.15 -> stroke 1 in progress, strokes 2 and 3 not started (0)
    const ev1 = evaluateChainAtProgress(ch, 0.15)
    expect(ev1.strokeProgress.a1).toBeGreaterThan(0)
    expect(ev1.strokeProgress.a1).toBeLessThan(1)
    expect(ev1.strokeProgress.a2).toBe(0)
    expect(ev1.strokeProgress.a3).toBe(0)

    // At t = 0.45 -> stroke 1 complete (1), stroke 2 in progress, stroke 3 not started
    const ev2 = evaluateChainAtProgress(ch, 0.45)
    expect(ev2.strokeProgress.a1).toBe(1)
    expect(ev2.strokeProgress.a2).toBeGreaterThan(0)
    expect(ev2.strokeProgress.a2).toBeLessThan(1)
    expect(ev2.strokeProgress.a3).toBe(0)

    // At t = 0.85 -> strokes 1 & 2 complete (1), stroke 3 in progress
    const ev3 = evaluateChainAtProgress(ch, 0.85)
    expect(ev3.strokeProgress.a1).toBe(1)
    expect(ev3.strokeProgress.a2).toBe(1)
    expect(ev3.strokeProgress.a3).toBeGreaterThan(0)
    expect(ev3.strokeProgress.a3).toBeLessThan(1)

    // Robot chain resolution follows all 3 strokes from start to end
    const robots = createDefaultPhaseRobots('auto', { red1: 1, red2: 2, blue1: 3, blue2: 4 })
    const rChain = resolveRobotChainForStation('red1', robots.red1, chains, '#FF5D52')
    expect(rChain).not.toBeNull()
    const endEval = evaluateChainAtProgress(rChain!, 1)
    expect(endEval.headPose?.x).toBeCloseTo(0.55, 5)
    expect(endEval.headPose?.y).toBeCloseTo(0.6, 5)

    // Endpoint handle hit-testing
    expect(hitTestStrokeEndpointHandle(strokes[0]!, { x: 0.3, y: 0.3 })).toBe('end')
    expect(hitTestStrokeEndpointHandle(strokes[0]!, { x: 0.1, y: 0.3 })).toBe('start')
  })

  it('supports retroactive chain linking, reordering, reversing, unlinking, welded endpoint dragging, and text updates with Undo/Redo', () => {
    const wb = useTacticalWhiteboard({
      eventId: ref('evt-chain-state'),
      schedules: ref([]),
      officialMatches: ref([])
    })

    // Add stroke 1 without explicit chainId
    wb.addStroke({
      id: 'st-1',
      type: 'arrow',
      color: '#FF5D52',
      width: 5,
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.4, y: 0.2 }
      ],
      createdAt: 100
    })

    // Add stroke 2 linkedFromId 'st-1' -> retroactively assigns shared chainId and order 1, 2
    wb.addStroke({
      id: 'st-2',
      type: 'arrow',
      color: '#FF5D52',
      width: 5,
      points: [
        { x: 0.4, y: 0.2 },
        { x: 0.4, y: 0.5 }
      ],
      linkedFromId: 'st-1',
      createdAt: 200
    })

    const strokes = wb.currentPhaseBoard.value.strokes
    expect(strokes[0]!.chainId).toBeTruthy()
    expect(strokes[0]!.chainId).toBe(strokes[1]!.chainId)
    expect(strokes[0]!.order).toBe(1)
    expect(strokes[1]!.order).toBe(2)

    // Drag st-1 end handle -> welded st-2 start point moves with it
    expect(wb.beginStrokeEndpointDrag('st-1')).toBe(true)
    wb.updateStrokeEndpoint('st-1', 'end', 0.45, 0.25)
    expect(strokes[0]!.points[1]).toEqual({ x: 0.45, y: 0.25 })
    expect(strokes[1]!.points[0]).toEqual({ x: 0.45, y: 0.25 })

    // Reverse st-2 direction
    expect(wb.reverseStrokeDirection('st-2')).toBe(true)
    expect(strokes[1]!.points[0]).toEqual({ x: 0.4, y: 0.5 })
    expect(strokes[1]!.points[1]).toEqual({ x: 0.45, y: 0.25 })

    // Reorder st-2 earlier
    expect(wb.reorderChainStroke('st-2', -1)).toBe(true)
    expect(strokes.find((s) => s.id === 'st-2')!.order).toBe(1)
    expect(strokes.find((s) => s.id === 'st-1')!.order).toBe(2)

    // Unlink st-2 -> remaining singleton st-1 clears chainId
    expect(wb.unlinkStrokeFromChain('st-2')).toBe(true)
    expect(strokes.find((s) => s.id === 'st-2')!.chainId).toBeUndefined()
    expect(strokes.find((s) => s.id === 'st-1')!.chainId).toBeUndefined()

    // Undo restores chain membership
    expect(wb.undo()).toBe(true)
    expect(wb.currentPhaseBoard.value.strokes.find((s) => s.id === 'st-2')!.chainId).toBeTruthy()

    // Direct text update & empty text deletion
    wb.addStroke({
      id: 'txt-1',
      type: 'text',
      color: '#39FF14',
      width: 5,
      points: [{ x: 0.5, y: 0.5 }],
      text: 'Line 1',
      createdAt: 300
    })
    wb.updateStrokeText('txt-1', 'Line 1\nLine 2')
    expect(wb.currentPhaseBoard.value.strokes.find((s) => s.id === 'txt-1')!.text).toBe('Line 1\nLine 2')

    wb.updateStrokeText('txt-1', '   ')
    expect(wb.currentPhaseBoard.value.strokes.find((s) => s.id === 'txt-1')).toBeUndefined()
  })
})

describe('TacticalWhiteboardView Multi-Stroke Chaining & Direct On-Board Typing DOM Flow', () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext
  const mountedWrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    mountedWrappers.push(w)
    return w
  }

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      fillText: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 48 }),
      createLinearGradient: vi.fn().mockReturnValue({
        addColorStop: vi.fn()
      })
    }) as any
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    HTMLCanvasElement.prototype.getContext = origGetContext
    localStorage.clear()
  })

  function mockCanvasRect(canvasEl: HTMLCanvasElement) {
    vi.spyOn(canvasEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 600,
      height: 600,
      right: 600,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })
  }

  it('draws multi-stroke chained arrows via drag + click-to-continue, supports IME-safe direct on-board typing, and deletes via selection bar', async () => {
    const wrapper = track(mount(TacticalWhiteboardView, {
      props: {
        eventId: 'evt-wb-dom-chain'
      },
      global: {
        plugins: [createTestI18n()]
      }
    }))
    await nextTick()

    // Chain mode button is active by default
    const chainBtn = wrapper.find('[data-testid="wb-btn-chain-mode"]')
    expect(chainBtn.exists()).toBe(true)
    expect(chainBtn.attributes('aria-pressed')).toBe('true')

    // Switch to arrow tool
    const arrowToolBtn = wrapper.find('[data-testid="wb-tool-arrow"]')
    expect(arrowToolBtn.exists()).toBe(true)
    await arrowToolBtn.trigger('click')
    expect(arrowToolBtn.attributes('aria-pressed')).toBe('true')

    const canvasWrapper = wrapper.find('[data-testid="whiteboard-canvas"]')
    const canvasEl = canvasWrapper.element as HTMLCanvasElement
    mockCanvasRect(canvasEl)

    // Stroke 1: drag from (120, 180) -> (240, 180)
    await canvasWrapper.trigger('pointerdown', { button: 0, pointerType: 'mouse', clientX: 120, clientY: 180 })
    await canvasWrapper.trigger('pointermove', { clientX: 240, clientY: 180 })
    await canvasWrapper.trigger('pointerup', { clientX: 240, clientY: 180 })
    await nextTick()

    expect(wrapper.find('[data-testid="wb-phase-auto"]').text()).toContain('1')

    // Stroke 2: click at (360, 300) -> click-to-continue automatically chains from (240, 180) -> (360, 300)
    await canvasWrapper.trigger('pointerdown', { button: 0, pointerType: 'mouse', clientX: 360, clientY: 300 })
    await canvasWrapper.trigger('pointerup', { clientX: 360, clientY: 300 })
    await nextTick()

    expect(wrapper.find('[data-testid="wb-phase-auto"]').text()).toContain('2')

    // Verify Select mode selects chained stroke #2 and exposes selection bar
    await wrapper.find('[data-testid="wb-tool-select"]').trigger('click')
    await canvasWrapper.trigger('pointerdown', { button: 0, pointerType: 'mouse', clientX: 300, clientY: 240 })
    await canvasWrapper.trigger('pointerup', { clientX: 300, clientY: 240 })
    await nextTick()

    const selBar = wrapper.find('[data-testid="wb-selection-bar"]')
    expect(selBar.exists()).toBe(true)
    expect(selBar.find('[data-testid="wb-sel-step"]').text()).toBe('#2/2')

    // Direct On-Board Typing: switch to Text tool and click board at (300, 420)
    await wrapper.find('[data-testid="wb-tool-text"]').trigger('click')
    await canvasWrapper.trigger('pointerdown', { button: 0, pointerType: 'mouse', clientX: 300, clientY: 420 })
    await nextTick()

    const inlineEditor = wrapper.find('[data-testid="wb-inline-text-editor"]')
    expect(inlineEditor.exists()).toBe(true)
    const textarea = wrapper.find('[data-testid="wb-inline-text-input"]')
    expect(textarea.exists()).toBe(true)

    // Immediate spurious blur from pointer gesture must NOT prematurely close the editor
    await textarea.trigger('blur')
    await nextTick()
    expect(wrapper.find('[data-testid="wb-inline-text-editor"]').exists()).toBe(true)

    await textarea.setValue('延迟2秒\n抢中场')

    // IME-safe check: Enter during composition (isComposing: true or keyCode: 229) MUST NOT close/submit
    await textarea.trigger('keydown', { key: 'Enter', isComposing: true, keyCode: 229 })
    await nextTick()
    expect(wrapper.find('[data-testid="wb-inline-text-editor"]').exists()).toBe(true)

    // Shift+Enter keeps editor open
    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true })
    await nextTick()
    expect(wrapper.find('[data-testid="wb-inline-text-editor"]').exists()).toBe(true)

    // Regular Enter commits inline text onto the board
    await textarea.trigger('keydown', { key: 'Enter', isComposing: false, keyCode: 13 })
    await nextTick()
    expect(wrapper.find('[data-testid="wb-inline-text-editor"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="wb-phase-auto"]').text()).toContain('3')

    // Double-click existing text annotation opens inline editor pre-filled for in-place edit
    await canvasWrapper.trigger('dblclick', { clientX: 300, clientY: 420 })
    await nextTick()
    const editBox = wrapper.find('[data-testid="wb-inline-text-input"]')
    expect(editBox.exists()).toBe(true)
    expect((editBox.element as HTMLTextAreaElement).value).toBe('延迟2秒\n抢中场')

    await editBox.setValue('改为抢花')
    await editBox.trigger('keydown', { key: 'Enter', isComposing: false, keyCode: 13 })
    await nextTick()
    // Updated in place -> stroke count remains 3
    expect(wrapper.find('[data-testid="wb-phase-auto"]').text()).toContain('3')

    // Select the text annotation and delete it via selection micro-bar
    await wrapper.find('[data-testid="wb-tool-select"]').trigger('click')
    await canvasWrapper.trigger('pointerdown', { button: 0, pointerType: 'mouse', clientX: 300, clientY: 420 })
    await canvasWrapper.trigger('pointerup', { clientX: 300, clientY: 420 })
    await nextTick()
    const delBtn = wrapper.find('[data-testid="wb-sel-delete"]')
    expect(delBtn.exists()).toBe(true)
    await delBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="wb-phase-auto"]').text()).toContain('2')
  })
})
