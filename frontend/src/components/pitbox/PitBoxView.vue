<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { ICON_SWAP } from '@/utils/motion'
import { useEventStore } from '@/stores/events'
import { usePitBoxStore } from '@/stores/pitBox'
import { useToastStore } from '@/stores/toast'
import { getCalibratedClockForEvent } from 'prometheus-sync/clock'
import { BATTERY_CHEMISTRY_PROFILES, diagnoseBattery } from '@/utils/pitbox/batteryEngine'
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
import RobotCadStage from './RobotCadStage.vue'
import NextMatchCountdownCard from './NextMatchCountdownCard.vue'
import BatteryManagerPanel from './BatteryManagerPanel.vue'

const props = defineProps<{
  eventId: string
}>()

const emit = defineEmits<{
  (e: 'openWhiteboard', match: WhiteboardInitialMatch): void
}>()

const { t } = useI18n()
const eventStore = useEventStore()
const pitBoxStore = usePitBoxStore()
const toastStore = useToastStore()

const rootRef = ref<HTMLElement | null>(null)
const packageInputRef = ref<HTMLInputElement | null>(null)
const teamInputVal = ref<number>(pitBoxStore.opsState.targetTeamNumber || 0)
const robotNameInputVal = ref<string>(pitBoxStore.localConfig.robotDisplayName || '')
const nowMs = ref(Date.now())

let fsTickTimer: ReturnType<typeof setInterval> | null = null

const fsSnapshot = computed(() => pitBoxStore.getMatchAndBatterySnapshot(nowMs.value))
const fsActiveBatteryDiag = computed(() =>
  pitBoxStore.activeInRobotBattery
    ? diagnoseBattery(pitBoxStore.activeInRobotBattery, nowMs.value)
    : null
)

watch(
  () => pitBoxStore.opsState.targetTeamNumber,
  (val) => {
    teamInputVal.value = val || pitBoxStore.effectiveTargetTeamNumber || 0
  },
  { immediate: true }
)

watch(
  () => pitBoxStore.localConfig.robotDisplayName,
  (val) => {
    robotNameInputVal.value = val || ''
  },
  { immediate: true }
)

function commitTeamNumber() {
  const num = Math.max(0, Math.min(999999, Math.round(Number(teamInputVal.value) || 0)))
  pitBoxStore.updateOpsState({ targetTeamNumber: num })
}

function commitRobotName() {
  pitBoxStore.setRobotDisplayName(robotNameInputVal.value)
}

async function handleExportPackage() {
  try {
    await pitBoxStore.exportPitBoxPackage({
      includeModelBytes: true,
      eventName: eventStore.currentEvent?.name
    })
    toastStore.showToast(t('pitbox.export_success'), 'success')
  } catch (err: any) {
    toastStore.showError(err, t('pitbox.export_failed'))
  }
}

async function handleImportPackageSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = await file.text()
    await pitBoxStore.importPitBoxPackage(text)
    toastStore.showToast(t('pitbox.import_pkg_success'), 'success')
  } catch (err: any) {
    toastStore.showError(err, t('pitbox.import_pkg_failed'))
  }
}

async function toggleFullscreenDisplay() {
  const next = !pitBoxStore.isFullscreenDisplay
  pitBoxStore.isFullscreenDisplay = next
  if (typeof document === 'undefined') return
  try {
    if (next && rootRef.value?.requestFullscreen) {
      await rootRef.value.requestFullscreen()
    } else if (!next && document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen()
    }
  } catch {
    // CSS fixed-overlay fallback stays active automatically
  }
}

function handleFullscreenChange() {
  if (typeof document !== 'undefined' && !document.fullscreenElement && pitBoxStore.isFullscreenDisplay) {
    // Allow user pressing native Esc to also exit fullscreen state cleanly
    pitBoxStore.isFullscreenDisplay = false
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && pitBoxStore.isFullscreenDisplay) {
    pitBoxStore.isFullscreenDisplay = false
  }
}

