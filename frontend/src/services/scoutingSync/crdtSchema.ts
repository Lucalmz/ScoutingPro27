import type { Cell, MergeableStore } from 'tinybase'
import type {
  BallCompatibility,
  CustomFieldAggregationMode,
  CustomFieldConfig,
  CustomFieldDefinition,
  CustomFieldDisplayFormat,
  CustomFieldOption,
  CustomFieldPhase,
  CustomFieldTarget,
  CustomFieldType,
  MatchScheduleItem,
  PitScoutingRecord,
  ScoutAssignment,
  ScoutingRecord,
  StationType,
  TeamTagItem
} from '@/types'
import type { BatteryAsset, PitOpsState } from '@/types/pitBox'
import { clampBatteryFields } from '@/utils/pitbox/batteryEngine'
import { normalizeMatchSeries, normalizeTournamentLevel } from '@/utils/tournament'

export const CRDT_TABLES = {
  PIT_RECORDS: 'pit_records',
  PIT_PHOTO_KEYS: 'pit_photo_keys',
  TEAM_TAGS: 'team_tags',
  CUSTOM_FIELDS: 'custom_fields',
  SCHEDULES: 'schedules',
  ASSIGNMENTS: 'assignments',
  MEMBER_IDENTITIES: 'member_identities',
  SCOUTING_RECORDS: 'scouting_records',
  PIT_BATTERIES: 'pit_batteries',
  PIT_OPS_STATE: 'pit_ops_state'
} as const

export type CrdtTableId = (typeof CRDT_TABLES)[keyof typeof CRDT_TABLES]

export interface MemberIdentityEntry {
  eventId?: string
  userId: string
  deviceId: string
  signingPubKeyHex: string
  trustedAt: number
  hostPubKey?: string
  hostSig?: string
}

// ============================================================
// Deterministic Row IDs & Tag Normalization
// ============================================================

export function normalizeTagName(raw?: string | null): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (/^[A-Za-z0-9 _#-]+$/.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  return trimmed
}

export function pitRowId(teamNumber: number): string {
  return String(Number(teamNumber))
}

export function pitPhotoKeyRowId(teamNumber: number, photoKey: string): string {
  return `${Number(teamNumber)}::${photoKey}`
}

export function teamTagRowId(teamNumber: number, tag: string): string {
  return `${Number(teamNumber)}::${normalizeTagName(tag)}`
}

export function customFieldRowId(fieldId: string): string {
  return fieldId
}

export function scheduleRowId(matchNumber: number, tournamentLevel = 'QUALIFICATION', series = 0): string {
  const level = normalizeTournamentLevel(tournamentLevel)
  const s = normalizeMatchSeries(series, level)
  return s > 0 ? `${level}_S${s}_${Number(matchNumber)}` : `${level}_${Number(matchNumber)}`
}

export function assignmentRowId(
  matchNumber: number,
  station: StationType | string,
  tournamentLevel = 'QUALIFICATION',
  series = 0
): string {
  const level = normalizeTournamentLevel(tournamentLevel)
  const s = normalizeMatchSeries(series, level)
  return s > 0 ? `${level}_S${s}_${Number(matchNumber)}_${station}` : `${level}_${Number(matchNumber)}_${station}`
}

export function memberIdentityRowId(userId: string, deviceId: string): string {
  return `${userId}::${deviceId}`
}

export function scoutingRecordRowId(recordId: string): string {
  return recordId
}

export const PIT_OPS_ROW_ID = 'ops'

export function pitBatteryRowId(batteryId: string): string {
  return batteryId
}

// ============================================================
// Diff-On-Write Primitive (preserves sibling HLC timestamps!)
// ============================================================

export function setChangedCells(
  store: MergeableStore,
  tableId: string,
  rowId: string,
  cells: Record<string, Cell | undefined>
): boolean {
  let mutated = false
  store.transaction(() => {
    for (const [cellId, nextVal] of Object.entries(cells)) {
      if (nextVal === undefined) continue
      if (typeof nextVal === 'number' && !Number.isFinite(nextVal)) continue
      const prev = store.getCell(tableId, rowId, cellId)
      if (prev !== nextVal) {
        store.setCell(tableId, rowId, cellId, nextVal)
        mutated = true
      }
    }
  })
  return mutated
}

// ============================================================
// Fractional Indexing for Custom Field Ordering
// ============================================================

const ORDER_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

export function orderKeyFromSeq(orderSeq: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(orderSeq) ? orderSeq : 0))
  return `V${String(safe).padStart(6, '0')}`
}

/**
 * Generates a lexicographically strictly between key in ASCII base-62 order.
 */
export function generateOrderKeyBetween(prevKey: string | null | undefined, nextKey: string | null | undefined): string {
  const a = prevKey && prevKey.length > 0 ? prevKey : ''
  const b = nextKey && nextKey.length > 0 ? nextKey : ''
  if (a && b && a >= b) {
    return `${a}V`
  }

  let prefix = ''
  const maxLen = Math.max(a.length, b.length) + 4
  for (let i = 0; i < maxLen; i++) {
    const minIdx = i < a.length ? Math.max(0, ORDER_ALPHABET.indexOf(a[i]!)) : 0
    const maxIdx = i < b.length ? ORDER_ALPHABET.indexOf(b[i]!) : ORDER_ALPHABET.length

    if (b && maxIdx < 0) {
      return `${prefix}V`
    }
    const upper = b ? maxIdx : ORDER_ALPHABET.length
    if (upper - minIdx > 1) {
      const mid = Math.floor((minIdx + upper) / 2)
      return prefix + ORDER_ALPHABET[mid]!
    }
    prefix += ORDER_ALPHABET[minIdx]!
  }
  return `${prefix}V`
}

