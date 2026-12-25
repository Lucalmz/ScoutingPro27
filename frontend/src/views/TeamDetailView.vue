<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRouter, onBeforeRouteLeave } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { BLUR_CROSSFADE, EASE_BLOOM, LIQUID_MS, isReducedMotionPreferred } from '@/utils/motion'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { useEventStore } from '@/stores/events'
import { useUserStore } from '@/stores/user'
import { useToastStore } from '@/stores/toast'
import { useAiStore } from '@/stores/ai'
import { disposeEventCrdt, getExistingEventCrdt } from 'prometheus-sync/crdt'
import { isDesktopHost } from '@/services/photoStorage'
import { isMobileDevice } from '@/composables/useIsMobile'
import TagPicker from '@/components/common/TagPicker.vue'
import ConnectionStatus from '@/components/common/ConnectionStatus.vue'
import { usePitScoutStore } from '@/stores/pitScout'
import { useCustomFieldsStore } from '@/stores/customFields'
import PitScoutFormDrawer from '@/components/pit/PitScoutFormDrawer.vue'
import type { ScoutingRecord } from '@/types'
import { sortRecordsChronologically, formatMatchBadge } from '@/utils/tournament'
import { parseScoutRawData } from '@/utils/analytics/rankings'
import { calcMatchPredictCycleTime, aggregateTeamPredictCycleStats, calcMatchAutoCycleTime, aggregateTeamAutoCycleStats } from '@/utils/analytics/predictCycleTime'
import TeamPitProfileCard from './components/TeamPitProfileCard.vue'
import TeamCustomMetricsCard from './components/TeamCustomMetricsCard.vue'
import {
  computeTeamMatchCustomMetrics,
  computeTeamFormulaMetrics,
  computeTeamPitCustomSpecs,
  buildMatchCustomBadges
} from './composables/useTeamCustomMetrics'

const props = defineProps<{
  eventId: string
  teamNumber: string
}>()

const router = useRouter()
const { t, locale } = useI18n()
const recordStore = useRecordStore()
const pitStore = usePitScoutStore()
const customFieldsStore = useCustomFieldsStore()
const eventStore = useEventStore()
const userStore = useUserStore()
const connStore = useConnectionStore()
const toastStore = useToastStore()
const aiStore = useAiStore()
const isPitDrawerOpen = ref(false)

async function askAiAboutTeam() {
  if (isNaN(teamNumVal.value)) return
  await aiStore.openCopilotForTeam(props.eventId, teamNumVal.value, undefined, locale.value)
  const target =
    typeof window !== 'undefined' && window.innerWidth <= 768
      ? `/event/${props.eventId}?tab=ai`
      : `/event/${props.eventId}`
  router.push(target)
}

const teamNumVal = computed(() => parseInt(props.teamNumber))
const unifiedTeam = computed(() => isNaN(teamNumVal.value) ? undefined : pitStore.getUnifiedTeam(teamNumVal.value))

const teamMatches = computed<ScoutingRecord[]>(() => {
  return sortRecordsChronologically(
    recordStore.activeRecords.filter(r => (!props.eventId || r.eventId === props.eventId) && r.teamNumber === parseInt(props.teamNumber))
  )
})

const editingMatchId = ref<string | null>(null)
const editCommentText = ref('')
const isSaving = ref(false)
const hasInitialMatchesShown = ref(false)
const sheetCardRef = ref<HTMLElement | null>(null)
let sheetMountAnim: Animation | null = null

watch(
  () => teamMatches.value.length,
  (len) => {
    if (len > 0 && !hasInitialMatchesShown.value) {
      nextTick(() => {
        hasInitialMatchesShown.value = true
      })
    }
  },
  { immediate: true }
)

function beforeMatchEnter(el: Element) {
  if (hasInitialMatchesShown.value || isReducedMotionPreferred()) return
  const htmlEl = el as HTMLElement
  htmlEl.style.opacity = '0'
  htmlEl.style.transform = 'translateY(12px)'
}

function enterMatch(el: Element, done: () => void) {
  const htmlEl = el as HTMLElement
  const clearInline = () => {
    htmlEl.style.removeProperty('transition')
    htmlEl.style.removeProperty('opacity')
    htmlEl.style.removeProperty('transform')
    done()
  }
  if (hasInitialMatchesShown.value || isReducedMotionPreferred()) {
    clearInline()
    return
  }
  const index = parseInt(htmlEl.dataset.index || '0', 10)
  const delay = Math.min(index, LIQUID_MS.listStaggerMax) * LIQUID_MS.listStagger
  requestAnimationFrame(() => {
    setTimeout(() => {
      htmlEl.style.transition =
        'opacity 260ms var(--motion-ease-out), transform 280ms var(--motion-ease-bloom)'
      htmlEl.style.opacity = '1'
      htmlEl.style.transform = 'translateY(0)'
      setTimeout(clearInline, 300)
    }, delay)
  })
}

