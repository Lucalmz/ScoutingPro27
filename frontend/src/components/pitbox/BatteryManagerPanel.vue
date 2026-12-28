<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import BatteryOpModeGuideModal from './BatteryOpModeGuideModal.vue'
import { SPRING_SNAPPY, SPRING_LIQUID, BLUR_CROSSFADE, SPRING_GENTLE } from '@/utils/motion'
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

import {
  androidBridge,
  isAndroidShell,
  type NfcTagReadEvent,
  type NfcWriteResultEvent,
  type UsbSamplesEvent
} from '@/utils/androidBridge'
import {
  base64ToBytes,
  buildNfcPayloadFromBattery,
  bytesToBase64,
  decodeBatteryNfcPayload,
  encodeBatteryNfcPayload
} from '@/utils/pitbox/batteryNfcCodec'
import type { UsbInstrumentSample } from '@/utils/androidBridge'

const props = defineProps<{
  eventId: string
}>()

const { t } = useI18n()
const pitBoxStore = usePitBoxStore()
const recordStore = useRecordStore()

const showAndroidHwBar = computed(() => isAndroidShell())
const nfcArmedBatteryId = ref<string | null>(null)
const hwStatusMessage = ref<string>('')
const hwStatusTone = ref<'neutral' | 'ok' | 'warn' | 'error'>('neutral')
const usbBuffer = ref<UsbInstrumentSample[]>([])
const usbProfile = ref<'HEALTHY_18A_LOAD' | 'HIGH_IR_FALSE_CHARGE_SAG' | 'FALSE_PEAK_EARLY_CUTOFF'>('HIGH_IR_FALSE_CHARGE_SAG')
const hwUnsubs: Array<() => void> = []

async function armNfcWriteForBattery(battery: BatteryAsset) {
  if (!isAndroidShell()) return
  try {
    const payload = buildNfcPayloadFromBattery(battery, nowMs.value)
    const encoded = encodeBatteryNfcPayload(payload)
    await androidBridge.nfc.armWrite({
      batteryId: battery.id,
      eventId: props.eventId,
      payloadBase64: bytesToBase64(encoded)
    })
    nfcArmedBatteryId.value = battery.id
    hwStatusTone.value = 'ok'
    hwStatusMessage.value = `NFC write armed: ${battery.label}`
  } catch (err: any) {
    hwStatusTone.value = 'error'
    hwStatusMessage.value = err?.message || 'NFC arm write failed'
  }
}

async function cancelNfcWrite() {
  nfcArmedBatteryId.value = null
  if (!isAndroidShell()) return
  await androidBridge.nfc.cancelWrite().catch(() => {})
  hwStatusTone.value = 'neutral'
  hwStatusMessage.value = 'NFC write cancelled'
}

async function connectFirstUsbDevice() {
  if (!isAndroidShell()) return
  try {
    const devices = await androidBridge.usb.listDevices()
    if (!devices.length) {
      hwStatusTone.value = 'warn'
      hwStatusMessage.value = 'No USB OTG serial device detected'
      return
    }
    const targetId = inspectorBatteryId.value ?? pitBoxStore.activeBatteries[0]?.id
    const res = await androidBridge.usb.connect({
      deviceId: devices[0]!.deviceId,
      batteryId: targetId
    })
    hwStatusTone.value = 'ok'
    hwStatusMessage.value = `USB ${res.state}: ${devices[0]!.deviceName}`
  } catch (err: any) {
    hwStatusTone.value = 'error'
    hwStatusMessage.value = err?.message || 'USB connect failed'
  }
}

async function runVirtualUsbTest() {
  if (!isAndroidShell()) return
  const targetId = inspectorBatteryId.value ?? pitBoxStore.activeBatteries[0]?.id
  if (!targetId) {
    hwStatusTone.value = 'warn'
    hwStatusMessage.value = 'Create or select a battery first'
    return
  }
  usbBuffer.value = []
  try {
    await androidBridge.usb.injectVirtualProfile({
      profileId: usbProfile.value,
      intervalMs: 40,
      batteryId: targetId
    })
    hwStatusTone.value = 'ok'
    hwStatusMessage.value = `Streaming ${usbProfile.value}...`
  } catch (err: any) {
    hwStatusTone.value = 'error'
    hwStatusMessage.value = err?.message || 'Virtual curve unavailable in release build'
  }
}

