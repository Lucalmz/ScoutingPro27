import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import {
  SUPPORTED_CAD_FORMATS,
  type BatteryAsset,
  type BatteryChemistry,
  type BatteryDiagnosticReport,
  type BatteryHealthGrade,
  type BatteryStatus,
  type BatteryTagColor,
  type BatteryTelemetrySample,
  type CadAssetMeta,
  type CadCameraPreset,
  type CadFileFormat,
  type CadJointBinding,
  type CadModelUnit,
  type CadPosePreset,
  type PitBoxLocalConfig,
  type PitBoxPackageFile,
  type PitOpsState
} from '@/types/pitBox'
import type { CadSceneNodeInfo } from '@/utils/cad/cadKinematics'
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  deleteCadAsset,
  getCadAsset,
  saveCadAsset
} from '@/services/cadAssetStorage'
import { getCalibratedClockForEvent } from 'prometheus-sync/clock'
import { getExistingEventCrdt } from 'prometheus-sync/crdt'
import {
  clampPitOpsState,
  readPitBatteriesFromCrdt,
  readPitOpsStateFromCrdt,
  withLocalCrdtWrite,
  writePitBatteryToCrdt,
  writePitOpsStateToCrdt
} from '@/services/scoutingSync'
import { useUserStore } from '@/stores/user'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import {
  calculateLoadTestMetrics,
  clampBatteryFields,
  collectBrokenMatchKeys,
  DEFAULT_CHARGE_TARGET_MINUTES,
  DEFAULT_COOLDOWN_MINUTES,
  detectInRobotConflicts,
  diagnoseBattery,
  evaluateBatteryHealth,
  getBatteryTimerState,
  recommendNextBattery
} from '@/utils/pitbox/batteryEngine'
import {
  buildTeamMatchTimeline,
  computeNextMatchStatus,
  resolveTargetTeamNumber
} from '@/utils/pitbox/nextMatchEngine'
import { sanitizeFileSegment, triggerFileDownload } from '@/utils/offlineSync'
import { androidBridge, isAndroidShell, type UsbInstrumentSample } from '@/utils/androidBridge'
import { buildPitBoxAlarmSpecs } from '@/utils/pitbox/pitAlarmPlanner'
import type { BatteryNfcPayload } from '@/utils/pitbox/batteryNfcCodec'
import { mergeNfcSnapshotIntoBattery, settleUsbCurveSamples } from '@/utils/pitbox/pitBoxHardware'

export const PITBOX_LOCAL_STORAGE_PREFIX = 'sp27_pitbox_local_v1_'
export const PITBOX_BATTERY_LOGS_PREFIX = 'sp27_pitbox_bat_logs_v1_'
const AI_MY_TEAM_STORAGE_KEY = 'sp27_ai_my_team_by_event'

const VALID_UNITS = new Set<CadModelUnit>(['m', 'mm', 'cm', 'in'])
const VALID_FORMATS = new Set<CadFileFormat>(SUPPORTED_CAD_FORMATS)

export function getPitBoxLocalStorageKey(eventId: string): string {
  return `${PITBOX_LOCAL_STORAGE_PREFIX}${eventId}`
}

export function getPitBoxBatteryLogsKey(eventId: string): string {
  return `${PITBOX_BATTERY_LOGS_PREFIX}${eventId}`
}

