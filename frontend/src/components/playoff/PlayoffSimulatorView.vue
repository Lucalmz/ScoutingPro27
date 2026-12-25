<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { motion, LayoutGroup } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import { EASE_BLOOM, EASE_LIQUID, SPRING_LIQUID, createDirectionalSwap } from '@/utils/motion'
import { usePlayoffStore } from '@/stores/playoff'
import { useEventStore } from '@/stores/events'
import { useAiStore } from '@/stores/ai'
import { useToastStore } from '@/stores/toast'
import { buildPlayoffBriefPrompt } from '@/components/ai/personas'
import { terminatePlayoffWorker } from '@/utils/analytics/playoffAsyncRunner'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
import type {
  AllianceSize,
  BracketSize,
  MatchProjection,
  PlayoffViewMode
} from '@/types/playoff'
import PlayoffAllianceEditor from './PlayoffAllianceEditor.vue'
import PlayoffBracketTree from './PlayoffBracketTree.vue'
import PlayoffProbabilityMatrix from './PlayoffProbabilityMatrix.vue'
import PlayoffScheduleTimeline from './PlayoffScheduleTimeline.vue'
import PlayoffAlliancePathView from './PlayoffAlliancePathView.vue'
import PlayoffMatchInspectorModal from './PlayoffMatchInspectorModal.vue'

const props = defineProps<{
  eventId: string
}>()

const emit = defineEmits<{
  (e: 'openWhiteboard', match: WhiteboardInitialMatch): void
}>()

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const playoffStore = usePlayoffStore()
const eventStore = useEventStore()
const aiStore = useAiStore()
const toastStore = useToastStore()

const isMobileEditorOpen = ref<boolean>(false)
const scenarioNameInput = ref<string>('')
const selectedScenarioId = ref<string>('')
const inspectedMatchId = ref<string | null>(null)

// Import modal state
const importFileInputRef = ref<HTMLInputElement | null>(null)
const importDialogRef = ref<HTMLDialogElement | null>(null)
const isImportModalOpen = ref<boolean>(false)
const isImportClosing = ref<boolean>(false)
const importOpenSeq = ref<number>(0)
const importFileName = ref<string>('')
const importRawJson = ref<string>('')
const importMode = ref<'replace' | 'as_scenario'>('replace')
const importScenarioName = ref<string>('')
const importError = ref<string | null>(null)
let importCloseTimer: ReturnType<typeof setTimeout> | null = null

const scenarioOptions = computed<LiquidSelectOption<string>[]>(() =>
  playoffStore.scenarios.map((scn) => ({
    value: scn.id,
    label: `${scn.name} (${scn.bracketSize}A / ${scn.allianceSize}R)`
  }))
)

const currentEvent = computed(() => {
  if (eventStore.currentEvent?.id === props.eventId) {
    return eventStore.currentEvent
  }
  return eventStore.events.find((e) => e.id === props.eventId) ?? null
})

onMounted(() => {
  if (!props.eventId) return
  if (playoffStore.currentEventId !== props.eventId) {
    playoffStore.loadEventState(props.eventId)
  }
  if (
    playoffStore.wasOfflineOrFailed &&
    (typeof navigator === 'undefined' || navigator.onLine !== false)
  ) {
    void playoffStore.silentRefreshOfficialCache(
      props.eventId,
      currentEvent.value?.ftcYear,
      currentEvent.value?.ftcEventCode
    )
  }
})

onBeforeUnmount(() => {
  if (importCloseTimer) {
    clearTimeout(importCloseTimer)
    importCloseTimer = null
  }
  terminatePlayoffWorker()
})

onActivated(() => {
  if (!props.eventId) return
  if (playoffStore.currentEventId !== props.eventId) {
    playoffStore.loadEventState(props.eventId)
  } else if (
    playoffStore.simulation === null &&
    playoffStore.alliances.some((a) => a.teams.some((t) => typeof t === 'number' && t > 0))
  ) {
    playoffStore.scheduleSimulation()
  }
})

onDeactivated(() => {
  // Why: Top-layer native <dialog> elements survive <KeepAlive> deactivation unless explicitly closed.
  inspectedMatchId.value = null
  if (isImportModalOpen.value || importDialogRef.value?.open) {
    isImportModalOpen.value = false
    syncImportDialogState(false)
  }
  if (importCloseTimer) {
    clearTimeout(importCloseTimer)
    importCloseTimer = null
  }
  isImportClosing.value = false
})

