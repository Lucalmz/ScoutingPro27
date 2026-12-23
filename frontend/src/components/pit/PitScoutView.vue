<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import { BLUR_CROSSFADE, INLINE_REVEAL } from '@/utils/motion'
import { usePitScoutStore } from '@/stores/pitScout'
import { useEventStore } from '@/stores/events'
import { useToastStore } from '@/stores/toast'
import { flushOfflinePhotos } from '@/services/photoStorage'
import TeamRosterCard from './TeamRosterCard.vue'
import PitScoutFormDrawer from './PitScoutFormDrawer.vue'
import './PitScoutView.css'

defineOptions({ name: 'PitScoutView' })

const props = defineProps<{
  eventId: string
}>()

const { t } = useI18n()
const pitStore = usePitScoutStore()
const eventStore = useEventStore()
const toastStore = useToastStore()

const drawerOpen = ref(false)
const selectedTeamNumber = ref<number | null>(null)
const isSyncingRoster = ref(false)

const searchedTeamNumber = computed(() => {
  const q = pitStore.searchQuery.trim().replace(/^#/, '')
  return /^\d+$/.test(q) ? parseInt(q, 10) : null
})

function loadEventPitData(eventId: string) {
  if (!eventId) return
  pitStore.fetchPitData(eventId)
  pitStore.flushPendingPitRecords(eventId)
  flushOfflinePhotos(eventId)
}

onMounted(() => {
  loadEventPitData(props.eventId)
})

watch(
  () => props.eventId,
  (newId, oldId) => {
    if (newId && newId !== oldId) {
      loadEventPitData(newId)
    }
  }
)

const canSyncOfficial = computed(() => {
  return Boolean(
    eventStore.currentEvent?.ftcYear &&
    eventStore.currentEvent?.ftcEventCode
  )
})

const recordStatusOptions = computed<LiquidSelectOption<typeof pitStore.filterRecordStatus>[]>(() => [
  { value: 'all', label: t('pit_scout.filter_all_status') },
  { value: 'recorded', label: t('pit_scout.filter_recorded') },
  { value: 'unrecorded', label: t('pit_scout.filter_unrecorded') }
])

const drivetrainOptions = computed<LiquidSelectOption<typeof pitStore.filterDrivetrain>[]>(() => [
  { value: 'all', label: t('pit_scout.filter_all_drivetrain') },
  { value: 'mecanum', label: t('pit_scout.drivetrain.mecanum') },
  { value: 'tank', label: t('pit_scout.drivetrain.tank') },
  { value: 'swerve', label: t('pit_scout.drivetrain.swerve') },
  { value: 'other', label: t('pit_scout.drivetrain.other') }
])

const sortByOptions = computed<LiquidSelectOption<typeof pitStore.sortBy>[]>(() => [
  { value: 'teamNumber', label: t('pit_scout.sort_team_number') },
  { value: 'bragAsc', label: t('pit_scout.sort_brag_asc') },
  { value: 'bragDesc', label: t('pit_scout.sort_brag_desc') },
  { value: 'scoreDesc', label: t('pit_scout.sort_score_desc') }
])

async function handleSyncOfficialRoster() {
  if (!canSyncOfficial.value) {
    toastStore.showError(t('pit_scout.sync_unconfigured'))
    return
  }

  isSyncingRoster.value = true
  try {
    await pitStore.syncFtcRoster(
      eventStore.currentEvent!.ftcYear!,
      eventStore.currentEvent!.ftcEventCode!
    )
    toastStore.showToast(t('pit_scout.sync_success', { count: pitStore.officialTeams.length }), 'success')
  } catch (err: any) {
    toastStore.showError((t('pit_scout.sync_failed')) + (err.message || ''))
  } finally {
    isSyncingRoster.value = false
  }
}

function handleSelectTeam(teamNumber: number) {
  selectedTeamNumber.value = teamNumber
  drawerOpen.value = true
}
</script>

<template>
  <div class="pit-scout-view">
    <!-- 顶部数据看板条 -->
    <div class="pit-header-banner">
      <div class="banner-left">
        <h2 class="banner-title">{{ t('pit_scout.title') }}</h2>
        <div class="progress-pill">
          <span>{{ t('pit_scout.recorded_stat', { recorded: pitStore.stats.recorded, total: pitStore.stats.total }) }}</span>
          <span v-if="pitStore.stats.total > 0">({{ pitStore.stats.percentage }}%)</span>
        </div>
      </div>

      <div class="banner-actions">
        <button
          v-if="canSyncOfficial"
          class="btn-sync"
          type="button"
          :disabled="isSyncingRoster"
          @click="handleSyncOfficialRoster"
        >
          <span class="material-icons" :class="{ spinning: isSyncingRoster }">sync</span>
          <span>{{ isSyncingRoster ? t('pit_scout.syncing') : t('pit_scout.sync_official') }}</span>
        </button>
      </div>
    </div>

    <!-- 筛选过滤与检索工具栏 -->
    <div class="pit-toolbar">
      <div class="search-box">
        <input
          v-model="pitStore.searchQuery"
          type="text"
          class="search-input"
          :placeholder="t('pit_scout.search_placeholder')"
        />
      </div>

      <div class="filter-controls">
        <!-- 录入状态过滤 -->
        <LiquidSelect
          v-model="pitStore.filterRecordStatus"
          :options="recordStatusOptions"
          class="filter-select"
          data-testid="pit-filter-status"
          :aria-label="t('pit_scout.filter_all_status')"
        />

        <!-- 底盘构型过滤 -->
        <LiquidSelect
          v-model="pitStore.filterDrivetrain"
          :options="drivetrainOptions"
          class="filter-select"
          data-testid="pit-filter-drivetrain"
          :aria-label="t('pit_scout.filter_all_drivetrain')"
        />

        <!-- 排序方式 (包含吹牛指数排序) -->
        <LiquidSelect
          v-model="pitStore.sortBy"
          :options="sortByOptions"
          class="filter-select"
          data-testid="pit-sort-by"
          :aria-label="t('pit_scout.sort_team_number')"
        />
      </div>
    </div>

    <!-- Why: position: relative stage keeps AnimatePresence mode="popLayout" exiting nodes anchored to the roster region instead of the page top -->
    <div class="roster-stage">
      <MotionPresence mode="popLayout">
        <!-- 统一战队卡片网格 -->
        <motion.div
          v-if="pitStore.unifiedTeamList.length > 0"
          key="roster-grid"
          class="roster-grid"
          v-bind="BLUR_CROSSFADE"
        >
          <TeamRosterCard
            v-for="(team, idx) in pitStore.unifiedTeamList"
            :key="team.teamNumber"
            :team="team"
            :card-index="idx"
            @select="handleSelectTeam"
          />
        </motion.div>

        <!-- 空状态 -->
        <motion.div
          v-else
          key="empty-state"
          class="empty-state"
          v-bind="INLINE_REVEAL"
        >
          <template v-if="searchedTeamNumber">
            <p class="empty-title">{{ t('pit_scout.not_in_roster_title', { teamNumber: searchedTeamNumber }) }}</p>
            <p class="empty-desc">{{ t('pit_scout.not_in_roster_desc') }}</p>
            <button
              class="btn-create-pit-record"
              type="button"
              @click="handleSelectTeam(searchedTeamNumber)"
            >
              <span class="material-icons">add_circle_outline</span>
              <span>{{ t('pit_scout.create_pit_record_for_team', { teamNumber: searchedTeamNumber }) }}</span>
            </button>
          </template>
          <template v-else>
            <p class="empty-title">{{ t('pit_scout.empty_title') }}</p>
            <p class="empty-desc">
              {{
                canSyncOfficial
                  ? t('pit_scout.empty_desc_sync')
                  : t('pit_scout.empty_desc_nosync')
              }}
            </p>
          </template>
        </motion.div>
      </MotionPresence>
    </div>

    <!-- 走访录入抽屉 -->
    <PitScoutFormDrawer
      v-model="drawerOpen"
      :team-number="selectedTeamNumber"
    />
  </div>
</template>
