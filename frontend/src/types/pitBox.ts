// ============================================================
// Pit Hub (3D CAD Interactive Stage, Battery Manager & Match Countdown)
// ============================================================

export const SUPPORTED_CAD_FORMATS = ['glb', 'gltf', 'fbx', '3mf', 'stl', 'obj'] as const
export type CadFileFormat = (typeof SUPPORTED_CAD_FORMATS)[number]
export const CAD_FILE_ACCEPT_ATTR = SUPPORTED_CAD_FORMATS.map((fmt) => `.${fmt}`).join(',')
export type CadModelUnit = 'm' | 'mm' | 'cm' | 'in'
export type CadJointType = 'hinge' | 'slider'
export type CadAxis = 'x' | 'y' | 'z' | 'custom'
export type CadAxisSpace = 'local' | 'parent'

export interface CadAssetMeta {
  id: string
  eventId: string
  fileName: string
  format: CadFileFormat
  byteSize: number
  sha256: string
  triangleCount: number
  nodeCount: number
  boundingBoxMm?: [number, number, number]
  unit: CadModelUnit
  uploadedAt: number
  thumbnailDataUrl?: string
}

export interface CadJointBinding {
  id: string
  name: string
  nodePath: string
  type: CadJointType
  axis: CadAxis
  axisSpace?: CadAxisSpace
  customAxis?: [number, number, number]
  pivotOffsetLocal?: [number, number, number]
  min: number
  max: number
  defaultValue: number
  unitScaleFactor?: number
}

export interface CadPosePreset {
  id: string
  name: string
  jointValues: Record<string, number>
  transitionMs: number
}

export interface CadCameraPreset {
  id: string
  name: string
  position: [number, number, number]
  target: [number, number, number]
}

export interface PitBoxLocalConfig {
  version: 1
  eventId: string
  activeAssetId: string | null
  assetMeta: CadAssetMeta | null
  modelUnit: CadModelUnit
  joints: CadJointBinding[]
  presets: CadPosePreset[]
  cameraPresets: CadCameraPreset[]
  robotDisplayName?: string
  updatedAt: number
}

export type BatteryTagColor = 'red' | 'blue' | 'green' | 'amber' | 'purple' | 'slate'
export type BatteryStatus = 'READY' | 'IN_ROBOT' | 'COOLDOWN' | 'CHARGING' | 'RETIRED'
export type BatteryHealthGrade = 'A' | 'B' | 'C' | 'WARN'
export type BatteryChemistry = 'NIMH_12V' | 'SLA_12V'
export type FalseChargeVerdict = 'VERIFIED_REAL' | 'UNVERIFIED' | 'SUSPECT' | 'FALSE_CHARGE'
export type FalseChargeFlag =
  | 'SURFACE_CHARGE_UNSETTLED'
  | 'EXCESSIVE_REST_DECAY'
  | 'FALSE_PEAK_SHORT_CHARGE'
  | 'FALSE_PEAK_LOW_MAH'
  | 'HOT_CHARGE_RISK'
  | 'HIGH_INTERNAL_RESISTANCE'
  | 'CRITICAL_INTERNAL_RESISTANCE'
  | 'IR_TREND_DEGRADATION'
  | 'BROWNOUT_SAG_RISK'
  | 'LOAD_VOLTAGE_COLLAPSE'
  | 'POSSIBLE_DEAD_CELL'
  | 'POST_MATCH_COLLAPSE'
  | 'BROKEN_MATCH_LINKED'

export interface BatteryTelemetrySample {
  ts: number
  kind: 'OCV' | 'LOAD_TEST' | 'CHARGE_DONE' | 'POST_MATCH'
  voltageV: number
  loadedVoltageV?: number
  loadCurrentA?: number
  irMOhm?: number
  chargedMah?: number
  chargeDurationMin?: number
  matchKey?: string
  falseChargeScore: number
  verdict: FalseChargeVerdict
}

export interface BatteryDiagnosticReport {
  effectiveIrMOhm: number | null
  predictedMatchLoadV: number | null
  sohPct: number
  falseChargeRiskScore: number
  verdict: FalseChargeVerdict
  flags: FalseChargeFlag[]
  surfaceRestRemainingMs: number
  competitionReady: boolean
  recommendedActionKey: string
  healthGrade: BatteryHealthGrade
}

export interface BatteryAsset {
  id: string
  eventId: string
  label: string
  tagColor: BatteryTagColor
  status: BatteryStatus
  chemistry: BatteryChemistry
  voltageV: number
  internalResistanceMOhm: number
  loadedVoltageV: number
  loadTestCurrentA: number
  postChargeVoltageV: number
  chargedAt: number
  lastChargeDurationMin: number
  lastChargedMah: number
  lastMeasuredAt: number
  skippedCooldown: boolean
  baselineIrMOhm: number
  postMatchVoltageV: number
  cycleCount: number
  lastMatchKey: string
  statusChangedAt: number
  cooldownMinutes: number
  chargeTargetMinutes: number
  healthGrade: BatteryHealthGrade
  notes: string
  updatedBy: string
  isDeleted: boolean
}

export interface PitOpsState {
  eventId: string
  targetTeamNumber: number
  delayOffsetMin: number
  manualCurrentMatchNum: number
  avgMatchIntervalMin: number
  manualTargetEpochMs: number
  autoPredictEnabled?: boolean
  updatedBy: string
  updatedAt: number
}

export interface PitBoxPackageFile {
  format: 'SCOUTING_PRO_27_PITBOX'
  version: 1
  exportedAt: string
  eventMeta?: {
    eventId?: string
    eventName?: string
    teamNumber?: number | null
  }
  robotDisplayName?: string
  modelUnit: CadModelUnit
  assetMeta: CadAssetMeta | null
  embeddedModelBase64?: string | null
  joints: CadJointBinding[]
  presets: CadPosePreset[]
  cameraPresets?: CadCameraPreset[]
}
