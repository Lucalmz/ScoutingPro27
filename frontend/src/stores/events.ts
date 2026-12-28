import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { listEvents, createEvent, checkEventExists, joinEvent, syncExternalEvent, hasLocalHostStorage } from '@/services/api'
import { canActAsHost, isDesktopHost } from '@/services/photoStorage'
import { isMobileDevice } from '@/composables/useIsMobile'
import { useUserStore } from '@/stores/user'
import { useConnectionStore } from '@/stores/connection'
import { setCustomTurnConfig } from 'prometheus-sync/webrtc/connectivity'
import {
  getEpochWitnessRecord,
  isPlaceholderEventId,
  migrateEpochWitnessCode
} from 'prometheus-sync/webrtc/epochStore'
import {
  isValidInviteCodeV2,
  normalizeInviteCode,
  validateInviteCode,
  type InviteCodeValidationStatus
} from '@/utils/inviteCode'
import type { CustomTurnConfig, ScoutingEvent } from '@/types'

const PENDING_HOST_PIN_PREFIX = 'sp27-pending-host-pin-'

export function getPendingHostPin(inviteCode: string): string | undefined {
  if (typeof sessionStorage === 'undefined') return undefined
  const clean = normalizeInviteCode(inviteCode)
  if (!clean) return undefined
  const val = sessionStorage.getItem(`${PENDING_HOST_PIN_PREFIX}${clean}`)
  return val && /^[0-9a-f]{16}$/i.test(val.trim()) ? val.trim().toLowerCase() : undefined
}

export function setPendingHostPin(inviteCode: string, pin?: string | null): void {
  if (typeof sessionStorage === 'undefined') return
  const clean = normalizeInviteCode(inviteCode)
  const cleanPin = (pin || '').trim().toLowerCase()
  if (!clean || !/^[0-9a-f]{16}$/.test(cleanPin)) return
  try {
    sessionStorage.setItem(`${PENDING_HOST_PIN_PREFIX}${clean}`, cleanPin)
  } catch {}
}

export function clearPendingHostPin(inviteCode: string): void {
  if (typeof sessionStorage === 'undefined') return
  const clean = normalizeInviteCode(inviteCode)
  if (!clean) return
  try {
    sessionStorage.removeItem(`${PENDING_HOST_PIN_PREFIX}${clean}`)
  } catch {}
}

export type RoomProbeStatus =
  | 'local_hit'
  | 'live_host'
  | 'beacon_only'
  | 'pin_mismatch'
  | 'not_found_online'
  | 'offline_unverified'
  | 'invalid_code'
  | 'legacy_code'

export interface RoomProbeResult {
  status: RoomProbeStatus
  normalizedCode: string
  validationReason?: InviteCodeValidationStatus
  ambiguousChars?: string[]
  event?: ScoutingEvent
  discoveredName?: string
  hostKeyFingerprint?: string
  /** True only when code passed full 7-char Luhn mod 32 validation and user can explicitly opt into an offline stub. */
  canForceOfflineStub: boolean
}