function settleBufferedUsbCurve() {
  const targetId = inspectorBatteryId.value ?? pitBoxStore.activeBatteries[0]?.id
  if (!targetId || usbBuffer.value.length === 0) return
  const diag = pitBoxStore.applyUsbLoadCurve(targetId, usbBuffer.value)
  if (diag) {
    hwStatusTone.value = diag.verdict === 'FALSE_CHARGE' ? 'error' : 'ok'
    hwStatusMessage.value = `USB curve settled (${usbBuffer.value.length} pts): ${diag.verdict} (${diag.effectiveIrMOhm ?? '--'} mΩ)`
    usbBuffer.value = []
  }
}

const nowMs = ref(Date.now())
const activeFilter = ref<'ALL' | 'READY' | 'IN_ROBOT' | 'ALERT'>('ALL')
const showAddForm = ref(false)
const showOpModeGuide = ref(false)
const guideTriggerEl = ref<HTMLElement | null>(null)
const inspectorBatteryId = ref<string | null>(null)
const inspectorMode = ref<'load' | 'charge' | 'trend'>('load')

function parseOptionalPositive(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined
  const text = String(raw).trim()
  if (!text) return undefined
  const n = Number(text)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

function parseOptionalNonNegative(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined
  const text = String(raw).trim()
  if (!text) return undefined
  const n = Number(text)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

function openOpModeGuide(event?: MouseEvent) {
  guideTriggerEl.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null
  showOpModeGuide.value = true
}

const loadDraft = reactive({
  ocvV: '' as string | number,
  loadedV: '' as string | number,
  useCurrentInstead: false,
  resistorOhm: '' as string | number,
  loadCurrentA: '' as string | number,
  directIrMOhm: '' as string | number
})

const chargeDraft = reactive({
  postChargeVoltageV: '' as string | number,
  chargedMah: '' as string | number,
  actualDurationMin: '' as string | number
})

const postMatchDraft = reactive({
  voltageV: '' as string | number,
  matchKey: ''
})

const newDraft = reactive({
  label: '',
  chemistry: 'NIMH_12V' as BatteryChemistry,
  tagColor: 'green' as BatteryTagColor,
  voltageV: '' as string | number,
  internalResistanceMOhm: '' as string | number,
  notes: ''
})

const chemistryOptions = computed<LiquidSelectOption<BatteryChemistry>[]>(() => [
  { value: 'NIMH_12V', label: t('pitbox.chem_nimh_12v') },
  { value: 'SLA_12V', label: t('pitbox.chem_sla_12v') }
])

const tagColorOptions = computed<LiquidSelectOption<BatteryTagColor>[]>(() => [
  { value: 'green', label: t('pitbox.color_green'), colorSwatch: '#22c55e' },
  { value: 'blue', label: t('pitbox.color_blue'), colorSwatch: '#3b82f6' },
  { value: 'amber', label: t('pitbox.color_amber'), colorSwatch: '#f59e0b' },
  { value: 'red', label: t('pitbox.color_red'), colorSwatch: '#ef4444' },
  { value: 'purple', label: t('pitbox.color_purple'), colorSwatch: '#a855f7' },
  { value: 'slate', label: t('pitbox.color_slate'), colorSwatch: '#64748b' }
])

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

  if (isAndroidShell()) {
    hwUnsubs.push(
      androidBridge.on<NfcTagReadEvent>('nfc.tagRead', (ev) => {
        if (!ev?.payloadBase64) return
        try {
          const decoded = decodeBatteryNfcPayload(base64ToBytes(ev.payloadBase64))
          const merged = pitBoxStore.applyNfcTagSnapshot(decoded)
          hwStatusTone.value =
            ev.feedbackTier === 'danger' ? 'error' : ev.feedbackTier === 'warning' ? 'warn' : 'ok'
          hwStatusMessage.value = merged
            ? `NFC read ${merged.label}: ${ev.verdict}`
            : `NFC read: ${ev.label}`
        } catch (err: any) {
          hwStatusTone.value = 'error'
          hwStatusMessage.value = err?.message || 'Invalid NFC payload'
        }
      }),
      androidBridge.on<NfcWriteResultEvent>('nfc.writeResult', (ev) => {
        if (!ev) return
        if (ev.ok) {
          nfcArmedBatteryId.value = null
          hwStatusTone.value = 'ok'
          hwStatusMessage.value = `NFC verified write (${ev.attempts ?? 1} try)`
        } else {
          hwStatusTone.value = ev.errorCode === 'UID_MISMATCH' ? 'error' : 'warn'
          hwStatusMessage.value = ev.message || ev.errorCode || 'NFC write failed'
        }
      }),
      androidBridge.on<UsbSamplesEvent>('usb.samples', (ev) => {
        if (!ev?.samples?.length) return
        usbBuffer.value = [...usbBuffer.value, ...ev.samples].slice(-500)
      })
    )
  }
})

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  while (hwUnsubs.length > 0) {
    hwUnsubs.pop()!()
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
  const ocvV = parseOptionalPositive(loadDraft.ocvV)
  const loadedV = parseOptionalPositive(loadDraft.loadedV)
  const resistorOhm = parseOptionalPositive(loadDraft.resistorOhm)
  const loadCurrentA = parseOptionalPositive(loadDraft.loadCurrentA)
  const directIrMOhm = parseOptionalPositive(loadDraft.directIrMOhm)

  const calc =
    ocvV !== undefined && loadedV !== undefined && ocvV > loadedV
      ? calculateLoadTestMetrics({
          ocvV,
          loadedV,
          loadResistanceOhm: loadDraft.useCurrentInstead ? undefined : resistorOhm,
          loadCurrentA: loadDraft.useCurrentInstead ? loadCurrentA : undefined
        })
      : null
  const effectiveIr = directIrMOhm ?? (calc ? calc.irMOhm : null)
  const predictedLoadV =
    effectiveIr !== null && ocvV !== undefined
      ? predictPeakLoadVoltage(ocvV, effectiveIr, peakA)
      : null
  return { calc, effectiveIr, predictedLoadV, peakA }
})