watch(
  () => props.eventId,
  (newEid) => {
    if (!newEid) return
    if (playoffStore.currentEventId !== newEid) {
      playoffStore.loadEventState(newEid)
    }
    if (
      playoffStore.wasOfflineOrFailed &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      void playoffStore.silentRefreshOfficialCache(
        newEid,
        currentEvent.value?.ftcYear,
        currentEvent.value?.ftcEventCode
      )
    }
  }
)

watch(
  () => playoffStore.scenarios,
  (list) => {
    if (list.length === 0) {
      selectedScenarioId.value = ''
    } else if (!list.some((s) => s.id === selectedScenarioId.value)) {
      selectedScenarioId.value = list[0]?.id ?? ''
    }
  },
  { immediate: true }
)

const inspectedProjection = computed<MatchProjection | null>(() => {
  if (!inspectedMatchId.value) return null
  return playoffStore.projections.find((p) => p.matchId === inspectedMatchId.value) ?? null
})

const completedOfficialCount = computed<number>(() =>
  playoffStore.projections.filter((p) => !p.isSkippedReset && Boolean(p.officialResult)).length
)

const totalPlayableCount = computed<number>(() =>
  playoffStore.projections.filter((p) => !p.isSkippedReset).length
)

const formattedSyncTime = computed<string>(() => {
  const iso = playoffStore.lastOfficialSyncAt
  if (!iso) return '--:--'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--:--'
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
})

const statusPillText = computed<string>(() => {
  switch (playoffStore.officialSyncStatus) {
    case 'live':
      return t('playoff.status_live', {
        done: completedOfficialCount.value,
        total: totalPlayableCount.value
      })
    case 'syncing':
      return t('playoff.status_syncing')
    case 'offline_cached':
      return t('playoff.status_offline_cached', { time: formattedSyncTime.value })
    case 'error':
      return playoffStore.officialSyncError
        ? `${t('playoff.status_error')}: ${playoffStore.officialSyncError}`
        : t('playoff.status_error')
    default:
      if (!currentEvent.value?.ftcEventCode) {
        return t('playoff.status_no_ftc_binding')
      }
      return t('playoff.status_idle')
  }
})

const hasOverrides = computed<boolean>(() => Object.keys(playoffStore.overrides).length > 0)

const hasOfficialResults = computed<boolean>(
  () => Object.keys(playoffStore.officialResultsByMatch).length > 0
)

const hasOfficialWithoutAlliances = computed<boolean>(
  () =>
    playoffStore.effectiveOfficialMatches.length > 0 &&
    !playoffStore.alliances.some((a) => a.teams.some((t) => typeof t === 'number' && t > 0))
)

const viewTabs: ReadonlyArray<{ key: PlayoffViewMode; labelKey: string; icon: string }> = [
  { key: 'bracket', labelKey: 'playoff.view_bracket', icon: 'account_tree' },
  { key: 'matrix', labelKey: 'playoff.view_matrix', icon: 'grid_on' },
  { key: 'schedule', labelKey: 'playoff.view_schedule', icon: 'schedule' },
  { key: 'path', labelKey: 'playoff.view_path', icon: 'alt_route' }
]

const subTabDirection = ref<1 | -1>(1)
const hasSwitchedSubTab = ref<boolean>(false)
const subTabIndicatorTransition = {
  layout: SPRING_LIQUID,
  scaleX: { duration: 0.32, ease: EASE_LIQUID },
  scaleY: { duration: 0.32, ease: EASE_LIQUID }
}

watch(
  () => playoffStore.viewMode,
  (nextMode, prevMode) => {
    if (!prevMode || nextMode === prevMode) return
    hasSwitchedSubTab.value = true
    const prevIdx = viewTabs.findIndex((tb) => tb.key === prevMode)
    const nextIdx = viewTabs.findIndex((tb) => tb.key === nextMode)
    if (prevIdx !== -1 && nextIdx !== -1) {
      subTabDirection.value = nextIdx >= prevIdx ? 1 : -1
    }
  }
)

const subTabSwapMotion = computed(() => {
  const base = createDirectionalSwap(subTabDirection.value, 18)
  return {
    ...base,
    transition: { duration: 0.32, ease: EASE_BLOOM }
  }
})

