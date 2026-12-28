import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useRecordStore } from '../stores/records'
import { useInboxStore } from '../stores/inbox'
import { useUserStore } from '../stores/user'
import { useEventStore } from '../stores/events'
import * as api from '../services/api'
import * as ftcApi from '../services/ftcApi'
import type { ScoutingRecord } from '../types'

const mockIsStaticCloudHost = vi.hoisted(() => vi.fn(() => false))
vi.mock('../services/api', () => ({
  listRecords: vi.fn(),
  saveRecord: vi.fn(),
  syncRecords: vi.fn(),
  markRecordsSynced: vi.fn(),
  isStaticCloudHost: mockIsStaticCloudHost,
  hasLocalHostStorage: () => !mockIsStaticCloudHost(),
  fetchBannedTeams: vi.fn(async () => []),
  banTeam: vi.fn(),
  unbanTeam: vi.fn(),
  fetchEventTags: vi.fn(async () => []),
  addTeamTag: vi.fn(),
  deleteTeamTag: vi.fn()
}))

vi.mock('../services/ftcApi', () => ({
  fetchEventMatches: vi.fn(async () => []),
  fetchEventAdvancement: vi.fn(async () => [])
}))

const createDummyRecord = (
  id: string,
  teamNumber: number,
  autoScore: number,
  teleopScore: number,
  endgameScore: number,
  scoutId = 's1',
  syncStatus = 'PENDING',
  allianceColor = 'none',
  tournamentLevel = 'QUALIFICATION',
  matchNumber = 1
): ScoutingRecord => ({
  id,
  eventId: 'e1',
  scoutId,
  scoutName: 'Scout ' + scoutId,
  matchNumber,
  teamNumber,
  autoScore,
  teleopScore,
  endgameScore,
  totalScore: autoScore + teleopScore + endgameScore,
  notes: '',
  rawData: JSON.stringify({ allianceColor, tournamentLevel }),
  syncStatus: syncStatus as any,
  createdAt: '',
  updatedAt: ''
})