const canSaveLoadTest = computed(() => parseOptionalPositive(loadDraft.ocvV) !== undefined)
const canSaveChargeComplete = computed(() => parseOptionalNonNegative(chargeDraft.actualDurationMin) !== undefined)
const canSavePostMatch = computed(() => parseOptionalPositive(postMatchDraft.voltageV) !== undefined)

function submitNewBattery() {
  const label = newDraft.label.trim() || `BAT-${String(pitBoxStore.activeBatteries.length + 1).padStart(2, '0')}`
  const voltageV = parseOptionalPositive(newDraft.voltageV)
  const internalResistanceMOhm = parseOptionalPositive(newDraft.internalResistanceMOhm)
  pitBoxStore.addBattery({
    label,
    chemistry: newDraft.chemistry,
    tagColor: newDraft.tagColor,
    voltageV: voltageV ?? -1,
    internalResistanceMOhm: internalResistanceMOhm ?? -1,
    notes: newDraft.notes
  })
  newDraft.label = ''
  newDraft.voltageV = ''
  newDraft.internalResistanceMOhm = ''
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
  loadDraft.ocvV = bat.voltageV > 0 ? String(bat.voltageV) : ''
  loadDraft.loadedV = ''
  loadDraft.resistorOhm = ''
  loadDraft.loadCurrentA = ''
  loadDraft.directIrMOhm = ''

  chargeDraft.postChargeVoltageV = ''
  chargeDraft.chargedMah = ''
  const elapsedMin =
    bat.status === 'CHARGING' && bat.statusChangedAt > 0 && nowMs.value >= bat.statusChangedAt
      ? String(Math.max(1, Math.round((nowMs.value - bat.statusChangedAt) / 60_000)))
      : ''
  chargeDraft.actualDurationMin = elapsedMin

  postMatchDraft.voltageV = ''
  postMatchDraft.matchKey = bat.lastMatchKey || ''
}

function saveLoadTest(bat: BatteryAsset) {
  const ocvV = parseOptionalPositive(loadDraft.ocvV)
  if (ocvV === undefined) return
  const loadedV = parseOptionalPositive(loadDraft.loadedV)
  const resistorOhm = parseOptionalPositive(loadDraft.resistorOhm)
  const loadCurrentA = parseOptionalPositive(loadDraft.loadCurrentA)
  const directIrMOhm = parseOptionalPositive(loadDraft.directIrMOhm)

  pitBoxStore.recordLoadTest(bat.id, {
    ocvV,
    loadedV,
    loadResistanceOhm: loadDraft.useCurrentInstead ? undefined : resistorOhm,
    loadCurrentA: loadDraft.useCurrentInstead ? loadCurrentA : undefined,
    directIrMOhm
  })
  inspectorBatteryId.value = null
}