function canEditRecord(rec: ScoutingRecord): boolean {
  if (eventStore.isHost) return true
  const currentUserId =
    userStore.userId ||
    (() => {
      try {
        const raw = localStorage.getItem('scoutingpro-user')
        return raw ? (JSON.parse(raw)?.id as string | undefined) : undefined
      } catch {
        return undefined
      }
    })()
  if (currentUserId && rec.scoutId && rec.scoutId !== currentUserId) {
    return false
  }
  if (currentUserId && rec.scoutId === currentUserId) return true
  if (!currentUserId) return true
  return false
}

function startEditComment(match: ScoutingRecord) {
  if (!canEditRecord(match)) return
  editingMatchId.value = match.id
  editCommentText.value = match.notes || ''
}

function cancelEditComment() {
  editingMatchId.value = null
  editCommentText.value = ''
}

function handleBack() {
  router.push(`/event/${props.eventId}`)
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (isPitDrawerOpen.value || e.defaultPrevented) return
    handleBack()
  }
}

const activeMatchFields = computed(() => {
  return props.eventId ? customFieldsStore.getActiveFields(props.eventId, 'MATCH') : []
})

const activePitFields = computed(() => {
  return props.eventId ? customFieldsStore.getActiveFields(props.eventId, 'PIT') : []
})

const activeTeamFields = computed(() => {
  return props.eventId ? customFieldsStore.getActiveFields(props.eventId, 'TEAM') : []
})

const allEventCustomFields = computed(() => [
  ...activeMatchFields.value,
  ...activePitFields.value,
  ...activeTeamFields.value
])

const teamRankingRow = computed(() => {
  if (isNaN(teamNumVal.value)) return undefined
  return recordStore.rankings?.find(r => r.teamNumber === teamNumVal.value)
})

const teamMatchCustomMetrics = computed(() => {
  return [
    ...computeTeamMatchCustomMetrics(activeMatchFields.value, teamMatches.value, allEventCustomFields.value),
    ...computeTeamFormulaMetrics(activeTeamFields.value, {
      rankingRow: teamRankingRow.value,
      pitRecord: unifiedTeam.value?.pitRecord,
      matchRecords: teamMatches.value,
      allFields: allEventCustomFields.value
    })
  ]
})

const teamPitCustomSpecs = computed(() => {
  return computeTeamPitCustomSpecs(activePitFields.value, unifiedTeam.value?.pitRecord, t, allEventCustomFields.value)
})

function getMatchCustomBadges(match: ScoutingRecord) {
  return buildMatchCustomBadges(activeMatchFields.value, match, t, allEventCustomFields.value)
}

const teamAutoStats = computed(() => {
  return aggregateTeamAutoCycleStats(
    teamMatches.value.map(match => {
      const parsed = parseScoutRawData(match.rawData)
      return {
        autoCycles: parsed.autoCycles,
        autoCycleTimestamps: parsed.autoCycleTimestamps,
        isBroken: match.isBroken
      }
    })
  )
})

const teamPredictStats = computed(() => {
  return aggregateTeamPredictCycleStats(
    teamMatches.value.map(match => {
      const parsed = parseScoutRawData(match.rawData)
      return {
        teleopCycles: parsed.teleopCycles,
        teleopCycleTimestamps: parsed.teleopCycleTimestamps,
        isBroken: match.isBroken
      }
    })
  )
})

function getMatchBiobuzzMeta(match: ScoutingRecord) {
  const parsed = parseScoutRawData(match.rawData)
  const autoCycleSec =
    parsed.autoCycleTimeSec ??
    calcMatchAutoCycleTime(parsed.autoCycles, parsed.autoCycleTimestamps)
  const predictCycleSec =
    parsed.predictCycleTimeSec ??
    calcMatchPredictCycleTime(parsed.teleopCycles, parsed.teleopCycleTimestamps)
  return {
    teleopCyclesCount: parsed.teleopCycles.length,
    endgame: parsed.endgame,
    autoCycleSec,
    predictCycleSec
  }
}

interface TeamMatchViewModel {
  match: ScoutingRecord
  biobuzz: ReturnType<typeof getMatchBiobuzzMeta>
  hasBiobuzzDetails: boolean
  customBadges: ReturnType<typeof getMatchCustomBadges>
  canEdit: boolean
}