// ============================================================
// LWW-Element-Set Operations (NEVER call delRow() on set tables!)
// ============================================================

export function setPitPhotoKeyActive(
  store: MergeableStore,
  teamNumber: number,
  photoKey: string,
  active: boolean,
  addedBy = ''
): string {
  const cleanKey = (photoKey || '').trim()
  if (!cleanKey || !teamNumber) return ''
  const rowId = pitPhotoKeyRowId(teamNumber, cleanKey)
  setChangedCells(store, CRDT_TABLES.PIT_PHOTO_KEYS, rowId, {
    teamNumber: Number(teamNumber),
    photoKey: cleanKey,
    active: Boolean(active),
    addedBy
  })
  return rowId
}

export function getActivePhotoKeysForTeam(store: MergeableStore, teamNumber: number): string[] {
  const table = store.getTable(CRDT_TABLES.PIT_PHOTO_KEYS)
  const keys: string[] = []
  for (const row of Object.values(table)) {
    if (Number(row.teamNumber) === Number(teamNumber) && row.active === true && typeof row.photoKey === 'string') {
      const key = row.photoKey.trim()
      if (key) keys.push(key)
    }
  }
  return keys.sort()
}

export function writeTeamTagToCrdt(store: MergeableStore, tag: TeamTagItem, active = true): string {
  const normalized = normalizeTagName(tag.tag)
  if (!normalized || !tag.teamNumber) return ''
  const rowId = teamTagRowId(tag.teamNumber, normalized)
  setChangedCells(store, CRDT_TABLES.TEAM_TAGS, rowId, {
    id: tag.id || `${tag.eventId || 'evt'}_tag_${tag.teamNumber}_${normalized}`,
    eventId: tag.eventId || '',
    teamNumber: Number(tag.teamNumber),
    tag: normalized,
    color: tag.color || 'blue',
    isPreset: Boolean(tag.isPreset),
    active: Boolean(active),
    createdBy: tag.createdBy || ''
  })
  return rowId
}

export function setTeamTagActive(
  store: MergeableStore,
  eventId: string,
  tag: TeamTagItem,
  active: boolean
): string {
  const normalized = normalizeTagName(tag.tag)
  if (!normalized || !tag.teamNumber) return ''
  const rowId = teamTagRowId(tag.teamNumber, normalized)
  if (!active && store.hasRow(CRDT_TABLES.TEAM_TAGS, rowId)) {
    // Why: only toggle active=false on existing rows so id, color, isPreset, and createdBy stay intact
    // (overwriting createdBy with "" would lock scouts out of deleting their own tags on Host).
    setChangedCells(store, CRDT_TABLES.TEAM_TAGS, rowId, { active: false })
    return rowId
  }
  return writeTeamTagToCrdt(store, { ...tag, eventId: tag.eventId || eventId }, active)
}

export function readTeamTagsFromCrdt(store: MergeableStore, eventId?: string): TeamTagItem[] {
  const table = store.getTable(CRDT_TABLES.TEAM_TAGS)
  const out: TeamTagItem[] = []
  for (const row of Object.values(table)) {
    if (row.active !== true) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const teamNumber = Number(row.teamNumber || 0)
    const tag = typeof row.tag === 'string' ? row.tag : ''
    if (!teamNumber || !tag) continue
    out.push({
      id: typeof row.id === 'string' && row.id ? row.id : `${rowEventId || eventId || 'evt'}_tag_${teamNumber}_${tag}`,
      eventId: rowEventId || eventId || '',
      teamNumber,
      tag,
      color: (typeof row.color === 'string' && row.color ? row.color : 'blue') as TeamTagItem['color'],
      isPreset: row.isPreset === true,
      createdBy: typeof row.createdBy === 'string' && row.createdBy ? row.createdBy : undefined
    })
  }
  return out
}

// ============================================================
// Pit Scouting Record Codec
// ============================================================

