<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import type { ScoutingRecord } from '@/types'
import { useRecordStore } from '@/stores/records'
import { useUserStore } from '@/stores/user'
import { useConnectionStore } from '@/stores/connection'
import { useEventStore } from '@/stores/events'
import { useToastStore } from '@/stores/toast'
import { useConfirm } from '@/composables/useConfirm'
import { hapticLight, hapticSuccess, hapticWarning } from '@/utils/haptics'
import { formatMatchBadge, getRecordTournamentLevel, sortRecordsChronologically } from '@/utils/tournament'
import { parseScoutRawData } from '@/utils/analytics/rankings'
import { calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import { getExistingEventCrdt } from 'prometheus-sync/crdt'
import {
  signScoutingRecordWithDeviceKey,
  withLocalCrdtWrite,
  writeScoutingRecordToCrdt
} from '@/services/scoutingSync'
import { useRightSlideCascade } from '@/composables/useRightSlideCascade'
import {
  EASE_BLOOM,
  EASE_LIQUID,
  LIQUID_BUD,
  LIQUID_MS,
  isReducedMotionPreferred
} from '@/utils/motion'

defineOptions({ name: 'HistoryList' })

const { t } = useI18n()
const recordStore = useRecordStore()
const userStore = useUserStore()
const connStore = useConnectionStore()
const eventStore = useEventStore()
const toastStore = useToastStore()
const { showConfirm } = useConfirm()

const props = defineProps<{
  records: ScoutingRecord[]
  loading: boolean
}>()

const emit = defineEmits<{
  (e: 'editRecord', record: ScoutingRecord): void
  (e: 'deleteRecord', record: ScoutingRecord): void
}>()

const route = useRoute()
const highlightMatch = computed(() => Number(route.query.highlightMatch))
const highlightTeam = computed(() => Number(route.query.highlightTeam))
const highlightLevel = computed(() => route.query.highlightLevel ? String(route.query.highlightLevel).toUpperCase() : null)

function isConflictHighlighted(rec: ScoutingRecord) {
  if (highlightMatch.value !== rec.matchNumber || highlightTeam.value !== rec.teamNumber) return false
  if (highlightLevel.value) {
    return getRecordTournamentLevel(rec) === highlightLevel.value
  }
  return true
}

const sortedRecords = computed(() => sortRecordsChronologically(props.records))

const hasScrolled = ref(false)

// Reset scroll flag if the URL highlight targets change
watch([highlightMatch, highlightTeam, highlightLevel], () => {
  hasScrolled.value = false
})

watch([highlightMatch, highlightTeam, highlightLevel, () => sortedRecords.value], async ([m, t]) => {
  if (m && t && !hasScrolled.value && sortedRecords.value.length > 0) {
    await nextTick()
    const targetRec = sortedRecords.value.find(r => 
      r.matchNumber === m && 
      r.teamNumber === t && 
      (!highlightLevel.value || getRecordTournamentLevel(r) === highlightLevel.value)
    )
    if (targetRec) {
      const el = document.getElementById('history-card-' + targetRec.id)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        hasScrolled.value = true
      }
    }
  }
}, { immediate: true })

function isRecordSynced(rec: ScoutingRecord): boolean {
  return rec.syncStatus === 'SYNCED'
}

function syncIcon(rec: ScoutingRecord): string {
  return isRecordSynced(rec) ? 'check_circle' : 'hourglass_empty'
}

function syncTooltip(rec: ScoutingRecord): string {
  return isRecordSynced(rec)
    ? t('history.sync_synced')
    : t('history.sync_pending')
}

function canEditRecord(rec: ScoutingRecord): boolean {
  // 1. Host 账户：拥有最高管理权限，可以更改任何一个人的记录（无论是否已同步）
  if (eventStore.isHost) return true

  // 获取当前登录用户 ID（优先 store，备选 localStorage）
  const currentUserId = userStore.userId || (() => {
    try {
      const cached = localStorage.getItem('scoutingpro-user')
      return cached ? (JSON.parse(cached)?.id || '') : ''
    } catch {
      return ''
    }
  })()

  // 2. 如果存在当前用户 ID，且记录明确属于其他人，普通 Scout 绝不允许编辑（包括冲突记录）！
  if (currentUserId && rec.scoutId && rec.scoutId !== currentUserId) {
    return false
  }

  // 3. 普通 Scout 账户只能编辑属于自己的记录（无论是否已同步或是否冲突）
  if (currentUserId && rec.scoutId === currentUserId) return true

  // 4. 无用户态环境（如未设用户状态的轻量单测）：尚未权威同步的记录或冲突记录允许编辑
  if (!currentUserId) {
    if (!isRecordSynced(rec)) return true
    if (rec.isConflict) return true
  }

  return false
}