function loadBatteryLogsFromStorage(eventId: string): Record<string, BatteryTelemetrySample[]> {
  if (!eventId || typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(getPitBoxBatteryLogsKey(eventId))
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function persistBatteryLogsToStorage(eventId: string, logs: Record<string, BatteryTelemetrySample[]>): void {
  if (!eventId || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(getPitBoxBatteryLogsKey(eventId), JSON.stringify(logs))
  } catch {
    // ignore storage quota errors
  }
}

function createDefaultOpsState(eventId: string): PitOpsState {
  return {
    eventId,
    targetTeamNumber: 0,
    delayOffsetMin: 0,
    manualCurrentMatchNum: 0,
    avgMatchIntervalMin: 7,
    manualTargetEpochMs: 0,
    autoPredictEnabled: true,
    updatedBy: '',
    updatedAt: 0
  }
}

function createDefaultLocalConfig(eventId: string): PitBoxLocalConfig {
  return {
    version: 1,
    eventId,
    activeAssetId: null,
    assetMeta: null,
    modelUnit: 'm',
    joints: [],
    presets: [],
    cameraPresets: [],
    robotDisplayName: '',
    updatedAt: 0
  }
}

function readAiMyTeamMap(): Record<string, number | null> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(AI_MY_TEAM_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function loadLocalConfigFromStorage(eventId: string): PitBoxLocalConfig {
  if (!eventId || typeof localStorage === 'undefined') {
    return createDefaultLocalConfig(eventId)
  }
  try {
    const raw = localStorage.getItem(getPitBoxLocalStorageKey(eventId))
    if (!raw) return createDefaultLocalConfig(eventId)
    const parsed = JSON.parse(raw) as Partial<PitBoxLocalConfig>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return createDefaultLocalConfig(eventId)
    }
    return {
      version: 1,
      eventId,
      activeAssetId: typeof parsed.activeAssetId === 'string' && parsed.activeAssetId ? parsed.activeAssetId : null,
      assetMeta: parsed.assetMeta && typeof parsed.assetMeta === 'object' ? parsed.assetMeta : null,
      modelUnit: VALID_UNITS.has(parsed.modelUnit as CadModelUnit) ? (parsed.modelUnit as CadModelUnit) : 'm',
      joints: Array.isArray(parsed.joints) ? parsed.joints : [],
      presets: Array.isArray(parsed.presets) ? parsed.presets : [],
      cameraPresets: Array.isArray(parsed.cameraPresets) ? parsed.cameraPresets : [],
      robotDisplayName: typeof parsed.robotDisplayName === 'string' ? parsed.robotDisplayName : '',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0
    }
  } catch {
    return createDefaultLocalConfig(eventId)
  }
}

function persistLocalConfigToStorage(config: PitBoxLocalConfig): void {
  if (!config.eventId || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(getPitBoxLocalStorageKey(config.eventId), JSON.stringify(config))
  } catch {
    // ignore storage quota errors
  }
}

function defaultJointValuesFromList(joints: CadJointBinding[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (let i = 0; i < joints.length; i++) {
    const j = joints[i]!
    out[j.id] = Number.isFinite(j.defaultValue) ? j.defaultValue : 0
  }
  return out
}

export function detectCadFormatFromName(fileName: string): CadFileFormat | null {
  const lower = (fileName || '').trim().toLowerCase()
  for (const fmt of SUPPORTED_CAD_FORMATS) {
    if (lower.endsWith(`.${fmt}`)) return fmt
  }
  return null
}

function validateJointBinding(raw: unknown): raw is CadJointBinding {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const j = raw as Partial<CadJointBinding>
  if (typeof j.id !== 'string' || !j.id.trim()) return false
  if (typeof j.name !== 'string' || !j.name.trim()) return false
  if (typeof j.nodePath !== 'string' || !j.nodePath.trim()) return false
  if (j.type !== 'hinge' && j.type !== 'slider') return false
  if (j.axis !== 'x' && j.axis !== 'y' && j.axis !== 'z' && j.axis !== 'custom') return false
  if (typeof j.min !== 'number' || !Number.isFinite(j.min)) return false
  if (typeof j.max !== 'number' || !Number.isFinite(j.max)) return false
  if (typeof j.defaultValue !== 'number' || !Number.isFinite(j.defaultValue)) return false
  return true
}

function validatePosePreset(raw: unknown): raw is CadPosePreset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const p = raw as Partial<CadPosePreset>
  if (typeof p.id !== 'string' || !p.id.trim()) return false
  if (typeof p.name !== 'string' || !p.name.trim()) return false
  if (!p.jointValues || typeof p.jointValues !== 'object' || Array.isArray(p.jointValues)) return false
  for (const val of Object.values(p.jointValues)) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return false
  }
  if (typeof p.transitionMs !== 'number' || !Number.isFinite(p.transitionMs) || p.transitionMs < 0) return false
  return true
}

export const usePitBoxStore = defineStore('pitBox', () => {
  const currentEventId = ref('')
  const batteries = ref<BatteryAsset[]>([])
  const batteryLogs = ref<Record<string, BatteryTelemetrySample[]>>({})
  const opsState = ref<PitOpsState>(createDefaultOpsState(''))
  const localConfig = ref<PitBoxLocalConfig>(createDefaultLocalConfig(''))

  // Transient interactive CAD state (not synced via CRDT)
  const loadedAssetData = shallowRef<ArrayBuffer | null>(null)
  const cadLoading = ref(false)
  const cadError = ref<string | null>(null)
  const sceneNodes = shallowRef<CadSceneNodeInfo[]>([])
  const selectedNodePath = ref<string | null>(null)
  const ghostFocusEnabled = ref(false)
  const jointValues = ref<Record<string, number>>({})
  const activePresetId = ref<string | null>(null)
  const explodeAmount = ref(0)
  const isFullscreenDisplay = ref(false)
  const hiddenNodePaths = ref<string[]>([])

  let assetLoadSeq = 0
  let pendingAutoDetectUnit = false
  let alarmSyncTimer: ReturnType<typeof setTimeout> | null = null

  function clearPendingAlarmSync(): void {
    if (alarmSyncTimer !== null) {
      clearTimeout(alarmSyncTimer)
      alarmSyncTimer = null
    }
  }

  function scheduleAndroidAlarmSync(): void {
    if (!isAndroidShell() || !currentEventId.value) return
    clearPendingAlarmSync()
    const targetEventId = currentEventId.value
    alarmSyncTimer = setTimeout(() => {
      alarmSyncTimer = null
      if (!isAndroidShell() || currentEventId.value !== targetEventId) return
      try {
        const recordStore = useRecordStore()
        const scheduleStore = useScheduleStore()
        const nowMs = getClockNow(targetEventId)
        const targetTeam = effectiveTargetTeamNumber.value
        const brokenMatchKeys = collectBrokenMatchKeys(recordStore.activeRecords, targetTeam)
        const specs = buildPitBoxAlarmSpecs({
          eventId: targetEventId,
          nowMs,
          batteries: batteries.value,
          opsState: opsState.value,
          officialMatches: recordStore.officialMatches,
          schedules: scheduleStore.schedules,
          brokenMatchKeys,
          targetTeamNumber: targetTeam
        })
        void androidBridge.alarm.syncSchedule(targetEventId, specs).catch(() => {})
      } catch {
        // Ignore transient store initialization errors
      }
    }, 500)
  }

  const activeBatteries = computed(() =>
    batteries.value
      .filter((b) => !b.isDeleted)
      .slice()
      .sort((a, b) => a.label.localeCompare(b.label))
  )

  const inRobotConflicts = computed(() => detectInRobotConflicts(batteries.value))
  const activeInRobotBattery = computed(() => inRobotConflicts.value.primary)

  const effectiveTargetTeamNumber = computed(() => {
    const aiMap = readAiMyTeamMap()
    return resolveTargetTeamNumber(opsState.value, currentEventId.value, aiMap)
  })

  function getClockNow(eventId = currentEventId.value): number {
    if (!eventId) return Date.now()
    try {
      return getCalibratedClockForEvent(eventId).now()
    } catch {
      return Date.now()
    }
  }

  function getActorName(): string {
    try {
      return useUserStore().username || 'Scout'
    } catch {
      return 'Scout'
    }
  }

  function resetMemoryState(): void {
    clearPendingAlarmSync()
    assetLoadSeq++
    pendingAutoDetectUnit = false
    currentEventId.value = ''
    batteries.value = []
    batteryLogs.value = {}
    opsState.value = createDefaultOpsState('')
    localConfig.value = createDefaultLocalConfig('')
    loadedAssetData.value = null
    cadLoading.value = false
    cadError.value = null
    sceneNodes.value = []
    selectedNodePath.value = null
    ghostFocusEnabled.value = false
    jointValues.value = {}
    activePresetId.value = null
    explodeAmount.value = 0
    isFullscreenDisplay.value = false
    hiddenNodePaths.value = []
  }

  async function ensureCadAssetLoaded(): Promise<void> {
    const cleanId = currentEventId.value.trim()
    const assetId = localConfig.value.activeAssetId
    if (!cleanId || !assetId || loadedAssetData.value) return

    const seq = ++assetLoadSeq
    cadLoading.value = true
    cadError.value = null
    try {
      const stored = await getCadAsset(assetId)
      if (seq !== assetLoadSeq || currentEventId.value !== cleanId) return
      loadedAssetData.value = stored ? stored.data : null
    } catch (err) {
      if (seq !== assetLoadSeq || currentEventId.value !== cleanId) return
      cadError.value = err instanceof Error ? err.message : String(err)
      loadedAssetData.value = null
    } finally {
      if (seq === assetLoadSeq && currentEventId.value === cleanId) {
        cadLoading.value = false
      }
    }
  }

  function releaseCadAssetData(): void {
    assetLoadSeq++
    pendingAutoDetectUnit = false
    loadedAssetData.value = null
    cadLoading.value = false
    cadError.value = null
    sceneNodes.value = []
    selectedNodePath.value = null
    ghostFocusEnabled.value = false
    activePresetId.value = null
    explodeAmount.value = 0
    isFullscreenDisplay.value = false
    hiddenNodePaths.value = []
  }

  async function loadEventState(eventId: string, options?: { loadCadBinary?: boolean }): Promise<void> {
    const cleanId = (eventId || '').trim()
    if (!cleanId) {
      resetMemoryState()
      return
    }
    if (currentEventId.value !== cleanId) {
      resetMemoryState()
      currentEventId.value = cleanId
    }

    const cfg = loadLocalConfigFromStorage(cleanId)
    localConfig.value = cfg
    batteryLogs.value = loadBatteryLogsFromStorage(cleanId)
    jointValues.value = defaultJointValuesFromList(cfg.joints)
    opsState.value = createDefaultOpsState(cleanId)

    syncFromCrdt(cleanId)

    const shouldLoadBinary = options?.loadCadBinary !== false
    pendingAutoDetectUnit = false
    if (shouldLoadBinary && cfg.activeAssetId) {
      await ensureCadAssetLoaded()
    } else {
      assetLoadSeq++
      loadedAssetData.value = null
      cadLoading.value = false
    }
  }

  function syncFromCrdt(eventId: string): void {
    const cleanId = (eventId || '').trim()
    if (!cleanId) return
    if (!currentEventId.value) {
      currentEventId.value = cleanId
    }
    if (currentEventId.value !== cleanId) return

    const handle = getExistingEventCrdt(cleanId)
    if (!handle) return

    batteries.value = readPitBatteriesFromCrdt(handle.store, cleanId)
    const crdtOps = readPitOpsStateFromCrdt(handle.store, cleanId)
    opsState.value = crdtOps ?? createDefaultOpsState(cleanId)
    scheduleAndroidAlarmSync()
  }

  function clearLocalCacheForEvent(eventId: string): void {
    const cleanId = (eventId || '').trim()
    if (!cleanId) return
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(getPitBoxLocalStorageKey(cleanId))
        localStorage.removeItem(getPitBoxBatteryLogsKey(cleanId))
      } catch {
        // ignore
      }
    }
    if (currentEventId.value === cleanId) {
      resetMemoryState()
    }
  }

  /** Migrates PitBox store event scope when a placeholder event ID upgrades to the authoritative UUID. */
  function migrateEventId(oldId: string, newId: string): void {
    const cleanOld = (oldId || '').trim()
    const cleanNew = (newId || '').trim()
    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return

    if (currentEventId.value === cleanOld || !currentEventId.value) {
      currentEventId.value = cleanNew
    }

    batteries.value = batteries.value.map((b) =>
      b.eventId === cleanOld ? { ...b, eventId: cleanNew } : b
    )

    if (opsState.value.eventId === cleanOld || !opsState.value.eventId) {
      opsState.value = { ...opsState.value, eventId: cleanNew }
    }

    if (localConfig.value.eventId === cleanOld || !localConfig.value.eventId) {
      const nextMeta = localConfig.value.assetMeta && localConfig.value.assetMeta.eventId === cleanOld
        ? { ...localConfig.value.assetMeta, eventId: cleanNew }
        : localConfig.value.assetMeta
      const existingNewRaw = typeof localStorage !== 'undefined'
        ? localStorage.getItem(getPitBoxLocalStorageKey(cleanNew))
        : null
      if (existingNewRaw) {
        localConfig.value = loadLocalConfigFromStorage(cleanNew)
      } else {
        localConfig.value = {
          ...localConfig.value,
          eventId: cleanNew,
          assetMeta: nextMeta
        }
        persistLocalConfigToStorage(localConfig.value)
      }
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem(getPitBoxLocalStorageKey(cleanOld))
        } catch {
          // ignore
        }
      }
    }

    if (typeof localStorage !== 'undefined') {
      try {
        const oldLogsKey = getPitBoxBatteryLogsKey(cleanOld)
        const newLogsKey = getPitBoxBatteryLogsKey(cleanNew)
        const oldLogsRaw = localStorage.getItem(oldLogsKey)
        if (oldLogsRaw && !localStorage.getItem(newLogsKey)) {
          localStorage.setItem(newLogsKey, oldLogsRaw)
        }
        if (currentEventId.value === cleanNew) {
          batteryLogs.value = loadBatteryLogsFromStorage(cleanNew)
        }
        localStorage.removeItem(oldLogsKey)
      } catch {
        // ignore
      }
    }

    syncFromCrdt(cleanNew)
  }

  // ============================================================
  // Battery Inventory Actions (CRDT-Synced)
  // ============================================================

  function writeBatteriesAndSyncLocal(nextList: BatteryAsset[], dirtyIds: string[]): void {
    const cleanId = currentEventId.value
    if (!cleanId) return
    const handle = getExistingEventCrdt(cleanId)
    if (handle) {
      withLocalCrdtWrite(cleanId, () => {
        handle.store.transaction(() => {
          for (const id of dirtyIds) {
            const target = nextList.find((b) => b.id === id)
            if (target) {
              writePitBatteryToCrdt(handle.store, target)
            }
          }
        })
      })
      batteries.value = readPitBatteriesFromCrdt(handle.store, cleanId)
    } else {
      batteries.value = nextList
    }
    scheduleAndroidAlarmSync()
  }

  function appendBatteryTelemetrySample(battery: BatteryAsset, sample: Omit<BatteryTelemetrySample, 'falseChargeScore' | 'verdict'>): void {
    const cleanId = currentEventId.value
    if (!cleanId) return
    const diag = diagnoseBattery(battery, sample.ts)
    const entry: BatteryTelemetrySample = {
      ...sample,
      falseChargeScore: diag.falseChargeRiskScore,
      verdict: diag.verdict
    }
    const existing = batteryLogs.value[battery.id] ?? []
    const next = [...existing, entry].slice(-24)
    batteryLogs.value = {
      ...batteryLogs.value,
      [battery.id]: next
    }
    persistBatteryLogsToStorage(cleanId, batteryLogs.value)
  }

  function getBatteryHistory(batteryId: string): BatteryTelemetrySample[] {
    return batteryLogs.value[batteryId] ?? []
  }

  function addBattery(input: {
    label: string
    tagColor?: BatteryTagColor
    status?: BatteryStatus
    chemistry?: BatteryChemistry
    voltageV?: number
    internalResistanceMOhm?: number
    cooldownMinutes?: number
    chargeTargetMinutes?: number
    notes?: string
  }): BatteryAsset | null {
    const cleanId = currentEventId.value
    if (!cleanId) return null

    const nowMs = getClockNow(cleanId)
    const id = `bat_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const initialIr = input.internalResistanceMOhm ?? -1
    const base = clampBatteryFields({
      id,
      eventId: cleanId,
      label: input.label,
      tagColor: input.tagColor ?? 'green',
      status: input.status ?? 'READY',
      chemistry: input.chemistry ?? 'NIMH_12V',
      voltageV: input.voltageV ?? -1,
      internalResistanceMOhm: initialIr,
      baselineIrMOhm: initialIr > 0 ? initialIr : -1,
      lastMeasuredAt: (input.voltageV && input.voltageV > 0) || initialIr > 0 ? nowMs : 0,
      cycleCount: 0,
      lastMatchKey: '',
      statusChangedAt: nowMs,
      cooldownMinutes: input.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES,
      chargeTargetMinutes: input.chargeTargetMinutes ?? DEFAULT_CHARGE_TARGET_MINUTES,
      healthGrade: 'A',
      notes: input.notes ?? '',
      updatedBy: getActorName(),
      isDeleted: false
    })
    base.healthGrade = evaluateBatteryHealth(base, undefined, nowMs)

    const nextList = [...batteries.value, base]
    writeBatteriesAndSyncLocal(nextList, [base.id])
    return base
  }

  function updateBattery(
    batteryId: string,
    patch: Partial<Omit<BatteryAsset, 'id' | 'eventId'>>
  ): BatteryAsset | null {
    const cleanId = currentEventId.value
    if (!cleanId) return null
    const idx = batteries.value.findIndex((b) => b.id === batteryId)
    if (idx < 0) return null

    const existing = batteries.value[idx]!
    const nowMs = getClockNow(cleanId)
    const statusChanged = patch.status !== undefined && patch.status !== existing.status

    const updated = clampBatteryFields({
      ...existing,
      ...patch,
      id: existing.id,
      eventId: cleanId,
      statusChangedAt: patch.statusChangedAt ?? (statusChanged ? nowMs : existing.statusChangedAt),
      updatedBy: patch.updatedBy ?? getActorName()
    })
    if (patch.healthGrade === undefined) {
      updated.healthGrade = evaluateBatteryHealth(updated, undefined, nowMs)
    }

    const nextList = batteries.value.slice()
    nextList[idx] = updated
    writeBatteriesAndSyncLocal(nextList, [updated.id])
    return updated
  }

  function transitionBatteryStatus(
    batteryId: string,
    nextStatus: BatteryStatus,
    extras?: {
      voltageV?: number
      internalResistanceMOhm?: number
      lastMatchKey?: string
      healthGrade?: BatteryHealthGrade
    }
  ): BatteryAsset | null {
    const existing = batteries.value.find((b) => b.id === batteryId)
    const nowMs = getClockNow()
    let skippedCooldown = existing?.skippedCooldown ?? false
    if (nextStatus === 'CHARGING' && existing) {
      const timer = getBatteryTimerState(existing, nowMs)
      skippedCooldown = existing.status === 'COOLDOWN' && !timer.isComplete
    } else if (nextStatus === 'COOLDOWN' || nextStatus === 'IN_ROBOT') {
      skippedCooldown = false
    }
    return updateBattery(batteryId, {
      status: nextStatus,
      skippedCooldown,
      ...(extras ?? {}),
      statusChangedAt: nowMs
    })
  }

  function recordLoadTest(
    batteryId: string,
    input: {
      ocvV: number
      loadedV?: number
      loadResistanceOhm?: number
      loadCurrentA?: number
      directIrMOhm?: number
      notes?: string
    }
  ): BatteryDiagnosticReport | null {
    const existing = batteries.value.find((b) => b.id === batteryId)
    if (!existing) return null
    const nowMs = getClockNow()

    const hasLoaded = typeof input.loadedV === 'number' && Number.isFinite(input.loadedV) && input.loadedV > 0
    const calc = hasLoaded
      ? calculateLoadTestMetrics({
          ocvV: input.ocvV,
          loadedV: input.loadedV!,
          loadResistanceOhm: input.loadResistanceOhm,
          loadCurrentA: input.loadCurrentA
        })
      : null

    const nextIr =
      typeof input.directIrMOhm === 'number' && Number.isFinite(input.directIrMOhm) && input.directIrMOhm > 0
        ? input.directIrMOhm
        : calc
          ? calc.irMOhm
          : existing.internalResistanceMOhm

    const nextBaselineIr =
      existing.baselineIrMOhm > 0 ? existing.baselineIrMOhm : nextIr > 0 ? nextIr : -1

    const updated = updateBattery(batteryId, {
      voltageV: input.ocvV > 0 ? input.ocvV : existing.voltageV,
      loadedVoltageV: hasLoaded ? input.loadedV! : -1,
      loadTestCurrentA: calc ? calc.loadCurrentA : input.loadCurrentA && input.loadCurrentA > 0 ? input.loadCurrentA : -1,
      internalResistanceMOhm: nextIr,
      baselineIrMOhm: nextBaselineIr,
      lastMeasuredAt: nowMs,
      ...(input.notes !== undefined ? { notes: input.notes } : {})
    })
    if (!updated) return null

    appendBatteryTelemetrySample(updated, {
      ts: nowMs,
      kind: hasLoaded || nextIr > 0 ? 'LOAD_TEST' : 'OCV',
      voltageV: updated.voltageV,
      loadedVoltageV: updated.loadedVoltageV > 0 ? updated.loadedVoltageV : undefined,
      loadCurrentA: updated.loadTestCurrentA > 0 ? updated.loadTestCurrentA : undefined,
      irMOhm: nextIr > 0 ? nextIr : undefined
    })

    return diagnoseBattery(updated, nowMs)
  }

  function completeCharging(
    batteryId: string,
    input?: {
      postChargeVoltageV?: number
      chargedMah?: number
      actualDurationMin?: number
    }
  ): BatteryDiagnosticReport | null {
    const existing = batteries.value.find((b) => b.id === batteryId)
    if (!existing) return null
    const nowMs = getClockNow()

    const elapsedMin =
      existing.status === 'CHARGING' && existing.statusChangedAt > 0 && nowMs >= existing.statusChangedAt
        ? Math.max(1, Math.round((nowMs - existing.statusChangedAt) / 60_000))
        : -1
    const durationMin =
      typeof input?.actualDurationMin === 'number' && Number.isFinite(input.actualDurationMin) && input.actualDurationMin >= 0
        ? Math.round(input.actualDurationMin)
        : elapsedMin

    const postV =
      typeof input?.postChargeVoltageV === 'number' && Number.isFinite(input.postChargeVoltageV) && input.postChargeVoltageV > 0
        ? input.postChargeVoltageV
        : -1
    const mah =
      typeof input?.chargedMah === 'number' && Number.isFinite(input.chargedMah) && input.chargedMah >= 0
        ? Math.round(input.chargedMah)
        : -1

    const updated = updateBattery(batteryId, {
      status: 'READY',
      statusChangedAt: nowMs,
      chargedAt: nowMs,
      postChargeVoltageV: postV,
      voltageV: postV > 0 ? postV : existing.voltageV,
      lastChargeDurationMin: durationMin,
      lastChargedMah: mah,
      lastMeasuredAt: postV > 0 ? nowMs : existing.lastMeasuredAt
    })
    if (!updated) return null

    appendBatteryTelemetrySample(updated, {
      ts: nowMs,
      kind: 'CHARGE_DONE',
      voltageV: updated.voltageV,
      chargedMah: mah >= 0 ? mah : undefined,
      chargeDurationMin: durationMin >= 0 ? durationMin : undefined
    })

    return diagnoseBattery(updated, nowMs)
  }

  function recordPostMatchCheck(
    batteryId: string,
    postMatchVoltageV: number,
    matchKey = ''
  ): BatteryDiagnosticReport | null {
    const existing = batteries.value.find((b) => b.id === batteryId)
    if (!existing) return null
    const nowMs = getClockNow()
    const updated = updateBattery(batteryId, {
      postMatchVoltageV,
      voltageV: postMatchVoltageV > 0 ? postMatchVoltageV : existing.voltageV,
      lastMatchKey: matchKey || existing.lastMatchKey,
      lastMeasuredAt: nowMs
    })
    if (!updated) return null

    appendBatteryTelemetrySample(updated, {
      ts: nowMs,
      kind: 'POST_MATCH',
      voltageV: postMatchVoltageV,
      matchKey: updated.lastMatchKey || undefined
    })
    return diagnoseBattery(updated, nowMs)
  }

  function deleteBattery(batteryId: string): boolean {
    const res = updateBattery(batteryId, { isDeleted: true })
    return res !== null
  }

  function swapBatteryToRobot(nextBatteryId: string, upcomingMatchKey = '', finishedMatchKey = ''): boolean {
    const cleanId = currentEventId.value
    if (!cleanId) return false
    const targetIdx = batteries.value.findIndex((b) => b.id === nextBatteryId && !b.isDeleted)
    if (targetIdx < 0) return false

    const nowMs = getClockNow(cleanId)
    const actor = getActorName()
    const dirtyIds: string[] = []
    const nextList = batteries.value.map((b) => {
      if (!b.isDeleted && b.status === 'IN_ROBOT' && b.id !== nextBatteryId) {
        dirtyIds.push(b.id)
        return clampBatteryFields({
          ...b,
          status: 'COOLDOWN',
          cycleCount: b.cycleCount + 1,
          lastMatchKey: finishedMatchKey || b.lastMatchKey,
          statusChangedAt: nowMs,
          updatedBy: actor
        })
      }
      if (b.id === nextBatteryId) {
        dirtyIds.push(b.id)
        return clampBatteryFields({
          ...b,
          status: 'IN_ROBOT',
          lastMatchKey: upcomingMatchKey,
          statusChangedAt: nowMs,
          updatedBy: actor
        })
      }
      return b
    })

    writeBatteriesAndSyncLocal(nextList, dirtyIds)
    return true
  }

  function resolveInRobotConflict(keepBatteryId: string): boolean {
    const cleanId = currentEventId.value
    if (!cleanId) return false
    const nowMs = getClockNow(cleanId)
    const actor = getActorName()
    const dirtyIds: string[] = []
    const nextList = batteries.value.map((b) => {
      if (!b.isDeleted && b.status === 'IN_ROBOT' && b.id !== keepBatteryId) {
        dirtyIds.push(b.id)
        return clampBatteryFields({
          ...b,
          status: 'READY',
          statusChangedAt: nowMs,
          updatedBy: actor
        })
      }
      return b
    })
    if (dirtyIds.length === 0) return false
    writeBatteriesAndSyncLocal(nextList, dirtyIds)
    return true
  }

  // ============================================================
  // Match Ops & Delay Offset Actions (CRDT-Synced)
  // ============================================================

  function updateOpsState(patch: Partial<Omit<PitOpsState, 'eventId'>>): PitOpsState | null {
    const cleanId = currentEventId.value
    if (!cleanId) return null
    const nowMs = getClockNow(cleanId)
    const next = clampPitOpsState({
      ...opsState.value,
      ...patch,
      eventId: cleanId,
      updatedBy: patch.updatedBy ?? getActorName(),
      updatedAt: patch.updatedAt ?? nowMs
    })

    const handle = getExistingEventCrdt(cleanId)
    if (handle) {
      withLocalCrdtWrite(cleanId, () => {
        writePitOpsStateToCrdt(handle.store, next)
      })
      opsState.value = readPitOpsStateFromCrdt(handle.store, cleanId) ?? next
    } else {
      opsState.value = next
    }
    scheduleAndroidAlarmSync()
    return opsState.value
  }

  function adjustDelayOffset(deltaMin: number): PitOpsState | null {
    return updateOpsState({
      delayOffsetMin: opsState.value.delayOffsetMin + deltaMin
    })
  }

  function setManualCountdownMinutes(minutes: number): PitOpsState | null {
    const cleanId = currentEventId.value
    if (!cleanId) return null
    const safeMin = Math.max(0, Math.min(240, minutes))
    const nowMs = getClockNow(cleanId)
    return updateOpsState({
      manualTargetEpochMs: nowMs + Math.round(safeMin * 60_000)
    })
  }

  function clearManualCountdown(): PitOpsState | null {
    return updateOpsState({ manualTargetEpochMs: 0 })
  }

  function getMatchAndBatterySnapshot(nowMs = getClockNow()) {
    const recordStore = useRecordStore()
    const scheduleStore = useScheduleStore()
    const targetTeam = effectiveTargetTeamNumber.value
    const brokenKeys = collectBrokenMatchKeys(recordStore.activeRecords, targetTeam)
    const timeline = buildTeamMatchTimeline(
      targetTeam,
      recordStore.officialMatches,
      scheduleStore.schedules
    )
    const countdown = computeNextMatchStatus({
      nowMs,
      timeline,
      opsState: opsState.value,
      activeInRobotBattery: activeInRobotBattery.value,
      brokenMatchKeys: brokenKeys,
      allEventOfficialMatches: recordStore.officialMatches,
      allEventSchedules: scheduleStore.schedules
    })
    const recommendation = recommendNextBattery(batteries.value, nowMs, brokenKeys)
    return {
      targetTeamNumber: targetTeam,
      brokenKeys,
      timeline,
      countdown,
      recommendation
    }
  }

  // ============================================================
  // Local CAD Assets & Kinematics Actions (IndexedDB + localStorage ONLY)
  // ============================================================

  function commitLocalConfig(mutated: PitBoxLocalConfig): void {
    const next: PitBoxLocalConfig = {
      ...mutated,
      version: 1,
      eventId: currentEventId.value,
      updatedAt: Date.now()
    }
    localConfig.value = next
    persistLocalConfigToStorage(next)
  }

  async function importCadFile(fileName: string, buffer: ArrayBuffer): Promise<CadAssetMeta | null> {
    const cleanId = currentEventId.value
    if (!cleanId) return null
    const format = detectCadFormatFromName(fileName)
    if (!format) {
      throw new Error(
        `Unsupported CAD format. Please import ${SUPPORTED_CAD_FORMATS.map((f) => `.${f}`).join(', ')}`
      )
    }

    cadLoading.value = true
    cadError.value = null
    try {
      const prevAssetId = localConfig.value.activeAssetId
      const stored = await saveCadAsset({
        eventId: cleanId,
        fileName,
        format,
        data: buffer
      })
      if (prevAssetId && prevAssetId !== stored.id) {
        await deleteCadAsset(prevAssetId)
      }

      const meta: CadAssetMeta = {
        id: stored.id,
        eventId: cleanId,
        fileName: stored.fileName,
        format: stored.format,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        triangleCount: 0,
        nodeCount: 0,
        unit: localConfig.value.modelUnit,
        uploadedAt: stored.uploadedAt,
        thumbnailDataUrl: stored.thumbnailDataUrl
      }

      pendingAutoDetectUnit = true
      loadedAssetData.value = stored.data
      selectedNodePath.value = null
      ghostFocusEnabled.value = false
      explodeAmount.value = 0
      hiddenNodePaths.value = []
      commitLocalConfig({
        ...localConfig.value,
        activeAssetId: stored.id,
        assetMeta: meta
      })
      return meta
    } catch (err) {
      pendingAutoDetectUnit = false
      cadError.value = err instanceof Error ? err.message : String(err)
      throw err
    } finally {
      cadLoading.value = false
    }
  }

  function applyDetectedModelUnitIfPending(unit: CadModelUnit | null): void {
    if (!pendingAutoDetectUnit) return
    pendingAutoDetectUnit = false
    if (unit && VALID_UNITS.has(unit) && unit !== localConfig.value.modelUnit) {
      const nextMeta = localConfig.value.assetMeta
        ? { ...localConfig.value.assetMeta, unit }
        : null
      commitLocalConfig({
        ...localConfig.value,
        modelUnit: unit,
        assetMeta: nextMeta
      })
    }
  }

  function updateAssetSceneStats(stats: {
    triangleCount: number
    nodeCount: number
    boundingBoxMm?: [number, number, number]
    nodes?: CadSceneNodeInfo[]
    thumbnailDataUrl?: string
  }): void {
    if (stats.nodes) {
      sceneNodes.value = stats.nodes
    }
    if (!localConfig.value.assetMeta) return
    const nextMeta: CadAssetMeta = {
      ...localConfig.value.assetMeta,
      triangleCount: stats.triangleCount,
      nodeCount: stats.nodeCount,
      unit: localConfig.value.modelUnit,
      boundingBoxMm: stats.boundingBoxMm ?? localConfig.value.assetMeta.boundingBoxMm,
      thumbnailDataUrl: stats.thumbnailDataUrl ?? localConfig.value.assetMeta.thumbnailDataUrl
    }
    commitLocalConfig({
      ...localConfig.value,
      assetMeta: nextMeta
    })
  }

  async function removeCadAsset(): Promise<void> {
    const assetId = localConfig.value.activeAssetId
    pendingAutoDetectUnit = false
    cadError.value = null
    loadedAssetData.value = null
    sceneNodes.value = []
    selectedNodePath.value = null
    ghostFocusEnabled.value = false
    explodeAmount.value = 0
    hiddenNodePaths.value = []
    commitLocalConfig({
      ...localConfig.value,
      activeAssetId: null,
      assetMeta: null
    })
    if (assetId) {
      await deleteCadAsset(assetId)
    }
  }

  function setModelUnit(unit: CadModelUnit): void {
    if (!VALID_UNITS.has(unit)) return
    pendingAutoDetectUnit = false
    const nextMeta = localConfig.value.assetMeta
      ? { ...localConfig.value.assetMeta, unit }
      : null
    commitLocalConfig({
      ...localConfig.value,
      modelUnit: unit,
      assetMeta: nextMeta
    })
  }

  function setRobotDisplayName(name: string): void {
    commitLocalConfig({
      ...localConfig.value,
      robotDisplayName: name.trim().slice(0, 48)
    })
  }

  function upsertJoint(joint: CadJointBinding): void {
    const idx = localConfig.value.joints.findIndex((j) => j.id === joint.id)
    const nextJoints = localConfig.value.joints.slice()
    if (idx >= 0) {
      nextJoints[idx] = { ...joint }
    } else {
      nextJoints.push({ ...joint })
    }
    jointValues.value = {
      ...jointValues.value,
      [joint.id]: jointValues.value[joint.id] ?? joint.defaultValue
    }
    commitLocalConfig({
      ...localConfig.value,
      joints: nextJoints
    })
  }

  function removeJoint(jointId: string): void {
    const nextJoints = localConfig.value.joints.filter((j) => j.id !== jointId)
    const nextVals = { ...jointValues.value }
    delete nextVals[jointId]
    jointValues.value = nextVals
    const nextPresets = localConfig.value.presets.map((p) => {
      const copy = { ...p.jointValues }
      delete copy[jointId]
      return { ...p, jointValues: copy }
    })
    commitLocalConfig({
      ...localConfig.value,
      joints: nextJoints,
      presets: nextPresets
    })
  }

  function setJointValue(jointId: string, value: number): void {
    activePresetId.value = null
    jointValues.value = {
      ...jointValues.value,
      [jointId]: value
    }
  }

  function resetAllJoints(): void {
    activePresetId.value = null
    jointValues.value = defaultJointValuesFromList(localConfig.value.joints)
  }

  function upsertPosePreset(preset: CadPosePreset): void {
    const idx = localConfig.value.presets.findIndex((p) => p.id === preset.id)
    const nextPresets = localConfig.value.presets.slice()
    if (idx >= 0) {
      nextPresets[idx] = { ...preset, jointValues: { ...preset.jointValues } }
    } else {
      nextPresets.push({ ...preset, jointValues: { ...preset.jointValues } })
    }
    commitLocalConfig({
      ...localConfig.value,
      presets: nextPresets
    })
  }

  function removePosePreset(presetId: string): void {
    if (activePresetId.value === presetId) {
      activePresetId.value = null
    }
    commitLocalConfig({
      ...localConfig.value,
      presets: localConfig.value.presets.filter((p) => p.id !== presetId)
    })
  }

  function setCameraPresets(presets: CadCameraPreset[]): void {
    commitLocalConfig({
      ...localConfig.value,
      cameraPresets: presets
    })
  }

  function toggleNodeVisibility(nodePath: string): void {
    const set = new Set(hiddenNodePaths.value)
    if (set.has(nodePath)) {
      set.delete(nodePath)
    } else {
      set.add(nodePath)
    }
    hiddenNodePaths.value = Array.from(set)
  }

  // ============================================================
  // .pitbox.json Single-File Export & Import
  // ============================================================

  async function buildPitBoxPackage(options?: {
    includeModelBytes?: boolean
    eventName?: string
  }): Promise<PitBoxPackageFile> {
    const includeModel = options?.includeModelBytes !== false
    let embeddedModelBase64: string | null = null
    if (includeModel && localConfig.value.activeAssetId) {
      const data = loadedAssetData.value ?? (await getCadAsset(localConfig.value.activeAssetId))?.data ?? null
      if (data && data.byteLength > 0) {
        embeddedModelBase64 = arrayBufferToBase64(data)
      }
    }

    return {
      format: 'SCOUTING_PRO_27_PITBOX',
      version: 1,
      exportedAt: new Date().toISOString(),
      eventMeta: {
        eventId: currentEventId.value || undefined,
        eventName: options?.eventName,
        teamNumber: effectiveTargetTeamNumber.value
      },
      robotDisplayName: localConfig.value.robotDisplayName || undefined,
      modelUnit: localConfig.value.modelUnit,
      assetMeta: localConfig.value.assetMeta ? { ...localConfig.value.assetMeta } : null,
      embeddedModelBase64,
      joints: localConfig.value.joints.map((j) => ({ ...j })),
      presets: localConfig.value.presets.map((p) => ({ ...p, jointValues: { ...p.jointValues } })),
      cameraPresets: localConfig.value.cameraPresets.map((c) => ({ ...c }))
    }
  }

  async function exportPitBoxPackage(options?: {
    includeModelBytes?: boolean
    eventName?: string
  }): Promise<string> {
    const pkg = await buildPitBoxPackage(options)
    const teamSeg = effectiveTargetTeamNumber.value ? `Team${effectiveTargetTeamNumber.value}` : 'Robot'
    const nameSeg = sanitizeFileSegment(localConfig.value.robotDisplayName || options?.eventName || 'PitHub')
    const filename = `${nameSeg}_${teamSeg}.pitbox.json`
    const json = JSON.stringify(pkg, null, 2)
    if (typeof document !== 'undefined') {
      triggerFileDownload(filename, json, 'application/json')
    }
    return json
  }

  async function importPitBoxPackage(jsonText: string): Promise<PitBoxPackageFile> {
    const cleanId = currentEventId.value
    if (!cleanId) {
      throw new Error('No active event selected')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(jsonText)
    } catch {
      throw new Error('Invalid .pitbox.json file: malformed JSON')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid .pitbox.json file: root must be an object')
    }
    const pkg = parsed as Partial<PitBoxPackageFile>
    if (pkg.format !== 'SCOUTING_PRO_27_PITBOX' || pkg.version !== 1) {
      throw new Error('Unsupported .pitbox.json format or version')
    }
    if (!VALID_UNITS.has(pkg.modelUnit as CadModelUnit)) {
      throw new Error('Invalid modelUnit in .pitbox.json')
    }
    if (!Array.isArray(pkg.joints) || !pkg.joints.every(validateJointBinding)) {
      throw new Error('Invalid joints schema in .pitbox.json')
    }
    if (!Array.isArray(pkg.presets) || !pkg.presets.every(validatePosePreset)) {
      throw new Error('Invalid presets schema in .pitbox.json')
    }

    let nextAssetId: string | null = localConfig.value.activeAssetId
    let nextAssetMeta: CadAssetMeta | null = pkg.assetMeta ?? null

    if (typeof pkg.embeddedModelBase64 === 'string' && pkg.embeddedModelBase64.trim()) {
      const fmt = pkg.assetMeta?.format
      if (!fmt || !VALID_FORMATS.has(fmt)) {
        throw new Error('Invalid embedded assetMeta.format in .pitbox.json')
      }
      const buffer = base64ToArrayBuffer(pkg.embeddedModelBase64)
      const stored = await saveCadAsset({
        eventId: cleanId,
        fileName: pkg.assetMeta?.fileName || `robot.${fmt}`,
        format: fmt,
        data: buffer,
        thumbnailDataUrl: pkg.assetMeta?.thumbnailDataUrl
      })
      nextAssetId = stored.id
      nextAssetMeta = {
        ...(pkg.assetMeta ?? {
          id: stored.id,
          eventId: cleanId,
          fileName: stored.fileName,
          format: fmt,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          triangleCount: 0,
          nodeCount: 0,
          unit: pkg.modelUnit as CadModelUnit,
          uploadedAt: stored.uploadedAt
        }),
        id: stored.id,
        eventId: cleanId,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
        unit: pkg.modelUnit as CadModelUnit
      }
      loadedAssetData.value = stored.data
    } else if (nextAssetMeta === null) {
      nextAssetId = null
      loadedAssetData.value = null
    } else {
      nextAssetMeta = {
        ...nextAssetMeta,
        eventId: cleanId,
        id: nextAssetId || nextAssetMeta.id
      }
    }

    const joints = pkg.joints.map((j) => ({ ...j }))
    const presets = pkg.presets.map((p) => ({ ...p, jointValues: { ...p.jointValues } }))
    const cameraPresets = Array.isArray(pkg.cameraPresets) ? pkg.cameraPresets : []

    jointValues.value = defaultJointValuesFromList(joints)
    activePresetId.value = null
    explodeAmount.value = 0
    selectedNodePath.value = null
    ghostFocusEnabled.value = false
    pendingAutoDetectUnit = false

    commitLocalConfig({
      version: 1,
      eventId: cleanId,
      activeAssetId: nextAssetId,
      assetMeta: nextAssetMeta,
      modelUnit: pkg.modelUnit as CadModelUnit,
      joints,
      presets,
      cameraPresets,
      robotDisplayName: typeof pkg.robotDisplayName === 'string' ? pkg.robotDisplayName : '',
      updatedAt: Date.now()
    })

    return pkg as PitBoxPackageFile
  }

  function applyNfcTagSnapshot(tag: BatteryNfcPayload): BatteryAsset | null {
    const cleanId = currentEventId.value
    if (!cleanId) return null
    const nowMs = getClockNow(cleanId)
    const existing =
      batteries.value.find((b) => b.id === tag.batteryId && !b.isDeleted) ??
      batteries.value.find((b) => tag.label && b.label === tag.label && !b.isDeleted) ??
      null

    const { battery, tagNewer, shouldAppendLog } = mergeNfcSnapshotIntoBattery(
      existing,
      tag,
      cleanId,
      nowMs
    )
    battery.updatedBy = getActorName()
    battery.healthGrade = evaluateBatteryHealth(battery, undefined, nowMs)

    const nextList = existing
      ? batteries.value.map((b) => (b.id === existing.id ? battery : b))
      : [...batteries.value, battery]

    writeBatteriesAndSyncLocal(nextList, [battery.id])

    if (shouldAppendLog && (battery.voltageV > 0 || battery.internalResistanceMOhm > 0)) {
      const existingLogs = batteryLogs.value[battery.id] ?? []
      const ts = Math.max(tag.updatedAtSec * 1000, nowMs)
      // Idempotently skip duplicate log entries from repeated NFC taps within 2 seconds.
      const duplicate = existingLogs.some((entry) => Math.abs(entry.ts - ts) <= 2000)
      if (!duplicate) {
        appendBatteryTelemetrySample(battery, {
          ts,
          kind: battery.internalResistanceMOhm > 0 ? 'LOAD_TEST' : 'OCV',
          voltageV: battery.voltageV,
          irMOhm: battery.internalResistanceMOhm > 0 ? battery.internalResistanceMOhm : undefined
        })
      }
    }
    return tagNewer || !existing || battery.cycleCount > existing.cycleCount ? battery : existing
  }

  function applyUsbLoadCurve(
    batteryId: string,
    samples: readonly UsbInstrumentSample[]
  ): BatteryDiagnosticReport | null {
    const existing = batteries.value.find((b) => b.id === batteryId && !b.isDeleted)
    if (!existing) return null
    const settled = settleUsbCurveSamples(samples, existing.chemistry)
    if (!settled) return null
    return recordLoadTest(batteryId, {
      ocvV: settled.ocvV,
      loadedV: settled.loadedV,
      loadCurrentA: settled.loadCurrentA,
      directIrMOhm: settled.directIrMOhm
    })
  }

  return {
    currentEventId,
    batteries,
    batteryLogs,
    activeBatteries,
    inRobotConflicts,
    activeInRobotBattery,
    opsState,
    effectiveTargetTeamNumber,
    localConfig,
    loadedAssetData,
    cadLoading,
    cadError,
    sceneNodes,
    selectedNodePath,
    ghostFocusEnabled,
    jointValues,
    activePresetId,
    explodeAmount,
    isFullscreenDisplay,
    hiddenNodePaths,
    loadEventState,
    ensureCadAssetLoaded,
    releaseCadAssetData,
    resetMemoryState,
    syncFromCrdt,
    migrateEventId,
    clearLocalCacheForEvent,
    getBatteryHistory,
    addBattery,
    updateBattery,
    transitionBatteryStatus,
    recordLoadTest,
    completeCharging,
    recordPostMatchCheck,
    applyNfcTagSnapshot,
    applyUsbLoadCurve,
    deleteBattery,
    swapBatteryToRobot,
    resolveInRobotConflict,
    updateOpsState,
    adjustDelayOffset,
    setManualCountdownMinutes,
    clearManualCountdown,
    getMatchAndBatterySnapshot,
    importCadFile,
    applyDetectedModelUnitIfPending,
    updateAssetSceneStats,
    removeCadAsset,
    setModelUnit,
    setRobotDisplayName,
    upsertJoint,
    removeJoint,
    setJointValue,
    resetAllJoints,
    upsertPosePreset,
    removePosePreset,
    setCameraPresets,
    toggleNodeVisibility,
    buildPitBoxPackage,
    exportPitBoxPackage,
    importPitBoxPackage
  }
})
