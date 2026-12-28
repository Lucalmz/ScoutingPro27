import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type {
  PitScoutingRecord,
  OfficialTeamInfo,
  UnifiedTeamItem
} from '@/types'
import { calculateBragIndex } from '@/utils/bragIndex'
import { parseTimestampMs } from '@/utils/tournament'
import {
  fetchPitRecords,
  savePitRecord as apiSavePitRecord,
  syncPitRecordsBatch,
  syncOfficialTeams,
  fetchFtcTeams,
  hasLocalHostStorage
} from '@/services/api'
import { useScheduleStore } from './schedule'
import { useRecordStore } from './records'
import { useConnectionStore } from './connection'
import { useEventStore } from './events'
import {
  getExistingEventCrdt,
  isCrdtTransportActive
} from 'prometheus-sync/crdt'
import {
  readPitRecordsFromCrdt,
  withLocalCrdtWrite,
  writePitRecordToCrdt
} from '@/services/scoutingSync'

const STORAGE_PREFIX = 'sp27_pit_'

export const usePitScoutStore = defineStore('pitScout', () => {
  const currentEventId = ref<string | null>(null)
  const records = ref<PitScoutingRecord[]>([])
  const officialTeams = ref<OfficialTeamInfo[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  let fetchSeq = 0

  // 检索与筛选状态
  const searchQuery = ref('')
  const filterDrivetrain = ref<string>('all')
  const filterRecordStatus = ref<'all' | 'recorded' | 'unrecorded'>('all')
  const sortBy = ref<'teamNumber' | 'bragAsc' | 'bragDesc' | 'scoreDesc'>('teamNumber')

  // 本地缓存存取
  function loadFromLocalStorage(eventId: string, resetMemory = true) {
    if (resetMemory) {
      records.value = []
      officialTeams.value = []
    } else {
      records.value = records.value.filter((r) => !r.eventId || r.eventId === eventId)
      officialTeams.value = officialTeams.value.filter((t) => !t.eventId || t.eventId === eventId)
    }
    try {
      const rawRecs = localStorage.getItem(`${STORAGE_PREFIX}records_${eventId}`)
      if (rawRecs) {
        const parsed = JSON.parse(rawRecs)
        if (Array.isArray(parsed)) {
          const cleaned = parsed
            .filter((r: any) => r && (!r.eventId || r.eventId === eventId))
            .map((r: any) => ({ ...r, eventId: r.eventId || eventId }))
          if (cleaned.length !== parsed.length) {
            localStorage.setItem(`${STORAGE_PREFIX}records_${eventId}`, JSON.stringify(cleaned))
          }
          if (resetMemory || records.value.length === 0) {
            records.value = cleaned
          } else {
            const memMap = new Map(records.value.map((r) => [r.teamNumber, r]))
            for (const c of cleaned) {
              if (!memMap.has(c.teamNumber)) memMap.set(c.teamNumber, c)
            }
            records.value = Array.from(memMap.values())
          }
        }
      }

      const rawTeams = localStorage.getItem(`${STORAGE_PREFIX}teams_${eventId}`)
      if (rawTeams) {
        const parsed = JSON.parse(rawTeams)
        if (Array.isArray(parsed)) {
          const cleanedTeams = parsed.filter((t: any) => t && (!t.eventId || t.eventId === eventId))
          if (cleanedTeams.length !== parsed.length) {
            localStorage.setItem(`${STORAGE_PREFIX}teams_${eventId}`, JSON.stringify(cleanedTeams))
          }
          if (resetMemory || officialTeams.value.length === 0) {
            officialTeams.value = cleanedTeams
          }
        }
      }
    } catch {
      // 忽略本地反序列化错误
    }
  }

  function saveToLocalStorage(eventId: string) {
    try {
      const scopedRecords = records.value.filter((r) => !r.eventId || r.eventId === eventId)
      const scopedTeams = officialTeams.value.filter((t) => !t.eventId || t.eventId === eventId)
      localStorage.setItem(`${STORAGE_PREFIX}records_${eventId}`, JSON.stringify(scopedRecords))
      localStorage.setItem(`${STORAGE_PREFIX}teams_${eventId}`, JSON.stringify(scopedTeams))
    } catch (e) {
      console.warn('[PitScoutStore] Failed to save to localStorage:', e)
    }
  }

  const activeRecords = computed(() => records.value.filter((r) => !r.isDeleted))

  /**
   * 响应式核心：全量赛事展位底册 (All Event Roster Teams - Unfiltered)
   * 严格以赛事参与战队为基准：FTC 官方名录、赛程表各工位战队、已有展位走访战队及战队标签
   * 【注】严禁遍历 match records (recordStore.activeRecords) 误将正赛临时战队注入走访底册导致虚增分母
   */
  const allRosterTeams = computed<UnifiedTeamItem[]>(() => {
    const scheduleStore = useScheduleStore()
    const recordStore = useRecordStore()
    const targetEventId = currentEventId.value

    // 1. 汇集赛事名录、赛程与走访数据源战队号并去重
    const teamNumberSet = new Set<number>()

    officialTeams.value.forEach((t) => {
      if ((!targetEventId || !t.eventId || t.eventId === targetEventId) && t.teamNumber > 0) teamNumberSet.add(t.teamNumber)
    })

    // 3. 收集赛程中的战队（严格校验 eventId 防止跨赛事串台）
    scheduleStore.schedules.forEach((s) => {
      if (targetEventId && s.eventId && s.eventId !== targetEventId) return
      ;[s.red1, s.red2, s.blue1, s.blue2].forEach((num) => {
        if (num && num > 0) teamNumberSet.add(num)
      })
    })

    recordStore.teamTags.forEach((t) => {
      if ((!targetEventId || t.eventId === targetEventId) && t.teamNumber > 0) teamNumberSet.add(t.teamNumber)
    })

    activeRecords.value.forEach((p) => {
      if ((!targetEventId || p.eventId === targetEventId) && p.teamNumber > 0) teamNumberSet.add(p.teamNumber)
    })

    // 4. 收集看台正赛打分记录中的队伍号（如果正赛中出现了未在底册登记的队伍，自动追加为空白待走访队伍，总数 +1）
    recordStore.activeRecords.forEach((r) => {
      if ((!targetEventId || r.eventId === targetEventId) && r.teamNumber > 0) teamNumberSet.add(r.teamNumber)
    })

    // 2. 为每支战队构建统一对象（若存在正赛记录，正常附着实战战绩与吹牛指数）
    return Array.from(teamNumberSet).map((teamNumber) => {
      const official = officialTeams.value.find((t) => t.teamNumber === teamNumber && (!targetEventId || !t.eventId || t.eventId === targetEventId))
      const pitRec = activeRecords.value.find((p) => p.teamNumber === teamNumber && (!targetEventId || p.eventId === targetEventId)) || null
      const teamMatches = recordStore.activeRecords.filter((r) => r.teamNumber === teamNumber && (!targetEventId || r.eventId === targetEventId))
      const tags = recordStore.getTagsForTeam(teamNumber, targetEventId || undefined)

      const matchCount = teamMatches.length
      const avgTotalScore = matchCount > 0
        ? Number((teamMatches.reduce((s, r) => s + (r.totalScore || 0), 0) / matchCount).toFixed(1))
        : undefined
      const maxTotalScore = matchCount > 0
        ? Math.max(...teamMatches.map((r) => r.totalScore || 0))
        : undefined

      const bragInfo = calculateBragIndex(pitRec, teamMatches)

      return {
        teamNumber,
        name: official?.nameFull || (pitRec?.robotName ? `${pitRec.robotName} (${teamNumber})` : `Team ${teamNumber}`),
        robotName: official?.robotName || pitRec?.robotName,
        city: official?.city,
        country: official?.country,
        hasPitRecord: Boolean(pitRec),
        pitRecord: pitRec,
        bragInfo,
        matchCount,
        avgTotalScore,
        maxTotalScore,
        tags
      }
    })
  })

  /**
   * UI 视图列表：在全量底册的基础上应用用户当前设置的搜索与过滤条件
   */
  const unifiedTeamList = computed<UnifiedTeamItem[]>(() => {
    let filtered = allRosterTeams.value

    if (searchQuery.value.trim()) {
      const q = searchQuery.value.trim().toLowerCase()
      filtered = filtered.filter((t) =>
        String(t.teamNumber).includes(q) ||
        t.name.toLowerCase().includes(q) ||
        (t.robotName && t.robotName.toLowerCase().includes(q)) ||
        (t.pitRecord?.chassisSize && t.pitRecord.chassisSize.toLowerCase().includes(q)) ||
        (t.pitRecord?.launcherType && t.pitRecord.launcherType.toLowerCase().includes(q)) ||
        (t.pitRecord?.flowerMechanism && t.pitRecord.flowerMechanism.toLowerCase().includes(q))
      )
    }

    if (filterDrivetrain.value !== 'all') {
      filtered = filtered.filter((t) => t.pitRecord?.drivetrainType === filterDrivetrain.value)
    }

    if (filterRecordStatus.value === 'recorded') {
      filtered = filtered.filter((t) => t.hasPitRecord)
    } else if (filterRecordStatus.value === 'unrecorded') {
      filtered = filtered.filter((t) => !t.hasPitRecord)
    }

    // 排序
    return filtered.sort((a, b) => {
      if (sortBy.value === 'teamNumber') {
        return a.teamNumber - b.teamNumber
      }
      if (sortBy.value === 'bragAsc') {
        const ratioA = a.bragInfo && a.bragInfo.tier !== 'pending' ? a.bragInfo.overallRatio : 999
        const ratioB = b.bragInfo && b.bragInfo.tier !== 'pending' ? b.bragInfo.overallRatio : 999
        return ratioA - ratioB || a.teamNumber - b.teamNumber
      }
      if (sortBy.value === 'bragDesc') {
        const ratioA = a.bragInfo && a.bragInfo.tier !== 'pending' ? a.bragInfo.overallRatio : -1
        const ratioB = b.bragInfo && b.bragInfo.tier !== 'pending' ? b.bragInfo.overallRatio : -1
        return ratioB - ratioA || a.teamNumber - b.teamNumber
      }
      if (sortBy.value === 'scoreDesc') {
        const scoreA = a.pitRecord?.claimedTotalScore ?? 0
        const scoreB = b.pitRecord?.claimedTotalScore ?? 0
        return scoreB - scoreA
      }
      return a.teamNumber - b.teamNumber
    })
  })

  /**
   * 核心防篡改修复：走访进度统计必须且只能基于未过滤的全量底册 allRosterTeams 计算，
   * 严禁与 UI 搜索框 / 筛选下拉框联动，彻底杜绝搜索时虚变为 100% 或 0% 的统计 Bug。
   */
  const stats = computed(() => {
    const total = allRosterTeams.value.length
    const recorded = allRosterTeams.value.filter((t) => t.hasPitRecord).length
    return {
      total,
      recorded,
      percentage: total > 0 ? Math.round((recorded / total) * 100) : 0
    }
  })

  function getUnifiedTeam(teamNumber: number): UnifiedTeamItem | undefined {
    return allRosterTeams.value.find((t) => t.teamNumber === teamNumber)
  }

  // --- API 与同步操作 ---

  async function fetchPitData(eventId: string) {
    const prevEventId = currentEventId.value
    const reqSeq = ++fetchSeq
    currentEventId.value = eventId
    if (prevEventId !== eventId) {
      searchQuery.value = ''
      filterDrivetrain.value = 'all'
      filterRecordStatus.value = 'all'
    }
    loading.value = true
    error.value = null
    loadFromLocalStorage(eventId, prevEventId !== eventId)

    try {
      const res = await fetchPitRecords(eventId, { includeDeleted: true })
      if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
      if (res) {
        if (Array.isArray(res.records)) {
          // 3-way merge with local records (strictly scoped to eventId); drop stale SYNCED rows absent from backend.
          const serverTeams = new Set<number>()
          const localMap = new Map<number, PitScoutingRecord>()
          for (const r of records.value) {
            if (!r.eventId || r.eventId === eventId) {
              localMap.set(r.teamNumber, { ...r, eventId: r.eventId || eventId })
            }
          }
          const mergedMap = new Map<number, PitScoutingRecord>()
          for (const rawServerRec of res.records) {
            if (rawServerRec.eventId && rawServerRec.eventId !== eventId) continue
            const serverRec: PitScoutingRecord = { ...rawServerRec, eventId: rawServerRec.eventId || eventId }
            serverTeams.add(serverRec.teamNumber)
            const local = localMap.get(serverRec.teamNumber)
            if (!local) {
              mergedMap.set(serverRec.teamNumber, serverRec)
            } else if (local.syncStatus === 'PENDING') {
              // 本地有离线编辑未提交：保留本地编辑，同时合并服务端照片 Key，防止离线照片丢失
              if (serverRec.photoKeys && serverRec.photoKeys.length > 0) {
                local.photoKeys = Array.from(new Set([...(local.photoKeys || []), ...serverRec.photoKeys]))
              }
              mergedMap.set(serverRec.teamNumber, local)
            } else if ((serverRec.version || 0) >= (local.version || 0)) {
              // 服务端版本更新或相同：采纳服务端数据，合并本地可能缓存的照片
              if (local.photoKeys && local.photoKeys.length > 0) {
                serverRec.photoKeys = Array.from(new Set([...(serverRec.photoKeys || []), ...local.photoKeys]))
              }
              mergedMap.set(serverRec.teamNumber, serverRec)
            } else {
              // 本地版本更高：保留本地并合并照片
              if (serverRec.photoKeys && serverRec.photoKeys.length > 0) {
                local.photoKeys = Array.from(new Set([...(local.photoKeys || []), ...serverRec.photoKeys]))
              }
              mergedMap.set(serverRec.teamNumber, local)
            }
          }
          for (const [teamNum, local] of localMap.entries()) {
            if (!serverTeams.has(teamNum) && local.syncStatus === 'PENDING') {
              mergedMap.set(teamNum, local)
            }
          }
          records.value = Array.from(mergedMap.values())
        }

        if (Array.isArray(res.officialTeams)) {
          officialTeams.value = res.officialTeams
            .filter((t) => !t.eventId || t.eventId === eventId)
            .map((t) => ({ ...t, eventId: t.eventId || eventId }))
        }

        saveToLocalStorage(eventId)
      }
    } catch (e: any) {
      console.warn('[PitScoutStore] Failed to fetch pit data from backend:', e.message)
    } finally {
      if (reqSeq === fetchSeq) {
        loading.value = false
      }
    }
  }

  const pendingPitRecords = computed(() => {
    return records.value.filter((r) => r.syncStatus === 'PENDING')
  })

  function syncFromCrdt(eventId: string) {
    if (!eventId) return
    if (currentEventId.value && currentEventId.value !== eventId) return
    const handle = getExistingEventCrdt(eventId)
    if (!handle) return
    const transportActive = isCrdtTransportActive(eventId)
    const prevStatusByTeam = new Map<number, PitScoutingRecord['syncStatus']>()
    for (const r of records.value) {
      if (!r.eventId || r.eventId === eventId) {
        prevStatusByTeam.set(r.teamNumber, r.syncStatus)
      }
    }
    const crdtRecs = readPitRecordsFromCrdt(handle.store, eventId)
    const activeMap = new Map<number, PitScoutingRecord>()
    for (const r of crdtRecs) {
      if (!r.eventId || r.eventId === eventId) {
        const keepPending = !transportActive && prevStatusByTeam.get(r.teamNumber) === 'PENDING'
        activeMap.set(r.teamNumber, {
          ...r,
          eventId: r.eventId || eventId,
          ...(keepPending ? { syncStatus: 'PENDING' as const } : {})
        })
      }
    }
    records.value = Array.from(activeMap.values())
    saveToLocalStorage(eventId)
  }

  async function saveRecord(record: PitScoutingRecord) {
    if (!currentEventId.value) return
    const eid = currentEventId.value

    record.eventId = eid
    record.version = (record.version || 0) + 1
    record.updatedAt = new Date().toISOString()
    record.syncStatus = 'PENDING'

    const crdtHandle = getExistingEventCrdt(eid)
    if (crdtHandle) {
      withLocalCrdtWrite(eid, () => {
        writePitRecordToCrdt(crdtHandle.store, record)
      })
      const merged = readPitRecordsFromCrdt(crdtHandle.store, eid).find(
        (r) => r.teamNumber === record.teamNumber
      )
      if (merged) {
        Object.assign(record, merged, { syncStatus: record.syncStatus })
      }
    }

    const idx = records.value.findIndex((r) => r.teamNumber === record.teamNumber)
    if (idx >= 0) {
      records.value[idx] = record
    } else {
      records.value.push(record)
    }

    saveToLocalStorage(eid)

    // 局域网 DataChannel 增量广播（CRDT 通道或本地 CRDT 实例激活时由 TinyBase 自动增量同步，跳过全量覆盖消息）
    try {
      const connStore = useConnectionStore()
      if (connStore.rtcService && !isCrdtTransportActive(eid) && !crdtHandle) {
        connStore.rtcService.sendMessage({
          type: 'PIT_SCOUT_UPDATE',
          record
        })
      }
    } catch (e) {
      console.warn('[PitScoutStore] Failed to broadcast pit update:', e)
    }

    // 本地 / Host 后端落盘
    try {
      const eventStore = useEventStore()
      const connStore = useConnectionStore()
      const isAuthoritativeHost = Boolean(eventStore.isHost && !connStore.isStandbyHost)
      if (hasLocalHostStorage()) {
        await apiSavePitRecord(eid, record)
        record.syncStatus = 'SYNCED'
      } else if (isAuthoritativeHost) {
        record.syncStatus = 'SYNCED'
      } else {
        record.syncStatus = 'PENDING'
      }
      saveToLocalStorage(eid)
    } catch (e) {
      console.warn('[PitScoutStore] Saved locally, backend sync deferred:', e)
    }
  }

  async function softDeleteRecord(eventId: string, teamNumber: number): Promise<boolean> {
    const eid = eventId || currentEventId.value
    if (!eid || !teamNumber) return false

    const idx = records.value.findIndex(
      (r) => r.teamNumber === teamNumber && (!r.eventId || r.eventId === eid)
    )
    if (idx < 0) return false
    const existing = records.value[idx]!

    const tombstone: PitScoutingRecord = {
      ...existing,
      eventId: existing.eventId || eid,
      isDeleted: true,
      version: (existing.version || 0) + 1,
      updatedAt: new Date().toISOString(),
      syncStatus: 'PENDING'
    }

    const crdtHandle = getExistingEventCrdt(eid)
    if (crdtHandle) {
      withLocalCrdtWrite(eid, () => {
        writePitRecordToCrdt(crdtHandle.store, tombstone)
      })
    }

    records.value[idx] = tombstone
    saveToLocalStorage(eid)

    try {
      const connStore = useConnectionStore()
      if (connStore.rtcService && !isCrdtTransportActive(eid) && !crdtHandle) {
        connStore.rtcService.sendMessage({
          type: 'PIT_SCOUT_UPDATE',
          record: tombstone
        })
      }
    } catch (e) {
      console.warn('[PitScoutStore] Failed to broadcast pit soft-delete:', e)
    }

    try {
      const eventStore = useEventStore()
      const connStore = useConnectionStore()
      const isAuthoritativeHost = Boolean(eventStore.isHost && !connStore.isStandbyHost)
      if (hasLocalHostStorage()) {
        await apiSavePitRecord(eid, tombstone)
        tombstone.syncStatus = 'SYNCED'
        saveToLocalStorage(eid)
      } else if (isAuthoritativeHost) {
        tombstone.syncStatus = 'SYNCED'
        saveToLocalStorage(eid)
      }
    } catch (e) {
      console.warn('[PitScoutStore] Soft-deleted locally, backend sync deferred:', e)
    }

    return true
  }

  async function flushPendingPitRecords(targetEventId?: string) {
    const eid = targetEventId || currentEventId.value
    if (!eid) return
    const pending = records.value.filter((r) => r.syncStatus === 'PENDING' && (!r.eventId || r.eventId === eid))
    if (pending.length === 0) return

    console.log(`[PitScoutStore] Flushing ${pending.length} pending pit records for event ${eid}...`)

    if (hasLocalHostStorage()) {
      try {
        await syncPitRecordsBatch(eid, pending)
        for (const rec of pending) {
          rec.syncStatus = 'SYNCED'
        }
        saveToLocalStorage(eid)
        console.log(`[PitScoutStore] Successfully flushed ${pending.length} pit records via HTTP API`)
      } catch (e) {
        console.warn('[PitScoutStore] HTTP batch flush deferred/failed:', e)
      }
    } else {
      const eventStore = useEventStore()
      const connStore = useConnectionStore()
      if (eventStore.isHost && !connStore.isStandbyHost) {
        for (const rec of pending) {
          rec.syncStatus = 'SYNCED'
        }
        saveToLocalStorage(eid)
        return
      }
    }

    if (isCrdtTransportActive(eid) || getExistingEventCrdt(eid)) {
      return
    }

    try {
      const connStore = useConnectionStore()
      if (connStore.rtcService && connStore.status === 'connected') {
        await connStore.rtcService.sendMessage({
          type: 'PIT_SCOUT_BATCH_SYNC',
          records: pending
        })
        console.log(`[PitScoutStore] Broadcasted ${pending.length} pit records via DataChannel, awaiting Host ACK`)
      }
    } catch (e) {
      console.warn('[PitScoutStore] WebRTC DataChannel batch broadcast failed:', e)
    }
  }

  function applyRemoteUpdate(record: PitScoutingRecord) {
    if (!record || !record.teamNumber) return
    if (currentEventId.value && record.eventId && record.eventId !== currentEventId.value) return
    const normalizedRecord: PitScoutingRecord =
      currentEventId.value && !record.eventId ? { ...record, eventId: currentEventId.value } : record

    const idx = records.value.findIndex((r) => r.teamNumber === normalizedRecord.teamNumber)
    if (idx >= 0) {
      const local = records.value[idx]
      if (local) {
        // 如果本地有正在等待同步的更改，且版本更高或相同，保留本地编辑，仅合并照片
        if (local.syncStatus === 'PENDING' && (local.version || 0) >= (normalizedRecord.version || 0)) {
          if (normalizedRecord.photoKeys && normalizedRecord.photoKeys.length > 0) {
            local.photoKeys = Array.from(new Set([...(local.photoKeys || []), ...normalizedRecord.photoKeys]))
            if (currentEventId.value) saveToLocalStorage(currentEventId.value)
          }
          return
        }

        const shouldAccept = (normalizedRecord.version || 0) > (local.version || 0) ||
          ((normalizedRecord.version || 0) === (local.version || 0) && parseTimestampMs(normalizedRecord.updatedAt) >= parseTimestampMs(local.updatedAt))
        if (shouldAccept) {
          // 合并本地可能拍摄的照片 key，防止覆盖
          if (local.photoKeys && local.photoKeys.length > 0) {
            normalizedRecord.photoKeys = Array.from(new Set([...(normalizedRecord.photoKeys || []), ...local.photoKeys]))
          }
          normalizedRecord.syncStatus = 'SYNCED'
          records.value[idx] = normalizedRecord
        } else {
          // 拒绝已过时的旧版本更新，禁止污染本地与远程数据库
          return
        }
      }
    } else {
      normalizedRecord.syncStatus = 'SYNCED'
      records.value.push(normalizedRecord)
    }

    if (currentEventId.value) {
      const crdtHandle = getExistingEventCrdt(currentEventId.value)
      if (crdtHandle) {
        const storedRec = records.value.find((r) => r.teamNumber === normalizedRecord.teamNumber)
        if (storedRec) {
          withLocalCrdtWrite(currentEventId.value, () => {
            writePitRecordToCrdt(crdtHandle.store, storedRec)
          })
        }
      }
      saveToLocalStorage(currentEventId.value)

      // Host 端收到客户端推送时，自动批量落盘
      const eventStore = useEventStore()
      if (eventStore.isHost) {
        apiSavePitRecord(currentEventId.value, normalizedRecord).catch((err) => {
          console.warn('[PitScoutStore Host] Failed to persist incoming remote pit record:', err)
        })
      }
    }
  }

  function applyFullSync(incomingRecords: PitScoutingRecord[]) {
    if (!Array.isArray(incomingRecords)) return
    const activeEid = currentEventId.value
    const scopedIncoming = activeEid
      ? incomingRecords
          .filter((r) => r && (!r.eventId || r.eventId === activeEid))
          .map((r) => (r.eventId ? r : { ...r, eventId: activeEid }))
      : incomingRecords

    const map = new Map(records.value.map((r) => [r.teamNumber, r]))
    for (const inc of scopedIncoming) {
      const cur = map.get(inc.teamNumber)
      if (!cur) {
        inc.syncStatus = 'SYNCED'
        map.set(inc.teamNumber, inc)
      } else {
        const curIsPending = cur.syncStatus === 'PENDING'
        const incV = inc.version || 0
        const curV = cur.version || 0
        const incTime = parseTimestampMs(inc.updatedAt)
        const curTime = parseTimestampMs(cur.updatedAt)

        if (curIsPending) {
          const shouldAccept = incV > curV || (incV === curV && incTime > curTime)
          if (shouldAccept) {
            if (cur.photoKeys && cur.photoKeys.length > 0) {
              inc.photoKeys = Array.from(new Set([...(inc.photoKeys || []), ...cur.photoKeys]))
            }
            inc.syncStatus = 'SYNCED'
            map.set(inc.teamNumber, inc)
          } else {
            if (inc.photoKeys && inc.photoKeys.length > 0) {
              cur.photoKeys = Array.from(new Set([...(cur.photoKeys || []), ...inc.photoKeys]))
            }
          }
        } else {
          const shouldAccept = incV > curV || (incV === curV && incTime >= curTime)
          if (shouldAccept) {
            if (cur.photoKeys && cur.photoKeys.length > 0) {
              inc.photoKeys = Array.from(new Set([...(inc.photoKeys || []), ...cur.photoKeys]))
            }
            inc.syncStatus = 'SYNCED'
            map.set(inc.teamNumber, inc)
          } else {
            if (inc.photoKeys && inc.photoKeys.length > 0) {
              cur.photoKeys = Array.from(new Set([...(cur.photoKeys || []), ...inc.photoKeys]))
            }
          }
        }
      }
    }
    records.value = Array.from(map.values())

    if (currentEventId.value) {
      const crdtHandle = getExistingEventCrdt(currentEventId.value)
      if (crdtHandle) {
        const eid = currentEventId.value
        withLocalCrdtWrite(eid, () => {
          crdtHandle.store.transaction(() => {
            for (const rec of records.value) {
              if (!rec.eventId || rec.eventId === eid) {
                writePitRecordToCrdt(crdtHandle.store, { ...rec, eventId: rec.eventId || eid })
              }
            }
          })
        })
      }
      saveToLocalStorage(currentEventId.value)
    }
  }

  async function syncFtcRoster(season: number, eventCode: string) {
    const targetEid = currentEventId.value
    if (!targetEid || !eventCode) return
    loading.value = true
    try {
      const fetched = await fetchFtcTeams(season, eventCode)
      if (currentEventId.value !== targetEid) return
      if (Array.isArray(fetched) && fetched.length > 0) {
        const stamped = fetched.map((t) => ({ ...t, eventId: t.eventId || targetEid }))
        officialTeams.value = stamped
        saveToLocalStorage(targetEid)

        // 落盘到后端
        await syncOfficialTeams(targetEid, stamped)

        // WebRTC 广播给同赛事房间内的其他侦察员
        const connStore = useConnectionStore()
        if (connStore.rtcService) {
          connStore.rtcService.sendMessage({
            type: 'OFFICIAL_ROSTER_SYNC',
            teams: stamped
          })
        }
      }
    } catch (e: any) {
      if (currentEventId.value === targetEid) {
        error.value = e.message || 'Failed to sync FTC official roster'
      }
      throw e
    } finally {
      if (currentEventId.value === targetEid) {
        loading.value = false
      }
    }
  }

  function applyOfficialRosterSync(teams: OfficialTeamInfo[]) {
    if (Array.isArray(teams) && teams.length > 0) {
      const activeEid = currentEventId.value
      const scoped = activeEid
        ? teams
            .filter((t) => !t.eventId || t.eventId === activeEid)
            .map((t) => ({ ...t, eventId: t.eventId || activeEid }))
        : teams
      officialTeams.value = scoped
      if (activeEid) {
        saveToLocalStorage(activeEid)
      }
    }
  }

  function migrateScoutId(oldScoutId: string, newScoutId: string, newScoutName?: string) {
    if (!oldScoutId) return
    const effectiveNewId = newScoutId || oldScoutId
    let changed = false
    records.value = records.value.map((r) => {
      if (r.scoutId === oldScoutId) {
        changed = true
        return {
          ...r,
          scoutId: effectiveNewId,
          scoutName: newScoutName || r.scoutName,
          version: (r.version || 1) + 1,
          updatedAt: new Date().toISOString(),
          syncStatus: 'PENDING' as const
        }
      }
      return r
    })
    if (changed && currentEventId.value) {
      const eid = currentEventId.value
      const crdtHandle = getExistingEventCrdt(eid)
      if (crdtHandle) {
        withLocalCrdtWrite(eid, () => {
          crdtHandle.store.transaction(() => {
            for (const r of records.value) {
              if (r.scoutId === effectiveNewId && (!r.eventId || r.eventId === eid)) {
                writePitRecordToCrdt(crdtHandle.store, { ...r, eventId: r.eventId || eid }, { syncPhotoKeys: false })
              }
            }
          })
        })
      }
      saveToLocalStorage(eid)
    }
  }

  function markSynced(teamNumbers: number[]) {
    if (!Array.isArray(teamNumbers) || teamNumbers.length === 0) return
    const set = new Set(teamNumbers)
    let changed = false
    for (const r of records.value) {
      if (set.has(r.teamNumber) && r.syncStatus !== 'SYNCED') {
        r.syncStatus = 'SYNCED'
        changed = true
      }
    }
    if (changed && currentEventId.value) {
      saveToLocalStorage(currentEventId.value)
    }
  }

  function migrateEventId(oldId: string, newId: string) {
    if (!oldId || !newId || oldId === newId) return
    currentEventId.value = newId
    let changed = false
    for (const r of records.value) {
      if (r.eventId === oldId) {
        r.eventId = newId
        changed = true
      }
    }
    if (changed) {
      saveToLocalStorage(newId)
    }
  }

  function clearLocalCache() {
    records.value = []
    officialTeams.value = []
    currentEventId.value = null
    searchQuery.value = ''
    error.value = null
  }

  return {
    currentEventId,
    records,
    officialTeams,
    loading,
    error,
    searchQuery,
    filterDrivetrain,
    filterRecordStatus,
    sortBy,
    activeRecords,
    allRosterTeams,
    unifiedTeamList,
    stats,
    getUnifiedTeam,
    fetchPitData,
    saveRecord,
    softDeleteRecord,
    flushPendingPitRecords,
    pendingPitRecords,
    applyRemoteUpdate,
    applyFullSync,
    applyPitFullSync: applyFullSync,
    syncFtcRoster,
    applyOfficialRosterSync,
    migrateScoutId,
    markSynced,
    migrateEventId,
    syncFromCrdt,
    clearLocalCache
  }
})