onMounted(() => {
  void pitBoxStore.ensureCadAssetLoaded()
  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    window.addEventListener('keydown', handleKeydown)
  }
  fsTickTimer = setInterval(() => {
    if (!pitBoxStore.isFullscreenDisplay) return
    try {
      nowMs.value = props.eventId ? getCalibratedClockForEvent(props.eventId).now() : Date.now()
    } catch {
      nowMs.value = Date.now()
    }
  }, 1000)
})

onBeforeUnmount(() => {
  if (pitBoxStore.isFullscreenDisplay) {
    pitBoxStore.isFullscreenDisplay = false
  }
  if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
    void document.exitFullscreen().catch(() => {})
  }
  pitBoxStore.releaseCadAssetData()
  if (fsTickTimer) {
    clearInterval(fsTickTimer)
    fsTickTimer = null
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('fullscreenchange', handleFullscreenChange)
    window.removeEventListener('keydown', handleKeydown)
  }
})
</script>

<template>
  <div
    ref="rootRef"
    class="pitbox-root"
    :class="{ 'is-fullscreen': pitBoxStore.isFullscreenDisplay }"
    data-testid="pitbox-view"
  >
    <!-- Workbench Top Bar -->
    <header v-if="!pitBoxStore.isFullscreenDisplay" class="pitbox-topbar">
      <div class="pitbox-identity-group">
        <label style="font-size: 12px; color: var(--muted-foreground);">
          {{ t('pitbox.team_number_label') }}
        </label>
        <input
          v-model.number="teamInputVal"
          type="number"
          min="0"
          max="999999"
          class="team-num-input"
          @change="commitTeamNumber"
          @blur="commitTeamNumber"
        />
        <input
          v-model="robotNameInputVal"
          type="text"
          class="robot-name-input"
          :placeholder="t('pitbox.robot_name_placeholder')"
          maxlength="48"
          @change="commitRobotName"
          @blur="commitRobotName"
        />
      </div>

      <div class="pitbox-actions-group">
        <input
          ref="packageInputRef"
          type="file"
          accept=".json,.pitbox.json"
          hidden
          @change="handleImportPackageSelected"
        />
        <button type="button" class="btn-pitbox-tool" @click="packageInputRef?.click()">
          <span class="material-icons">file_open</span>
          <span>{{ t('pitbox.import_pitbox_pkg') }}</span>
        </button>
        <button type="button" class="btn-pitbox-tool" @click="handleExportPackage">
          <span class="material-icons">ios_share</span>
          <span>{{ t('pitbox.export_pitbox_pkg') }}</span>
        </button>
        <button
          type="button"
          class="btn-pitbox-tool primary"
          data-testid="pitbox-fullscreen-btn"
          @click="toggleFullscreenDisplay"
        >
          <span class="pitbox-fs-icon-slot">
            <MotionPresence mode="popLayout">
              <motion.span
                :key="pitBoxStore.isFullscreenDisplay ? 'fullscreen_exit' : 'fullscreen'"
                class="material-icons"
                v-bind="ICON_SWAP"
              >
                {{ pitBoxStore.isFullscreenDisplay ? 'fullscreen_exit' : 'fullscreen' }}
              </motion.span>
            </MotionPresence>
          </span>
          <span>{{ t('pitbox.fullscreen_display_btn') }}</span>
        </button>
      </div>
    </header>

    <!-- Workbench Mode (60% 3D CAD Stage / 40% Countdown + Batteries) -->
    <div v-if="!pitBoxStore.isFullscreenDisplay" class="pitbox-workbench-grid">
      <RobotCadStage
        :event-id="eventId"
        :target-team-number="pitBoxStore.effectiveTargetTeamNumber"
      />
      <div class="pitbox-right-col">
        <NextMatchCountdownCard
          :event-id="eventId"
          @open-whiteboard="emit('openWhiteboard', $event)"
        />
        <BatteryManagerPanel :event-id="eventId" />
      </div>
    </div>

    <!-- Fullscreen Pit Display Mode -->
    <div v-else class="fullscreen-pit-layout" data-testid="pitbox-fullscreen-layout">
      <div class="fs-header-banner">
        <div>
          <div class="fs-team-badge">
            #{{ pitBoxStore.effectiveTargetTeamNumber || '---' }}
          </div>
          <div class="fs-robot-subtitle">
            {{ pitBoxStore.localConfig.robotDisplayName || eventStore.currentEvent?.name || 'Pit Hub' }}
          </div>
        </div>

        <div class="fs-countdown-box">
          <div style="text-align: end;">
            <div style="font-size: 12px; color: var(--muted-foreground);">
              {{ fsSnapshot.timeline.nextMatch ? fsSnapshot.timeline.nextMatch.badge : t('pitbox.next_match_title') }}
              <template v-if="fsSnapshot.countdown.prediction.activeStats?.efficiencyPct">
                · {{ t('schedule.pace_efficiency', { pct: fsSnapshot.countdown.prediction.activeStats.efficiencyPct }) }}
              </template>
            </div>
            <div class="fs-countdown-time">{{ fsSnapshot.countdown.formattedCountdown }}</div>
          </div>
          <button
            type="button"
            class="btn-pitbox-tool"
            data-testid="pitbox-exit-fullscreen-btn"
            @click="toggleFullscreenDisplay"
          >
            <span class="pitbox-fs-icon-slot">
              <MotionPresence mode="popLayout">
                <motion.span
                  :key="pitBoxStore.isFullscreenDisplay ? 'fullscreen_exit' : 'fullscreen'"
                  class="material-icons"
                  v-bind="ICON_SWAP"
                >
                  {{ pitBoxStore.isFullscreenDisplay ? 'fullscreen_exit' : 'fullscreen' }}
                </motion.span>
              </MotionPresence>
            </span>
            <span>{{ t('pitbox.exit_fullscreen_btn') }}</span>
          </button>
        </div>
      </div>

      <RobotCadStage
        :event-id="eventId"
        :fullscreen-mode="true"
        :target-team-number="pitBoxStore.effectiveTargetTeamNumber"
      />

      <div class="fs-footer-strip">
        <div>
          <span style="color: var(--muted-foreground);">{{ t('pitbox.active_robot_battery') }}: </span>
          <strong v-if="pitBoxStore.activeInRobotBattery" style="color: var(--primary);">
            {{ pitBoxStore.activeInRobotBattery.label }}
            <template v-if="pitBoxStore.activeInRobotBattery.voltageV > 0">
              · {{ pitBoxStore.activeInRobotBattery.voltageV.toFixed(2) }}V
            </template>
            <template v-if="fsActiveBatteryDiag">
              · {{ t(`pitbox.verdict_${fsActiveBatteryDiag.verdict.toLowerCase()}`) }}
              <template v-if="fsActiveBatteryDiag.predictedMatchLoadV !== null">
                ({{ BATTERY_CHEMISTRY_PROFILES[pitBoxStore.activeInRobotBattery.chemistry].peakMatchCurrentA }}A→{{ fsActiveBatteryDiag.predictedMatchLoadV.toFixed(1) }}V)
              </template>
            </template>
          </strong>
          <strong v-else style="color: var(--status-warning);">{{ t('pitbox.no_battery_mounted') }}</strong>
        </div>
        <div v-if="fsSnapshot.recommendation.battery">
          {{ t(fsSnapshot.recommendation.reasonKey, fsSnapshot.recommendation.reasonParams) }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="./PitBoxView.css"></style>

<style scoped>
/* Why: keep PitBoxView.css untouched (out of scope) while adding scoped tool micro-motion */
.btn-pitbox-tool {
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .btn-pitbox-tool:hover {
    transform: translateY(-1px);
  }
}

.btn-pitbox-tool:active {
  transform: scale(0.97);
}

/* Why: fixed 16x16 positioned slot prevents button width jitter during popLayout icon swap */
.pitbox-fs-icon-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}
</style>
