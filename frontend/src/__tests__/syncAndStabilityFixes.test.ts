import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMergeableStore } from 'tinybase'
import { resetClockRegistryForTesting } from 'prometheus-sync/clock'
import {
  getOrCreateEventCrdt,
  resetCrdtRegistryForTesting,
  type CrdtHttpTransport
} from 'prometheus-sync/crdt'
import { resetSyncHostAdapters } from 'prometheus-sync/sync/adapters'
import {
  CRDT_TABLES,
  hydrateAndBindEventCrdt,
  readPitRecordsFromCrdt,
  readScoutingRecordsFromCrdt,
  sanitizeIncomingCrdtSyncBody,
  setTeamTagActive,
  writeCustomFieldToCrdt,
  writePitRecordToCrdt,
  writeScheduleToCrdt,
  writeScoutingRecordToCrdt,
  writeTeamTagToCrdt
} from '@/services/scoutingSync'
import { installScoutingSyncRuntime } from '@/services/scoutingSync/adapters'
import {
  clearPhotoChunkBuffers,
  handleChannelPhotoMessage
} from '@/services/scoutingSync/photoChannelPlugin'
import * as api from '@/services/api'
import * as mobilePhotoCache from '@/services/mobilePhotoCache'
import { flushOfflinePhotos } from '@/services/photoStorage'
import { useConnectionStore } from '@/stores/connection'
import { useCustomFieldsStore } from '@/stores/customFields'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import { clearBeforeLogoutHooksForTesting } from '@/stores/user'
import type { PitScoutingRecord, ScoutingRecord, TeamTagItem } from '@/types'

vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api')
  return {
    ...actual,
    uploadPitPhoto: vi.fn().mockResolvedValue({ success: true, key: 'k' }),
    deletePitPhoto: vi.fn().mockResolvedValue({ success: true })
  }
})

function makeScoutingRecord(overrides: Partial<ScoutingRecord> = {}): ScoutingRecord {
  return {
    id: 'rec-1',
    eventId: 'evt-1',
    scoutId: 'scout-a',
    scoutName: 'Alice',
    matchNumber: 1,
    teamNumber: 27570,
    autoScore: 20,
    teleopScore: 50,
    endgameScore: 10,
    totalScore: 80,
    notes: 'baseline',
    rawData: '{}',
    syncStatus: 'SYNCED',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    isBroken: false,
    isDeleted: false,
    version: 1,
    ...overrides
  }
}

function makePitRecord(overrides: Partial<PitScoutingRecord> = {}): PitScoutingRecord {
  return {
    id: 'evt-1_pit_27570',
    eventId: 'evt-1',
    teamNumber: 27570,
    scoutId: 'scout-a',
    scoutName: 'Alice',
    robotName: 'Polaris',
    drivetrainType: 'swerve',
    weightLbs: 28,
    odometryType: 'pinpoint',
    ballCompatibility: 'universal',
    launcherType: 'Flywheel',
    flowerMechanism: 'Lift',
    hasColorSensor: true,
    claimedAutoScore: 20,
    claimedTeleopCycles: 6,
    claimedTeleopScore: 60,
    claimedEndgameScore: 15,
    claimedTotalScore: 95,
    photoKeys: [],
    version: 1,
    ...overrides
  }
}