function startEdit(record: ScoutingRecord) {
  if (!canEditRecord(record)) return
  emit('editRecord', record)
}

// Why: delete shares the exact ownership boundary as edit (Host can delete any record;
// regular scouts can only soft-delete their own record to resolve duplicate conflicts).
function canDeleteRecord(rec: ScoutingRecord): boolean {
  return canEditRecord(rec)
}

const deletingIds = ref<Set<string>>(new Set())

async function confirmDeleteRecord(rec: ScoutingRecord) {
  if (!canDeleteRecord(rec) || deletingIds.value.has(rec.id)) return
  hapticWarning()
  const confirmed = await showConfirm({
    title: t('history.delete_confirm_title'),
    message: t('history.delete_confirm_msg', {
      match: formatMatchBadge(rec),
      team: rec.teamNumber
    }),
    confirmText: t('history.btn_delete'),
    cancelText: t('history.btn_cancel'),
    type: 'danger'
  })
  if (!confirmed) return
  deletingIds.value.add(rec.id)
  try {
    const res = await recordStore.deleteRecord(rec.id)
    if (res?.success) {
      hapticSuccess()
      emit('deleteRecord', rec)
      toastStore.showToast(t('history.delete_success'), 'success')
    }
  } finally {
    deletingIds.value.delete(rec.id)
  }
}

function canShowResync(rec: ScoutingRecord): boolean {
  return (!eventStore.isHost || connStore.isStandbyHost) && !isRecordSynced(rec) && rec.scoutId === userStore.userId
}

async function retrySyncRecord(record: ScoutingRecord) {
  hapticLight()
  record.syncStatus = 'PENDING'
  if (!connStore.isConnected) {
    hapticWarning()
    toastStore.showToast(t('history.resync_offline_queued'), 'warning')
    return
  }

  if (!record.authorSig || !record.authorPubKey) {
    await signScoutingRecordWithDeviceKey(record)
  }
  if (!record.authorSig || !record.authorPubKey) {
    hapticWarning()
    toastStore.showToast(t('history.resync_offline_queued'), 'warning')
    return
  }

  const crdtHandle = record.eventId ? getExistingEventCrdt(record.eventId) : undefined
  if (record.eventId && crdtHandle) {
    withLocalCrdtWrite(record.eventId, () => {
      writeScoutingRecordToCrdt(crdtHandle.store, record)
    })
  }

  const synced = await connStore.triggerCrdtSync('host')
  if (synced) {
    await recordStore.markSynced([record.id])
    hapticSuccess()
    toastStore.showToast(t('history.resync_triggered'), 'info')
  } else {
    hapticWarning()
    toastStore.showToast(t('history.resync_offline_queued'), 'warning')
  }
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleString()
}

function getScoutDisplayName(rec: ScoutingRecord): string {
  if (rec.scoutName && rec.scoutName.trim()) {
    return rec.scoutName.trim()
  }
  if (rec.scoutId && rec.scoutId === userStore.userId && userStore.username) {
    return userStore.username
  }
  const peer = connStore.connectedScouts?.find(s => s.id === rec.scoutId)
  if (peer && peer.name) {
    return peer.name
  }
  return t('history.anonymous_scout')
}

function getMatchSummaryMeta(rec: ScoutingRecord) {
  const parsed = parseScoutRawData(rec.rawData)
  const e = parsed.endgame
  const predictCycleSec =
    parsed.predictCycleTimeSec ??
    calcMatchPredictCycleTime(parsed.teleopCycles, parsed.teleopCycleTimestamps)
  const hasBiobuzzDetails =
    e.teleopPark ||
    e.flowerNectars > 0 ||
    e.flowerBottomBonusCount > 0 ||
    e.flowerPollens > 0 ||
    e.gardenBalls > 0 ||
    e.flowerDescore ||
    e.g410EarlyFlowerFoul ||
    predictCycleSec !== null
  return {
    endgame: e,
    predictCycleSec,
    hasBiobuzzDetails
  }
}

