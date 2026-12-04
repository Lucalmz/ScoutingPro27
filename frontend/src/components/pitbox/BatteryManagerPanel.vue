<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePitBoxStore } from '@/stores/pitBox'
import { useRecordStore } from '@/stores/records'
import { getCalibratedClockForEvent } from 'prometheus-sync/clock'
import {
  BATTERY_CHEMISTRY_PROFILES,
  calculateLoadTestMetrics,
  collectBrokenMatchKeys,
  diagnoseBattery,
  getBatteryTimerState,
  predictPeakLoadVoltage,
  recommendNextBattery
} from '@/utils/pitbox/batteryEngine'
import type {
  BatteryAsset,
  BatteryChemistry,
  BatteryDiagnosticReport,
  BatteryTagColor,
  BatteryTelemetrySample
} from '@/types/pitBox'

const props = defineProps<{
  eventId: string
}>()

const { t } = useI18n()
const pitBoxStore = usePitBoxStore()
const recordStore = useRecordStore()

const nowMs = ref(Date.now())
const activeFilter = ref<'ALL' | 'READY' | 'IN_ROBOT' | 'ALERT'>('ALL')
const showAddForm = ref(false)
const inspectorBatteryId = ref<string | null>(null)
const inspectorMode = ref<'load' | 'charge' | 'trend'>('load')

const loadDraft = reactive({
  ocvV: 13.35,
  loadedV: 12.1,
  useCurrentInstead: false,
  resistorOhm: 10,
  loadCurrentA: 1.2,
  directIrMOhm: 0
})

const chargeDraft = reactive({
  postChargeVoltageV: 14.1,
  chargedMah: 2650,
  actualDurationMin: 45
})

const postMatchDraft = reactive({
  voltageV: 12.5,
  matchKey: ''
})

const newDraft = reactive({
  label: '',
  chemistry: 'NIMH_12V' as BatteryChemistry,
  tagColor: 'green' as BatteryTagColor,
  voltageV: 13.4,
  internalResistanceMOhm: 80,
  notes: ''
})

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  const refresh = () => {
    try {
      nowMs.value = props.eventId ? getCalibratedClockForEvent(props.eventId).now() : Date.now()
    } catch {
      nowMs.value = Date.now()
    }
  }
  refresh()
  timer = setInterval(refresh, 1000)
})

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
})

const brokenKeys = computed(() =>
  collectBrokenMatchKeys(recordStore.activeRecords, pitBoxStore.effectiveTargetTeamNumber)
)

const diagnosedEntries = computed<Array<{ battery: BatteryAsset; diag: BatteryDiagnosticReport }>>(() =>
  pitBoxStore.activeBatteries.map((battery) => ({
    battery,
    diag: diagnoseBattery(battery, nowMs.value, brokenKeys.value)
  }))
)

const fleetSummary = computed(() => {
  let verified = 0
  let falseCharge = 0
  let suspectOrUnverified = 0
  let busy = 0
  for (const item of diagnosedEntries.value) {
    if (item.battery.status === 'RETIRED') continue
    if (item.battery.status === 'CHARGING' || item.battery.status === 'COOLDOWN') busy++
    if (item.diag.verdict === 'FALSE_CHARGE') falseCharge++
    else if (item.diag.verdict === 'VERIFIED_REAL') verified++
    else suspectOrUnverified++
  }
  return { verified, falseCharge, suspectOrUnverified, busy }
})

const filteredEntries = computed(() => {
  return diagnosedEntries.value.filter(({ battery, diag }) => {
    if (activeFilter.value === 'READY') return battery.status === 'READY'
    if (activeFilter.value === 'IN_ROBOT') return battery.status === 'IN_ROBOT'
    if (activeFilter.value === 'ALERT') {
      return diag.verdict === 'FALSE_CHARGE' || diag.verdict === 'SUSPECT' || diag.healthGrade === 'WARN'
    }
    return true
  })
})

const recommendation = computed(() =>
  recommendNextBattery(pitBoxStore.batteries, nowMs.value, brokenKeys.value)
)

