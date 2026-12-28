import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEventStore } from '../stores/events'
import { useUserStore } from '../stores/user'
import * as api from '../services/api'

const mockIsStaticCloudHost = vi.hoisted(() => vi.fn(() => false))
vi.mock('../services/api', () => ({
  listEvents: vi.fn(),
  createEvent: vi.fn(),
  checkEventExists: vi.fn().mockResolvedValue({ exists: true }),
  joinEvent: vi.fn(),
  syncExternalEvent: vi.fn(),
  deleteEvent: vi.fn(),
  isStaticCloudHost: mockIsStaticCloudHost,
  hasLocalHostStorage: () => !mockIsStaticCloudHost()
}))

describe('Events Store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'testuser', token: 'token' }
    vi.clearAllMocks()
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('create event', async () => {
    const store = useEventStore()
    vi.mocked(api.createEvent).mockResolvedValue({ id: 'evt-1', inviteCode: 'ABCDEF' })
    
    const evt = await store.create('My Event')
    expect(evt?.id).toBe('evt-1')
    expect(evt?.name).toBe('My Event')
    expect(evt?.hostId).toBe('u1')
    expect(store.events).toHaveLength(1)
    expect(store.currentEvent?.id).toBe('evt-1')
  })

  it('join event', async () => {
    const store = useEventStore()
    vi.mocked(api.joinEvent).mockResolvedValue({ id: 'evt-2', name: 'Joined Event', inviteCode: 'ABCDEF', hostId: 'u2' })
    
    const evt = await store.join('ABCDEF', 'Joined Event')
    expect(evt?.inviteCode).toBe('ABCDEF')
    expect(store.events).toHaveLength(1)
    expect(store.currentEvent?.name).toBe('Joined Event')
  })

  it('updateFtcConfig updates both events list and currentEvent', () => {
    const store = useEventStore()
    const evt = { id: 'evt-1', name: 'My Event', inviteCode: 'ABCDEF', hostId: 'u1' }
    store.events = [evt]
    store.currentEvent = evt

    store.updateFtcConfig('evt-1', 2025, 'CNCMPLB')

    expect(store.currentEvent?.ftcYear).toBe(2025)
    expect(store.currentEvent?.ftcEventCode).toBe('CNCMPLB')
    expect(store.events[0].ftcYear).toBe(2025)
    expect(store.events[0].ftcEventCode).toBe('CNCMPLB')
  })

  it('create and join deduplicate events when event id already exists', async () => {
    const store = useEventStore()
    vi.mocked(api.createEvent).mockResolvedValue({ id: 'evt-1', inviteCode: 'ABCDEF' })
    vi.mocked(api.joinEvent).mockResolvedValue({ id: 'evt-1', name: 'Updated Event', inviteCode: 'ABCDEF', hostId: 'u1' })

    await store.create('Initial Event')
    expect(store.events).toHaveLength(1)

    // Creating again with same ID (or joining same ID) updates instead of pushing duplicate
    await store.create('Initial Event Renamed')
    expect(store.events).toHaveLength(1)
    expect(store.events[0].name).toBe('Initial Event Renamed')

    // Local authoritative hit deduplicates without pushing a duplicate entry
    await store.join('ABCDEF', 'Updated Event')
    expect(store.events).toHaveLength(1)
    expect(store.events[0].id).toBe('evt-1')

    // Backend returning an existing event id under a different inviteCode updates in place
    vi.mocked(api.joinEvent).mockResolvedValueOnce({ id: 'evt-1', name: 'Updated Event', inviteCode: '234567P', hostId: 'u1' })
    await store.join('234567P', 'Updated Event')
    expect(store.events).toHaveLength(1)
    expect(store.events[0].name).toBe('Updated Event')
  })

  it('syncExternal synchronizes external event into events list and currentEvent', async () => {
    const store = useEventStore()
    const externalEvt = { id: 'evt-ext-1', name: 'External Imported Event', inviteCode: 'EXT123', hostId: 'u-remote' }
    vi.mocked(api.syncExternalEvent).mockResolvedValue(externalEvt)

    const synced = await store.syncExternal(externalEvt)
    expect(synced?.id).toBe('evt-ext-1')
    expect(store.events).toHaveLength(1)
    expect(store.currentEvent?.id).toBe('evt-ext-1')
    expect(store.events[0].name).toBe('External Imported Event')

    // Calling again updates existing
    const updated = { ...externalEvt, name: 'External Imported Event Renamed' }
    vi.mocked(api.syncExternalEvent).mockResolvedValue(updated)
    await store.syncExternal(updated)
    expect(store.events).toHaveLength(1)
    expect(store.events[0].name).toBe('External Imported Event Renamed')
  })

  it('syncExternal never mutates the inviteCode of an already-known authoritative event', async () => {
    const store = useEventStore()
    const authoritative = { id: 'uuid-auth-evt-1', name: 'Authoritative', inviteCode: 'KEEP11', hostId: 'u1' }
    store.events = [authoritative]
    vi.mocked(api.syncExternalEvent).mockImplementation(async (e: any) => e)

    // Tampered / stale payload carrying a different inviteCode for the same event id
    await store.syncExternal({ ...authoritative, inviteCode: 'HACK99', name: 'Renamed' })

    expect(api.syncExternalEvent).toHaveBeenCalledTimes(1)
    const sentPayload = vi.mocked(api.syncExternalEvent).mock.calls[0]![0] as any
    expect(sentPayload.inviteCode).toBe('KEEP11')
    expect(sentPayload.name).toBe('Renamed')
    expect(store.events[0]!.inviteCode).toBe('KEEP11')

    // Placeholder (ext_/evt-) stubs may still be promoted using the incoming code
    store.events = [{ id: 'ext_NEW123', name: 'Remote', inviteCode: 'NEW123', hostId: 'external_host' }]
    await store.syncExternal({ id: 'uuid-auth-evt-2', name: 'Real', inviteCode: 'NEW123', hostId: 'u2' })
    const promoted = vi.mocked(api.syncExternalEvent).mock.calls[1]![0] as any
    expect(promoted.inviteCode).toBe('NEW123')
  })

  describe('isHost computation resilience', () => {
    it('correctly identifies desktop creator as host even when rtcService is just created with isHostMode false', async () => {
      const { useConnectionStore } = await import('../stores/connection')
      const photoStorage = await import('../services/photoStorage')
      vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)

      const store = useEventStore()
      const connStore = useConnectionStore()

      store.currentEvent = { id: 'evt-1', name: 'My Event', inviteCode: 'ABCDEF', hostId: 'u1' }

      // Before RTC service: desktop owner is host
      expect(store.isHost).toBe(true)

      // When WebRTC service is created, isHostMode() starts false before host() is called
      connStore.setRtcService({
        isHostMode: () => false
      } as any)

      // MUST STILL be host! Prevents chicken-and-egg deadlock
      expect(store.isHost).toBe(true)
    })

    it('allows mobile owner or active mobile RTC host to act as host, while mobile non-owner remains client', async () => {
      const { useConnectionStore } = await import('../stores/connection')
      const photoStorage = await import('../services/photoStorage')
      vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(false) // Mobile device

      const store = useEventStore()
      const connStore = useConnectionStore()

      // Non-owner mobile client joining someone else's event -> client
      store.currentEvent = { id: 'evt-other', name: 'Other Event', inviteCode: 'OTHER1', hostId: 'u2' }
      expect(store.isHost).toBe(false)

      // Mobile creator owning the event -> host even before rtcService enters host mode
      store.currentEvent = { id: 'evt-1', name: 'My Mobile Event', inviteCode: 'ABCDEF', hostId: 'u1' }
      expect(store.isHost).toBe(true)

      // Mobile peer promoted to active host via WebRTC -> host
      store.currentEvent = { id: 'evt-other', name: 'Promoted Event', inviteCode: 'OTHER1', hostId: 'u2' }
      connStore.setRtcService({
        isHostMode: () => true
      } as any)
      expect(store.isHost).toBe(true)
    })

    it('identifies desktop participant who joined someone else event as client', async () => {
      const { useConnectionStore } = await import('../stores/connection')
      const photoStorage = await import('../services/photoStorage')
      vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)

      const store = useEventStore()
      const connStore = useConnectionStore()

      // Event created by u2 (not u1)
      store.currentEvent = { id: 'evt-2', name: 'Someone Event', inviteCode: 'XYZ123', hostId: 'u2' }

      connStore.setRtcService({
        isHostMode: () => false
      } as any)

      expect(store.isHost).toBe(false)
    })
  })

  describe('Event Deletion, Migration and Cache Reset', () => {
    it('migratePlaceholder replaces placeholder event and cleans up ghost duplicates', () => {
      const store = useEventStore()
      const placeholder = { id: 'evt-SPWNSH', name: 'ScoutingPro 27', inviteCode: 'SPWNSH', hostId: 'remote-host' }
      const authoritative = { id: 'uuid-real-event-1', name: 'FTC Championship', inviteCode: 'SPWNSH', hostId: 'u1' }
      store.events = [placeholder]
      store.currentEvent = placeholder

      store.migratePlaceholder('evt-SPWNSH', authoritative)

      expect(store.events).toHaveLength(1)
      expect(store.events[0].id).toBe('uuid-real-event-1')
      expect(store.events[0].name).toBe('FTC Championship')
      expect(store.currentEvent?.id).toBe('uuid-real-event-1')
    })

    it('migratePlaceholder handles case-insensitive placeholder IDs (e.g. EVT-SPWNSH vs evt-spwnsh)', () => {
      const store = useEventStore()
      const placeholder = { id: 'EVT-SPWNSH', name: 'ScoutingPro 27', inviteCode: 'SPWNSH', hostId: 'remote-host' }
      const authoritative = { id: 'uuid-authoritative-99', name: 'FTC Premier', inviteCode: 'SPWNSH', hostId: 'u1' }
      store.events = [placeholder]
      store.currentEvent = placeholder

      store.migratePlaceholder('evt-spwnsh', authoritative)

      expect(store.events).toHaveLength(1)
      expect(store.events[0].id).toBe('uuid-authoritative-99')
      expect(store.currentEvent?.id).toBe('uuid-authoritative-99')
    })

    it('clearAllLocalCache wipes store events and all event-related localStorage keys while keeping user session', () => {
      const store = useEventStore()
      store.events = [{ id: 'evt-1', name: 'Test', inviteCode: 'TEST', hostId: 'u1' }]
      store.currentEvent = store.events[0]
      localStorage.setItem('scoutingpro-user', JSON.stringify({ id: 'u1', username: 'alice' }))
      localStorage.setItem('scoutingpro_events', JSON.stringify(store.events))
      localStorage.setItem('scoutingpro27_schedule_evt-1', '[]')
      localStorage.setItem('sp27_records_evt-1', '[]')
      localStorage.setItem('sp27_pit_records_evt-1', '[]')

      store.clearAllLocalCache()

      expect(store.events).toHaveLength(0)
      expect(store.currentEvent).toBeNull()
      expect(localStorage.getItem('scoutingpro_events')).toBeNull()
      expect(localStorage.getItem('scoutingpro27_schedule_evt-1')).toBeNull()
      expect(localStorage.getItem('sp27_records_evt-1')).toBeNull()
      expect(localStorage.getItem('sp27_pit_records_evt-1')).toBeNull()
      // User login must NOT be wiped!
      expect(localStorage.getItem('scoutingpro-user')).not.toBeNull()
    })

    it('restoreFromCache sanitizes empty names and drops placeholders when authoritative exists', () => {
      const store = useEventStore()
      const corruptedCache = [
        { id: 'evt-SPWNSH', name: '', inviteCode: 'SPWNSH' }, // ghost empty name
        { id: 'uuid-authoritative', name: 'Authoritative Event', inviteCode: 'SPWNSH' }, // real event
        { id: 'evt-ORPHAN', name: 'scoutingpro27', inviteCode: 'ORPHAN' } // ghost default title
      ]
      localStorage.setItem('scoutingpro_events', JSON.stringify(corruptedCache))

      store.restoreFromCache()

      expect(store.events).toHaveLength(2)
      // Placeholder with inviteCode SPWNSH should be dropped in favor of uuid-authoritative
      const spwnsh = store.events.find(e => e.inviteCode === 'SPWNSH')
      expect(spwnsh?.id).toBe('uuid-authoritative')
      expect(spwnsh?.name).toBe('Authoritative Event')

      // Orphan event with 'scoutingpro27' should be sanitized to 'Event ORPHAN'
      const orphan = store.events.find(e => e.inviteCode === 'ORPHAN')
      expect(orphan?.name).toBe('Event ORPHAN')
    })

    it('deleteEvent removes event from store, clears currentEvent, updates localStorage and calls api.deleteEvent', async () => {
      const store = useEventStore()
      const evt1 = { id: 'evt-del-1', name: 'Event 1', inviteCode: 'DEL1', hostId: 'u1' }
      const evt2 = { id: 'evt-del-2', name: 'Event 2', inviteCode: 'DEL2', hostId: 'u1' }
      store.events = [evt1, evt2]
      store.currentEvent = evt1
      localStorage.setItem('scoutingpro_events', JSON.stringify(store.events))
      localStorage.setItem('scoutingpro_current_event', JSON.stringify(evt1))
      localStorage.setItem('sp27_records_evt-del-1', '[]')
      localStorage.setItem('scoutingpro27_schedule_evt-del-1', '[]')
      localStorage.setItem('sp27_playoff_v1_evt-del-1', JSON.stringify({ bracketSize: 4 }))
      localStorage.setItem('sp27_playoff_v1_evt-del-2', JSON.stringify({ bracketSize: 8 }))

      await store.deleteEvent('evt-del-1')

      expect(store.events).toHaveLength(1)
      expect(store.events[0].id).toBe('evt-del-2')
      expect(store.currentEvent).toBeNull()
      expect(JSON.parse(localStorage.getItem('scoutingpro_events')!)).toHaveLength(1)
      expect(localStorage.getItem('scoutingpro_current_event')).toBeNull()
      expect(localStorage.getItem('sp27_records_evt-del-1')).toBeNull()
      expect(localStorage.getItem('scoutingpro27_schedule_evt-del-1')).toBeNull()
      expect(localStorage.getItem('sp27_playoff_v1_evt-del-1')).toBeNull()
      expect(localStorage.getItem('sp27_playoff_v1_evt-del-2')).not.toBeNull()
      expect(api.deleteEvent).toHaveBeenCalledWith('evt-del-1')
    })

    it('blocks mobile browser/PWA from Standby Host and allows Android App to enter Standby and execute takeoverHost with cooldown', async () => {
      const isMobileModule = await import('@/composables/useIsMobile')
      const photoStorageModule = await import('@/services/photoStorage')
      const { useConnectionStore } = await import('@/stores/connection')

      vi.spyOn(isMobileModule, 'isMobileDevice').mockReturnValue(true)
      vi.spyOn(photoStorageModule, 'isDesktopHost').mockReturnValue(false)
      delete window.__SP27_ANDROID_SHELL__

      const connStore = useConnectionStore()
      const takeoverSpy = vi.fn().mockResolvedValue(undefined)
      connStore.setRtcService({
        isHostMode: () => false,
        takeoverHost: takeoverSpy
      } as any)

      try {
        // 1. Mobile browser / PWA is strictly blocked
        connStore.setStandbyHost(true, { hostSessionId: 'sess-pwa-blocked' })
        expect(connStore.isStandbyHost).toBe(false)
        await connStore.takeoverHost()
        expect(takeoverSpy).not.toHaveBeenCalled()

        // 2. Android native shell is allowed with 3s cooldown
        window.__SP27_ANDROID_SHELL__ = true
        connStore.setStandbyHost(true, { hostSessionId: 'sess-host-9' })
        expect(connStore.isStandbyHost).toBe(true)
        expect(connStore.standbyHostInfo).toEqual({ hostSessionId: 'sess-host-9' })

        await connStore.takeoverHost()
        expect(takeoverSpy).toHaveBeenCalledTimes(1)
        expect(connStore.isStandbyHost).toBe(false)
        expect(connStore.standbyHostInfo).toBeNull()

        // Cooldown prevents double takeover within 3 seconds
        connStore.setStandbyHost(true, { hostSessionId: 'sess-host-10' })
        await connStore.takeoverHost()
        expect(takeoverSpy).toHaveBeenCalledTimes(1)
      } finally {
        delete window.__SP27_ANDROID_SHELL__
      }
    })
  })

  describe('probeRoom & strict join security invariants', () => {
    it('rejects ambiguous chars and bad checksums without calling backend or creating ghost stubs', async () => {
      const store = useEventStore()
      const ambig = await store.probeRoom('AB01IOX')
      expect(ambig.status).toBe('invalid_code')
      expect(ambig.validationReason).toBe('AMBIGUOUS_CHAR')
      expect(ambig.canForceOfflineStub).toBe(false)

      const badSum = await store.probeRoom('ABCDEFK')
      expect(badSum.status).toBe('invalid_code')
      expect(badSum.validationReason).toBe('CHECKSUM_MISMATCH')
      expect(badSum.canForceOfflineStub).toBe(false)

      const joined = await store.join('ABCDEFK')
      expect(joined).toBeNull()
      expect(store.events).toHaveLength(0)
      expect(api.joinEvent).not.toHaveBeenCalled()
    })

    it('never auto-appends a check digit or creates a stub for an unknown legacy 6-char code', async () => {
      const store = useEventStore()
      vi.mocked(api.checkEventExists).mockResolvedValueOnce({ exists: false })

      const res = await store.probeRoom('ZZZZZZ')
      expect(res.status).toBe('legacy_code')
      expect(res.canForceOfflineStub).toBe(false)
      expect(api.checkEventExists).toHaveBeenCalledWith('ZZZZZZ')
      expect(api.joinEvent).not.toHaveBeenCalled()
      expect(await store.confirmJoinProbedRoom(res, { forceOfflineStub: true })).toBeNull()
      expect(store.events).toHaveLength(0)
    })

    it('classifies live_host, beacon_only, pin_mismatch, not_found_online, and offline_unverified accurately', async () => {
      const webrtcMod = await import('prometheus-sync/webrtc')
      const photoStorage = await import('../services/photoStorage')
      vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)
      vi.mocked(api.checkEventExists).mockResolvedValue({ exists: false })
      ;(globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__ = true

      try {
        const store = useEventStore()
        const discSpy = vi.spyOn(webrtcMod, 'discoverRoomWitness')

        // 1. Live host
        discSpy.mockResolvedValueOnce({
          found: true,
          hasLiveHost: true,
          signalingReachable: true,
          beaconOnly: false,
          hostSignatureVerified: true,
          hostKeyFingerprint: 'aaaaaaaaaaaaaaaa',
          hostKeyMatchesPin: true,
          authoritativeEventId: 'uuid-live-1',
          eventName: 'Live Regional',
          hostUserId: 'host-1',
          highestSeenEpoch: 2,
          witnessMaxHlcPts: []
        })
        const liveRes = await store.probeRoom('ABCDEFJ', { expectedHostKeyFingerprint: 'aaaaaaaaaaaaaaaa' })
        expect(liveRes.status).toBe('live_host')
        expect(liveRes.event?.name).toBe('Live Regional')

        // 2. Pin mismatch
        discSpy.mockResolvedValueOnce({
          found: true,
          hasLiveHost: false,
          signalingReachable: true,
          beaconOnly: true,
          hostSignatureVerified: false,
          hostKeyFingerprint: 'bbbbbbbbbbbbbbbb',
          hostKeyMatchesPin: false,
          authoritativeEventId: 'uuid-evil',
          eventName: 'Fake Room',
          hostUserId: 'mallory',
          highestSeenEpoch: 3,
          witnessMaxHlcPts: []
        })
        const pinRes = await store.probeRoom('ABCDEFJ', { expectedHostKeyFingerprint: 'aaaaaaaaaaaaaaaa' })
        expect(pinRes.status).toBe('pin_mismatch')
        expect(pinRes.canForceOfflineStub).toBe(false)

        // 3. Not found online -> blocks default join, allows explicit offline stub opt-in
        discSpy.mockResolvedValueOnce({
          found: false,
          hasLiveHost: false,
          signalingReachable: true,
          beaconOnly: false,
          hostSignatureVerified: false,
          hostKeyMatchesPin: null,
          authoritativeEventId: '',
          eventName: '',
          hostUserId: '',
          highestSeenEpoch: 0,
          witnessMaxHlcPts: []
        })
        const nfRes = await store.probeRoom('ABCDEFJ')
        expect(nfRes.status).toBe('not_found_online')
        expect(nfRes.canForceOfflineStub).toBe(true)

        vi.mocked(api.joinEvent).mockResolvedValueOnce({
          id: 'ext_ABCDEFJ',
          name: 'Remote Event (ABCDEFJ)',
          inviteCode: 'ABCDEFJ',
          hostId: 'external_host'
        })
        const stubEvt = await store.confirmJoinProbedRoom(nfRes, { forceOfflineStub: true })
        expect(stubEvt?.id).toBe('ext_ABCDEFJ')
        expect(api.joinEvent).toHaveBeenLastCalledWith('ABCDEFJ', { allowOfflineStub: true })

        // 4. Offline unverified
        discSpy.mockResolvedValueOnce({
          found: false,
          hasLiveHost: false,
          signalingReachable: false,
          beaconOnly: false,
          hostSignatureVerified: false,
          hostKeyMatchesPin: null,
          authoritativeEventId: '',
          eventName: '',
          hostUserId: '',
          highestSeenEpoch: 0,
          witnessMaxHlcPts: []
        })
        const offRes = await store.probeRoom('234567P')
        expect(offRes.status).toBe('offline_unverified')
        expect(offRes.canForceOfflineStub).toBe(true)
      } finally {
        delete (globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__
      }
    })

    it('migrates sp27_epoch_<legacy6> when authoritative room upgrades to 7-char code without clobbering unrelated rooms', async () => {
      localStorage.setItem(
        'sp27_epoch_ABCDEF',
        JSON.stringify({
          inviteCode: 'ABCDEF',
          authoritativeEventId: 'uuid-up-1',
          eventName: 'Upgraded Room',
          hostUserId: 'u1',
          highestSeenEpoch: 4,
          updatedAt: Date.now()
        })
      )
      localStorage.setItem(
        'sp27_epoch_234567',
        JSON.stringify({
          inviteCode: '234567',
          authoritativeEventId: 'uuid-other-room',
          eventName: 'Other Room',
          hostUserId: 'u2',
          highestSeenEpoch: 7,
          updatedAt: Date.now()
        })
      )

      vi.mocked(api.listEvents).mockResolvedValueOnce([
        { id: 'uuid-up-1', name: 'Upgraded Room', inviteCode: 'ABCDEFJ', hostId: 'u1' },
        { id: 'uuid-diff-evt', name: 'Different Event', inviteCode: '234567P', hostId: 'u1' }
      ])

      const store = useEventStore()
      await store.fetchEvents('u1')

      // Matching authoritativeEventId migrates cleanly and removes stale 6-char witness key
      expect(localStorage.getItem('sp27_epoch_ABCDEF')).toBeNull()
      const migrated = JSON.parse(localStorage.getItem('sp27_epoch_ABCDEFJ') || '{}')
      expect(migrated.inviteCode).toBe('ABCDEFJ')
      expect(migrated.highestSeenEpoch).toBe(4)
      expect(migrated.authoritativeEventId).toBe('uuid-up-1')

      // Unrelated event sharing the 6-char prefix MUST NOT steal another room's witness record
      expect(localStorage.getItem('sp27_epoch_234567')).not.toBeNull()
      expect(localStorage.getItem('sp27_epoch_234567P')).toBeNull()
    })

    it('allows Cloud PWA to join live online v1.3.2 legacy 6-char Host while blocking unfound legacy offline stubs', async () => {
      const webrtcMod = await import('prometheus-sync/webrtc')
      vi.mocked(api.isStaticCloudHost).mockReturnValue(true)
      ;(globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__ = true

      try {
        const store = useEventStore()
        const discSpy = vi.spyOn(webrtcMod, 'discoverRoomWitness')

        // 1. Live v1.3.2 6-char host online -> allowed to join directly
        discSpy.mockResolvedValueOnce({
          found: true,
          hasLiveHost: true,
          signalingReachable: true,
          beaconOnly: false,
          hostSignatureVerified: false,
          hostKeyMatchesPin: null,
          authoritativeEventId: 'uuid-v132-live',
          eventName: 'v1.3.2 Arena',
          hostUserId: 'host-v132',
          highestSeenEpoch: 1,
          witnessMaxHlcPts: []
        })
        const liveLegacy = await store.probeRoom('ABCDEF')
        expect(liveLegacy.status).toBe('live_host')
        expect(liveLegacy.event?.id).toBe('uuid-v132-live')
        expect(liveLegacy.canForceOfflineStub).toBe(false)

        // 2. Beacon-only legacy 6-char room -> allows confirm, forbids offline stub
        discSpy.mockResolvedValueOnce({
          found: true,
          hasLiveHost: false,
          signalingReachable: true,
          beaconOnly: true,
          hostSignatureVerified: false,
          hostKeyMatchesPin: null,
          authoritativeEventId: 'uuid-v132-beacon',
          eventName: 'v1.3.2 Offline Host',
          hostUserId: 'host-v132',
          highestSeenEpoch: 2,
          witnessMaxHlcPts: []
        })
        const beaconLegacy = await store.probeRoom('ABCDEF')
        expect(beaconLegacy.status).toBe('beacon_only')
        expect(beaconLegacy.canForceOfflineStub).toBe(false)

        // 3. Unknown legacy 6-char code online -> stays strictly legacy_code without stub opt-in
        discSpy.mockResolvedValueOnce({
          found: false,
          hasLiveHost: false,
          signalingReachable: true,
          beaconOnly: false,
          hostSignatureVerified: false,
          hostKeyMatchesPin: null,
          authoritativeEventId: '',
          eventName: '',
          hostUserId: '',
          highestSeenEpoch: 0,
          witnessMaxHlcPts: []
        })
        const missingLegacy = await store.probeRoom('ZZZZZZ')
        expect(missingLegacy.status).toBe('legacy_code')
        expect(missingLegacy.canForceOfflineStub).toBe(false)
      } finally {
        vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
        delete (globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__
      }
    })

    it('runs discoverRoomWitness BEFORE backend join on non-static LAN QR with &hp= pin', async () => {
      const webrtcMod = await import('prometheus-sync/webrtc')
      vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
      ;(globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__ = true
      const callOrder: string[] = []

      try {
        const store = useEventStore()
        const discSpy = vi.spyOn(webrtcMod, 'discoverRoomWitness')
        const checkSpy = vi.mocked(api.checkEventExists).mockImplementation(async () => {
          callOrder.push('check')
          return { exists: true }
        })
        const joinSpy = vi.mocked(api.joinEvent).mockImplementation(async () => {
          callOrder.push('join')
          return { id: 'uuid-lan-1', name: 'LAN Arena', inviteCode: 'ABCDEFJ', hostId: 'real-host' }
        })

        // 1. Mismatched pin on LAN :8080 MUST block joinEvent and return pin_mismatch
        discSpy.mockImplementationOnce(async () => {
          callOrder.push('discover-mismatch')
          return {
            found: false,
            hasLiveHost: false,
            signalingReachable: true,
            beaconOnly: false,
            hostSignatureVerified: true,
            hostKeyFingerprint: 'aaaaaaaaaaaaaaaa',
            hostKeyMatchesPin: false,
            authoritativeEventId: '',
            eventName: 'LAN Arena',
            hostUserId: '',
            highestSeenEpoch: 0,
            witnessMaxHlcPts: []
          }
        })
        const mismatch = await store.probeRoom('ABCDEFJ', {
          expectedHostKeyFingerprint: '000000000000dead'
        })
        expect(mismatch.status).toBe('pin_mismatch')
        expect(callOrder).toEqual(['discover-mismatch'])
        expect(joinSpy).not.toHaveBeenCalled()

        // 2. Verified matching pin MUST run discover first, then register via check+join
        callOrder.length = 0
        discSpy.mockImplementationOnce(async () => {
          callOrder.push('discover-ok')
          return {
            found: true,
            hasLiveHost: true,
            signalingReachable: true,
            beaconOnly: false,
            hostSignatureVerified: true,
            hostKeyFingerprint: '1234567890abcdef',
            hostKeyMatchesPin: true,
            authoritativeEventId: 'uuid-lan-1',
            eventName: 'LAN Arena',
            hostUserId: 'real-host',
            highestSeenEpoch: 1,
            witnessMaxHlcPts: []
          }
        })
        const verified = await store.probeRoom('ABCDEFJ', {
          expectedHostKeyFingerprint: '1234567890abcdef'
        })
        expect(verified.status).toBe('live_host')
        expect(verified.event?.id).toBe('uuid-lan-1')
        expect(callOrder).toEqual(['discover-ok', 'check', 'join'])
        expect(checkSpy).toHaveBeenCalledWith('ABCDEFJ')
        expect(joinSpy).toHaveBeenCalledWith('ABCDEFJ')
      } finally {
        vi.mocked(api.isStaticCloudHost).mockReturnValue(false)
        delete (globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__
      }
    })
  })
})