export const useEventStore = defineStore('events', () => {
  const events = ref<ScoutingEvent[]>([])
  const currentEvent = ref<ScoutingEvent | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  
  const userStore = useUserStore()

  /**
   * Migrate persisted `sp27_epoch_<legacy6>` witness state when an authoritative event
   * has been upgraded to its deterministic 7-char Luhn mod 32 invite code.
   * Why: After LegacyInviteCodeUpgrader promotes H2 rows (e.g. ABCDEF -> ABCDEFJ) while
   * event_crdt_state.host_epoch is already >= 2, leaving the witness under the old 6-char key
   * resets getHighestSeenEpoch() to 0, causing the Host to elect at epoch 1 and hit 409 stale_epoch.
   */
  function syncUpgradedEventEpochWitness(evt: ScoutingEvent): void {
    if (!evt?.id || isPlaceholderEventId(evt.id)) return
    const code = normalizeInviteCode(evt.inviteCode)
    if (!isValidInviteCodeV2(code)) return
    const legacy6 = code.slice(0, 6)
    const legacyWitness = getEpochWitnessRecord(legacy6)
    if (!legacyWitness) return
    if (
      !legacyWitness.authoritativeEventId ||
      isPlaceholderEventId(legacyWitness.authoritativeEventId) ||
      legacyWitness.authoritativeEventId === evt.id
    ) {
      migrateEpochWitnessCode(legacy6, code)
    }
  }

  function sanitizeEventList(list: any[]): ScoutingEvent[] {
    if (!Array.isArray(list)) return []
    const cleanList: ScoutingEvent[] = []
    const seenIds = new Set<string>()
    const codeToAuthoritative = new Map<string, ScoutingEvent>()

    // First pass: register authoritative UUID events (not starting with evt-)
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const id = String(item.id || '').trim()
      if (!id) continue
      const inviteCode = String(item.inviteCode || '').trim().toUpperCase()
      const rawName = typeof item.name === 'string' ? item.name.trim() : ''
      const name =
        rawName && rawName.toLowerCase() !== 'scoutingpro27' && rawName.toLowerCase() !== 'scoutingpro 27'
          ? rawName
          : inviteCode
          ? `Event ${inviteCode}`
          : 'Scouting Event'
      const sanitized: ScoutingEvent = {
        ...item,
        id,
        name,
        inviteCode
      }
      const isPlaceholder = id.toLowerCase().startsWith('evt-') || (Boolean(inviteCode) && id.toUpperCase() === `EXT_${inviteCode}`)
      if (!isPlaceholder && inviteCode) {
        syncUpgradedEventEpochWitness(sanitized)
        codeToAuthoritative.set(inviteCode, sanitized)
      }
    }

    // Second pass: eliminate placeholders if authoritative exists, and deduplicate
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const id = String(item.id || '').trim()
      if (!id || seenIds.has(id)) continue
      const inviteCode = String(item.inviteCode || '').trim().toUpperCase()
      const isPlaceholder = id.toLowerCase().startsWith('evt-') || (Boolean(inviteCode) && id.toUpperCase() === `EXT_${inviteCode}`)
      if (isPlaceholder && inviteCode && codeToAuthoritative.has(inviteCode)) {
        continue
      }
      const rawName = typeof item.name === 'string' ? item.name.trim() : ''
      const name =
        rawName && rawName.toLowerCase() !== 'scoutingpro27' && rawName.toLowerCase() !== 'scoutingpro 27'
          ? rawName
          : inviteCode
          ? `Event ${inviteCode}`
          : 'Scouting Event'
      const sanitized: ScoutingEvent = {
        ...item,
        id,
        name,
        inviteCode
      }
      seenIds.add(id)
      cleanList.push(sanitized)
    }

    return cleanList
  }

  function restoreFromCache() {
    if (typeof localStorage === 'undefined') return
    try {
      const rawEvents = localStorage.getItem('scoutingpro_events')
      if (rawEvents && events.value.length === 0) {
        const parsed = JSON.parse(rawEvents)
        events.value = sanitizeEventList(parsed)
      }
      const rawCurrent = localStorage.getItem('scoutingpro_current_event')
      if (rawCurrent && !currentEvent.value) {
        const parsedCurrent = JSON.parse(rawCurrent)
        if (parsedCurrent && typeof parsedCurrent === 'object' && !Array.isArray(parsedCurrent) && parsedCurrent.id) {
          const rawName = typeof parsedCurrent.name === 'string' ? parsedCurrent.name.trim() : ''
          const code = String(parsedCurrent.inviteCode || '').trim().toUpperCase()
          parsedCurrent.name =
            rawName && rawName.toLowerCase() !== 'scoutingpro27' && rawName.toLowerCase() !== 'scoutingpro 27'
              ? rawName
              : code
              ? `Event ${code}`
              : 'Scouting Event'
          currentEvent.value = parsedCurrent
          setCustomTurnConfig(parsedCurrent?.customTurnConfig ?? null)
        }
      }
    } catch {}
  }

  let suppressStorageSync = false
  let persistEventsTimer: ReturnType<typeof setTimeout> | null = null
  let persistCurrentTimer: ReturnType<typeof setTimeout> | null = null

  function persistEventsNow() {
    if (suppressStorageSync || typeof localStorage === 'undefined') return
    try {
      localStorage.setItem('scoutingpro_events', JSON.stringify(events.value))
    } catch {}
  }

  function persistCurrentEventNow() {
    if (suppressStorageSync || typeof localStorage === 'undefined') return
    try {
      if (currentEvent.value) {
        localStorage.setItem('scoutingpro_current_event', JSON.stringify(currentEvent.value))
      } else {
        localStorage.removeItem('scoutingpro_current_event')
      }
    } catch {}
  }

  watch(
    events,
    () => {
      if (suppressStorageSync || typeof localStorage === 'undefined') return
      if (persistEventsTimer) clearTimeout(persistEventsTimer)
      persistEventsTimer = setTimeout(() => {
        persistEventsTimer = null
        persistEventsNow()
      }, 150)
    },
    { deep: true }
  )

  watch(
    () => currentEvent.value?.customTurnConfig,
    (cfg) => {
      setCustomTurnConfig(cfg ?? null)
    },
    { flush: 'sync' }
  )

  watch(
    currentEvent,
    (cur) => {
      setCustomTurnConfig(cur?.customTurnConfig ?? null)
      if (suppressStorageSync || typeof localStorage === 'undefined') return
      if (persistCurrentTimer) clearTimeout(persistCurrentTimer)
      persistCurrentTimer = setTimeout(() => {
        persistCurrentTimer = null
        persistCurrentEventNow()
      }, 150)
    },
    { deep: true }
  )

  const isHost = computed(() => {
    if (!canActAsHost()) return false
    const conn = useConnectionStore()
    if (conn.rtcService && typeof conn.rtcService.isHostMode === 'function' && conn.rtcService.isHostMode()) {
      return true
    }
    return Boolean(currentEvent.value?.hostId && currentEvent.value.hostId === userStore.userId)
  })

  async function fetchEvents(userId: string) {
    restoreFromCache()
    if (!hasLocalHostStorage()) {
      error.value = null
      return
    }
    loading.value = true
    error.value = null
    try {
      const remoteEvents = await listEvents(userId)
      if (Array.isArray(remoteEvents)) {
        const map = new Map(events.value.map(e => [e.id, e]))
        for (const re of remoteEvents) {
          syncUpgradedEventEpochWitness(re)
          map.set(re.id, re)
        }
        events.value = sanitizeEventList(Array.from(map.values()))
        if (currentEvent.value && map.has(currentEvent.value.id)) {
          currentEvent.value = map.get(currentEvent.value.id)!
        }
      }
    } catch (e: any) {
      console.warn('[eventStore] Failed to fetch events from backend:', e)
      if (!isDesktopHost() || e?.status === 404) {
        error.value = null
      } else {
        error.value = e.message ?? 'Failed to load events'
      }
    } finally {
      loading.value = false
    }
  }

  async function create(name: string): Promise<ScoutingEvent | null> {
    if (!canActAsHost()) {
      error.value = 'Only desktop and Android apps can host events'
      return null
    }
    loading.value = true
    error.value = null
    try {
      const res = await createEvent({ name })
      const evt: ScoutingEvent = {
        id: res.id,
        name,
        inviteCode: res.inviteCode,
        hostId: userStore.userId,
      }
      const existingIdx = events.value.findIndex(e => e.id === evt.id)
      if (existingIdx >= 0) {
        events.value[existingIdx] = evt
      } else {
        events.value.push(evt)
      }
      currentEvent.value = evt
      persistEventsNow()
      persistCurrentEventNow()
      return evt
    } catch (e: any) {
      error.value = e.message ?? 'Failed to create event'
      return null
    } finally {
      loading.value = false
    }
  }

  function upsertAndSelectEvent(evt: ScoutingEvent): ScoutingEvent {
    syncUpgradedEventEpochWitness(evt)
    const existingIdx = events.value.findIndex((e) => e.id === evt.id)
    if (existingIdx >= 0) {
      events.value[existingIdx] = evt
    } else {
      events.value.push(evt)
    }
    currentEvent.value = evt
    return evt
  }

  /**
   * Unified room probe for both desktop and mobile/PWA clients.
   * Why: Prevents silent ghost-room creation on typo'd invite codes, blocks legacy 6-char
   * auto-completion for unknown rooms, checks QR host key pin (`&hp=`), and surfaces
   * beacon-only vs live-host vs offline states explicitly before joining.
   */
  async function probeRoom(
    rawInviteCode: string,
    options?: { expectedHostKeyFingerprint?: string; eventName?: string }
  ): Promise<RoomProbeResult> {
    const validation = validateInviteCode(rawInviteCode)
    const cleanCode = validation.normalizedCode
    const expectedPin =
      (options?.expectedHostKeyFingerprint || '').trim().toLowerCase() || getPendingHostPin(cleanCode)
    const hasLocalDb = typeof hasLocalHostStorage === 'function' ? hasLocalHostStorage() : true

    if (
      validation.status !== 'VALID_V2' &&
      validation.status !== 'LEGACY_6'
    ) {
      return {
        status: 'invalid_code',
        normalizedCode: cleanCode,
        validationReason: validation.status,
        ambiguousChars: validation.ambiguousChars,
        canForceOfflineStub: false
      }
    }

    // 1. Check local authoritative cache first (matches legacy 6-char or exact 7-char already owned locally).
    // Why: When scanning a LAN `:8080` QR code carrying `&hp=`, non-Host devices (and non-owning
    // hosts) must run signaling discovery to cryptographically verify the pinned Host key BEFORE
    // accepting a cached room or calling `POST /api/events/join` (otherwise LAN QR spoofing bypasses `&hp=`).
    const existingLocal = events.value.find(
      (e) => e.inviteCode?.trim().toUpperCase() === cleanCode && !isPlaceholderEventId(e.id)
    )
    const isLocalOwnedAuthoritative = Boolean(
      canActAsHost() &&
      existingLocal &&
      existingLocal.hostId &&
      existingLocal.hostId === userStore.userId
    )
    if (existingLocal && (!expectedPin || isLocalOwnedAuthoritative)) {
      return {
        status: 'local_hit',
        normalizedCode: existingLocal.inviteCode || cleanCode,
        validationReason: validation.status,
        event: existingLocal,
        canForceOfflineStub: false
      }
    }

    // 2. Ask local/same-origin backend cleanly via GET /api/events/check before POST /api/events/join
    // so discovering a remote room from a clean Standby Host never logs a noisy red 404 in browser devtools.
    if (hasLocalDb && (!expectedPin || isLocalOwnedAuthoritative)) {
      let shouldCallJoin = true
      try {
        const checkRes = await checkEventExists(cleanCode)
        shouldCallJoin = Boolean(checkRes?.exists)
      } catch (checkErr: any) {
        shouldCallJoin = false
        console.warn('[eventStore] Event existence check unavailable, falling through to discovery:', checkErr?.message || checkErr)
      }
      if (shouldCallJoin) {
        try {
          const backendEvt = await joinEvent(cleanCode)
          if (backendEvt && backendEvt.id) {
            return {
              status: 'local_hit',
              normalizedCode: backendEvt.inviteCode || cleanCode,
              validationReason: validation.status,
              event: backendEvt,
              canForceOfflineStub: false
            }
          }
        } catch (e: any) {
          const isNotFound = e?.status === 404
          if (!isNotFound) {
            console.warn('[eventStore] Strict backend join check unavailable, falling through to discovery:', e?.message || e)
          }
        }
      }
    }

    const isLegacy6 = validation.status === 'LEGACY_6'

    // 3. Probe signaling layer (live Host or retained epoch beacon) on ALL platforms (desktop + mobile/PWA).
    // Why: Do NOT short-circuit LEGACY_6 before signaling discovery — Cloud PWA deploys immediately on
    // master push while field laptops still running v1.3.2 (.msi/.dmg) display exact 6-char QR codes.
    // Never auto-append a check digit and never allow offline stub creation for legacy 6-char codes.
    const isTestEnv =
      (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || process.env?.VITEST === 'true')) ||
      Boolean((globalThis as any).__vitest_worker__)
    const shouldDiscoverOnline = !isTestEnv || Boolean((globalThis as any).__TEST_ENABLE_ROOM_DISCOVERY__)

    const witness = getEpochWitnessRecord(cleanCode)
    let discovery: {
      found: boolean
      hasLiveHost: boolean
      signalingReachable?: boolean
      beaconOnly?: boolean
      hostKeyFingerprint?: string
      hostKeyMatchesPin?: boolean | null
      authoritativeEventId: string
      eventName: string
      hostUserId: string
      extra?: Record<string, unknown>
    } | null = null

    if (shouldDiscoverOnline) {
      try {
        const { discoverRoomWitness } = await import('prometheus-sync/webrtc')
        discovery = await discoverRoomWitness({
          inviteCode: cleanCode,
          userId: userStore.userId,
          username: userStore.username,
          ...(expectedPin ? { expectedHostKeyFingerprint: expectedPin } : {})
        })
      } catch (discErr) {
        console.warn('[eventStore] Witness discovery failed:', discErr)
      }
    }

    if (discovery && discovery.hostKeyMatchesPin === false) {
      return {
        status: 'pin_mismatch',
        normalizedCode: cleanCode,
        validationReason: validation.status,
        discoveredName: discovery.eventName || undefined,
        hostKeyFingerprint: discovery.hostKeyFingerprint,
        canForceOfflineStub: false
      }
    }

    // Why: After a pinned LAN QR passes Host-key verification, register membership against the
    // same-origin backend so `/api/*` reads and writes work with the verified room.
    if (expectedPin && !isLocalOwnedAuthoritative && hasLocalDb && discovery?.hostKeyMatchesPin === true) {
      try {
        const checkRes = await checkEventExists(cleanCode)
        if (checkRes?.exists) {
          const backendEvt = await joinEvent(cleanCode)
          if (backendEvt && backendEvt.id) {
            return {
              status: discovery.hasLiveHost ? 'live_host' : 'local_hit',
              normalizedCode: backendEvt.inviteCode || cleanCode,
              validationReason: validation.status,
              event: backendEvt,
              discoveredName: backendEvt.name,
              hostKeyFingerprint: discovery.hostKeyFingerprint,
              canForceOfflineStub: false
            }
          }
        }
      } catch (e: any) {
        if (e?.status !== 404) {
          console.warn('[eventStore] Post-pin backend join unavailable, falling back to discovered event:', e?.message || e)
        }
      }
    }

    const resolvedAuthId =
      discovery?.authoritativeEventId && !isPlaceholderEventId(discovery.authoritativeEventId)
        ? discovery.authoritativeEventId
        : witness?.authoritativeEventId && !isPlaceholderEventId(witness.authoritativeEventId)
          ? witness.authoritativeEventId
          : ''

    if (resolvedAuthId) {
      const mergedExtra = discovery?.extra ?? witness?.extra
      const ftcYear = typeof mergedExtra?.ftcYear === 'number' ? mergedExtra.ftcYear : undefined
      const ftcEventCode = typeof mergedExtra?.ftcEventCode === 'string' ? mergedExtra.ftcEventCode : undefined
      const discoveredEvent: ScoutingEvent = {
        id: resolvedAuthId,
        name: discovery?.eventName || witness?.eventName || options?.eventName || `Event ${cleanCode}`,
        inviteCode: cleanCode,
        hostId: discovery?.hostUserId || witness?.hostUserId || 'external_host',
        ftcYear,
        ftcEventCode
      }
      if (discovery?.hasLiveHost) {
        return {
          status: 'live_host',
          normalizedCode: cleanCode,
          validationReason: validation.status,
          event: discoveredEvent,
          discoveredName: discoveredEvent.name,
          hostKeyFingerprint: discovery.hostKeyFingerprint,
          canForceOfflineStub: false
        }
      }
      return {
        status: 'beacon_only',
        normalizedCode: cleanCode,
        validationReason: validation.status,
        event: discoveredEvent,
        discoveredName: discoveredEvent.name,
        hostKeyFingerprint: discovery?.hostKeyFingerprint || witness?.hostKeyFingerprint,
        canForceOfflineStub: !isLegacy6
      }
    }

    // Unknown legacy 6-char code with no local/backend/signaling match stays strictly blocked from offline stubs.
    if (isLegacy6) {
      return {
        status: 'legacy_code',
        normalizedCode: cleanCode,
        validationReason: 'LEGACY_6',
        canForceOfflineStub: false
      }
    }

    const offline =
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      (discovery !== null && discovery.signalingReachable === false) ||
      (discovery === null && shouldDiscoverOnline)

    return {
      status: offline ? 'offline_unverified' : 'not_found_online',
      normalizedCode: cleanCode,
      validationReason: validation.status,
      canForceOfflineStub: true
    }
  }

  async function confirmJoinProbedRoom(
    probe: RoomProbeResult,
    options?: { forceOfflineStub?: boolean }
  ): Promise<ScoutingEvent | null> {
    loading.value = true
    error.value = null
    try {
      const hasLocalDb = typeof hasLocalHostStorage === 'function' ? hasLocalHostStorage() : true

      if (probe.status === 'local_hit' && probe.event) {
        return upsertAndSelectEvent(probe.event)
      }

      if ((probe.status === 'live_host' || probe.status === 'beacon_only') && probe.event && !options?.forceOfflineStub) {
        if (isDesktopHost() && !isMobileDevice() && hasLocalDb) {
          try {
            const synced = await syncExternalEvent(probe.event)
            if (synced && synced.id) {
              return upsertAndSelectEvent(synced)
            }
          } catch (syncErr) {
            console.warn('[eventStore] Failed to sync discovered event to local backend:', syncErr)
          }
        }
        return upsertAndSelectEvent(probe.event)
      }

      if (options?.forceOfflineStub) {
        if (!probe.canForceOfflineStub || validateInviteCode(probe.normalizedCode).status !== 'VALID_V2') {
          error.value = 'Invalid inviteCode checksum for offline stub'
          return null
        }
        if (isDesktopHost() && !isMobileDevice() && hasLocalDb) {
          const stubEvt = await joinEvent(probe.normalizedCode, { allowOfflineStub: true })
          return upsertAndSelectEvent(stubEvt)
        }
        const pwaEvt: ScoutingEvent = {
          id: 'evt-' + probe.normalizedCode,
          name: `Event ${probe.normalizedCode}`,
          inviteCode: probe.normalizedCode,
          hostId: 'remote-host'
        }
        return upsertAndSelectEvent(pwaEvt)
      }

      return null
    } catch (e: any) {
      error.value = e?.message ?? 'Failed to join event'
      return null
    } finally {
      loading.value = false
    }
  }

  async function join(
    inviteCode: string,
    eventNameOrOptions?: string | { eventName?: string; allowOfflineStub?: boolean; expectedHostKeyFingerprint?: string }
  ): Promise<ScoutingEvent | null> {
    loading.value = true
    error.value = null
    const opts =
      typeof eventNameOrOptions === 'string'
        ? { eventName: eventNameOrOptions }
        : (eventNameOrOptions ?? {})
    try {
      const probe = await probeRoom(inviteCode, {
        expectedHostKeyFingerprint: opts.expectedHostKeyFingerprint,
        eventName: opts.eventName
      })
      if (probe.status === 'local_hit' || probe.status === 'live_host') {
        return await confirmJoinProbedRoom(probe)
      }
      if (opts.allowOfflineStub && probe.canForceOfflineStub) {
        return await confirmJoinProbedRoom(probe, { forceOfflineStub: true })
      }
      error.value = probe.status
      return null
    } catch (e: any) {
      error.value = e?.message ?? 'Failed to join event'
      return null
    } finally {
      loading.value = false
    }
  }

  async function syncExternal(event: ScoutingEvent): Promise<ScoutingEvent | null> {
    loading.value = true
    error.value = null
    try {
      const existingLocal = events.value.find(e => e.id === event.id)
      const lockedInviteCode =
        existingLocal && !isPlaceholderEventId(existingLocal.id) && existingLocal.inviteCode
          ? existingLocal.inviteCode
          : event.inviteCode
      const synced = await syncExternalEvent({ ...event, inviteCode: lockedInviteCode })
      const existingIdx = events.value.findIndex(e => e.id === synced.id)
      if (existingIdx >= 0) {
        events.value[existingIdx] = synced
      } else {
        events.value.push(synced)
      }
      currentEvent.value = synced
      return synced
    } catch (e: any) {
      error.value = e.message ?? 'Failed to sync external event'
      return null
    } finally {
      loading.value = false
    }
  }

  function setCurrentEvent(evt: ScoutingEvent | null) {
    currentEvent.value = evt
    setCustomTurnConfig(evt?.customTurnConfig ?? null)
  }

  function updateFtcConfig(eventId: string, ftcYear: number, ftcEventCode: string) {
    const target = events.value.find(e => e.id === eventId)
    if (target) {
      target.ftcYear = ftcYear
      target.ftcEventCode = ftcEventCode
    }
    if (currentEvent.value && currentEvent.value.id === eventId) {
      currentEvent.value = {
        ...currentEvent.value,
        ftcYear,
        ftcEventCode
      }
    }
  }

  function updateTurnConfig(eventId: string, config: CustomTurnConfig | null) {
    const hasCustomTurn = Boolean(config && Array.isArray(config.urls) && config.urls.length > 0)
    const normalized: CustomTurnConfig | null = hasCustomTurn ? config : null
    const target = events.value.find(e => e.id === eventId)
    if (target) {
      target.customTurnConfig = normalized
      target.hasCustomTurn = hasCustomTurn
    }
    if (currentEvent.value && currentEvent.value.id === eventId) {
      currentEvent.value = {
        ...currentEvent.value,
        customTurnConfig: normalized,
        hasCustomTurn
      }
      setCustomTurnConfig(normalized)
    }
  }

  function clearError() {
    error.value = null
  }

  async function deleteEvent(eventId: string) {
    events.value = events.value.filter((e) => e.id !== eventId)
    if (currentEvent.value?.id === eventId) {
      currentEvent.value = null
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('scoutingpro_events', JSON.stringify(events.value))
        if (currentEvent.value === null) {
          localStorage.removeItem('scoutingpro_current_event')
        }
        localStorage.removeItem(`scoutingpro27_schedule_${eventId}`)
        localStorage.removeItem(`scoutingpro27_assignments_${eventId}`)
        localStorage.removeItem(`sp27_records_${eventId}`)
        localStorage.removeItem(`sp27_pit_records_${eventId}`)
        localStorage.removeItem(`sp27_pit_teams_${eventId}`)
        localStorage.removeItem(`sp27_cf_${eventId}`)
        localStorage.removeItem(`sp27_custom_fields_${eventId}`)
        localStorage.removeItem(`sp27_team_tags_${eventId}`)
        localStorage.removeItem(`sp27_known_scouts_${eventId}`)
        localStorage.removeItem(`sp27_official_matches_${eventId}`)
        localStorage.removeItem(`sp27_advancement_${eventId}`)
        localStorage.removeItem(`sp27_banned_teams_${eventId}`)
        localStorage.removeItem(`sp27_playoff_v1_${eventId}`)
        localStorage.removeItem(`sp27_pitbox_local_v1_${eventId}`)
        localStorage.removeItem(`sp27_pitbox_bat_logs_v1_${eventId}`)
        void import('@/services/cadAssetStorage').then(({ deleteCadAssetsByEvent }) => deleteCadAssetsByEvent(eventId)).catch(() => {})
        // 同步清理全局合并存储中属于该赛事的记录与标签
        try {
          const rawRecs = localStorage.getItem('scoutingpro_records')
          if (rawRecs) {
            const kept = JSON.parse(rawRecs).filter((r: any) => r.eventId !== eventId)
            localStorage.setItem('scoutingpro_records', JSON.stringify(kept))
          }
          const rawTags = localStorage.getItem('scoutingpro_tags')
          if (rawTags) {
            const keptTags = JSON.parse(rawTags).filter((t: any) => t.eventId !== eventId)
            localStorage.setItem('scoutingpro_tags', JSON.stringify(keptTags))
          }
        } catch {}
      } catch {}
    }
    try {
      const { deleteEvent: apiDeleteEvent } = await import('@/services/api')
      await apiDeleteEvent(eventId)
    } catch (e) {
      console.warn('[eventStore] Failed to delete event on backend API:', e)
    }
  }

  function migratePlaceholder(placeholderId: string, authoritativeEvent: ScoutingEvent) {
    if (!authoritativeEvent || !authoritativeEvent.id) return
    const targetPlaceholder = placeholderId.trim().toLowerCase()
    const authInviteCode = (authoritativeEvent.inviteCode || '').trim().toUpperCase()

    const cleanList = events.value.filter((e) => {
      const eId = (e.id || '').trim().toLowerCase()
      const eCode = (e.inviteCode || '').trim().toUpperCase()
      if (eId === targetPlaceholder || e.id === authoritativeEvent.id) return false
      if ((eId.startsWith('evt-') || eId.startsWith('ext_')) && authInviteCode && eCode === authInviteCode) return false
      return true
    })
    cleanList.push(authoritativeEvent)
    events.value = sanitizeEventList(cleanList)
    if (
      currentEvent.value &&
      (currentEvent.value.id.trim().toLowerCase() === targetPlaceholder ||
        currentEvent.value.id === authoritativeEvent.id ||
        (currentEvent.value.inviteCode &&
          currentEvent.value.inviteCode.trim().toUpperCase() === authInviteCode))
    ) {
      currentEvent.value = authoritativeEvent
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('scoutingpro_events', JSON.stringify(events.value))
        if (currentEvent.value) {
          localStorage.setItem('scoutingpro_current_event', JSON.stringify(currentEvent.value))
        }
      } catch {}
    }
  }

  function clearUserSessionCache() {
    suppressStorageSync = true
    if (persistEventsTimer) {
      clearTimeout(persistEventsTimer)
      persistEventsTimer = null
    }
    if (persistCurrentTimer) {
      clearTimeout(persistCurrentTimer)
      persistCurrentTimer = null
    }
    try {
      events.value = []
      currentEvent.value = null
      setCustomTurnConfig(null)
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem('scoutingpro_events')
          localStorage.removeItem('scoutingpro_current_event')
        } catch {}
      }
    } finally {
      queueMicrotask(() => {
        suppressStorageSync = false
      })
    }
  }

  function clearAllLocalCache() {
    suppressStorageSync = true
    if (persistEventsTimer) {
      clearTimeout(persistEventsTimer)
      persistEventsTimer = null
    }
    if (persistCurrentTimer) {
      clearTimeout(persistCurrentTimer)
      persistCurrentTimer = null
    }
    try {
      events.value = []
      currentEvent.value = null
      if (typeof localStorage !== 'undefined') {
        try {
          const toRemove: string[] = []
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i)
            if (
              key &&
              key !== 'scoutingpro-user' &&
              (key.startsWith('scoutingpro_') ||
                key.startsWith('scoutingpro27_') ||
                key.startsWith('sp27_') ||
                key.startsWith('sp_inbox_') ||
                key.startsWith('sp_outbox_') ||
                key.startsWith('inbox-messages-') ||
                key.startsWith('inbox-outbox-'))
            ) {
              toRemove.push(key)
            }
          }
          for (const k of toRemove) {
            localStorage.removeItem(k)
          }
        } catch {}
      }
    } finally {
      queueMicrotask(() => {
        suppressStorageSync = false
      })
    }
  }

  return {
    events,
    currentEvent,
    loading,
    error,
    isHost,
    fetchEvents,
    create,
    probeRoom,
    confirmJoinProbedRoom,
    join,
    syncExternal,
    setCurrentEvent,
    updateFtcConfig,
    updateTurnConfig,
    clearError,
    restoreFromCache,
    deleteEvent,
    migratePlaceholder,
    clearUserSessionCache,
    clearAllLocalCache,
  }
})