const highlightElRef = ref<HTMLElement | null>(null)

function onCardEnter(e: MouseEvent) {
  const target = e.currentTarget as HTMLElement
  const hl = highlightElRef.value
  if (target && hl) {
    hl.style.transform = `translate3d(0, ${target.offsetTop}px, 0)`
    hl.style.height = `${target.offsetHeight}px`
    hl.style.opacity = '1'
  }
}

function onListLeave() {
  const hl = highlightElRef.value
  if (hl) {
    hl.style.opacity = '0'
  }
}

interface HistoryDisplayVM {
  summaryMeta: ReturnType<typeof getMatchSummaryMeta>
  formattedDate: string
  scoutDisplayName: string
  canEdit: boolean
  canDelete: boolean
  canResync: boolean
}

// Why: Memoize per-record JSON.parse, toLocaleString, and ownership checks so hovering/scrolling
// over hundreds of history cards never re-parses rawData or re-formats dates synchronously.
const recordDisplayMap = computed<Map<string, HistoryDisplayVM>>(() => {
  // Touch reactive auth/conn/event deps explicitly
  void eventStore.isHost
  void userStore.userId
  void userStore.username
  void connStore.isStandbyHost
  void connStore.connectedScouts
  const map = new Map<string, HistoryDisplayVM>()
  for (const rec of sortedRecords.value) {
    map.set(rec.id, {
      summaryMeta: getMatchSummaryMeta(rec),
      formattedDate: formatDate(rec.createdAt),
      scoutDisplayName: getScoutDisplayName(rec),
      canEdit: canEditRecord(rec),
      canDelete: canDeleteRecord(rec),
      canResync: canShowResync(rec)
    })
  }
  return map
})

function getDisplayVm(rec: ScoutingRecord): HistoryDisplayVM {
  return recordDisplayMap.value.get(rec.id) ?? {
    summaryMeta: getMatchSummaryMeta(rec),
    formattedDate: formatDate(rec.createdAt),
    scoutDisplayName: getScoutDisplayName(rec),
    canEdit: canEditRecord(rec),
    canDelete: canDeleteRecord(rec),
    canResync: canShowResync(rec)
  }
}

// Staggered Right-Slide Entrance on initial load/KeepAlive tab activation + Local Add/Delete (CRDT sync NEVER animates)
const historyPanelRef = ref<HTMLElement | null>(null)
useRightSlideCascade({
  containerRef: historyPanelRef,
  itemSelector: '.history-list .history-card',
  isLoading: () => props.loading,
  itemCount: () => sortedRecords.value.length
})

const allowLocalReflow = ref(false)
const pendingLocalAddedIds = new Set<string>()
const pendingLocalDeletedIds = new Set<string>()
const leaveRectCache = new WeakMap<HTMLElement, { left: number; top: number; width: number }>()
let reflowResetTimer: ReturnType<typeof setTimeout> | null = null

function scheduleReflowReset() {
  if (reflowResetTimer) clearTimeout(reflowResetTimer)
  reflowResetTimer = setTimeout(() => {
    allowLocalReflow.value = false
    reflowResetTimer = null
  }, 450)
}

const stopRecordActionListener = recordStore.$onAction(({ name, args }) => {
  if (name === 'deleteRecord') {
    const recordId = typeof args[0] === 'string' ? args[0] : ''
    if (recordId) {
      pendingLocalDeletedIds.add(recordId)
      allowLocalReflow.value = true
      scheduleReflowReset()
    }
  } else if (name === 'addRecord' || name === 'updateRecord') {
    const rec = args[0] as Partial<ScoutingRecord> | undefined
    if (rec?.id && name === 'addRecord') {
      pendingLocalAddedIds.add(rec.id)
      allowLocalReflow.value = true
      scheduleReflowReset()
    }
  } else if (name === 'syncRecordsFromCrdt' || name === 'bulkSync' || name === 'fetchRecords') {
    if (reflowResetTimer) {
      clearTimeout(reflowResetTimer)
      reflowResetTimer = null
    }
    allowLocalReflow.value = false
  }
})

