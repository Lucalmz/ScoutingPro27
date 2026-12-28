import { defineStore } from 'pinia'
import { ref, shallowRef, computed, watch } from 'vue'
import {
  listRecords,
  saveRecord,
  syncRecords,
  markRecordsSynced,
  hasLocalHostStorage,
  fetchBannedTeams as apiFetchBannedTeams,
  banTeam as apiBanTeam,
  unbanTeam as apiUnbanTeam,
  fetchEventTags as apiFetchEventTags,
  addTeamTag as apiAddTeamTag,
  deleteTeamTag as apiDeleteTeamTag
} from '@/services/api'
import { fetchEventMatches, fetchEventAdvancement } from '@/services/ftcApi'
import { useInboxStore } from '@/stores/inbox'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import type { ScoutingRecord, RankingRow, OfficialMatch, TeamTagItem, AdvancementDetail } from '@/types'
import { calculateScoutReliability, calculateRankings } from '@/utils/analytics/rankings'
import { buildAdvancementMap } from '@/utils/analytics/advancement'
import { calculateMatchDiscrepancies, type MatchDiscrepancy } from '@/utils/analytics/audit'
import { i18n } from '@/i18n'
import {
  getExistingEventCrdt,
  isCrdtTransportActive
} from 'prometheus-sync/crdt'
import {
  normalizeTagName,
  readScoutingRecordsFromCrdt,
  readTeamTagsFromCrdt,
  setTeamTagActive,
  signScoutingRecordWithDeviceKey,
  teamTagRowId,
  withLocalCrdtWrite,
  writeScoutingRecordToCrdt,
  writeTeamTagToCrdt
} from '@/services/scoutingSync'

function loadFromStorage<T>(key: string, defaultVal: T): T {
  try {
    const item = localStorage.getItem(key)
    return item ? JSON.parse(item) : defaultVal
  } catch (e) {
    console.error(`Failed to parse ${key} from localStorage`, e)
    return defaultVal
  }
}
import { getRecordMatchSeries, getRecordTournamentLevel, getTournamentLevelOrder, parseTimestampMs } from '@/utils/tournament'
export { getRecordMatchSeries, getRecordTournamentLevel, getTournamentLevelOrder, parseTimestampMs }

const ACTIVE_RECORDS_EVENT_KEY = 'sp27_records_active_event_id'
const officialMatchesStorageKey = (eid: string) => `sp27_official_matches_${eid}`
const advancementStorageKey = (eid: string) => `sp27_advancement_${eid}`
const bannedTeamsStorageKey = (eid: string) => `sp27_banned_teams_${eid}`

export interface DerivedConflictCoord {
  key: string
  eventId: string
  level: string
  matchNumber: number
  teamNumber: number
  scoutIds: string[]
  recordIds: string[]
  isMultiScout: boolean
}