export function writePitRecordToCrdt(
  store: MergeableStore,
  record: PitScoutingRecord,
  options?: { syncPhotoKeys?: boolean }
): string {
  if (!record || !record.teamNumber) return ''
  const teamNum = Number(record.teamNumber)
  const rowId = pitRowId(teamNum)

  let rawDataJson = typeof record.rawData === 'string' ? record.rawData : ''
  if (!rawDataJson && record.customFields && Object.keys(record.customFields).length > 0) {
    rawDataJson = JSON.stringify({ customFields: record.customFields })
  }

  store.transaction(() => {
    setChangedCells(store, CRDT_TABLES.PIT_RECORDS, rowId, {
      id: record.id || `${record.eventId || 'evt'}_pit_${teamNum}`,
      eventId: record.eventId || '',
      teamNumber: teamNum,
      scoutId: record.scoutId || '',
      scoutName: record.scoutName || '',
      robotName: record.robotName ?? '',
      drivetrainType: record.drivetrainType || 'mecanum',
      weightLbs: Number(record.weightLbs || 0),
      chassisSize: record.chassisSize ?? '',
      ballCompatibility: record.ballCompatibility || 'universal',
      launcherType: record.launcherType ?? '',
      flowerMechanism: record.flowerMechanism ?? '',
      hasColorSensor: Boolean(record.hasColorSensor),
      hasDescoreMech: Boolean(record.hasDescoreMech),
      hasApriltagVision: Boolean(record.hasApriltagVision),
      odometryType: record.odometryType || 'none',
      claimedAutoStrategy: record.claimedAutoStrategy ?? '',
      claimedAutoScore: Number(record.claimedAutoScore || 0),
      claimedTeleopCycles: Number(record.claimedTeleopCycles || 0),
      claimedTeleopScore: Number(record.claimedTeleopScore || 0),
      claimedTeleopPark: Boolean(record.claimedTeleopPark),
      claimedFlowerNectars: Number(record.claimedFlowerNectars || 0),
      claimedFlowerBottomBonus: Number(record.claimedFlowerBottomBonus || 0),
      claimedFlowerPollens: Number(record.claimedFlowerPollens || 0),
      claimedGardenBalls: Number(record.claimedGardenBalls || 0),
      claimedEndgameScore: Number(record.claimedEndgameScore || 0),
      claimedTotalScore: Number(record.claimedTotalScore || 0),
      rawDataJson,
      version: Math.max(1, Number(record.version || 1)),
      isDeleted: Boolean(record.isDeleted)
    })

    if (options?.syncPhotoKeys !== false && Array.isArray(record.photoKeys)) {
      const nextSet = new Set(record.photoKeys.map((k) => k.trim()).filter(Boolean))
      const existingActive = getActivePhotoKeysForTeam(store, teamNum)
      for (const existingKey of existingActive) {
        if (!nextSet.has(existingKey)) {
          setPitPhotoKeyActive(store, teamNum, existingKey, false, record.scoutId || '')
        }
      }
      for (const key of nextSet) {
        setPitPhotoKeyActive(store, teamNum, key, true, record.scoutId || '')
      }
    }
  })

  return rowId
}

export function readPitRecordsFromCrdt(store: MergeableStore, eventId?: string): PitScoutingRecord[] {
  const table = store.getTable(CRDT_TABLES.PIT_RECORDS)
  const photoTable = store.getTable(CRDT_TABLES.PIT_PHOTO_KEYS)

  const photosByTeam = new Map<number, string[]>()
  for (const row of Object.values(photoTable)) {
    if (row.active !== true || typeof row.photoKey !== 'string') continue
    const t = Number(row.teamNumber || 0)
    const k = row.photoKey.trim()
    if (t > 0 && k) {
      const list = photosByTeam.get(t) ?? []
      list.push(k)
      photosByTeam.set(t, list)
    }
  }
  for (const list of photosByTeam.values()) {
    list.sort()
  }

  const out: PitScoutingRecord[] = []
  for (const row of Object.values(table)) {
    const teamNumber = Number(row.teamNumber || 0)
    if (!teamNumber) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue

    const rawData = typeof row.rawDataJson === 'string' && row.rawDataJson ? row.rawDataJson : undefined
    let customFields: Record<string, any> | undefined
    if (rawData) {
      try {
        const parsed = JSON.parse(rawData)
        if (parsed && typeof parsed === 'object' && parsed.customFields) {
          customFields = parsed.customFields
        }
      } catch {}
    }

    const rawWeight = Number(row.weightLbs || 0)
    const weightLbs = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : 0
    const rawChassis = typeof row.chassisSize === 'string' ? row.chassisSize.trim() : ''
    const chassisSize = rawChassis.length > 64 ? rawChassis.slice(0, 64) : rawChassis

    const claimedAutoScore = Math.max(0, Math.round(Number(row.claimedAutoScore || 0)))
    const claimedTeleopCycles = Math.max(0, Math.round(Number(row.claimedTeleopCycles || 0)))
    const claimedTeleopScore = Math.max(0, Math.round(Number(row.claimedTeleopScore || 0)))
    const claimedTeleopPark = row.claimedTeleopPark === true
    const claimedFlowerNectars = Math.max(0, Math.min(8, Math.round(Number(row.claimedFlowerNectars || 0))))
    const claimedFlowerBottomBonus = Math.max(
      0,
      Math.min(4, Math.min(claimedFlowerNectars, Math.round(Number(row.claimedFlowerBottomBonus || 0))))
    )
    const claimedFlowerPollens = Math.max(0, Math.round(Number(row.claimedFlowerPollens || 0)))
    const claimedGardenBalls = Math.max(0, Math.round(Number(row.claimedGardenBalls || 0)))

    const originalEndgame = Math.round(Number(row.claimedEndgameScore || 0))
    const structuredEndgame =
      (claimedTeleopPark ? 5 : 0) +
      claimedFlowerNectars * 2 +
      claimedFlowerBottomBonus * 5 +
      claimedFlowerPollens * 2 +
      claimedGardenBalls
    const hasStructuredEndgame =
      claimedTeleopPark ||
      claimedFlowerNectars > 0 ||
      claimedFlowerBottomBonus > 0 ||
      claimedFlowerPollens > 0 ||
      claimedGardenBalls > 0

    const claimedEndgameScore = hasStructuredEndgame
      ? structuredEndgame
      : Math.max(0, originalEndgame)

    const originalTotal = Math.round(Number(row.claimedTotalScore || 0))
    const componentSum = claimedAutoScore + claimedTeleopScore + claimedEndgameScore
    let claimedTotalScore = originalTotal
    if (originalTotal <= 0 && componentSum > 0) {
      claimedTotalScore = componentSum
    } else if (
      hasStructuredEndgame &&
      originalEndgame !== claimedEndgameScore &&
      originalTotal === claimedAutoScore + claimedTeleopScore + originalEndgame
    ) {
      claimedTotalScore = componentSum
    } else if (originalTotal > 0 && componentSum > originalTotal) {
      claimedTotalScore = componentSum
    } else if (originalTotal < 0) {
      claimedTotalScore = 0
    }

    out.push({
      id: typeof row.id === 'string' && row.id ? row.id : `${rowEventId || eventId || 'evt'}_pit_${teamNumber}`,
      eventId: rowEventId || eventId || '',
      teamNumber,
      scoutId: typeof row.scoutId === 'string' ? row.scoutId : '',
      scoutName: typeof row.scoutName === 'string' ? row.scoutName : '',
      robotName: typeof row.robotName === 'string' ? row.robotName : '',
      drivetrainType: (typeof row.drivetrainType === 'string' && row.drivetrainType ? row.drivetrainType : 'mecanum') as PitScoutingRecord['drivetrainType'],
      weightLbs,
      chassisSize,
      ballCompatibility: (typeof row.ballCompatibility === 'string' && row.ballCompatibility ? row.ballCompatibility : 'universal') as BallCompatibility,
      launcherType: typeof row.launcherType === 'string' ? row.launcherType : '',
      flowerMechanism: typeof row.flowerMechanism === 'string' ? row.flowerMechanism : '',
      hasColorSensor: row.hasColorSensor === true,
      hasDescoreMech: row.hasDescoreMech === true,
      hasApriltagVision: row.hasApriltagVision === true,
      odometryType: typeof row.odometryType === 'string' && row.odometryType ? row.odometryType : 'none',
      claimedAutoStrategy: typeof row.claimedAutoStrategy === 'string' ? row.claimedAutoStrategy : '',
      claimedAutoScore,
      claimedTeleopCycles,
      claimedTeleopScore,
      claimedTeleopPark,
      claimedFlowerNectars,
      claimedFlowerBottomBonus,
      claimedFlowerPollens,
      claimedGardenBalls,
      claimedEndgameScore,
      claimedTotalScore,
      photoKeys: photosByTeam.get(teamNumber) ?? [],
      rawData,
      customFields,
      version: Math.max(1, Number(row.version || 1)),
      isDeleted: row.isDeleted === true,
      syncStatus: 'SYNCED'
    })
  }
  return out
}