// Why: Precompute parsed rawData and custom field badges per match so typing comments
// does not trigger repeated synchronous JSON.parse calls on every keystroke.
const teamMatchViewModels = computed<TeamMatchViewModel[]>(() => {
  void eventStore.isHost
  void userStore.userId
  return teamMatches.value.map(match => {
    const biobuzz = getMatchBiobuzzMeta(match)
    const hasBiobuzzDetails =
      biobuzz.endgame.flowerNectars > 0 ||
      biobuzz.endgame.flowerPollens > 0 ||
      biobuzz.endgame.gardenBalls > 0 ||
      biobuzz.endgame.teleopPark ||
      biobuzz.endgame.flowerDescore ||
      biobuzz.endgame.g410EarlyFlowerFoul ||
      biobuzz.autoCycleSec !== null ||
      biobuzz.predictCycleSec !== null ||
      biobuzz.teleopCyclesCount > 0
    return {
      match,
      biobuzz,
      hasBiobuzzDetails,
      customBadges: getMatchCustomBadges(match),
      canEdit: canEditRecord(match)
    }
  })
})

function loadEventData(eventId: string) {
  if (!eventId) return
  const alreadySameEvent = recordStore.currentEventId === eventId
  recordStore.currentEventId = eventId
  pitStore.currentEventId = eventId
  const evt =
    eventStore.currentEvent?.id === eventId
      ? eventStore.currentEvent
      : eventStore.events.find(e => e.id === eventId)
  const hasEventRecords = recordStore.records.some(r => r.eventId === eventId)
  const hasEventOfficialData =
    alreadySameEvent && (recordStore.officialAdvancement.length > 0 || recordStore.officialMatches.length > 0)
  const isFtcBound = Boolean(evt?.ftcYear && evt?.ftcEventCode)
  // Why: Skip redundant fetches when records (or official data for an unstarted FTC event) are already loaded,
  // while still fetching official data whenever an FTC-bound event has not loaded its official snapshot yet.
  if ((!hasEventRecords && !hasEventOfficialData) || (isFtcBound && !hasEventOfficialData)) {
    recordStore.fetchRecords(eventId, evt?.ftcYear, evt?.ftcEventCode)
  } else if (!alreadySameEvent && !isFtcBound) {
    recordStore.officialMatches = []
    recordStore.officialAdvancement = []
  }
  if (pitStore.records.length === 0 || !pitStore.records.some(r => r.eventId === eventId)) {
    pitStore.fetchPitData(eventId)
  }
  customFieldsStore.fetchFields(eventId)
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeyDown)
  if (props.eventId) {
    loadEventData(props.eventId)
  }
  if (!isReducedMotionPreferred() && sheetCardRef.value && typeof sheetCardRef.value.animate === 'function') {
    const cardEl = sheetCardRef.value
    cardEl.style.transformOrigin = 'top center'
    cardEl.style.willChange = 'transform, opacity'
    const anim = cardEl.animate(
      [
        {
          transform: 'translate3d(0, 18px, 0) scaleY(1.02)',
          opacity: 0.88
        },
        {
          transform: 'translate3d(0, 0px, 0) scaleY(1)',
          opacity: 1
        }
      ],
      {
        duration: LIQUID_MS.sheet,
        easing: `cubic-bezier(${EASE_BLOOM.join(', ')})`,
        fill: 'none'
      }
    )
    sheetMountAnim = anim
    void Promise.resolve(anim?.finished).catch(() => {}).finally(() => cardEl.style.removeProperty('will-change'))
  }
})

watch(
  () => props.eventId,
  (newId) => {
    if (newId) {
      loadEventData(newId)
    }
  }
)

onUnmounted(() => {
  window.removeEventListener('keydown', onGlobalKeyDown)
  if (sheetMountAnim && typeof sheetMountAnim.cancel === 'function') {
    sheetMountAnim.cancel()
  }
  sheetMountAnim = null
})

onBeforeRouteLeave((to) => {
  // 仅在完全离开赛事页面时（如返回主面板、登出或跨赛事切换）切断长连接并释放 CRDT 会话
  if ((to.name !== 'event' && to.name !== 'team-detail') || to.params.eventId !== props.eventId) {
    const connStore = useConnectionStore()
    connStore.setCrdtSyncTrigger(null)
    connStore.rtcService?.disconnect()
    connStore.setRtcService(null)
    connStore.clearConnectedScouts()
    connStore.setStatus('offline')
    if (props.eventId) {
      const leavingEventId = props.eventId
      const shouldFlush = isDesktopHost() && !isMobileDevice()
      void (async () => {
        if (shouldFlush) {
          await getExistingEventCrdt(leavingEventId)?.flushNow().catch(() => {})
        }
        await disposeEventCrdt(leavingEventId)
      })()
    }
  }
})