const liveLoadPreview = computed(() => {
  const targetEntry = diagnosedEntries.value.find((e) => e.battery.id === inspectorBatteryId.value)
  const chem = targetEntry?.battery.chemistry ?? 'NIMH_12V'
  const peakA = BATTERY_CHEMISTRY_PROFILES[chem].peakMatchCurrentA
  const calc =
    loadDraft.loadedV > 0 && loadDraft.ocvV > loadDraft.loadedV
      ? calculateLoadTestMetrics({
          ocvV: loadDraft.ocvV,
          loadedV: loadDraft.loadedV,
          loadResistanceOhm: loadDraft.useCurrentInstead ? undefined : loadDraft.resistorOhm,
          loadCurrentA: loadDraft.useCurrentInstead ? loadDraft.loadCurrentA : undefined
        })
      : null
  const effectiveIr =
    loadDraft.directIrMOhm > 0 ? loadDraft.directIrMOhm : calc ? calc.irMOhm : null
  const predictedLoadV =
    effectiveIr !== null && loadDraft.ocvV > 0
      ? predictPeakLoadVoltage(loadDraft.ocvV, effectiveIr, peakA)
      : null
  return { calc, effectiveIr, predictedLoadV, peakA }
})

function submitNewBattery() {
  const label = newDraft.label.trim() || `BAT-${String(pitBoxStore.activeBatteries.length + 1).padStart(2, '0')}`
  pitBoxStore.addBattery({
    label,
    chemistry: newDraft.chemistry,
    tagColor: newDraft.tagColor,
    voltageV: Number(newDraft.voltageV) > 0 ? Number(newDraft.voltageV) : -1,
    internalResistanceMOhm: Number(newDraft.internalResistanceMOhm) > 0 ? Number(newDraft.internalResistanceMOhm) : -1,
    notes: newDraft.notes
  })
  newDraft.label = ''
  newDraft.notes = ''
  showAddForm.value = false
}

function openInspector(bat: BatteryAsset, mode: 'load' | 'charge' | 'trend' = 'load') {
  if (inspectorBatteryId.value === bat.id && inspectorMode.value === mode) {
    inspectorBatteryId.value = null
    return
  }
  inspectorBatteryId.value = bat.id
  inspectorMode.value = mode
  loadDraft.ocvV = bat.voltageV > 0 ? bat.voltageV : 13.35
  loadDraft.loadedV = bat.loadedVoltageV > 0 ? bat.loadedVoltageV : Math.max(10.5, Math.round((loadDraft.ocvV - 1.1) * 100) / 100)
  loadDraft.directIrMOhm = bat.internalResistanceMOhm > 0 ? bat.internalResistanceMOhm : 0

  chargeDraft.postChargeVoltageV = bat.postChargeVoltageV > 0 ? bat.postChargeVoltageV : 14.1
  chargeDraft.chargedMah = bat.lastChargedMah >= 0 ? bat.lastChargedMah : 2650
  const elapsedMin =
    bat.status === 'CHARGING' && bat.statusChangedAt > 0 && nowMs.value >= bat.statusChangedAt
      ? Math.max(1, Math.round((nowMs.value - bat.statusChangedAt) / 60_000))
      : bat.chargeTargetMinutes
  chargeDraft.actualDurationMin = elapsedMin

  postMatchDraft.voltageV = bat.postMatchVoltageV > 0 ? bat.postMatchVoltageV : 12.5
  postMatchDraft.matchKey = bat.lastMatchKey || ''
}

function saveLoadTest(bat: BatteryAsset) {
  pitBoxStore.recordLoadTest(bat.id, {
    ocvV: Number(loadDraft.ocvV),
    loadedV: Number(loadDraft.loadedV) > 0 ? Number(loadDraft.loadedV) : undefined,
    loadResistanceOhm: loadDraft.useCurrentInstead ? undefined : Number(loadDraft.resistorOhm),
    loadCurrentA: loadDraft.useCurrentInstead ? Number(loadDraft.loadCurrentA) : undefined,
    directIrMOhm: Number(loadDraft.directIrMOhm) > 0 ? Number(loadDraft.directIrMOhm) : undefined
  })
  inspectorBatteryId.value = null
}