export const useRecordStore = defineStore('records', () => {
  const records = ref<ScoutingRecord[]>(loadFromStorage('scoutingpro_records', []))
  const officialMatches = shallowRef<OfficialMatch[]>(loadFromStorage('scoutingpro_officialMatches', []))
  const bannedTeams = ref<number[]>(loadFromStorage('scoutingpro_bannedTeams', []))
  const teamTags = ref<TeamTagItem[]>(loadFromStorage('scoutingpro_tags', []))
  const officialAdvancement = shallowRef<AdvancementDetail[]>(loadFromStorage('scoutingpro_advancement', []))
  const currentEventId = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)
  let fetchSeq = 0
  let suppressStorageWatch = false

  const advancementMap = computed(() => buildAdvancementMap(officialAdvancement.value))

  const currentRecords = computed(() => {
    if (!currentEventId.value) return records.value
    return records.value.filter(r => r.eventId === currentEventId.value)
  })

  const currentTeamTags = computed(() => {
    if (!currentEventId.value) return teamTags.value
    return teamTags.value.filter(t => t.eventId === currentEventId.value)
  })

  function saveToStorage(key: string, val: any) {
    try {
      localStorage.setItem(key, JSON.stringify(val))
    } catch (e) {
      console.error(`Failed to save ${key} to localStorage (Quota exceeded?)`, e)
      error.value = 'Local storage quota exceeded. Please clear some space.'
      if (typeof window !== 'undefined') {
        try {
          useToastStore().showToast(i18n.global.t('toast.storage_quota_exceeded'), 'error')
        } catch {}
      }
    }
  }

  function hydrateEventScopedCaches(eventId: string, isColdInitialLoad: boolean) {
    const scopedMatchesKey = officialMatchesStorageKey(eventId)
    const scopedAdvKey = advancementStorageKey(eventId)
    const scopedBannedKey = bannedTeamsStorageKey(eventId)
    let lastActiveEventId: string | null = null
    try {
      lastActiveEventId = localStorage.getItem(ACTIVE_RECORDS_EVENT_KEY)
    } catch {}

    const canReuseLegacy = lastActiveEventId === eventId || (isColdInitialLoad && !lastActiveEventId)

    if (localStorage.getItem(scopedMatchesKey) !== null) {
      officialMatches.value = loadFromStorage<OfficialMatch[]>(scopedMatchesKey, [])
    } else if (!canReuseLegacy) {
      officialMatches.value = []
    }

    if (localStorage.getItem(scopedAdvKey) !== null) {
      officialAdvancement.value = loadFromStorage<AdvancementDetail[]>(scopedAdvKey, [])
    } else if (!canReuseLegacy) {
      officialAdvancement.value = []
    }

    if (localStorage.getItem(scopedBannedKey) !== null) {
      bannedTeams.value = loadFromStorage<number[]>(scopedBannedKey, [])
    } else if (!canReuseLegacy) {
      bannedTeams.value = []
    }
  }

  function flushStorage() {
    const eid = currentEventId.value
    let recordsToSave = records.value
    let tagsToSave = teamTags.value
    if (eid) {
      const storedRecords = loadFromStorage<ScoutingRecord[]>('scoutingpro_records', [])
      const otherStoredRecords = Array.isArray(storedRecords) ? storedRecords.filter(r => r && r.eventId !== eid) : []
      const currentMemMap = new Map<string, ScoutingRecord>()
      for (const r of records.value) {
        if (r.eventId === eid) currentMemMap.set(r.id, r)
      }
      const otherPendingMap = new Map<string, ScoutingRecord>()
      for (const r of records.value) {
        if (r.eventId !== eid) otherPendingMap.set(r.id, r)
      }
      const mergedOther = otherStoredRecords.map(r => otherPendingMap.get(r.id) || r)
      for (const [id, r] of otherPendingMap.entries()) {
        if (!otherStoredRecords.some(s => s.id === id)) mergedOther.push(r)
      }
      recordsToSave = [...mergedOther, ...Array.from(currentMemMap.values())]

      const storedTags = loadFromStorage<TeamTagItem[]>('scoutingpro_tags', [])
      const otherStoredTags = Array.isArray(storedTags) ? storedTags.filter(t => t && t.eventId !== eid) : []
      const currentTags = teamTags.value.filter(t => t.eventId === eid)
      tagsToSave = [...otherStoredTags, ...currentTags]
    }
    saveToStorage('scoutingpro_records', recordsToSave)
    saveToStorage('scoutingpro_officialMatches', officialMatches.value)
    saveToStorage('scoutingpro_advancement', officialAdvancement.value)
    saveToStorage('scoutingpro_bannedTeams', bannedTeams.value)
    saveToStorage('scoutingpro_tags', tagsToSave)
    if (eid) {
      saveToStorage(officialMatchesStorageKey(eid), officialMatches.value)
      saveToStorage(advancementStorageKey(eid), officialAdvancement.value)
      saveToStorage(bannedTeamsStorageKey(eid), bannedTeams.value)
      try {
        localStorage.setItem(ACTIVE_RECORDS_EVENT_KEY, eid)
      } catch {}
    }
  }

  // Debounced watch
  let saveTimeout: any = null
  function scheduleStorageFlush() {
    if (suppressStorageWatch) return
    if (saveTimeout) clearTimeout(saveTimeout)
    saveTimeout = setTimeout(() => {
      flushStorage()
      saveTimeout = null
    }, 500)
  }

  watch([records, bannedTeams, teamTags], scheduleStorageFlush, { deep: true })
  watch([officialMatches, officialAdvancement], scheduleStorageFlush)

  window.addEventListener('beforeunload', () => {
    if (saveTimeout) {
      clearTimeout(saveTimeout)
      flushStorage()
    }
  })

  // Cross-tab sync
  window.addEventListener('storage', (e) => {
    if (e.key === 'scoutingpro_records' && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue)
        if (Array.isArray(parsed)) {
          bulkSync(parsed)
        }
      } catch {}
    } else if (currentEventId.value && e.key === officialMatchesStorageKey(currentEventId.value) && e.newValue) {
      try { officialMatches.value = JSON.parse(e.newValue) } catch {}
    } else if (currentEventId.value && e.key === advancementStorageKey(currentEventId.value) && e.newValue) {
      try { officialAdvancement.value = JSON.parse(e.newValue) } catch {}
    } else if (currentEventId.value && e.key === bannedTeamsStorageKey(currentEventId.value) && e.newValue) {
      try { bannedTeams.value = JSON.parse(e.newValue) } catch {}
    } else if (e.key === 'scoutingpro_tags' && e.newValue) {
      try { teamTags.value = JSON.parse(e.newValue) } catch {}
    }
  })


  const scoutReliability = computed<Record<string, 'low' | 'high'>>(() =>
    calculateScoutReliability(currentRecords.value, officialMatches.value)
  )

  // --- official score discrepancy audit ---
  const matchDiscrepancies = computed<MatchDiscrepancy[]>(() =>
    calculateMatchDiscrepancies(currentRecords.value, officialMatches.value)
  )

  const top5Discrepancies = computed<MatchDiscrepancy[]>(() =>
    matchDiscrepancies.value.slice(0, 5)
  )

  // --- computed rankings ---
  const rankings = computed<RankingRow[]>(() =>
    calculateRankings(currentRecords.value, officialMatches.value, scoutReliability.value, advancementMap.value)
  )

  // --- active (non-deleted) records ---
  const activeRecords = computed(() => currentRecords.value.filter((r) => !r.isDeleted))

  // --- records for the current user ---
  const myRecords = computed(() => {
    return (scoutId: string) => currentRecords.value.filter((r) => r.scoutId === scoutId && !r.isDeleted)
  })

  // --- pending records ---
  const pendingRecords = computed(() =>
    records.value.filter((r) => r.syncStatus === 'PENDING'),
  )

  function purgeExpiredTombstones() {
    const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000
    records.value = records.value.filter(r => {
      if (r.isDeleted && new Date(r.updatedAt).getTime() < fourteenDaysAgo) {
        return false
      }
      return true
    })
  }

  // --- fetch ---
  async function fetchRecords(eventId: string, ftcYear?: number, ftcEventCode?: string) {
    const prevEventId = currentEventId.value
    const isSwitchingEvent = prevEventId !== eventId
    const reqSeq = ++fetchSeq
    if (isSwitchingEvent && saveTimeout) {
      clearTimeout(saveTimeout)
      saveTimeout = null
      if (prevEventId) {
        flushStorage()
      }
    }
    loading.value = true
    error.value = null
    currentEventId.value = eventId
    if (isSwitchingEvent) {
      hydrateEventScopedCaches(eventId, prevEventId === null)
    }
    // Why: Callers like deep-link fetches may omit ftcYear/ftcEventCode; resolve them from eventStore
    // so an FTC-bound event never accidentally wipes officialMatches or officialAdvancement.
    let resolvedFtcYear = ftcYear
    let resolvedFtcEventCode = ftcEventCode
    if (resolvedFtcYear === undefined && resolvedFtcEventCode === undefined) {
      const eventStore = useEventStore()
      const knownEvt =
        eventStore.currentEvent?.id === eventId
          ? eventStore.currentEvent
          : eventStore.events.find(e => e.id === eventId)
      if (knownEvt) {
        resolvedFtcYear = knownEvt.ftcYear
        resolvedFtcEventCode = knownEvt.ftcEventCode
      }
    }
    if (!resolvedFtcYear || !resolvedFtcEventCode) {
      officialMatches.value = []
      officialAdvancement.value = []
    }
    try {
      const fetched = await listRecords(eventId)
      // 旧数据升迁：version 缺失的记录赋为 1，避免被 version=0 的传入覆盖
      const fetchedNormalized = fetched.map(r => ({ ...r, version: r.version || 1 }))

      // 3-way Guarded Merge：合并 local 缓存/内存记录与后端拉取到的记录，防止刷新页面时对端记录或未推送变更被清空
      let currentForEvent = records.value.filter(r => r.eventId === eventId)
      if (currentForEvent.length === 0) {
        const storedAll = loadFromStorage<ScoutingRecord[]>('scoutingpro_records', [])
        if (Array.isArray(storedAll)) {
          currentForEvent = storedAll.filter(r => r && r.eventId === eventId)
        }
      }
      const currentMap = new Map<string, ScoutingRecord>(currentForEvent.map(r => [r.id, r]))
      const mergedMap = new Map<string, ScoutingRecord>()

      for (const f of fetchedNormalized) {
        const cur = currentMap.get(f.id)
        if (!cur) {
          mergedMap.set(f.id, f)
        } else {
          if (cur.syncStatus === 'PENDING' && (cur.version || 0) > (f.version || 0)) {
            mergedMap.set(f.id, cur)
          } else if ((f.version || 0) > (cur.version || 0)) {
            mergedMap.set(f.id, f)
          } else if ((f.version || 0) === (cur.version || 0)) {
            if (f.updatedAt && cur.updatedAt && parseTimestampMs(f.updatedAt) >= parseTimestampMs(cur.updatedAt)) {
              mergedMap.set(f.id, f)
            } else {
              mergedMap.set(f.id, cur)
            }
          } else {
            mergedMap.set(f.id, cur)
          }
        }
      }

      // Retain only locally PENDING records missing from the authoritative backend response;
      // drop stale SYNCED cache rows so purged tombstones or reset DB records cannot resurrect.
      const unpersistedToSync: ScoutingRecord[] = []
      for (const cur of currentMap.values()) {
        if (!mergedMap.has(cur.id) && cur.syncStatus === 'PENDING') {
          mergedMap.set(cur.id, cur)
          if (cur.authorPubKey && cur.authorSig) {
            unpersistedToSync.push(cur)
          }
        }
      }

      const otherPendingRecords = records.value.filter(r => r.eventId !== eventId && r.syncStatus === 'PENDING')
      records.value = [...otherPendingRecords, ...Array.from(mergedMap.values())]

      purgeExpiredTombstones()
      const loadedConflicts = refreshDerivedConflictsLocal(eventId)
      emitInboxAlertsForConflictCoords(loadedConflicts)

      if (unpersistedToSync.length > 0) {
        syncRecords(unpersistedToSync).catch(err => {
          console.warn('[fetchRecords] Failed to auto-persist cached stamped records:', err)
        })
      }

      if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return

      if (resolvedFtcYear && resolvedFtcEventCode) {
        try {
          const matches = await fetchEventMatches(resolvedFtcYear, resolvedFtcEventCode)
          if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
          officialMatches.value = matches
        } catch (err) {
          if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
          console.warn('[fetchRecords] Failed to fetch official matches (using cached matches):', err)
        }
        try {
          const adv = await fetchEventAdvancement(resolvedFtcYear, resolvedFtcEventCode)
          if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
          officialAdvancement.value = adv
        } catch (err) {
          if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
          console.warn('[fetchRecords] Failed to fetch advancement (using cached advancement):', err)
        }
        flushStorage()
      } else {
        officialMatches.value = []
        officialAdvancement.value = []
        flushStorage()
      }
      try {
        const banned = await apiFetchBannedTeams(eventId)
        if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
        bannedTeams.value = banned
        flushStorage()
      } catch (err) {
        if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
        console.warn('[fetchRecords] Failed to fetch banned teams (using cached banned teams):', err)
      }
    } catch (e: any) {
      if (reqSeq === fetchSeq) {
        error.value = e.message ?? 'Failed to load records'
      }
    } finally {
      if (reqSeq === fetchSeq) {
        loading.value = false
      }
    }
  }

  // 为什么多人同场同队记录故意不强行合并、且 isConflict 仅在内存纯派生：
  // 1. 每条记录使用独立 UUID id 并各自附带 ECDSA 签名（SP27_REC_V1）；若跨作者按字段/LWW 合并，
  //    既会撕裂签名，也会在一方输错场号或队号时抹掉正确侦察员的原始观测。
  // 2. isConflict 绝不写入被冲突记录的 version/updatedAt 或重新广播，避免修改他人已签名记录或引发同步风暴。
  // 3. 统计口径（rankings.ts / npOpr.ts）仅在读取时临时按最新 updatedAt 去重，避免人工消解前重复计分。
  // 4. 用 coord -> sortedRecordIds 签名替代单纯 Set<coord>，保证冲突集合变化时能重新提醒，
  //    且仅在实际满足接收条件（涉事作者或赛事 Host）时写入已通知签名。
  const notifiedConflictSignatureByCoord = new Map<string, string>()

  function formatConflictLevelToken(r: ScoutingRecord): string {
    const lvl = getRecordTournamentLevel(r)
    const ser = getRecordMatchSeries(r)
    return ser > 0 ? `${lvl}_S${ser}` : lvl
  }

  const conflictCoords = computed<Set<string>>(() => {
    const counts = new Map<string, number>()
    for (const r of records.value) {
      if (r.isDeleted) continue
      const key = `${r.eventId || ''}:${formatConflictLevelToken(r)}:${r.matchNumber}:${r.teamNumber}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const out = new Set<string>()
    for (const [k, cnt] of counts.entries()) {
      // Why: flag records.length > 1 (not just scouts.size > 1) so same-scout duplicates from
      // offline multi-device submissions or account merges are surfaced for cleanup too.
      if (cnt > 1) out.add(k)
    }
    return out
  })

  /**
   * Pure derived conflict evaluation: updates in-memory display `isConflict` flags without
   * mutating untouched records' `version`, `updatedAt`, `syncStatus`, or broadcasting them.
   * Returns conflicted coordinates whose active record-ID signature has not yet been alerted.
   */
  function refreshDerivedConflictsLocal(targetEventId?: string): DerivedConflictCoord[] {
    const groups = new Map<
      string,
      {
        eventId: string
        level: string
        matchNumber: number
        teamNumber: number
        records: ScoutingRecord[]
        scouts: Set<string>
      }
    >()
    for (const r of records.value) {
      if (r.isDeleted) continue
      if (targetEventId && r.eventId !== targetEventId) continue
      const level = formatConflictLevelToken(r)
      const key = `${r.eventId || ''}:${level}:${r.matchNumber}:${r.teamNumber}`
      let grp = groups.get(key)
      if (!grp) {
        grp = {
          eventId: r.eventId || '',
          level,
          matchNumber: r.matchNumber,
          teamNumber: r.teamNumber,
          records: [],
          scouts: new Set<string>()
        }
        groups.set(key, grp)
      }
      grp.records.push(r)
      grp.scouts.add(r.scoutId || '')
    }

    const newlyConflicted = new Map<string, DerivedConflictCoord>()
    for (const r of records.value) {
      if (targetEventId && r.eventId !== targetEventId) continue
      const key = `${r.eventId || ''}:${formatConflictLevelToken(r)}:${r.matchNumber}:${r.teamNumber}`
      const grp = groups.get(key)
      const isConflicted = !r.isDeleted && Boolean(grp && grp.records.length > 1)
      if (Boolean(r.isConflict) !== isConflicted) {
        r.isConflict = isConflicted
      }
      if (isConflicted && grp) {
        const recordIds = grp.records.map(x => x.id).sort()
        const signature = recordIds.join(',')
        if (notifiedConflictSignatureByCoord.get(key) !== signature && !newlyConflicted.has(key)) {
          newlyConflicted.set(key, {
            key,
            eventId: grp.eventId,
            level: grp.level,
            matchNumber: grp.matchNumber,
            teamNumber: grp.teamNumber,
            scoutIds: Array.from(grp.scouts).filter(Boolean),
            recordIds,
            isMultiScout: grp.scouts.size > 1
          })
        }
      } else if (!isConflicted && notifiedConflictSignatureByCoord.has(key)) {
        notifiedConflictSignatureByCoord.delete(key)
      }
    }
    return Array.from(newlyConflicted.values())
  }

  function resolveCurrentUserIdForAlerts(): string {
    try {
      const uid = useUserStore().userId
      if (uid) return uid
    } catch {}
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem('scoutingpro-user')
        if (raw) {
          const parsed = JSON.parse(raw)
          if (typeof parsed?.id === 'string' && parsed.id) return parsed.id
        }
      } catch {}
    }
    return ''
  }

  function isCurrentUserHostForEvent(evId: string, currentUserId: string): boolean {
    try {
      const eventStore = useEventStore()
      if (eventStore.isHost && (!evId || !eventStore.currentEvent?.id || eventStore.currentEvent.id === evId)) {
        return true
      }
      if (currentUserId && evId && eventStore.events.some(e => e.id === evId && e.hostId === currentUserId)) {
        return true
      }
    } catch {}
    return false
  }

  function emitInboxAlertsForConflictCoords(alerts: DerivedConflictCoord[]): void {
    if (alerts.length === 0) return
    const currentUserId = resolveCurrentUserIdForAlerts()
    for (const alert of alerts) {
      // Why: alert only involved authors and the event Host so bystander scouts never get
      // Inbox spam for matches they did not scout; when unauthenticated (lightweight unit tests)
      // allow alerting so conflict logic stays directly testable.
      if (
        currentUserId &&
        !alert.scoutIds.includes(currentUserId) &&
        !isCurrentUserHostForEvent(alert.eventId, currentUserId)
      ) {
        continue
      }
      const signature = alert.recordIds.join(',')
      if (notifiedConflictSignatureByCoord.get(alert.key) === signature) {
        continue
      }
      notifiedConflictSignatureByCoord.set(alert.key, signature)
      try {
        // Why: deterministic ID deduplicates repeated fetchRecords/reload cycles in InboxStore.
        useInboxStore().addMessage({
          id: `conflict:${alert.key}:${signature}`,
          title: i18n.global.t('toast.conflict_detected_title', {
            match: String(alert.matchNumber),
            team: String(alert.teamNumber)
          }),
          body: alert.isMultiScout
            ? i18n.global.t('toast.conflict_detected_body')
            : i18n.global.t('toast.duplicate_self_detected_body'),
          type: 'conflict',
          conflictMatchNumber: alert.matchNumber,
          conflictTeamNumber: alert.teamNumber,
          conflictTournamentLevel: alert.level,
          eventId: alert.eventId
        })
      } catch (e) {
        console.warn('[RecordStore] Failed to post conflict message to inbox:', e)
      }
    }
  }

  // --- save a new record locally ---
  async function addRecord(record: ScoutingRecord): Promise<{ success: boolean, recordsToPush: ScoutingRecord[] }> {
    const idx = records.value.findIndex(r => r.id === record.id)

    // 用户显式编辑永远更新时间戳和状态
    record.updatedAt = new Date().toISOString()
    record.syncStatus = 'PENDING'
    record.version = (record.version || 0) + 1  // 每次编辑递增版本号

    if (idx >= 0) {
      records.value[idx] = record
    } else {
      records.value.push(record)
    }

    // Why: online second submitter must also receive the conflict Inbox alert immediately
    // rather than discarding refreshDerivedConflictsLocal()'s return value.
    const newConflictCoords = refreshDerivedConflictsLocal(record.eventId)
    emitInboxAlertsForConflictCoords(newConflictCoords)
    const recordsToPush: ScoutingRecord[] = [record]

    // Clear prior signature before mutating/re-signing so unsigned edits never retain a stale signature.
    delete record.authorPubKey
    delete record.authorSig
    await signScoutingRecordWithDeviceKey(record)

    try {
      const [{ useEventStore }, { useConnectionStore }] = await Promise.all([
        import('@/stores/events'),
        import('@/stores/connection')
      ])
      const eventStore = useEventStore()
      const connStore = useConnectionStore()
      const hasLocalBackend = hasLocalHostStorage()
      const isAuthoritativeHost = Boolean(eventStore.isHost && !connStore.isStandbyHost)
      const crdtHandle = record.eventId ? getExistingEventCrdt(record.eventId) : undefined
      const crdtTransportOn = Boolean(record.eventId && isCrdtTransportActive(record.eventId))

      if (isAuthoritativeHost) {
        if (crdtHandle) {
          withLocalCrdtWrite(record.eventId, () => {
            writeScoutingRecordToCrdt(crdtHandle.store, record)
          })
        }
        if (hasLocalBackend) {
          await saveRecord(record)
        }
        record.syncStatus = 'SYNCED'
      } else {
        // 非主机客户端（手机端/从机/静态托管）：CRDT 传输在线或 Host 落库后标记 SYNCED；离线严格保持 PENDING
        if (crdtHandle) {
          withLocalCrdtWrite(record.eventId, () => {
            writeScoutingRecordToCrdt(crdtHandle.store, record)
          })
        }
        record.syncStatus = crdtTransportOn ? 'SYNCED' : 'PENDING'
        if (hasLocalBackend) {
          try {
            await saveRecord(record)
          } catch {
            // 离线环境静默忽略，由 WebRTC / CRDT 链路接管
          }
        }
      }
      flushStorage()
      return { success: true, recordsToPush }
    } catch (e: any) {
      error.value = e.message ?? 'Failed to save record'
      const crdtHandle = record.eventId ? getExistingEventCrdt(record.eventId) : undefined
      if (crdtHandle) {
        withLocalCrdtWrite(record.eventId, () => {
          writeScoutingRecordToCrdt(crdtHandle.store, record)
        })
      }
      flushStorage()
      // It's still successfully stored locally, will be synced via WebRTC / CRDT
      return { success: true, recordsToPush }
    }
  }

  // --- soft delete (tombstone) a record ---
  async function deleteRecord(recordId: string): Promise<{ success: boolean, recordsToPush: ScoutingRecord[] }> {
    const target = records.value.find(r => r.id === recordId)
    if (!target) return { success: false, recordsToPush: [] }

    target.isDeleted = true
    target.updatedAt = new Date().toISOString()
    target.version = (target.version || 0) + 1
    target.syncStatus = 'PENDING'

    // Clear prior signature before re-signing tombstone so HTTP/non-WebCrypto deletes never leave stale sigs.
    delete target.authorPubKey
    delete target.authorSig
    await signScoutingRecordWithDeviceKey(target)
    refreshDerivedConflictsLocal(target.eventId)
    const recordsToPush = [target]

    try {
      const [{ useEventStore }, { useConnectionStore }] = await Promise.all([
        import('@/stores/events'),
        import('@/stores/connection')
      ])
      const eventStore = useEventStore()
      const connStore = useConnectionStore()
      const hasLocalBackend = hasLocalHostStorage()
      const isAuthoritativeHost = Boolean(eventStore.isHost && !connStore.isStandbyHost)
      const crdtHandle = target.eventId ? getExistingEventCrdt(target.eventId) : undefined
      const crdtTransportOn = Boolean(target.eventId && isCrdtTransportActive(target.eventId))

      if (crdtHandle) {
        withLocalCrdtWrite(target.eventId, () => {
          writeScoutingRecordToCrdt(crdtHandle.store, target)
        })
      }
      if (isAuthoritativeHost) {
        if (hasLocalBackend) {
          await saveRecord(target)
        }
        target.syncStatus = 'SYNCED'
      } else {
        target.syncStatus = crdtTransportOn ? 'SYNCED' : 'PENDING'
        if (hasLocalBackend) {
          saveRecord(target).catch(() => {})
        }
      }
    } catch (e) {
      console.warn('[RecordStore] Failed to sync deleted tombstone to backend:', e)
    }

    flushStorage()
    return { success: true, recordsToPush }
  }

  function syncRecordsFromCrdt(eventId: string) {
    if (!eventId) return
    const handle = getExistingEventCrdt(eventId)
    if (!handle) return
    const crdtRecs = readScoutingRecordsFromCrdt(handle.store, eventId)
    const transportActive = isCrdtTransportActive(eventId)
    const prevStatusById = new Map<string, ScoutingRecord['syncStatus']>()
    for (const r of records.value) {
      if (!r.eventId || r.eventId === eventId) {
        prevStatusById.set(r.id, r.syncStatus)
      }
    }

    const otherEvents = records.value.filter((r) => r.eventId && r.eventId !== eventId)
    const projected = crdtRecs.map((rec) => {
      if (!transportActive && prevStatusById.get(rec.id) === 'PENDING') {
        return { ...rec, syncStatus: 'PENDING' as const }
      }
      return rec
    })
    records.value = [...otherEvents, ...projected]

    const newCoords = refreshDerivedConflictsLocal(eventId)
    emitInboxAlertsForConflictCoords(newCoords)
    flushStorage()
  }

  // --- bulk upsert from peer sync ---
  async function bulkSync(incoming: ScoutingRecord[]): Promise<ScoutingRecord[]> {
    const acceptedRecords: ScoutingRecord[] = []
    const touchedEventIds = new Set<string>()

    for (const inc of incoming) {
      const idx = records.value.findIndex((r) => r.id === inc.id)
      let savedLocal: ScoutingRecord | null = null

      if (idx >= 0) {
        const local = records.value[idx]
        if (local) {
          const incV = inc.version || 0
          const localV = local.version || 0

          const shouldAccept = incV > localV ||
            (incV === localV && parseTimestampMs(inc.updatedAt) > parseTimestampMs(local.updatedAt))

          if (shouldAccept) {
            records.value[idx] = inc
            savedLocal = records.value[idx] ?? null
          } else if (incV === localV && inc.updatedAt === local.updatedAt && inc.syncStatus === 'SYNCED' && local.syncStatus !== 'SYNCED') {
            local.syncStatus = 'SYNCED'
            savedLocal = local
          }
        }
      } else {
        records.value.push(inc)
        savedLocal = inc
      }

      if (savedLocal) {
        acceptedRecords.push(savedLocal)
        if (savedLocal.eventId) touchedEventIds.add(savedLocal.eventId)
      }
    }

    const newCoords = refreshDerivedConflictsLocal()
    emitInboxAlertsForConflictCoords(newCoords)

    for (const eid of touchedEventIds) {
      const crdtHandle = getExistingEventCrdt(eid)
      if (crdtHandle) {
        withLocalCrdtWrite(eid, () => {
          crdtHandle.store.transaction(() => {
            for (const rec of acceptedRecords) {
              if (rec.eventId === eid) {
                writeScoutingRecordToCrdt(crdtHandle.store, rec)
              }
            }
          })
        })
      }
    }

    // 非 Host 端（Client 本地独立模式）自存自己名下产生的新记录
    const [{ useEventStore }, { useUserStore }] = await Promise.all([
      import('@/stores/events'),
      import('@/stores/user')
    ])
    const eventStore = useEventStore()
    const userStore = useUserStore()
    if (!eventStore.isHost && userStore.userId) {
      const toSync = acceptedRecords.filter(r => r.scoutId === userStore.userId || Boolean(r.authorPubKey && r.authorSig))
      if (toSync.length > 0) {
        try {
          await syncRecords(toSync)
        } catch (e: any) {
          console.warn('[bulkSync] Failed to persist records locally:', e)
        }
      }
    }

    return acceptedRecords
  }

  // --- mark records as synced locally ---
  async function markSynced(ids: string[]) {
    let changed = false
    for (const id of ids) {
      const r = records.value.find((r) => r.id === id)
      if (r && r.syncStatus !== 'SYNCED') {
        r.syncStatus = 'SYNCED'
        changed = true
      }
    }
    if (changed) {
      flushStorage()
    }
    if (hasLocalHostStorage()) {
      try {
        await markRecordsSynced(ids)
      } catch {
        // 后端更新失败不影响前端
      }
    }
  }

  // --- update a pending record (local edit) ---
  async function updateRecord(record: ScoutingRecord): Promise<{ success: boolean, recordsToPush: ScoutingRecord[] }> {
    // Re-save via the same POST endpoint (upsert by id)
    return addRecord(record)
  }

  async function banTeam(eventId: string, teamNumber: number) {
    if (!bannedTeams.value.includes(teamNumber)) {
      bannedTeams.value.push(teamNumber)
      flushStorage()
    }
    await apiBanTeam(eventId, teamNumber)
  }

  async function unbanTeam(eventId: string, teamNumber: number) {
    bannedTeams.value = bannedTeams.value.filter((num) => num !== teamNumber)
    flushStorage()
    await apiUnbanTeam(eventId, teamNumber)
  }

  // --- Custom Team Tags ---
  function syncTagsFromCrdt(eventId: string) {
    if (!eventId) return
    const handle = getExistingEventCrdt(eventId)
    if (!handle) return
    const crdtTags = readTeamTagsFromCrdt(handle.store, eventId)
    const otherEventsTags = teamTags.value.filter((t) => t.eventId !== eventId)
    teamTags.value = [...otherEventsTags, ...crdtTags]
    flushStorage()
  }

  async function fetchTags(eventId: string) {
    try {
      const tags = await apiFetchEventTags(eventId)
      if (Array.isArray(tags)) {
        const normalizedTags = tags
          .filter((t) => !t.eventId || t.eventId === eventId)
          .map((t) => ({ ...t, eventId }))
        const otherEventsTags = teamTags.value.filter((t) => t.eventId !== eventId)
        teamTags.value = [...otherEventsTags, ...normalizedTags]
        flushStorage()
      }
    } catch (e: any) {
      if (teamTags.value.every((t) => t.eventId !== eventId)) {
        const storedTags = loadFromStorage<TeamTagItem[]>('scoutingpro_tags', [])
        const cachedForEvent = Array.isArray(storedTags)
          ? storedTags.filter((t) => t && t.eventId === eventId)
          : []
        if (cachedForEvent.length > 0) {
          const otherTags = teamTags.value.filter((t) => t.eventId !== eventId)
          teamTags.value = [...otherTags, ...cachedForEvent]
        }
      }
      console.warn('Failed to fetch event tags from backend (using local cached tags):', e)
    }
  }

  async function addTag(
    eventId: string,
    teamNumber: number,
    tag: string,
    color?: string,
    isPreset?: boolean
  ): Promise<{ success: boolean; tag?: TeamTagItem; error?: string }> {
    const crdtHandle = getExistingEventCrdt(eventId)
    let saved: TeamTagItem
    try {
      const apiSaved = await apiAddTeamTag(eventId, teamNumber, tag, color, isPreset)
      if (!apiSaved || typeof apiSaved !== 'object' || Array.isArray(apiSaved) || !apiSaved.tag) {
        throw new Error('Static/offline tag fallback')
      }
      saved = apiSaved
    } catch (e: any) {
      // Why: authoritative 4xx rejections (e.g., 400 max tags, 403 permission) must NOT be swallowed
      // into offline CRDT fallback, otherwise client state permanently diverges from Host/H2.
      const status = Number(e?.status || 0)
      if (status >= 400 && status < 500) {
        return { success: false, error: e.message || 'Failed to add tag' }
      }
      if (!crdtHandle) {
        console.error('Failed to add tag:', e)
        return { success: false, error: e.message || 'Failed to add tag' }
      }
      const norm = normalizeTagName(tag) || tag.trim()
      let currentUserId: string | undefined
      try {
        currentUserId = useUserStore().userId || undefined
      } catch {}
      saved = {
        id: `${eventId}_tag_${teamNumber}_${norm}`,
        eventId,
        teamNumber,
        tag: norm,
        color: ((color || 'blue') as TeamTagItem['color']),
        isPreset: Boolean(isPreset),
        ...(currentUserId ? { createdBy: currentUserId } : {})
      }
    }

    applyTagUpdate(saved, 'ADD')
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        writeTeamTagToCrdt(crdtHandle.store, { ...saved, eventId: saved.eventId || eventId }, true)
      })
    }
    if (!isCrdtTransportActive(eventId) && !crdtHandle) {
      import('@/stores/connection').then(({ useConnectionStore }) => {
        useConnectionStore().broadcastTagUpdate(saved, 'ADD')
      }).catch(() => {})
    }
    return { success: true, tag: saved }
  }

  async function removeTag(
    eventId: string,
    teamNumber: number,
    tag: string
  ): Promise<{ success: boolean; error?: string }> {
    const crdtHandle = getExistingEventCrdt(eventId)
    const tagItem: TeamTagItem = { id: '', eventId, teamNumber, tag, color: 'blue', isPreset: false }

    try {
      await apiDeleteTeamTag(eventId, teamNumber, tag)
    } catch (e: any) {
      const status = Number(e?.status || 0)
      if (status >= 400 && status < 500) {
        return { success: false, error: e.message || 'Failed to remove tag' }
      }
      if (!crdtHandle) {
        console.error('Failed to remove tag:', e)
        return { success: false, error: e.message || 'Failed to remove tag' }
      }
    }

    // Write active=false once via setTeamTagActive (applyTagUpdate handles in-memory state).
    applyTagUpdate(tagItem, 'REMOVE')
    if (!isCrdtTransportActive(eventId) && !crdtHandle) {
      import('@/stores/connection').then(({ useConnectionStore }) => {
        useConnectionStore().broadcastTagUpdate(tagItem, 'REMOVE')
      }).catch(() => {})
    }
    return { success: true }
  }

  function normalizeTag(str?: string): string {
    if (!str) return ''
    if (/^[A-Za-z0-9 _#-]+$/.test(str)) {
      return str.toLowerCase()
    }
    return str
  }

  function applyTagUpdate(tag: TeamTagItem, action: 'ADD' | 'REMOVE') {
    const resolvedEid = tag.eventId || currentEventId.value || ''
    const normalizedTagItem: TeamTagItem = { ...tag, eventId: resolvedEid }
    const targetTag = normalizeTag(normalizedTagItem.tag)
    if (action === 'ADD') {
      const idx = teamTags.value.findIndex(
        t => t.eventId === normalizedTagItem.eventId && t.teamNumber === normalizedTagItem.teamNumber && normalizeTag(t.tag) === targetTag
      )
      if (idx >= 0) {
        teamTags.value[idx] = normalizedTagItem
      } else {
        teamTags.value.push(normalizedTagItem)
      }
    } else if (action === 'REMOVE') {
      teamTags.value = teamTags.value.filter(
        t => !(t.eventId === normalizedTagItem.eventId && t.teamNumber === normalizedTagItem.teamNumber && normalizeTag(t.tag) === targetTag)
      )
    }

    const eid = normalizedTagItem.eventId || currentEventId.value
    const crdtHandle = eid ? getExistingEventCrdt(eid) : undefined
    if (crdtHandle) {
      withLocalCrdtWrite(eid, () => {
        if (action === 'REMOVE') {
          setTeamTagActive(crdtHandle.store, eid || '', { ...normalizedTagItem, eventId: normalizedTagItem.eventId || eid || '' }, false)
        } else {
          writeTeamTagToCrdt(crdtHandle.store, { ...normalizedTagItem, eventId: normalizedTagItem.eventId || eid || '' }, true)
        }
      })
    }
  }

  function applyTagsFullSync(tags: TeamTagItem[], eventId?: string) {
    if (!Array.isArray(tags)) return
    const firstTag = tags[0]
    const targetEventId = eventId || (firstTag?.eventId ? firstTag.eventId : currentEventId.value)
    if (targetEventId) {
      const scopedTags = tags
        .filter((t) => !t.eventId || t.eventId === targetEventId)
        .map((t) => ({ ...t, eventId: targetEventId }))
      const otherEventsTags = teamTags.value.filter(t => t.eventId !== targetEventId)
      teamTags.value = [...otherEventsTags, ...scopedTags]
      const crdtHandle = getExistingEventCrdt(targetEventId)
      if (crdtHandle) {
        const keepRowIds = new Set(scopedTags.map((t) => teamTagRowId(t.teamNumber, t.tag)))
        withLocalCrdtWrite(targetEventId, () => {
          crdtHandle.store.transaction(() => {
            const existing = readTeamTagsFromCrdt(crdtHandle.store, targetEventId)
            for (const oldTag of existing) {
              if (!keepRowIds.has(teamTagRowId(oldTag.teamNumber, oldTag.tag))) {
                setTeamTagActive(crdtHandle.store, targetEventId, oldTag, false)
              }
            }
            for (const inc of scopedTags) {
              writeTeamTagToCrdt(crdtHandle.store, inc, true)
            }
          })
        })
      }
    } else {
      teamTags.value = tags
    }
    flushStorage()
  }

  function migrateScoutId(oldId: string, newId: string, newScoutName: string) {
    if (!oldId) return
    const effectiveNewId = newId || oldId
    const idChanged = oldId !== effectiveNewId
    let changed = false
    const migratedRecords: ScoutingRecord[] = []
    records.value = records.value.map(r => {
      if (r.scoutId === oldId) {
        changed = true
        const updated: ScoutingRecord = {
          ...r,
          scoutId: effectiveNewId,
          scoutName: newScoutName || r.scoutName,
          version: (r.version || 1) + 1,
          updatedAt: new Date().toISOString(),
          syncStatus: 'PENDING'
        }
        if (idChanged) {
          delete updated.authorPubKey
          delete updated.authorSig
        }
        migratedRecords.push(updated)
        return updated
      }
      return r
    })

    const migratedConflicts = refreshDerivedConflictsLocal()
    emitInboxAlertsForConflictCoords(migratedConflicts)
    if (changed) {
      flushStorage()
      void (async () => {
        const [{ useConnectionStore }] = await Promise.all([
          import('@/stores/connection')
        ])
        const currentUserId = useUserStore().userId
        const eventStore = useEventStore()
        const connStore = useConnectionStore()
        const isAuthoritativeHost = Boolean(eventStore.isHost && !connStore.isStandbyHost)
        // Why: Bystander scouts must never re-sign another scout's migrated records with their own key;
        // only the new owner or the authoritative Host signs and propagates back to CRDT.
        const shouldResignAndWrite = Boolean(isAuthoritativeHost || (currentUserId && currentUserId === effectiveNewId))
        if (!shouldResignAndWrite) return

        for (const rec of migratedRecords) {
          await signScoutingRecordWithDeviceKey(rec)
          const crdtHandle = rec.eventId ? getExistingEventCrdt(rec.eventId) : undefined
          if (crdtHandle) {
            withLocalCrdtWrite(rec.eventId, () => {
              writeScoutingRecordToCrdt(crdtHandle.store, rec)
            })
          }
        }
        flushStorage()
      })()
    }
  }

  function migrateEventId(oldId: string, newId: string) {
    if (!oldId || !newId || oldId === newId) return
    currentEventId.value = newId
    let changed = false
    const migratedRecIds = new Set<string>()
    records.value = records.value.map((r) => {
      if (r.eventId === oldId) {
        changed = true
        migratedRecIds.add(r.id)
        return { ...r, eventId: newId }
      }
      return r
    })
    teamTags.value = teamTags.value.map((t) => {
      if (t.eventId === oldId) {
        changed = true
        return { ...t, eventId: newId }
      }
      return t
    })
    try {
      const oldMatches = localStorage.getItem(officialMatchesStorageKey(oldId))
      if (oldMatches !== null && localStorage.getItem(officialMatchesStorageKey(newId)) === null) {
        localStorage.setItem(officialMatchesStorageKey(newId), oldMatches)
      }
      localStorage.removeItem(officialMatchesStorageKey(oldId))

      const oldAdv = localStorage.getItem(advancementStorageKey(oldId))
      if (oldAdv !== null && localStorage.getItem(advancementStorageKey(newId)) === null) {
        localStorage.setItem(advancementStorageKey(newId), oldAdv)
      }
      localStorage.removeItem(advancementStorageKey(oldId))

      const oldBanned = localStorage.getItem(bannedTeamsStorageKey(oldId))
      if (oldBanned !== null && localStorage.getItem(bannedTeamsStorageKey(newId)) === null) {
        localStorage.setItem(bannedTeamsStorageKey(newId), oldBanned)
      }
      localStorage.removeItem(bannedTeamsStorageKey(oldId))

      if (localStorage.getItem(ACTIVE_RECORDS_EVENT_KEY) === oldId) {
        localStorage.setItem(ACTIVE_RECORDS_EVENT_KEY, newId)
      }
    } catch {}
    const eventConflicts = refreshDerivedConflictsLocal(newId)
    emitInboxAlertsForConflictCoords(eventConflicts)
    if (changed) {
      flushStorage()
      void reSignEventAuthorRecords(newId, migratedRecIds)
    }
  }

  async function reSignEventAuthorRecords(targetEventId: string, onlyIds?: Set<string>): Promise<void> {
    if (!targetEventId) return
    const { getOrCreateDeviceIdentity } = await import('@/utils/identityStore')
    let localPubKey: string | undefined
    try {
      const id = await getOrCreateDeviceIdentity()
      localPubKey = id.signingPubKey
    } catch {}

    let currentUserId = ''
    let isAuthoritativeHost = false
    try {
      currentUserId = useUserStore().userId || ''
    } catch {}
    try {
      const eventStore = useEventStore()
      isAuthoritativeHost =
        Boolean(eventStore.isHost) ||
        Boolean(currentUserId && eventStore.currentEvent?.hostId === currentUserId)
    } catch {}

    // Why: a non-Host scout must never sign a teammate's unsigned record with its own keypair,
    // which binds the wrong author public key and breaks ECDSA verification on sync.
    const targetRecords = records.value.filter(
      (r) =>
        r.eventId === targetEventId &&
        (!onlyIds || onlyIds.has(r.id)) &&
        (isAuthoritativeHost || (Boolean(currentUserId) && r.scoutId === currentUserId)) &&
        (!r.authorPubKey || (localPubKey && r.authorPubKey === localPubKey))
    )
    if (targetRecords.length === 0) return

    let anyUpdated = false
    for (const rec of targetRecords) {
      const res = await signScoutingRecordWithDeviceKey(rec)
      if (res.signed) {
        anyUpdated = true
      }
    }

    const crdtHandle = getExistingEventCrdt(targetEventId)
    if (anyUpdated && crdtHandle) {
      withLocalCrdtWrite(targetEventId, () => {
        crdtHandle.store.transaction(() => {
          for (const rec of targetRecords) {
            writeScoutingRecordToCrdt(crdtHandle.store, rec)
          }
        })
      })
    }
    if (anyUpdated) {
      flushStorage()
    }
  }

  function releaseEventMemory() {
    if (saveTimeout) {
      clearTimeout(saveTimeout)
      saveTimeout = null
      if (currentEventId.value) {
        flushStorage()
      }
    }
    suppressStorageWatch = true
    try {
      records.value = records.value.filter(r => r.syncStatus === 'PENDING')
      officialMatches.value = []
      officialAdvancement.value = []
      bannedTeams.value = []
      teamTags.value = []
      notifiedConflictSignatureByCoord.clear()
      currentEventId.value = null
      error.value = null
    } finally {
      queueMicrotask(() => {
        suppressStorageWatch = false
      })
    }
  }

  function clearMemoryOnly() {
    if (saveTimeout) {
      clearTimeout(saveTimeout)
      saveTimeout = null
    }
    suppressStorageWatch = true
    try {
      records.value = []
      officialMatches.value = []
      officialAdvancement.value = []
      bannedTeams.value = []
      teamTags.value = []
      notifiedConflictSignatureByCoord.clear()
      currentEventId.value = null
      error.value = null
    } finally {
      queueMicrotask(() => {
        suppressStorageWatch = false
      })
    }
  }

  function clearRecords() {
    clearMemoryOnly()
    try {
      localStorage.removeItem('scoutingpro_records')
      localStorage.removeItem('scoutingpro_officialMatches')
      localStorage.removeItem('scoutingpro_advancement')
      localStorage.removeItem('scoutingpro_bannedTeams')
      localStorage.removeItem('scoutingpro_tags')
      localStorage.removeItem(ACTIVE_RECORDS_EVENT_KEY)
      const keysToRemove: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (
          k &&
          (k.startsWith('sp27_official_matches_') ||
            k.startsWith('sp27_advancement_') ||
            k.startsWith('sp27_banned_teams_'))
        ) {
          keysToRemove.push(k)
        }
      }
      for (const k of keysToRemove) {
        localStorage.removeItem(k)
      }
    } catch {}
  }

  const getTagsForEvent = (eventId?: string): TeamTagItem[] => {
    const eid = eventId || currentEventId.value
    if (!eid) return teamTags.value
    return teamTags.value.filter(t => t.eventId === eid)
  }

  const getTagsForTeam = (teamNumber: number, eventId?: string): TeamTagItem[] => {
    const eid = eventId || currentEventId.value
    return teamTags.value.filter(t => t.teamNumber === teamNumber && (!eid || t.eventId === eid))
  }

  async function refreshAdvancement(season: number, eventCode: string) {
    if (!season || !eventCode) return
    const targetEid = currentEventId.value
    const reqSeq = fetchSeq
    try {
      const adv = await fetchEventAdvancement(season, eventCode)
      if (currentEventId.value !== targetEid || reqSeq !== fetchSeq) return
      officialAdvancement.value = adv
      flushStorage()
    } catch (e) {
      console.warn('[refreshAdvancement] Failed to fetch advancement:', e)
    }
  }

  return {
    records,
    currentRecords,
    currentTeamTags,
    activeRecords,
    officialMatches,
    officialAdvancement,
    advancementMap,
    refreshAdvancement,
    bannedTeams,
    teamTags,
    currentEventId,
    scoutReliability,
    matchDiscrepancies,
    top5Discrepancies,
    loading,
    error,
    rankings,
    conflictCoords,
    pendingRecords,
    myRecords,
    fetchRecords,
    addRecord,
    deleteRecord,
    bulkSync,
    markSynced,
    updateRecord,
    refreshDerivedConflictsLocal,
    syncRecordsFromCrdt,
    reSignEventAuthorRecords,
    migrateScoutId,
    migrateEventId,
    banTeam,
    unbanTeam,
    fetchTags,
    addTag,
    removeTag,
    applyTagUpdate,
    applyTagsFullSync,
    syncTagsFromCrdt,
    getTagsForEvent,
    getTagsForTeam,
    purgeExpiredTombstones,
    releaseEventMemory,
    clearMemoryOnly,
    clearRecords
  }
})