async function saveComment(match: ScoutingRecord) {
  if (!canEditRecord(match)) return
  isSaving.value = true
  try {
    const updatedRecord = { ...match, notes: editCommentText.value, updatedAt: new Date().toISOString() }
    const { success } = await recordStore.updateRecord(updatedRecord)
    if (success) {
      editingMatchId.value = null
    }
  } catch (e: any) {
    toastStore.showError(e, t('team_detail.save_failed'))
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <div class="team-detail-backdrop" @click.self="handleBack">
    <div ref="sheetCardRef" class="team-detail-view" style="transform-origin: center bottom;">
      <div class="sheet-drag-handle" @click="handleBack" :title="t('team_drawer.close')"></div>
      <header class="app-header">
        <button class="btn-back" @click="handleBack" :aria-label="t('team_detail.back')" :title="t('team_detail.back')">
          <span class="material-icons">arrow_back</span>
          <span class="btn-back-text">{{ t('team_detail.back') }}</span>
        </button>
        <div class="header-title">
          <h1>{{ t('team_detail.title', { team: teamNumber }) }}</h1>
        </div>
        <div class="header-right">
          <button
            type="button"
            class="btn-ask-ai-detail"
            @click="askAiAboutTeam"
            :title="t('ai.ask_ai_about_team')"
          >
            <span class="material-icons">auto_awesome</span>
            <span class="btn-ask-ai-text">{{ t('ai.ask_ai_short') }}</span>
          </button>
          <ConnectionStatus />
          <button class="btn-close" @click="handleBack" :aria-label="t('team_drawer.close')" :title="t('team_drawer.close')">
            <span class="material-icons">close</span>
          </button>
        </div>
      </header>

      <main class="content-area">
        <!-- 战术标签卡片 -->
        <div class="team-tags-card">
          <h3>{{ t('tags.section_title') }}</h3>
          <TagPicker
            v-if="!isNaN(parseInt(teamNumber))"
            :event-id="eventId"
            :team-number="parseInt(teamNumber)"
          />
        </div>

        <!-- 展位侦察档案与吹牛指数对账卡片 -->
        <TeamPitProfileCard
          :unified-team="unifiedTeam"
          :team-pit-custom-specs="teamPitCustomSpecs"
          @open-pit-drawer="isPitDrawerOpen = true"
        />

        <!-- 自定义指标表现卡片 -->
        <TeamCustomMetricsCard :metrics="teamMatchCustomMetrics" />

        <!-- SP-NP OPR 评估卡片 -->
        <div
          v-if="teamRankingRow && teamRankingRow.spNpOpr !== undefined && teamRankingRow.spNpOpr !== null"
          class="team-tags-card sp-np-opr-card"
        >
          <div class="opr-card-header">
            <h3 style="margin: 0; display: flex; align-items: center; gap: 6px;">
              <span class="material-icons" style="font-size: 18px; color: var(--primary);">insights</span>
              {{ t('team_detail.sp_np_opr_title') }}
            </h3>
            <span
              v-if="teamRankingRow.spNpOprConfidence"
              class="opr-conf-pill"
              :class="`conf-${teamRankingRow.spNpOprConfidence}`"
            >
              {{ t(`rankings.np_opr_conf_${teamRankingRow.spNpOprConfidence}`) }}
              <template v-if="teamRankingRow.spNpOprConfidenceScore !== undefined">
                ({{ Math.round(teamRankingRow.spNpOprConfidenceScore) }})
              </template>
            </span>
          </div>

          <div class="opr-metrics-grid">
            <div class="opr-stat-box primary">
              <span class="opr-stat-label">{{ t('rankings.sp_np_opr') }}</span>
              <span class="opr-stat-value">{{ teamRankingRow.spNpOpr.toFixed(1) }}</span>
            </div>
            <div class="opr-stat-box">
              <span class="opr-stat-label">{{ t('team_detail.raw_np_opr') }}</span>
              <span class="opr-stat-value">
                {{ teamRankingRow.rawNpOpr !== null && teamRankingRow.rawNpOpr !== undefined ? teamRankingRow.rawNpOpr.toFixed(1) : '—' }}
              </span>
            </div>
            <div class="opr-stat-box">
              <span class="opr-stat-label">{{ t('team_detail.scout_avg') }}</span>
              <span class="opr-stat-value">
                {{ teamRankingRow.matchCount > 0 ? teamRankingRow.avgRating.toFixed(1) : '—' }}
              </span>
            </div>
            <div class="opr-stat-box">
              <span class="opr-stat-label">{{ t('team_detail.opr_delta') }}</span>
              <span class="opr-stat-value">
                {{
                  teamRankingRow.spNpOprDelta !== null && teamRankingRow.spNpOprDelta !== undefined
                    ? `${teamRankingRow.spNpOprDelta >= 0 ? '+' : ''}${teamRankingRow.spNpOprDelta.toFixed(1)}`
                    : '—'
                }}
              </span>
            </div>
          </div>

          <div class="opr-splits-row">
            <span class="opr-split-item">
              {{ t('history.auto') }}:
              <strong>{{ teamRankingRow.spNpOprAuto !== null && teamRankingRow.spNpOprAuto !== undefined ? teamRankingRow.spNpOprAuto.toFixed(1) : '—' }}</strong>
            </span>
            <span class="opr-split-item">
              {{ t('history.teleop') }}:
              <strong>{{ teamRankingRow.spNpOprTeleop !== null && teamRankingRow.spNpOprTeleop !== undefined ? teamRankingRow.spNpOprTeleop.toFixed(1) : '—' }}</strong>
            </span>
            <span class="opr-split-item">
              {{ t('history.endgame') }}:
              <strong>{{ teamRankingRow.spNpOprEndgame !== null && teamRankingRow.spNpOprEndgame !== undefined ? teamRankingRow.spNpOprEndgame.toFixed(1) : '—' }}</strong>
            </span>
            <span class="opr-split-item muted">
              {{ t('team_detail.broken_excluded_count', { count: teamRankingRow.spNpOprBrokenExcluded ?? 0 }) }}
            </span>
          </div>
        </div>

        <div v-if="teamMatches.length === 0" class="empty-state">
          <p>{{ t('team_detail.no_records') }}</p>
        </div>

        <div v-else class="matches-list">
          <div class="team-predict-banner">
            <div class="predict-banner-item">
              <span class="predict-banner-label">
                <span class="material-icons" style="font-size: 16px; color: var(--status-info);">bolt</span>
                {{ t('rankings.auto_cycle_time') }}:
              </span>
              <strong v-if="teamAutoStats.autoCycleTime !== null" class="predict-banner-val">
                {{ t('rankings.predict_cycle_time_unit', { sec: teamAutoStats.autoCycleTime }) }}
                <span class="predict-banner-sub">({{ t('rankings.predict_cycle_matches_count', { count: teamAutoStats.autoCycleMatches }) }})</span>
              </strong>
              <span v-else class="predict-banner-sub">—</span>
            </div>
            <div class="predict-banner-item">
              <span class="predict-banner-label">
                <span class="material-icons" style="font-size: 16px; color: var(--status-info);">speed</span>
                {{ t('rankings.predict_cycle_time') }}:
              </span>
              <strong v-if="teamPredictStats.predictCycleTime !== null" class="predict-banner-val">
                {{ t('rankings.predict_cycle_time_unit', { sec: teamPredictStats.predictCycleTime }) }}
                <span class="predict-banner-sub">
                  ({{ t('rankings.predict_cycle_spread', { sec: teamPredictStats.predictCycleSpread ?? 0 }) }} · {{ t('rankings.estimated_max_cycles_unit', { cycles: teamPredictStats.estimatedMaxCycles ?? 0 }) }} · {{ t('rankings.predict_cycle_matches_count', { count: teamPredictStats.predictCycleMatches }) }})
                </span>
              </strong>
              <span v-else class="predict-banner-sub">{{ t('rankings.predict_cycle_insufficient') }}</span>
            </div>
          </div>

          <transition-group
            appear
            :css="false"
            tag="div"
            class="matches-cards-group"
            @before-appear="beforeMatchEnter"
            @appear="enterMatch"
            @before-enter="beforeMatchEnter"
            @enter="enterMatch"
          >
            <div
              v-for="(vm, index) in teamMatchViewModels"
              :key="vm.match.id"
              :data-index="index"
              class="match-card"
              :class="{ 'is-broken': vm.match.isBroken }"
            >
            <div class="match-header">
              <h3>{{ t('team_detail.match') }} #{{ formatMatchBadge(vm.match) }}</h3>
              <span v-if="vm.match.isBroken" class="broken-badge">
                <span class="material-icons" style="font-size: 14px;">build</span>
                {{ t('team_detail.is_broken') }}
              </span>
            </div>

            <div class="score-grid">
              <div class="score-item">
                <span class="label">{{ t('history.auto') }}</span>
                <span class="value">{{ vm.match.autoScore }}</span>
              </div>
              <div class="score-item">
                <span class="label">{{ t('history.teleop') }}</span>
                <span class="value">{{ vm.match.teleopScore }}</span>
              </div>
              <div class="score-item">
                <span class="label">{{ t('history.endgame') }}</span>
                <span class="value">{{ vm.match.endgameScore }}</span>
              </div>
              <div class="score-item total">
                <span class="label">{{ t('scouting.total_score') }}</span>
                <span class="value">{{ vm.match.totalScore }}</span>
              </div>
            </div>

            <!-- BIOBUZZ Endgame & Cycle Breakdown Badges -->
            <div
              v-if="vm.hasBiobuzzDetails"
              class="match-custom-badges-row"
            >
              <span v-if="vm.biobuzz.endgame.flowerNectars > 0" class="match-cf-badge cf-color-purple">
                <span class="cf-name">Nectar:</span>
                <span class="cf-val">{{ vm.biobuzz.endgame.flowerNectars }}</span>
              </span>
              <span v-if="vm.biobuzz.endgame.flowerBottomBonusCount > 0" class="match-cf-badge cf-color-green">
                <span class="cf-name">Bottom Bonus:</span>
                <span class="cf-val">{{ vm.biobuzz.endgame.flowerBottomBonusCount }}</span>
              </span>
              <span v-if="vm.biobuzz.endgame.flowerPollens > 0" class="match-cf-badge cf-color-orange">
                <span class="cf-name">Pollen:</span>
                <span class="cf-val">{{ vm.biobuzz.endgame.flowerPollens }}</span>
              </span>
              <span v-if="vm.biobuzz.endgame.gardenBalls > 0" class="match-cf-badge cf-color-green">
                <span class="cf-name">Garden:</span>
                <span class="cf-val">{{ vm.biobuzz.endgame.gardenBalls }}</span>
              </span>
              <span v-if="vm.biobuzz.endgame.teleopPark" class="match-cf-badge cf-color-blue">
                <span class="cf-val">Park +5</span>
              </span>
              <span v-if="vm.biobuzz.endgame.flowerDescore" class="match-cf-badge cf-color-purple">
                <span class="cf-val">Descore</span>
              </span>
              <span v-if="vm.biobuzz.endgame.g410EarlyFlowerFoul" class="match-cf-badge cf-color-orange">
                <span class="cf-val">G410 Foul</span>
              </span>
              <span v-if="vm.biobuzz.autoCycleSec !== null" class="match-cf-badge cf-color-cyan">
                <span class="cf-name">{{ t('scouting.auto_cycle_time') }}:</span>
                <span class="cf-val">{{ vm.biobuzz.autoCycleSec }}s</span>
              </span>
              <span v-if="vm.biobuzz.predictCycleSec !== null" class="match-cf-badge cf-color-blue">
                <span class="cf-name">{{ t('scouting.predict_cycle_time') }}:</span>
                <span class="cf-val">{{ vm.biobuzz.predictCycleSec }}s</span>
              </span>
              <span v-else-if="vm.biobuzz.teleopCyclesCount > 0" class="match-cf-badge">
                <span class="cf-name">{{ t('scouting.predict_cycle_time') }}:</span>
                <span class="cf-val">{{ t('rankings.predict_cycle_insufficient_short') }}</span>
              </span>
            </div>

            <!-- 单场自定义字段徽章 -->
            <div v-if="vm.customBadges.length > 0" class="match-custom-badges-row">
              <span
                v-for="badge in vm.customBadges"
                :key="badge.key"
                class="match-cf-badge"
                :class="`cf-color-${badge.color}`"
              >
                <span class="cf-name">{{ badge.name }}:</span>
                <span class="cf-val">{{ badge.value }}</span>
              </span>
            </div>

            <div class="comments-section">
              <div class="comments-label">
                <span class="material-icons" style="font-size: 16px;">chat_bubble_outline</span>
                {{ t('team_detail.comments') }}
                
                <button 
                  v-if="editingMatchId !== vm.match.id && vm.canEdit" 
                  @click="startEditComment(vm.match)"  
                  class="btn-icon" 
                  style="margin-left: auto;"
                  title="Edit Evaluation"
                >
                  <span class="material-icons" style="font-size: 16px;">edit</span>
                </button>
              </div>
              
              <MotionPresence mode="popLayout">
                <motion.div
                  v-if="editingMatchId === vm.match.id"
                  :key="`edit-comment-${vm.match.id}`"
                  class="edit-comment-area"
                  v-bind="BLUR_CROSSFADE"
                >
                  <textarea
                    v-model="editCommentText"
                    class="edit-textarea"
                    rows="3"
                    :placeholder="t('team_detail.eval_placeholder')"
                  ></textarea>
                  <div class="edit-actions">
                    <button @click="cancelEditComment" class="btn-cancel" :disabled="isSaving">{{ t('common.cancel') }}</button>
                    <button @click="saveComment(vm.match)" class="btn-save" :disabled="isSaving">{{ isSaving ? t('common.saving') : t('common.save') }}</button>
                  </div>
                </motion.div>
                <motion.p
                  v-else-if="vm.match.notes"
                  :key="`view-comment-${vm.match.id}`"
                  class="comments-text"
                  v-bind="BLUR_CROSSFADE"
                >{{ vm.match.notes }}</motion.p>
                <motion.p
                  v-else
                  :key="`empty-comment-${vm.match.id}`"
                  class="comments-text empty"
                  v-bind="BLUR_CROSSFADE"
                >{{ t('team_detail.no_evaluation') }}</motion.p>
              </MotionPresence>
            </div>
            </div>
          </transition-group>
        </div>
      </main>
    </div>
    <PitScoutFormDrawer v-model="isPitDrawerOpen" :team-number="teamNumVal" />
  </div>
</template>

<style scoped>
.team-detail-backdrop {
  position: fixed;
  inset: 0;
  background-color: rgba(7, 9, 10, 0.82);
  z-index: 1020;
  display: flex;
  justify-content: center;
  align-items: flex-end;
}

.team-detail-view {
  height: 92vh;
  width: 100%;
  max-width: 840px;
  border-radius: 20px 20px 0 0;
  overflow: hidden;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-bottom: none;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow-3);
}

.team-detail-backdrop.team-detail-sheet-enter-active {
  transition: background-color 320ms var(--motion-ease-out);
}

.team-detail-backdrop.team-detail-sheet-leave-active {
  transition: background-color 260ms var(--motion-ease-liquid);
}

.team-detail-backdrop.team-detail-sheet-enter-active .team-detail-view {
  transition:
    transform var(--motion-liquid-sheet) var(--motion-ease-bloom),
    opacity 260ms var(--motion-ease-out);
}

.team-detail-backdrop.team-detail-sheet-leave-active .team-detail-view {
  transition:
    transform var(--motion-liquid-exit) var(--motion-ease-liquid),
    opacity 240ms var(--motion-ease-liquid);
}

.team-detail-backdrop.team-detail-sheet-enter-from,
.team-detail-backdrop.team-detail-sheet-leave-to {
  background-color: rgba(7, 9, 10, 0);
}

.team-detail-backdrop.team-detail-sheet-enter-from .team-detail-view,
.team-detail-backdrop.team-detail-sheet-leave-to .team-detail-view {
  transform: translate3d(0, 100%, 0);
  opacity: 0.92;
}

@media (prefers-reduced-motion: reduce) {
  .team-detail-backdrop.team-detail-sheet-enter-active,
  .team-detail-backdrop.team-detail-sheet-leave-active,
  .team-detail-backdrop.team-detail-sheet-enter-active .team-detail-view,
  .team-detail-backdrop.team-detail-sheet-leave-active .team-detail-view {
    transition: opacity 200ms linear;
  }
  .team-detail-backdrop.team-detail-sheet-enter-from .team-detail-view,
  .team-detail-backdrop.team-detail-sheet-leave-to .team-detail-view {
    transform: none;
  }
}

.sheet-drag-handle {
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: var(--g-600);
  margin: 10px auto 4px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.sheet-drag-handle:hover {
  background: var(--primary);
}

.app-header {
  min-height: 56px;
  height: auto;
  background: var(--g-900);
  border-bottom: 1px solid var(--g-750);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  position: sticky;
  top: 0;
  z-index: 100;
  flex-shrink: 0;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.btn-ask-ai-detail {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid var(--status-ai-border);
  background: var(--status-ai-bg);
  color: var(--status-ai);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-ask-ai-detail .material-icons {
  font-size: 15px;
}

.btn-ask-ai-detail:hover {
  border-color: var(--status-ai);
}

@media (hover: hover) and (pointer: fine) {
  .btn-ask-ai-detail:hover {
    transform: translateY(-1px);
  }
}

.btn-close {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  width: 36px;
  height: 36px;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-close:hover {
  background: var(--surface-hover);
  color: var(--foreground);
}

.btn-back {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px;
  border-radius: 8px;
  flex-shrink: 0;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-back:hover {
  background: var(--surface-hover);
  color: var(--foreground);
}

.header-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: center;
}

.header-title h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--g-50);
}

.content-area {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 24px 16px 40px;
  max-width: 800px;
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
}

.content-area::-webkit-scrollbar {
  width: 6px;
}

.content-area::-webkit-scrollbar-track {
  background: transparent;
}

.content-area::-webkit-scrollbar-thumb {
  background: var(--border);
  border-radius: 3px;
}

.content-area::-webkit-scrollbar-thumb:hover {
  background: var(--g-500);
}

.team-tags-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 20px;
}

.team-tags-card h3 {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--foreground);
}

.empty-state {
  text-align: center;
  padding: 48px;
  color: var(--muted-foreground);
}

.matches-list,
.matches-cards-group {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.match-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
  transition:
    border-color 200ms var(--motion-ease-out),
    background-color 200ms var(--motion-ease-out),
    transform 200ms var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .match-card:hover {
    transform: translateY(-1px);
    background: color-mix(in srgb, var(--g-50) 3%, var(--card));
    border-color: var(--border-strong);
  }
}

.match-card:active {
  transform: scale(0.985);
}

.match-card.is-broken {
  border-color: var(--status-error-border);
  background: color-mix(in srgb, var(--status-error-bg) 35%, var(--card));
}

.match-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 12px;
}