function saveChargeComplete(bat: BatteryAsset) {
  pitBoxStore.completeCharging(bat.id, {
    postChargeVoltageV: Number(chargeDraft.postChargeVoltageV),
    chargedMah: Number(chargeDraft.chargedMah),
    actualDurationMin: Number(chargeDraft.actualDurationMin)
  })
  inspectorBatteryId.value = null
}

function savePostMatch(bat: BatteryAsset) {
  pitBoxStore.recordPostMatchCheck(bat.id, Number(postMatchDraft.voltageV), postMatchDraft.matchKey.trim())
  inspectorBatteryId.value = null
}

function formatTimerRemaining(ms: number): string {
  const totalSec = Math.ceil(Math.max(0, ms) / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function buildSparklinePoints(samples: BatteryTelemetrySample[]): string {
  if (samples.length < 2) return ''
  const vals = samples.map((s) => s.voltageV).filter((v) => v > 0)
  if (vals.length < 2) return ''
  const minV = Math.min(...vals, 11.5)
  const maxV = Math.max(...vals, 14.5)
  const span = Math.max(0.5, maxV - minV)
  const width = 220
  const height = 42
  return samples
    .map((s, idx) => {
      const x = (idx / (samples.length - 1)) * width
      const y = height - ((s.voltageV - minV) / span) * (height - 8) - 4
      return `${x.toFixed(1)},${Math.max(2, Math.min(height - 2, y)).toFixed(1)}`
    })
    .join(' ')
}
</script>

<template>
  <section class="battery-panel" data-testid="battery-manager-panel">
    <div class="battery-panel-head">
      <div>
        <div class="eyebrow-label">{{ t('pitbox.battery_manager_title') }}</div>
        <div class="battery-count-sub">
          {{ t('pitbox.battery_active_count', { count: pitBoxStore.activeBatteries.length }) }}
        </div>
      </div>
      <button type="button" class="btn-add-bat" @click="showAddForm = !showAddForm">
        <span class="material-icons">add</span>
        <span>{{ t('pitbox.add_battery') }}</span>
      </button>
    </div>

    <!-- Fleet Summary Strip & Filter Tabs -->
    <div class="fleet-summary-strip">
      <button
        type="button"
        class="filter-chip"
        :class="{ active: activeFilter === 'ALL' }"
        @click="activeFilter = 'ALL'"
      >
        {{ t('pitbox.filter_all') }} ({{ pitBoxStore.activeBatteries.length }})
      </button>
      <button
        type="button"
        class="filter-chip real"
        :class="{ active: activeFilter === 'READY' }"
        @click="activeFilter = 'READY'"
      >
        {{ t('pitbox.filter_verified_ready') }} ({{ fleetSummary.verified }})
      </button>
      <button
        type="button"
        class="filter-chip"
        :class="{ active: activeFilter === 'IN_ROBOT' }"
        @click="activeFilter = 'IN_ROBOT'"
      >
        {{ t('pitbox.status_in_robot') }}
      </button>
      <button
        type="button"
        class="filter-chip alert"
        :class="{ active: activeFilter === 'ALERT' }"
        @click="activeFilter = 'ALERT'"
      >
        {{ t('pitbox.filter_false_warn') }} ({{ fleetSummary.falseCharge }})
      </button>
    </div>

    <!-- Dual IN_ROBOT Conflict Banner -->
    <div
      v-if="pitBoxStore.inRobotConflicts.hasConflict && pitBoxStore.inRobotConflicts.primary"
      class="conflict-bar"
      data-testid="battery-conflict-banner"
    >
      <div>
        <strong>{{ t('pitbox.battery_conflict_title') }}</strong>
        <div class="conflict-desc">
          {{ t('pitbox.battery_conflict_desc', { label: pitBoxStore.inRobotConflicts.primary.label }) }}
        </div>
      </div>
      <button
        type="button"
        class="btn-mini-accent"
        @click="pitBoxStore.resolveInRobotConflict(pitBoxStore.inRobotConflicts.primary!.id)"
      >
        {{ t('pitbox.keep_primary_btn', { label: pitBoxStore.inRobotConflicts.primary.label }) }}
      </button>
    </div>

    <!-- Smart Recommendation Card -->
    <div class="rec-card" data-testid="battery-recommendation-card">
      <div class="rec-info">
        <span class="material-icons rec-icon">bolt</span>
        <div>
          <div class="rec-title">
            {{ t('pitbox.recommended_next_battery') }}
            <span v-if="recommendation.verdict" class="verdict-mini" :class="`verdict-${recommendation.verdict.toLowerCase()}`">
              {{ t(`pitbox.verdict_${recommendation.verdict.toLowerCase()}`) }}
            </span>
          </div>
          <div class="rec-reason">{{ t(recommendation.reasonKey, recommendation.reasonParams) }}</div>
        </div>
      </div>
      <button
        v-if="recommendation.battery"
        type="button"
        class="btn-swap-primary"
        data-testid="swap-recommended-battery-btn"
        @click="pitBoxStore.swapBatteryToRobot(recommendation.battery.id)"
      >
        {{ t('pitbox.swap_in_btn') }}
      </button>
    </div>

    <!-- Add Battery Form -->
    <form v-if="showAddForm" class="add-bat-form" @submit.prevent="submitNewBattery">
      <div class="form-grid-3">
        <input
          v-model="newDraft.label"
          type="text"
          class="pitbox-input"
          :placeholder="t('pitbox.battery_label_placeholder')"
          maxlength="24"
        />
        <select v-model="newDraft.chemistry" class="pitbox-input">
          <option value="NIMH_12V">{{ t('pitbox.chem_nimh_12v') }}</option>
          <option value="SLA_12V">{{ t('pitbox.chem_sla_12v') }}</option>
        </select>
        <select v-model="newDraft.tagColor" class="pitbox-input">
          <option value="green">{{ t('pitbox.color_green') }}</option>
          <option value="blue">{{ t('pitbox.color_blue') }}</option>
          <option value="amber">{{ t('pitbox.color_amber') }}</option>
          <option value="red">{{ t('pitbox.color_red') }}</option>
          <option value="purple">{{ t('pitbox.color_purple') }}</option>
          <option value="slate">{{ t('pitbox.color_slate') }}</option>
        </select>
      </div>
      <div class="form-grid-2">
        <label class="field-mini">
          <span>{{ t('pitbox.voltage_v') }}</span>
          <input v-model.number="newDraft.voltageV" type="number" step="0.01" class="pitbox-input" />
        </label>
        <label class="field-mini">
          <span>{{ t('pitbox.internal_res_mohm') }}</span>
          <input v-model.number="newDraft.internalResistanceMOhm" type="number" step="1" class="pitbox-input" />
        </label>
      </div>
      <input
        v-model="newDraft.notes"
        type="text"
        class="pitbox-input"
        :placeholder="t('pitbox.battery_notes_placeholder')"
        maxlength="160"
      />
      <div class="form-actions-end">
        <button type="button" class="btn-ghost" @click="showAddForm = false">{{ t('common.cancel') }}</button>
        <button type="submit" class="btn-mini-accent">{{ t('common.save') }}</button>
      </div>
    </form>

    <!-- Battery Diagnostic List -->
    <div v-if="filteredEntries.length === 0" class="empty-batteries">
      {{ t('pitbox.no_batteries_hint') }}
    </div>
    <div v-else class="battery-list">
      <article
        v-for="{ battery: bat, diag } in filteredEntries"
        :key="bat.id"
        class="battery-item"
        :class="[`status-${bat.status.toLowerCase()}`, `verdict-border-${diag.verdict.toLowerCase()}`]"
      >
        <div class="bat-row-top">
          <div class="bat-identity">
            <span class="color-dot" :class="`dot-${bat.tagColor}`"></span>
            <strong class="bat-label">{{ bat.label }}</strong>
            <span class="status-tag" :class="`tag-${bat.status.toLowerCase()}`">
              {{ t(`pitbox.status_${bat.status.toLowerCase()}`) }}
            </span>
            <span
              class="verdict-pill"
              :class="`verdict-${diag.verdict.toLowerCase()}`"
              data-testid="battery-verdict-badge"
            >
              {{ t(`pitbox.verdict_${diag.verdict.toLowerCase()}`) }}
            </span>
            <span class="soh-pill">SOH {{ diag.sohPct }}%</span>
          </div>
          <div class="bat-metrics">
            <span v-if="bat.voltageV > 0">{{ bat.voltageV.toFixed(2) }}V</span>
            <span v-if="diag.effectiveIrMOhm !== null">{{ diag.effectiveIrMOhm.toFixed(0) }}mΩ</span>
            <span v-if="diag.predictedMatchLoadV !== null" class="pred-load-metric">
              {{ BATTERY_CHEMISTRY_PROFILES[bat.chemistry].peakMatchCurrentA }}A→{{ diag.predictedMatchLoadV.toFixed(1) }}V
            </span>
            <span>{{ bat.cycleCount }} cyc</span>
            <span v-if="bat.lastMatchKey" class="match-chip">{{ bat.lastMatchKey }}</span>
          </div>
        </div>

        <!-- Surface Charge Rest Countdown OR Flag Chips -->
        <div v-if="diag.flags.length > 0" class="flag-chips-row">
          <span
            v-for="flag in diag.flags"
            :key="flag"
            class="flag-chip"
            :class="{ critical: diag.verdict === 'FALSE_CHARGE' }"
          >
            {{ t(`pitbox.flag_${flag.toLowerCase()}`) }}
            <template v-if="flag === 'SURFACE_CHARGE_UNSETTLED' && diag.surfaceRestRemainingMs > 0">
              ({{ formatTimerRemaining(diag.surfaceRestRemainingMs) }})
            </template>
          </span>
        </div>

        <!-- Timer Progress for COOLDOWN / CHARGING -->
        <div
          v-if="bat.status === 'COOLDOWN' || bat.status === 'CHARGING'"
          class="timer-progress-wrap"
        >
          <div class="timer-bar-bg">
            <div
              class="timer-bar-fill"
              :class="{ done: getBatteryTimerState(bat, nowMs).isComplete }"
              :style="{ width: `${getBatteryTimerState(bat, nowMs).progressPct}%` }"
            ></div>
          </div>
          <span class="timer-label">
            {{
              getBatteryTimerState(bat, nowMs).isComplete
                ? t('pitbox.timer_done')
                : formatTimerRemaining(getBatteryTimerState(bat, nowMs).remainingMs)
            }}
          </span>
        </div>

        <!-- Load Test & False-Charge Inspector Drawer -->
        <div v-if="inspectorBatteryId === bat.id" class="inspector-drawer" data-testid="battery-inspector-drawer">
          <div class="inspector-tabs">
            <button
              type="button"
              class="insp-tab-btn"
              :class="{ active: inspectorMode === 'load' }"
              @click="inspectorMode = 'load'"
            >
              {{ t('pitbox.insp_tab_load_test') }}
            </button>
            <button
              type="button"
              class="insp-tab-btn"
              :class="{ active: inspectorMode === 'charge' }"
              @click="inspectorMode = 'charge'"
            >
              {{ t('pitbox.insp_tab_charge_done') }}
            </button>
            <button
              type="button"
              class="insp-tab-btn"
              :class="{ active: inspectorMode === 'trend' }"
              @click="inspectorMode = 'trend'"
            >
              {{ t('pitbox.insp_tab_trend') }}
            </button>
          </div>

          <div v-if="inspectorMode === 'load'" class="inspector-body">
            <div class="form-grid-3">
              <label class="field-mini">
                <span>{{ t('pitbox.ocv_v_label') }}</span>
                <input v-model.number="loadDraft.ocvV" type="number" step="0.01" class="pitbox-input" data-testid="load-ocv-input" />
              </label>
              <label class="field-mini">
                <span>{{ t('pitbox.loaded_v_label') }}</span>
                <input v-model.number="loadDraft.loadedV" type="number" step="0.01" class="pitbox-input" data-testid="load-volt-input" />
              </label>
              <label class="field-mini">
                <span>{{ loadDraft.useCurrentInstead ? t('pitbox.load_current_a') : t('pitbox.load_resistor_ohm') }}</span>
                <input
                  v-if="!loadDraft.useCurrentInstead"
                  v-model.number="loadDraft.resistorOhm"
                  type="number"
                  step="0.5"
                  class="pitbox-input"
                  data-testid="load-resistor-input"
                />
                <input
                  v-else
                  v-model.number="loadDraft.loadCurrentA"
                  type="number"
                  step="0.5"
                  class="pitbox-input"
                />
              </label>
            </div>
            <div class="load-mode-row">
              <label class="inline-check">
                <input v-model="loadDraft.useCurrentInstead" type="checkbox" />
                <span>{{ t('pitbox.use_direct_current') }}</span>
              </label>
              <label class="inline-direct-ir">
                <span>{{ t('pitbox.or_direct_ir') }}:</span>
                <input v-model.number="loadDraft.directIrMOhm" type="number" step="1" class="mini-num" />
                <span>mΩ</span>
              </label>
            </div>
            <div v-if="liveLoadPreview.effectiveIr !== null" class="ohm-preview-bar">
              <span>DCIR: <strong>{{ liveLoadPreview.effectiveIr.toFixed(1) }} mΩ</strong></span>
              <span v-if="liveLoadPreview.calc">I: {{ liveLoadPreview.calc.loadCurrentA }}A · ΔV: {{ liveLoadPreview.calc.voltageDropV }}V</span>
              <span v-if="liveLoadPreview.predictedLoadV !== null">
                {{ liveLoadPreview.peakA }}A Pred: <strong>{{ liveLoadPreview.predictedLoadV.toFixed(2) }}V</strong>
              </span>
            </div>
            <div class="form-actions-end">
              <button type="button" class="btn-xs" @click="inspectorBatteryId = null">{{ t('common.cancel') }}</button>
              <button type="button" class="btn-xs accent" data-testid="save-load-test-btn" @click="saveLoadTest(bat)">
                {{ t('pitbox.save_load_test') }}
              </button>
            </div>
          </div>

          <div v-else-if="inspectorMode === 'charge'" class="inspector-body">
            <div class="form-grid-3">
              <label class="field-mini">
                <span>{{ t('pitbox.post_charge_v') }}</span>
                <input v-model.number="chargeDraft.postChargeVoltageV" type="number" step="0.01" class="pitbox-input" />
              </label>
              <label class="field-mini">
                <span>{{ t('pitbox.charged_mah') }}</span>
                <input v-model.number="chargeDraft.chargedMah" type="number" step="50" class="pitbox-input" />
              </label>
              <label class="field-mini">
                <span>{{ t('pitbox.charge_duration_min') }}</span>
                <input v-model.number="chargeDraft.actualDurationMin" type="number" step="1" class="pitbox-input" />
              </label>
            </div>
            <div class="form-actions-end">
              <button type="button" class="btn-xs" @click="inspectorBatteryId = null">{{ t('common.cancel') }}</button>
              <button type="button" class="btn-xs accent" @click="saveChargeComplete(bat)">
                {{ t('pitbox.confirm_charge_done') }}
              </button>
            </div>
          </div>

          <div v-else class="inspector-body">
            <div class="form-grid-2">
              <label class="field-mini">
                <span>{{ t('pitbox.post_match_v') }}</span>
                <input v-model.number="postMatchDraft.voltageV" type="number" step="0.01" class="pitbox-input" />
              </label>
              <label class="field-mini">
                <span>{{ t('pitbox.match_badge_opt') }}</span>
                <input v-model="postMatchDraft.matchKey" type="text" placeholder="Q12" maxlength="24" class="pitbox-input" />
              </label>
            </div>
            <div class="form-actions-end">
              <button type="button" class="btn-xs accent" @click="savePostMatch(bat)">
                {{ t('pitbox.save_post_match') }}
              </button>
            </div>

            <div v-if="pitBoxStore.getBatteryHistory(bat.id).length > 0" class="trend-history-box">
              <svg
                v-if="buildSparklinePoints(pitBoxStore.getBatteryHistory(bat.id))"
                viewBox="0 0 220 42"
                class="trend-sparkline"
              >
                <polyline
                  fill="none"
                  stroke="#39FF14"
                  stroke-width="2"
                  :points="buildSparklinePoints(pitBoxStore.getBatteryHistory(bat.id))"
                />
              </svg>
              <div class="history-samples-list">
                <div
                  v-for="(sample, idx) in pitBoxStore.getBatteryHistory(bat.id).slice(-5).reverse()"
                  :key="idx"
                  class="history-sample-row"
                >
                  <span>{{ sample.kind }}</span>
                  <span>{{ sample.voltageV.toFixed(2) }}V</span>
                  <span v-if="sample.irMOhm">{{ sample.irMOhm }}mΩ</span>
                  <span v-if="sample.chargedMah !== undefined">{{ sample.chargedMah }}mAh</span>
                  <span>{{ t(`pitbox.verdict_${sample.verdict.toLowerCase()}`) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="bat-actions-row">
          <button
            v-if="bat.status !== 'IN_ROBOT' && bat.status !== 'RETIRED'"
            type="button"
            class="btn-xs accent"
            @click="pitBoxStore.swapBatteryToRobot(bat.id)"
          >
            {{ t('pitbox.action_mount') }}
          </button>
          <button
            v-if="bat.status === 'IN_ROBOT'"
            type="button"
            class="btn-xs"
            @click="pitBoxStore.transitionBatteryStatus(bat.id, 'COOLDOWN')"
          >
            {{ t('pitbox.action_cooldown') }}
          </button>
          <button
            v-if="bat.status === 'COOLDOWN' || bat.status === 'READY'"
            type="button"
            class="btn-xs"
            @click="pitBoxStore.transitionBatteryStatus(bat.id, 'CHARGING')"
          >
            {{ t('pitbox.action_charge') }}
          </button>
          <button
            v-if="bat.status === 'CHARGING'"
            type="button"
            class="btn-xs accent"
            @click="openInspector(bat, 'charge')"
          >
            {{ t('pitbox.action_finish_charge') }}
          </button>
          <button
            v-else-if="bat.status === 'COOLDOWN'"
            type="button"
            class="btn-xs"
            @click="pitBoxStore.transitionBatteryStatus(bat.id, 'READY')"
          >
            {{ t('pitbox.action_ready') }}
          </button>
          <button
            type="button"
            class="btn-xs"
            data-testid="battery-inspector-toggle"
            @click="openInspector(bat, 'load')"
          >
            {{ t('pitbox.action_diagnose') }}
          </button>
          <button
            v-if="bat.status !== 'RETIRED'"
            type="button"
            class="btn-xs"
            @click="pitBoxStore.transitionBatteryStatus(bat.id, 'RETIRED')"
          >
            {{ t('pitbox.action_retire') }}
          </button>
          <button
            type="button"
            class="btn-xs danger"
            @click="pitBoxStore.deleteBattery(bat.id)"
          >
            {{ t('common.delete') }}
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.battery-panel {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.battery-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.eyebrow-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted-foreground);
}

.battery-count-sub {
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}

.btn-add-bat {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 38px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--s-700);
  background: var(--s-900);
  color: var(--primary);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.fleet-summary-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-chip {
  min-block-size: 30px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--g-900);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.filter-chip.active {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--s-900);
}

.filter-chip.alert.active {
  border-color: var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error-text);
}

.conflict-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  color: var(--status-error-text);
  font-size: 12px;
}

