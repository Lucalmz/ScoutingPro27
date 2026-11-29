import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useScheduleStore } from '../stores/schedule'
import type { OfficialMatch } from '../types'
import * as api from '../services/api'

vi.mock('../services/api', () => ({
  fetchEventSchedule: vi.fn(),
  saveScheduleBatch: vi.fn().mockResolvedValue({ count: 2 }),
  clearEventSchedule: vi.fn().mockResolvedValue({ success: true }),
  saveScoutAssignments: vi.fn().mockResolvedValue({ count: 1 })
}))

describe('Schedule Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  describe('CSV Parsing', () => {
    it('parses standard comma-separated lines and skips headers', () => {
      const store = useScheduleStore()
      const csv = `
        Match, Red 1, Red 2, Blue 1, Blue 2
        1, 11223, 22334, 33445, 44556
        2, 10001, 10002, 10003, 10004
      `
      const items = store.parseCsvSchedule('evt-test', csv)
      expect(items).toHaveLength(2)
      expect(items[0]).toEqual({
        id: 'evt-test_M1',
        eventId: 'evt-test',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 11223,
        red2: 22334,
        blue1: 33445,
        blue2: 44556,
        scoreRedFinal: null,
        scoreBlueFinal: null
      })
      expect(items[1].matchNumber).toBe(2)
      expect(items[1].red1).toBe(10001)
    })

    it('parses tab and semicolon separated values with "Q" prefixes', () => {
      const store = useScheduleStore()
      const csv = `
        Q1\t5001\t5002\t5003\t5004
        Q2;6001;6002;6003;6004
      `
      const items = store.parseCsvSchedule('evt-test', csv)
      expect(items).toHaveLength(2)
      expect(items[0].matchNumber).toBe(1)
      expect(items[0].red1).toBe(5001)
      expect(items[1].matchNumber).toBe(2)
      expect(items[1].blue2).toBe(6004)
    })

    it('ignores invalid rows', () => {
      const store = useScheduleStore()
      const csv = `
        Invalid Header
        1, 2, 3
        foo, bar, baz, qux, quux
      `
      const items = store.parseCsvSchedule('evt-test', csv)
      expect(items).toHaveLength(0)
    })
  })

  describe('FTC Official Schedule Mapping', () => {
    it('converts OfficialMatch list into MatchScheduleItems with scores', async () => {
      const store = useScheduleStore()
      const mockOfficialMatches: OfficialMatch[] = [
        {
          matchNum: 1,
          scores: {
            red: { penaltyPointsCommitted: 0, totalPointsNp: 120, finalScore: 120 },
            blue: { penaltyPointsCommitted: 0, totalPointsNp: 95, finalScore: 95 }
          },
          teams: [
            { teamNumber: 111, alliance: 'Red' },
            { teamNumber: 222, alliance: 'Red' },
            { teamNumber: 333, alliance: 'Blue' },
            { teamNumber: 444, alliance: 'Blue' }
          ]
        },
        {
          matchNum: 2,
          scores: null,
          teams: [
            { teamNumber: 555, alliance: 'Red' },
            { teamNumber: 666, alliance: 'Red' },
            { teamNumber: 777, alliance: 'Blue' },
            { teamNumber: 888, alliance: 'Blue' }
          ]
        }
      ]

      const res = await store.importFromFtcOfficial('evt-test', mockOfficialMatches, true)
      expect(res.count).toBe(2)
      expect(store.schedules).toHaveLength(2)
      expect(store.schedules[0].matchNumber).toBe(1)
      expect(store.schedules[0].red1).toBe(111)
      expect(store.schedules[0].blue2).toBe(444)
      expect(store.schedules[0].scoreRedFinal).toBe(120)
      expect(store.schedules[0].scoreBlueFinal).toBe(95)
      expect(store.schedules[1].scoreRedFinal).toBeNull()
    })
  })

  describe('Selection State (Mouse Drag & Wheel Multi-select)', () => {
    beforeEach(() => {
      const store = useScheduleStore()
      store.schedules = [
        { eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 1, red2: 2, blue1: 3, blue2: 4 },
        { eventId: 'e1', matchNumber: 2, tournamentLevel: 'QUALIFICATION', red1: 5, red2: 6, blue1: 7, blue2: 8 },
        { eventId: 'e1', matchNumber: 3, tournamentLevel: 'QUALIFICATION', red1: 9, red2: 10, blue1: 11, blue2: 12 },
        { eventId: 'e1', matchNumber: 4, tournamentLevel: 'QUALIFICATION', red1: 13, red2: 14, blue1: 15, blue2: 16 }
      ]
    })

    it('supports drag/wheel range selection', () => {
      const store = useScheduleStore()
      expect(store.selectedCount).toBe(0)

      // Start drag at match 2
      store.startDragSelection(2)
      expect(store.isMatchSelected(2)).toBe(true)
      expect(store.selectedCount).toBe(1)

      // Drag / wheel down to match 4
      store.dragSelectMatch(4)
      expect(store.selectedCount).toBe(3)
      expect(store.isMatchSelected(2)).toBe(true)
      expect(store.isMatchSelected(3)).toBe(true)
      expect(store.isMatchSelected(4)).toBe(true)
      expect(store.isMatchSelected(1)).toBe(false)

      store.endDragSelection()
      expect(store.isDraggingSelection).toBe(false)
    })

    it('toggle, selectAll and clearSelection works', () => {
      const store = useScheduleStore()
      store.toggleMatchSelection(1)
      expect(store.isMatchSelected(1)).toBe(true)
      store.toggleMatchSelection(1)
      expect(store.isMatchSelected(1)).toBe(false)

      store.selectAllMatches()
      expect(store.selectedCount).toBe(4)

      store.clearSelection()
      expect(store.selectedCount).toBe(0)
    })
  })

  describe('Assignments & Always Support Leaving Unassigned', () => {
    beforeEach(() => {
      const store = useScheduleStore()
      store.schedules = [
        { eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 100, red2: 200, blue1: 300, blue2: 400 },
        { eventId: 'e1', matchNumber: 2, tournamentLevel: 'QUALIFICATION', red1: 500, red2: 600, blue1: 700, blue2: 800 }
      ]
    })

    it('assigns scout to a station and unassigns by passing null', async () => {
      const store = useScheduleStore()
      await store.assignStation('e1', 1, 'red1', 'scout-1', 'Alice', false)

      const assign1 = store.getStationAssignment(1, 'red1')
      expect(assign1?.teamNumber).toBe(100)
      expect(assign1?.scoutId).toBe('scout-1')
      expect(assign1?.scoutName).toBe('Alice')

      // Always support unassigned (leave blank)
      await store.assignStation('e1', 1, 'red1', null, null, false)
      const assignAfter = store.getStationAssignment(1, 'red1')
      expect(assignAfter?.scoutId).toBeNull()
      expect(assignAfter?.scoutName).toBeNull()
    })

    it('batch assigns selected matches to all stations or specific station', async () => {
      const store = useScheduleStore()
      store.selectedMatches.add(1)
      store.selectedMatches.add(2)

      // Batch assign all 4 stations in matches 1 and 2 to Bob
      await store.batchAssignSelected('e1', 'all', 'scout-2', 'Bob')
      expect(store.getStationAssignment(1, 'red1')?.scoutName).toBe('Bob')
      expect(store.getStationAssignment(1, 'blue2')?.scoutName).toBe('Bob')
      expect(store.getStationAssignment(2, 'red2')?.scoutName).toBe('Bob')

      // Batch unassign (leave blank) for station red1 in selected matches
      await store.batchAssignSelected('e1', 'red1', null, null)
      expect(store.getStationAssignment(1, 'red1')?.scoutId).toBeNull()
      // Other stations retain Bob
      expect(store.getStationAssignment(1, 'red2')?.scoutName).toBe('Bob')
      expect(store.getStationAssignment(2, 'red1')?.scoutId).toBeNull()
    })
  })

  describe('Full Sync and Delta WebRTC synchronization', () => {
    it('applies schedule full sync and single assignment update correctly', () => {
      const store = useScheduleStore()
      const remoteSchedules = [
        { eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION' as const, red1: 1, red2: 2, blue1: 3, blue2: 4 }
      ]
      const remoteAssignments = [
        {
          eventId: 'e1',
          matchNumber: 1,
          tournamentLevel: 'QUALIFICATION' as const,
          station: 'red1' as const,
          teamNumber: 1,
          scoutId: 's-remote',
          scoutName: 'Charlie'
        }
      ]

      store.applyScheduleFullSync(remoteSchedules, remoteAssignments)
      expect(store.schedules).toHaveLength(1)
      expect(store.getStationAssignment(1, 'red1')?.scoutName).toBe('Charlie')

      // Delta update
      store.applyAssignmentUpdate({
        eventId: 'e1',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        station: 'red2',
        teamNumber: 2,
        scoutId: 's-delta',
        scoutName: 'Diana'
      })
      expect(store.getStationAssignment(1, 'red2')?.scoutName).toBe('Diana')
    })
  })

  describe('Deduplication and Type Resilience', () => {
    it('deduplicates schedule items with mixed string and number match numbers', async () => {
      const store = useScheduleStore()
      // Simulate initial schedule
      await store.importSchedules('e1', [
        { eventId: 'e1', matchNumber: 1, red1: 101, red2: 102, blue1: 103, blue2: 104 },
        { eventId: 'e1', matchNumber: 2, red1: 201, red2: 202, blue1: 203, blue2: 204 }
      ], true, false)

      // Append with duplicates, some with string matchNumber
      await store.importSchedules('e1', [
        { eventId: 'e1', matchNumber: '2' as any, red1: 201, red2: 202, blue1: 203, blue2: 204, scoreRedFinal: 80, scoreBlueFinal: 90 },
        { eventId: 'e1', matchNumber: 3, red1: 301, red2: 302, blue1: 303, blue2: 304 }
      ], false, false)

      // Match 2 must NOT be duplicated!
      expect(store.schedules).toHaveLength(3)
      expect(store.sortedSchedules).toHaveLength(3)
      expect(store.sortedSchedules.map((s) => s.matchNumber)).toEqual([1, 2, 3])
      expect(store.sortedSchedules[1].scoreRedFinal).toBe(80)

      // Selection toggle works with numeric or string matchNumber
      store.toggleMatchSelection(2)
      expect(store.isMatchSelected(2)).toBe(true)
      expect(store.isMatchSelected('2' as any)).toBe(true)

      store.toggleMatchSelection('2' as any)
      expect(store.isMatchSelected(2)).toBe(false)
    })
  })

  describe('Composite Keys and Multi-Level Isolation', () => {
    it('toggleMatchSelection and isMatchSelected isolate by tournamentLevel', () => {
      const store = useScheduleStore()

      store.toggleMatchSelection(1, 'QUALIFICATION')
      store.toggleMatchSelection(1, 'PLAYOFF')

      expect(store.isMatchSelected(1, 'QUALIFICATION')).toBe(true)
      expect(store.isMatchSelected(1, 'PLAYOFF')).toBe(true)
      expect(store.selectedCount).toBe(2)

      // Toggle off QUALIFICATION_1
      store.toggleMatchSelection(1, 'QUALIFICATION')
      expect(store.isMatchSelected(1, 'QUALIFICATION')).toBe(false)
      expect(store.isMatchSelected(1, 'PLAYOFF')).toBe(true)
      expect(store.selectedCount).toBe(1)
    })

    it('batchAssignSelected isolates playoff and qualification matches on identical match numbers', async () => {
      const store = useScheduleStore()
      store.schedules = [
        { id: 'q1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 111, red2: 112, blue1: 113, blue2: 114 },
        { id: 'p1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'PLAYOFF', red1: 991, red2: 992, blue1: 993, blue2: 994 }
      ]

      store.selectedMatches.clear()
      store.toggleMatchSelection(1, 'PLAYOFF')

      await store.batchAssignSelected('e1', 'red1', 'scout_playoff', 'Playoff Scout', 'PLAYOFF')

      const playoffAssign = store.getStationAssignment(1, 'red1', 'PLAYOFF')
      expect(playoffAssign).toBeDefined()
      expect(playoffAssign?.scoutId).toBe('scout_playoff')
      expect(playoffAssign?.teamNumber).toBe(991)

      const qualAssign = store.getStationAssignment(1, 'red1', 'QUALIFICATION')
      expect(qualAssign).toBeUndefined()
    })

    it('myAssignments correctly associates match schedules across different tournament levels', () => {
      const store = useScheduleStore()
      store.schedules = [
        { id: 'q1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 111, red2: 112, blue1: 113, blue2: 114 },
        { id: 'p1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'PLAYOFF', red1: 991, red2: 992, blue1: 993, blue2: 994 }
      ]

      store.assignments = {
        'QUALIFICATION_1_red1': {
          id: 'a1',
          eventId: 'e1',
          matchNumber: 1,
          tournamentLevel: 'QUALIFICATION',
          station: 'red1',
          teamNumber: 111,
          scoutId: 'scout_multi',
          scoutName: 'Multi Scout'
        },
        'PLAYOFF_1_blue2': {
          id: 'a2',
          eventId: 'e1',
          matchNumber: 1,
          tournamentLevel: 'PLAYOFF',
          station: 'blue2',
          teamNumber: 994,
          scoutId: 'scout_multi',
          scoutName: 'Multi Scout'
        }
      }

      const assigned = store.myAssignments('scout_multi')
      expect(assigned).toHaveLength(2)

      const qualItem = assigned.find((a) => a.assignment.tournamentLevel === 'QUALIFICATION')
      expect(qualItem).toBeDefined()
      expect(qualItem?.schedule?.red1).toBe(111)

      const playoffItem = assigned.find((a) => a.assignment.tournamentLevel === 'PLAYOFF')
      expect(playoffItem).toBeDefined()
      expect(playoffItem?.schedule?.blue2).toBe(994)
    })

    it('myAssignments sorts qualification matches before playoff matches chronologically', () => {
      const store = useScheduleStore()
      store.schedules = [
        { id: 'q1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 111, red2: 112, blue1: 113, blue2: 114 },
        { id: 'q2', eventId: 'e1', matchNumber: 2, tournamentLevel: 'QUALIFICATION', red1: 211, red2: 212, blue1: 213, blue2: 214 },
        { id: 'p1', eventId: 'e1', matchNumber: 1, tournamentLevel: 'PLAYOFF', red1: 991, red2: 992, blue1: 993, blue2: 994 }
      ]

      store.assignments = {
        'QUALIFICATION_1_red1': {
          id: 'a_q1',
          eventId: 'e1',
          matchNumber: 1,
          tournamentLevel: 'QUALIFICATION',
          station: 'red1',
          teamNumber: 111,
          scoutId: 'scout_order',
          scoutName: 'Order Scout'
        },
        'QUALIFICATION_2_red1': {
          id: 'a_q2',
          eventId: 'e1',
          matchNumber: 2,
          tournamentLevel: 'QUALIFICATION',
          station: 'red1',
          teamNumber: 211,
          scoutId: 'scout_order',
          scoutName: 'Order Scout'
        },
        'PLAYOFF_1_red1': {
          id: 'a_p1',
          eventId: 'e1',
          matchNumber: 1,
          tournamentLevel: 'PLAYOFF',
          station: 'red1',
          teamNumber: 991,
          scoutId: 'scout_order',
          scoutName: 'Order Scout'
        }
      }

      const assigned = store.myAssignments('scout_order')
      expect(assigned).toHaveLength(3)
      // Chronological order MUST be: Q1, Q2, then P1 (not Q1, P1, Q2)
      expect(assigned.map(a => `${a.assignment.tournamentLevel}_${a.matchNumber}`)).toEqual([
        'QUALIFICATION_1',
        'QUALIFICATION_2',
        'PLAYOFF_1'
      ])
    })

    it('applyScheduleBatchSync correctly merges multiple batches', () => {
      const store = useScheduleStore()

      store.applyScheduleBatchSync(
        [
          { matchNumber: 1, tournamentLevel: 'QUALIFICATION', red1: 101, red2: 102, blue1: 201, blue2: 202 } as any,
          { matchNumber: 2, tournamentLevel: 'QUALIFICATION', red1: 103, red2: 104, blue1: 203, blue2: 204 } as any
        ],
        [
          { matchNumber: 1, station: 'Red 1', tournamentLevel: 'QUALIFICATION', scoutId: 's1', scoutName: 'Scout 1' } as any
        ],
        0,
        2
      )

      expect(store.schedules).toHaveLength(2)
      expect(Object.keys(store.assignments)).toHaveLength(1)

      store.applyScheduleBatchSync(
        [
          { matchNumber: 3, tournamentLevel: 'QUALIFICATION', red1: 105, red2: 106, blue1: 205, blue2: 206 } as any,
          { matchNumber: 4, tournamentLevel: 'QUALIFICATION', red1: 107, red2: 108, blue1: 207, blue2: 208 } as any
        ],
        [
          { matchNumber: 3, station: 'Blue 2', tournamentLevel: 'QUALIFICATION', scoutId: 's2', scoutName: 'Scout 2' } as any
        ],
        1,
        2
      )

      expect(store.schedules).toHaveLength(4)
      expect(Object.keys(store.assignments)).toHaveLength(2)
    })

    it('migrateEventId migrates currentEventId, schedules, and assignments to real UUID', () => {
      const store = useScheduleStore()
      store.currentEventId = 'evt-K9X2B4'
      store.schedules.push({
        id: 'sched-1',
        eventId: 'evt-K9X2B4',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 27570,
        red2: 12345,
        blue1: 11111,
        blue2: 22222
      })
      store.assignments['1-red1'] = {
        id: 'assign-1',
        eventId: 'evt-K9X2B4',
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        station: 'red1',
        teamNumber: 27570,
        scoutId: 'scout-1',
        scoutName: 'ScoutOne'
      }

      store.migrateEventId('evt-K9X2B4', '550e8400-e29b-41d4-a716-446655440000')

      expect(store.currentEventId).toBe('550e8400-e29b-41d4-a716-446655440000')
      expect(store.schedules[0]?.eventId).toBe('550e8400-e29b-41d4-a716-446655440000')
      expect(store.assignments['1-red1']?.eventId).toBe('550e8400-e29b-41d4-a716-446655440000')
    })

    it('imports multi-series Playoff hybrid matches with 3-team onField filtering, PRACTICE removal, and per-series drag/assignment isolation', async () => {
      const store = useScheduleStore()
      await store.importFromFtcOfficial(
        'evt-playoff',
        [
          {
            matchNum: 1,
            tournamentLevel: 'PRACTICE',
            scores: null,
            teams: [
              { teamNumber: 9001, alliance: 'Red', station: 'Red1', onField: true },
              { teamNumber: 9002, alliance: 'Red', station: 'Red2', onField: true },
              { teamNumber: 9003, alliance: 'Blue', station: 'Blue1', onField: true },
              { teamNumber: 9004, alliance: 'Blue', station: 'Blue2', onField: true }
            ]
          },
          {
            matchNum: 1,
            tournamentLevel: 'PLAYOFF',
            series: 14,
            description: 'Finals 1',
            scores: null,
            teams: [
              { teamNumber: 4444, alliance: 'Blue', station: 'Blue2', onField: true },
              { teamNumber: 27570, alliance: 'Red', station: 'Red3', onField: true },
              { teamNumber: 9999, alliance: 'Red', station: 'Red2', onField: false },
              { teamNumber: 1111, alliance: 'Red', station: 'Red1', onField: true },
              { teamNumber: 3333, alliance: 'Blue', station: 'Blue1', onField: true },
              { teamNumber: 8888, alliance: 'Blue', station: 'Blue3', onField: false }
            ]
          },
          {
            matchNum: 1,
            tournamentLevel: 'SEMIFINAL',
            series: 1,
            description: 'Semifinal 1 Match 1',
            scores: { red: { penaltyPointsCommitted: 0, totalPointsNp: 120 }, blue: { penaltyPointsCommitted: 0, totalPointsNp: 100 } },
            teams: [
              { teamNumber: 101, alliance: 'Red', station: 'Red1', onField: true },
              { teamNumber: 102, alliance: 'Red', station: 'Red2', onField: true },
              { teamNumber: 103, alliance: 'Blue', station: 'Blue1', onField: true },
              { teamNumber: 104, alliance: 'Blue', station: 'Blue2', onField: true }
            ]
          }
        ],
        true
      )

      // PRACTICE excluded; both series=1 and series=14 coexist and sort by series ASC
      expect(store.sortedSchedules).toHaveLength(2)
      const semi = store.sortedSchedules[0]!
      const finals = store.sortedSchedules[1]!
      expect(semi.tournamentLevel).toBe('PLAYOFF')
      expect(semi.series).toBe(1)
      expect(semi.description).toBe('Semifinal 1 Match 1')

      // 3-team alliance skips benched Red2 (#9999, onField: false) and orders Red1 (#1111), Red3 (#27570)
      expect(finals.series).toBe(14)
      expect(finals.red1).toBe(1111)
      expect(finals.red2).toBe(27570)
      expect(finals.blue1).toBe(3333)
      expect(finals.blue2).toBe(4444)
      expect(finals.scoreRedFinal).toBeNull()

      // Per-series station assignment & drag-selection across Playoff series
      await store.assignStation('evt-playoff', 1, 'red1', 's1', 'Scout1', false, 'PLAYOFF', 1)
      await store.assignStation('evt-playoff', 1, 'red1', 's2', 'Scout2', false, 'PLAYOFF', 14)
      expect(store.getStationAssignment(1, 'red1', 'PLAYOFF', 1)?.scoutId).toBe('s1')
      expect(store.getStationAssignment(1, 'red1', 'PLAYOFF', 14)?.scoutId).toBe('s2')

      store.clearSelection()
      store.startDragSelection(1, 'PLAYOFF', 1)
      store.dragSelectMatch(1, 'PLAYOFF', 14)
      store.endDragSelection()
      expect(store.isMatchSelected(1, 'PLAYOFF', 1)).toBe(true)
      expect(store.isMatchSelected(1, 'PLAYOFF', 14)).toBe(true)
    })
  })
})
