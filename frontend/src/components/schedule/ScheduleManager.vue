<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, onActivated, onDeactivated, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import { SPRING_SNAPPY, isReducedMotionPreferred } from '@/utils/motion'
import type { ScoutingEvent, StationType, MatchScheduleItem, ScoutAssignment } from '@/types'
import { useScheduleStore } from '@/stores/schedule'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { useUserStore } from '@/stores/user'
import { useToastStore } from '@/stores/toast'
import { useAiStore } from '@/stores/ai'
import { useRouter, useRoute } from 'vue-router'
import ScheduleImportModal from './ScheduleImportModal.vue'
import ScheduleAuditModal from './ScheduleAuditModal.vue'
import PitStatusIndicator from '@/components/pit/PitStatusIndicator.vue'
import {
  formatMatchBadge,
  getMatchCompositeKey,
  getRecordMatchSeries,
  getRecordTournamentLevel,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { useConfirm } from '@/composables/useConfirm'
import { getKnownScouts } from '@/services/scoutStorage'
import { getCalibratedClockForEvent } from 'prometheus-sync/clock'
import { predictEventSchedule, type PredictedMatchTiming } from '@/utils/pitbox/schedulePredictor'

defineOptions({ name: 'ScheduleManager' })

const props = defineProps<{
  event: ScoutingEvent | null
  isHost: boolean
}>()

const emit = defineEmits<{
  (e: 'startScouting', task: { matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number }): void
  (e: 'openWhiteboard', match: { matchNumber: number; tournamentLevel?: string; series?: number }): void
}>()

const { t, locale } = useI18n()
const scheduleStore = useScheduleStore()
const recordStore = useRecordStore()
const connStore = useConnectionStore()
const userStore = useUserStore()
const toastStore = useToastStore()
const aiStore = useAiStore()
const router = useRouter()
const route = useRoute()

async function askAiForMatch(sched: MatchScheduleItem) {
  const evtId = props.event?.id || sched.eventId
  if (!evtId) return
  await aiStore.openCopilotForMatch(evtId, sched, undefined, locale.value)
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    router.replace({ query: { ...route.query, tab: 'ai' } })
  }
}

const showImportModal = ref(false)
const showAuditModal = ref(false)
const auditFocusMatch = ref<number | null>(null)
const auditFocusLevel = ref<string | null>(null)
const auditFocusSeries = ref<number | null>(null)
const filterMode = ref<'all' | 'mine' | 'pending' | 'discrepancy'>('all')
const searchQuery = ref('')

function getMatchDiscrepancy(matchNumber: number, tournamentLevel?: string, series = 0) {
  const normLevel = normalizeTournamentLevel(tournamentLevel)
  const normSeries = normalizeMatchSeries(series, normLevel)
  return recordStore.matchDiscrepancies.find((d) => {
    if (d.matchNumber !== matchNumber) return false
    const dLevel = normalizeTournamentLevel(d.tournamentLevel)
    const dSeries = normalizeMatchSeries(d.series, dLevel)
    return dLevel === normLevel && dSeries === normSeries
  })
}

function openAuditModal(focusMatch?: number, focusLevel?: string, focusSeries?: number) {
  auditFocusMatch.value = focusMatch || null
  auditFocusLevel.value = focusLevel || null
  auditFocusSeries.value = focusSeries ?? null
  showAuditModal.value = true
}