// ============================================================
// Custom Fields Codec
// ============================================================

export function writeCustomFieldToCrdt(
  store: MergeableStore,
  field: CustomFieldDefinition & { orderKey?: string },
  isDeleted = false
): string {
  if (!field || !field.id) return ''
  const rowId = customFieldRowId(field.id)
  const optionsJson =
    typeof field.optionsJson === 'string' && field.optionsJson
      ? field.optionsJson
      : Array.isArray(field.options) && field.options.length > 0
      ? JSON.stringify(field.options)
      : ''

  const configJson =
    typeof field.configJson === 'string' && field.configJson
      ? field.configJson
      : field.config && typeof field.config === 'object' && Object.keys(field.config).length > 0
      ? JSON.stringify(field.config)
      : ''

  const existingOrderKey = store.getCell(CRDT_TABLES.CUSTOM_FIELDS, rowId, 'orderKey')
  const orderKey =
    field.orderKey ||
    (typeof existingOrderKey === 'string' && existingOrderKey ? existingOrderKey : orderKeyFromSeq(field.orderSeq || 0))

  setChangedCells(store, CRDT_TABLES.CUSTOM_FIELDS, rowId, {
    id: field.id,
    eventId: field.eventId || '',
    target: field.target || 'MATCH',
    phase: field.phase || 'overall',
    name: field.name || '',
    fieldKey: field.fieldKey || '',
    fieldType: field.fieldType || 'text',
    required: Boolean(field.required),
    defaultVal: field.defaultVal ?? '',
    optionsJson,
    minVal: typeof field.minVal === 'number' && Number.isFinite(field.minVal) ? field.minVal : '',
    maxVal: typeof field.maxVal === 'number' && Number.isFinite(field.maxVal) ? field.maxVal : '',
    stepVal: typeof field.stepVal === 'number' && Number.isFinite(field.stepVal) ? field.stepVal : '',
    unit: field.unit ?? '',
    description: field.description ?? '',
    configJson,
    formulaExpr: field.formulaExpr ?? '',
    aggregationMode: field.aggregationMode ?? 'avg',
    displayFormat: field.displayFormat ?? 'number',
    dependenciesJson: field.dependenciesJson ?? '',
    orderSeq: Number(field.orderSeq || 0),
    orderKey,
    isActive: field.isActive !== false,
    isDeleted: Boolean(isDeleted)
  })
  return rowId
}