function saveChargeComplete(bat: BatteryAsset) {
  const actualDurationMin = parseOptionalNonNegative(chargeDraft.actualDurationMin)
  if (actualDurationMin === undefined) return
  pitBoxStore.completeCharging(bat.id, {
    postChargeVoltageV: parseOptionalPositive(chargeDraft.postChargeVoltageV),
    chargedMah: parseOptionalNonNegative(chargeDraft.chargedMah),
    actualDurationMin
  })
  inspectorBatteryId.value = null
}

function savePostMatch(bat: BatteryAsset) {
  const voltageV = parseOptionalPositive(postMatchDraft.voltageV)
  if (voltageV === undefined) return
  pitBoxStore.recordPostMatchCheck(bat.id, voltageV, postMatchDraft.matchKey.trim())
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
      <div class="battery-panel-head-actions">
        <button
          type="button"
          class="btn-guide-head"
          data-testid="battery-opmode-guide-header-btn"
          @click="openOpModeGuide($event)"
        >
          <span class="material-icons">menu_book</span>
          <span>{{ t('pitbox.opmode_guide_btn') }}</span>
        </button>
        <button type="button" class="btn-add-bat" @click="showAddForm = !showAddForm">
          <span class="material-icons">add</span>
          <span>{{ t('pitbox.add_battery') }}</span>
        </button>
      </div>
    </div>

    <!-- Fleet Summary Strip & Filter Tabs -->
    <LayoutGroup id="battery-filter-strip">
      <div class="fleet-summary-strip">
        <button
          type="button"
          class="filter-chip"
          :class="{ active: activeFilter === 'ALL' }"
          @click="activeFilter = 'ALL'"
        >
          <motion.span
            v-if="activeFilter === 'ALL'"
            layout-id="battery-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ t('pitbox.filter_all') }} ({{ pitBoxStore.activeBatteries.length }})</span>
        </button>
        <button
          type="button"
          class="filter-chip real"
          :class="{ active: activeFilter === 'READY' }"
          @click="activeFilter = 'READY'"
        >
          <motion.span
            v-if="activeFilter === 'READY'"
            layout-id="battery-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ t('pitbox.filter_verified_ready') }} ({{ fleetSummary.verified }})</span>
        </button>
        <button
          type="button"
          class="filter-chip"
          :class="{ active: activeFilter === 'IN_ROBOT' }"
          @click="activeFilter = 'IN_ROBOT'"
        >
          <motion.span
            v-if="activeFilter === 'IN_ROBOT'"
            layout-id="battery-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ t('pitbox.status_in_robot') }}</span>
        </button>
        <button
          type="button"
          class="filter-chip alert"
          :class="{ active: activeFilter === 'ALERT' }"
          @click="activeFilter = 'ALERT'"
        >
          <motion.span
            v-if="activeFilter === 'ALERT'"
            layout-id="battery-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg alert"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ t('pitbox.filter_false_warn') }} ({{ fleetSummary.falseCharge }})</span>
        </button>
      </div>
    </LayoutGroup>

    <!-- Dual IN_ROBOT Conflict Banner -->
    <MotionCollapse :open="Boolean(pitBoxStore.inRobotConflicts.hasConflict && pitBoxStore.inRobotConflicts.primary)">
      <div
        v-if="pitBoxStore.inRobotConflicts.primary"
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
    </MotionCollapse>

    <!-- Smart Recommendation Card -->
    <div v-if="showAndroidHwBar" class="android-hw-bar" data-testid="android-hw-bar">
      <div class="android-hw-row">
        <button
          v-if="nfcArmedBatteryId"
          type="button"
          class="btn-xs danger"
          data-testid="nfc-cancel-write-btn"
          @click="cancelNfcWrite"
        >
          Cancel NFC Write
        </button>
        <button
          v-else-if="pitBoxStore.activeBatteries.length > 0"
          type="button"
          class="btn-xs accent"
          data-testid="nfc-arm-write-btn"
          @click="armNfcWriteForBattery(pitBoxStore.activeBatteries[0]!)"
        >
          Write NFC ({{ pitBoxStore.activeBatteries[0]!.label }})
        </button>
        <button
          type="button"
          class="btn-xs"
          data-testid="usb-connect-btn"
          @click="connectFirstUsbDevice"
        >
          USB OTG
        </button>
        <select v-model="usbProfile" class="hw-profile-select" aria-label="Virtual USB curve profile">
          <option value="HEALTHY_18A_LOAD">Healthy 18A</option>
          <option value="HIGH_IR_FALSE_CHARGE_SAG">High-IR Sag</option>
          <option value="FALSE_PEAK_EARLY_CUTOFF">False Peak</option>
        </select>
        <button
          type="button"
          class="btn-xs"
          data-testid="usb-virtual-btn"
          @click="runVirtualUsbTest"
        >
          Sim Curve
        </button>
        <button
          v-if="usbBuffer.length > 0"
          type="button"
          class="btn-xs accent"
          data-testid="usb-settle-btn"
          @click="settleBufferedUsbCurve"
        >
          Settle ({{ usbBuffer.length }})
        </button>
      </div>
      <div
        v-if="hwStatusMessage"
        class="android-hw-status"
        :class="`is-${hwStatusTone}`"
        data-testid="android-hw-status"
      >
        {{ hwStatusMessage }}
      </div>
    </div>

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
    <MotionCollapse :open="showAddForm">
      <form
        class="add-bat-form"
        @submit.prevent="submitNewBattery"
      >
        <div class="form-section-box required" data-testid="add-bat-required-section">
          <div class="form-section-head">
            <span class="section-badge required">{{ t('pitbox.required_section') }} *</span>
          </div>
          <div class="form-grid-3">
            <label class="field-mini">
              <span>{{ t('pitbox.battery_label') }} *</span>
              <input
                v-model="newDraft.label"
                type="text"
                class="pitbox-input"
                :placeholder="t('pitbox.battery_label_placeholder')"
                maxlength="24"
              />
            </label>
            <label class="field-mini">
              <span>{{ t('pitbox.battery_chemistry') }} *</span>
              <LiquidSelect
                v-model="newDraft.chemistry"
                :options="chemistryOptions"
                block
                class="pitbox-input"
              />
            </label>
            <label class="field-mini">
              <span>{{ t('pitbox.battery_tag_color') }} *</span>
              <LiquidSelect
                v-model="newDraft.tagColor"
                :options="tagColorOptions"
                block
                class="pitbox-input"
              />
            </label>
          </div>
        </div>

        <div class="form-section-box optional" data-testid="add-bat-optional-section">
          <div class="form-section-head">
            <div class="section-title-group">
              <span class="section-badge optional">{{ t('pitbox.optional_section') }}</span>
              <span class="section-hint">{{ t('pitbox.optional_hint_add') }}</span>
            </div>
            <button
              type="button"
              class="btn-guide-inline"
              data-testid="battery-opmode-guide-btn"
              @click="openOpModeGuide($event)"
            >
              <span class="material-icons">menu_book</span>
              <span>{{ t('pitbox.opmode_guide_short') }}</span>
            </button>
          </div>
          <div class="form-grid-2">
            <label class="field-mini">
              <span>{{ t('pitbox.voltage_v') }}</span>
              <input
                v-model="newDraft.voltageV"
                type="number"
                step="0.01"
                min="0"
                placeholder="13.40"
                class="pitbox-input"
              />
            </label>
            <label class="field-mini">
              <span>{{ t('pitbox.internal_res_mohm') }}</span>
              <input
                v-model="newDraft.internalResistanceMOhm"
                type="number"
                step="1"
                min="0"
                placeholder="85"
                class="pitbox-input"
              />
            </label>
          </div>
          <label class="field-mini">
            <span>{{ t('pitbox.battery_notes') }}</span>
            <input
              v-model="newDraft.notes"
              type="text"
              class="pitbox-input"
              :placeholder="t('pitbox.battery_notes_placeholder')"
              maxlength="160"
            />
          </label>
        </div>

        <div class="form-actions-end">
          <button type="button" class="btn-ghost" @click="showAddForm = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn-mini-accent">{{ t('common.save') }}</button>
        </div>
      </form>
    </MotionCollapse>

    <!-- Battery Diagnostic List -->
    <div v-if="filteredEntries.length === 0" class="empty-batteries">
      {{ t('pitbox.no_batteries_hint') }}
    </div>
    <div v-else class="battery-list">
      <motion.div
        v-for="{ battery: bat, diag } in filteredEntries"
        :key="bat.id"
        layout
        :transition="SPRING_GENTLE"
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
              :style="{
                transform: `scaleX(${Math.max(0, Math.min(100, getBatteryTimerState(bat, nowMs).progressPct)) / 100})`
              }"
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
        <MotionCollapse :open="inspectorBatteryId === bat.id">
          <div
            class="inspector-drawer"
            data-testid="battery-inspector-drawer"
          >
            <LayoutGroup :id="`bat-insp-${bat.id}`">
              <div class="inspector-tabs">
                <button
                  type="button"
                  class="insp-tab-btn"
                  :class="{ active: inspectorMode === 'load' }"
                  @click="inspectorMode = 'load'"
                >
                  <motion.span
                    v-if="inspectorMode === 'load'"
                    layout-id="bat-insp-tab-pill"
                    :transition="SPRING_LIQUID"
                    class="insp-tab-active-bg"
                    aria-hidden="true"
                  />
                  <span class="insp-tab-label">{{ t('pitbox.insp_tab_load_test') }}</span>
                </button>
                <button
                  type="button"
                  class="insp-tab-btn"
                  :class="{ active: inspectorMode === 'charge' }"
                  @click="inspectorMode = 'charge'"
                >
                  <motion.span
                    v-if="inspectorMode === 'charge'"
                    layout-id="bat-insp-tab-pill"
                    :transition="SPRING_LIQUID"
                    class="insp-tab-active-bg"
                    aria-hidden="true"
                  />
                  <span class="insp-tab-label">{{ t('pitbox.insp_tab_charge_done') }}</span>
                </button>
                <button
                  type="button"
                  class="insp-tab-btn"
                  :class="{ active: inspectorMode === 'trend' }"
                  @click="inspectorMode = 'trend'"
                >
                  <motion.span
                    v-if="inspectorMode === 'trend'"
                    layout-id="bat-insp-tab-pill"
                    :transition="SPRING_LIQUID"
                    class="insp-tab-active-bg"
                    aria-hidden="true"
                  />
                  <span class="insp-tab-label">{{ t('pitbox.insp_tab_trend') }}</span>
                </button>
              </div>
            </LayoutGroup>

          <!-- Why: position: relative stage keeps popLayout exiting inspector tabs anchored below .inspector-tabs -->
          <div class="inspector-body-stage">
            <MotionPresence mode="popLayout">
              <motion.div
                v-if="inspectorMode === 'load'"
                key="insp-load"
                class="inspector-body"
                v-bind="BLUR_CROSSFADE"
              >
                <div class="form-section-box required" data-testid="load-required-section">
                  <div class="form-section-head">
                    <span class="section-badge required">{{ t('pitbox.required_section') }} *</span>
                  </div>
                  <label class="field-mini">
                    <span>{{ t('pitbox.ocv_v_label') }} *</span>
                    <input
                      v-model="loadDraft.ocvV"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="13.35"
                      class="pitbox-input"
                      data-testid="load-ocv-input"
                    />
                  </label>
                </div>

                <div class="form-section-box optional" data-testid="load-optional-section">
                  <div class="form-section-head">
                    <div class="section-title-group">
                      <span class="section-badge optional">{{ t('pitbox.optional_section') }}</span>
                      <span class="section-hint">{{ t('pitbox.optional_hint_load') }}</span>
                    </div>
                    <button
                      type="button"
                      class="btn-guide-inline"
                      data-testid="battery-opmode-guide-btn-load"
                      @click="openOpModeGuide($event)"
                    >
                      <span class="material-icons">menu_book</span>
                      <span>{{ t('pitbox.opmode_guide_short') }}</span>
                    </button>
                  </div>
                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>{{ t('pitbox.loaded_v_label') }}</span>
                      <input
                        v-model="loadDraft.loadedV"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="12.10"
                        class="pitbox-input"
                        data-testid="load-volt-input"
                      />
                    </label>
                    <label class="field-mini">
                      <span>{{ loadDraft.useCurrentInstead ? t('pitbox.load_current_a') : t('pitbox.load_resistor_ohm') }}</span>
                      <input
                        v-if="!loadDraft.useCurrentInstead"
                        v-model="loadDraft.resistorOhm"
                        type="number"
                        step="0.5"
                        min="0"
                        placeholder="2.0"
                        class="pitbox-input"
                        data-testid="load-resistor-input"
                      />
                      <input
                        v-else
                        v-model="loadDraft.loadCurrentA"
                        type="number"
                        step="0.5"
                        min="0"
                        placeholder="6.0"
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
                      <input
                        v-model="loadDraft.directIrMOhm"
                        type="number"
                        step="1"
                        min="0"
                        :placeholder="bat.internalResistanceMOhm > 0 ? String(bat.internalResistanceMOhm) : '85'"
                        class="mini-num"
                      />
                      <span>mΩ</span>
                    </label>
                  </div>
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
                  <button
                    type="button"
                    class="btn-xs accent"
                    data-testid="save-load-test-btn"
                    :disabled="!canSaveLoadTest"
                    @click="saveLoadTest(bat)"
                  >
                    {{ t('pitbox.save_load_test') }}
                  </button>
                </div>
              </motion.div>

              <motion.div
                v-else-if="inspectorMode === 'charge'"
                key="insp-charge"
                class="inspector-body charge-inspector-body"
                v-bind="BLUR_CROSSFADE"
              >
                <div class="form-section-box optional charge-optional-section" data-testid="charge-optional-section">
                  <div class="form-section-head">
                    <div class="section-title-group">
                      <span class="section-badge optional">{{ t('pitbox.optional_section') }}</span>
                      <span class="section-hint">{{ t('pitbox.optional_hint_charge') }}</span>
                    </div>
                  </div>
                  <div class="form-grid-2">
                    <label class="field-mini">
                      <span>{{ t('pitbox.post_charge_v') }}</span>
                      <input
                        v-model="chargeDraft.postChargeVoltageV"
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="14.10"
                        class="pitbox-input"
                        data-testid="charge-post-v-input"
                      />
                    </label>
                    <label class="field-mini">
                      <span>{{ t('pitbox.charged_mah') }}</span>
                      <input
                        v-model="chargeDraft.chargedMah"
                        type="number"
                        step="50"
                        min="0"
                        placeholder="2650"
                        class="pitbox-input"
                        data-testid="charge-mah-input"
                      />
                    </label>
                  </div>
                </div>
                <div class="form-section-box required charge-required-section" data-testid="charge-required-section">
                  <div class="form-section-head">
                    <span class="section-badge required">{{ t('pitbox.required_section') }} *</span>
                  </div>
                  <label class="field-mini">
                    <span>{{ t('pitbox.charge_duration_min') }} *</span>
                    <input
                      v-model="chargeDraft.actualDurationMin"
                      type="number"
                      step="1"
                      min="0"
                      placeholder="45"
                      class="pitbox-input"
                      data-testid="charge-duration-input"
                    />
                  </label>
                </div>
                <div class="form-actions-end charge-actions-end">
                  <button type="button" class="btn-xs" @click="inspectorBatteryId = null">{{ t('common.cancel') }}</button>
                  <button
                    type="button"
                    class="btn-xs accent"
                    data-testid="save-charge-complete-btn"
                    :disabled="!canSaveChargeComplete"
                    @click="saveChargeComplete(bat)"
                  >
                    {{ t('pitbox.confirm_charge_done') }}
                  </button>
                </div>
              </motion.div>

              <motion.div
                v-else
                key="insp-trend"
                class="inspector-body"
                v-bind="BLUR_CROSSFADE"
              >
                <div class="form-section-box required" data-testid="post-match-required-section">
                  <div class="form-section-head">
                    <span class="section-badge required">{{ t('pitbox.required_section') }} *</span>
                  </div>
                  <label class="field-mini">
                    <span>{{ t('pitbox.post_match_v') }} *</span>
                    <input
                      v-model="postMatchDraft.voltageV"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="12.50"
                      class="pitbox-input"
                      data-testid="post-match-v-input"
                    />
                  </label>
                </div>
                <div class="form-section-box optional" data-testid="post-match-optional-section">
                  <div class="form-section-head">
                    <div class="section-title-group">
                      <span class="section-badge optional">{{ t('pitbox.optional_section') }}</span>
                      <span class="section-hint">{{ t('pitbox.optional_hint_post_match') }}</span>
                    </div>
                  </div>
                  <label class="field-mini">
                    <span>{{ t('pitbox.match_badge_opt') }}</span>
                    <input
                      v-model="postMatchDraft.matchKey"
                      type="text"
                      placeholder="Q12"
                      maxlength="24"
                      class="pitbox-input"
                    />
                  </label>
                </div>
                <div class="form-actions-end">
                  <button
                    type="button"
                    class="btn-xs accent"
                    data-testid="save-post-match-btn"
                    :disabled="!canSavePostMatch"
                    @click="savePostMatch(bat)"
                  >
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
              </motion.div>
            </MotionPresence>
          </div>
          </div>
        </MotionCollapse>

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
      </motion.div>
    </div>
    <BatteryOpModeGuideModal
      :open="showOpModeGuide"
      :trigger-el="guideTriggerEl"
      @close="showOpModeGuide = false"
    />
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
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.battery-panel-head-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.btn-guide-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 38px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--g-900);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-guide-head:hover {
  border-color: var(--s-700);
  color: var(--primary);
}