.match-header h3 {
  margin: 0;
  font-size: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--foreground);
}

.broken-badge {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  color: var(--status-error);
  padding: 4px 8px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
}

.score-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 16px;
}

.score-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  background: var(--background);
  padding: 12px 8px;
  border-radius: 8px;
  border: 1px solid var(--border);
}

.score-item .label {
  font-size: 12px;
  color: var(--muted-foreground);
  margin-bottom: 4px;
}

.score-item .value {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
  font-size: 18px;
  font-weight: 700;
  color: var(--foreground);
}

.score-item.total .value {
  color: var(--primary);
}

.comments-section {
  background: var(--background);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
}

.comments-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-bottom: 8px;
}

.comments-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--foreground);
  white-space: pre-wrap;
}

.comments-text.empty {
  color: var(--muted-foreground);
  font-style: italic;
}

.btn-icon {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn-icon:hover {
  background: var(--input);
  color: var(--primary);
}

.edit-comment-area {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.edit-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--input);
  color: var(--foreground);
  font-size: 14px;
  resize: vertical;
}

.edit-textarea:focus {
  outline: none;
  border-color: var(--primary);
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.btn-save {
  background: var(--primary);
  color: var(--primary-foreground);
  border: none;
  padding: 6px 12px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}

.btn-save:hover:not(:disabled) {
  background: var(--s-300);
}

.btn-cancel {
  background: transparent;
  color: var(--muted-foreground);
  border: 1px solid var(--border);
  padding: 6px 12px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
}

.btn-cancel:hover:not(:disabled) {
  background: var(--card);
  color: var(--foreground);
}

@media (max-width: 600px) {
  .app-header {
    min-height: 52px;
    height: auto;
    gap: 6px;
    padding: 8px 10px;
  }
  .btn-back {
    padding: 6px;
    width: 32px;
    height: 32px;
    justify-content: center;
  }
  .btn-back-text {
    display: none;
  }
  .btn-close {
    width: 32px;
    height: 32px;
  }
  .header-title {
    text-align: left;
  }
  .header-title h1 {
    font-size: 14px;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .header-right {
    gap: 6px;
  }
  .header-right :deep(.status-container) {
    gap: 4px;
  }
  .header-right :deep(.connection-status) {
    padding: 4px 7px;
    gap: 4px;
    font-size: 11px;
  }
  .header-right :deep(.status-icon) {
    font-size: 14px;
  }
  .header-right :deep(.reconnect-btn) {
    padding: 4px 7px;
    font-size: 11px;
  }
  .score-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* Match history custom badges */
.match-custom-badges-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--border);
}

.match-cf-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--surface-recessed);
  border: 1px solid var(--border);
}

