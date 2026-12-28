import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { MatchScheduleItem, ScoutAssignment, StationType, OfficialMatch } from '@/types'
import {
  fetchEventSchedule,
  saveScheduleBatch,
  clearEventSchedule,
  saveScoutAssignments,
  hasLocalHostStorage
} from '@/services/api'
import { useConnectionStore } from './connection'
import {
  getMatchCompositeKey,
  getTournamentLevelOrder,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { i18n } from '@/i18n'
import {
  getExistingEventCrdt,
  isCrdtTransportActive
} from 'prometheus-sync/crdt'
import {
  CRDT_TABLES,
  assignmentRowId,
  readAssignmentsFromCrdt,
  readSchedulesFromCrdt,
  scheduleRowId,
  setChangedCells,
  withLocalCrdtWrite,
  writeAssignmentToCrdt,
  writeScheduleToCrdt
} from '@/services/scoutingSync'

function stationRank(station?: string): number {
  const s = (station || '').trim().toLowerCase()
  if (s === 'red1' || s === 'blue1') return 1
  if (s === 'red2' || s === 'blue2') return 2
  if (s === 'red3' || s === 'blue3') return 3
  return 99
}

export function pickAllianceStarters(
  teams: OfficialMatch['teams'],
  alliance: 'Red' | 'Blue'
): [number, number] {
  const prefix = alliance.toLowerCase()
  const allianceTeams = (teams || [])
    .filter((t) => {
      const a = (t.alliance || '').toLowerCase()
      const st = (t.station || '').toLowerCase()
      return a.startsWith(prefix) || st.startsWith(prefix)
    })
    .slice()
    .sort((a, b) => stationRank(a.station) - stationRank(b.station))

  const active = allianceTeams.filter((t) => t.onField !== false)
  const starters = active.slice(0, 2)
  if (starters.length < 2) {
    for (const candidate of allianceTeams) {
      if (starters.length >= 2) break
      if (!starters.includes(candidate)) {
        starters.push(candidate)
      }
    }
  }
  return [Number(starters[0]?.teamNumber) || 0, Number(starters[1]?.teamNumber) || 0]
}

/**
 * Deduplicate and normalize schedule items by (tournamentLevel, series, matchNumber)
 */
export function deduplicateSchedules(list: MatchScheduleItem[]): MatchScheduleItem[] {
  if (!Array.isArray(list)) return []
  const map = new Map<string, MatchScheduleItem>()
  for (const item of list) {
    if (!item) continue
    const num = Number(item.matchNumber)
    if (isNaN(num) || num <= 0) continue

    const level = normalizeTournamentLevel(item.tournamentLevel)
    const series = normalizeMatchSeries(item.series, level)
    const description = typeof item.description === 'string' && item.description.trim() ? item.description.trim() : null
    const key = getMatchCompositeKey(num, level, series)

    const normalized: MatchScheduleItem = {
      ...item,
      matchNumber: num,
      tournamentLevel: level,
      series,
      description,
      red1: Number(item.red1) || 0,
      red2: Number(item.red2) || 0,
      blue1: Number(item.blue1) || 0,
      blue2: Number(item.blue2) || 0
    }

    const existing = map.get(key)
    map.set(key, existing ? {
      ...existing,
      ...normalized,
      description: normalized.description ?? existing.description ?? null,
      scoreRedFinal: normalized.scoreRedFinal ?? existing.scoreRedFinal,
      scoreBlueFinal: normalized.scoreBlueFinal ?? existing.scoreBlueFinal,
      red1: normalized.red1 || existing.red1,
      red2: normalized.red2 || existing.red2,
      blue1: normalized.blue1 || existing.blue1,
      blue2: normalized.blue2 || existing.blue2
    } : normalized)
  }
  return Array.from(map.values()).sort((a, b) => {
    const diffLevel = getTournamentLevelOrder(a.tournamentLevel) - getTournamentLevelOrder(b.tournamentLevel)
    if (diffLevel !== 0) return diffLevel
    const diffSeries = (a.series || 0) - (b.series || 0)
    if (diffSeries !== 0) return diffSeries
    return a.matchNumber - b.matchNumber
  })
}

export const useScheduleStore = defineStore('schedule', () => {
  const currentEventId = ref<string | null>(null)
  const schedules = ref<MatchScheduleItem[]>([])
  // key: `${matchNumber}_${station}`
  const assignments = ref<Record<string, ScoutAssignment>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)
  let fetchSeq = 0

  // 划选集合与划选状态 (Mouse drag / wheel selection)
  const selectedMatches = ref<Set<string | number>>(new Set())
  const isDraggingSelection = ref(false)
  const dragAnchorMatch = ref<number | null>(null)
  const dragTargetMatch = ref<number | null>(null)
  const dragLevel = ref<string>('QUALIFICATION')
  const dragAnchorSeries = ref<number>(0)

  const sortedSchedules = computed(() => {
    return deduplicateSchedules(schedules.value)
  })

  const selectedCount = computed(() => selectedMatches.value.size)

  function getMatchSelectionKey(matchNumber: number | string, tournamentLevel?: string, series = 0): string {
    const level = normalizeTournamentLevel(tournamentLevel)
    const s = normalizeMatchSeries(series, level)
    return s > 0 ? `${level}_S${s}_${Number(matchNumber)}` : `${level}_${Number(matchNumber)}`
  }

  function isMatchSelected(matchNumber: number | string, tournamentLevel?: string, series = 0): boolean {
    const num = Number(matchNumber)
    const level = normalizeTournamentLevel(tournamentLevel)
    const s = normalizeMatchSeries(series, level)
    const key = getMatchSelectionKey(matchNumber, level, s)
    if (selectedMatches.value.has(key)) return true
    if (s === 0 && level === 'QUALIFICATION') {
      return selectedMatches.value.has(num) || selectedMatches.value.has(String(num))
    }
    return false
  }

  function getAssignmentKey(matchNumber: number, station: StationType, tournamentLevel?: string, series = 0): string {
    const level = normalizeTournamentLevel(tournamentLevel)
    const s = normalizeMatchSeries(series, level)
    return s > 0 ? `${level}_S${s}_${Number(matchNumber)}_${station}` : `${level}_${Number(matchNumber)}_${station}`
  }

  function getStationAssignment(matchNumber: number, station: StationType, tournamentLevel?: string, series = 0): ScoutAssignment | undefined {
    const targetLevel = normalizeTournamentLevel(tournamentLevel)
    const targetSeries = normalizeMatchSeries(series, targetLevel)
    const direct = assignments.value[getAssignmentKey(Number(matchNumber), station, targetLevel, targetSeries)]
    if (direct) return direct

    if (targetLevel === 'QUALIFICATION' && targetSeries === 0) {
      const legacy = assignments.value[`${Number(matchNumber)}_${station}`]
      if (legacy) return legacy
    }

    return Object.values(assignments.value).find(
      (a) => Number(a.matchNumber) === Number(matchNumber) &&
             a.station === station &&
             normalizeTournamentLevel(a.tournamentLevel) === targetLevel &&
             normalizeMatchSeries(a.series, targetLevel) === targetSeries
    )
  }

  /**
   * 当前 Scout 用户被指派的所有任务
   */
  const myAssignments = computed(() => {
    return (scoutId: string) => {
      if (!scoutId) return []
      const list: Array<{
        matchNumber: number
        station: StationType
        teamNumber: number
        assignment: ScoutAssignment
        schedule?: MatchScheduleItem
      }> = []

      const schedMap = new Map<string, MatchScheduleItem>()
      for (const s of schedules.value) {
        const lvl = normalizeTournamentLevel(s.tournamentLevel)
        const ser = normalizeMatchSeries(s.series, lvl)
        schedMap.set(getMatchCompositeKey(s.matchNumber, lvl, ser), s)
      }

      for (const a of Object.values(assignments.value)) {
        if (a.scoutId === scoutId) {
          const lvl = normalizeTournamentLevel(a.tournamentLevel)
          const ser = normalizeMatchSeries(a.series, lvl)
          list.push({
            matchNumber: a.matchNumber,
            station: a.station,
            teamNumber: a.teamNumber,
            assignment: a,
            schedule: schedMap.get(getMatchCompositeKey(a.matchNumber, lvl, ser))
          })
        }
      }

      return list.sort((a, b) => {
        const diffLevel = getTournamentLevelOrder(a.assignment.tournamentLevel) - getTournamentLevelOrder(b.assignment.tournamentLevel)
        if (diffLevel !== 0) return diffLevel
        const diffSeries =
          normalizeMatchSeries(a.assignment.series, a.assignment.tournamentLevel) -
          normalizeMatchSeries(b.assignment.series, b.assignment.tournamentLevel)
        if (diffSeries !== 0) return diffSeries
        return Number(a.matchNumber) - Number(b.matchNumber)
      })
    }
  })

  // --- 本地持久化缓存 ---
  function saveToLocalStorage(eventId: string) {
    try {
      const scopedSchedules = schedules.value.filter((s) => !s.eventId || s.eventId === eventId)
      const scopedAssignments: Record<string, ScoutAssignment> = {}
      for (const [k, a] of Object.entries(assignments.value)) {
        if (a && (!a.eventId || a.eventId === eventId)) {
          scopedAssignments[k] = a
        }
      }
      localStorage.setItem(`scoutingpro27_schedule_${eventId}`, JSON.stringify(scopedSchedules))
      localStorage.setItem(`scoutingpro27_assignments_${eventId}`, JSON.stringify(scopedAssignments))
    } catch (e) {
      console.warn('[ScheduleStore] Failed to save to localStorage:', e)
    }
  }

  function loadFromLocalStorage(eventId: string, resetMemory = true): boolean {
    if (resetMemory) {
      schedules.value = []
      assignments.value = {}
    } else {
      schedules.value = schedules.value.filter((s) => !s.eventId || s.eventId === eventId)
      const keptAssign: Record<string, ScoutAssignment> = {}
      for (const [k, a] of Object.entries(assignments.value)) {
        if (a && (!a.eventId || a.eventId === eventId)) {
          keptAssign[k] = a
        }
      }
      assignments.value = keptAssign
    }
    try {
      const rawSched = localStorage.getItem(`scoutingpro27_schedule_${eventId}`)
      const rawAssign = localStorage.getItem(`scoutingpro27_assignments_${eventId}`)
      let hasData = false
      if (rawSched) {
        const parsedSched = JSON.parse(rawSched)
        if (Array.isArray(parsedSched)) {
          const scoped = parsedSched
            .filter((s: any) => s && (!s.eventId || s.eventId === eventId))
            .map((s: any) => ({ ...s, eventId: s.eventId || eventId }))
          if (scoped.length !== parsedSched.length) {
            localStorage.setItem(`scoutingpro27_schedule_${eventId}`, JSON.stringify(scoped))
          }
          if (resetMemory || schedules.value.length === 0) {
            schedules.value = deduplicateSchedules(scoped)
          }
          hasData = schedules.value.length > 0
        }
      }
      if (rawAssign) {
        const parsedAssign = JSON.parse(rawAssign)
        if (parsedAssign && typeof parsedAssign === 'object' && !Array.isArray(parsedAssign)) {
          const scopedAssign: Record<string, ScoutAssignment> = {}
          const entries = Object.entries(parsedAssign as Record<string, ScoutAssignment>)
          for (const [k, a] of entries) {
            if (a && (!a.eventId || a.eventId === eventId)) {
              scopedAssign[k] = { ...a, eventId: a.eventId || eventId }
            }
          }
          if (Object.keys(scopedAssign).length !== entries.length) {
            localStorage.setItem(`scoutingpro27_assignments_${eventId}`, JSON.stringify(scopedAssign))
          }
          if (resetMemory || Object.keys(assignments.value).length === 0) {
            assignments.value = scopedAssign
          }
          if (Object.keys(assignments.value).length > 0) hasData = true
        }
      }
      return hasData
    } catch (e) {
      console.warn('[ScheduleStore] Failed to load from localStorage:', e)
      return false
    }
  }

  function syncFromCrdt(eventId: string) {
    if (!eventId) return
    if (currentEventId.value && currentEventId.value !== eventId) return
    const handle = getExistingEventCrdt(eventId)
    if (!handle) return
    schedules.value = deduplicateSchedules(readSchedulesFromCrdt(handle.store, eventId))
    assignments.value = readAssignmentsFromCrdt(handle.store, eventId)
    saveToLocalStorage(eventId)
  }

  // --- 加载赛程与排班 ---
  async function loadSchedule(eventId: string) {
    const prevEventId = currentEventId.value
    const reqSeq = ++fetchSeq
    if (prevEventId !== eventId) {
      clearSelection()
    }
    currentEventId.value = eventId
    loading.value = true
    error.value = null

    // 先读本地缓存秒级上屏
    loadFromLocalStorage(eventId, prevEventId !== eventId)

    if (!hasLocalHostStorage()) {
      loading.value = false
      return
    }

    try {
      const res = await fetchEventSchedule(eventId)
      if (reqSeq !== fetchSeq || currentEventId.value !== eventId) return
      if (res && res.schedules) {
        const scopedFetched = res.schedules
          .filter((s) => !s.eventId || s.eventId === eventId)
          .map((s) => ({ ...s, eventId: s.eventId || eventId }))
        if (scopedFetched.length > 0 || schedules.value.length === 0) {
          schedules.value = deduplicateSchedules(scopedFetched)
        }
      }
      if (res && res.assignments) {
        const scopedFetchedAssign = res.assignments
          .filter((a) => !a.eventId || a.eventId === eventId)
          .map((a) => ({ ...a, eventId: a.eventId || eventId }))
        if (scopedFetchedAssign.length > 0 || Object.keys(assignments.value).length === 0) {
          const assignMap: Record<string, ScoutAssignment> = {}
          for (const a of scopedFetchedAssign) {
            assignMap[getAssignmentKey(a.matchNumber, a.station, a.tournamentLevel, a.series ?? 0)] = a
          }
          assignments.value = assignMap
        }
      }
      saveToLocalStorage(eventId)
    } catch (e: any) {
      // 离线环境静默降级到已加载的本地数据
      console.warn('[ScheduleStore] Remote fetch schedule failed, using local cache:', e.message)
    } finally {
      if (reqSeq === fetchSeq) {
        loading.value = false
      }
    }
  }

  // --- 批量导入赛程 ---
  async function importSchedules(
    eventId: string,
    items: MatchScheduleItem[],
    replace = true,
    broadcast = true
  ): Promise<{ success: boolean; count: number }> {
    currentEventId.value = eventId
    loading.value = true
    try {
      const cleanItems = deduplicateSchedules(items)
      if (replace) {
        schedules.value = cleanItems
        // 自动初始化所有工位留空
        const newAssignments: Record<string, ScoutAssignment> = {}
        for (const item of cleanItems) {
          initStationAssignments(eventId, item, newAssignments)
        }
        assignments.value = newAssignments
      } else {
        schedules.value = deduplicateSchedules([...schedules.value, ...cleanItems])
        for (const item of cleanItems) {
          initStationAssignments(eventId, item, assignments.value)
        }
      }

      saveToLocalStorage(eventId)

      const crdtHandle = getExistingEventCrdt(eventId)
      if (crdtHandle) {
        withLocalCrdtWrite(eventId, () => {
          crdtHandle.store.transaction(() => {
            if (replace) {
              const keepSchedIds = new Set(
                cleanItems.map((i) => scheduleRowId(i.matchNumber, i.tournamentLevel || 'QUALIFICATION', i.series ?? 0))
              )
              const schedTable = crdtHandle.store.getTable(CRDT_TABLES.SCHEDULES)
              for (const [rId, row] of Object.entries(schedTable)) {
                const rowEv = typeof row.eventId === 'string' ? row.eventId : ''
                if ((!rowEv || rowEv === eventId) && !keepSchedIds.has(rId)) {
                  setChangedCells(crdtHandle.store, CRDT_TABLES.SCHEDULES, rId, { isDeleted: true })
                }
              }

              const keepAssignIds = new Set(
                Object.values(assignments.value).map((a) =>
                  assignmentRowId(a.matchNumber, a.station, a.tournamentLevel || 'QUALIFICATION', a.series ?? 0)
                )
              )
              const assignTable = crdtHandle.store.getTable(CRDT_TABLES.ASSIGNMENTS)
              for (const [rId, row] of Object.entries(assignTable)) {
                const rowEv = typeof row.eventId === 'string' ? row.eventId : ''
                if ((!rowEv || rowEv === eventId) && !keepAssignIds.has(rId)) {
                  setChangedCells(crdtHandle.store, CRDT_TABLES.ASSIGNMENTS, rId, { isDeleted: true })
                }
              }
            }

            for (const item of cleanItems) {
              writeScheduleToCrdt(crdtHandle.store, { ...item, eventId: item.eventId || eventId }, false)
            }
            for (const assign of Object.values(assignments.value)) {
              if (!assign.eventId || assign.eventId === eventId) {
                writeAssignmentToCrdt(crdtHandle.store, { ...assign, eventId: assign.eventId || eventId }, false)
              }
            }
          })
        })
      }

      // 保存到后端 DB
      try {
        await saveScheduleBatch(eventId, cleanItems, replace)
      } catch (e) {
        console.error('[ScheduleStore] Backend saveScheduleBatch failed:', e)
        throw e
      }

      if (broadcast) {
        broadcastScheduleSync()
      }

      return { success: true, count: cleanItems.length }
    } finally {
      loading.value = false
    }
  }

  function initStationAssignments(eventId: string, item: MatchScheduleItem, targetMap: Record<string, ScoutAssignment>) {
    const level = normalizeTournamentLevel(item.tournamentLevel)
    const series = normalizeMatchSeries(item.series, level)
    const stations: Array<{ station: StationType; teamNumber: number }> = [
      { station: 'red1', teamNumber: item.red1 },
      { station: 'red2', teamNumber: item.red2 },
      { station: 'blue1', teamNumber: item.blue1 },
      { station: 'blue2', teamNumber: item.blue2 }
    ]
    for (const st of stations) {
      const key = getAssignmentKey(item.matchNumber, st.station, level, series)
      if (!targetMap[key]) {
        const defaultId = series > 0
          ? `${eventId}_${level}_S${series}_${item.matchNumber}_${st.station}`
          : `${eventId}_${level}_${item.matchNumber}_${st.station}`
        targetMap[key] = {
          id: defaultId,
          eventId,
          matchNumber: item.matchNumber,
          tournamentLevel: level,
          series,
          station: st.station,
          teamNumber: st.teamNumber,
          scoutId: null,
          scoutName: null
        }
      } else {
        // 更新队号
        targetMap[key].teamNumber = st.teamNumber
        targetMap[key].series = series
      }
    }
  }

  // --- 从 FTC 官方比赛数据一键导入 ---
  async function importFromFtcOfficial(eventId: string, officialMatches: OfficialMatch[], replace = true) {
    if (!officialMatches || officialMatches.length === 0) {
      throw new Error(i18n.global.t('schedule.no_official_data'))
    }

    const items: MatchScheduleItem[] = []
    for (const m of officialMatches) {
      if (!m || !m.matchNum || !m.teams || m.teams.length < 2) continue

      const level = normalizeTournamentLevel(m.tournamentLevel)
      if (level === 'PRACTICE') continue

      const [red1, red2] = pickAllianceStarters(m.teams, 'Red')
      const [blue1, blue2] = pickAllianceStarters(m.teams, 'Blue')

      if (red1 === 0 && blue1 === 0) continue

      const scoreRed = m.scores?.red ? ((m.scores.red as any).finalScore ?? m.scores.red.totalPointsNp ?? null) : null
      const scoreBlue = m.scores?.blue ? ((m.scores.blue as any).finalScore ?? m.scores.blue.totalPointsNp ?? null) : null

      const series = normalizeMatchSeries(m.series, level)
      const description = typeof m.description === 'string' && m.description.trim() ? m.description.trim() : null
      const id =
        level === 'PLAYOFF'
          ? (series > 0 ? `${eventId}_PLAYOFF_S${series}_M${m.matchNum}` : `${eventId}_PLAYOFF_M${m.matchNum}`)
          : `${eventId}_M${m.matchNum}`

      items.push({
        id,
        eventId,
        matchNumber: m.matchNum,
        tournamentLevel: level,
        series,
        description,
        red1,
        red2,
        blue1,
        blue2,
        scoreRedFinal: scoreRed,
        scoreBlueFinal: scoreBlue
      })
    }

    if (items.length === 0) {
      throw new Error(i18n.global.t('schedule.no_valid_alliances'))
    }

    return await importSchedules(eventId, items, replace, true)
  }

  // --- 解析 CSV / 文本赛程 ---
  function parseCsvSchedule(eventId: string, rawText: string): MatchScheduleItem[] {
    if (!rawText || !rawText.trim()) return []

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)

    const items: MatchScheduleItem[] = []

    for (const line of lines) {
      const [p0, p1, p2, p3, p4] = line.split(/[,\t;]+/).map((p) => p.trim())
      if (!p0 || !p1 || !p2 || !p3 || !p4) continue

      // 跳过表头 (如 Match, Red1, Red2, Blue1, Blue2 或 场次, 红1...)
      const firstStr = p0.toLowerCase()
      if (firstStr.includes('match') || firstStr.includes('场次') || firstStr.includes('qual') || firstStr.includes('playoff')) {
        const pureMatchNum = parseInt(p0.replace(/[^0-9]/g, ''), 10)
        if (isNaN(pureMatchNum)) continue
      }

      const matchNum = parseInt(p0.replace(/[^0-9]/g, ''), 10)
      const red1 = parseInt(p1.replace(/[^0-9]/g, ''), 10)
      const red2 = parseInt(p2.replace(/[^0-9]/g, ''), 10)
      const blue1 = parseInt(p3.replace(/[^0-9]/g, ''), 10)
      const blue2 = parseInt(p4.replace(/[^0-9]/g, ''), 10)

      if (isNaN(matchNum) || matchNum <= 0) continue
      if (isNaN(red1) || isNaN(red2) || isNaN(blue1) || isNaN(blue2)) continue

      const level = (/^p\d+/i.test(p0) || firstStr.includes('playoff')) ? 'PLAYOFF' : 'QUALIFICATION'
      const id = level === 'PLAYOFF' ? `${eventId}_PLAYOFF_M${matchNum}` : `${eventId}_M${matchNum}`

      items.push({
        id,
        eventId,
        matchNumber: matchNum,
        tournamentLevel: level,
        red1,
        red2,
        blue1,
        blue2,
        scoreRedFinal: null,
        scoreBlueFinal: null
      })
    }

    return items
  }

  // --- 单工位排班（永远支持留空） ---
  async function assignStation(
    eventId: string,
    matchNumber: number,
    station: StationType,
    scoutId: string | null,
    scoutName: string | null,
    broadcast = true,
    tournamentLevel = 'QUALIFICATION',
    series = 0
  ) {
    const normalizedLevel = normalizeTournamentLevel(tournamentLevel)
    const normalizedSeries = normalizeMatchSeries(series, normalizedLevel)
    const key = getAssignmentKey(matchNumber, station, normalizedLevel, normalizedSeries)
    const existing = assignments.value[key]

    // 获取当前队号
    const sched = schedules.value.find(
      (s) =>
        s.matchNumber === matchNumber &&
        normalizeTournamentLevel(s.tournamentLevel) === normalizedLevel &&
        normalizeMatchSeries(s.series, normalizedLevel) === normalizedSeries
    )
    let teamNumber = 0
    if (sched) {
      if (station === 'red1') teamNumber = sched.red1
      else if (station === 'red2') teamNumber = sched.red2
      else if (station === 'blue1') teamNumber = sched.blue1
      else if (station === 'blue2') teamNumber = sched.blue2
    } else if (existing) {
      teamNumber = existing.teamNumber
    }

    const defaultId = normalizedSeries > 0
      ? `${eventId}_${normalizedLevel}_S${normalizedSeries}_${matchNumber}_${station}`
      : `${eventId}_${normalizedLevel}_${matchNumber}_${station}`

    const updated: ScoutAssignment = {
      id: existing?.id || defaultId,
      eventId,
      matchNumber,
      tournamentLevel: normalizedLevel,
      series: normalizedSeries,
      station,
      teamNumber,
      scoutId: scoutId || null,
      scoutName: scoutName || null,
      updatedAt: new Date().toISOString()
    }

    assignments.value[key] = updated
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        writeAssignmentToCrdt(crdtHandle.store, updated, false)
      })
    }

    // 保存到后端
    try {
      await saveScoutAssignments(eventId, [updated])
    } catch (e) {
      console.warn('[ScheduleStore] saveScoutAssignments failed (offline fallback):', e)
    }

    if (broadcast) {
      broadcastAssignmentUpdate(updated)
    }
  }

  function parseSelectionKey(item: string | number, fallbackLevel: string, fallbackSeries: number) {
    if (typeof item === 'string' && item.includes('_')) {
      const parts = item.split('_')
      const lvl = normalizeTournamentLevel(parts[0] || fallbackLevel)
      if (parts.length >= 3 && /^S\d+$/i.test(parts[1] || '')) {
        const ser = normalizeMatchSeries(Number(parts[1]!.slice(1)), lvl)
        const num = Number(parts[2])
        return { level: lvl, series: ser, matchNumber: num }
      }
      return { level: lvl, series: normalizeMatchSeries(fallbackSeries, lvl), matchNumber: Number(parts[1]) }
    }
    const lvl = normalizeTournamentLevel(fallbackLevel)
    return { level: lvl, series: normalizeMatchSeries(fallbackSeries, lvl), matchNumber: Number(item) }
  }

  // --- 批量对选中的比赛排班 (支持留空) ---
  async function batchAssignSelected(
    eventId: string,
    stationTarget: StationType | 'all',
    scoutId: string | null,
    scoutName: string | null,
    tournamentLevel = 'QUALIFICATION',
    series = 0
  ) {
    if (selectedMatches.value.size === 0) return

    const selectedItems = Array.from(selectedMatches.value)
    const updates: ScoutAssignment[] = []

    for (const item of selectedItems) {
      const parsed = parseSelectionKey(item, tournamentLevel, series)
      if (isNaN(parsed.matchNumber)) continue

      const sched = schedules.value.find(
        (s) =>
          Number(s.matchNumber) === parsed.matchNumber &&
          normalizeTournamentLevel(s.tournamentLevel) === parsed.level &&
          normalizeMatchSeries(s.series, parsed.level) === parsed.series
      )
      if (!sched) continue

      const targetStations: StationType[] =
        stationTarget === 'all'
          ? ['red1', 'red2', 'blue1', 'blue2']
          : [stationTarget]

      for (const st of targetStations) {
        let teamNumber = 0
        if (st === 'red1') teamNumber = sched.red1
        else if (st === 'red2') teamNumber = sched.red2
        else if (st === 'blue1') teamNumber = sched.blue1
        else if (st === 'blue2') teamNumber = sched.blue2

        const targetLevel = normalizeTournamentLevel(sched.tournamentLevel || parsed.level)
        const targetSeries = normalizeMatchSeries(sched.series ?? parsed.series, targetLevel)
        const key = getAssignmentKey(parsed.matchNumber, st, targetLevel, targetSeries)
        const defaultId = targetSeries > 0
          ? `${eventId}_${targetLevel}_S${targetSeries}_${parsed.matchNumber}_${st}`
          : `${eventId}_${targetLevel}_${parsed.matchNumber}_${st}`
        const updated: ScoutAssignment = {
          id: assignments.value[key]?.id || defaultId,
          eventId,
          matchNumber: parsed.matchNumber,
          tournamentLevel: targetLevel,
          series: targetSeries,
          station: st,
          teamNumber,
          scoutId: scoutId || null, // null 表示留空
          scoutName: scoutName || null,
          updatedAt: new Date().toISOString()
        }
        assignments.value[key] = updated
        updates.push(updated)
      }
    }

    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle && updates.length > 0) {
      withLocalCrdtWrite(eventId, () => {
        crdtHandle.store.transaction(() => {
          for (const u of updates) {
            writeAssignmentToCrdt(crdtHandle.store, u, false)
          }
        })
      })
    }

    try {
      await saveScoutAssignments(eventId, updates)
    } catch (e) {
      console.warn('[ScheduleStore] batch saveScoutAssignments failed:', e)
    }

    broadcastScheduleSync()
  }

  // --- 清空赛程 ---
  async function clearSchedule(eventId: string) {
    schedules.value = []
    assignments.value = {}
    selectedMatches.value.clear()
    saveToLocalStorage(eventId)

    const crdtHandle = getExistingEventCrdt(eventId)
    if (crdtHandle) {
      withLocalCrdtWrite(eventId, () => {
        crdtHandle.store.transaction(() => {
          const schedTable = crdtHandle.store.getTable(CRDT_TABLES.SCHEDULES)
          for (const [rId, row] of Object.entries(schedTable)) {
            const rowEv = typeof row.eventId === 'string' ? row.eventId : ''
            if (!rowEv || rowEv === eventId) {
              setChangedCells(crdtHandle.store, CRDT_TABLES.SCHEDULES, rId, { isDeleted: true })
            }
          }
          const assignTable = crdtHandle.store.getTable(CRDT_TABLES.ASSIGNMENTS)
          for (const [rId, row] of Object.entries(assignTable)) {
            const rowEv = typeof row.eventId === 'string' ? row.eventId : ''
            if (!rowEv || rowEv === eventId) {
              setChangedCells(crdtHandle.store, CRDT_TABLES.ASSIGNMENTS, rId, { isDeleted: true })
            }
          }
        })
      })
    }

    try {
      await clearEventSchedule(eventId)
    } catch (e) {
      console.warn('[ScheduleStore] clearEventSchedule failed:', e)
    }

    broadcastScheduleSync()
  }

  // --- 划选逻辑 (Selection Helpers: Mouse Drag & Wheel) ---
  function toggleMatchSelection(matchNumber: number | string, tournamentLevel?: string, series = 0) {
    const num = Number(matchNumber)
    const level = normalizeTournamentLevel(tournamentLevel)
    const s = normalizeMatchSeries(series, level)
    const key = getMatchSelectionKey(matchNumber, level, s)
    if (selectedMatches.value.has(key)) {
      selectedMatches.value.delete(key)
    } else if (s === 0 && level === 'QUALIFICATION' && selectedMatches.value.has(num)) {
      selectedMatches.value.delete(num)
    } else if (s === 0 && level === 'QUALIFICATION' && selectedMatches.value.has(String(num))) {
      selectedMatches.value.delete(String(num))
    } else {
      if (tournamentLevel || s > 0) {
        selectedMatches.value.add(key)
      } else {
        selectedMatches.value.add(num)
      }
    }
  }

  function startDragSelection(matchNumber: number | string, tournamentLevel?: string, series = 0) {
    const num = Number(matchNumber)
    const lvl = normalizeTournamentLevel(tournamentLevel)
    const s = normalizeMatchSeries(series, lvl)
    isDraggingSelection.value = true
    dragAnchorMatch.value = num
    dragTargetMatch.value = num
    dragLevel.value = lvl
    dragAnchorSeries.value = s
    selectedMatches.value.add(getMatchSelectionKey(num, lvl, s))
  }

  function dragSelectMatch(matchNumber: number | string, tournamentLevel?: string, series = 0) {
    const num = Number(matchNumber)
    const lvl = normalizeTournamentLevel(tournamentLevel || dragLevel.value)
    const s = normalizeMatchSeries(series, lvl)
    if (!isDraggingSelection.value || dragAnchorMatch.value === null) return
    dragTargetMatch.value = num

    const list = sortedSchedules.value
    const anchorIdx = list.findIndex(
      (item) =>
        Number(item.matchNumber) === dragAnchorMatch.value &&
        normalizeTournamentLevel(item.tournamentLevel) === dragLevel.value &&
        normalizeMatchSeries(item.series, item.tournamentLevel) === dragAnchorSeries.value
    )
    const targetIdx = list.findIndex(
      (item) =>
        Number(item.matchNumber) === num &&
        normalizeTournamentLevel(item.tournamentLevel) === lvl &&
        normalizeMatchSeries(item.series, item.tournamentLevel) === s
    )

    if (anchorIdx >= 0 && targetIdx >= 0) {
      const start = Math.min(anchorIdx, targetIdx)
      const end = Math.max(anchorIdx, targetIdx)
      for (let i = start; i <= end; i++) {
        const item = list[i]!
        selectedMatches.value.add(
          getMatchSelectionKey(item.matchNumber, item.tournamentLevel, item.series ?? 0)
        )
      }
      return
    }

    const min = Math.min(dragAnchorMatch.value, num)
    const max = Math.max(dragAnchorMatch.value, num)
    for (let m = min; m <= max; m++) {
      if (
        schedules.value.some(
          (item) =>
            Number(item.matchNumber) === m &&
            normalizeTournamentLevel(item.tournamentLevel) === lvl &&
            normalizeMatchSeries(item.series, item.tournamentLevel) === s
        )
      ) {
        selectedMatches.value.add(getMatchSelectionKey(m, lvl, s))
      }
    }
  }

  function endDragSelection() {
    isDraggingSelection.value = false
    dragAnchorMatch.value = null
    dragTargetMatch.value = null
    dragAnchorSeries.value = 0
  }

  function selectAllMatches() {
    for (const s of schedules.value) {
      const lvl = normalizeTournamentLevel(s.tournamentLevel)
      selectedMatches.value.add(getMatchSelectionKey(s.matchNumber, lvl, s.series ?? 0))
    }
  }

  function clearSelection() {
    selectedMatches.value.clear()
    isDraggingSelection.value = false
    dragAnchorMatch.value = null
    dragTargetMatch.value = null
    dragAnchorSeries.value = 0
  }

  // --- WebRTC 直连隧道广播 ---
  function broadcastScheduleSync() {
    if (currentEventId.value && (isCrdtTransportActive(currentEventId.value) || getExistingEventCrdt(currentEventId.value))) return
    const connStore = useConnectionStore()
    if (connStore.rtcService) {
      connStore.rtcService.sendMessage({
        type: 'SCHEDULE_FULL_SYNC',
        schedules: schedules.value,
        assignments: Object.values(assignments.value)
      })
    }
  }

  function broadcastAssignmentUpdate(assignment: ScoutAssignment) {
    if (currentEventId.value && (isCrdtTransportActive(currentEventId.value) || getExistingEventCrdt(currentEventId.value))) return
    const connStore = useConnectionStore()
    if (connStore.rtcService) {
      connStore.rtcService.sendMessage({
        type: 'ASSIGNMENT_UPDATE',
        assignment
      })
    }
  }

  function mirrorScheduleStateToCrdt(eid: string) {
    const crdtHandle = getExistingEventCrdt(eid)
    if (!crdtHandle) return
    withLocalCrdtWrite(eid, () => {
      crdtHandle.store.transaction(() => {
        for (const item of schedules.value) {
          if (!item.eventId || item.eventId === eid) {
            writeScheduleToCrdt(crdtHandle.store, { ...item, eventId: item.eventId || eid }, false)
          }
        }
        for (const a of Object.values(assignments.value)) {
          if (!a.eventId || a.eventId === eid) {
            writeAssignmentToCrdt(crdtHandle.store, { ...a, eventId: a.eventId || eid }, false)
          }
        }
      })
    })
  }

  // --- 接收对端 WebRTC 同步 ---
  function applyScheduleFullSync(incomingSchedules: MatchScheduleItem[], incomingAssignments: ScoutAssignment[]) {
    const activeEid = currentEventId.value
    if (incomingSchedules) {
      const scopedSchedules = activeEid
        ? incomingSchedules
            .filter((s) => !s.eventId || s.eventId === activeEid)
            .map((s) => (s.eventId ? s : { ...s, eventId: activeEid }))
        : incomingSchedules
      schedules.value = deduplicateSchedules(scopedSchedules)
    }
    if (incomingAssignments) {
      const assignMap: Record<string, ScoutAssignment> = {}
      for (const a of incomingAssignments) {
        if (activeEid && a.eventId && a.eventId !== activeEid) continue
        const stamped = activeEid && !a.eventId ? { ...a, eventId: activeEid } : a
        assignMap[getAssignmentKey(Number(stamped.matchNumber), stamped.station, stamped.tournamentLevel, stamped.series ?? 0)] = stamped
      }
      assignments.value = assignMap
    }
    if (currentEventId.value) {
      mirrorScheduleStateToCrdt(currentEventId.value)
      saveToLocalStorage(currentEventId.value)
    }
  }

  function applyScheduleBatchSync(
    incomingSchedules: MatchScheduleItem[],
    incomingAssignments: ScoutAssignment[],
    batchIndex: number,
    totalBatches: number
  ) {
    const activeEid = currentEventId.value
    const scopedSchedules = (incomingSchedules || [])
      .filter((s) => !activeEid || !s.eventId || s.eventId === activeEid)
      .map((s) => (activeEid && !s.eventId ? { ...s, eventId: activeEid } : s))
    const scopedAssignments = (incomingAssignments || [])
      .filter((a) => !activeEid || !a.eventId || a.eventId === activeEid)
      .map((a) => (activeEid && !a.eventId ? { ...a, eventId: activeEid } : a))

    if (batchIndex === 0) {
      schedules.value = deduplicateSchedules(scopedSchedules)
      const assignMap: Record<string, ScoutAssignment> = {}
      for (const a of scopedAssignments) {
        assignMap[getAssignmentKey(Number(a.matchNumber), a.station, a.tournamentLevel, a.series ?? 0)] = a
      }
      assignments.value = assignMap
    } else {
      schedules.value = deduplicateSchedules([...schedules.value, ...scopedSchedules])
      const assignMap = { ...assignments.value }
      for (const a of scopedAssignments) {
        assignMap[getAssignmentKey(Number(a.matchNumber), a.station, a.tournamentLevel, a.series ?? 0)] = a
      }
      assignments.value = assignMap
    }
    if (currentEventId.value && (batchIndex === totalBatches - 1 || totalBatches <= 1)) {
      mirrorScheduleStateToCrdt(currentEventId.value)
      saveToLocalStorage(currentEventId.value)
    }
  }

  function applyAssignmentUpdate(incomingAssignment: ScoutAssignment) {
    if (!incomingAssignment) return
    const activeEid = currentEventId.value
    if (activeEid && incomingAssignment.eventId && incomingAssignment.eventId !== activeEid) return
    const normalizedAssignment =
      activeEid && !incomingAssignment.eventId ? { ...incomingAssignment, eventId: activeEid } : incomingAssignment
    const key = getAssignmentKey(
      normalizedAssignment.matchNumber,
      normalizedAssignment.station,
      normalizedAssignment.tournamentLevel,
      normalizedAssignment.series ?? 0
    )
    assignments.value[key] = normalizedAssignment
    if (currentEventId.value) {
      const crdtHandle = getExistingEventCrdt(currentEventId.value)
      if (crdtHandle) {
        const eid = currentEventId.value
        withLocalCrdtWrite(eid, () => {
          writeAssignmentToCrdt(crdtHandle.store, { ...normalizedAssignment, eventId: normalizedAssignment.eventId || eid }, false)
        })
      }
      saveToLocalStorage(currentEventId.value)
    }
  }

  function migrateScoutId(oldScoutId: string, newScoutId: string, newScoutName?: string) {
    let changed = false
    for (const key of Object.keys(assignments.value)) {
      const a = assignments.value[key]
      if (a && a.scoutId === oldScoutId) {
        a.scoutId = newScoutId
        if (newScoutName) a.scoutName = newScoutName
        changed = true
      }
    }
    if (changed && currentEventId.value) {
      const eid = currentEventId.value
      const crdtHandle = getExistingEventCrdt(eid)
      if (crdtHandle) {
        withLocalCrdtWrite(eid, () => {
          crdtHandle.store.transaction(() => {
            for (const a of Object.values(assignments.value)) {
              if (a && a.scoutId === newScoutId && (!a.eventId || a.eventId === eid)) {
                writeAssignmentToCrdt(crdtHandle.store, { ...a, eventId: a.eventId || eid }, false)
              }
            }
          })
        })
      }
      saveToLocalStorage(eid)
    }
  }

  function migrateEventId(oldId: string, newId: string) {
    if (!oldId || !newId || oldId === newId) return
    currentEventId.value = newId
    let changed = false
    for (const s of schedules.value) {
      if (s.eventId === oldId) {
        s.eventId = newId
        changed = true
      }
    }
    for (const key of Object.keys(assignments.value)) {
      const a = assignments.value[key]
      if (a && a.eventId === oldId) {
        a.eventId = newId
        changed = true
      }
    }
    if (changed) {
      saveToLocalStorage(newId)
    }
  }

  function clearLocalCache() {
    schedules.value = []
    assignments.value = {}
    currentEventId.value = null
    error.value = null
    clearSelection()
  }

  return {
    currentEventId,
    schedules,
    assignments,
    loading,
    error,
    selectedMatches,
    isDraggingSelection,
    sortedSchedules,
    selectedCount,
    isMatchSelected,
    getAssignmentKey,
    getStationAssignment,
    myAssignments,
    loadSchedule,
    importSchedules,
    importFromFtcOfficial,
    parseCsvSchedule,
    assignStation,
    batchAssignSelected,
    clearSchedule,
    toggleMatchSelection,
    startDragSelection,
    dragSelectMatch,
    endDragSelection,
    selectAllMatches,
    clearSelection,
    clearLocalCache,
    broadcastScheduleSync,
    broadcastAssignmentUpdate,
    applyScheduleFullSync,
    applyScheduleBatchSync,
    applyAssignmentUpdate,
    migrateScoutId,
    migrateEventId,
    syncFromCrdt
  }
})