.conflict-desc {
  font-size: 11px;
  color: var(--foreground);
}

.rec-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.rec-info {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 200px;
}

.rec-icon {
  color: var(--primary);
  font-size: 22px;
}

.rec-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
  color: var(--muted-foreground);
}

.rec-reason {
  font-size: 12px;
  font-weight: 600;
  color: var(--foreground);
}

.btn-swap-primary {
  min-block-size: 38px;
  padding: 6px 14px;
  border-radius: 7px;
  border: none;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
}

.add-bat-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border);
}

.form-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.form-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.field-mini {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
  color: var(--muted-foreground);
}

.pitbox-input {
  inline-size: 100%;
  box-sizing: border-box;
  min-block-size: 36px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--input);
  color: var(--foreground);
  font-size: 12px;
}

.form-actions-end {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.btn-ghost {
  min-block-size: 34px;
  padding: 4px 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--foreground);
  font-size: 12px;
  cursor: pointer;
}

.btn-mini-accent {
  min-block-size: 34px;
  padding: 4px 12px;
  border-radius: 6px;
  border: 1px solid var(--s-700);
  background: var(--s-900);
  color: var(--primary);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.battery-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-block-size: 440px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.battery-item {
  padding: 10px;
  border-radius: 8px;
  background: var(--g-900);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.battery-item.status-in_robot {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--s-900) 40%, var(--g-900));
}