.match-cf-badge .cf-name {
  color: var(--muted-foreground);
  font-size: 11px;
}

.match-cf-badge .cf-val {
  font-weight: 600;
  color: var(--foreground);
}

.match-cf-badge.cf-color-green { border-color: var(--status-success-border); background: var(--status-success-bg); }
.match-cf-badge.cf-color-green .cf-val { color: var(--status-success); }

.match-cf-badge.cf-color-blue { border-color: var(--status-info-border); background: var(--status-info-bg); }
.match-cf-badge.cf-color-blue .cf-val { color: var(--status-info); }

.match-cf-badge.cf-color-purple { border-color: var(--status-ai-border); background: var(--status-ai-bg); }
.match-cf-badge.cf-color-purple .cf-val { color: var(--status-ai); }

.match-cf-badge.cf-color-orange { border-color: var(--status-warning-border); background: var(--status-warning-bg); }
.match-cf-badge.cf-color-orange .cf-val { color: var(--status-warning); }

.match-cf-badge.cf-color-red { border-color: var(--status-error-border); background: var(--status-error-bg); }
.match-cf-badge.cf-color-red .cf-val { color: var(--status-error); }

.team-predict-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  margin-bottom: 12px;
  border-radius: 10px;
  background: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  font-size: 13px;
}