export function readCustomFieldsFromCrdt(store: MergeableStore, eventId?: string): CustomFieldDefinition[] {
  const table = store.getTable(CRDT_TABLES.CUSTOM_FIELDS)
  const items: Array<CustomFieldDefinition & { _orderKey: string }> = []

  for (const row of Object.values(table)) {
    if (row.isDeleted === true) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const id = typeof row.id === 'string' ? row.id : ''
    if (!id) continue

    const optionsJson = typeof row.optionsJson === 'string' && row.optionsJson ? row.optionsJson : null
    let options: CustomFieldOption[] | undefined
    if (optionsJson) {
      try {
        options = JSON.parse(optionsJson)
      } catch {
        options = []
      }
    }

    const configJson = typeof row.configJson === 'string' && row.configJson ? row.configJson : null
    let config: CustomFieldConfig | undefined
    if (configJson) {
      try {
        const parsed = JSON.parse(configJson)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          config = parsed as CustomFieldConfig
        }
      } catch {
        config = undefined
      }
    }

    const orderSeq = Number(row.orderSeq || 0)
    const orderKey = typeof row.orderKey === 'string' && row.orderKey ? row.orderKey : orderKeyFromSeq(orderSeq)

    items.push({
      id,
      eventId: rowEventId || eventId || '',
      target: (typeof row.target === 'string' ? row.target : 'MATCH') as CustomFieldTarget,
      phase: (typeof row.phase === 'string' ? row.phase : 'overall') as CustomFieldPhase,
      name: typeof row.name === 'string' ? row.name : '',
      fieldKey: typeof row.fieldKey === 'string' ? row.fieldKey : '',
      fieldType: (typeof row.fieldType === 'string' ? row.fieldType : 'text') as CustomFieldType,
      required: row.required === true,
      defaultVal: typeof row.defaultVal === 'string' && row.defaultVal !== '' ? row.defaultVal : null,
      optionsJson,
      options,
      minVal: typeof row.minVal === 'number' ? row.minVal : null,
      maxVal: typeof row.maxVal === 'number' ? row.maxVal : null,
      stepVal: typeof row.stepVal === 'number' ? row.stepVal : null,
      unit: typeof row.unit === 'string' && row.unit !== '' ? row.unit : null,
      description: typeof row.description === 'string' && row.description !== '' ? row.description : null,
      configJson,
      config,
      formulaExpr: typeof row.formulaExpr === 'string' && row.formulaExpr !== '' ? row.formulaExpr : null,
      aggregationMode: (
        typeof row.aggregationMode === 'string' && row.aggregationMode !== '' ? row.aggregationMode : 'avg'
      ) as CustomFieldAggregationMode,
      displayFormat: (
        typeof row.displayFormat === 'string' && row.displayFormat !== '' ? row.displayFormat : 'number'
      ) as CustomFieldDisplayFormat,
      dependenciesJson:
        typeof row.dependenciesJson === 'string' && row.dependenciesJson !== '' ? row.dependenciesJson : null,
      orderSeq,
      isActive: row.isActive !== false,
      _orderKey: orderKey
    })
  }

  items.sort((a, b) => a._orderKey.localeCompare(b._orderKey) || a.orderSeq - b.orderSeq || a.id.localeCompare(b.id))
  return items.map(({ _orderKey: _ignored, ...def }, idx) => ({
    ...def,
    orderSeq: def.orderSeq > 0 ? def.orderSeq : idx + 1
  }))
}

// ============================================================
// Schedules & Assignments Codecs
// ============================================================

export function writeScheduleToCrdt(
  store: MergeableStore,
  item: MatchScheduleItem,
  isDeleted = false
): string {
  if (!item || !item.matchNumber) return ''
  const level = normalizeTournamentLevel(item.tournamentLevel)
  const series = normalizeMatchSeries(item.series, level)
  const description = typeof item.description === 'string' ? item.description.trim() : ''
  const rowId = scheduleRowId(item.matchNumber, level, series)
  const defaultId = series > 0
    ? `${item.eventId || 'evt'}_${level}_S${series}_M${item.matchNumber}`
    : `${item.eventId || 'evt'}_${level}_M${item.matchNumber}`
  setChangedCells(store, CRDT_TABLES.SCHEDULES, rowId, {
    id: item.id || defaultId,
    eventId: item.eventId || '',
    matchNumber: Number(item.matchNumber),
    tournamentLevel: level,
    series,
    description,
    red1: Number(item.red1 || 0),
    red2: Number(item.red2 || 0),
    blue1: Number(item.blue1 || 0),
    blue2: Number(item.blue2 || 0),
    scoreRedFinal: typeof item.scoreRedFinal === 'number' && Number.isFinite(item.scoreRedFinal) ? item.scoreRedFinal : '',
    scoreBlueFinal: typeof item.scoreBlueFinal === 'number' && Number.isFinite(item.scoreBlueFinal) ? item.scoreBlueFinal : '',
    isDeleted: Boolean(isDeleted)
  })
  return rowId
}

export function readSchedulesFromCrdt(store: MergeableStore, eventId?: string): MatchScheduleItem[] {
  const table = store.getTable(CRDT_TABLES.SCHEDULES)
  const out: MatchScheduleItem[] = []
  for (const row of Object.values(table)) {
    if (row.isDeleted === true) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const matchNumber = Number(row.matchNumber || 0)
    if (!matchNumber) continue
    const level = normalizeTournamentLevel(typeof row.tournamentLevel === 'string' ? row.tournamentLevel : 'QUALIFICATION')
    const series = normalizeMatchSeries(row.series, level)
    const description = typeof row.description === 'string' && row.description.trim() ? row.description.trim() : null
    const defaultId = series > 0
      ? `${rowEventId || eventId || 'evt'}_${level}_S${series}_M${matchNumber}`
      : `${rowEventId || eventId || 'evt'}_${level}_M${matchNumber}`
    out.push({
      id: typeof row.id === 'string' && row.id ? row.id : defaultId,
      eventId: rowEventId || eventId || '',
      matchNumber,
      tournamentLevel: level,
      series,
      description,
      red1: Number(row.red1 || 0),
      red2: Number(row.red2 || 0),
      blue1: Number(row.blue1 || 0),
      blue2: Number(row.blue2 || 0),
      scoreRedFinal: typeof row.scoreRedFinal === 'number' ? row.scoreRedFinal : null,
      scoreBlueFinal: typeof row.scoreBlueFinal === 'number' ? row.scoreBlueFinal : null
    })
  }
  return out
}