const bracketSizes: readonly BracketSize[] = [4, 6, 8]
const allianceSizes: readonly AllianceSize[] = [2, 3]

async function handleSyncOfficial(): Promise<void> {
  if (playoffStore.officialSyncStatus === 'syncing') return
  await playoffStore.syncOfficialNow(
    props.eventId,
    currentEvent.value?.ftcYear,
    currentEvent.value?.ftcEventCode
  )
}

function handleSaveScenario(): void {
  const scn = playoffStore.saveScenario(scenarioNameInput.value)
  selectedScenarioId.value = scn.id
  scenarioNameInput.value = ''
  toastStore.showToast(t('playoff.scenario_saved_toast', { name: scn.name }), 'success')
}

function handleLoadScenario(): void {
  if (!selectedScenarioId.value) return
  const target = playoffStore.scenarios.find((s) => s.id === selectedScenarioId.value)
  if (playoffStore.loadScenario(selectedScenarioId.value) && target) {
    toastStore.showToast(t('playoff.scenario_loaded_toast', { name: target.name }), 'info')
  }
}

function handleDeleteScenario(): void {
  if (!selectedScenarioId.value) return
  if (playoffStore.deleteScenario(selectedScenarioId.value)) {
    toastStore.showToast(t('playoff.scenario_deleted_toast'), 'info')
  }
}

function handleExportPlayoff(): void {
  const res = playoffStore.exportPlayoffFile(props.eventId)
  toastStore.showToast(t('playoff.export_success', { filename: res.filename }), 'success')
}

function triggerImportPicker(): void {
  importError.value = null
  if (importFileInputRef.value) {
    importFileInputRef.value.value = ''
    importFileInputRef.value.click()
  }
}

function syncImportDialogState(open: boolean): void {
  const el = importDialogRef.value
  if (!el) return
  if (open) {
    if (!el.open) {
      if (typeof el.showModal === 'function') {
        try {
          el.showModal()
        } catch {
          el.setAttribute('open', '')
        }
      } else {
        el.setAttribute('open', '')
      }
    }
  } else if (el.open || el.hasAttribute('open')) {
    if (typeof el.close === 'function') {
      el.close()
    } else {
      el.removeAttribute('open')
    }
  }
}

async function handleImportFileSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  importError.value = null
  importFileName.value = file.name
  importScenarioName.value = file.name.replace(/\.playoff\.json$|\.json$/i, '')
  importMode.value = 'replace'

  try {
    importRawJson.value =
      typeof file.text === 'function' ? await file.text() : await new Response(file).text()
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err || 'Failed to read file')
    importRawJson.value = ''
    importError.value = msg
  }

  if (importCloseTimer !== null) {
    clearTimeout(importCloseTimer)
    importCloseTimer = null
  }
  isImportClosing.value = false
  importOpenSeq.value += 1
  // Open native <dialog> before mounting .po-dialog-inner so v-liquid-bloom measures non-zero bounds.
  syncImportDialogState(true)
  isImportModalOpen.value = true
  await nextTick()
}

function closeImportModal(): void {
  if (isImportModalOpen.value) {
    isImportClosing.value = true
    if (importCloseTimer !== null) clearTimeout(importCloseTimer)
    importCloseTimer = setTimeout(() => {
      isImportClosing.value = false
      importCloseTimer = null
    }, 280)
  }
  isImportModalOpen.value = false
  syncImportDialogState(false)
  if (importDialogRef.value) {
    importDialogRef.value.returnValue = ''
  }
}

function handleImportDialogTransitionEnd(e: TransitionEvent): void {
  if (e.target === importDialogRef.value && e.propertyName === 'opacity' && !isImportModalOpen.value) {
    if (importCloseTimer !== null) {
      clearTimeout(importCloseTimer)
      importCloseTimer = null
    }
    isImportClosing.value = false
  }
}

function handleConfirmImport(): void {
  importError.value = null
  try {
    const res = playoffStore.importPlayoffFile(
      props.eventId,
      importRawJson.value,
      importMode.value,
      importScenarioName.value
    )
    if (res.mode === 'replace') {
      toastStore.showToast(t('playoff.import_success_replace'), 'success')
    } else {
      toastStore.showToast(
        t('playoff.import_success_scenario', { name: res.scenario?.name ?? '' }),
        'success'
      )
    }
    closeImportModal()
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err || 'Invalid playoff file')
    importError.value = msg
    toastStore.showError(err, t('playoff.import_error_title'))
  }
}