onUnmounted(() => {
  stopRecordActionListener()
  if (reflowResetTimer) {
    clearTimeout(reflowResetTimer)
    reflowResetTimer = null
  }
})

function beforeEnter(el: Element) {
  const htmlEl = el as HTMLElement
  if (!htmlEl.classList.contains('history-card') || isReducedMotionPreferred()) return
  const recordId = htmlEl.dataset.recordId || ''
  if (recordId && pendingLocalAddedIds.has(recordId)) {
    htmlEl.style.opacity = String(LIQUID_BUD.initial.opacity)
    htmlEl.style.transform = `translateX(${LIQUID_BUD.initial.x}px) scale(${LIQUID_BUD.initial.scaleX}, ${LIQUID_BUD.initial.scaleY})`
  }
}

function enter(el: Element, done: () => void) {
  const htmlEl = el as HTMLElement
  const clearInline = () => {
    htmlEl.style.removeProperty('transition')
    htmlEl.style.removeProperty('opacity')
    htmlEl.style.removeProperty('transform')
    done()
  }

  if (!htmlEl.classList.contains('history-card') || isReducedMotionPreferred()) {
    clearInline()
    return
  }

  const recordId = htmlEl.dataset.recordId || ''
  if (recordId && pendingLocalAddedIds.has(recordId)) {
    pendingLocalAddedIds.delete(recordId)
    if (typeof htmlEl.animate === 'function') {
      htmlEl.style.removeProperty('opacity')
      htmlEl.style.removeProperty('transform')
      const anim = htmlEl.animate(
        [
          {
            opacity: LIQUID_BUD.initial.opacity,
            transform: `translateX(${LIQUID_BUD.initial.x}px) scale(${LIQUID_BUD.initial.scaleX}, ${LIQUID_BUD.initial.scaleY})`,
            clipPath: 'inset(0 100% 0 0 round 24px)'
          },
          {
            opacity: LIQUID_BUD.animate.opacity,
            transform: 'translateX(0px) scale(1, 1)',
            clipPath: 'inset(0 0% 0 0 round 12px)'
          }
        ],
        {
          duration: 340,
          easing: `cubic-bezier(${EASE_BLOOM.join(', ')})`,
          fill: 'none'
        }
      )
      if (anim) {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearInline()
        }
        anim.onfinish = finish
        anim.oncancel = finish
        setTimeout(finish, 360)
        return
      }
    }
    htmlEl.style.transition =
      'opacity 260ms var(--motion-ease-bloom), transform 280ms var(--motion-ease-bloom)'
    htmlEl.style.opacity = '1'
    htmlEl.style.transform = 'translateX(0) scale(1, 1)'
    setTimeout(clearInline, 300)
    return
  }

  // CRDT sync refresh: zero enter animation
  clearInline()
}

function beforeLeave(el: Element) {
  const htmlEl = el as HTMLElement
  if (!htmlEl.classList.contains('history-card') || isReducedMotionPreferred()) return
  const recordId = htmlEl.dataset.recordId || ''
  if (!recordId || !pendingLocalDeletedIds.has(recordId)) return
  leaveRectCache.set(htmlEl, {
    left: htmlEl.offsetLeft,
    top: htmlEl.offsetTop,
    width: htmlEl.offsetWidth
  })
}

