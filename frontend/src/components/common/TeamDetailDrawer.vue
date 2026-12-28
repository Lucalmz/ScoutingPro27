<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import { useRecordStore } from '@/stores/records'
import { useNavigationStore } from '@/stores/navigation'
import { useAiStore } from '@/stores/ai'
import TagPicker from '@/components/common/TagPicker.vue'
import type { RankingRow, ScoutingRecord } from '@/types'
import { sortRecordsChronologically, formatMatchBadge } from '@/utils/tournament'
import { parseScoutRawData } from '@/utils/analytics/rankings'
import { calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  BLUR_CROSSFADE,
  DRAWER_RIGHT,
  LIQUID_MS,
  MODAL_BACKDROP,
  SHEET_BOTTOM,
  SPRING_LINEAR_SMOOTH,
  isReducedMotionPreferred
} from '@/utils/motion'
import { hapticLight } from '@/utils/haptics'

const props = defineProps<{
  /** 当前展示的队伍编号，null 表示关闭状态 */
  teamNumber: number | null
  eventId: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const router = useRouter()
const { t, locale } = useI18n()
const recordStore = useRecordStore()
const navStore = useNavigationStore()
const aiStore = useAiStore()

function askAiAboutTeam() {
  if (props.teamNumber === null) return
  hapticLight()
  void aiStore.openCopilotForTeam(props.eventId, props.teamNumber, undefined, locale.value)
}

function handleClose() {
  hapticLight()
  emit('close')
}

// ── 抽屉可见性 ──
const isVisible = computed(() => props.teamNumber !== null)
const isMobileViewport = useMediaQuery('(max-width: 768px)')
const drawerPanelRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
let drawerSurfaceAnim: Animation | null = null

function cancelDrawerSurfaceAnim() {
  if (drawerSurfaceAnim) {
    drawerSurfaceAnim.cancel()
    drawerSurfaceAnim = null
  }
}

function playDrawerSurfaceTension() {
  cancelDrawerSurfaceAnim()
  if (isReducedMotionPreferred()) return
  const rawRef = drawerPanelRef.value
  const el = rawRef && '$el' in rawRef ? rawRef.$el : (rawRef as HTMLElement | null)
  if (!el || typeof el.animate !== 'function') return
  el.style.transformOrigin = isMobileViewport.value ? 'bottom center' : 'right center'
  el.style.willChange = 'transform, opacity'
  const keyframes: Keyframe[] = isMobileViewport.value
    ? [
        { transform: 'translate3d(0, 18px, 0) scaleY(1.02)', opacity: 0.88 },
        { transform: 'translate3d(0, 0px, 0) scaleY(1)', opacity: 1 }
      ]
    : [
        { transform: 'translate3d(20px, 0, 0) scaleX(0.975)', opacity: 0.88 },
        { transform: 'translate3d(0px, 0, 0) scaleX(1)', opacity: 1 }
      ]
  const anim = el.animate(keyframes, {
    duration: LIQUID_MS.sheet,
    easing: SPRING_LINEAR_SMOOTH,
    fill: 'none'
  })
  drawerSurfaceAnim = anim
  void Promise.resolve(anim?.finished)
    .catch(() => {})
    .finally(() => {
      if (drawerSurfaceAnim === anim) {
        drawerSurfaceAnim = null
        el.style.removeProperty('will-change')
      }
    })
}

// ── 数据加载（含 AbortController 防竞态，V24）──
let currentFetchId = 0
let abortCtrl: AbortController | null = null

const isLoading = ref(false)
const rankInfo = ref<RankingRow | null>(null)
const teamMatches = ref<ScoutingRecord[]>([])

async function fetchTeamData(teamNum: number) {
  // 每次调用时递增 ID，丢弃过期响应（V24）
  const myId = ++currentFetchId
  abortCtrl?.abort()
  abortCtrl = new AbortController()

  isLoading.value = true
  rankInfo.value = null
  teamMatches.value = []

  try {
    // 模拟异步（数据来自 Pinia store，但仍用 microtask 保证 ID 检查正确性）
    await Promise.resolve()

    // 如果该请求已过期（用户又点了另一支队伍），直接丢弃
    if (myId !== currentFetchId) return

    // 从 recordStore 读取数据（响应式，同步即可）
    rankInfo.value = recordStore.rankings.find(r => r.teamNumber === teamNum) ?? null
    teamMatches.value = sortRecordsChronologically(
      recordStore.activeRecords.filter(r => (!props.eventId || r.eventId === props.eventId) && r.teamNumber === teamNum)
    )
  } finally {
    if (myId === currentFetchId) {
      isLoading.value = false
    }
  }
}

// watch teamNumber，切换时重新拉取（V6：常驻 DOM，不 unmount）
watch(
  () => props.teamNumber,
  (tn) => {
    if (tn !== null) fetchTeamData(tn)
  },
  { immediate: true }
)

onUnmounted(() => {
  abortCtrl?.abort()
})

// ── 数据格式化 ──
const teamRankDisplay = computed(() => {
  if (props.teamNumber === null) return '-'
  const idx = recordStore.rankings.findIndex(r => r.teamNumber === props.teamNumber)
  return idx >= 0 ? `#${idx + 1}` : '-'
})

function trendIconName(trend: RankingRow['trend']): string {
  const map: Record<string, string> = { up: 'trending_up', down: 'trending_down', stable: 'trending_flat', new: 'fiber_new' }
  return map[trend] ?? 'trending_flat'
}

function getMatchBiobuzzMeta(match: ScoutingRecord) {
  const parsed = parseScoutRawData(match.rawData)
  const predictCycleSec =
    parsed.predictCycleTimeSec ??
    calcMatchPredictCycleTime(parsed.teleopCycles, parsed.teleopCycleTimestamps)
  return {
    endgame: parsed.endgame,
    predictCycleSec
  }
}

function goFullDetail() {
  if (props.teamNumber === null) return
  hapticLight()
  const tabContent = document.querySelector('.tab-content') as HTMLElement | null
  const chatMessages = document.querySelector('.messages-scroll, .chat-messages') as HTMLElement | null
  navStore.saveEventPosition({
    eventId: props.eventId,
    fromTab: 'ai',
    contentScrollTop: tabContent ? tabContent.scrollTop : window.scrollY,
    contentScrollLeft: tabContent ? tabContent.scrollLeft : window.scrollX,
    aiChatScrollTop: chatMessages ? chatMessages.scrollTop : null,
    teamNumber: props.teamNumber
  })
  emit('close')
  router.push(`/event/${props.eventId}/team/${props.teamNumber}`)
}

// 全局 ESC 键监听
function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && isVisible.value) {
    emit('close')
  }
}