.btn-guide-head .material-icons {
  font-size: 16px;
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
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .btn-add-bat:hover {
    transform: translateY(-1px);
  }
}

.btn-add-bat:active {
  transform: scale(0.97);
}

.fleet-summary-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.filter-chip {
  position: relative;
  overflow: hidden;
  min-block-size: 30px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--g-900);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              background-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.filter-chip.active {
  border-color: var(--primary);
  color: var(--primary);
  background: transparent;
}

.filter-chip.alert.active {
  border-color: var(--status-error-border);
  background: transparent;
  color: var(--status-error-text);
}

.filter-chip-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--s-900);
  pointer-events: none;
  z-index: 0;
}

.filter-chip-active-bg.alert {
  background: var(--status-error-bg);
}

.filter-chip-label {
  position: relative;
  z-index: 1;
}

.filter-chip:active {
  transform: scale(0.96);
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
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              opacity var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .btn-swap-primary:hover {
    transform: translateY(-1px);
  }
}

.btn-swap-primary:active {
  transform: scale(0.97);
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

.form-section-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--g-950);
}

.form-section-box.required {
  border-color: var(--s-700);
}

.form-section-box.optional {
  border-style: dashed;
}

.form-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.section-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.section-badge {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.03em;
}

.section-badge.required {
  background: var(--s-900);
  border: 1px solid var(--s-700);
  color: var(--primary);
}