.battery-item.verdict-border-false_charge {
  border-color: var(--status-error-border);
}

.battery-item.status-retired {
  opacity: 0.6;
}

.bat-row-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.bat-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.color-dot {
  inline-size: 10px;
  block-size: 10px;
  border-radius: 50%;
}

.dot-green { background: #39FF14; }
.dot-blue { background: #4FA3FF; }
.dot-amber { background: #F7B53B; }
.dot-red { background: #FF5D52; }
.dot-purple { background: #C084FC; }
.dot-slate { background: #94A3B8; }

.bat-label {
  font-size: 13px;
  color: var(--foreground);
}

.status-tag {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  background: var(--g-800);
  border: 1px solid var(--border);
}

.status-tag.tag-in_robot {
  background: var(--s-900);
  border-color: var(--s-700);
  color: var(--primary);
}

.verdict-pill,
.verdict-mini {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 800;
  border: 1px solid var(--border);
}

.verdict-verified_real {
  background: var(--status-success-bg);
  border-color: var(--status-success-border);
  color: var(--status-success);
}

.verdict-unverified {
  background: var(--g-800);
  color: var(--g-200);
}

.verdict-suspect {
  background: var(--status-warning-bg);
  border-color: var(--status-warning-border);
  color: var(--status-warning);
}

.verdict-false_charge {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.soh-pill {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: var(--g-850);
  color: var(--muted-foreground);
}

.bat-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
}

.pred-load-metric {
  color: var(--s-300);
  font-weight: 600;
}

.match-chip {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--g-800);
  color: var(--foreground);
}

.flag-chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.flag-chip {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  background: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning);
}

.flag-chip.critical {
  background: var(--status-error-bg);
  border-color: var(--status-error-border);
  color: var(--status-error-text);
}

.timer-progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.timer-bar-bg {
  flex: 1 1 auto;
  block-size: 6px;
  border-radius: 999px;
  background: var(--g-800);
  overflow: hidden;
}

.timer-bar-fill {
  block-size: 100%;
  background: var(--status-warning);
  transition: width 0.4s ease;
}

.timer-bar-fill.done {
  background: var(--primary);
}

.timer-label {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
}

.inspector-drawer {
  padding: 10px;
  border-radius: 8px;
  background: var(--g-950);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inspector-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.insp-tab-btn {
  min-block-size: 32px;
  padding: 4px 6px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-850);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.insp-tab-btn.active {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--s-900);
}

.inspector-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.load-mode-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--muted-foreground);
}

.inline-check,
.inline-direct-ir {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.ohm-preview-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--g-850);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--s-300);
}

.trend-history-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px;
  border-radius: 6px;
  background: var(--g-900);
}

.trend-sparkline {
  inline-size: 100%;
  block-size: 42px;
}

.history-samples-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.history-sample-row {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
}

.mini-num {
  inline-size: 64px;
  min-block-size: 28px;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--input);
  color: var(--foreground);
}

.bat-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn-xs {
  min-block-size: 32px;
  padding: 3px 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.btn-xs.accent {
  border-color: var(--s-700);
  background: var(--s-900);
  color: var(--primary);
}

.btn-xs.danger {
  color: var(--status-error-text);
  border-color: var(--status-error-border);
}

.empty-batteries {
  padding: 16px;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
}
</style>