export function writeAssignmentToCrdt(
  store: MergeableStore,
  assignment: ScoutAssignment,
  isDeleted = false
): string {
  if (!assignment || !assignment.matchNumber || !assignment.station) return ''
  const level = normalizeTournamentLevel(assignment.tournamentLevel)
  const series = normalizeMatchSeries(assignment.series, level)
  const rowId = assignmentRowId(assignment.matchNumber, assignment.station, level, series)
  const defaultId = series > 0
    ? `${assignment.eventId || 'evt'}_${level}_S${series}_${assignment.matchNumber}_${assignment.station}`
    : `${assignment.eventId || 'evt'}_${level}_${assignment.matchNumber}_${assignment.station}`
  setChangedCells(store, CRDT_TABLES.ASSIGNMENTS, rowId, {
    id: assignment.id || defaultId,
    eventId: assignment.eventId || '',
    matchNumber: Number(assignment.matchNumber),
    tournamentLevel: level,
    series,
    station: assignment.station,
    teamNumber: Number(assignment.teamNumber || 0),
    scoutId: assignment.scoutId ?? '',
    scoutName: assignment.scoutName ?? '',
    isDeleted: Boolean(isDeleted)
  })
  return rowId
}

export function readAssignmentsFromCrdt(
  store: MergeableStore,
  eventId?: string
): Record<string, ScoutAssignment> {
  const table = store.getTable(CRDT_TABLES.ASSIGNMENTS)
  const out: Record<string, ScoutAssignment> = {}
  for (const row of Object.values(table)) {
    if (row.isDeleted === true) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const matchNumber = Number(row.matchNumber || 0)
    const station = typeof row.station === 'string' ? row.station : ''
    if (!matchNumber || !station) continue
    const level = normalizeTournamentLevel(typeof row.tournamentLevel === 'string' ? row.tournamentLevel : 'QUALIFICATION')
    const series = normalizeMatchSeries(row.series, level)
    const key = assignmentRowId(matchNumber, station, level, series)
    const defaultId = series > 0
      ? `${rowEventId || eventId || 'evt'}_${level}_S${series}_${matchNumber}_${station}`
      : `${rowEventId || eventId || 'evt'}_${level}_${matchNumber}_${station}`
    out[key] = {
      id: typeof row.id === 'string' && row.id ? row.id : defaultId,
      eventId: rowEventId || eventId || '',
      matchNumber,
      tournamentLevel: level,
      series,
      station: station as StationType,
      teamNumber: Number(row.teamNumber || 0),
      scoutId: typeof row.scoutId === 'string' && row.scoutId !== '' ? row.scoutId : null,
      scoutName: typeof row.scoutName === 'string' && row.scoutName !== '' ? row.scoutName : null
    }
  }
  return out
}

// ============================================================
// Member Identities Codec (Trusted ECDSA Anchors)
// ============================================================

export function writeMemberIdentityToCrdt(store: MergeableStore, entry: MemberIdentityEntry): string {
  if (!entry.userId || !entry.deviceId || !entry.signingPubKeyHex) return ''
  const rowId = memberIdentityRowId(entry.userId, entry.deviceId)
  setChangedCells(store, CRDT_TABLES.MEMBER_IDENTITIES, rowId, {
    eventId: entry.eventId ?? '',
    userId: entry.userId,
    deviceId: entry.deviceId,
    signingPubKeyHex: entry.signingPubKeyHex,
    trustedAt: Number(entry.trustedAt || Date.now()),
    hostPubKey: entry.hostPubKey ?? '',
    hostSig: entry.hostSig ?? ''
  })
  return rowId
}

export function readMemberIdentitiesFromCrdt(store: MergeableStore, eventId?: string): MemberIdentityEntry[] {
  const table = store.getTable(CRDT_TABLES.MEMBER_IDENTITIES)
  const out: MemberIdentityEntry[] = []
  for (const row of Object.values(table)) {
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const userId = typeof row.userId === 'string' ? row.userId : ''
    const deviceId = typeof row.deviceId === 'string' ? row.deviceId : ''
    const signingPubKeyHex = typeof row.signingPubKeyHex === 'string' ? row.signingPubKeyHex : ''
    if (!userId || !deviceId || !signingPubKeyHex) continue
    out.push({
      eventId: rowEventId || eventId || undefined,
      userId,
      deviceId,
      signingPubKeyHex,
      trustedAt: Number(row.trustedAt || 0),
      hostPubKey: typeof row.hostPubKey === 'string' && row.hostPubKey ? row.hostPubKey : undefined,
      hostSig: typeof row.hostSig === 'string' && row.hostSig ? row.hostSig : undefined
    })
  }
  return out
}

// ============================================================
// Match Scouting Records Codec (CRDT + Author ECDSA Signature)
// ============================================================

export function writeScoutingRecordToCrdt(store: MergeableStore, record: ScoutingRecord): string {
  if (!record || !record.id) return ''
  const rowId = scoutingRecordRowId(record.id)
  setChangedCells(store, CRDT_TABLES.SCOUTING_RECORDS, rowId, {
    id: record.id,
    eventId: record.eventId || '',
    scoutId: record.scoutId || '',
    scoutName: record.scoutName || '',
    matchNumber: Number(record.matchNumber || 0),
    teamNumber: Number(record.teamNumber || 0),
    autoScore: Number(record.autoScore || 0),
    teleopScore: Number(record.teleopScore || 0),
    endgameScore: Number(record.endgameScore || 0),
    totalScore: Number(record.totalScore || 0),
    notes: record.notes ?? '',
    rawDataJson: typeof record.rawData === 'string' && record.rawData ? record.rawData : '{}',
    isBroken: Boolean(record.isBroken),
    version: Math.max(1, Number(record.version || 1)),
    isDeleted: Boolean(record.isDeleted),
    createdAt: record.createdAt || '',
    updatedAt: record.updatedAt || '',
    authorPubKey: record.authorPubKey ?? '',
    authorSig: record.authorSig ?? '',
    hostSig: record.hostSig ?? ''
  })
  return rowId
}