let importPointerStartedOutside = false

function handleImportDialogCancel(e: Event): void {
  // Why: Intercept native cancel so Escape / closedby="any" routes through closeImportModal() cleanly.
  e.preventDefault()
  closeImportModal()
}

function isPointOutsideImportDialog(e: PointerEvent): boolean {
  const el = importDialogRef.value
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return false
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
}

function handleImportBackdropPointerDown(e: PointerEvent): void {
  importPointerStartedOutside = e.target === importDialogRef.value && isPointOutsideImportDialog(e)
}

function handleImportBackdropPointerUp(e: PointerEvent): void {
  if (
    importPointerStartedOutside &&
    e.target === importDialogRef.value &&
    isPointOutsideImportDialog(e)
  ) {
    closeImportModal()
  }
  importPointerStartedOutside = false
}

function handleRestoreOfficialAll(): void {
  playoffStore.clearAllOverrides()
  if (currentEvent.value?.ftcYear && currentEvent.value?.ftcEventCode) {
    void playoffStore.syncOfficialNow(
      props.eventId,
      currentEvent.value.ftcYear,
      currentEvent.value.ftcEventCode
    )
  }
}

function routeMobileAiIfNeeded(): void {
  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    void router.replace({ query: { ...route.query, tab: 'ai' } })
  }
}

async function handleAskAiStrategist(): Promise<void> {
  if (!props.eventId) return
  const prompt = buildPlayoffBriefPrompt(locale.value, {
    highlightAllianceNumber: playoffStore.highlightedAlliance
  })
  await aiStore.openCopilotForPlayoff(props.eventId, prompt)
  routeMobileAiIfNeeded()
}

async function handleSendMatchToAi(proj: MatchProjection): Promise<void> {
  if (!props.eventId) return
  const prompt = buildPlayoffBriefPrompt(locale.value, {
    matchLabel: `${proj.matchId} (${proj.node.roundLabel})`,
    redAllianceNumber: proj.redAllianceNumber,
    blueAllianceNumber: proj.blueAllianceNumber,
    redTeams: proj.redTeams,
    blueTeams: proj.blueTeams
  })
  const refMatch = proj.officialResult ?? proj.officialSchedule
  await aiStore.openCopilotForPlayoff(props.eventId, prompt, {
    focusTeams: [...proj.redTeams, ...proj.blueTeams],
    focusMatch: {
      matchNumber: refMatch?.matchNum ?? proj.node.order,
      tournamentLevel: 'PLAYOFF',
      series: refMatch?.series ?? proj.node.order
    }
  })
  inspectedMatchId.value = null
  routeMobileAiIfNeeded()
}

function handleOpenWhiteboard(match: WhiteboardInitialMatch): void {
  inspectedMatchId.value = null
  emit('openWhiteboard', match)
}
</script>