describe('Sync & Data Stability Fixes', () => {
  const originalLocation = window.location

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    clearBeforeLogoutHooksForTesting()
    clearPhotoChunkBuffers()
    vi.clearAllMocks()
  })

  afterEach(async () => {
    Object.defineProperty(window, 'location', { writable: true, value: originalLocation })
    clearPhotoChunkBuffers()
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    resetSyncHostAdapters()
    clearBeforeLogoutHooksForTesting()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('window.__sp27FlushAndDisconnect disconnects RTC, flushes dirty CRDT with keepalive: false, and logs completion marker', async () => {
    installScoutingSyncRuntime()
    const saveCalls: Array<{ keepalive?: boolean; dirtyRows: Record<string, string[]> }> = []
    const transport: CrdtHttpTransport = {
      loadState: vi.fn(async () => ({
        exists: false,
        eventId: 'evt-shutdown',
        hostEpoch: 1,
        snapshotRevision: 0,
        snapshot: null
      })),
      saveState: vi.fn(async (eventId, payload, options) => {
        saveCalls.push({ keepalive: options?.keepalive, dirtyRows: payload.dirtyRows })
        return {
          saved: true,
          eventId,
          hostEpoch: payload.hostEpoch,
          snapshotRevision: payload.snapshotRevision
        }
      })
    }

    const handle = getOrCreateEventCrdt('evt-shutdown', {
      deviceId: 'host-dev',
      transport,
      enableHttp: true,
      enableIndexedDb: false,
      debounceMs: 60_000,
      maxWaitMs: 60_000
    })
    writePitRecordToCrdt(handle.store, makePitRecord({ eventId: 'evt-shutdown', weightLbs: 31 }))

    const rtcDisconnectSpy = vi.fn()
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    ;(window as unknown as Record<string, unknown>).__rtcDisconnect = rtcDisconnectSpy

    const hook = (window as unknown as Record<string, (() => Promise<void>) | undefined>).__sp27FlushAndDisconnect
    expect(hook).toBeTypeOf('function')
    await hook!()

    expect(rtcDisconnectSpy).toHaveBeenCalledTimes(1)
    expect(saveCalls).toHaveLength(1)
    expect(saveCalls[0]?.keepalive).toBe(false)
    expect(saveCalls[0]?.dirtyRows[CRDT_TABLES.PIT_RECORDS]).toEqual(['27570'])
    expect(infoSpy).toHaveBeenCalledWith('[SP27_SHUTDOWN_FLUSH_DONE]')
  })

  it('reconciles higher-version relational records and pit rows when H2 snapshot exists without resurrecting tombstones', async () => {
    const pitStore = usePitScoutStore()
    const scheduleStore = useScheduleStore()
    const customFieldsStore = useCustomFieldsStore()
    const recordStore = useRecordStore()

    const h2Origin = createMergeableStore('srv-origin', () => 1_760_000_000_000, 300)
    // Existing CRDT scouting record at v1, deleted tombstone record at v3, pit record at v1, and deleted tag
    writeScoutingRecordToCrdt(h2Origin, makeScoutingRecord({ id: 'rec-upgraded', notes: 'old v1', version: 1 }))
    writeScoutingRecordToCrdt(h2Origin, makeScoutingRecord({ id: 'rec-tomb', notes: 'deleted v3', version: 3, isDeleted: true }))
    writePitRecordToCrdt(h2Origin, makePitRecord({ teamNumber: 27570, weightLbs: 25, version: 1 }))
    const staleTag: TeamTagItem = {
      id: 'tag-del',
      eventId: 'evt-1',
      teamNumber: 27570,
      tag: 'removed_tag',
      color: 'red',
      isPreset: false
    }
    setTeamTagActive(h2Origin, 'evt-1', staleTag, false)

    // Pinia holds newer v2 relational row, stale v2 copy of deleted rec-tomb (must NOT resurrect),
    // newer pit v4, and stale deleted tag (must NOT resurrect)
    recordStore.records = [
      makeScoutingRecord({ id: 'rec-upgraded', notes: 'new v2', scoutName: 'RenamedAlice', version: 2 }),
      makeScoutingRecord({ id: 'rec-tomb', notes: 'stale v2', version: 2, isDeleted: false })
    ]
    recordStore.teamTags = [staleTag]
    pitStore.records = [
      makePitRecord({ teamNumber: 27570, weightLbs: 34.5, version: 4, photoKeys: ['p_v4'] })
    ]

    const transport: CrdtHttpTransport = {
      loadState: vi.fn(async () => ({
        exists: true,
        eventId: 'evt-1',
        hostEpoch: 1,
        snapshotRevision: 2,
        snapshot: h2Origin.getMergeableContent()
      })),
      saveState: vi.fn(async (eventId, payload) => ({
        saved: true,
        eventId,
        hostEpoch: payload.hostEpoch,
        snapshotRevision: payload.snapshotRevision
      }))
    }

    const session = await hydrateAndBindEventCrdt({
      eventId: 'evt-1',
      deviceId: 'host-dev',
      userId: 'scout-a',
      eventHostId: 'scout-a',
      isDesktopHost: true,
      enableHttp: true,
      enableIndexedDb: false,
      transport,
      stores: { pitStore, scheduleStore, customFieldsStore, recordStore }
    })

    const recs = readScoutingRecordsFromCrdt(session.handle.store, 'evt-1')
    const upgraded = recs.find((r) => r.id === 'rec-upgraded')
    const tomb = recs.find((r) => r.id === 'rec-tomb')
    expect(upgraded?.notes).toBe('new v2')
    expect(upgraded?.scoutName).toBe('RenamedAlice')
    expect(upgraded?.version).toBe(2)
    expect(tomb?.isDeleted).toBe(true)
    expect(tomb?.version).toBe(3)

    const pits = readPitRecordsFromCrdt(session.handle.store, 'evt-1')
    expect(pits.find((p) => p.teamNumber === 27570)?.weightLbs).toBe(34.5)
    expect(pits.find((p) => p.teamNumber === 27570)?.photoKeys).toContain('p_v4')
    expect(recordStore.getTagsForTeam(27570, 'evt-1')).toEqual([])

    session.unbind()
  })

  it('sanitizeIncomingCrdtSyncBody blocks non-Host config table tampering, unauthorized deletes, and cross-event rows while allowing collaborative edits', async () => {
    const hostStore = createMergeableStore('host', () => 1_760_000_000_000, 300)
    writePitRecordToCrdt(hostStore, makePitRecord({ eventId: 'evt-1', teamNumber: 27570, scoutId: 'host-alice', weightLbs: 28 }))
    writeTeamTagToCrdt(
      hostStore,
      { id: 't-host', eventId: 'evt-1', teamNumber: 27570, tag: 'host_tag', color: 'blue', isPreset: false, createdBy: 'host-alice' },
      true
    )

    const peerStore = createMergeableStore('bob-peer', () => 1_760_000_005_000, 300)
    // Legitimate collaborative edits by Bob: update team 11111 pit & add own tag
    writePitRecordToCrdt(peerStore, makePitRecord({ eventId: 'evt-1', teamNumber: 11111, scoutId: 'bob', weightLbs: 30 }))
    writeTeamTagToCrdt(
      peerStore,
      { id: 't-bob', eventId: 'evt-1', teamNumber: 27570, tag: 'bob_tag', color: 'green', isPreset: false, createdBy: 'bob' },
      true
    )
    // Unauthorized mutations by Bob:
    writeCustomFieldToCrdt(peerStore, {
      id: 'cf-rogue',
      eventId: 'evt-1',
      target: 'MATCH',
      phase: 'overall',
      name: 'Rogue',
      fieldKey: 'rogue',
      fieldType: 'number',
      required: false,
      orderSeq: 1,
      isActive: true
    })
    writeScheduleToCrdt(peerStore, {
      id: 'sched-rogue',
      eventId: 'evt-1',
      matchNumber: 99,
      tournamentLevel: 'QUALIFICATION',
      red1: 1,
      red2: 2,
      blue1: 3,
      blue2: 4
    })
    writePitRecordToCrdt(peerStore, makePitRecord({ eventId: 'evt-1', teamNumber: 27570, scoutId: 'host-alice', isDeleted: true }))
    writePitRecordToCrdt(peerStore, makePitRecord({ eventId: 'foreign-evt', teamNumber: 9999, scoutId: 'bob' }))
    writeTeamTagToCrdt(
      peerStore,
      { id: 't-host', eventId: 'evt-1', teamNumber: 27570, tag: 'host_tag', color: 'blue', isPreset: false, createdBy: 'host-alice' },
      false
    )

    const res = await sanitizeIncomingCrdtSyncBody({
      store: hostStore,
      eventId: 'evt-1',
      eventHostId: 'host-alice',
      isHostMode: true,
      senderPeerId: 'peer-bob',
      boundSenderUserId: 'bob',
      localDeviceId: 'host',
      message: 3,
      body: peerStore.getMergeableContent()
    })

    const sanitizedTables = ((res.msgBody as unknown[])[0] as unknown[])[0] as Record<string, unknown[]>
    // Positive controls: Bob's legitimate pit record and own tag survive
    expect(Object.keys((sanitizedTables[CRDT_TABLES.PIT_RECORDS]?.[0] as Record<string, unknown>) || {})).toEqual(['11111'])
    expect(Object.keys((sanitizedTables[CRDT_TABLES.TEAM_TAGS]?.[0] as Record<string, unknown>) || {})).toEqual(['27570::bob_tag'])
    // Negative assertions: rogue tables/rows stripped
    expect(sanitizedTables[CRDT_TABLES.CUSTOM_FIELDS]).toBeUndefined()
    expect(sanitizedTables[CRDT_TABLES.SCHEDULES]).toBeUndefined()
    expect(res.rejectedTableMutations?.map((m) => m.reason)).toEqual(
      expect.arrayContaining(['host_only_table', 'cross_event_row', 'unauthorized_pit_delete', 'unauthorized_tag_mutation'])
    )
  })

  it('photoChannelPlugin binds uploads to authoritative eventId and isolates >16 concurrent transfers per senderId', async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined)
    const ctx = {
      isHostMode: () => true,
      currentInviteCode: () => 'ROOM77',
      getCurrentEventId: () => 'evt-auth-77',
      sendMessage,
      callbacks: {}
    }

    // Cross-event PIT_PHOTO_UPLOAD attempt is forced into evt-auth-77
    await handleChannelPhotoMessage(
      ctx,
      { type: 'PIT_PHOTO_UPLOAD', eventId: 'evt-victim-99', key: 'k-cross', dataUrl: 'data:image/webp;base64,AA==' },
      'peer-a'
    )
    expect(api.uploadPitPhoto).toHaveBeenCalledWith('evt-auth-77', 'k-cross', 'data:image/webp;base64,AA==')
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'evt-auth-77', key: 'k-cross', success: true }), 'peer-a')

    // 20 concurrent chunked transfers with colliding transferId across two senders must all assemble cleanly
    vi.mocked(api.uploadPitPhoto).mockClear()
    for (let i = 0; i < 20; i++) {
      const sender = i % 2 === 0 ? 'sender-A' : 'sender-B'
      const tid = `shared-${Math.floor(i / 2)}`
      await handleChannelPhotoMessage(
        ctx,
        { type: 'PIT_PHOTO_CHUNK', transferId: tid, eventId: 'evt-other', key: `k-${i}`, chunkIndex: 0, totalChunks: 2, chunkData: `p0-${i}-` },
        sender
      )
    }
    for (let i = 0; i < 20; i++) {
      const sender = i % 2 === 0 ? 'sender-A' : 'sender-B'
      const tid = `shared-${Math.floor(i / 2)}`
      await handleChannelPhotoMessage(
        ctx,
        { type: 'PIT_PHOTO_CHUNK', transferId: tid, eventId: 'evt-other', key: `k-${i}`, chunkIndex: 1, totalChunks: 2, chunkData: `p1-${i}` },
        sender
      )
    }
    expect(api.uploadPitPhoto).toHaveBeenCalledTimes(20)
    expect(api.uploadPitPhoto).toHaveBeenCalledWith('evt-auth-77', 'k-0', 'p0-0-p1-0')
    expect(api.uploadPitPhoto).toHaveBeenCalledWith('evt-auth-77', 'k-19', 'p0-19-p1-19')
  })

  it('flushOfflinePhotos short-circuits unreachable LAN HTTP after first timeout/network error and switches to WebRTC chunks', async () => {
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...originalLocation, hostname: '192.168.137.1' }
    })

    const sendRtc = vi.fn().mockResolvedValue(undefined)
    const connStore = useConnectionStore()
    connStore.setStatus('connected')
    connStore.setRtcService({
      sendMessage: sendRtc,
      disconnect: vi.fn(),
      isUsingMqttFallbackOnly: () => false
    } as never)

    vi.spyOn(mobilePhotoCache, 'getPendingMobilePhotos').mockResolvedValue([
      { key: 'p1', eventId: 'evt-cell', dataUrl: 'data:image/webp;base64,ONE', syncStatus: 'PENDING', createdAt: 1 },
      { key: 'p2', eventId: 'evt-cell', dataUrl: 'data:image/webp;base64,TWO', syncStatus: 'PENDING', createdAt: 2 },
      { key: 'p3', eventId: 'evt-cell', dataUrl: 'data:image/webp;base64,THREE', syncStatus: 'PENDING', createdAt: 3 }
    ])
    const timeoutErr = Object.assign(new Error('Request timeout'), { name: 'LocalApiTimeoutError' })
    vi.mocked(api.uploadPitPhoto).mockRejectedValue(timeoutErr)

    const count = await flushOfflinePhotos('evt-cell')
    expect(count).toBe(3)
    // Only the FIRST photo tried HTTP; photos 2 and 3 bypassed unreachable LAN HTTP directly
    expect(api.uploadPitPhoto).toHaveBeenCalledTimes(1)
    expect(sendRtc).toHaveBeenCalledTimes(3)
  })
})