function leave(el: Element, done: () => void) {
  const htmlEl = el as HTMLElement
  const recordId = htmlEl.dataset.recordId || ''
  if (!htmlEl.classList.contains('history-card') || isReducedMotionPreferred() || !recordId || !pendingLocalDeletedIds.has(recordId)) {
    done()
    return
  }
  pendingLocalDeletedIds.delete(recordId)
  const rect = leaveRectCache.get(htmlEl)
  if (rect) {
    htmlEl.style.position = 'absolute'
    htmlEl.style.left = `${rect.left}px`
    htmlEl.style.top = `${rect.top}px`
    htmlEl.style.width = `${rect.width}px`
  }
  htmlEl.style.pointerEvents = 'none'

  if (typeof htmlEl.animate === 'function') {
    const anim = htmlEl.animate(
      [
        {
          opacity: 1,
          transform: 'translateX(0px) scale(1, 1)',
          clipPath: 'inset(0 0% 0 0 round 12px)'
        },
        {
          opacity: LIQUID_BUD.exit.opacity,
          transform: `translateX(${LIQUID_BUD.exit.x}px) scale(${LIQUID_BUD.exit.scaleX}, ${LIQUID_BUD.exit.scaleY})`,
          clipPath: LIQUID_BUD.exit.clipPath
        }
      ],
      {
        duration: LIQUID_MS.exit,
        easing: `cubic-bezier(${EASE_LIQUID.join(', ')})`,
        fill: 'both'
      }
    )
    if (anim) {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        done()
      }
      anim.onfinish = finish
      anim.oncancel = finish
      setTimeout(finish, LIQUID_MS.exit + 30)
      return
    }
  }

  htmlEl.style.transition = `opacity ${LIQUID_MS.exit}ms var(--motion-ease-liquid), transform ${LIQUID_MS.exit}ms var(--motion-ease-liquid)`
  htmlEl.style.opacity = String(LIQUID_BUD.exit.opacity)
  htmlEl.style.transform = `translateX(${LIQUID_BUD.exit.x}px) scale(${LIQUID_BUD.exit.scaleX}, ${LIQUID_BUD.exit.scaleY})`
  setTimeout(done, LIQUID_MS.exit + 20)
}
</script>