watch(drawerPanelRef, (node) => {
  if (node && isVisible.value) {
    playDrawerSurfaceTension()
  }
}, { flush: 'post' })

watch(isVisible, (visible) => {
  if (visible) {
    window.addEventListener('keydown', onGlobalKeyDown)
  } else {
    cancelDrawerSurfaceAnim()
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
}, { immediate: true })

onUnmounted(() => {
  cancelDrawerSurfaceAnim()
  abortCtrl?.abort()
  window.removeEventListener('keydown', onGlobalKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <MotionPresence>
      <motion.div
        v-if="isVisible"
        key="team-drawer-overlay"
        class="drawer-overlay"
        v-bind="MODAL_BACKDROP"
        @click.self="handleClose"
        aria-modal="true"
        role="dialog"
        :aria-label="teamNumber ? t('team_drawer.title', { team: teamNumber }) : ''"
      >
        <motion.div
          ref="drawerPanelRef"
          key="team-drawer-panel"
          class="team-drawer"
          v-bind="isMobileViewport ? SHEET_BOTTOM : DRAWER_RIGHT"
        >
        <div class="drawer-grabber" aria-hidden="true"></div>
        <!-- 头部 -->
        <div class="drawer-header">
          <div class="drawer-title">
            <span class="material-icons" aria-hidden="true">smart_toy</span>
            <span>{{ t('team_drawer.title', { team: teamNumber }) }}</span>
          </div>
          <div class="drawer-actions">
            <button
              v-if="teamNumber !== null"
              type="button"
              class="btn-icon btn-ask-ai"
              @click="askAiAboutTeam"
              :title="t('ai.ask_ai_about_team')"
              :aria-label="t('ai.ask_ai_about_team')"
            >
              <span class="material-icons" aria-hidden="true">auto_awesome</span>
            </button>
            <button
              type="button"
              class="btn-icon"
              @click="goFullDetail"
              :title="t('team_drawer.full_detail')"
              :aria-label="t('team_drawer.full_detail')"
            >
              <span class="material-icons" aria-hidden="true">open_in_full</span>
            </button>
            <button
              type="button"
              class="btn-icon"
              @click="handleClose"
              :title="t('team_drawer.close')"
              :aria-label="t('team_drawer.close')"
            >
              <span class="material-icons" aria-hidden="true">close</span>
            </button>
          </div>
        </div>

        <MotionPresence mode="popLayout">
          <!-- 加载中 -->
          <motion.div
            v-if="isLoading"
            :key="`${teamNumber}-loading`"
            :initial="BLUR_CROSSFADE.initial"
            :animate="BLUR_CROSSFADE.animate"
            :exit="BLUR_CROSSFADE.exit"
            :transition="BLUR_CROSSFADE.transition"
            class="drawer-loading"
          >
            <span class="material-icons spinning">sync</span>
            {{ t('team_drawer.loading') }}
          </motion.div>

          <!-- 无比赛数据兜底（仍可打战术标签进行 Pit Scouting）-->
          <motion.div
            v-else-if="!rankInfo && !isLoading"
            :key="`${teamNumber}-empty`"
            :initial="BLUR_CROSSFADE.initial"
            :animate="BLUR_CROSSFADE.animate"
            :exit="BLUR_CROSSFADE.exit"
            :transition="BLUR_CROSSFADE.transition"
            class="drawer-empty"
          >
            <span class="material-icons">info_outline</span>
            <p>{{ t('team_drawer.no_data') }}</p>
            <p class="drawer-hint">{{ t('team_drawer.no_data_hint') }}</p>
            <div class="tags-section" style="margin-top: 16px; text-align: left; width: 100%;">
              <h4 class="section-title">{{ t('tags.section_title') }}</h4>
              <TagPicker
                v-if="teamNumber !== null"
                :event-id="eventId"
                :team-number="teamNumber"
              />
            </div>
          </motion.div>

          <!-- 主内容 -->
          <motion.div
            v-else-if="rankInfo"
            :key="`${teamNumber}-data`"
            :initial="BLUR_CROSSFADE.initial"
            :animate="BLUR_CROSSFADE.animate"
            :exit="BLUR_CROSSFADE.exit"
            :transition="BLUR_CROSSFADE.transition"
            class="drawer-body"
          >
          <!-- 综合统计卡 -->
          <div class="stat-card">
            <div class="stat-row">
              <div class="stat-item">
                <span class="stat-label">{{ t('team_drawer.rank') }}</span>
                <span class="stat-value rank">{{ teamRankDisplay }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">{{ t('team_drawer.avg_score') }}</span>
                <span class="stat-value">{{ rankInfo.avgRating }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">{{ t('team_drawer.max_score') }}</span>
                <span class="stat-value">{{ rankInfo.maxScore }}</span>
              </div>
              <div class="stat-item">
                <span class="stat-label">{{ t('team_drawer.predict_cycle_time') }}</span>
                <span class="stat-value">
                  {{
                    rankInfo.predictCycleTime !== null && rankInfo.predictCycleTime !== undefined
                      ? t('rankings.predict_cycle_time_unit', { sec: rankInfo.predictCycleTime })
                      : '-'
                  }}
                </span>
              </div>
              <div class="stat-item">
                <span class="stat-label">{{ t('team_drawer.trend') }}</span>
                <span class="stat-value trend">
                  <span class="material-icons trend-icon" :class="rankInfo.trend">{{ trendIconName(rankInfo.trend) }}</span>
                </span>
              </div>
            </div>
            <div class="stat-row sub">
              <span class="stat-sub">{{ t('team_drawer.auto') }}: {{ rankInfo.avgAutoScore }}</span>
              <span class="stat-sub">{{ t('team_drawer.teleop') }}: {{ rankInfo.avgTeleopScore }}</span>
              <span class="stat-sub">{{ t('team_drawer.endgame') }}: {{ rankInfo.avgEndgameScore }}</span>
              <span v-if="rankInfo.avgMobilityRpPts !== undefined" class="stat-sub">
                {{ t('rankings.avg_mobility_rp_pts') }}: {{ rankInfo.avgMobilityRpPts }}
              </span>
              <span v-if="rankInfo.teleopParkRate !== undefined" class="stat-sub">
                {{ t('rankings.teleop_park_rate') }}: {{ Math.round(rankInfo.teleopParkRate * 100) }}%
              </span>
              <span v-if="rankInfo.estimatedMaxCycles" class="stat-sub">
                {{ t('rankings.estimated_max_cycles_unit', { cycles: rankInfo.estimatedMaxCycles }) }}
              </span>
              <span v-if="rankInfo.brokenCount > 0" class="stat-sub broken">
                <span class="material-icons" style="font-size:12px">build</span>
                {{ t('team_drawer.broken_count', { n: rankInfo.brokenCount }) }}
              </span>
            </div>
          </div>

          <!-- 战术标签卡片 -->
          <div class="tags-section">
            <h4 class="section-title">{{ t('tags.section_title') }}</h4>
            <TagPicker
              v-if="teamNumber !== null"
              :event-id="eventId"
              :team-number="teamNumber"
            />
          </div>

          <!-- 历史场次列表 -->
          <div class="matches-section">
            <h4 class="section-title">{{ t('team_drawer.match_history', { count: teamMatches.length }) }}</h4>
            <div v-if="teamMatches.length === 0" class="no-matches">
              {{ t('team_drawer.no_matches') }}
            </div>
            <div
              v-for="match in teamMatches"
              :key="match.id"
              class="match-row"
              :class="{ 'is-broken': match.isBroken }"
            >
              <div class="match-row-header">
                <span class="match-num">{{ t('team_drawer.match_num', { n: formatMatchBadge(match) }) }}</span>
                <span v-if="match.isBroken" class="broken-tag">
                  <span class="material-icons" style="font-size:11px">build</span>
                  {{ t('team_drawer.broken') }}
                </span>
                <span class="match-total">{{ match.totalScore }}</span>
              </div>
              <div class="match-scores">
                <span>{{ t('team_drawer.auto') }}: {{ match.autoScore }}</span>
                <span>{{ t('team_drawer.teleop') }}: {{ match.teleopScore }}</span>
                <span>{{ t('team_drawer.endgame') }}: {{ match.endgameScore }}</span>
                <span v-if="getMatchBiobuzzMeta(match).predictCycleSec !== null">
                  {{ t('team_drawer.predict_cycle_time') }}: {{ getMatchBiobuzzMeta(match).predictCycleSec }}s
                </span>
              </div>
              <div
                v-if="
                  getMatchBiobuzzMeta(match).endgame.flowerNectars > 0 ||
                  getMatchBiobuzzMeta(match).endgame.flowerPollens > 0 ||
                  getMatchBiobuzzMeta(match).endgame.gardenBalls > 0 ||
                  getMatchBiobuzzMeta(match).endgame.teleopPark ||
                  getMatchBiobuzzMeta(match).endgame.flowerDescore ||
                  getMatchBiobuzzMeta(match).endgame.g410EarlyFlowerFoul
                "
                class="match-scores match-scores-meta"
              >
                <span v-if="getMatchBiobuzzMeta(match).endgame.flowerNectars > 0">
                  N:{{ getMatchBiobuzzMeta(match).endgame.flowerNectars }}
                  <template v-if="getMatchBiobuzzMeta(match).endgame.flowerBottomBonusCount > 0">
                    (B{{ getMatchBiobuzzMeta(match).endgame.flowerBottomBonusCount }})
                  </template>
                </span>
                <span v-if="getMatchBiobuzzMeta(match).endgame.flowerPollens > 0">P:{{ getMatchBiobuzzMeta(match).endgame.flowerPollens }}</span>
                <span v-if="getMatchBiobuzzMeta(match).endgame.gardenBalls > 0">G:{{ getMatchBiobuzzMeta(match).endgame.gardenBalls }}</span>
                <span v-if="getMatchBiobuzzMeta(match).endgame.teleopPark">Park +5</span>
                <span v-if="getMatchBiobuzzMeta(match).endgame.flowerDescore">Descore</span>
                <span v-if="getMatchBiobuzzMeta(match).endgame.g410EarlyFlowerFoul" class="foul-tag">G410</span>
              </div>
              <p v-if="match.notes" class="match-notes">{{ match.notes }}</p>
            </div>
          </div>
        </motion.div>
        </MotionPresence>

        <!-- 底部操作 -->
        <div class="drawer-footer">
          <button type="button" class="btn-full-detail" @click="goFullDetail">
            <span class="material-icons" aria-hidden="true">open_in_full</span>
            {{ t('team_drawer.full_detail') }}
          </button>
        </div>
        </motion.div>
      </motion.div>
    </MotionPresence>
  </Teleport>
</template>

<style scoped src="./TeamDetailDrawer.css"></style>