export function readScoutingRecordsFromCrdt(store: MergeableStore, eventId?: string): ScoutingRecord[] {
  const table = store.getTable(CRDT_TABLES.SCOUTING_RECORDS)
  const out: ScoutingRecord[] = []
  for (const [rowId, row] of Object.entries(table)) {
    const id = typeof row.id === 'string' && row.id ? row.id : rowId
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (!id) continue
    if (eventId && rowEventId && rowEventId !== eventId) continue
    const matchNumber = Number(row.matchNumber || 0)
    const teamNumber = Number(row.teamNumber || 0)
    if (!matchNumber || !teamNumber) continue

    const authorPubKey = typeof row.authorPubKey === 'string' && row.authorPubKey ? row.authorPubKey : undefined
    const authorSig = typeof row.authorSig === 'string' && row.authorSig ? row.authorSig : undefined
    const hostSig = typeof row.hostSig === 'string' && row.hostSig ? row.hostSig : undefined

    out.push({
      id,
      eventId: rowEventId || eventId || '',
      scoutId: typeof row.scoutId === 'string' ? row.scoutId : '',
      scoutName: typeof row.scoutName === 'string' ? row.scoutName : '',
      matchNumber,
      teamNumber,
      autoScore: Number(row.autoScore || 0),
      teleopScore: Number(row.teleopScore || 0),
      endgameScore: Number(row.endgameScore || 0),
      totalScore: Number(row.totalScore || 0),
      notes: typeof row.notes === 'string' ? row.notes : '',
      rawData: typeof row.rawDataJson === 'string' && row.rawDataJson ? row.rawDataJson : '{}',
      syncStatus: 'SYNCED',
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
      isBroken: row.isBroken === true,
      isDeleted: row.isDeleted === true,
      version: Math.max(1, Number(row.version || 1)),
      ...(authorPubKey ? { authorPubKey } : {}),
      ...(authorSig ? { authorSig } : {}),
      ...(hostSig ? { hostSig } : {})
    })
  }
  return out
}

// ============================================================
// Pit Hub Battery Inventory & Operations State Codecs
// ============================================================

export function writePitBatteryToCrdt(store: MergeableStore, battery: BatteryAsset): string {
  if (!battery || !battery.id) return ''
  const clean = clampBatteryFields(battery)
  const rowId = pitBatteryRowId(clean.id)
  setChangedCells(store, CRDT_TABLES.PIT_BATTERIES, rowId, {
    id: clean.id,
    eventId: clean.eventId,
    label: clean.label,
    tagColor: clean.tagColor,
    status: clean.status,
    chemistry: clean.chemistry,
    voltageV: clean.voltageV,
    internalResistanceMOhm: clean.internalResistanceMOhm,
    loadedVoltageV: clean.loadedVoltageV,
    loadTestCurrentA: clean.loadTestCurrentA,
    postChargeVoltageV: clean.postChargeVoltageV,
    chargedAt: clean.chargedAt,
    lastChargeDurationMin: clean.lastChargeDurationMin,
    lastChargedMah: clean.lastChargedMah,
    lastMeasuredAt: clean.lastMeasuredAt,
    skippedCooldown: clean.skippedCooldown,
    baselineIrMOhm: clean.baselineIrMOhm,
    postMatchVoltageV: clean.postMatchVoltageV,
    cycleCount: clean.cycleCount,
    lastMatchKey: clean.lastMatchKey,
    statusChangedAt: clean.statusChangedAt,
    cooldownMinutes: clean.cooldownMinutes,
    chargeTargetMinutes: clean.chargeTargetMinutes,
    healthGrade: clean.healthGrade,
    notes: clean.notes,
    updatedBy: clean.updatedBy,
    isDeleted: clean.isDeleted
  })
  return rowId
}