<template>
  <div ref="historyPanelRef" class="history-panel">
    <div v-if="loading" class="loading-msg">{{ t('history.loading') }}</div>
    <div v-else-if="sortedRecords.length === 0" class="empty-state">
      <p>{{ t('history.no_data') }}</p>
    </div>
    <transition-group 
      v-else 
      class="history-list" 
      tag="div" 
      :css="false"
      :move-class="allowLocalReflow && !isReducedMotionPreferred() ? 'history-move' : ''"
      @before-enter="beforeEnter" 
      @enter="enter" 
      @before-leave="beforeLeave"
      @leave="leave"
      style="position: relative;" 
      @mouseleave="onListLeave"
    >
      <div ref="highlightElRef" class="hover-highlight" style="opacity: 0;" key="highlight-bg"></div>
      <div
        v-for="(rec, index) in sortedRecords"
        :key="rec.id"
        :data-index="index"
        :data-record-id="rec.id"
        :data-scout-id="rec.scoutId"
        :id="'history-card-' + rec.id"
        class="history-card"
        :class="{ 
          'highlight-conflict': isConflictHighlighted(rec),
          'is-conflict-card': rec.isConflict
        }"
        @mouseenter="onCardEnter"
      >
        <div class="card-main">
          <div class="card-info">
            <span class="card-teams">
              {{ t('history.match') }} #{{ formatMatchBadge(rec) }} | {{ t('history.team') }} #{{ rec.teamNumber }}
            </span>
            <div class="card-meta">
              <span class="card-date">{{ getDisplayVm(rec).formattedDate }}</span>
              <span v-if="rec.scoutId || rec.scoutName" class="card-scout-id" :title="getDisplayVm(rec).scoutDisplayName">
                <span class="material-icons scout-meta-icon">person</span>
                <span class="scout-meta-name">{{ getDisplayVm(rec).scoutDisplayName }}</span>
              </span>
            </div>
          </div>
          <div class="card-right">
            <span
              v-if="recordStore.scoutReliability[rec.scoutId] === 'low'"
              class="material-icons"
              style="font-size: 18px; color: var(--status-error); margin-right: 4px;"
              title="Low Reliability: High deviation from official scores"
            >warning</span>
            <span class="card-score">{{ rec.totalScore }} {{ t('history.pts') }}</span>
            <span
              class="sync-badge material-icons"
              :class="{ 'is-synced': isRecordSynced(rec), 'is-pending': !isRecordSynced(rec) }"
              style="font-size: 18px; vertical-align: bottom;"
              :title="syncTooltip(rec)"
            >{{ syncIcon(rec) }}</span>
          </div>
        </div>

        <div v-if="rec.isConflict" class="conflict-badge">
          <span class="material-icons">error_outline</span> {{ t('toast.conflict_badge') }}
        </div>

        <!-- Quick detail -->
        <div class="card-detail">
          <span>{{ t('history.auto') }}: {{ rec.autoScore }} {{ t('history.pts') }}</span>
          <span>{{ t('history.teleop') }}: {{ rec.teleopScore }} {{ t('history.pts') }}</span>
          <span>{{ t('history.endgame') }}: {{ rec.endgameScore }} {{ t('history.pts') }}</span>
        </div>

        <div v-if="getDisplayVm(rec).summaryMeta.hasBiobuzzDetails" class="card-biobuzz-pills">
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.flowerNectars > 0" class="biobuzz-pill">
            N {{ getDisplayVm(rec).summaryMeta.endgame.flowerNectars }}
            <template v-if="getDisplayVm(rec).summaryMeta.endgame.flowerBottomBonusCount > 0">
              (B{{ getDisplayVm(rec).summaryMeta.endgame.flowerBottomBonusCount }})
            </template>
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.flowerPollens > 0" class="biobuzz-pill">
            P {{ getDisplayVm(rec).summaryMeta.endgame.flowerPollens }}
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.gardenBalls > 0" class="biobuzz-pill">
            G {{ getDisplayVm(rec).summaryMeta.endgame.gardenBalls }}
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.teleopPark" class="biobuzz-pill is-park">
            Park +5
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.flowerDescore" class="biobuzz-pill is-descore">
            Descore
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.endgame.g410EarlyFlowerFoul" class="biobuzz-pill is-foul">
            G410
          </span>
          <span v-if="getDisplayVm(rec).summaryMeta.predictCycleSec !== null" class="biobuzz-pill is-cycle">
            {{ t('scouting.predict_cycle_time') }}: {{ getDisplayVm(rec).summaryMeta.predictCycleSec }}s
          </span>
        </div>

        <!-- Edit, Delete & Resync buttons -->
        <div v-if="getDisplayVm(rec).canEdit || getDisplayVm(rec).canDelete || getDisplayVm(rec).canResync" class="card-actions">
          <button
            v-if="getDisplayVm(rec).canEdit"
            class="btn-edit"
            :class="{ 'btn-edit-conflict': rec.isConflict }"
            @click="startEdit(rec)"
          >
            <span class="material-icons" style="font-size: 16px; margin-right: 4px;">edit</span> {{ t('history.btn_edit') }}
          </button>

          <button
            v-if="getDisplayVm(rec).canDelete"
            type="button"
            class="btn-delete"
            :disabled="deletingIds.has(rec.id)"
            @click="confirmDeleteRecord(rec)"
          >
            <span class="material-icons" style="font-size: 16px; margin-right: 4px;">delete_outline</span> {{ t('history.btn_delete') }}
          </button>

          <button
            v-if="getDisplayVm(rec).canResync"
            type="button"
            class="btn-resync"
            @click="retrySyncRecord(rec)"
            :title="connStore.isConnected ? t('history.btn_resync') : t('history.resync_offline_queued')"
          >
            <span class="material-icons" style="font-size: 16px; margin-right: 4px;">sync</span> {{ t('history.btn_resync') }}
          </button>
        </div>
      </div>
    </transition-group>
  </div>
</template>

<style scoped>
.history-panel {
  max-width: 640px;
  margin: 0 auto;
}

.loading-msg,
.empty-state {
  text-align: center;
  padding: 48px;
  color: var(--muted-foreground);
}

.loading-msg {
  animation: history-loading-breath 1.2s var(--motion-ease-liquid) infinite;
}

@keyframes history-loading-breath {
  0%, 100% {
    opacity: 0.5;
  }
  50% {
    opacity: 1;
  }
}

.history-move {
  transition: transform 340ms var(--motion-ease-liquid);
}

