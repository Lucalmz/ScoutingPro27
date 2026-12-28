import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import {
  generateInviteCodeV2,
  validateInviteCode,
  INVITE_CODE_LENGTH
} from '@/utils/inviteCode'
import * as api from '@/services/api'
import * as photoStorage from '@/services/photoStorage'
import * as mobileCache from '@/services/mobilePhotoCache'
import * as isMobileComposable from '@/composables/useIsMobile'
import { createScoutingSyncHostAdapters } from '@/services/scoutingSync/adapters'
import { resolveIsHostForEvent } from '@/components/ai/turboAgent'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useConnectionStore } from '@/stores/connection'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useScheduleStore } from '@/stores/schedule'
import type { ScoutingEvent, ScoutingRecord, PitScoutingRecord } from '@/types'

describe('Mobile-as-Host end-to-end adaptation', () => {
  const origAndroidShell = window.__SP27_ANDROID_SHELL__

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
    // Simulate unpaired Android Shell (no local Java/H2 backend, mobile layout active)
    window.__SP27_ANDROID_SHELL__ = true
  })

  afterEach(() => {
    if (origAndroidShell !== undefined) window.__SP27_ANDROID_SHELL__ = origAndroidShell
    else delete window.__SP27_ANDROID_SHELL__
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('generateInviteCodeV2 always yields valid 7-char Luhn mod 32 codes with no ambiguous chars', () => {
    for (let i = 0; i < 40; i++) {
      const code = generateInviteCodeV2()
      expect(code).toHaveLength(INVITE_CODE_LENGTH)
      expect(code).not.toMatch(/[01IO]/)
      expect(validateInviteCode(code).status).toBe('VALID_V2')
    }
  })

  it('creates an authoritative UUID + V2 invite code event on unpaired Android Shell and marks creator as Host', async () => {
    expect(api.isStaticCloudHost()).toBe(true)
    expect(photoStorage.isDesktopHost()).toBe(false)
    expect(isMobileComposable.isMobileDevice()).toBe(true)

    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-phone-host', username: 'PhoneHost', token: 'pwa-tok' } })
    const eventStore = useEventStore()

    const evt = await eventStore.create('Mobile Championship')
    expect(evt).not.toBeNull()
    expect(evt!.id).not.toMatch(/^evt-/i)
    expect(evt!.id).not.toMatch(/^ext_/i)
    expect(evt!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    expect(validateInviteCode(evt!.inviteCode).status).toBe('VALID_V2')
    expect(eventStore.isHost).toBe(true)

    // Persisted immediately into localStorage without waiting for debounce
    const storedEvents = JSON.parse(localStorage.getItem('scoutingpro_events') || '[]')
    expect(storedEvents.some((e: ScoutingEvent) => e.id === evt!.id)).toBe(true)

    // probeRoom returns local_hit even when &hp= pin is supplied by the owning Mobile Host
    const probe = await eventStore.probeRoom(evt!.inviteCode, {
      expectedHostKeyFingerprint: '0123456789abcdef'
    })
    expect(probe.status).toBe('local_hit')
    expect(probe.event?.id).toBe(evt!.id)
  })

  it('unlocks prometheus-sync Host adapter gate while keeping useIsMobile true and skipping HTTP persistSyncedRecords', async () => {
    const adapters = createScoutingSyncHostAdapters()
    expect(adapters.platform?.isMobileDevice?.()).toBe(false)
    expect(isMobileComposable.isMobileDevice()).toBe(true)

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(adapters.records?.persistSyncedRecords?.([])).resolves.toBeUndefined()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('unlocks turboAgent Host tools for Mobile Host owner and denies Mobile Scout non-owner', () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-phone-host', username: 'PhoneHost', token: 'pwa-tok' } })
    const eventStore = useEventStore()
    const owned: ScoutingEvent = { id: 'evt-owned-mob', name: 'Owned', inviteCode: 'ABCDEFJ', hostId: 'u-phone-host' }
    const other: ScoutingEvent = { id: 'evt-other-mob', name: 'Other', inviteCode: 'WXYZ234', hostId: 'u-someone-else' }
    eventStore.$patch({ events: [owned, other], currentEvent: owned })

    expect(resolveIsHostForEvent(owned.id, 'u-phone-host')).toBe(true)
    expect(resolveIsHostForEvent(other.id, 'u-phone-host')).toBe(false)
  })

  it('persists Mobile Host records, pit records, custom fields, schedule and photos locally without static-host failures', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-phone-host', username: 'PhoneHost', token: 'pwa-tok' } })
    const eventStore = useEventStore()
    const evt = (await eventStore.create('Field Host Test'))!
    const connStore = useConnectionStore()
    connStore.setStandbyHost(false)

    // 1. Scouting record add & soft-delete mark SYNCED immediately as authoritative Mobile Host
    const recordStore = useRecordStore()
    const rec: ScoutingRecord = {
      id: 'rec-mob-1',
      eventId: evt.id,
      scoutId: userStore.userId,
      scoutName: userStore.username,
      matchNumber: 1,
      teamNumber: 27570,
      autoScore: 12,
      teleopScore: 30,
      endgameScore: 10,
      totalScore: 52,
      notes: 'Clean cycle',
      rawData: '{}',
      syncStatus: 'PENDING',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isBroken: false,
      version: 1
    }
    const addRes = await recordStore.addRecord(rec)
    expect(addRes.success).toBe(true)
    expect(recordStore.records.find((r) => r.id === 'rec-mob-1')?.syncStatus).toBe('SYNCED')

    const delRes = await recordStore.deleteRecord('rec-mob-1')
    expect(delRes.success).toBe(true)
    expect(recordStore.records.find((r) => r.id === 'rec-mob-1')?.isDeleted).toBe(true)
    expect(recordStore.records.find((r) => r.id === 'rec-mob-1')?.syncStatus).toBe('SYNCED')

    // 2. Pit scouting record marks SYNCED as authoritative Mobile Host & flushPendingPitRecords returns cleanly
    const pitStore = usePitScoutStore()
    pitStore.currentEventId = evt.id
    const pitRec: PitScoutingRecord = {
      id: `${evt.id}_pit_27570`,
      eventId: evt.id,
      teamNumber: 27570,
      scoutId: userStore.userId,
      scoutName: userStore.username,
      robotName: 'BearBot',
      drivetrainType: 'mecanum',
      weightLbs: 38,
      ballCompatibility: 'universal',
      launcherType: 'Flywheel',
      flowerMechanism: 'Arm',
      hasColorSensor: true,
      hasDescoreMech: false,
      hasApriltagVision: true,
      odometryType: 'two_wheel',
      claimedAutoStrategy: 'High',
      claimedAutoScore: 16,
      claimedTeleopCycles: 8,
      claimedTeleopScore: 32,
      claimedTeleopPark: true,
      claimedFlowerNectars: 2,
      claimedFlowerBottomBonus: 1,
      claimedFlowerPollens: 1,
      claimedGardenBalls: 2,
      claimedEndgameScore: 14,
      claimedTotalScore: 62,
      photoKeys: [],
      version: 1,
      isDeleted: false
    }
    await pitStore.saveRecord(pitRec)
    expect(pitStore.records.find((p) => p.teamNumber === 27570)?.syncStatus).toBe('SYNCED')

    // Also verify soft-delete & flushPendingPitRecords for Mobile Host
    pitStore.records[0]!.syncStatus = 'PENDING'
    await pitStore.flushPendingPitRecords(evt.id)
    expect(pitStore.records.find((p) => p.teamNumber === 27570)?.syncStatus).toBe('SYNCED')
    await pitStore.softDeleteRecord(evt.id, 27570)
    expect(pitStore.records.find((p) => p.teamNumber === 27570)?.isDeleted).toBe(true)
    expect(pitStore.records.find((p) => p.teamNumber === 27570)?.syncStatus).toBe('SYNCED')

    // 3. Custom fields CRUD works on static host and fetchFields preserves local fields
    const cfStore = useCustomFieldsStore()
    const created = await cfStore.createField(evt.id, {
      target: 'MATCH',
      phase: 'auto',
      name: 'Hang Speed',
      fieldKey: 'hang_speed',
      fieldType: 'number',
      isActive: true
    })
    expect(created.id).toBeTruthy()
    expect(created.name).toBe('Hang Speed')
    const fetched = await cfStore.fetchFields(evt.id)
    expect(fetched).toHaveLength(1)
    expect(fetched[0]?.fieldKey).toBe('hang_speed')

    const updated = await cfStore.updateField(evt.id, created.id, { ...created, name: 'Climb Speed' })
    expect(updated.name).toBe('Climb Speed')
    await cfStore.deleteField(evt.id, created.id)
    expect(cfStore.getFields(evt.id)).toHaveLength(0)

    // 4. Schedule import / assign / loadSchedule preserves local schedules on static host
    const scheduleStore = useScheduleStore()
    const imp = await scheduleStore.importSchedules(evt.id, [
      {
        id: `${evt.id}_M1`,
        eventId: evt.id,
        matchNumber: 1,
        tournamentLevel: 'QUALIFICATION',
        red1: 27570,
        red2: 1001,
        blue1: 2002,
        blue2: 3003,
        scoreRedFinal: null,
        scoreBlueFinal: null
      }
    ])
    expect(imp.success).toBe(true)
    expect(imp.count).toBe(1)
    await scheduleStore.assignStation(evt.id, 1, 'red1', userStore.userId, userStore.username, false)
    await scheduleStore.loadSchedule(evt.id)
    expect(scheduleStore.schedules).toHaveLength(1)
    expect(scheduleStore.getStationAssignment(1, 'red1')?.scoutId).toBe(userStore.userId)

    // 5. Active Mobile Host photo save stores SYNCED directly in mobilePhotoCache without HTTP upload
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await photoStorage.savePhoto('pit_host_photo_1', 'data:image/webp;base64,HOSTIMG', evt.id)
    expect(await mobileCache.getMobileCachedPhoto('pit_host_photo_1')).toBe('data:image/webp;base64,HOSTIMG')
    expect((await mobileCache.getPendingMobilePhotos(evt.id)).some((p) => p.key === 'pit_host_photo_1')).toBe(false)
    expect(await photoStorage.getPhotoUrl('pit_host_photo_1', evt.id)).toBe('data:image/webp;base64,HOSTIMG')
    expect(await photoStorage.flushOfflinePhotos(evt.id)).toBe(0)
    await photoStorage.deletePhoto('pit_host_photo_1', evt.id)
    expect(await mobileCache.getMobileCachedPhoto('pit_host_photo_1')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('useScoutingSyncBindings starts WebRTC in host() mode on Mobile Host without calling syncExternalEvent', async () => {
    const { useScoutingSyncBindings } = await import('@/services/scoutingSync/useScoutingSyncBindings')
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-phone-host', username: 'PhoneHost', token: 'pwa-tok' } })
    const eventStore = useEventStore()
    const evt = (await eventStore.create('Mobile Host Room'))!

    const hostFn = vi.fn().mockResolvedValue(undefined)
    const joinFn = vi.fn().mockResolvedValue(undefined)
    const syncExternalSpy = vi.spyOn(api, 'syncExternalEvent')

    const { useConnectionStore } = await import('@/stores/connection')
    const connStore = useConnectionStore()
    const fakeRtc: any = {
      host: hostFn,
      join: joinFn,
      disconnect: vi.fn(),
      updateCallbacks: vi.fn(),
      setEventMetadata: vi.fn(),
      isHostMode: () => false,
      isStandbyHost: () => false,
      getHostEpoch: () => 1
    }
    const webrtcMod = await import('prometheus-sync/webrtc')
    const factorySpy = vi.spyOn(webrtcMod, 'createWebRtcService').mockReturnValue(fakeRtc)

    const router = {
      replace: vi.fn().mockResolvedValue(undefined),
      currentRoute: ref({ params: { eventId: evt.id }, query: {} })
    }

    const bridge = useScoutingSyncBindings({
      eventId: ref(evt.id),
      event: ref(evt),
      router: router as any,
      t: (k: string) => k
    })

    await bridge.setupWebRTC()
    expect(factorySpy).toHaveBeenCalledTimes(1)
    expect(hostFn).toHaveBeenCalledWith(evt.inviteCode, evt, 'PhoneHost', 'u-phone-host')
    expect(joinFn).not.toHaveBeenCalled()
    expect(syncExternalSpy).not.toHaveBeenCalled()

    bridge.cleanupWebRTC()
    connStore.setRtcService(null)
  })

  it('strictly locks out mobile browser / cloud PWA from acting as Host', async () => {
    delete window.__SP27_ANDROID_SHELL__
    delete window.sp27AndroidHost
    vi.spyOn(isMobileComposable, 'isMobileDevice').mockReturnValue(true)

    expect(photoStorage.isDesktopHost()).toBe(false)
    expect(photoStorage.canActAsHost()).toBe(false)

    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-pwa', username: 'PwaUser', token: 'pwa-tok' } })
    const eventStore = useEventStore()
    const owned: ScoutingEvent = { id: 'evt-pwa-owned', name: 'Owned', inviteCode: 'ABCDEFJ', hostId: 'u-pwa' }
    eventStore.$patch({ events: [owned], currentEvent: owned })

    expect(eventStore.isHost).toBe(false)
    expect(await eventStore.create('Blocked PWA Room')).toBeNull()
    expect(resolveIsHostForEvent(owned.id, 'u-pwa')).toBe(false)

    const connStore = useConnectionStore()
    connStore.setStandbyHost(true, { hostSessionId: 'blocked' })
    expect(connStore.isStandbyHost).toBe(false)

    const adapters = createScoutingSyncHostAdapters()
    expect(adapters.platform?.isMobileDevice?.()).toBe(true)
  })

  it('routes api and CRDT snapshot calls through androidBridge.hostDb.request when native bridge is attached while keeping isStaticCloudHost true', async () => {
    const { androidBridge, hasAndroidLocalHostDb, resetPairedLanHostCacheForTesting } = await import('@/utils/androidBridge')
    resetPairedLanHostCacheForTesting()
    sessionStorage.clear()
    window.__SP27_ANDROID_SHELL__ = true

    const requests: Array<{ method: string; path: string; body?: string }> = []
    const fakePort = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      listeners: new Set<(ev: MessageEvent) => void>(),
      addEventListener(type: string, fn: (ev: MessageEvent) => void) {
        if (type === 'message') this.listeners.add(fn)
      },
      removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
        if (type === 'message') this.listeners.delete(fn)
      },
      postMessage(raw: string | ArrayBuffer) {
        if (typeof raw !== 'string') return
        const req = JSON.parse(raw)
        if (req.method === 'hostDb.request') {
          requests.push({ method: req.params.method, path: req.params.path, body: req.params.body })
          const reply = JSON.stringify({
            id: req.id,
            ok: true,
            result: {
              status: 200,
              statusText: 'OK',
              headers: { 'Content-Type': 'application/json' },
              body:
                req.params.path === '/api/events' && req.params.method === 'POST'
                  ? JSON.stringify({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', inviteCode: 'ABCDEFJ' })
                  : req.params.path.endsWith('/crdt-state') && req.params.method === 'GET'
                    ? JSON.stringify({ exists: false, eventId: 'evt-1', hostEpoch: 0, snapshotRevision: 0, snapshot: null })
                    : JSON.stringify({ saved: true, hostEpoch: 1, snapshotRevision: 1 })
            }
          })
          queueMicrotask(() => {
            const ev = new MessageEvent('message', { data: reply })
            for (const fn of this.listeners) fn(ev)
            this.onmessage?.(ev)
          })
        }
      }
    }
    window.sp27AndroidHost = fakePort
    androidBridge.dispose()

    try {
      expect(hasAndroidLocalHostDb()).toBe(true)
      expect(api.isStaticCloudHost()).toBe(true)
      expect(api.hasLocalHostStorage()).toBe(true)

      const userStore = useUserStore()
      userStore.$patch({ user: { id: 'u-android', username: 'AndroidHost', token: 'ah_tok' } })
      const eventStore = useEventStore()
      const created = await eventStore.create('Room SQLite Event')
      expect(created?.id).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
      expect(requests.some((r) => r.method === 'POST' && r.path === '/api/events')).toBe(true)

      const adapters = createScoutingSyncHostAdapters()
      expect(adapters.snapshot?.fetchSnapshot).toBeDefined()
      await adapters.snapshot!.fetchSnapshot!('evt-1')
      expect(requests.some((r) => r.method === 'GET' && r.path === '/api/events/evt-1/crdt-state')).toBe(true)

      await adapters.snapshot!.pushSnapshot!('evt-1', { hostEpoch: 1, snapshotRevision: 1, dirtyRows: {}, snapshot: [[{}], [{}]] })
      expect(requests.some((r) => r.method === 'PUT' && r.path === '/api/events/evt-1/crdt-state')).toBe(true)
    } finally {
      androidBridge.dispose()
      delete window.sp27AndroidHost
    }
  })
})