export function readPitBatteriesFromCrdt(store: MergeableStore, eventId?: string): BatteryAsset[] {
  const table = store.getTable(CRDT_TABLES.PIT_BATTERIES)
  const out: BatteryAsset[] = []
  for (const [rowId, row] of Object.entries(table)) {
    const id = typeof row.id === 'string' && row.id ? row.id : rowId
    if (!id) continue
    const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
    if (eventId && rowEventId && rowEventId !== eventId) continue
    out.push(
      clampBatteryFields({
        id,
        eventId: rowEventId || eventId || '',
        label: typeof row.label === 'string' ? row.label : 'BAT-01',
        tagColor: (typeof row.tagColor === 'string' ? row.tagColor : 'slate') as BatteryAsset['tagColor'],
        status: (typeof row.status === 'string' ? row.status : 'READY') as BatteryAsset['status'],
        chemistry: (typeof row.chemistry === 'string' ? row.chemistry : 'NIMH_12V') as BatteryAsset['chemistry'],
        voltageV: typeof row.voltageV === 'number' ? row.voltageV : -1,
        internalResistanceMOhm: typeof row.internalResistanceMOhm === 'number' ? row.internalResistanceMOhm : -1,
        loadedVoltageV: typeof row.loadedVoltageV === 'number' ? row.loadedVoltageV : -1,
        loadTestCurrentA: typeof row.loadTestCurrentA === 'number' ? row.loadTestCurrentA : -1,
        postChargeVoltageV: typeof row.postChargeVoltageV === 'number' ? row.postChargeVoltageV : -1,
        chargedAt: typeof row.chargedAt === 'number' ? row.chargedAt : 0,
        lastChargeDurationMin: typeof row.lastChargeDurationMin === 'number' ? row.lastChargeDurationMin : -1,
        lastChargedMah: typeof row.lastChargedMah === 'number' ? row.lastChargedMah : -1,
        lastMeasuredAt: typeof row.lastMeasuredAt === 'number' ? row.lastMeasuredAt : 0,
        skippedCooldown: row.skippedCooldown === true,
        baselineIrMOhm: typeof row.baselineIrMOhm === 'number' ? row.baselineIrMOhm : -1,
        postMatchVoltageV: typeof row.postMatchVoltageV === 'number' ? row.postMatchVoltageV : -1,
        cycleCount: typeof row.cycleCount === 'number' ? row.cycleCount : 0,
        lastMatchKey: typeof row.lastMatchKey === 'string' ? row.lastMatchKey : '',
        statusChangedAt: typeof row.statusChangedAt === 'number' ? row.statusChangedAt : 0,
        cooldownMinutes: typeof row.cooldownMinutes === 'number' ? row.cooldownMinutes : 15,
        chargeTargetMinutes: typeof row.chargeTargetMinutes === 'number' ? row.chargeTargetMinutes : 45,
        healthGrade: (typeof row.healthGrade === 'string' ? row.healthGrade : 'A') as BatteryAsset['healthGrade'],
        notes: typeof row.notes === 'string' ? row.notes : '',
        updatedBy: typeof row.updatedBy === 'string' ? row.updatedBy : '',
        isDeleted: row.isDeleted === true
      })
    )
  }
  return out
}

export function clampPitOpsState(raw: Partial<PitOpsState> & { eventId: string }): PitOpsState {
  const targetNum = Number(raw.targetTeamNumber)
  const targetTeamNumber = Number.isFinite(targetNum) ? Math.max(0, Math.min(999999, Math.round(targetNum))) : 0

  const delayNum = Number(raw.delayOffsetMin)
  const delayOffsetMin = Number.isFinite(delayNum) ? Math.max(-60, Math.min(180, Math.round(delayNum))) : 0

  const matchNum = Number(raw.manualCurrentMatchNum)
  const manualCurrentMatchNum = Number.isFinite(matchNum) ? Math.max(0, Math.min(9999, Math.round(matchNum))) : 0

  const intervalNum = Number(raw.avgMatchIntervalMin)
  const avgMatchIntervalMin = Number.isFinite(intervalNum) ? Math.max(1, Math.min(60, Math.round(intervalNum))) : 7

  const manualEpochNum = Number(raw.manualTargetEpochMs)
  const manualTargetEpochMs = Number.isFinite(manualEpochNum) && manualEpochNum >= 0 ? Math.floor(manualEpochNum) : 0

  const updatedAtNum = Number(raw.updatedAt)
  const updatedAt = Number.isFinite(updatedAtNum) && updatedAtNum >= 0 ? Math.floor(updatedAtNum) : 0

  const autoPredictEnabled = raw.autoPredictEnabled !== false

  return {
    eventId: (raw.eventId || '').trim(),
    targetTeamNumber,
    delayOffsetMin,
    manualCurrentMatchNum,
    avgMatchIntervalMin,
    manualTargetEpochMs,
    autoPredictEnabled,
    updatedBy: (raw.updatedBy ?? '').trim().slice(0, 64),
    updatedAt
  }
}

export function writePitOpsStateToCrdt(store: MergeableStore, ops: PitOpsState): string {
  const clean = clampPitOpsState(ops)
  setChangedCells(store, CRDT_TABLES.PIT_OPS_STATE, PIT_OPS_ROW_ID, {
    eventId: clean.eventId,
    targetTeamNumber: clean.targetTeamNumber,
    delayOffsetMin: clean.delayOffsetMin,
    manualCurrentMatchNum: clean.manualCurrentMatchNum,
    avgMatchIntervalMin: clean.avgMatchIntervalMin,
    manualTargetEpochMs: clean.manualTargetEpochMs,
    autoPredictEnabled: clean.autoPredictEnabled !== false,
    updatedBy: clean.updatedBy,
    updatedAt: clean.updatedAt
  })
  return PIT_OPS_ROW_ID
}

export function readPitOpsStateFromCrdt(store: MergeableStore, eventId?: string): PitOpsState | null {
  const row = store.getRow(CRDT_TABLES.PIT_OPS_STATE, PIT_OPS_ROW_ID)
  if (!row || Object.keys(row).length === 0) return null
  const rowEventId = typeof row.eventId === 'string' ? row.eventId : ''
  if (eventId && rowEventId && rowEventId !== eventId) return null
  return clampPitOpsState({
    eventId: rowEventId || eventId || '',
    targetTeamNumber: typeof row.targetTeamNumber === 'number' ? row.targetTeamNumber : 0,
    delayOffsetMin: typeof row.delayOffsetMin === 'number' ? row.delayOffsetMin : 0,
    manualCurrentMatchNum: typeof row.manualCurrentMatchNum === 'number' ? row.manualCurrentMatchNum : 0,
    avgMatchIntervalMin: typeof row.avgMatchIntervalMin === 'number' ? row.avgMatchIntervalMin : 7,
    manualTargetEpochMs: typeof row.manualTargetEpochMs === 'number' ? row.manualTargetEpochMs : 0,
    autoPredictEnabled: row.autoPredictEnabled !== false,
    updatedBy: typeof row.updatedBy === 'string' ? row.updatedBy : '',
    updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : 0
  })
}