.predict-banner-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--foreground);
  font-weight: 600;
}

.predict-banner-val {
  color: var(--status-info);
  font-variant-numeric: tabular-nums;
}

.predict-banner-sub {
  font-weight: 500;
  font-size: 12px;
  color: var(--muted-foreground);
  margin-left: 4px;
}

.predict-banner-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.sp-np-opr-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.opr-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.opr-conf-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--muted-foreground);
}

.opr-conf-pill.conf-high {
  background: var(--status-success-bg);
  color: var(--status-success);
  border-color: var(--status-success-border);
}

.opr-conf-pill.conf-medium {
  background: var(--status-info-bg);
  color: var(--status-info);
  border-color: var(--status-info-border);
}

.opr-conf-pill.conf-low {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border-color: var(--status-warning-border);
}

.opr-metrics-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

@media (max-width: 600px) {
  .opr-metrics-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.opr-stat-box {
  background: var(--surface-recessed);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .opr-stat-box:hover {
    transform: translateY(-1px);
  }
}

.opr-stat-box.primary {
  border-color: var(--primary);
}

.opr-stat-label {
  font-size: 11px;
  color: var(--muted-foreground);
}

.opr-stat-value {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--foreground);
}

.opr-stat-box.primary .opr-stat-value {
  color: var(--primary);
}

.opr-splits-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--foreground);
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
}

.opr-split-item.muted {
  margin-left: auto;
  color: var(--muted-foreground);
}
</style>