.section-badge.optional {
  background: var(--g-850);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
}

.section-hint {
  font-size: 11px;
  color: var(--muted-foreground);
}

.btn-guide-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 26px;
  padding: 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-850);
  color: var(--foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-guide-inline:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.btn-guide-inline .material-icons {
  font-size: 14px;
}

.charge-required-section {
  order: 1;
}

.charge-optional-section {
  order: 2;
}

.charge-actions-end {
  order: 3;
}

.btn-xs:disabled {
  opacity: 0.45;
  cursor: not-allowed;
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
  width: 100%;
  block-size: 100%;
  background: var(--status-warning);
  transform-origin: left center;
  transition: transform var(--motion-duration-slow) var(--motion-ease-out);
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
  position: relative;
  padding: 10px;
  border-radius: 8px;
  background: var(--g-950);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inspector-body-stage {
  position: relative;
}

.inspector-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.insp-tab-btn {
  position: relative;
  min-block-size: 32px;
  padding: 4px 6px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-850);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out);
}

.insp-tab-btn.active {
  border-color: var(--primary);
  color: var(--primary);
  background: transparent;
}

.insp-tab-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--s-900);
  pointer-events: none;
  z-index: 0;
}

.insp-tab-label {
  position: relative;
  z-index: 1;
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
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .btn-xs:hover {
    transform: translateY(-1px);
  }
}

.btn-xs:active {
  transform: scale(0.96);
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

.android-hw-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-recessed);
}

.android-hw-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.hw-profile-select {
  min-block-size: 32px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 11px;
}

.android-hw-status {
  font-size: 11px;
  line-height: 1.4;
  color: var(--muted-foreground);
  transition: color 220ms var(--motion-ease-out);
}

.android-hw-status.is-ok {
  color: var(--primary);
}

.android-hw-status.is-warn {
  color: var(--status-warning);
}

.android-hw-status.is-error {
  color: var(--status-error-text);
}
</style>