function onLocateMatchFromAudit(matchNumber: number, tournamentLevel?: string, series = 0) {
  const normLevel = normalizeTournamentLevel(tournamentLevel)
  const normSeries = normalizeMatchSeries(series, normLevel)
  scheduleStore.clearSelection()
  scheduleStore.toggleMatchSelection(matchNumber, normLevel, normSeries)
  const rowEl = document.querySelector(`[data-match-num="${matchNumber}"][data-level="${normLevel}"][data-series="${normSeries}"]`) ||
    document.querySelector(`[data-match-num="${matchNumber}"][data-level="${normLevel}"]`) ||
    document.querySelector(`[data-match-num="${matchNumber}"]`)
  if (rowEl) {
    rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
}

// 批量排班目标工位
const bulkStationTarget = ref<StationType | 'all'>('all')

// 划选（长按拖动与滚轮划选）状态与点击选择
const isMouseDown = ref(false)
let dragMoved = false
let dragStartMatch: number | null = null
let dragStartLevel: string | undefined = undefined
let dragStartSeries = 0

function onRowMouseDown(matchNumber: number, e: MouseEvent, tournamentLevel?: string, series = 0) {
  if (!props.isHost) return
  const target = e.target as HTMLElement
  if (target.closest('select, .liquid-select, [role="listbox"], button, input')) {
    return
  }
  if (e.button !== 0) return // 仅左键

  isMouseDown.value = true
  dragMoved = false
  dragStartMatch = matchNumber
  dragStartLevel = tournamentLevel
  dragStartSeries = normalizeMatchSeries(series, tournamentLevel)
}

function onRowMouseEnter(matchNumber: number, tournamentLevel?: string, series = 0, e?: MouseEvent) {
  if (e) {
    onRowEnter(e)
  }
  if (isMouseDown.value && props.isHost) {
    if (!dragMoved && dragStartMatch !== null) {
      dragMoved = true
      scheduleStore.startDragSelection(dragStartMatch, dragStartLevel, dragStartSeries)
    }
    scheduleStore.dragSelectMatch(matchNumber, tournamentLevel || dragStartLevel, series)
  }
}

function onTableWheel(e: WheelEvent) {
  if (isMouseDown.value && props.isHost) {
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const rowEl = el?.closest('[data-match-num]')
    if (rowEl) {
      const mNum = parseInt(rowEl.getAttribute('data-match-num') || '', 10)
      const lvl = rowEl.getAttribute('data-level') || undefined
      const ser = parseInt(rowEl.getAttribute('data-series') || '0', 10) || 0
      if (!isNaN(mNum)) {
        if (!dragMoved && dragStartMatch !== null) {
          dragMoved = true
          scheduleStore.startDragSelection(dragStartMatch, dragStartLevel, dragStartSeries)
        }
        scheduleStore.dragSelectMatch(mNum, lvl || dragStartLevel, ser)
      }
    }
  }
}

function onWindowMouseUp() {
  if (isMouseDown.value) {
    isMouseDown.value = false
    if (dragMoved) {
      scheduleStore.endDragSelection()
    }
    dragMoved = false
    dragStartMatch = null
    dragStartLevel = undefined
    dragStartSeries = 0
  }
}

function onRowClick(matchNumber: number, e: MouseEvent, tournamentLevel?: string, series = 0) {
  if (!props.isHost) return
  const target = e.target as HTMLElement
  if (target.closest('select, .liquid-select, [role="listbox"], button, input')) {
    return
  }
  if (dragMoved) return
  scheduleStore.toggleMatchSelection(matchNumber, tournamentLevel, series)
}

const nowTickMs = ref(Date.now())
const showPaceOutliers = ref(false)
let paceClockTimer: ReturnType<typeof setInterval> | null = null

function refreshPaceClock() {
  try {
    nowTickMs.value = props.event?.id ? getCalibratedClockForEvent(props.event.id).now() : Date.now()
  } catch {
    nowTickMs.value = Date.now()
  }
}

onMounted(() => {
  window.addEventListener('mouseup', onWindowMouseUp)
  if (props.event?.id) {
    scheduleStore.loadSchedule(props.event.id)
  }
  refreshPaceClock()
  paceClockTimer = setInterval(refreshPaceClock, 15_000)
})

onUnmounted(() => {
  window.removeEventListener('mouseup', onWindowMouseUp)
  if (paceClockTimer) {
    clearInterval(paceClockTimer)
    paceClockTimer = null
  }
})

onActivated(() => {
  refreshPaceClock()
  if (!paceClockTimer) {
    paceClockTimer = setInterval(refreshPaceClock, 15_000)
  }
})

onDeactivated(() => {
  if (paceClockTimer) {
    clearInterval(paceClockTimer)
    paceClockTimer = null
  }
})

const schedulePrediction = computed(() =>
  predictEventSchedule({
    officialMatches: recordStore.officialMatches,
    schedules: scheduleStore.schedules,
    nowMs: nowTickMs.value
  })
)

const activePaceStats = computed(() => schedulePrediction.value.activeStats)

const showPaceBanner = computed(() => {
  const st = activePaceStats.value
  if (!st) return false
  return (
    st.hasActualTiming ||
    st.currentDelayMin !== null ||
    schedulePrediction.value.upcomingForecast.some((m) => m.scheduledStartMs !== null)
  )
})

function getMatchTiming(matchNumber: number, tournamentLevel?: string, series = 0): PredictedMatchTiming | null {
  const normLevel = normalizeTournamentLevel(tournamentLevel)
  const normSeries = normalizeMatchSeries(series, normLevel)
  const key = getMatchCompositeKey(matchNumber, normLevel, normSeries)
  return schedulePrediction.value.matchTimingsByKey[key] ?? null
}

function formatShortClock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '--:--'
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export interface AvailableScoutItem {
  id: string
  name: string
  isOnline: boolean
}

// 可用 Scout 列表（整合在线 Scout、历史 Scout、已知持久化 Scout 及当前用户）
const availableScouts = computed<AvailableScoutItem[]>(() => {
  const map = new Map<string, AvailableScoutItem>()

  // 1. 本地已知持久化 Scout（离线兜底）
  if (props.event?.id) {
    for (const k of getKnownScouts(props.event.id)) {
      map.set(k.id, { id: k.id, name: k.name, isOnline: false })
    }
  }

  // 2. 历史打分记录中的 Scout
  for (const r of recordStore.activeRecords) {
    if (r.scoutId && r.scoutName) {
      if (!map.has(r.scoutId)) {
        map.set(r.scoutId, { id: r.scoutId, name: r.scoutName, isOnline: false })
      }
    }
  }

  // 3. 赛程中已被排过的 Scout
  for (const a of Object.values(scheduleStore.assignments)) {
    if (a.scoutId && a.scoutName) {
      if (!map.has(a.scoutId)) {
        map.set(a.scoutId, { id: a.scoutId, name: a.scoutName, isOnline: false })
      }
    }
  }

  // 4. 当前登录用户（房主/自己）
  if (userStore.userId) {
    map.set(userStore.userId, {
      id: userStore.userId,
      name: userStore.username,
      isOnline: true
    })
  }

  // 5. 实时 WebRTC 在线 Scout（覆盖 isOnline 为 true）
  for (const s of connStore.connectedScouts) {
    map.set(s.id, {
      id: s.id,
      name: s.name || s.id,
      isOnline: true
    })
  }

  // 按在线优先、名称字典序排序
  return Array.from(map.values()).sort((a, b) => {
    if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1
    return a.name.localeCompare(b.name)
  })
})

// 过滤后的赛程列表
const displayedSchedules = computed(() => {
  let list = scheduleStore.sortedSchedules

  if (searchQuery.value.trim()) {
    const q = searchQuery.value.trim().toLowerCase()
    list = list.filter((s) => {
      const badge = formatMatchBadge(s).toLowerCase()
      const matchStr = `${badge} ${s.matchNumber} ${s.tournamentLevel || ''} ${s.description || ''}`.toLowerCase()
      const teamsStr = `${s.red1} ${s.red2} ${s.blue1} ${s.blue2}`
      return matchStr.includes(q) || teamsStr.includes(q)
    })
  }

  if (filterMode.value === 'mine') {
    const myId = userStore.userId
    list = list.filter((s) => {
      const ser = s.series || 0
      const a1 = scheduleStore.getStationAssignment(s.matchNumber, 'red1', s.tournamentLevel, ser)
      const a2 = scheduleStore.getStationAssignment(s.matchNumber, 'red2', s.tournamentLevel, ser)
      const a3 = scheduleStore.getStationAssignment(s.matchNumber, 'blue1', s.tournamentLevel, ser)
      const a4 = scheduleStore.getStationAssignment(s.matchNumber, 'blue2', s.tournamentLevel, ser)
      return (
        a1?.scoutId === myId ||
        a2?.scoutId === myId ||
        a3?.scoutId === myId ||
        a4?.scoutId === myId
      )
    })
  } else if (filterMode.value === 'pending') {
    list = list.filter((s) => {
      const ser = s.series || 0
      // 检查是否有工位尚未录入
      const hasUnscouted = ['red1', 'red2', 'blue1', 'blue2'].some((st) => {
        const teamNum = getTeamNumber(s, st as StationType)
        return !isTeamScouted(s.matchNumber, teamNum, s.tournamentLevel, ser)
      })
      return hasUnscouted
    })
  } else if (filterMode.value === 'discrepancy') {
    list = list.filter((s) => Boolean(getMatchDiscrepancy(s.matchNumber, s.tournamentLevel, s.series || 0)?.hasWarning))
  }

  return list
})

function getTeamNumber(sched: MatchScheduleItem, station: StationType): number {
  return (sched as any)[station] || 0
}

function isTeamScouted(matchNumber: number, teamNumber: number, tournamentLevel?: string, series = 0): boolean {
  if (!teamNumber) return false
  const targetLevel = normalizeTournamentLevel(tournamentLevel)
  const targetSeries = normalizeMatchSeries(series, targetLevel)
  return recordStore.activeRecords.some((r) => {
    return Number(r.matchNumber) === Number(matchNumber) &&
      Number(r.teamNumber) === Number(teamNumber) &&
      getRecordTournamentLevel(r) === targetLevel &&
      getRecordMatchSeries(r) === targetSeries
  })
}

function isTeamScoutedByMe(matchNumber: number, teamNumber: number, tournamentLevel?: string, series = 0): boolean {
  if (!teamNumber || !userStore.userId) return false
  const targetLevel = normalizeTournamentLevel(tournamentLevel)
  const targetSeries = normalizeMatchSeries(series, targetLevel)
  return recordStore.activeRecords.some((r) => {
    return Number(r.matchNumber) === Number(matchNumber) &&
      Number(r.teamNumber) === Number(teamNumber) &&
      r.scoutId === userStore.userId &&
      getRecordTournamentLevel(r) === targetLevel &&
      getRecordMatchSeries(r) === targetSeries
  })
}

function getOfficialScore(matchNumber: number, tournamentLevel?: string, series = 0): { red: number; blue: number } | null {
  const normLevel = normalizeTournamentLevel(tournamentLevel)
  const normSeries = normalizeMatchSeries(series, normLevel)
  const m = recordStore.officialMatches.find((om) => {
    if (om.matchNum !== matchNumber) return false
    const omLevel = normalizeTournamentLevel(om.tournamentLevel)
    const omSeries = normalizeMatchSeries(om.series, omLevel)
    return omLevel === normLevel && omSeries === normSeries
  })
  if (m && m.scores && m.scores.red && m.scores.blue && m.scores.red.totalPointsNp != null && m.scores.blue.totalPointsNp != null) {
    return { red: m.scores.red.totalPointsNp, blue: m.scores.blue.totalPointsNp }
  }
  const sched = scheduleStore.schedules.find(
    (s) =>
      s.matchNumber === matchNumber &&
      normalizeTournamentLevel(s.tournamentLevel) === normLevel &&
      normalizeMatchSeries(s.series, normLevel) === normSeries
  )
  if (sched && sched.scoreRedFinal != null && sched.scoreBlueFinal != null) {
    return { red: sched.scoreRedFinal, blue: sched.scoreBlueFinal }
  }
  return null
}

const bulkStationOptions = computed<LiquidSelectOption[]>(() => [
  { value: 'all', label: t('schedule.target_all_stations') },
  { value: 'red1', label: t('schedule.col_red1') },
  { value: 'red2', label: t('schedule.col_red2') },
  { value: 'blue1', label: t('schedule.col_blue1') },
  { value: 'blue2', label: t('schedule.col_blue2') }
])

const scoutSelectOptions = computed<LiquidSelectOption[]>(() => [
  { value: '', label: t('schedule.unassigned') },
  ...availableScouts.value.map((s) => ({
    value: s.id,
    label: `${s.name} (${s.isOnline ? t('event.status_online') : t('event.status_offline')})`,
    dotStatus: (s.isOnline ? 'online' : 'offline') as 'online' | 'offline'
  }))
])

// 单工位排班选择（永远支持留空）
function handleStationScoutChange(sched: MatchScheduleItem, station: StationType, value: string | number) {
  if (!props.event?.id) return
  const scoutId = String(value ?? '') || null
  const scout = availableScouts.value.find((s) => s.id === scoutId)
  const scoutName = scout ? scout.name : null

  scheduleStore.assignStation(
    props.event.id,
    sched.matchNumber,
    station,
    scoutId,
    scoutName,
    true,
    sched.tournamentLevel,
    sched.series || 0
  )
}

// 批量指派给某个 Scout
async function handleBatchAssign(scoutId: string | null, scoutName: string | null) {
  if (!props.event?.id || scheduleStore.selectedCount === 0) return
  await scheduleStore.batchAssignSelected(
    props.event.id,
    bulkStationTarget.value,
    scoutId,
    scoutName
  )
  toastStore.showToast(
    scoutId
      ? t('schedule.batch_assign_success', { count: scheduleStore.selectedCount, scout: scoutName }) || `已将 ${scheduleStore.selectedCount} 场比赛分配给 ${scoutName}`
      : t('schedule.batch_unassign_success', { count: scheduleStore.selectedCount }) || `已将 ${scheduleStore.selectedCount} 场比赛设为留空`,
    'success'
  )
}

// 跳转到表单去打分
function handleGoToScout(matchNumber: number, teamNumber: number, alliance: 'red' | 'blue', tournamentLevel?: string, series = 0) {
  emit('startScouting', { matchNumber, teamNumber, allianceColor: alliance, tournamentLevel, series })
}

const { showConfirm } = useConfirm()

// 清空赛程确认
async function handleClearSchedule() {
  if (!props.event?.id) return
  const ok = await showConfirm({
    title: t('confirm_dialog.title'),
    message: t('schedule.clear_confirm') || '确定清空当前赛事的全部赛程与排班数据吗？此操作不可逆。',
    type: 'danger',
    confirmText: t('confirm_dialog.danger_confirm'),
    cancelText: t('confirm_dialog.cancel')
  })
  if (ok) {
    await scheduleStore.clearSchedule(props.event.id)
    toastStore.showToast(t('schedule.clear_success') || '赛程已清空', 'info')
  }
}

const highlightTop = ref(0)
const highlightHeight = ref(0)
const highlightVisible = ref(false)

function onRowEnter(e: MouseEvent) {
  const target = e.currentTarget as HTMLElement
  if (target) {
    highlightTop.value = target.offsetTop
    highlightHeight.value = target.offsetHeight
    highlightVisible.value = true
  }
}

function onCardEnter(e: MouseEvent) {
  onRowEnter(e)
}

function onListLeave() {
  highlightVisible.value = false
}

const highlightStyle = computed(() => ({
  transform: `translate3d(0, ${highlightTop.value}px, 0)`,
  height: `${highlightHeight.value}px`,
  opacity: highlightVisible.value ? 1 : 0
}))

watch([searchQuery, filterMode], () => {
  highlightVisible.value = false
})

// Staggered Entrance Handlers
function beforeEnter(el: Element) {
  if (isReducedMotionPreferred()) return
  const htmlEl = el as HTMLElement
  htmlEl.style.opacity = '0'
  htmlEl.style.transform = 'translateY(14px)'
}

function enter(el: Element, done: () => void) {
  const htmlEl = el as HTMLElement
  if (isReducedMotionPreferred()) {
    htmlEl.style.removeProperty('opacity')
    htmlEl.style.removeProperty('transform')
    done()
    return
  }
  const index = parseInt(htmlEl.dataset.index || '0', 10)
  const delay = Math.min(index, 7) * 35

  requestAnimationFrame(() => {
    setTimeout(() => {
      htmlEl.style.transition = 'opacity var(--motion-duration-normal) var(--motion-ease-out), transform var(--motion-duration-normal) var(--motion-ease-out)'
      htmlEl.style.opacity = '1'
      htmlEl.style.transform = 'translateY(0)'

      setTimeout(() => {
        htmlEl.style.removeProperty('transition')
        htmlEl.style.removeProperty('opacity')
        // Clear transform after enter so sticky table cells never remain trapped in a transformed stacking context
        htmlEl.style.removeProperty('transform')
        done()
      }, 320)
    }, delay)
  })
}
</script>

<template>
  <div class="schedule-manager" @wheel="onTableWheel">
    <!-- 顶部控制条 -->
    <div class="schedule-toolbar">
      <div class="toolbar-left">
        <!-- 搜索与筛选 -->
        <div class="search-box">
          <span class="material-icons search-icon">search</span>
          <input
            v-model="searchQuery"
            type="text"
            :placeholder="t('schedule.search_placeholder')"
            class="search-input"
          />
        </div>

        <!-- Why: LayoutGroup scopes the shared layout-id pill glide; text stays inside a z-index:1 span so .filter-pills .pill-btn selectors and .text() stay unchanged -->
        <LayoutGroup id="schedule-filter-pills">
          <div class="filter-pills">
            <button
              class="pill-btn"
              :class="{ active: filterMode === 'all' }"
              @click="filterMode = 'all'"
            >
              <motion.span
                v-if="filterMode === 'all'"
                layout-id="schedule-filter-pill"
                :transition="SPRING_SNAPPY"
                class="pill-active-bg"
                aria-hidden="true"
              />
              <span class="pill-btn-content">
                {{ t('schedule.filter_all') }} ({{ scheduleStore.schedules.length }})
              </span>
            </button>
            <button
              class="pill-btn"
              :class="{ active: filterMode === 'mine' }"
              @click="filterMode = 'mine'"
            >
              <motion.span
                v-if="filterMode === 'mine'"
                layout-id="schedule-filter-pill"
                :transition="SPRING_SNAPPY"
                class="pill-active-bg"
                aria-hidden="true"
              />
              <span class="pill-btn-content">
                <span class="material-icons pill-icon">person</span>
                {{ t('schedule.filter_mine') }} ({{ scheduleStore.myAssignments(userStore.userId).length }})
              </span>
            </button>
            <button
              class="pill-btn"
              :class="{ active: filterMode === 'pending' }"
              @click="filterMode = 'pending'"
            >
              <motion.span
                v-if="filterMode === 'pending'"
                layout-id="schedule-filter-pill"
                :transition="SPRING_SNAPPY"
                class="pill-active-bg"
                aria-hidden="true"
              />
              <span class="pill-btn-content">
                <span class="material-icons pill-icon">pending_actions</span>
                {{ t('schedule.filter_pending') }}
              </span>
            </button>
            <button
              v-if="recordStore.matchDiscrepancies.some((d) => d.hasWarning)"
              class="pill-btn warning-pill"
              :class="{ active: filterMode === 'discrepancy' }"
              @click="filterMode = filterMode === 'discrepancy' ? 'all' : 'discrepancy'"
              :title="t('schedule.filter_discrepancy_title')"
            >
              <motion.span
                v-if="filterMode === 'discrepancy'"
                layout-id="schedule-filter-pill"
                :transition="SPRING_SNAPPY"
                class="pill-active-bg is-warning"
                aria-hidden="true"
              />
              <span class="pill-btn-content">
                <span class="material-icons pill-icon text-warning">warning</span>
                {{ t('schedule.filter_discrepancy') }} ({{ recordStore.matchDiscrepancies.filter((d) => d.hasWarning).length }})
              </span>
            </button>
          </div>
        </LayoutGroup>
      </div>

      <div class="toolbar-right">
        <!-- 差额对账总结按钮 (Host 与 Scout 均可查阅) -->
        <button
          v-if="recordStore.matchDiscrepancies.some((d) => d.hasWarning)"
          class="btn-tool audit-btn"
          @click="openAuditModal()"
          :title="t('schedule.btn_audit_modal_title')"
        >
          <span class="material-icons">fact_check</span>
          <span>{{ t('schedule.btn_audit_top5') }}</span>
        </button>

        <!-- Host 专属操作 -->
        <template v-if="isHost">
          <button class="btn-tool primary" @click="showImportModal = true">
            <span class="material-icons">cloud_download</span>
            <span>{{ t('schedule.btn_import_schedule') }}</span>
          </button>
          <button
            v-if="scheduleStore.schedules.length > 0"
            class="btn-tool danger"
            @click="handleClearSchedule"
            :title="t('schedule.btn_clear_schedule')"
          >
            <span class="material-icons">delete_sweep</span>
          </button>
        </template>
      </div>
    </div>

    <!-- 划选操作浮动栏 (Bulk Action Bar) -->
    <MotionCollapse :open="isHost && scheduleStore.selectedCount > 0">
      <div class="bulk-action-bar">
        <div class="bulk-info">
          <span class="material-icons check-icon">check_circle</span>
          <span class="selected-text">{{ t('schedule.selected_count', { count: scheduleStore.selectedCount }) }}</span>
        </div>

        <div class="bulk-controls">
          <!-- 工位目标选择 -->
          <div class="station-target-group">
            <span class="target-label">{{ t('schedule.bulk_target_label') }}:</span>
            <LiquidSelect
              v-model="bulkStationTarget"
              :options="bulkStationOptions"
              size="xs"
              class="bulk-select"
              data-testid="bulk-station-select"
              :aria-label="t('schedule.bulk_target_label')"
            />
          </div>

          <!-- 快速指定 Scout 按钮列表 -->
          <div class="scout-chip-list">
            <button
              v-for="scout in availableScouts"
              :key="scout.id"
              class="scout-assign-chip"
              @click="handleBatchAssign(scout.id, scout.name)"
            >
              <span class="material-icons chip-icon">account_circle</span>
              <span>{{ scout.name }}</span>
            </button>

            <!-- 永远支持留空 -->
            <button
              class="scout-assign-chip unassign-chip"
              @click="handleBatchAssign(null, null)"
              :title="t('schedule.btn_set_unassigned')"
            >
              <span class="material-icons chip-icon">block</span>
              <span>{{ t('schedule.btn_set_unassigned') }}</span>
            </button>
          </div>

          <div class="bulk-utility-group">
            <button class="btn-text" @click="scheduleStore.selectAllMatches">{{ t('schedule.btn_select_all') }}</button>
            <button class="btn-text" @click="scheduleStore.clearSelection">{{ t('schedule.btn_clear_selection') }}</button>
          </div>
        </div>
      </div>
    </MotionCollapse>

    <!-- 自动赛程延误探测与效率预估条 -->
    <MotionCollapse :open="Boolean(showPaceBanner && activePaceStats)">
      <div
        v-if="activePaceStats"
        class="schedule-pace-banner"
        data-testid="schedule-pace-banner"
      >
        <div class="pace-banner-main">
          <span class="material-icons pace-banner-icon">schedule</span>
          <span
            v-if="activePaceStats.currentDelayMin !== null"
            class="pace-status-badge"
            :class="{
              late: activePaceStats.currentDelayMin > 0,
              early: activePaceStats.currentDelayMin < 0,
              ontime: activePaceStats.currentDelayMin === 0
            }"
          >
            {{
              activePaceStats.currentDelayMin > 0
                ? t('schedule.pace_delay_late', { min: activePaceStats.currentDelayMin })
                : activePaceStats.currentDelayMin < 0
                  ? t('schedule.pace_delay_early', { min: activePaceStats.currentDelayMin })
                  : t('schedule.pace_on_time')
            }}
          </span>
          <span v-else class="pace-status-badge ontime">
            {{ t('schedule.pace_on_time') }}
          </span>

          <span v-if="activePaceStats.efficiencyPct !== null" class="pace-metric-item">
            <strong>{{ t('schedule.pace_efficiency', { pct: activePaceStats.efficiencyPct }) }}</strong>
            <template v-if="activePaceStats.robustActualIntervalMin !== null && activePaceStats.scheduledIntervalMin !== null">
              · {{
                t('schedule.pace_interval_cmp', {
                  actual: activePaceStats.robustActualIntervalMin.toFixed(1),
                  sched: activePaceStats.scheduledIntervalMin.toFixed(1)
                })
              }}
            </template>
            <template v-else-if="activePaceStats.robustActualIntervalMin !== null">
              · {{ t('schedule.pace_interval_only', { actual: activePaceStats.robustActualIntervalMin.toFixed(1) }) }}
            </template>
          </span>

          <button
            v-if="activePaceStats.rejectedOutliers.length > 0"
            type="button"
            class="pace-outlier-btn"
            :aria-expanded="showPaceOutliers"
            @click="showPaceOutliers = !showPaceOutliers"
          >
            <span class="material-icons">filter_alt</span>
            <span>{{ t('schedule.pace_outliers_filtered', { count: activePaceStats.rejectedOutliers.length }) }}</span>
            <template v-if="activePaceStats.naiveActualIntervalMin !== null">
              ({{ t('schedule.pace_naive_cmp', { naive: activePaceStats.naiveActualIntervalMin.toFixed(1) }) }})
            </template>
            <span class="material-icons pace-outlier-chevron" :class="{ rotated: showPaceOutliers }" aria-hidden="true">expand_more</span>
          </button>

          <span v-if="activePaceStats.projectedFinishMs" class="pace-finish-tag">
            {{ t('schedule.pace_projected_finish', { time: formatShortClock(activePaceStats.projectedFinishMs) }) }}
          </span>
        </div>

        <MotionCollapse :open="showPaceOutliers && activePaceStats.rejectedOutliers.length > 0">
          <div class="pace-outliers-drawer">
            <div
              v-for="out in activePaceStats.rejectedOutliers"
              :key="`${out.fromKey}-${out.toKey}`"
              class="pace-outlier-item"
            >
              {{
                t('schedule.pace_outlier_row_tip', {
                  from: out.fromBadge,
                  to: out.toBadge,
                  actual: out.actualIntervalMin.toFixed(1),
                  sched: out.scheduledIntervalMin !== null ? out.scheduledIntervalMin.toFixed(1) : '--'
                })
              }}
            </div>
          </div>
        </MotionCollapse>
      </div>
    </MotionCollapse>

    <!-- 赛程列表为空时的占位 -->
    <div v-if="scheduleStore.schedules.length === 0" class="empty-schedule-card">
      <span class="material-icons empty-icon">calendar_month</span>
      <h3>{{ t('schedule.empty_title') }}</h3>
      <p>{{ isHost ? t('schedule.empty_host_hint') : t('schedule.empty_scout_hint') }}</p>
      <button v-if="isHost" class="btn-empty-import" @click="showImportModal = true">
        <span class="material-icons">add</span>
        <span>{{ t('schedule.btn_import_now') }}</span>
      </button>
    </div>

    <!-- 赛程表格视图 -->
    <div v-else class="schedule-table-container">
      <div class="table-gesture-hint" v-if="isHost">
        <span class="material-icons">mouse</span>
        <span>{{ t('schedule.drag_wheel_hint') }}</span>
      </div>

      <div class="schedule-table-wrapper" style="position: relative;" @mouseleave="onListLeave">
        <div class="hover-highlight" :style="highlightStyle" key="highlight-bg"></div>
        <table class="schedule-table">
          <thead @mouseenter="onListLeave">
            <tr>
              <th class="th-match">{{ t('schedule.col_match') }}</th>
              <th class="th-alliance red-hdr">{{ t('schedule.red_alliance') }}</th>
              <th class="th-alliance blue-hdr">{{ t('schedule.blue_alliance') }}</th>
              <th class="th-score">{{ t('schedule.col_official_score') }}</th>
            </tr>
          </thead>
          <transition-group
            tag="tbody"
            appear
            :css="false"
            @before-enter="beforeEnter"
            @enter="enter"
            @before-appear="beforeEnter"
            @appear="enter"
          >
            <tr
              v-for="(sched, index) in displayedSchedules"
              :key="getMatchCompositeKey(sched.matchNumber, sched.tournamentLevel, sched.series)"
              :data-index="index"
              :data-match-num="sched.matchNumber"
              :data-level="normalizeTournamentLevel(sched.tournamentLevel)"
              :data-series="sched.series || 0"
              class="match-row"
              :class="{ selected: scheduleStore.isMatchSelected(sched.matchNumber, sched.tournamentLevel, sched.series || 0) }"
              @mousedown="onRowMouseDown(sched.matchNumber, $event, sched.tournamentLevel, sched.series || 0)"
              @mouseenter="onRowMouseEnter(sched.matchNumber, sched.tournamentLevel, sched.series || 0, $event)"
              @click="onRowClick(sched.matchNumber, $event, sched.tournamentLevel, sched.series || 0)"
            >
            <!-- 场次标识 -->
            <td class="td-match">
              <div class="match-cell-stack">
                <div class="match-badge">{{ formatMatchBadge(sched) }}</div>
                <div
                  v-if="getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.predictedStartMs"
                  class="match-time-pill"
                  :class="{
                    played: getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.isPlayed,
                    late: (getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin ?? 0) > 0,
                    early: (getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin ?? 0) < 0
                  }"
                  :title="
                    getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.scheduledStartMs
                      ? t('schedule.pace_sched_pred_tip', {
                          sched: formatShortClock(getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.scheduledStartMs),
                          pred: formatShortClock(getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.predictedStartMs)
                        })
                      : ''
                  "
                >
                  <span>{{ formatShortClock(getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.predictedStartMs) }}</span>
                  <span
                    v-if="(getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin ?? 0) !== 0"
                    class="match-time-delta"
                  >
                    {{
                      (getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin ?? 0) > 0
                        ? `+${getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin}m`
                        : `${getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.delayMin}m`
                    }}
                  </span>
                </div>
                <div
                  v-if="getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.incomingOutlier"
                  class="match-outlier-tag"
                  :title="
                    t('schedule.pace_outlier_row_tip', {
                      from: getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.incomingOutlier!.fromBadge,
                      to: getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.incomingOutlier!.toBadge,
                      actual: getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.incomingOutlier!.actualIntervalMin.toFixed(1),
                      sched: getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.incomingOutlier!.scheduledIntervalMin?.toFixed(1) ?? '--'
                    })
                  "
                >
                  {{
                    t('schedule.pace_outlier_badge', {
                      min: Math.round(getMatchTiming(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.incomingOutlier!.excessMin)
                    })
                  }}
                </div>
                <div v-if="sched.description" class="match-desc-sub" :title="sched.description">{{ sched.description }}</div>
                <div class="match-action-pills">
                  <button
                    type="button"
                    class="btn-match-whiteboard"
                    :title="t('whiteboard.open_from_schedule')"
                    @mousedown.stop
                    @click.stop="emit('openWhiteboard', { matchNumber: sched.matchNumber, tournamentLevel: sched.tournamentLevel || 'QUALIFICATION', series: sched.series || 0 })"
                  >
                    <span class="material-icons">draw</span>
                  </button>
                  <button
                    type="button"
                    class="btn-match-ai"
                    :title="t('ai.ask_ai_about_match')"
                    @mousedown.stop
                    @click.stop="askAiForMatch(sched)"
                  >
                    <span class="material-icons">auto_awesome</span>
                  </button>
                </div>
              </div>
            </td>

            <!-- 红方联盟 -->
            <td class="td-alliance red-zone">
              <div class="station-grid">
                <div
                  v-for="st in ([{ station: 'red1' as const, team: sched.red1, label: 'R1' }, { station: 'red2' as const, team: sched.red2, label: 'R2' }])"
                  :key="st.station"
                  class="station-card red"
                  :class="{
                    'scouted': isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0),
                    'assigned-to-me': scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId === userStore.userId
                  }"
                >
                  <div class="station-top">
                    <span class="station-badge">{{ st.label }}</span>
                    <span class="team-number">#{{ st.team }}</span>
                    <PitStatusIndicator :team-number="st.team" size="sm" />
                    <span v-if="isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0)" class="material-icons scouted-icon" :title="t('schedule.scouted')">check</span>
                  </div>

                  <!-- Host 下拉排班 (支持留空) -->
                  <div v-if="isHost" class="assignment-control" @mousedown.stop>
                    <LiquidSelect
                      class="scout-select"
                      block
                      size="xs"
                      :model-value="scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId || ''"
                      :options="scoutSelectOptions"
                      :aria-label="`${st.station.toUpperCase()} Scout`"
                      @change="handleStationScoutChange(sched, st.station, $event)"
                    />
                  </div>

                  <!-- Scout 只读与跳转打分 -->
                  <div v-else class="scout-view-box">
                    <span class="scout-name-tag">
                      {{ scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutName || t('schedule.unassigned') }}
                    </span>
                    <button
                      v-if="scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId === userStore.userId"
                      class="btn-go-scout red"
                      @click.stop="handleGoToScout(sched.matchNumber, st.team, 'red', sched.tournamentLevel, sched.series || 0)"
                    >
                      {{ isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0) ? t('schedule.btn_scouted_again') : t('schedule.btn_go_scout') }}
                    </button>
                  </div>
                </div>
              </div>
            </td>

            <!-- 蓝方联盟 -->
            <td class="td-alliance blue-zone">
              <div class="station-grid">
                <div
                  v-for="st in ([{ station: 'blue1' as const, team: sched.blue1, label: 'B1' }, { station: 'blue2' as const, team: sched.blue2, label: 'B2' }])"
                  :key="st.station"
                  class="station-card blue"
                  :class="{
                    'scouted': isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0),
                    'assigned-to-me': scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId === userStore.userId
                  }"
                >
                  <div class="station-top">
                    <span class="station-badge">{{ st.label }}</span>
                    <span class="team-number">#{{ st.team }}</span>
                    <PitStatusIndicator :team-number="st.team" size="sm" />
                    <span v-if="isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0)" class="material-icons scouted-icon" :title="t('schedule.scouted')">check</span>
                  </div>

                  <div v-if="isHost" class="assignment-control" @mousedown.stop>
                    <LiquidSelect
                      class="scout-select"
                      block
                      size="xs"
                      :model-value="scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId || ''"
                      :options="scoutSelectOptions"
                      :aria-label="`${st.station.toUpperCase()} Scout`"
                      @change="handleStationScoutChange(sched, st.station, $event)"
                    />
                  </div>

                  <div v-else class="scout-view-box">
                    <span class="scout-name-tag">
                      {{ scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutName || t('schedule.unassigned') }}
                    </span>
                    <button
                      v-if="scheduleStore.getStationAssignment(sched.matchNumber, st.station, sched.tournamentLevel, sched.series || 0)?.scoutId === userStore.userId"
                      class="btn-go-scout blue"
                      @click.stop="handleGoToScout(sched.matchNumber, st.team, 'blue', sched.tournamentLevel, sched.series || 0)"
                    >
                      {{ isTeamScouted(sched.matchNumber, st.team, sched.tournamentLevel, sched.series || 0) ? t('schedule.btn_scouted_again') : t('schedule.btn_go_scout') }}
                    </button>
                  </div>
                </div>
              </div>
            </td>

            <!-- 官方比分展示与对账差额告警 -->
            <td class="td-score">
              <div v-if="getOfficialScore(sched.matchNumber, sched.tournamentLevel, sched.series || 0)" class="official-score-box">
                <span class="score-num red">{{ getOfficialScore(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.red }}</span>
                <span class="score-split">:</span>
                <span class="score-num blue">{{ getOfficialScore(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.blue }}</span>
              </div>
              <span v-else class="score-pending">—</span>

              <!-- 差额异常告警胶囊 -->
              <div
                v-if="getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.hasWarning"
                class="discrepancy-pill"
                :class="{ 'rank-top5': getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.isTop5 }"
                :title="getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.summaryMessage || t('schedule.discrepancy_warning_tooltip')"
                @click.stop="openAuditModal(sched.matchNumber, sched.tournamentLevel, sched.series || 0)"
              >
                <span class="material-icons warning-mini-icon">warning</span>
                <span class="diff-tag">
                  {{ getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)?.rank && getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.rank! <= 5 ? `Top${getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.rank} ` : '' }}±{{ getMatchDiscrepancy(sched.matchNumber, sched.tournamentLevel, sched.series || 0)!.maxDiff }}
                </span>
              </div>
            </td>
          </tr>
        </transition-group>
      </table>
    </div>
    </div>

    <!-- 导入弹窗 -->
    <ScheduleImportModal
      v-model:visible="showImportModal"
      :event="event"
      @imported="scheduleStore.loadSchedule(event?.id || '')"
    />

    <!-- 差额前5对账总结弹窗 -->
    <ScheduleAuditModal
      v-model:visible="showAuditModal"
      :focus-match-number="auditFocusMatch"
      :focus-tournament-level="auditFocusLevel"
      :focus-series="auditFocusSeries"
      @selectMatch="onLocateMatchFromAudit"
    />
  </div>
</template>

<style scoped src="./ScheduleManager.css"></style>