describe('Records Store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('rankings computation with allianceColor and splitting logic', () => {
    const store = useRecordStore()
    store.records = [
      createDummyRecord('r1', 118, 10, 20, 10, 's1', 'PENDING', 'red', 'QUALIFICATION', 1), // total 40
      createDummyRecord('r2', 118, 20, 30, 10, 's2', 'PENDING', 'blue', 'QUALIFICATION', 2), // total 60 (max)
      createDummyRecord('r3', 254, 30, 40, 20, 's1', 'PENDING', 'red', 'QUALIFICATION', 1),  // total 90
      createDummyRecord('r4', 254, 10, 10, 10, 's2', 'PENDING', 'blue', 'QUALIFICATION', 2)  // total 30
    ]
    
    const rankings = store.rankings
    expect(rankings).toHaveLength(2)
    // Sorted by totalScore descending
    expect(rankings[0].teamNumber).toBe(254) // total 120
    expect(rankings[0].maxScore).toBe(90)
    expect(rankings[0].avgAutoScore).toBe(20) // (30+10)/2
    
    expect(rankings[1].teamNumber).toBe(118) // total 100
    expect(rankings[1].maxScore).toBe(60)
    expect(rankings[1].avgAutoScore).toBe(15) // (10+20)/2

    // Check that allianceColor is stored correctly in rawData
    const r1Data = JSON.parse(store.records[0].rawData)
    expect(r1Data.allianceColor).toBe('red')
  })

  it('addRecord on client keeps record as PENDING without fake authoritative sync', async () => {
    const store = useRecordStore()
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)
    
    const rec = createDummyRecord('rnew', 1234, 1, 2, 3)
    const { success } = await store.addRecord(rec)
    expect(success).toBe(true)
    expect(store.records).toHaveLength(1)
    expect(store.records[0].syncStatus).toBe('PENDING')
    expect('hostSeq' in store.records[0]).toBe(false)
  })

  it('addRecord on authoritative host marks record as SYNCED', async () => {
    const { useEventStore } = await import('../stores/events')
    const eventStore = useEventStore()
    vi.spyOn(eventStore, 'isHost', 'get').mockReturnValue(true)
    vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)

    const store = useRecordStore()
    const rec = createDummyRecord('rhost', 27570, 10, 20, 30)
    const { success } = await store.addRecord(rec)
    expect(success).toBe(true)
    expect(store.records.find((r) => r.id === 'rhost')?.syncStatus).toBe('SYNCED')
  })

  it('myRecords filtering', () => {
    const store = useRecordStore()
    store.records = [
      createDummyRecord('r1', 118, 1, 1, 1, 's1'),
      createDummyRecord('r2', 254, 1, 1, 1, 's2')
    ]
    const mine = store.myRecords('s1')
    expect(mine).toHaveLength(1)
    expect(mine[0].scoutId).toBe('s1')
  })

  it('markSynced', async () => {
    const store = useRecordStore()
    store.records = [
      createDummyRecord('r1', 118, 1, 1, 1, 's1', 'PENDING')
    ]
    vi.mocked(api.markRecordsSynced).mockResolvedValue(undefined)
    await store.markSynced(['r1'])
    expect(store.records[0].syncStatus).toBe('SYNCED')
  })

  it('bulkSync applies LWW and returns only modified records', async () => {
    const store = useRecordStore()
    
    // Initial record with version 2
    store.records = [
      { ...createDummyRecord('r1', 118, 10, 10, 10), version: 2, updatedAt: '2026-08-14T10:00:00.000Z' }
    ]

    // Incoming has an older version 1 for r1, and a new record r2 with version 1
    const incoming = [
      { ...createDummyRecord('r1', 118, 5, 5, 5), version: 1, updatedAt: '2026-08-14T09:00:00.000Z' },
      { ...createDummyRecord('r2', 254, 20, 20, 20), version: 1, updatedAt: '2026-08-14T10:00:00.000Z' }
    ]

    const accepted = await store.bulkSync(incoming)
    
    // r1 should be rejected (kept version 2), r2 accepted
    expect(accepted).toHaveLength(1)
    expect(accepted[0].id).toBe('r2')
    expect(store.records.find(r => r.id === 'r1')?.version).toBe(2)
    expect(store.records.find(r => r.id === 'r1')?.totalScore).toBe(30)
  })

  it('bulkSync detects conflicts via pure derived state without mutating existing scout record version', async () => {
    const store = useRecordStore()
    
    // Scout 1 submitted Match 1 Team 9999
    store.records = [
      { ...createDummyRecord('r1', 9999, 10, 10, 10, 'scout1'), version: 1 }
    ]

    // Scout 2 submits Match 1 Team 9999
    const incoming = [
      { ...createDummyRecord('r2', 9999, 15, 15, 15, 'scout2'), version: 1 }
    ]

    const modified = await store.bulkSync(incoming)

    // Both records derive isConflict=true locally without cross-mutating r1.version or re-broadcasting r1
    expect(modified).toHaveLength(1)
    const r1 = store.records.find(r => r.id === 'r1')
    const r2 = store.records.find(r => r.id === 'r2')
    expect(r1?.isConflict).toBe(true)
    expect(r1?.version).toBe(1)
    expect(r2?.isConflict).toBe(true)
    expect(modified.map(m => m.id)).toEqual(['r2'])
  })

  it('bulkSync does NOT trigger conflict between qualification and playoff records for the same match and team', async () => {
    const store = useRecordStore()

    // Scout 1 submits Match 1 Team 9999 for QUALIFICATION
    store.records = [
      { ...createDummyRecord('r_qual', 9999, 10, 10, 10, 'scout1', 'PENDING', 'none', 'QUALIFICATION'), version: 1 }
    ]

    // Scout 2 submits Match 1 Team 9999 for PLAYOFF
    const incoming = [
      { ...createDummyRecord('r_playoff', 9999, 15, 15, 15, 'scout2', 'PENDING', 'none', 'PLAYOFF'), version: 1 }
    ]

    const modified = await store.bulkSync(incoming)

    // Only incoming should be in modified (as accepted record), neither should be flagged as conflict
    const rQual = store.records.find(r => r.id === 'r_qual')
    const rPlayoff = store.records.find(r => r.id === 'r_playoff')
    expect(rQual?.isConflict).toBeFalsy()
    expect(rPlayoff?.isConflict).toBeFalsy()
    expect(rQual?.version).toBe(1)
    expect(rPlayoff?.version).toBe(1)
    expect(modified.map(m => m.id)).toEqual(['r_playoff'])
  })

  it('reassessConflicts isolates conflict resolution by tournamentLevel', async () => {
    const store = useRecordStore()

    // Setup 2 conflicting scouts in QUALIFICATION Match 1 Team 9999
    const q1 = { ...createDummyRecord('q1', 9999, 10, 10, 10, 'scout1', 'PENDING', 'none', 'QUALIFICATION'), isConflict: true, version: 2 }
    const q2 = { ...createDummyRecord('q2', 9999, 12, 12, 12, 'scout2', 'PENDING', 'none', 'QUALIFICATION'), isConflict: true, version: 2 }

    // And 1 non-conflicting scout in PLAYOFF Match 1 Team 9999
    const p1 = { ...createDummyRecord('p1', 9999, 20, 20, 20, 'scout3', 'PENDING', 'none', 'PLAYOFF'), isConflict: false, version: 1 }

    store.records = [q1, q2, p1]

    // Soft delete q2 (resolving qualification conflict)
    await store.deleteRecord('q2')

    // q1 should have its conflict cleared, p1 remains non-conflicted
    expect(store.records.find(r => r.id === 'q1')?.isConflict).toBe(false)
    expect(store.records.find(r => r.id === 'p1')?.isConflict).toBe(false)
  })

  it('handles soft-delete tombstone and excludes from rankings', async () => {
    const store = useRecordStore()
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)

    const rec1 = { ...createDummyRecord('r1', 27570, 50, 50, 50), version: 1 }
    const rec2 = { ...createDummyRecord('r2', 118, 30, 30, 30), version: 1 }
    store.records = [rec1, rec2]

    expect(store.rankings).toHaveLength(2)

    // Soft delete rec1
    const { success } = await store.deleteRecord('r1')
    expect(success).toBe(true)
    expect(store.records.find(r => r.id === 'r1')?.isDeleted).toBe(true)
    expect(store.records.find(r => r.id === 'r1')?.version).toBe(2)

    // Rankings should now only include rec2 (team 118)
    expect(store.rankings).toHaveLength(1)
    expect(store.rankings[0].teamNumber).toBe(118)
  })

  it('purges local expired tombstones older than 14 days', () => {
    const store = useRecordStore()
    const now = Date.now()
    const twentyDaysAgo = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString()
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString()

    store.records = [
      { ...createDummyRecord('active_1', 27570, 10, 10, 10), isDeleted: false, updatedAt: twentyDaysAgo },
      { ...createDummyRecord('recent_del', 27570, 10, 10, 10), isDeleted: true, updatedAt: twoDaysAgo },
      { ...createDummyRecord('old_del', 27570, 10, 10, 10), isDeleted: true, updatedAt: twentyDaysAgo }
    ]

    store.purgeExpiredTombstones()
    expect(store.records.map(r => r.id)).toEqual(['active_1', 'recent_del'])
  })

  it('handles team tag CRUD and state updates', async () => {
    const store = useRecordStore()
    const dummyTag: TeamTagItem = {
      id: 'tag-1',
      eventId: 'e1',
      teamNumber: 27570,
      tag: 'fast_cycle',
      color: 'blue',
      isPreset: false,
      createdBy: 'user1'
    }

    // Apply tag update ADD
    store.applyTagUpdate(dummyTag, 'ADD')
    expect(store.teamTags).toHaveLength(1)
    expect(store.getTagsForTeam(27570)).toEqual([dummyTag])

    // Update existing tag (same eventId, teamNumber, tag) with different color
    const updatedTag: TeamTagItem = { ...dummyTag, color: 'purple' }
    store.applyTagUpdate(updatedTag, 'ADD')
    expect(store.teamTags).toHaveLength(1)
    expect(store.getTagsForTeam(27570)[0].color).toBe('purple')

    // Apply tag update REMOVE
    store.applyTagUpdate(dummyTag, 'REMOVE')
    expect(store.teamTags).toHaveLength(0)
    expect(store.getTagsForTeam(27570)).toEqual([])

    // Case-insensitive ADD and REMOVE
    store.applyTagUpdate({ ...dummyTag, tag: 'fast_cycle' }, 'ADD')
    expect(store.teamTags).toHaveLength(1)
    // REMOVE with mixed case 'Fast_Cycle' should remove 'fast_cycle'
    store.applyTagUpdate({ ...dummyTag, tag: 'Fast_Cycle' }, 'REMOVE')
    expect(store.teamTags).toHaveLength(0)
  })

  it('handles applyTagsFullSync for full event sync', () => {
    const store = useRecordStore()
    const tags: TeamTagItem[] = [
      { id: '1', eventId: 'e1', teamNumber: 27570, tag: 'fast', color: 'blue', isPreset: false },
      { id: '2', eventId: 'e1', teamNumber: 19600, tag: 'defense', color: 'red', isPreset: false }
    ]

    store.applyTagsFullSync(tags)
    expect(store.teamTags).toHaveLength(2)
    expect(store.getTagsForTeam(27570)).toHaveLength(1)
    expect(store.getTagsForTeam(19600)).toHaveLength(1)
  })

  it('isolates tags across different events during applyTagsFullSync and getTagsForTeam', () => {
    const store = useRecordStore()
    store.teamTags = [
      { id: 'tag-prev', eventId: 'event-A', teamNumber: 27570, tag: 'Event-A-Specific', color: 'green', isPreset: false }
    ]

    const newTagsEventB: TeamTagItem[] = [
      { id: 'tag-new', eventId: 'event-B', teamNumber: 27570, tag: 'Event-B-Specific', color: 'blue', isPreset: false }
    ]

    store.applyTagsFullSync(newTagsEventB, 'event-B')
    expect(store.teamTags).toHaveLength(2)

    const tagsA = store.getTagsForTeam(27570, 'event-A')
    expect(tagsA).toHaveLength(1)
    expect(tagsA[0].tag).toBe('Event-A-Specific')

    const tagsB = store.getTagsForTeam(27570, 'event-B')
    expect(tagsB).toHaveLength(1)
    expect(tagsB[0].tag).toBe('Event-B-Specific')
  })

  it('migrates scoutId and scoutName across all historical records upon user rename', () => {
    const store = useRecordStore()
    store.records = [
      createDummyRecord('r1', 27570, 10, 20, 10, 'old_scout_id', 'SYNCED'),
      createDummyRecord('r2', 27570, 15, 25, 10, 'old_scout_id', 'PENDING'),
      createDummyRecord('r3', 19600, 20, 30, 20, 'other_scout_id', 'SYNCED')
    ]

    store.migrateScoutId('old_scout_id', 'new_scout_id_88', 'Alice-88')

    // Records belonging to old_scout_id are updated
    expect(store.records[0]!.scoutId).toBe('new_scout_id_88')
    expect(store.records[0]!.scoutName).toBe('Alice-88')
    expect(store.records[0]!.version).toBe(2)

    expect(store.records[1]!.scoutId).toBe('new_scout_id_88')
    expect(store.records[1]!.scoutName).toBe('Alice-88')
    expect(store.records[1]!.version).toBe(2)

    // Other scout's record remains untouched
    expect(store.records[2]!.scoutId).toBe('other_scout_id')
    expect(store.records[2]!.scoutName).toBe('Scout other_scout_id')

    // myRecords getter works seamlessly with new ID
    const myRecs = store.myRecords('new_scout_id_88')
    expect(myRecs).toHaveLength(2)
    expect(store.myRecords('old_scout_id')).toHaveLength(0)
  })

  it('computes trend correctly without out-of-bounds when broken matches are present', () => {
    const store = useRecordStore()
    // Match 1: 50 points
    const rec1 = { ...createDummyRecord('r1', 27570, 20, 20, 10), matchNumber: 1 }
    // Match 2: isBroken = true (score ignored in trend)
    const rec2 = { ...createDummyRecord('r2', 27570, 0, 0, 0), matchNumber: 2, isBroken: true }
    // Match 3: 100 points (trend should be 'up' compared to 50)
    const rec3 = { ...createDummyRecord('r3', 27570, 40, 40, 20), matchNumber: 3 }

    store.records = [rec1, rec2, rec3]
    const ranking = store.rankings.find(r => r.teamNumber === 27570)
    expect(ranking).toBeDefined()
    expect(ranking!.matchCount).toBe(3)
    expect(ranking!.trend).toBe('up')
  })

  it('filters deleted records in activeRecords and myRecords getters', () => {
    const store = useRecordStore()
    const rec1 = { ...createDummyRecord('r1', 27570, 10, 10, 10, 'scout_1'), isDeleted: false }
    const rec2 = { ...createDummyRecord('r2', 27570, 10, 10, 10, 'scout_1'), isDeleted: true }

    store.records = [rec1, rec2]
    expect(store.records).toHaveLength(2)
    expect(store.activeRecords).toHaveLength(1)
    expect(store.activeRecords[0]!.id).toBe('r1')
    expect(store.myRecords('scout_1')).toHaveLength(1)
    expect(store.myRecords('scout_1')[0]!.id).toBe('r1')
  })

  it('fetchRecords preserves in-memory peer records and newer unpushed local records (guarded 3-way merge)', async () => {
    const store = useRecordStore()
    // Pre-existing in memory / localStorage:
    // 1. Peer signed record received via WebRTC
    const peerStamped = { ...createDummyRecord('r_peer_stamped', 27570, 30, 30, 10, 'peer_scout'), authorPubKey: 'pub_peer', authorSig: 'sig_peer', version: 1 }
    // 2. Local edited record awaiting sync (version 2, PENDING)
    const localEdited = { ...createDummyRecord('r_local_edit', 27570, 40, 40, 20, 's1', 'PENDING'), version: 2 }

    store.records = [peerStamped, localEdited]

    // Backend listRecords only returns older version for local_edit and does NOT have peerStamped yet
    const backendRecords = [
      { ...createDummyRecord('r_local_edit', 27570, 20, 20, 10, 's1', 'SYNCED'), version: 1 },
      { ...createDummyRecord('r_other_backend', 118, 15, 15, 10, 's3', 'SYNCED'), version: 1 }
    ]
    vi.mocked(api.listRecords).mockResolvedValue(backendRecords)

    await store.fetchRecords('e1')

    // Expect all 3 to be present!
    expect(store.records).toHaveLength(3)
    // peerStamped must NOT be wiped!
    const foundPeer = store.records.find(r => r.id === 'r_peer_stamped')
    expect(foundPeer).toBeDefined()
    expect(foundPeer!.authorSig).toBe('sig_peer')

    // localEdited with higher version wins over backend older version!
    const foundLocal = store.records.find(r => r.id === 'r_local_edit')
    expect(foundLocal).toBeDefined()
    expect(foundLocal!.version).toBe(2)
    expect(foundLocal!.totalScore).toBe(100)

    // other backend record is added
    const foundOther = store.records.find(r => r.id === 'r_other_backend')
    expect(foundOther).toBeDefined()
  })

  it('bulkSync on client persists signed peer records (authorPubKey && authorSig) to local DB', async () => {
    const store = useRecordStore()
    const { useUserStore } = await import('../stores/user')
    const userStore = useUserStore()
    userStore.user = { id: 'scout_local', username: 'LocalScout', token: 'fake_jwt' }

    const peerStamped = { ...createDummyRecord('r_stamped_1', 27570, 20, 20, 10, 'peer_scout'), authorPubKey: 'pub_peer', authorSig: 'sig_peer', version: 1 }
    await store.bulkSync([peerStamped])

    expect(api.syncRecords).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 'r_stamped_1', authorPubKey: 'pub_peer', authorSig: 'sig_peer' })
    ]))
  })

  it('currentEventId isolates records across events in rankings, activeRecords, and myRecords', () => {
    const store = useRecordStore()
    const recEvt1 = { ...createDummyRecord('r_evt1', 118, 10, 20, 10, 's1'), eventId: 'event-A' }
    const recEvt2 = { ...createDummyRecord('r_evt2', 254, 30, 30, 30, 's1'), eventId: 'event-B' }
    const recEvt1Deleted = { ...createDummyRecord('r_evt1_del', 118, 50, 50, 50, 's1'), eventId: 'event-A', isDeleted: true }

    store.records = [recEvt1, recEvt2, recEvt1Deleted]

    // When currentEventId is set to event-A
    store.currentEventId = 'event-A'

    // activeRecords only contains non-deleted records for event-A
    expect(store.activeRecords).toHaveLength(1)
    expect(store.activeRecords[0].id).toBe('r_evt1')

    // rankings only contains team 118, not 254
    expect(store.rankings).toHaveLength(1)
    expect(store.rankings[0].teamNumber).toBe(118)

    // myRecords only returns event-A records
    expect(store.myRecords('s1')).toHaveLength(1)
    expect(store.myRecords('s1')[0].id).toBe('r_evt1')

    // Switching currentEventId to event-B
    store.currentEventId = 'event-B'
    expect(store.activeRecords).toHaveLength(1)
    expect(store.activeRecords[0].id).toBe('r_evt2')
    expect(store.rankings[0].teamNumber).toBe(254)
  })

  it('scoutReliability and matchDiscrepancies respect currentEventId isolation', () => {
    const store = useRecordStore()
    store.officialMatches = [
      {
        matchNum: 1,
        scores: {
          red: { penaltyPointsCommitted: 0, totalPointsNp: 100, finalScore: 100 },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: 80, finalScore: 80 }
        },
        teams: [
          { teamNumber: 118, alliance: 'Red' },
          { teamNumber: 222, alliance: 'Red' },
          { teamNumber: 333, alliance: 'Blue' },
          { teamNumber: 444, alliance: 'Blue' }
        ]
      }
    ]

    // rA: scout s1 scouts team 118 with auto=10, teleop=10, endgame=10 -> total 30 (massive discrepancy with 100)
    const rA = { ...createDummyRecord('r_evtA', 118, 10, 10, 10, 's1', 'SYNCED', 'red'), eventId: 'event-A' }
    // rB: scout s2 scouts team 118 with auto=30, teleop=40, endgame=30 -> total 100 (matches official red score)
    const rB = { ...createDummyRecord('r_evtB', 118, 30, 40, 30, 's2', 'SYNCED', 'red'), eventId: 'event-B' }

    store.records = [rA, rB]

    // Set to event-A
    store.currentEventId = 'event-A'
    expect(store.currentRecords).toHaveLength(1)
    expect(store.currentRecords[0].id).toBe('r_evtA')
    expect(store.matchDiscrepancies.length).toBeGreaterThan(0)
    expect(store.matchDiscrepancies[0].red?.scouts.some((s) => s.scoutId === 's1')).toBe(true)
    expect(store.matchDiscrepancies[0].red?.scouts.some((s) => s.scoutId === 's2')).toBe(false)

    // Set to event-B
    store.currentEventId = 'event-B'
    expect(store.currentRecords).toHaveLength(1)
    expect(store.currentRecords[0].id).toBe('r_evtB')
    expect(store.matchDiscrepancies.length).toBeGreaterThan(0)
    expect(store.matchDiscrepancies[0].red?.scouts.some((s) => s.scoutId === 's2')).toBe(true)
    expect(store.matchDiscrepancies[0].red?.scouts.some((s) => s.scoutId === 's1')).toBe(false)
  })

  it('offline addRecord catches API error gracefully and queues PENDING record', async () => {
    const store = useRecordStore()
    vi.mocked(api.saveRecord).mockRejectedValue(new Error('Network Offline'))

    const newRec = createDummyRecord('r_offline_1', 99999, 10, 20, 30, 's1', 'PENDING')
    const result = await store.addRecord(newRec)

    expect(result.success).toBe(true)
    expect(store.records.some((r) => r.id === 'r_offline_1')).toBe(true)
    const saved = store.records.find((r) => r.id === 'r_offline_1')
    expect(saved?.syncStatus).toBe('PENDING')
  })

  it('bulkSync absorbs SYNCED status when incoming has equal version and equal updatedAt', async () => {
    const store = useRecordStore()
    const local = createDummyRecord('r_sync_1', 12345, 10, 20, 30, 's1', 'PENDING')
    local.version = 2
    local.updatedAt = '2026-09-09T10:00:00Z'
    store.records = [local]

    const incoming: ScoutingRecord = {
      ...local,
      syncStatus: 'SYNCED',
      updatedAt: '2026-09-09T10:00:00Z'
    }

    await store.bulkSync([incoming])
    const found = store.records.find((r) => r.id === 'r_sync_1')
    expect(found?.syncStatus).toBe('SYNCED')
  })

  it('addRecord detects local conflicts via pure derived state without pushing other scout records', async () => {
    const store = useRecordStore()
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)

    // Scout 1 record exists locally
    const r1 = { ...createDummyRecord('r_local_1', 9999, 10, 10, 10, 'scout_alice'), matchNumber: 1 }
    await store.addRecord(r1)
    expect(store.records.find(r => r.id === 'r_local_1')?.isConflict).toBeFalsy()

    // Scout 2 adds record for same match and team
    const r2 = { ...createDummyRecord('r_local_2', 9999, 20, 20, 20, 'scout_bob'), matchNumber: 1 }
    const res = await store.addRecord(r2)

    // Both records derive isConflict=true locally, while only the newly written record is returned in recordsToPush
    expect(store.records.find(r => r.id === 'r_local_1')?.isConflict).toBe(true)
    expect(store.records.find(r => r.id === 'r_local_2')?.isConflict).toBe(true)
    expect(res.recordsToPush.map(r => r.id)).toEqual(['r_local_2'])
  })

  it('migrateScoutId migrates scoutId and surfaces self-duplicate conflict until one copy is deleted', async () => {
    const store = useRecordStore()
    const userStore = useUserStore()
    const inboxStore = useInboxStore()
    userStore.$patch({ user: { id: 'alice_main_id', username: 'Alice-Main', token: 'tok-alice' } })

    // Alice-Phone and Alice-Main both scouted Match 1 Team 9999 (flagged as conflict)
    const rPhone = { ...createDummyRecord('r_phone', 9999, 10, 10, 10, 'alice_phone_id'), matchNumber: 1, isConflict: true, version: 2 }
    const rMain = { ...createDummyRecord('r_main', 9999, 12, 12, 12, 'alice_main_id'), matchNumber: 1, isConflict: true, version: 2 }
    store.records = [rPhone, rMain]

    // Execute identity migration: Alice-Phone merged into Alice-Main
    store.migrateScoutId('alice_phone_id', 'alice_main_id', 'Alice-Main')

    // Both active records still coexist for the same match+team, so conflict stays active for manual cleanup
    const recPhoneAfter = store.records.find(r => r.id === 'r_phone')
    const recMainAfter = store.records.find(r => r.id === 'r_main')
    expect(recPhoneAfter?.scoutId).toBe('alice_main_id')
    expect(recPhoneAfter?.isConflict).toBe(true)
    expect(recMainAfter?.isConflict).toBe(true)
    expect(inboxStore.messages.some(m => m.type === 'conflict' && m.conflictMatchNumber === 1 && m.conflictTeamNumber === 9999)).toBe(true)

    // Deleting one duplicate resolves the conflict on the remaining record
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)
    await store.deleteRecord('r_phone')
    expect(store.records.find(r => r.id === 'r_main')?.isConflict).toBe(false)
    expect(store.conflictCoords.size).toBe(0)
  })

  it('migrateEventId migrates currentEventId, records, and tags to real UUID', () => {
    const store = useRecordStore()
    store.currentEventId = 'evt-K9X2B4'
    store.records.push({
      ...createDummyRecord('rec-local-1', 27570, 30, 60, 20, 'scout-1', 'PENDING'),
      eventId: 'evt-K9X2B4'
    })
    store.teamTags.push({
      id: 'tag-1',
      eventId: 'evt-K9X2B4',
      teamNumber: 27570,
      tag: 'Reliable Auto',
      createdAt: new Date().toISOString(),
      createdBy: 'scout-1'
    })

    store.migrateEventId('evt-K9X2B4', '550e8400-e29b-41d4-a716-446655440000')

    expect(store.currentEventId).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(store.records[0]?.eventId).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(store.teamTags[0]?.eventId).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(store.currentRecords).toHaveLength(1)
  })

  it('isolates tags/matches/advancement/bannedTeams across multiple events and preserves cached data on offline reload', async () => {
    const store = useRecordStore()

    vi.mocked(api.listRecords).mockResolvedValue([])
    vi.mocked(ftcApi.fetchEventMatches).mockResolvedValue([
      {
        matchNum: 1,
        tournamentLevel: 'QUALIFICATION',
        scores: {
          red: { penaltyPointsCommitted: 0, totalPointsNp: 90, finalScore: 90 },
          blue: { penaltyPointsCommitted: 0, totalPointsNp: 70, finalScore: 70 }
        },
        teams: [{ teamNumber: 27570, alliance: 'Red' }]
      }
    ])
    vi.mocked(ftcApi.fetchEventAdvancement).mockResolvedValue([
      {
        teamNumber: 27570,
        advancementRank: 1,
        totalAdvancementPoints: 58,
        qualRank: 1,
        qualPoints: 16,
        alliancePoints: 20,
        playoffPoints: 22,
        awardPoints: 0,
        advancementStatus: 'ADVANCING',
        breakdown: { qualPoints: 16, alliancePoints: 20, playoffPoints: 22, awardPoints: 0 }
      }
    ])
    vi.mocked(api.fetchBannedTeams).mockResolvedValue([27570])
    vi.mocked(api.fetchEventTags).mockResolvedValue([
      { id: 't-a-1', eventId: 'evt-A', teamNumber: 27570, tag: 'fast', color: 'green', isPreset: false }
    ])

    await store.fetchRecords('evt-A', 2026, 'CNCMP')
    await store.fetchTags('evt-A')
    expect(store.officialMatches).toHaveLength(1)
    expect(store.officialAdvancement).toHaveLength(1)
    expect(store.bannedTeams).toEqual([27570])
    expect(store.getTagsForTeam(27570, 'evt-A').map((t) => t.tag)).toEqual(['fast'])

    // Switch to evt-B (no FTC config, different banned team & tag): evt-A data must NOT bleed into evt-B,
    // and evt-A tags must NOT be wiped from teamTags!
    vi.mocked(api.fetchBannedTeams).mockResolvedValue([9999])
    vi.mocked(api.fetchEventTags).mockResolvedValue([
      { id: 't-b-1', eventId: 'evt-B', teamNumber: 1111, tag: 'defensive', color: 'blue', isPreset: false }
    ])
    await store.fetchRecords('evt-B')
    await store.fetchTags('evt-B')

    expect(store.officialMatches).toEqual([])
    expect(store.officialAdvancement).toEqual([])
    expect(store.bannedTeams).toEqual([9999])
    expect(store.getTagsForTeam(27570, 'evt-A').map((t) => t.tag)).toEqual(['fast'])
    expect(store.getTagsForTeam(1111, 'evt-B').map((t) => t.tag)).toEqual(['defensive'])

    // Simulate cold offline page reload into evt-A: all network calls reject, yet evt-A's scoped caches MUST survive!
    setActivePinia(createPinia())
    const offlineStore = useRecordStore()
    vi.mocked(api.listRecords).mockRejectedValue(new Error('Offline'))
    vi.mocked(ftcApi.fetchEventMatches).mockRejectedValue(new Error('Offline'))
    vi.mocked(ftcApi.fetchEventAdvancement).mockRejectedValue(new Error('Offline'))
    vi.mocked(api.fetchBannedTeams).mockRejectedValue(new Error('Offline'))

    await offlineStore.fetchRecords('evt-A', 2026, 'CNCMP')
    expect(offlineStore.officialMatches).toHaveLength(1)
    expect(offlineStore.officialAdvancement).toHaveLength(1)
    expect(offlineStore.officialAdvancement[0]?.teamNumber).toBe(27570)
    expect(offlineStore.bannedTeams).toEqual([27570])

    // Verify clearMemoryOnly & clearRecords clean up officialAdvancement and scoped localStorage keys
    offlineStore.clearMemoryOnly()
    expect(offlineStore.officialAdvancement).toEqual([])
    expect(localStorage.getItem('sp27_advancement_evt-A')).not.toBeNull()

    offlineStore.clearRecords()
    expect(localStorage.getItem('scoutingpro_advancement')).toBeNull()
    expect(localStorage.getItem('sp27_advancement_evt-A')).toBeNull()
    expect(localStorage.getItem('sp27_official_matches_evt-A')).toBeNull()
    expect(localStorage.getItem('sp27_banned_teams_evt-A')).toBeNull()
  })

  it('targets conflict Inbox alerts only to involved authors and Host, notifies online second submitter, detects same-scout duplicates, and deduplicates fetchRecords reloads', async () => {
    vi.mocked(api.saveRecord).mockResolvedValue(undefined)

    // 1. Online second submitter (Bob) receives Inbox alert immediately on addRecord()
    const userStore = useUserStore()
    const eventStore = useEventStore()
    const inboxStore = useInboxStore()
    const store = useRecordStore()
    userStore.$patch({ user: { id: 'bob', username: 'Bob', token: 'tok-bob' } })
    eventStore.$patch({
      events: [{ id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }],
      currentEvent: { id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }
    })

    await store.addRecord({ ...createDummyRecord('r_a', 27570, 10, 10, 10, 'alice'), matchNumber: 7 })
    expect(inboxStore.messages).toHaveLength(0)

    await store.addRecord({ ...createDummyRecord('r_b', 27570, 12, 12, 12, 'bob'), matchNumber: 7 })
    expect(inboxStore.messages).toHaveLength(1)
    expect(inboxStore.messages[0]).toMatchObject({
      type: 'conflict',
      conflictMatchNumber: 7,
      conflictTeamNumber: 27570,
      eventId: 'e1'
    })

    // 2. Same payload loaded by bystander scout (charlie) MUST NOT emit conflict alert,
    //    while Host (host_u) DOES receive it (positive control on identical payload).
    const conflictingPayload = [
      { ...createDummyRecord('r_a', 27570, 10, 10, 10, 'alice'), matchNumber: 7, version: 2 },
      { ...createDummyRecord('r_b', 27570, 12, 12, 12, 'bob'), matchNumber: 7, version: 2 }
    ]
    vi.mocked(api.listRecords).mockResolvedValue(conflictingPayload)

    setActivePinia(createPinia())
    const charlieUser = useUserStore()
    const charlieEvent = useEventStore()
    const charlieInbox = useInboxStore()
    const charlieRecords = useRecordStore()
    charlieUser.$patch({ user: { id: 'charlie', username: 'Charlie', token: 'tok-c' } })
    charlieEvent.$patch({
      events: [{ id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }],
      currentEvent: { id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }
    })
    await charlieRecords.fetchRecords('e1')
    expect(charlieRecords.conflictCoords.size).toBe(1) // positive control: conflict state derived
    expect(charlieInbox.messages).toHaveLength(0)

    setActivePinia(createPinia())
    const hostUser = useUserStore()
    const hostEvent = useEventStore()
    const hostInbox = useInboxStore()
    const hostRecords = useRecordStore()
    hostUser.$patch({ user: { id: 'host_u', username: 'Host', token: 'tok-h' } })
    hostEvent.$patch({
      events: [{ id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }],
      currentEvent: { id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }
    })
    await hostRecords.fetchRecords('e1')
    expect(hostInbox.messages).toHaveLength(1)
    expect(hostInbox.messages[0]?.id).toBe('conflict:e1:QUALIFICATION:7:27570:r_a,r_b')

    // Repeated fetchRecords MUST deduplicate deterministically
    await hostRecords.fetchRecords('e1')
    expect(hostInbox.messages).toHaveLength(1)

    // 3. Same-scout duplicate submission sets isConflict=true and uses duplicate_self_detected_body
    await hostRecords.addRecord({ ...createDummyRecord('self_1', 11111, 5, 5, 5, 'host_u'), matchNumber: 9 })
    await hostRecords.addRecord({ ...createDummyRecord('self_2', 11111, 6, 6, 6, 'host_u'), matchNumber: 9 })
    expect(hostRecords.records.find(r => r.id === 'self_1')?.isConflict).toBe(true)
    expect(hostRecords.records.find(r => r.id === 'self_2')?.isConflict).toBe(true)
    const selfAlert = hostInbox.messages.find(m => m.conflictMatchNumber === 9 && m.conflictTeamNumber === 11111)
    expect(selfAlert).toBeDefined()
    expect(selfAlert?.body).not.toBe(hostInbox.messages.find(m => m.conflictMatchNumber === 7)?.body)

    await hostRecords.deleteRecord('self_2')
    expect(hostRecords.records.find(r => r.id === 'self_1')?.isConflict).toBe(false)
  })

  it('drops stale SYNCED localStorage records missing from backend while keeping PENDING, and prevents bystander migrateScoutId re-signing', async () => {
    const staleSynced = {
      ...createDummyRecord('stale_synced_1', 27570, 10, 10, 10, 'alice'),
      syncStatus: 'SYNCED' as const,
      authorPubKey: 'PUB_OLD',
      authorSig: 'SIG_OLD'
    }
    const localPending = {
      ...createDummyRecord('local_pending_1', 16093, 12, 12, 12, 'alice'),
      syncStatus: 'PENDING' as const
    }
    localStorage.setItem('scoutingpro_records', JSON.stringify([staleSynced, localPending]))
    vi.mocked(api.listRecords).mockResolvedValue([
      { ...createDummyRecord('server_new_1', 12527, 8, 8, 8, 'alice'), version: 1 }
    ])

    setActivePinia(createPinia())
    const userStore = useUserStore()
    const eventStore = useEventStore()
    const recStore = useRecordStore()
    userStore.$patch({ user: { id: 'charlie', username: 'Charlie', token: 'tok-c' } })
    eventStore.$patch({
      events: [{ id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }],
      currentEvent: { id: 'e1', name: 'E1', inviteCode: 'E1CODE', hostId: 'host_u' }
    })

    await recStore.fetchRecords('e1')
    expect(recStore.records.some(r => r.id === 'stale_synced_1')).toBe(false)
    expect(recStore.records.some(r => r.id === 'local_pending_1')).toBe(true)
    expect(recStore.records.some(r => r.id === 'server_new_1')).toBe(true)

    // Bystander scout (charlie) running migrateScoutId for alice -> alice_new must clear stale sigs
    // and must NOT re-sign with charlie's key.
    recStore.records.push({
      ...createDummyRecord('mig_1', 11111, 5, 5, 5, 'alice'),
      authorPubKey: 'ALICE_PUB',
      authorSig: 'ALICE_SIG'
    })
    recStore.migrateScoutId('alice', 'alice_new', 'Alice New')
    await Promise.resolve()
    await Promise.resolve()
    const migrated = recStore.records.find(r => r.id === 'mig_1')
    expect(migrated?.scoutId).toBe('alice_new')
    expect(migrated?.authorPubKey).toBeUndefined()
    expect(migrated?.authorSig).toBeUndefined()
  })

  it('preserves createdBy on offline addTag fallback and removeTag CRDT tombstone', async () => {
    vi.mocked(api.addTeamTag).mockRejectedValue(new Error('offline'))
    vi.mocked(api.deleteTeamTag).mockRejectedValue(new Error('offline'))

    const { getOrCreateEventCrdt, resetCrdtRegistryForTesting } = await import('prometheus-sync/crdt')
    const { readTeamTagsFromCrdt, CRDT_TABLES, teamTagRowId } = await import('@/services/scoutingSync')
    await resetCrdtRegistryForTesting()

    setActivePinia(createPinia())
    const userStore = useUserStore()
    const recStore = useRecordStore()
    userStore.$patch({ user: { id: 'scout-alice', username: 'Alice', token: 'tok-a' } })
    const handle = getOrCreateEventCrdt('evt-tag-offline', { enableHttp: false, enableIndexedDb: false })

    const addRes = await recStore.addTag('evt-tag-offline', 27570, 'Fast Cycle', 'blue', false)
    expect(addRes.success).toBe(true)
    expect(addRes.tag?.createdBy).toBe('scout-alice')
    expect(readTeamTagsFromCrdt(handle.store, 'evt-tag-offline')[0]?.createdBy).toBe('scout-alice')

    await recStore.removeTag('evt-tag-offline', 27570, 'Fast Cycle')
    const row = handle.store.getRow(CRDT_TABLES.TEAM_TAGS, teamTagRowId(27570, 'fast cycle'))
    expect(row.active).toBe(false)
    expect(row.createdBy).toBe('scout-alice')
  })

  it('auto-resolves ftcYear/ftcEventCode from eventStore when fetchRecords(eventId) omits FTC args so advancement rankings are not wiped', async () => {
    vi.mocked(api.listRecords).mockResolvedValue([])
    vi.mocked(ftcApi.fetchEventMatches).mockResolvedValue([])
    vi.mocked(ftcApi.fetchEventAdvancement).mockResolvedValue([
      {
        teamNumber: 27570,
        advancementRank: 1,
        totalAdvancementPoints: 0,
        qualRank: 1,
        qualPoints: 0,
        alliancePoints: 0,
        playoffPoints: 0,
        awardPoints: 0,
        advancementStatus: 'ADVANCING',
        advancementSlots: 6,
        advancementSlotsSource: 'SIBLING_API',
        advancesTo: 'CNCMP',
        breakdown: { qualPoints: 0, alliancePoints: 0, playoffPoints: 0, awardPoints: 0 }
      }
    ])

    setActivePinia(createPinia())
    const eventStore = useEventStore()
    const recStore = useRecordStore()
    eventStore.$patch({
      events: [{ id: 'evt-cnguq1', name: '广州1', inviteCode: 'BASPUU8', hostId: 'host_u', ftcYear: 2026, ftcEventCode: 'CNGUQ1' }],
      currentEvent: { id: 'evt-cnguq1', name: '广州1', inviteCode: 'BASPUU8', hostId: 'host_u', ftcYear: 2026, ftcEventCode: 'CNGUQ1' }
    })

    // Simulate TeamDetailView calling fetchRecords(eventId) without passing ftcYear/ftcEventCode
    await recStore.fetchRecords('evt-cnguq1')
    expect(ftcApi.fetchEventAdvancement).toHaveBeenCalledWith(2026, 'CNGUQ1')
    expect(recStore.officialAdvancement).toHaveLength(1)
    expect(recStore.rankings).toHaveLength(1)
    expect(recStore.rankings[0]?.teamNumber).toBe(27570)
    expect(recStore.rankings[0]?.advancementSlots).toBe(6)
    expect(recStore.rankings[0]?.advancementSlotsSource).toBe('SIBLING_API')
  })

  it('reSignEventAuthorRecords only signs records authored by current non-Host user (not teammates unsigned records)', async () => {
    const identityStore = await import('../utils/identityStore')
    const cryptoUtils = await import('prometheus-sync/utils/crypto')
    const ecdh = await cryptoUtils.generateEcdhKeyPair()
    const ecdsa = await cryptoUtils.generateEcdsaKeyPair()
    const localPubKey = await cryptoUtils.exportEcdsaPublicKey(ecdsa.publicKey)
    vi.spyOn(identityStore, 'getOrCreateDeviceIdentity').mockResolvedValue({
      deviceId: 'dev-scout-b',
      keyPair: ecdh,
      publicKeyHex: await cryptoUtils.exportEcdhPublicKey(ecdh.publicKey),
      signingKeyPair: ecdsa,
      signingPubKey: localPubKey,
      createdAt: Date.now()
    })

    const userStore = useUserStore()
    const eventStore = useEventStore()
    const recStore = useRecordStore()
    userStore.$patch({ user: { id: 'scout-b', username: 'Bob', token: 'tok-b' } })
    eventStore.$patch({
      events: [{ id: 'evt-resign', name: 'E', inviteCode: 'RESIGN', hostId: 'host-u' }],
      currentEvent: { id: 'evt-resign', name: 'E', inviteCode: 'RESIGN', hostId: 'host-u' }
    })

    recStore.records = [
      { ...createDummyRecord('rec-own', 27570, 10, 20, 10, 'scout-b'), eventId: 'evt-resign' },
      { ...createDummyRecord('rec-teammate', 118, 15, 25, 10, 'scout-a'), eventId: 'evt-resign' }
    ]

    await recStore.reSignEventAuthorRecords('evt-resign')

    // Precondition control: own record IS signed with localPubKey
    expect(recStore.records.find(r => r.id === 'rec-own')?.authorPubKey).toBe(localPubKey)
    expect(recStore.records.find(r => r.id === 'rec-own')?.authorSig).toBeTruthy()
    // Teammate's unsigned record MUST NOT be signed by non-Host scout-b
    expect(recStore.records.find(r => r.id === 'rec-teammate')?.authorPubKey).toBeUndefined()
    expect(recStore.records.find(r => r.id === 'rec-teammate')?.authorSig).toBeUndefined()
  })

  it('addTag and removeTag propagate HTTP 4xx rejections instead of swallowing them when CRDT handle is active', async () => {
    const { ApiError } = await import('../utils/errorHelper')
    const { getOrCreateEventCrdt, resetCrdtRegistryForTesting } = await import('prometheus-sync/crdt')
    const { readTeamTagsFromCrdt, writeTeamTagToCrdt } = await import('@/services/scoutingSync')
    await resetCrdtRegistryForTesting()

    const userStore = useUserStore()
    const recStore = useRecordStore()
    userStore.$patch({ user: { id: 'scout-b', username: 'Bob', token: 'tok-b' } })
    const handle = getOrCreateEventCrdt('evt-tag-4xx', { enableHttp: false, enableIndexedDb: false })

    // Precondition control: existing tag seeded by scout-a
    const seededTag = {
      id: 'tag-seed',
      eventId: 'evt-tag-4xx',
      teamNumber: 27570,
      tag: 'host_tag',
      color: 'green' as const,
      isPreset: false,
      createdBy: 'scout-a'
    }
    recStore.teamTags = [seededTag]
    writeTeamTagToCrdt(handle.store, seededTag, true)
    expect(recStore.getTagsForTeam(27570, 'evt-tag-4xx')).toHaveLength(1)

    // 1. addTag returns 400 (e.g., max 15 tags) -> must fail and NOT mutate Pinia or CRDT
    vi.mocked(api.addTeamTag).mockRejectedValueOnce(new ApiError(400, '/api/events/evt-tag-4xx/teams/27570/tags', 'POST', 'Maximum 15 tags per team allowed'))
    const addRes = await recStore.addTag('evt-tag-4xx', 27570, 'too_many', 'blue', false)
    expect(addRes.success).toBe(false)
    expect(recStore.getTagsForTeam(27570, 'evt-tag-4xx').some(t => t.tag === 'too_many')).toBe(false)
    expect(readTeamTagsFromCrdt(handle.store, 'evt-tag-4xx').some(t => t.tag === 'too_many')).toBe(false)

    // 2. removeTag returns 403 (non-creator) -> must fail and keep tag active in Pinia and CRDT
    vi.mocked(api.deleteTeamTag).mockRejectedValueOnce(new ApiError(403, '/api/events/evt-tag-4xx/teams/27570/tags/host_tag', 'DELETE', 'Only the tag creator or event host can delete this tag'))
    const remRes = await recStore.removeTag('evt-tag-4xx', 27570, 'host_tag')
    expect(remRes.success).toBe(false)
    expect(recStore.getTagsForTeam(27570, 'evt-tag-4xx').some(t => t.tag === 'host_tag')).toBe(true)
    expect(readTeamTagsFromCrdt(handle.store, 'evt-tag-4xx').some(t => t.tag === 'host_tag')).toBe(true)

    await resetCrdtRegistryForTesting()
  })
})