<template>
  <div class="playoff-workbench" data-testid="playoff-simulator-view">
    <!-- Top Control Bar -->
    <header class="po-topbar">
      <div class="po-topbar-row">
        <div class="po-title-block">
          <h1 class="po-title">
            <span class="material-icons" aria-hidden="true">account_tree</span>
            <span>{{ t('playoff.title') }}</span>
          </h1>
          <p class="po-subtitle">{{ t('playoff.subtitle') }}</p>
        </div>

        <div class="po-sync-cluster">
          <button
            type="button"
            class="po-auto-sync-btn"
            :class="{
              'is-active': playoffStore.officialSyncStatus === 'live' && !playoffStore.hasCachedUpdate,
              'is-has-update': playoffStore.hasCachedUpdate,
              'is-syncing': playoffStore.officialSyncStatus === 'syncing'
            }"
            :aria-busy="playoffStore.officialSyncStatus === 'syncing'"
            :aria-disabled="playoffStore.officialSyncStatus === 'syncing'"
            data-testid="playoff-auto-sync-btn"
            @click="handleSyncOfficial"
          >
            <progress
              v-if="playoffStore.officialSyncStatus === 'syncing'"
              class="loading-spinner po-sync-spinner"
              :aria-label="t('playoff.status_syncing')"
            ></progress>
            <span v-else class="po-sync-dot" aria-hidden="true" />
            <span>
              {{
                playoffStore.officialSyncStatus === 'syncing'
                  ? t('playoff.status_syncing')
                  : playoffStore.hasCachedUpdate
                    ? t('playoff.sync_has_update_btn')
                    : t('playoff.sync_btn')
              }}
            </span>
          </button>

          <span
            class="po-status-pill"
            :class="`status-${playoffStore.officialSyncStatus}`"
            :aria-live="playoffStore.officialSyncStatus === 'syncing' ? 'off' : 'polite'"
            data-testid="playoff-sync-status-pill"
            :title="playoffStore.officialSyncError || undefined"
          >
            <span>{{ statusPillText }}</span>
          </span>

          <span
            v-if="playoffStore.hasCachedUpdate"
            class="po-status-pill status-offline_cached"
            aria-live="polite"
            data-testid="playoff-cached-update-badge"
          >
            {{ t('playoff.cached_update_hint') }}
          </span>

          <span
            v-if="playoffStore.isSimulating"
            class="po-sim-badge"
            data-testid="playoff-simulating-badge"
          >
            <span class="material-icons po-spin" style="font-size: 13px;" aria-hidden="true">autorenew</span>
            <span>{{ t('playoff.simulating_badge') }}</span>
          </span>
          <span
            v-else-if="playoffStore.simulation"
            class="po-sim-badge is-ready"
            data-testid="playoff-sim-ready-badge"
          >
            {{ t('playoff.sim_ready_badge', { count: playoffStore.simulation.iterations }) }}
          </span>
        </div>
      </div>

      <div class="po-topbar-row">
        <div class="po-controls-group">
          <!-- Bracket Size Switcher (4 / 6 / 8) -->
          <div class="po-segmented" role="group" :aria-label="t('playoff.bracket_size_label')">
            <span class="po-seg-label">{{ t('playoff.bracket_size_label') }}</span>
            <button
              v-for="size in bracketSizes"
              :key="size"
              type="button"
              class="po-seg-btn"
              :class="{ active: playoffStore.bracketSize === size }"
              :data-testid="`bracket-size-${size}`"
              @click="playoffStore.setBracketSize(size)"
            >
              {{ t(`playoff.alliances_${size}`) }}
            </button>
          </div>

          <!-- Alliance Size Switcher (2 / 3) -->
          <div class="po-segmented" role="group" :aria-label="t('playoff.alliance_size_label')">
            <span class="po-seg-label">{{ t('playoff.alliance_size_label') }}</span>
            <button
              v-for="aSize in allianceSizes"
              :key="aSize"
              type="button"
              class="po-seg-btn"
              :class="{ active: playoffStore.allianceSize === aSize }"
              :data-testid="`alliance-size-${aSize}`"
              @click="playoffStore.setAllianceSize(aSize)"
            >
              {{ t(`playoff.robots_${aSize}`) }}
            </button>
          </div>
        </div>

        <!-- 4 View Mode Tabs -->
        <LayoutGroup id="playoff-stage-tabs">
          <div
            class="po-segmented"
            role="tablist"
            :aria-label="t('playoff.title')"
          >
            <button
              v-for="tab in viewTabs"
              :key="tab.key"
              :id="`po-tab-${tab.key}`"
              type="button"
              role="tab"
              class="po-seg-btn"
              :class="{ active: playoffStore.viewMode === tab.key }"
              :aria-selected="playoffStore.viewMode === tab.key"
              :data-testid="`playoff-view-tab-${tab.key}`"
              @click="playoffStore.setViewMode(tab.key)"
            >
              <span class="material-icons po-seg-content" style="font-size: 15px;" aria-hidden="true">{{ tab.icon }}</span>
              <span class="po-seg-content">{{ t(tab.labelKey) }}</span>
              <motion.span
                v-if="playoffStore.viewMode === tab.key"
                layout-id="playoff-tab-indicator"
                :initial="hasSwitchedSubTab ? { scaleX: 1, scaleY: 1 } : false"
                :animate="{ scaleX: [1, 1.08, 1], scaleY: [1, 0.85, 1] }"
                :transition="subTabIndicatorTransition"
                class="po-seg-indicator"
                aria-hidden="true"
              />
            </button>
          </div>
        </LayoutGroup>
      </div>

      <!-- Secondary Actions: Scenarios, Export/Import, Overrides, AI -->
      <div class="po-actions-bar">
        <div class="po-scenario-bar">
          <input
            v-model="scenarioNameInput"
            type="text"
            class="po-input-sm"
            :placeholder="t('playoff.scenario_placeholder')"
            data-testid="scenario-name-input"
          />
          <button
            type="button"
            class="po-btn"
            data-testid="scenario-save-btn"
            @click="handleSaveScenario"
          >
            <span class="material-icons" aria-hidden="true">bookmark_add</span>
            <span>{{ t('playoff.save_scenario') }}</span>
          </button>

          <LiquidSelect
            v-model="selectedScenarioId"
            :options="scenarioOptions"
            :placeholder="t('playoff.no_scenarios')"
            class="po-select-sm"
            :aria-label="t('playoff.scenarios_label')"
            :disabled="playoffStore.scenarios.length === 0"
            data-testid="scenario-select"
          />

          <button
            type="button"
            class="po-btn"
            :disabled="!selectedScenarioId"
            data-testid="scenario-load-btn"
            @click="handleLoadScenario"
          >
            {{ t('playoff.load_scenario') }}
          </button>
          <button
            type="button"
            class="po-btn po-btn-danger"
            :disabled="!selectedScenarioId"
            data-testid="scenario-delete-btn"
            @click="handleDeleteScenario"
          >
            {{ t('playoff.delete_scenario') }}
          </button>
        </div>

        <div class="po-controls-group">
          <button
            type="button"
            class="po-btn"
            data-testid="playoff-export-btn"
            @click="handleExportPlayoff"
          >
            <span class="material-icons" aria-hidden="true">download</span>
            <span>{{ t('playoff.export_file') }}</span>
          </button>

          <button
            type="button"
            class="po-btn"
            data-testid="playoff-import-btn"
            @click="triggerImportPicker"
          >
            <span class="material-icons" aria-hidden="true">upload_file</span>
            <span>{{ t('playoff.import_file') }}</span>
          </button>
          <input
            ref="importFileInputRef"
            type="file"
            accept=".playoff.json,.json,application/json"
            class="sr-only"
            data-testid="playoff-import-file-input"
            @change="handleImportFileSelected"
          />

          <button
            type="button"
            class="po-btn po-btn-warn"
            :disabled="!hasOverrides"
            data-testid="playoff-clear-overrides-btn"
            @click="playoffStore.clearAllOverrides()"
          >
            <span class="material-icons" aria-hidden="true">restart_alt</span>
            <span>{{ t('playoff.clear_overrides') }}</span>
          </button>

          <button
            v-if="hasOfficialResults || hasOverrides"
            type="button"
            class="po-btn"
            data-testid="playoff-restore-official-btn"
            @click="handleRestoreOfficialAll"
          >
            <span class="material-icons" aria-hidden="true">verified</span>
            <span>{{ t('playoff.restore_official') }}</span>
          </button>

          <button
            type="button"
            class="po-btn po-btn-ai"
            data-testid="playoff-ask-ai-btn"
            @click="handleAskAiStrategist"
          >
            <span class="material-icons" aria-hidden="true">auto_awesome</span>
            <span>{{ t('playoff.ask_ai_strategist') }}</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Mobile Collapsible Drawer Toggle for Alliance Editor -->
    <div class="po-editor-drawer-bar">
      <button
        type="button"
        class="po-btn"
        style="width: 100%; justify-content: space-between;"
        :aria-expanded="isMobileEditorOpen"
        data-testid="playoff-editor-drawer-toggle"
        @click="isMobileEditorOpen = !isMobileEditorOpen"
      >
        <span style="display: inline-flex; align-items: center; gap: 6px;">
          <span class="material-icons" aria-hidden="true">groups</span>
          <span>{{ t('playoff.editor_drawer_toggle') }} ({{ playoffStore.bracketSize }} × {{ playoffStore.allianceSize }})</span>
        </span>
        <span class="material-icons po-drawer-chevron" :class="{ 'is-open': isMobileEditorOpen }" aria-hidden="true">
          expand_more
        </span>
      </button>
    </div>

    <!-- Main Workbench Body -->
    <div class="po-workbench-body">
      <aside
        class="po-editor-aside"
        :class="{ 'is-collapsed-mobile': !isMobileEditorOpen }"
      >
        <div class="po-editor-aside-inner">
          <PlayoffAllianceEditor
            :event-id="eventId"
            :alliances="playoffStore.alliances"
            :alliance-size="playoffStore.allianceSize"
            :team-strength-map="playoffStore.teamStrengthMap"
            :duplicate-teams="playoffStore.duplicateTeams"
            :banned-teams="playoffStore.bannedTeamsInRoster"
            :highlighted-alliance="playoffStore.highlightedAlliance"
            @set-team="(aNum, sIdx, tNum) => playoffStore.setAllianceTeam(aNum, sIdx, tNum)"
            @set-starters="(aNum, pair) => playoffStore.setAllianceStarters(aNum, pair)"
            @toggle-highlight="(aNum) => playoffStore.setHighlightedAlliance(playoffStore.highlightedAlliance === aNum ? null : aNum)"
          />
        </div>
      </aside>

      <section
        class="po-stage-panel"
        role="tabpanel"
        :aria-labelledby="`po-tab-${playoffStore.viewMode}`"
        tabindex="0"
      >
        <div
          v-if="hasOfficialWithoutAlliances"
          class="po-alert-banner po-alert-info"
          style="margin-bottom: 12px;"
          data-testid="playoff-empty-alliances-sync-hint"
        >
          <span style="display: inline-flex; align-items: center; gap: 7px;">
            <span class="material-icons" aria-hidden="true">info</span>
            <span>{{ t('playoff.empty_alliances_official_hint') }}</span>
          </span>
          <button
            type="button"
            class="po-btn"
            @click="handleSyncOfficial"
          >
            {{ t('playoff.sync_btn') }}
          </button>
        </div>

        <MotionPresence mode="popLayout" :initial="false">
          <motion.div
            :key="playoffStore.viewMode"
            :initial="subTabSwapMotion.initial"
            :animate="subTabSwapMotion.animate"
            :exit="subTabSwapMotion.exit"
            :transition="subTabSwapMotion.transition"
          >
            <PlayoffBracketTree
              v-if="playoffStore.viewMode === 'bracket'"
              :bracket-size="playoffStore.bracketSize"
              :template="playoffStore.template"
              :projections="playoffStore.projections"
              :champion-alliance-number="playoffStore.championAllianceNumber"
              :highlighted-alliance="playoffStore.highlightedAlliance"
              :is-simulating="playoffStore.isSimulating"
              @set-override="(mId, w) => playoffStore.setMatchOverride(mId, w)"
              @restore-official="(mId) => playoffStore.restoreOfficialForMatch(mId)"
              @inspect-match="(mId) => (inspectedMatchId = mId)"
              @select-highlight="(num) => playoffStore.setHighlightedAlliance(num)"
            />

            <PlayoffProbabilityMatrix
              v-else-if="playoffStore.viewMode === 'matrix'"
              :simulation="playoffStore.simulation"
              :alliances="playoffStore.alliances"
              :is-simulating="playoffStore.isSimulating"
              :highlighted-alliance="playoffStore.highlightedAlliance"
              @select-alliance="(num) => playoffStore.setHighlightedAlliance(num)"
            />

            <PlayoffScheduleTimeline
              v-else-if="playoffStore.viewMode === 'schedule'"
              :projections="playoffStore.projections"
              :highlighted-alliance="playoffStore.highlightedAlliance"
              @set-override="(mId, w) => playoffStore.setMatchOverride(mId, w)"
              @restore-official="(mId) => playoffStore.restoreOfficialForMatch(mId)"
              @inspect-match="(mId) => (inspectedMatchId = mId)"
              @open-whiteboard="handleOpenWhiteboard"
              @generate-brief="handleSendMatchToAi"
            />

            <PlayoffAlliancePathView
              v-else-if="playoffStore.viewMode === 'path'"
              :bracket-size="playoffStore.bracketSize"
              :alliances="playoffStore.alliances"
              :template="playoffStore.template"
              :projections="playoffStore.projections"
              :overrides="playoffStore.overrides"
              :official-results="playoffStore.officialResultsByMatch"
              :team-strength-map="playoffStore.teamStrengthMap"
              :swing-matches="playoffStore.swingMatches"
              :highlighted-alliance="playoffStore.highlightedAlliance"
              @select-alliance="(num) => playoffStore.setHighlightedAlliance(num)"
              @inspect-match="(mId) => (inspectedMatchId = mId)"
            />
          </motion.div>
        </MotionPresence>
      </section>
    </div>

    <!-- Match Inspector Modal -->
    <PlayoffMatchInspectorModal
      :projection="inspectedProjection"
      :alliances="playoffStore.alliances"
      :team-strength-map="playoffStore.teamStrengthMap"
      @close="inspectedMatchId = null"
      @set-override="(mId, w) => playoffStore.setMatchOverride(mId, w)"
      @restore-official="(mId) => playoffStore.restoreOfficialForMatch(mId)"
      @open-whiteboard="handleOpenWhiteboard"
      @send-to-ai="handleSendMatchToAi"
    />

    <!-- Import .playoff.json Modal -->
    <dialog
      ref="importDialogRef"
      class="po-dialog"
      closedby="any"
      aria-labelledby="po-import-title"
      data-testid="playoff-import-modal"
      @cancel="handleImportDialogCancel"
      @close="closeImportModal"
      @pointerdown="handleImportBackdropPointerDown"
      @pointerup="handleImportBackdropPointerUp"
      @transitionend="handleImportDialogTransitionEnd"
    >
      <div
        v-if="isImportModalOpen || isImportClosing"
        :key="importOpenSeq"
        v-liquid-bloom="'large'"
        class="po-dialog-inner"
      >
        <div class="po-dialog-head" data-bloom-item>
          <h2 id="po-import-title" class="po-dialog-title">
            {{ t('playoff.import_modal_title') }}
          </h2>
          <button
            type="button"
            class="po-btn"
            :aria-label="t('playoff.close')"
            @click="closeImportModal"
          >
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>

        <p class="po-hint-text" data-bloom-item>
          {{ t('playoff.import_file_name', { name: importFileName }) }} — {{ t('playoff.import_modal_desc') }}
        </p>

        <div
          v-if="importError"
          class="po-alert-banner po-alert-error"
          role="alert"
          data-testid="import-error-banner"
          data-bloom-item
        >
          <span class="material-icons" aria-hidden="true">error</span>
          <span>{{ importError }}</span>
        </div>

        <label
          class="po-import-option"
          :class="{ 'is-selected': importMode === 'replace' }"
          data-bloom-item
        >
          <input
            v-model="importMode"
            type="radio"
            name="po-import-mode"
            value="replace"
            data-testid="import-mode-replace"
          />
          <div>
            <strong>{{ t('playoff.import_mode_replace') }}</strong>
            <div class="po-hint-text">{{ t('playoff.import_mode_replace_desc') }}</div>
          </div>
        </label>

        <label
          class="po-import-option"
          :class="{ 'is-selected': importMode === 'as_scenario' }"
          data-bloom-item
        >
          <input
            v-model="importMode"
            type="radio"
            name="po-import-mode"
            value="as_scenario"
            data-testid="import-mode-scenario"
          />
          <div>
            <strong>{{ t('playoff.import_mode_scenario') }}</strong>
            <div class="po-hint-text">{{ t('playoff.import_mode_scenario_desc') }}</div>
          </div>
        </label>

        <div
          v-if="importMode === 'as_scenario'"
          style="display: flex; flex-direction: column; gap: 4px;"
          data-bloom-item
        >
          <label class="po-hint-text" for="po-import-scn-name">{{ t('playoff.import_scenario_name_label') }}</label>
          <input
            id="po-import-scn-name"
            v-model="importScenarioName"
            type="text"
            class="po-input-sm"
            data-testid="import-scenario-name"
          />
        </div>

        <div class="po-actions-bar" data-bloom-item>
          <button
            type="button"
            class="po-btn"
            data-testid="import-cancel-btn"
            @click="closeImportModal"
          >
            {{ t('playoff.import_cancel') }}
          </button>
          <button
            type="button"
            class="po-btn po-btn-primary"
            data-testid="import-confirm-btn"
            @click="handleConfirmImport"
          >
            {{ t('playoff.import_confirm') }}
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style src="./PlayoffSimulatorView.css"></style>