@media (prefers-reduced-motion: reduce) {
  .loading-msg {
    animation: none;
    opacity: 1;
  }
  .history-move {
    transition: none;
  }
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.history-card {
  contain: layout style;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px 20px;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

/* Why: Guard subtle card lift behind fine-pointer hover so touch taps never stick lifted; CSS transform does not alter offsetTop/offsetHeight used by .hover-highlight below. */
@media (hover: hover) and (pointer: fine) {
  .history-card:hover {
    transform: translateY(-1px);
  }
}

/* Why: Slide .hover-highlight via compositor translate3d(0, y, 0) instead of animating top/height to eliminate hover layout thrash. */
.hover-highlight {
  position: absolute;
  top: 0;
  left: -4px;
  right: -4px;
  background: color-mix(in srgb, var(--g-50) 4%, transparent);
  border: 1px solid var(--border-subtle);
  pointer-events: none;
  transition: transform var(--motion-duration-moderate) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
  z-index: 10;
  border-radius: 14px;
}



.history-card.highlight-conflict,
.history-card.is-conflict-card {
  border-color: var(--status-error) !important;
  animation: pulse-conflict 2.5s infinite ease-in-out;
  background-color: var(--status-error-bg);
}

@keyframes pulse-conflict {
  0%, 100% { opacity: 1; border-color: var(--status-error); }
  50% { opacity: 0.85; border-color: var(--status-error-border); }
}

@media (prefers-reduced-motion: reduce) {
  .history-card.highlight-conflict,
  .history-card.is-conflict-card {
    animation: none;
  }
}

.conflict-badge {
  color: var(--status-error);
  font-weight: 700;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 10px;
}

.conflict-badge .material-icons {
  font-size: 16px;
}

.btn-edit-conflict {
  background: var(--status-error) !important;
  color: var(--destructive-foreground) !important;
}

.btn-edit-conflict:hover {
  background: color-mix(in srgb, var(--status-error) 85%, var(--g-950)) !important;
}

.history-card.editing {
  border-color: var(--primary);
}

.card-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.card-teams {
  font-weight: 600;
  font-size: 15px;
}

.card-date {
  font-size: 12px;
  color: var(--muted-foreground);
}

.card-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.card-scout-id {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--muted-foreground);
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  padding: 1px 6px;
  border-radius: 4px;
}

.scout-meta-icon {
  font-size: 13px;
  color: var(--primary);
}

.scout-meta-text {
  font-family: var(--font-mono);
}

.scout-meta-name {
  color: var(--foreground);
  font-weight: 500;
  margin-left: 2px;
}

.card-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.card-score {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 20px;
  font-weight: 800;
  color: var(--primary);
}

.sync-badge {
  font-size: 18px;
  cursor: default;
}

.card-detail {
  display: flex;
  gap: 16px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted-foreground);
}

.card-actions {
  margin-top: 10px;
  display: flex;
  gap: 8px;
}

.btn-edit,
.btn-delete,
.btn-save,
.btn-cancel {
  display: inline-flex;
  align-items: center;
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-edit {
  background: var(--surface-elevated);
  border: 1px solid var(--border-strong);
  color: var(--foreground);
}

.btn-edit:hover {
  background: var(--surface-hover);
  border-color: var(--g-500);
}

.btn-delete {
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--status-error) 45%, transparent);
  color: var(--status-error);
}

.btn-delete:hover:not(:disabled) {
  background: color-mix(in srgb, var(--status-error) 14%, transparent);
  border-color: var(--status-error);
}

.btn-delete:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-save {
  background: var(--primary);
  color: var(--on-primary);
  font-weight: 700;
}

.btn-save:hover {
  background: var(--s-300);
}

.btn-cancel {
  background: var(--surface-elevated);
  border: 1px solid var(--border-strong);
  color: var(--muted-foreground);
}

.btn-cancel:hover {
  background: var(--surface-hover);
  color: var(--foreground);
}

.sync-badge.is-synced {
  color: var(--status-success);
}

.sync-badge.is-pending {
  color: var(--status-warning);
}

.btn-resync {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--status-warning-border);
  background: var(--status-warning-bg);
  color: var(--status-warning);
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-resync:hover {
  background: color-mix(in srgb, var(--status-warning) 22%, transparent);
  border-color: var(--status-warning);
}

.btn-resync:active {
  transform: scale(0.97);
}

.card-biobuzz-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.biobuzz-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--foreground);
}

.biobuzz-pill.is-park {
  border-color: var(--status-info-border);
  color: var(--status-info);
}

.biobuzz-pill.is-cycle {
  border-color: var(--status-success-border);
  color: var(--status-success);
}

.biobuzz-pill.is-descore {
  border-color: var(--status-ai-border);
  color: var(--status-ai);
}

.biobuzz-pill.is-foul {
  border-color: var(--status-warning-border);
  background: var(--status-warning-bg);
  color: var(--status-warning);
}
</style>

