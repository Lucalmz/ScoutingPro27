import type {
  AiAssistantMode,
  AiToolDefinition,
  AiToolRiskTier,
  AiTurnUndoSnapshot,
  AiTurboActionResult,
  AiUndoEntry,
  CustomFieldAggregationMode,
  CustomFieldDefinition,
  CustomFieldDisplayFormat,
  CustomFieldPhase,
  CustomFieldTarget,
  CustomFieldType,
  PitScoutingRecord,
  ScoutingFormData,
  ScoutingRecord,
  StationType
} from '@/types'
import type {
  AllianceSize,
  BracketSize,
  PlayoffViewMode
} from '@/types/playoff'
import { isZhLocale } from '@/components/ai/constants'
import { calcBiobuzzEndgameScore, parseBiobuzzEndgame, parseScoutRawData } from '@/utils/analytics/rankings'
import { calculateBragIndex } from '@/utils/bragIndex'
import {
  formatMatchBadge,
  getRecordMatchSeries,
  getRecordTournamentLevel,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { getPlayoffBracketTemplate } from '@/utils/analytics/playoffBracketTemplates'
import { validateFormulaGraph } from '@/utils/formula'
import { computeTeamFormulaMetrics, computeTeamMatchCustomMetrics } from '@/views/composables/useTeamCustomMetrics'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useConnectionStore } from '@/stores/connection'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useScheduleStore } from '@/stores/schedule'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useAiStore } from '@/stores/ai'
import { usePlayoffStore, type PersistedPlayoffState } from '@/stores/playoff'
import { canActAsHost } from '@/services/photoStorage'

export interface TurboParsedAction {
  type: string
  callId?: string
  [key: string]: any
}

export interface TurboExecutionParams {
  eventId: string
  actions: TurboParsedAction[]
  userId: string
  username: string
  isHost: boolean
  locale: string
}

export interface ToolCatalogEntry {
  name: string
  riskTier: AiToolRiskTier
  hostOnly?: boolean
  descriptionEn: string
  descriptionZh: string
  parameters: Record<string, unknown>
}

export interface BatchToolCallInput {
  callId: string
  name: string
  arguments: Record<string, unknown>
}

export interface BatchRiskClassification {
  requiresConfirmation: boolean
  reason?: 'destructive' | 'bulk'
  readCalls: BatchToolCallInput[]
  mutationCalls: BatchToolCallInput[]
  writeCalls: BatchToolCallInput[]
  riskByCallId: Record<string, AiToolRiskTier>
}

export interface AtomicBatchExecutionResult {
  allSucceeded: boolean
  rolledBack: boolean
  results: AiTurboActionResult[]
  toolOutputs: Array<{ callId: string; name: string; result: unknown }>
  undoSnapshot?: AiTurnUndoSnapshot
  error?: string
}

const MAX_ACTIONS_PER_TURN = 20
const VALID_TAG_COLORS = new Set(['red', 'orange', 'green', 'blue', 'purple', 'gray', 'yellow'])
const VALID_DRIVETRAINS = new Set(['mecanum', 'tank', 'swerve', 'other'])
const VALID_BALL_COMPAT = new Set(['universal', 'sorting', 'pollen_only'])
const VALID_STATIONS = new Set<StationType>(['red1', 'red2', 'blue1', 'blue2'])
const VALID_TARGETS = new Set<CustomFieldTarget>(['MATCH', 'PIT', 'TEAM'])
const VALID_PHASES = new Set<CustomFieldPhase>(['auto', 'teleop', 'endgame', 'overall', 'hardware', 'strategy'])
const VALID_FIELD_TYPES = new Set<CustomFieldType>(['boolean', 'number', 'timer', 'level', 'select', 'multi_select', 'text', 'formula'])
const VALID_AGG_MODES = new Set<CustomFieldAggregationMode>(['avg', 'median', 'max', 'min', 'sum', 'last3', 'trimmed_avg', 'stddev', 'rate'])
const VALID_DISPLAY_FORMATS = new Set<CustomFieldDisplayFormat>(['number', 'integer', 'percent', 'boolean', 'tier'])
const VALID_BRACKET_SIZES = new Set<BracketSize>([4, 6, 8])
const VALID_ALLIANCE_SIZES = new Set<AllianceSize>([2, 3])
const VALID_PLAYOFF_VIEW_MODES = new Set<PlayoffViewMode>(['bracket', 'matrix', 'schedule', 'path'])

function clampInt(val: unknown, min: number, max: number): number {
  const n = Number(val)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  const n = Number(val)
  return Number.isFinite(n) ? n : fallback
}

function clonePlain<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T
}

/**
 * Single canonical Host permission resolver shared across prompt building, tool filtering, and execution.
 * Scoped strictly to `eventId` so switching active event mid-stream cannot escalate privileges.
 */
export function resolveIsHostForEvent(eventId: string, userId?: string): boolean {
  if (!eventId || !canActAsHost()) {
    return false
  }
  const eventStore = useEventStore()
  const targetEvent =
    eventStore.events.find(e => e.id === eventId) ||
    (eventStore.currentEvent?.id === eventId ? eventStore.currentEvent : null)
  if (!targetEvent) return false
  const resolvedUid = userId ?? useUserStore().userId
  if (targetEvent.hostId && resolvedUid && targetEvent.hostId === resolvedUid) {
    return true
  }
  if (eventStore.currentEvent?.id === eventId) {
    const conn = useConnectionStore()
    if (conn.rtcService && typeof conn.rtcService.isHostMode === 'function' && conn.rtcService.isHostMode()) {
      return true
    }
  }
  return false
}

const PIT_PATCH_PROPERTIES = {
  robotName: { type: 'string' },
  drivetrainType: { type: 'string', enum: ['mecanum', 'tank', 'swerve', 'other'] },
  weightLbs: { type: 'number' },
  chassisSize: { type: 'string' },
  ballCompatibility: { type: 'string', enum: ['universal', 'sorting', 'pollen_only'] },
  launcherType: { type: 'string' },
  flowerMechanism: { type: 'string' },
  hasColorSensor: { type: 'boolean' },
  hasDescoreMech: { type: 'boolean' },
  hasApriltagVision: { type: 'boolean' },
  odometryType: { type: 'string' },
  claimedAutoStrategy: { type: 'string' },
  claimedAutoScore: { type: 'number' },
  claimedTeleopCycles: { type: 'integer' },
  claimedTeleopScore: { type: 'number' },
  claimedTeleopPark: { type: 'boolean' },
  claimedFlowerNectars: { type: 'integer', minimum: 0, maximum: 8 },
  claimedFlowerBottomBonus: { type: 'integer', minimum: 0, maximum: 4 },
  claimedFlowerPollens: { type: 'integer', minimum: 0, maximum: 12 },
  claimedGardenBalls: { type: 'integer', minimum: 0, maximum: 12 },
  claimedEndgameScore: { type: 'number' },
  claimedTotalScore: { type: 'number' },
  customFields: { type: 'object' }
}

const CUSTOM_FIELD_MUTABLE_PROPERTIES = {
  name: { type: 'string' },
  phase: { type: 'string', enum: ['auto', 'teleop', 'endgame', 'overall', 'hardware', 'strategy'] },
  fieldType: { type: 'string', enum: ['boolean', 'number', 'timer', 'level', 'select', 'multi_select', 'text', 'formula'] },
  formulaExpr: { type: 'string' },
  unit: { type: 'string' },
  description: { type: 'string' },
  required: { type: 'boolean' },
  defaultVal: { type: 'string' },
  minVal: { type: 'number' },
  maxVal: { type: 'number' },
  stepVal: { type: 'number' },
  options: { type: 'array', items: { type: 'object' } },
  aggregationMode: { type: 'string', enum: ['avg', 'median', 'max', 'min', 'sum', 'last3', 'trimmed_avg', 'stddev', 'rate'] },
  displayFormat: { type: 'string', enum: ['number', 'integer', 'percent', 'boolean', 'tier'] },
  isActive: { type: 'boolean' }
}

const { name: _cfNameProp, ...CUSTOM_FIELD_CREATE_REST_PROPERTIES } = CUSTOM_FIELD_MUTABLE_PROPERTIES

/**
 * Single canonical tool definition registry (EN & ZH descriptions share identical schemas & field sets).
 */
export const AI_TOOL_DEFINITIONS: readonly ToolCatalogEntry[] = [
  // --- 5 Read-Only Query Tools ---
  {
    name: 'get_event_overview',
    riskTier: 'read',
    descriptionEn: 'Get event overview: event metadata, active record/team counts, top rankings summary, banned teams, active custom fields (id, fieldKey, target, fieldType), and Playoff status.',
    descriptionZh: '获取赛事总览：赛事元信息、有效记录/队伍数、排名概览、禁选名单、已启用的自定义字段（id/fieldKey/target/fieldType）与 Playoff 状态。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'get_team_profile',
    riskTier: 'read',
    descriptionEn: 'Get complete profile for a team: rankings & SP-NP OPR metrics, Pit scouting specs & Brag Index audit, tactical tags, match scouting records (with recordId), and custom metrics.',
    descriptionZh: '获取指定战队的完整档案：排名与 SP-NP OPR 指标、展位硬件与吹牛指数审计、战术标签、逐场侦察记录（含 recordId）及自定义指标。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', description: 'FTC team number' }
      },
      required: ['teamNumber']
    }
  },
  {
    name: 'search_records',
    riskTier: 'read',
    descriptionEn: 'Search match scouting records by teamNumber, matchNumber, tournamentLevel, series, scoutName, or brokenOnly. Returns matching records with exact recordId, scoutId, scores, and notes.',
    descriptionZh: '按队号、场次号、赛段（QUALIFICATION/PLAYOFF）、series、侦察员名或故障状态检索比赛记录，返回含精确 recordId、scoutId、得分与备注的列表。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer' },
        matchNumber: { type: 'integer' },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        series: { type: 'integer' },
        scoutName: { type: 'string' },
        brokenOnly: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 50 }
      }
    }
  },
  {
    name: 'get_schedule',
    riskTier: 'read',
    descriptionEn: 'Query match schedule and station scout assignments filtered optionally by teamNumber, matchNumber, or tournamentLevel.',
    descriptionZh: '查询赛程表与各工位侦察员排班，可按 teamNumber、matchNumber 或 tournamentLevel 过滤。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer' },
        matchNumber: { type: 'integer' },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        limit: { type: 'integer', minimum: 1, maximum: 60 }
      }
    }
  },
  {
    name: 'get_playoff_state',
    riskTier: 'read',
    descriptionEn: 'Get full local Playoff simulator state: bracketSize, allianceSize, alliances, manual overrides, M1..M15 bracket match nodes, Monte Carlo simulation odds, swing matches, and saved scenarios.',
    descriptionZh: '获取本地 Playoff 推演沙盘完整状态：赛制（bracketSize/allianceSize）、联盟阵容、手动假设锁、M1..M15 对阵节点、蒙特卡洛夺冠率、关键胜负手与已保存方案。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },

  // --- 7 Playoff Local Sandbox Tools (6 sandbox, 1 confirm_required) ---
  {
    name: 'playoff_configure',
    riskTier: 'sandbox',
    descriptionEn: 'Configure local Playoff simulator bracketSize (4, 6, or 8 alliances) and/or allianceSize (2 or 3 robots).',
    descriptionZh: '配置本地 Playoff 推演沙盘的联盟总数（bracketSize: 4/6/8）或每联盟机数（allianceSize: 2/3）。',
    parameters: {
      type: 'object',
      properties: {
        bracketSize: { type: 'integer', enum: [4, 6, 8] },
        allianceSize: { type: 'integer', enum: [2, 3] }
      }
    }
  },
  {
    name: 'playoff_set_alliance',
    riskTier: 'sandbox',
    descriptionEn: 'Set teams for a Playoff alliance. STRICT RULE: teams MUST contain explicit positive integer team numbers provided by the user; NEVER auto-pick or invent teams.',
    descriptionZh: '设置 Playoff 指定联盟的队伍阵容。严格禁令：teams 必须全部为用户明确指定的正整数队号，严禁自动选队或编造队号。',
    parameters: {
      type: 'object',
      properties: {
        allianceNumber: { type: 'integer', minimum: 1, maximum: 8 },
        teams: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 3 },
        starterIndices: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 2 }, minItems: 2, maxItems: 2 }
      },
      required: ['allianceNumber', 'teams']
    }
  },
  {
    name: 'playoff_set_match_winner',
    riskTier: 'sandbox',
    descriptionEn: 'Set a manual What-If winner override ("red" or "blue") for bracket node M1..M15, or clear it with "auto" / "official" / null.',
    descriptionZh: '为对阵节点 M1..M15 设置手动胜方假设（red/blue），或传入 auto/official/null 恢复官方赛果与模型预测。',
    parameters: {
      type: 'object',
      properties: {
        matchId: { type: 'string', description: 'Bracket node ID such as M1..M15' },
        winner: { type: ['string', 'null'], enum: ['red', 'blue', 'auto', 'official', null] }
      },
      required: ['matchId', 'winner']
    }
  },
  {
    name: 'playoff_clear_overrides',
    riskTier: 'confirm_required',
    descriptionEn: 'Clear all manual What-If match winner overrides in the Playoff simulator.',
    descriptionZh: '清空 Playoff 推演沙盘中的全部手动假设胜方锁。',
    parameters: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'playoff_sync_official',
    riskTier: 'sandbox',
    descriptionEn: 'Sync official FTC Playoff alliances and match results into the local Playoff simulator (falls back to offline cache when offline).',
    descriptionZh: '拉取并同步 FTC 官方 Playoff 联盟与赛果到本地沙盘（离线时自动使用本地缓存）。',
    parameters: {
      type: 'object',
      properties: {
        ftcYear: { type: 'integer' },
        ftcEventCode: { type: 'string' }
      }
    }
  },
  {
    name: 'playoff_switch_view',
    riskTier: 'sandbox',
    descriptionEn: 'Switch the Playoff UI view mode (bracket, matrix, schedule, or path) and optionally highlight an alliance (1..8 or null).',
    descriptionZh: '切换 Playoff 界面视图（bracket/matrix/schedule/path），可选高亮指定联盟编号或传 null 取消高亮。',
    parameters: {
      type: 'object',
      properties: {
        viewMode: { type: 'string', enum: ['bracket', 'matrix', 'schedule', 'path'] },
        highlightedAlliance: { type: ['integer', 'null'], minimum: 1, maximum: 8 }
      },
      required: ['viewMode']
    }
  },
  {
    name: 'playoff_save_scenario',
    riskTier: 'sandbox',
    descriptionEn: 'Save the current Playoff bracket, alliances, and overrides as a named scenario snapshot.',
    descriptionZh: '将当前 Playoff 赛制、联盟与假设锁保存为命名推演方案快照。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 80 }
      },
      required: ['name']
    }
  },

  // --- Data Write Tools (low_write & confirm_required) ---
  {
    name: 'add_tag',
    riskTier: 'low_write',
    descriptionEn: 'Add a tactical observation tag to a team (1-30 chars, no dot ".").',
    descriptionZh: '为指定队伍添加战术观察标签（1-30 字符，不含 "."）。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', minimum: 1 },
        tag: { type: 'string', minLength: 1, maxLength: 30 },
        color: { type: 'string', enum: ['red', 'orange', 'green', 'blue', 'purple', 'gray', 'yellow'] }
      },
      required: ['teamNumber', 'tag']
    }
  },
  {
    name: 'remove_tag',
    riskTier: 'low_write',
    descriptionEn: 'Remove a tactical tag from a team (creator or Event Host only).',
    descriptionZh: '移除指定队伍的战术标签（仅标签创建者或赛事 Host 可删除他人标签）。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', minimum: 1 },
        tag: { type: 'string', minLength: 1, maxLength: 30 }
      },
      required: ['teamNumber', 'tag']
    }
  },
  {
    name: 'set_my_team',
    riskTier: 'low_write',
    descriptionEn: 'Set the current user perspective team number for this event, or pass null to clear.',
    descriptionZh: '设置当前赛事的我方战队编号，或传入 null 清除设置。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: ['integer', 'null'], minimum: 1 }
      },
      required: ['teamNumber']
    }
  },
  {
    name: 'create_match_record',
    riskTier: 'low_write',
    descriptionEn: 'Create a new match scouting record for a team in a match using BIOBUZZ scoring fields.',
    descriptionZh: '按 BIOBUZZ 计分字段为指定场次与队伍新增一条比赛侦察记录。',
    parameters: {
      type: 'object',
      properties: {
        matchNumber: { type: 'integer', minimum: 1 },
        teamNumber: { type: 'integer', minimum: 1 },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        series: { type: 'integer', minimum: 0 },
        allianceColor: { type: 'string', enum: ['red', 'blue', 'none'] },
        autoLeave: { type: 'boolean' },
        autoBalls: { type: 'integer', minimum: 0, maximum: 50 },
        autoPark: { type: 'boolean' },
        teleopCycles: { type: 'array', items: { type: 'integer', minimum: 0 } },
        teleopBalls: { type: 'integer', minimum: 0 },
        teleopPark: { type: 'boolean' },
        flowerNectars: { type: 'integer', minimum: 0, maximum: 8 },
        flowerBottomBonusCount: { type: 'integer', minimum: 0, maximum: 4 },
        flowerPollens: { type: 'integer', minimum: 0, maximum: 12 },
        gardenBalls: { type: 'integer', minimum: 0, maximum: 12 },
        flowerDescore: { type: 'boolean' },
        g410EarlyFlowerFoul: { type: 'boolean' },
        isBroken: { type: 'boolean' },
        notes: { type: 'string' },
        customFields: { type: 'object' }
      },
      required: ['matchNumber', 'teamNumber']
    }
  },
  {
    name: 'update_match_record',
    riskTier: 'low_write',
    descriptionEn: 'Update an existing match scouting record (author or Event Host only). Locate via recordId or (matchNumber, teamNumber, tournamentLevel, series).',
    descriptionZh: '更新已有比赛侦察记录（仅作者本人或赛事 Host）。可通过 recordId 或 (matchNumber, teamNumber, tournamentLevel, series) 定位。',
    parameters: {
      type: 'object',
      properties: {
        recordId: { type: 'string' },
        matchNumber: { type: 'integer', minimum: 1 },
        teamNumber: { type: 'integer', minimum: 1 },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        series: { type: 'integer', minimum: 0 },
        patch: {
          type: 'object',
          properties: {
            matchNumber: { type: 'integer', minimum: 1 },
            teamNumber: { type: 'integer', minimum: 1 },
            tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
            series: { type: 'integer', minimum: 0 },
            allianceColor: { type: 'string', enum: ['red', 'blue', 'none'] },
            autoLeave: { type: 'boolean' },
            autoBalls: { type: 'integer', minimum: 0, maximum: 50 },
            autoPark: { type: 'boolean' },
            teleopCycles: { type: 'array', items: { type: 'integer', minimum: 0 } },
            teleopBalls: { type: 'integer', minimum: 0 },
            teleopPark: { type: 'boolean' },
            flowerNectars: { type: 'integer', minimum: 0, maximum: 8 },
            flowerBottomBonusCount: { type: 'integer', minimum: 0, maximum: 4 },
            flowerPollens: { type: 'integer', minimum: 0, maximum: 12 },
            gardenBalls: { type: 'integer', minimum: 0, maximum: 12 },
            flowerDescore: { type: 'boolean' },
            g410EarlyFlowerFoul: { type: 'boolean' },
            isBroken: { type: 'boolean' },
            notes: { type: 'string' },
            customFields: { type: 'object' }
          }
        }
      }
    }
  },
  {
    name: 'delete_match_record',
    riskTier: 'confirm_required',
    descriptionEn: 'Soft-delete a match scouting record (author or Event Host only). Locate via recordId or (matchNumber, teamNumber, tournamentLevel, series).',
    descriptionZh: '删除指定比赛侦察记录（仅作者本人或赛事 Host）。可通过 recordId 或 (matchNumber, teamNumber, tournamentLevel, series) 定位。',
    parameters: {
      type: 'object',
      properties: {
        recordId: { type: 'string' },
        matchNumber: { type: 'integer', minimum: 1 },
        teamNumber: { type: 'integer', minimum: 1 },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        series: { type: 'integer', minimum: 0 }
      }
    }
  },
  {
    name: 'upsert_pit_record',
    riskTier: 'low_write',
    descriptionEn: 'Create or update a team Pit scouting profile with hardware specs and claimed scoring fields (flowerPollens and gardenBalls clamped to 0..12).',
    descriptionZh: '创建或更新指定队伍的 Pit 展位硬件与自述得分档案（claimedFlowerPollens 与 claimedGardenBalls 限制在 0..12）。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', minimum: 1 },
        patch: {
          type: 'object',
          properties: PIT_PATCH_PROPERTIES
        },
        ...PIT_PATCH_PROPERTIES
      },
      required: ['teamNumber']
    }
  },
  {
    name: 'ban_team',
    riskTier: 'confirm_required',
    hostOnly: true,
    descriptionEn: 'Add a team to the event Do-Not-Pick / banned list (Event Host only).',
    descriptionZh: '将指定队伍加入赛事禁选 / 避坑名单（仅赛事 Host 可操作）。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', minimum: 1 }
      },
      required: ['teamNumber']
    }
  },
  {
    name: 'unban_team',
    riskTier: 'low_write',
    hostOnly: true,
    descriptionEn: 'Remove a team from the event banned list (Event Host only).',
    descriptionZh: '将指定队伍移出赛事禁选名单（仅赛事 Host 可操作）。',
    parameters: {
      type: 'object',
      properties: {
        teamNumber: { type: 'integer', minimum: 1 }
      },
      required: ['teamNumber']
    }
  },
  {
    name: 'assign_scout',
    riskTier: 'low_write',
    hostOnly: true,
    descriptionEn: 'Assign or clear a scout on a match station (red1, red2, blue1, blue2) (Event Host only). Pass scoutName=null or empty to unassign, or "self" for current user.',
    descriptionZh: '指派或清空指定场次工位（red1/red2/blue1/blue2）的侦察员排班（仅赛事 Host）。传 scoutName=null 或空串清空，传 "self" 指派给当前用户。',
    parameters: {
      type: 'object',
      properties: {
        matchNumber: { type: 'integer', minimum: 1 },
        station: { type: 'string', enum: ['red1', 'red2', 'blue1', 'blue2'] },
        tournamentLevel: { type: 'string', enum: ['QUALIFICATION', 'PLAYOFF'] },
        series: { type: 'integer', minimum: 0 },
        scoutId: { type: ['string', 'null'] },
        scoutName: { type: ['string', 'null'] }
      },
      required: ['matchNumber', 'station']
    }
  },
  {
    name: 'create_custom_field',
    riskTier: 'low_write',
    hostOnly: true,
    descriptionEn: 'Create a custom scouting or formula field for MATCH, PIT, or TEAM target (Event Host only).',
    descriptionZh: '创建 MATCH、PIT 或 TEAM 类型的自定义侦察或公式字段（仅赛事 Host）。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 100 },
        target: { type: 'string', enum: ['MATCH', 'PIT', 'TEAM'] },
        fieldKey: { type: 'string', maxLength: 100 },
        ...CUSTOM_FIELD_CREATE_REST_PROPERTIES
      },
      required: ['name', 'target', 'fieldType']
    }
  },
  {
    name: 'update_custom_field',
    riskTier: 'low_write',
    hostOnly: true,
    descriptionEn: 'Update an existing custom scouting or formula field located by id or (fieldKey, optional target). Specify target when duplicate fieldKeys exist across MATCH/PIT/TEAM.',
    descriptionZh: '按 id 或 (fieldKey、可选 target) 更新已有自定义侦察或公式字段。若跨 MATCH/PIT/TEAM 存在同名 fieldKey，请指定 target。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fieldKey: { type: 'string' },
        target: { type: 'string', enum: ['MATCH', 'PIT', 'TEAM'] },
        patch: {
          type: 'object',
          properties: CUSTOM_FIELD_MUTABLE_PROPERTIES
        },
        ...CUSTOM_FIELD_MUTABLE_PROPERTIES
      }
    }
  },
  {
    name: 'delete_custom_field',
    riskTier: 'confirm_required',
    hostOnly: true,
    descriptionEn: 'Delete an existing custom field located by id or (fieldKey, optional target). Specify target when duplicate fieldKeys exist across MATCH/PIT/TEAM.',
    descriptionZh: '按 id 或 (fieldKey、可选 target) 删除已有自定义字段。若跨 MATCH/PIT/TEAM 存在同名 fieldKey，请指定 target。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fieldKey: { type: 'string' },
        target: { type: 'string', enum: ['MATCH', 'PIT', 'TEAM'] }
      }
    }
  }
]

const TOOL_BY_NAME = new Map<string, ToolCatalogEntry>(
  AI_TOOL_DEFINITIONS.map(def => [def.name, def])
)

// Why: CONTRACT.md §9 allows identical fieldKeys across MATCH/PIT/TEAM targets, so lookup by
// fieldKey alone can mutate or delete the wrong target's field. Prefer explicit id, otherwise
// match fieldKey case-insensitively (narrowed by optional target) and reject ambiguous matches.
function resolveTargetCustomField(
  fields: CustomFieldDefinition[],
  action: Record<string, any>,
  isZh: boolean
): { field?: CustomFieldDefinition; index: number; error?: string } {
  if (action.id !== undefined && action.id !== null && String(action.id).trim() !== '') {
    const idStr = String(action.id).trim()
    const idx = fields.findIndex(f => f.id === idStr)
    if (idx < 0) {
      return { index: -1, error: isZh ? '未找到目标自定义字段' : 'Target custom field not found' }
    }
    return { field: fields[idx], index: idx }
  }

  const rawKey = typeof action.fieldKey === 'string' ? action.fieldKey.trim() : ''
  if (!rawKey) {
    return { index: -1, error: isZh ? '未找到目标自定义字段' : 'Target custom field not found' }
  }
  const keyLower = rawKey.toLowerCase()
  const rawTarget = typeof action.target === 'string' ? action.target.trim().toUpperCase() : ''
  const targetFilter: CustomFieldTarget | null =
    rawTarget === 'MATCH' || rawTarget === 'PIT' || rawTarget === 'TEAM'
      ? (rawTarget as CustomFieldTarget)
      : null

  const matches: Array<{ field: CustomFieldDefinition; index: number }> = []
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]!
    if (f.fieldKey.toLowerCase() !== keyLower) continue
    if (targetFilter && f.target !== targetFilter) continue
    matches.push({ field: f, index: i })
  }

  if (matches.length === 0) {
    return { index: -1, error: isZh ? '未找到目标自定义字段' : 'Target custom field not found' }
  }
  if (matches.length > 1) {
    const targets = matches.map(m => m.field.target).join(', ')
    return {
      index: -1,
      error: isZh
        ? `字段键 "${rawKey}" 存在多个目标冲突 (${targets})，请指定 target 或 id`
        : `Ambiguous fieldKey "${rawKey}" matches multiple targets (${targets}); please specify target or id`
    }
  }
  return { field: matches[0]!.field, index: matches[0]!.index }
}

export function getToolCatalogEntry(name: string): ToolCatalogEntry | undefined {
  return TOOL_BY_NAME.get(name)
}

export function getToolsForMode(
  mode: AiAssistantMode,
  isHost: boolean,
  locale = 'en'
): AiToolDefinition[] {
  const isZh = isZhLocale(locale)
  return AI_TOOL_DEFINITIONS.filter(def => {
    if (mode === 'ask') {
      return def.riskTier === 'read'
    }
    if (def.hostOnly && !isHost) {
      return false
    }
    return true
  }).map(def => ({
    name: def.name,
    description: isZh ? def.descriptionZh : def.descriptionEn,
    parameters: def.parameters
  }))
}

export function classifyToolBatch(calls: BatchToolCallInput[]): BatchRiskClassification {
  const readCalls: BatchToolCallInput[] = []
  const mutationCalls: BatchToolCallInput[] = []
  const writeCalls: BatchToolCallInput[] = []
  const riskByCallId: Record<string, AiToolRiskTier> = {}

  let hasDestructive = false
  for (const c of calls) {
    const entry = getToolCatalogEntry(c.name)
    const tier: AiToolRiskTier = entry?.riskTier || 'low_write'
    riskByCallId[c.callId] = tier
    if (tier === 'read') {
      readCalls.push(c)
    } else {
      mutationCalls.push(c)
      if (tier === 'confirm_required') {
        hasDestructive = true
      }
      if (tier === 'low_write' || tier === 'confirm_required') {
        writeCalls.push(c)
      }
    }
  }

  const isBulkWrite = writeCalls.length >= 2
  const requiresConfirmation = hasDestructive || isBulkWrite
  const reason: 'destructive' | 'bulk' | undefined = hasDestructive
    ? 'destructive'
    : isBulkWrite
      ? 'bulk'
      : undefined

  return {
    requiresConfirmation,
    ...(reason ? { reason } : {}),
    readCalls,
    mutationCalls,
    writeCalls,
    riskByCallId
  }
}

export function summarizeToolAction(
  name: string,
  args: Record<string, unknown>,
  locale = 'en'
): string {
  const isZh = isZhLocale(locale)
  switch (name) {
    case 'add_tag':
      return isZh
        ? `为 #${args.teamNumber ?? '?'} 添加标签「${args.tag ?? ''}」`
        : `Add tag "${args.tag ?? ''}" to #${args.teamNumber ?? '?'}`
    case 'remove_tag':
      return isZh
        ? `移除 #${args.teamNumber ?? '?'} 标签「${args.tag ?? ''}」`
        : `Remove tag "${args.tag ?? ''}" from #${args.teamNumber ?? '?'}`
    case 'set_my_team':
      return args.teamNumber
        ? (isZh ? `将我方队号设为 #${args.teamNumber}` : `Set my team to #${args.teamNumber}`)
        : (isZh ? '清除我方队号' : 'Clear my team number')
    case 'create_match_record':
      return isZh
        ? `新增 M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'} 比赛记录`
        : `Create M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'} match record`
    case 'update_match_record':
      return isZh
        ? `更新比赛记录 ${args.recordId || `M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'}`}`
        : `Update match record ${args.recordId || `M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'}`}`
    case 'delete_match_record':
      return isZh
        ? `删除比赛记录 ${args.recordId || `M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'}`}`
        : `Delete match record ${args.recordId || `M${args.matchNumber ?? '?'} #${args.teamNumber ?? '?'}`}`
    case 'upsert_pit_record':
      return isZh
        ? `保存 #${args.teamNumber ?? '?'} 展位档案`
        : `Save Pit profile for #${args.teamNumber ?? '?'}`
    case 'ban_team':
      return isZh ? `禁选队伍 #${args.teamNumber ?? '?'}` : `Ban team #${args.teamNumber ?? '?'}`
    case 'unban_team':
      return isZh ? `取消禁选 #${args.teamNumber ?? '?'}` : `Unban team #${args.teamNumber ?? '?'}`
    case 'assign_scout':
      return isZh
        ? `调整 M${args.matchNumber ?? '?'} ${args.station ?? ''} 排班`
        : `Assign M${args.matchNumber ?? '?'} ${args.station ?? ''}`
    case 'create_custom_field':
      return isZh ? `创建自定义字段「${args.name ?? ''}」` : `Create custom field "${args.name ?? ''}"`
    case 'update_custom_field':
      return isZh
        ? `更新自定义字段 ${args.fieldKey || args.id || ''}`
        : `Update custom field ${args.fieldKey || args.id || ''}`
    case 'delete_custom_field':
      return isZh
        ? `删除自定义字段 ${args.fieldKey || args.id || ''}`
        : `Delete custom field ${args.fieldKey || args.id || ''}`
    case 'playoff_configure':
      return isZh
        ? `配置 Playoff (${args.bracketSize ?? '-'} 联盟 / ${args.allianceSize ?? '-'} 机)`
        : `Configure Playoff (${args.bracketSize ?? '-'}A / ${args.allianceSize ?? '-'}R)`
    case 'playoff_set_alliance':
      return isZh
        ? `设置联盟 ${args.allianceNumber ?? '?'}`
        : `Set Alliance ${args.allianceNumber ?? '?'}`
    case 'playoff_set_match_winner':
      return isZh
        ? `设置 Playoff ${args.matchId ?? ''} 胜方为 ${args.winner ?? 'auto'}`
        : `Set Playoff ${args.matchId ?? ''} winner to ${args.winner ?? 'auto'}`
    case 'playoff_clear_overrides':
      return isZh ? '清空 Playoff 全部假设锁' : 'Clear all Playoff overrides'
    case 'playoff_sync_official':
      return isZh ? '同步官方 Playoff 赛况' : 'Sync official Playoff data'
    case 'playoff_switch_view':
      return isZh ? `切换 Playoff 视图至 ${args.viewMode ?? ''}` : `Switch Playoff view to ${args.viewMode ?? ''}`
    case 'playoff_save_scenario':
      return isZh ? `保存 Playoff 方案「${args.name ?? ''}」` : `Save Playoff scenario "${args.name ?? ''}"`
    default:
      return name
  }
}

function buildMatchRawDataAndScores(input: Record<string, any>, existingRaw?: ParsedFallbackRaw): {
  autoScore: number
  teleopScore: number
  endgameScore: number
  totalScore: number
  rawData: string
  isBroken: boolean
  notes: string
  matchNumber: number
  teamNumber: number
} {
  const matchNumber = clampInt(input.matchNumber ?? existingRaw?.matchNumber ?? 1, 1, 9999)
  const teamNumber = clampInt(input.teamNumber ?? existingRaw?.teamNumber ?? 1, 1, 9999999)
  const tournamentLevel = normalizeTournamentLevel(String(input.tournamentLevel || existingRaw?.tournamentLevel || 'QUALIFICATION'))
  const matchSeries = normalizeMatchSeries(
    input.series ?? input.matchSeries ?? existingRaw?.matchSeries,
    tournamentLevel
  )
  const allianceRaw = String(input.allianceColor || existingRaw?.allianceColor || 'red').toLowerCase()
  const allianceColor: 'none' | 'red' | 'blue' =
    allianceRaw === 'blue' ? 'blue' : allianceRaw === 'none' ? 'none' : 'red'
  const isBroken = input.isBroken !== undefined ? Boolean(input.isBroken) : Boolean(existingRaw?.isBroken)
  const notes = input.notes !== undefined ? String(input.notes ?? '') : String(existingRaw?.notes ?? '')

  const autoLeave = input.autoLeave !== undefined ? Boolean(input.autoLeave) : Boolean(existingRaw?.autoLeave)
  const autoBalls = input.autoBalls !== undefined
    ? clampInt(input.autoBalls, 0, 50)
    : clampInt(existingRaw?.autoBalls ?? 0, 0, 50)
  const autoPark = input.autoPark !== undefined ? Boolean(input.autoPark) : Boolean(existingRaw?.autoPark)

  let teleopCycles: number[] = Array.isArray(existingRaw?.teleopCycles) ? [...existingRaw.teleopCycles] : []
  if (Array.isArray(input.teleopCycles)) {
    teleopCycles = input.teleopCycles.map((v: unknown) => Math.max(0, Math.round(toFiniteNumber(v, 0))))
  } else if (input.teleopBalls !== undefined) {
    const balls = Math.max(0, Math.round(toFiniteNumber(input.teleopBalls, 0)))
    teleopCycles = balls > 0 ? [balls] : []
  }

  const teleopPark = input.teleopPark !== undefined ? Boolean(input.teleopPark) : Boolean(existingRaw?.teleopPark)
  const flowerNectars = input.flowerNectars !== undefined
    ? clampInt(input.flowerNectars, 0, 8)
    : clampInt(existingRaw?.flowerNectars ?? 0, 0, 8)
  const rawBottomBonus = input.flowerBottomBonusCount !== undefined
    ? clampInt(input.flowerBottomBonusCount, 0, 4)
    : clampInt(existingRaw?.flowerBottomBonusCount ?? 0, 0, 4)
  const flowerBottomBonusCount = Math.min(rawBottomBonus, flowerNectars)
  const flowerPollens = input.flowerPollens !== undefined
    ? clampInt(input.flowerPollens, 0, 12)
    : clampInt(existingRaw?.flowerPollens ?? 0, 0, 12)
  const gardenBalls = input.gardenBalls !== undefined
    ? clampInt(input.gardenBalls, 0, 12)
    : clampInt(existingRaw?.gardenBalls ?? 0, 0, 12)
  const flowerDescore = input.flowerDescore !== undefined ? Boolean(input.flowerDescore) : Boolean(existingRaw?.flowerDescore)
  const g410EarlyFlowerFoul = input.g410EarlyFlowerFoul !== undefined
    ? Boolean(input.g410EarlyFlowerFoul)
    : Boolean(existingRaw?.g410EarlyFlowerFoul)

  const customFields = {
    ...(existingRaw?.customFields || {}),
    ...(input.customFields && typeof input.customFields === 'object' ? input.customFields : {})
  }

  const formData: ScoutingFormData = {
    matchNumber,
    tournamentLevel,
    ...(matchSeries > 0 ? { matchSeries } : {}),
    teamNumber,
    allianceColor,
    isBroken,
    autoLeave,
    autoBalls,
    autoCycles: Array.isArray(input.autoCycles)
      ? input.autoCycles.map((v: unknown) => Math.max(0, Math.round(toFiniteNumber(v, 0))))
      : existingRaw?.autoCycles || (autoBalls > 0 ? [autoBalls] : []),
    autoMissedCycles: existingRaw?.autoMissedCycles || [],
    autoCycleTimestamps: existingRaw?.autoCycleTimestamps || [],
    autoCycleTimeSec: existingRaw?.autoCycleTimeSec ?? null,
    autoPark,
    teleopCycles,
    teleopMissedCycles: existingRaw?.teleopMissedCycles || [],
    teleopCycleTimestamps: existingRaw?.teleopCycleTimestamps || [],
    predictCycleTimeSec: existingRaw?.predictCycleTimeSec ?? null,
    teleopPark,
    flowerNectars,
    flowerBottomBonusCount,
    flowerPollens,
    gardenBalls,
    flowerDescore,
    g410EarlyFlowerFoul,
    flowerPlaced: flowerNectars > 0,
    flowerBottomBonus: flowerBottomBonusCount > 0,
    customFields
  }

  const computedAuto = (autoLeave ? 3 : 0) + autoBalls * 3 + (autoPark ? 5 : 0)
  const totalTeleopBalls = teleopCycles.reduce((sum, n) => sum + (Number(n) || 0), 0)
  const computedTeleop = totalTeleopBalls * 2
  const computedEndgame = calcBiobuzzEndgameScore(parseBiobuzzEndgame(formData))

  const hasAutoStructured = input.autoLeave !== undefined || input.autoBalls !== undefined || input.autoPark !== undefined
  const hasTeleopStructured = Array.isArray(input.teleopCycles) || input.teleopBalls !== undefined
  const hasEndgameStructured =
    input.teleopPark !== undefined ||
    input.flowerNectars !== undefined ||
    input.flowerBottomBonusCount !== undefined ||
    input.flowerPollens !== undefined ||
    input.gardenBalls !== undefined

  const autoScore = !hasAutoStructured && input.autoScore !== undefined
    ? Math.max(0, Math.round(toFiniteNumber(input.autoScore, computedAuto)))
    : (hasAutoStructured || existingRaw == null || existingRaw.hasStructuredAuto)
      ? computedAuto
      : (existingRaw.autoScore ?? computedAuto)

  const teleopScore = !hasTeleopStructured && input.teleopScore !== undefined
    ? Math.max(0, Math.round(toFiniteNumber(input.teleopScore, computedTeleop)))
    : (hasTeleopStructured || existingRaw == null || existingRaw.hasStructuredTeleop)
      ? computedTeleop
      : (existingRaw.teleopScore ?? computedTeleop)

  const endgameScore = !hasEndgameStructured && input.endgameScore !== undefined
    ? Math.max(0, Math.round(toFiniteNumber(input.endgameScore, computedEndgame)))
    : (hasEndgameStructured || existingRaw == null || existingRaw.hasStructuredEndgame)
      ? computedEndgame
      : (existingRaw.endgameScore ?? computedEndgame)

  const totalScore = autoScore + teleopScore + endgameScore

  return {
    autoScore,
    teleopScore,
    endgameScore,
    totalScore,
    rawData: JSON.stringify(formData),
    isBroken,
    notes,
    matchNumber,
    teamNumber
  }
}

interface ParsedFallbackRaw {
  matchNumber: number
  teamNumber: number
  tournamentLevel: string
  matchSeries: number
  allianceColor: string
  isBroken: boolean
  notes: string
  autoLeave: boolean
  autoBalls: number
  autoCycles: number[]
  autoMissedCycles: number[]
  autoCycleTimestamps: number[]
  autoCycleTimeSec: number | null
  autoPark: boolean
  teleopCycles: number[]
  teleopMissedCycles: number[]
  teleopCycleTimestamps: number[]
  predictCycleTimeSec: number | null
  teleopPark: boolean
  flowerNectars: number
  flowerBottomBonusCount: number
  flowerPollens: number
  gardenBalls: number
  flowerDescore: boolean
  g410EarlyFlowerFoul: boolean
  customFields: Record<string, any>
  autoScore: number
  teleopScore: number
  endgameScore: number
  hasStructuredAuto: boolean
  hasStructuredTeleop: boolean
  hasStructuredEndgame: boolean
}

function extractExistingMatchRaw(rec: ScoutingRecord): ParsedFallbackRaw {
  let rawObj: Record<string, any> = {}
  try {
    rawObj = rec.rawData ? JSON.parse(rec.rawData) : {}
  } catch {
    rawObj = {}
  }
  const parsed = parseScoutRawData(rec.rawData)
  return {
    matchNumber: rec.matchNumber,
    teamNumber: rec.teamNumber,
    tournamentLevel: getRecordTournamentLevel(rec),
    matchSeries: getRecordMatchSeries(rec),
    allianceColor: String(rawObj.allianceColor || 'red'),
    isBroken: Boolean(rec.isBroken),
    notes: rec.notes || '',
    autoLeave: parsed.autoLeave,
    autoBalls: parsed.autoBalls,
    autoCycles: parsed.autoCycles,
    autoMissedCycles: Array.isArray(rawObj.autoMissedCycles) ? rawObj.autoMissedCycles : [],
    autoCycleTimestamps: parsed.autoCycleTimestamps,
    autoCycleTimeSec: parsed.autoCycleTimeSec,
    autoPark: parsed.autoPark,
    teleopCycles: parsed.teleopCycles,
    teleopMissedCycles: parsed.teleopMissedCycles,
    teleopCycleTimestamps: parsed.teleopCycleTimestamps,
    predictCycleTimeSec: parsed.predictCycleTimeSec,
    teleopPark: parsed.endgame.teleopPark,
    flowerNectars: parsed.endgame.flowerNectars,
    flowerBottomBonusCount: parsed.endgame.flowerBottomBonusCount,
    flowerPollens: parsed.endgame.flowerPollens,
    gardenBalls: parsed.endgame.gardenBalls,
    flowerDescore: parsed.endgame.flowerDescore,
    g410EarlyFlowerFoul: parsed.endgame.g410EarlyFlowerFoul,
    customFields: rawObj.customFields && typeof rawObj.customFields === 'object' ? rawObj.customFields : {},
    autoScore: rec.autoScore,
    teleopScore: rec.teleopScore,
    endgameScore: rec.endgameScore,
    hasStructuredAuto: parsed.autoLeave || parsed.autoBalls > 0 || parsed.autoPark,
    hasStructuredTeleop: parsed.teleopCycles.length > 0,
    hasStructuredEndgame:
      parsed.endgame.teleopPark ||
      parsed.endgame.flowerNectars > 0 ||
      parsed.endgame.flowerBottomBonusCount > 0 ||
      parsed.endgame.flowerPollens > 0 ||
      parsed.endgame.gardenBalls > 0
  }
}

export function findTargetMatchRecord(
  records: ScoutingRecord[],
  eventId: string,
  action: TurboParsedAction,
  userId: string
): ScoutingRecord | undefined {
  const active = records.filter(r => !r.isDeleted && (!eventId || r.eventId === eventId))
  if (typeof action.recordId === 'string' && action.recordId.trim()) {
    return active.find(r => r.id === action.recordId.trim())
  }
  const matchNum = Number(action.matchNumber)
  const teamNum = Number(action.teamNumber)
  if (!Number.isFinite(matchNum) || matchNum <= 0 || !Number.isFinite(teamNum) || teamNum <= 0) {
    return undefined
  }
  const targetLevel = action.tournamentLevel ? normalizeTournamentLevel(String(action.tournamentLevel)) : null
  const rawSeries = action.series ?? action.matchSeries
  const hasSeries = rawSeries !== undefined && rawSeries !== null && rawSeries !== ''
  const targetSeries = hasSeries
    ? normalizeMatchSeries(rawSeries, targetLevel || 'PLAYOFF')
    : null

  const candidates = active.filter(r => {
    if (r.matchNumber !== matchNum || r.teamNumber !== teamNum) return false
    if (targetLevel && getRecordTournamentLevel(r) !== targetLevel) return false
    if (targetSeries !== null && getRecordMatchSeries(r) !== targetSeries) return false
    return true
  })
  return candidates.find(r => r.scoutId === userId) || candidates[0]
}

/**
 * Executes a read-only query tool without mutating any state or recording Undo entries.
 */
export function executeReadTool(params: {
  eventId: string
  name: string
  args: Record<string, unknown>
}): { ok: boolean; data?: unknown; error?: string } {
  const { eventId, name, args } = params
  const eventStore = useEventStore()
  const recordStore = useRecordStore()
  const pitStore = usePitScoutStore()
  const scheduleStore = useScheduleStore()
  const customFieldsStore = useCustomFieldsStore()
  const aiStore = useAiStore()
  const playoffStore = usePlayoffStore()

  const evt =
    eventStore.events.find(e => e.id === eventId) ||
    (eventStore.currentEvent?.id === eventId ? eventStore.currentEvent : null)
  const activeRecords = recordStore.records.filter(r => !r.isDeleted && (!eventId || !r.eventId || r.eventId === eventId))
  const activePits = pitStore.activeRecords.filter(p => !eventId || !p.eventId || p.eventId === eventId)
  const eventTags = recordStore.teamTags.filter(t => !eventId || !t.eventId || t.eventId === eventId)
  const eventSchedules = scheduleStore.schedules.filter(s => !eventId || !s.eventId || s.eventId === eventId)
  const eventFields = customFieldsStore.getFields(eventId)
  const rankings = !recordStore.currentEventId || recordStore.currentEventId === eventId ? recordStore.rankings : []
  const bannedTeams = !recordStore.currentEventId || recordStore.currentEventId === eventId ? recordStore.bannedTeams : []

  switch (name) {
    case 'get_event_overview': {
      return {
        ok: true,
        data: {
          event: evt
            ? { id: evt.id, name: evt.name, ftcYear: evt.ftcYear, ftcEventCode: evt.ftcEventCode }
            : { id: eventId },
          myTeamNumber: aiStore.getMyTeamNumber(eventId),
          counts: {
            activeMatchRecords: activeRecords.length,
            rankedTeams: rankings.length,
            pitProfiles: activePits.length,
            scheduledMatches: eventSchedules.length,
            tags: eventTags.length,
            customFields: eventFields.filter(f => f.isActive).length
          },
          bannedTeams,
          topRankings: rankings.slice(0, 12).map(r => ({
            teamNumber: r.teamNumber,
            matchCount: r.matchCount,
            avgRating: r.avgRating,
            maxScore: r.maxScore,
            spNpOpr: r.spNpOpr,
            predictCycleTime: r.predictCycleTime,
            avgMobilityRpPts: r.avgMobilityRpPts,
            brokenCount: r.brokenCount,
            advancementStatus: r.advancementStatus
          })),
          customFields: eventFields.map(f => ({
            id: f.id,
            fieldKey: f.fieldKey,
            name: f.name,
            target: f.target,
            fieldType: f.fieldType,
            isActive: f.isActive
          }))
        }
      }
    }

    case 'get_team_profile': {
      const teamNumber = Math.round(toFiniteNumber(args.teamNumber, 0))
      if (teamNumber <= 0) {
        return { ok: false, error: 'Valid positive integer teamNumber is required' }
      }
      const teamMatches = activeRecords.filter(r => r.teamNumber === teamNumber)
      const pitRecord = activePits.find(p => p.teamNumber === teamNumber) || null
      const ranking = rankings.find(r => r.teamNumber === teamNumber) || null
      const tags = eventTags.filter(t => t.teamNumber === teamNumber)
      const brag = calculateBragIndex(pitRecord, teamMatches)

      const activeFields = eventFields.filter(f => f.isActive)
      const matchFields = activeFields.filter(f => f.target === 'MATCH')
      const teamFields = activeFields.filter(f => f.target === 'TEAM')
      const customMetrics = [
        ...(teamMatches.length > 0 && matchFields.length > 0
          ? computeTeamMatchCustomMetrics(matchFields, teamMatches, activeFields)
          : []),
        ...(teamFields.length > 0
          ? computeTeamFormulaMetrics(teamFields, {
              rankingRow: ranking || undefined,
              pitRecord: pitRecord || undefined,
              matchRecords: teamMatches,
              allFields: activeFields
            })
          : [])
      ]
        .filter(m => !m.error)
        .map(m => ({
          fieldKey: m.definition.fieldKey,
          name: m.definition.name,
          value: m.aggregatedDisplay ?? m.avg ?? m.rate
        }))

      return {
        ok: true,
        data: {
          teamNumber,
          isBanned: bannedTeams.includes(teamNumber),
          ranking,
          brag,
          pitRecord,
          tags: tags.map(t => ({ id: t.id, tag: t.tag, color: t.color, createdBy: t.createdBy })),
          customMetrics,
          matchRecords: teamMatches.map(r => ({
            id: r.id,
            matchNumber: r.matchNumber,
            tournamentLevel: getRecordTournamentLevel(r),
            series: getRecordMatchSeries(r),
            scoutId: r.scoutId,
            scoutName: r.scoutName,
            autoScore: r.autoScore,
            teleopScore: r.teleopScore,
            endgameScore: r.endgameScore,
            totalScore: r.totalScore,
            isBroken: r.isBroken,
            notes: r.notes,
            version: r.version
          }))
        }
      }
    }

    case 'search_records': {
      const teamFilter = args.teamNumber != null ? Math.round(toFiniteNumber(args.teamNumber, 0)) : null
      const matchFilter = args.matchNumber != null ? Math.round(toFiniteNumber(args.matchNumber, 0)) : null
      const levelFilter = args.tournamentLevel ? normalizeTournamentLevel(String(args.tournamentLevel)) : null
      const seriesFilter = args.series != null ? normalizeMatchSeries(args.series, levelFilter || 'PLAYOFF') : null
      const scoutFilter = typeof args.scoutName === 'string' && args.scoutName.trim() ? args.scoutName.trim().toLowerCase() : null
      const brokenOnly = Boolean(args.brokenOnly)
      const limit = clampInt(args.limit ?? 20, 1, 50)

      const matched = activeRecords.filter(r => {
        if (teamFilter && r.teamNumber !== teamFilter) return false
        if (matchFilter && r.matchNumber !== matchFilter) return false
        if (levelFilter && getRecordTournamentLevel(r) !== levelFilter) return false
        if (seriesFilter !== null && getRecordMatchSeries(r) !== seriesFilter) return false
        if (scoutFilter && !(r.scoutName || '').toLowerCase().includes(scoutFilter)) return false
        if (brokenOnly && !r.isBroken) return false
        return true
      })

      return {
        ok: true,
        data: {
          totalMatched: matched.length,
          returnedCount: Math.min(limit, matched.length),
          records: matched.slice(0, limit).map(r => ({
            id: r.id,
            matchNumber: r.matchNumber,
            tournamentLevel: getRecordTournamentLevel(r),
            series: getRecordMatchSeries(r),
            teamNumber: r.teamNumber,
            scoutId: r.scoutId,
            scoutName: r.scoutName,
            autoScore: r.autoScore,
            teleopScore: r.teleopScore,
            endgameScore: r.endgameScore,
            totalScore: r.totalScore,
            isBroken: r.isBroken,
            notes: r.notes,
            version: r.version
          }))
        }
      }
    }

    case 'get_schedule': {
      const teamFilter = args.teamNumber != null ? Math.round(toFiniteNumber(args.teamNumber, 0)) : null
      const matchFilter = args.matchNumber != null ? Math.round(toFiniteNumber(args.matchNumber, 0)) : null
      const levelFilter = args.tournamentLevel ? normalizeTournamentLevel(String(args.tournamentLevel)) : null
      const limit = clampInt(args.limit ?? 30, 1, 60)

      const filtered = eventSchedules.filter(s => {
        if (matchFilter && s.matchNumber !== matchFilter) return false
        if (levelFilter && normalizeTournamentLevel(s.tournamentLevel) !== levelFilter) return false
        if (teamFilter && ![s.red1, s.red2, s.blue1, s.blue2].includes(teamFilter)) return false
        return true
      })

      return {
        ok: true,
        data: {
          totalMatched: filtered.length,
          matches: filtered.slice(0, limit).map(s => {
            const lvl = normalizeTournamentLevel(s.tournamentLevel)
            const ser = normalizeMatchSeries(s.series, lvl)
            const assignments: Record<string, string | null> = {}
            for (const st of ['red1', 'red2', 'blue1', 'blue2'] as const) {
              const a = scheduleStore.getStationAssignment(s.matchNumber, st, lvl, ser)
              assignments[st] = a?.scoutName || a?.scoutId || null
            }
            return {
              matchNumber: s.matchNumber,
              tournamentLevel: lvl,
              series: ser,
              badge: formatMatchBadge(s),
              red1: s.red1,
              red2: s.red2,
              blue1: s.blue1,
              blue2: s.blue2,
              scoreRedFinal: s.scoreRedFinal ?? null,
              scoreBlueFinal: s.scoreBlueFinal ?? null,
              assignments
            }
          })
        }
      }
    }

    case 'get_playoff_state': {
      if (eventId && playoffStore.currentEventId !== eventId) {
        playoffStore.loadEventState(eventId)
      }
      return {
        ok: true,
        data: {
          bracketSize: playoffStore.bracketSize,
          allianceSize: playoffStore.allianceSize,
          viewMode: playoffStore.viewMode,
          highlightedAlliance: playoffStore.highlightedAlliance,
          officialSyncStatus: playoffStore.officialSyncStatus,
          lastOfficialSyncAt: playoffStore.lastOfficialSyncAt,
          alliances: playoffStore.alliances,
          overrides: playoffStore.overrides,
          scenarios: playoffStore.scenarios.map(s => ({
            id: s.id,
            name: s.name,
            bracketSize: s.bracketSize,
            allianceSize: s.allianceSize
          })),
          projections: playoffStore.projections.map(p => ({
            matchId: p.matchId,
            roundLabel: p.node.roundLabel,
            redAllianceNumber: p.redAllianceNumber,
            blueAllianceNumber: p.blueAllianceNumber,
            redTeams: p.redTeams,
            blueTeams: p.blueTeams,
            redWinProb: p.redWinProb,
            blueWinProb: p.blueWinProb,
            effectiveWinner: p.effectiveWinner,
            sourceState: p.sourceState,
            isPlayable: p.isPlayable,
            isSkippedReset: Boolean(p.isSkippedReset),
            officialResult: p.officialResult || null
          })),
          simulation: playoffStore.simulation,
          swingMatches: playoffStore.swingMatches
        }
      }
    }

    default:
      return { ok: false, error: `Unknown read tool: ${name}` }
  }
}

/**
 * Validates every mutation in a batch BEFORE any store/API mutation executes.
 * Tracks simulated bracketSize/allianceSize across sequential playoff_* calls in the same batch.
 */
function preflightValidateBatch(
  actions: TurboParsedAction[],
  ctx: {
    eventId: string
    userId: string
    isHost: boolean
    isZh: boolean
  }
): Array<{ index: number; type: string; summary: string; error: string }> {
  const { eventId, userId, isHost, isZh } = ctx
  const recordStore = useRecordStore()
  const customFieldsStore = useCustomFieldsStore()
  const playoffStore = usePlayoffStore()

  let simBracketSize: BracketSize = playoffStore.bracketSize
  let simAllianceSize: AllianceSize = playoffStore.allianceSize
  let playoffNeedsEnsure = true
  let hasPriorPlayoffTopologyEdit = false

  const ensureSimPlayoff = () => {
    if (playoffNeedsEnsure) {
      if (eventId && playoffStore.currentEventId !== eventId) {
        playoffStore.loadEventState(eventId)
      }
      simBracketSize = playoffStore.bracketSize
      simAllianceSize = playoffStore.allianceSize
      playoffNeedsEnsure = false
    }
  }

  // Why: mirror sequential custom-field mutations during atomic preflight validation (just like
  // simBracketSize/simAllianceSize above) so valid same-batch create -> update -> delete chains
  // resolve by fieldKey instead of failing against the pre-batch store snapshot.
  let simCustomFields: CustomFieldDefinition[] | null = null
  const getSimCustomFields = (): CustomFieldDefinition[] => {
    if (simCustomFields === null) {
      simCustomFields = customFieldsStore.getFields(eventId).map(f => ({ ...f }))
    }
    return simCustomFields
  }

  // Why: mirror sequential match-record mutations during atomic preflight validation so
  // same-batch create -> update/delete resolves cleanly, while duplicate deletes or
  // delete -> update fail upfront with zero mutations applied instead of throwing at runtime.
  let simMatchRecords: ScoutingRecord[] | null = null
  const getSimMatchRecords = (): ScoutingRecord[] => {
    if (simMatchRecords === null) {
      simMatchRecords = recordStore.records.map(r => ({ ...r }))
    }
    return simMatchRecords
  }

  const errors: Array<{ index: number; type: string; summary: string; error: string }> = []

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]!
    const summary = summarizeToolAction(action.type, action, isZh ? 'zh' : 'en')

    switch (action.type) {
      case 'add_tag': {
        const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
        const tag = String(action.tag || '').trim()
        if (teamNumber <= 0 || !tag) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '缺少有效队号或标签名' : 'Invalid teamNumber or tag' })
        } else if (tag.includes('.') || tag.length > 30) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '标签长度需在 1-30 字符且不能包含 "."' : 'Tag must be 1-30 chars without "."' })
        }
        break
      }

      case 'remove_tag': {
        const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
        const tag = String(action.tag || '').trim()
        if (teamNumber <= 0 || !tag) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '缺少有效队号或标签名' : 'Invalid teamNumber or tag' })
          break
        }
        const existingTag = recordStore.teamTags.find(
          t => (!t.eventId || t.eventId === eventId) && t.teamNumber === teamNumber && t.tag.toLowerCase() === tag.toLowerCase()
        )
        if (existingTag && !isHost && existingTag.createdBy && existingTag.createdBy !== userId) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh ? '权限不足：仅标签创建者或赛事 Host 可删除他人标签' : 'Permission denied: only tag creator or event Host can remove this tag'
          })
        }
        break
      }

      case 'create_match_record': {
        const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
        const matchNumber = Math.round(toFiniteNumber(action.matchNumber, 0))
        if (teamNumber <= 0 || matchNumber <= 0) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '缺少有效场次号或队号' : 'Invalid matchNumber or teamNumber' })
          break
        }
        const built = buildMatchRawDataAndScores(action)
        getSimMatchRecords().push({
          id: `__staged_rec_${i}`,
          eventId,
          scoutId: userId,
          scoutName: '',
          matchNumber: built.matchNumber,
          teamNumber: built.teamNumber,
          autoScore: built.autoScore,
          teleopScore: built.teleopScore,
          endgameScore: built.endgameScore,
          totalScore: built.totalScore,
          notes: built.notes,
          rawData: built.rawData,
          syncStatus: 'PENDING',
          createdAt: '',
          updatedAt: '',
          isBroken: built.isBroken,
          isDeleted: false,
          version: 0
        })
        break
      }

      case 'update_match_record':
      case 'delete_match_record': {
        const stagedRecords = getSimMatchRecords()
        const target = findTargetMatchRecord(stagedRecords, eventId, action, userId)
        if (!target) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '未找到匹配的比赛记录' : 'Target match record not found' })
        } else if (!isHost && target.scoutId && target.scoutId !== userId) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? '权限不足：非 Host 只能修改/删除本人提交的记录'
              : 'Permission denied: only the record author or event Host can edit/delete this record'
          })
        } else if (action.type === 'update_match_record') {
          const patch = action.patch && typeof action.patch === 'object' ? action.patch : action
          const built = buildMatchRawDataAndScores(patch, extractExistingMatchRaw(target))
          target.matchNumber = built.matchNumber
          target.teamNumber = built.teamNumber
          target.autoScore = built.autoScore
          target.teleopScore = built.teleopScore
          target.endgameScore = built.endgameScore
          target.totalScore = built.totalScore
          target.notes = built.notes
          target.rawData = built.rawData
          target.isBroken = built.isBroken
        } else {
          target.isDeleted = true
        }
        break
      }

      case 'upsert_pit_record': {
        const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
        if (teamNumber <= 0 || teamNumber > 9999999) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '缺少有效队号' : 'Invalid teamNumber' })
        }
        break
      }

      case 'ban_team':
      case 'unban_team': {
        const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
        if (!isHost) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '权限不足：仅赛事 Host 可操作禁选名单' : 'Permission denied: only event Host can manage banned teams' })
        } else if (teamNumber <= 0) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '无效队号' : 'Invalid teamNumber' })
        }
        break
      }

      case 'assign_scout': {
        const matchNumber = Math.round(toFiniteNumber(action.matchNumber, 0))
        const station = String(action.station || '').toLowerCase() as StationType
        if (!isHost) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '权限不足：仅赛事 Host 可调整排班' : 'Permission denied: only event Host can modify scout assignments' })
        } else if (matchNumber <= 0 || !VALID_STATIONS.has(station)) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '无效场次号或工位 (red1/red2/blue1/blue2)' : 'Invalid matchNumber or station' })
        }
        break
      }

      case 'set_my_team':
        break

      case 'create_custom_field': {
        if (!isHost) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '权限不足：仅赛事 Host 可管理自定义字段' : 'Permission denied: only event Host can manage custom fields' })
          break
        }
        const name = String(action.name || '').trim().slice(0, 100)
        const target = String(action.target || 'MATCH').toUpperCase() as CustomFieldTarget
        const rawFieldType = String(action.fieldType || (target === 'TEAM' ? 'formula' : 'number')).toLowerCase() as CustomFieldType
        if (!name || !VALID_TARGETS.has(target) || !VALID_FIELD_TYPES.has(rawFieldType)) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '字段名、target 或 fieldType 无效' : 'Invalid name, target, or fieldType' })
          break
        }
        const fieldType: CustomFieldType = target === 'TEAM' ? 'formula' : rawFieldType
        const rawKey = String(action.fieldKey || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100)
        const fieldKey = rawKey || `field_${i}`
        const phase = VALID_PHASES.has(action.phase) ? (action.phase as CustomFieldPhase) : 'overall'
        const formulaExpr = fieldType === 'formula' ? String(action.formulaExpr || '').trim() : null
        const stagedFields = getSimCustomFields()
        if (stagedFields.some(f => f.target === target && f.fieldKey.toLowerCase() === fieldKey.toLowerCase())) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? `自定义字段 key "${fieldKey}" 在 ${target} 下已存在`
              : `Field key "${fieldKey}" already exists for target ${target}`
          })
          break
        }
        if (fieldType === 'formula') {
          if (!formulaExpr) {
            errors.push({ index: i, type: action.type, summary, error: isZh ? 'formula 类型必须提供 formulaExpr' : 'formulaExpr is required for formula fieldType' })
            break
          }
          const check = validateFormulaGraph({ target, fieldKey, fieldType: 'formula', formulaExpr }, stagedFields)
          if (!check.valid) {
            errors.push({ index: i, type: action.type, summary, error: check.error || check.errorCode || 'Invalid formula' })
            break
          }
        }
        stagedFields.push({
          id: `__staged_cf_${i}`,
          eventId,
          target,
          phase,
          name,
          fieldKey,
          fieldType,
          required: Boolean(action.required),
          formulaExpr,
          orderSeq: stagedFields.length,
          isActive: action.isActive !== false
        })
        break
      }

      case 'update_custom_field': {
        if (!isHost) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '权限不足：仅赛事 Host 可管理自定义字段' : 'Permission denied: only event Host can manage custom fields' })
          break
        }
        const stagedFields = getSimCustomFields()
        const resolved = resolveTargetCustomField(stagedFields, action, isZh)
        if (!resolved.field) {
          errors.push({ index: i, type: action.type, summary, error: resolved.error! })
          break
        }
        const targetIdx = resolved.index
        const targetField = resolved.field
        const patch = action.patch && typeof action.patch === 'object' ? action.patch : action
        if (targetField.target === 'TEAM' && patch.fieldType !== undefined && String(patch.fieldType).toLowerCase() !== 'formula') {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? 'TEAM 目标自定义字段必须为 formula 类型'
              : "TEAM custom fields must have fieldType 'formula'"
          })
          break
        }
        const nextType: CustomFieldType = targetField.target === 'TEAM'
          ? 'formula'
          : (VALID_FIELD_TYPES.has(patch.fieldType) ? (patch.fieldType as CustomFieldType) : targetField.fieldType)
        const nextExpr = patch.formulaExpr !== undefined ? String(patch.formulaExpr || '').trim() : targetField.formulaExpr
        if (nextType === 'formula') {
          if (!nextExpr) {
            errors.push({ index: i, type: action.type, summary, error: isZh ? 'formula 类型必须提供 formulaExpr' : 'formulaExpr is required for formula fieldType' })
            break
          }
          const check = validateFormulaGraph(
            { ...targetField, ...patch, id: targetField.id, target: targetField.target, fieldType: 'formula', formulaExpr: nextExpr },
            stagedFields
          )
          if (!check.valid) {
            errors.push({ index: i, type: action.type, summary, error: check.error || check.errorCode || 'Invalid formula' })
            break
          }
        }
        stagedFields[targetIdx] = {
          ...targetField,
          name: patch.name !== undefined ? (String(patch.name).trim().slice(0, 100) || targetField.name) : targetField.name,
          fieldType: nextType,
          formulaExpr: nextType === 'formula' ? nextExpr : null
        }
        break
      }

      case 'delete_custom_field': {
        if (!isHost) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '权限不足：仅赛事 Host 可管理自定义字段' : 'Permission denied: only event Host can manage custom fields' })
          break
        }
        const stagedFields = getSimCustomFields()
        const resolved = resolveTargetCustomField(stagedFields, action, isZh)
        if (!resolved.field) {
          errors.push({ index: i, type: action.type, summary, error: resolved.error! })
        } else {
          stagedFields.splice(resolved.index, 1)
        }
        break
      }

      case 'playoff_configure': {
        ensureSimPlayoff()
        const hasBracket = action.bracketSize !== undefined
        const hasAlliance = action.allianceSize !== undefined
        if (!hasBracket && !hasAlliance) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '必须提供 bracketSize (4|6|8) 或 allianceSize (2|3)' : 'Must provide bracketSize (4|6|8) or allianceSize (2|3)' })
          break
        }
        if (hasBracket && (typeof action.bracketSize !== 'number' || !VALID_BRACKET_SIZES.has(action.bracketSize as BracketSize))) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '无效的 bracketSize：仅支持 4、6 或 8' : 'Invalid bracketSize: expected 4, 6, or 8' })
          break
        }
        if (hasAlliance && (typeof action.allianceSize !== 'number' || !VALID_ALLIANCE_SIZES.has(action.allianceSize as AllianceSize))) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '无效的 allianceSize：仅支持 2 或 3' : 'Invalid allianceSize: expected 2 or 3' })
          break
        }
        if (hasBracket) simBracketSize = action.bracketSize as BracketSize
        if (hasAlliance) simAllianceSize = action.allianceSize as AllianceSize
        hasPriorPlayoffTopologyEdit = true
        break
      }

      case 'playoff_set_alliance': {
        ensureSimPlayoff()
        if (
          action.autoPick ||
          action.autoSeed ||
          action.autoFill ||
          String(action.mode || '').toLowerCase() === 'auto'
        ) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? '严禁自动选联盟或自动排种子：必须由用户明确指定队号'
              : 'Auto-picking or auto-seeding alliances is strictly forbidden: explicit user-provided team numbers are required'
          })
          break
        }
        const allianceNumber = action.allianceNumber
        if (typeof allianceNumber !== 'number' || !Number.isInteger(allianceNumber) || allianceNumber < 1 || allianceNumber > simBracketSize) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? `无效联盟号：需为 1..${simBracketSize} 的整数` : `Invalid allianceNumber: expected integer 1..${simBracketSize}` })
          break
        }
        if (!Array.isArray(action.teams) || action.teams.length < 1) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? 'teams 必须包含至少 1 个由用户明确指定的正整数队号（禁止空数组或自动选队）'
              : 'teams must contain at least 1 explicit positive integer team number (no empty array or auto-pick)'
          })
          break
        }
        if (action.teams.length > simAllianceSize) {
          errors.push({
            index: i,
            type: action.type,
            summary,
            error: isZh
              ? `当前为 ${simAllianceSize} 机联盟，最多只能设置 ${simAllianceSize} 支队伍`
              : `Current allianceSize is ${simAllianceSize}; received ${action.teams.length} teams`
          })
          break
        }
        const seenTeams = new Set<number>()
        let teamErr: string | null = null
        for (const rawTeam of action.teams) {
          if (typeof rawTeam !== 'number' || !Number.isInteger(rawTeam) || rawTeam < 1 || rawTeam > 9999999) {
            teamErr = isZh ? 'teams 中所有队号必须为有效正整数' : 'All entries in teams must be positive integer team numbers'
            break
          }
          if (seenTeams.has(rawTeam)) {
            teamErr = isZh ? `联盟内存在重复队号 #${rawTeam}` : `Duplicate team #${rawTeam} within alliance`
            break
          }
          seenTeams.add(rawTeam)
        }
        if (teamErr) {
          errors.push({ index: i, type: action.type, summary, error: teamErr })
          break
        }
        if (action.starterIndices !== undefined) {
          if (
            !Array.isArray(action.starterIndices) ||
            action.starterIndices.length !== 2 ||
            typeof action.starterIndices[0] !== 'number' ||
            typeof action.starterIndices[1] !== 'number' ||
            !Number.isInteger(action.starterIndices[0]) ||
            !Number.isInteger(action.starterIndices[1]) ||
            action.starterIndices[0] < 0 ||
            action.starterIndices[1] < 0 ||
            action.starterIndices[0] >= action.teams.length ||
            action.starterIndices[1] >= action.teams.length ||
            action.starterIndices[0] === action.starterIndices[1]
          ) {
            errors.push({
              index: i,
              type: action.type,
              summary,
              error: isZh ? '无效的 starterIndices：需为两个互不相同的有效阵容下标' : 'Invalid starterIndices: expected two distinct valid indices within teams'
            })
            break
          }
        }
        hasPriorPlayoffTopologyEdit = true
        break
      }

      case 'playoff_set_match_winner': {
        ensureSimPlayoff()
        const matchId = typeof action.matchId === 'string' ? action.matchId.trim().toUpperCase() : ''
        const simTemplate = getPlayoffBracketTemplate(simBracketSize)
        if (!matchId || !simTemplate.some(n => n.id === matchId)) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? `当前赛制下未找到场次 ${matchId || '(空)'}` : `Unknown matchId "${matchId}" for current bracket` })
          break
        }
        const rawWinner = action.winner
        if (rawWinner === undefined) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '缺少 winner 参数 (red|blue|auto|official|null)' : 'Missing winner (expected red|blue|auto|official|null)' })
          break
        }
        if (rawWinner !== null) {
          if (typeof rawWinner !== 'string') {
            errors.push({ index: i, type: action.type, summary, error: isZh ? '无效的 winner：需为 red|blue|auto|official|null' : 'Invalid winner: expected red|blue|auto|official|null' })
            break
          }
          const normalizedWinner = rawWinner.trim().toLowerCase()
          if (normalizedWinner !== 'red' && normalizedWinner !== 'blue' && normalizedWinner !== 'auto' && normalizedWinner !== 'official') {
            errors.push({ index: i, type: action.type, summary, error: isZh ? `无效的 winner "${rawWinner}"：需为 red|blue|auto|official|null` : `Invalid winner "${rawWinner}": expected red|blue|auto|official|null` })
            break
          }
          if ((normalizedWinner === 'red' || normalizedWinner === 'blue') && !hasPriorPlayoffTopologyEdit) {
            const targetProj = playoffStore.projections.find(p => p.matchId === matchId)
            if (targetProj?.isSkippedReset) {
              errors.push({
                index: i,
                type: action.type,
                summary,
                error: isZh
                  ? `${matchId} 为条件加赛 (Bracket Reset)，由于 Final 1 已由胜者组冠军获胜，该场次已跳过且无需进行`
                  : `${matchId} is a skipped Bracket Reset (Upper bracket champion already won Final 1)`
              })
            } else if (targetProj?.node.isReset && !targetProj.isPlayable) {
              errors.push({
                index: i,
                type: action.type,
                summary,
                error: isZh
                  ? `${matchId} 为条件加赛 (Bracket Reset)，仅当败者组冠军赢得 Final 1 时才会触发`
                  : `${matchId} is a conditional Bracket Reset that is only playable when the Lower bracket champion wins Final 1`
              })
            }
          }
        }
        hasPriorPlayoffTopologyEdit = true
        break
      }

      case 'playoff_clear_overrides':
      case 'playoff_sync_official': {
        ensureSimPlayoff()
        hasPriorPlayoffTopologyEdit = true
        break
      }

      case 'playoff_switch_view': {
        ensureSimPlayoff()
        const rawView = typeof action.viewMode === 'string' ? action.viewMode.trim().toLowerCase() : ''
        if (!VALID_PLAYOFF_VIEW_MODES.has(rawView as PlayoffViewMode)) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '无效的 viewMode：需为 bracket|matrix|schedule|path' : 'Invalid viewMode: expected bracket|matrix|schedule|path' })
          break
        }
        if (action.highlightedAlliance !== undefined && action.highlightedAlliance !== null) {
          const ha = action.highlightedAlliance
          if (typeof ha !== 'number' || !Number.isInteger(ha) || ha < 1 || ha > simBracketSize) {
            errors.push({ index: i, type: action.type, summary, error: isZh ? `无效的高亮联盟号：需为 1..${simBracketSize} 或 null` : `Invalid highlightedAlliance: expected 1..${simBracketSize} or null` })
          }
        }
        break
      }

      case 'playoff_save_scenario': {
        ensureSimPlayoff()
        const rawName = typeof action.name === 'string' ? action.name.trim().slice(0, 80) : ''
        if (!rawName) {
          errors.push({ index: i, type: action.type, summary, error: isZh ? '必须提供非空方案名称 name' : 'Scenario name must be a non-empty string' })
        }
        break
      }

      default:
        errors.push({ index: i, type: action.type, summary, error: isZh ? `不支持的操作类型: ${action.type}` : `Unsupported action type: ${action.type}` })
    }
  }

  return errors
}

function buildCustomFieldUndoPayload(field: CustomFieldDefinition): Partial<CustomFieldDefinition> {
  return {
    name: field.name,
    target: field.target,
    phase: field.phase,
    fieldKey: field.fieldKey,
    fieldType: field.fieldType,
    required: field.required,
    defaultVal: field.defaultVal ?? null,
    optionsJson: field.optionsJson ?? (field.options ? JSON.stringify(field.options) : null),
    options: field.options ? clonePlain(field.options) : undefined,
    minVal: field.minVal ?? null,
    maxVal: field.maxVal ?? null,
    stepVal: field.stepVal ?? null,
    unit: field.unit ?? null,
    description: field.description ?? null,
    configJson: field.configJson ?? (field.config ? JSON.stringify(field.config) : null),
    config: field.config ? clonePlain(field.config) : undefined,
    formulaExpr: field.formulaExpr ?? null,
    aggregationMode: field.aggregationMode ?? 'avg',
    displayFormat: field.displayFormat ?? 'number',
    dependenciesJson: field.dependenciesJson ?? null,
    orderSeq: field.orderSeq,
    isActive: field.isActive
  }
}

/**
 * Executes an `AiTurnUndoSnapshot` in reverse order, respecting LWW version bumps,
 * `pitScout.softDeleteRecord`, `customFields` (`optionsJson`/`configJson`), and `playoff.restoreSnapshot`.
 */
export async function rollbackUndoSnapshot(
  snapshot: AiTurnUndoSnapshot
): Promise<{ ok: boolean; error?: string }> {
  const recordStore = useRecordStore()
  const pitStore = usePitScoutStore()
  const scheduleStore = useScheduleStore()
  const customFieldsStore = useCustomFieldsStore()
  const aiStore = useAiStore()
  const playoffStore = usePlayoffStore()
  // Why: when rolling back a create -> update -> delete chain in reverse order, re-creating the
  // deleted custom field yields a fresh server ID; remap subsequent update/delete entries to that ID
  // so rollback never hits 404 or leaves behind an orphaned recreated field.
  const remappedCustomFieldIds = new Map<string, string>()
  const resolveCurrentFieldId = (
    eventId: string,
    originalId: string,
    fieldKey?: string,
    target?: CustomFieldTarget
  ): string => {
    const mapped = remappedCustomFieldIds.get(originalId)
    if (mapped) return mapped
    const fields = customFieldsStore.getFields(eventId)
    if (fields.some(f => f.id === originalId)) return originalId
    if (fieldKey) {
      const byKey = fields.find(f => f.fieldKey === fieldKey && (!target || f.target === target))
      if (byKey) return byKey.id
    }
    return originalId
  }

  try {
    for (let i = snapshot.entries.length - 1; i >= 0; i--) {
      const entry = snapshot.entries[i]!
      switch (entry.kind) {
        case 'match_record_create': {
          const res = await recordStore.deleteRecord(entry.recordId)
          if (!res.success) {
            throw new Error(`Failed to soft-delete created match record ${entry.recordId}`)
          }
          break
        }
        case 'match_record_restore': {
          const current = recordStore.records.find(r => r.id === entry.record.id)
          const restored: ScoutingRecord = {
            ...clonePlain(entry.record),
            version: Math.max(current?.version || 0, entry.record.version || 0),
            isDeleted: false
          }
          await recordStore.addRecord(restored)
          break
        }
        case 'pit_record_delete': {
          await pitStore.softDeleteRecord(entry.eventId, entry.teamNumber)
          break
        }
        case 'pit_record_restore': {
          if (pitStore.currentEventId !== entry.record.eventId) {
            pitStore.currentEventId = entry.record.eventId
          }
          const current = pitStore.records.find(
            r => r.teamNumber === entry.record.teamNumber && (!r.eventId || r.eventId === entry.record.eventId)
          )
          const restored: PitScoutingRecord = {
            ...clonePlain(entry.record),
            version: Math.max(current?.version || 0, entry.record.version || 0),
            isDeleted: false
          }
          await pitStore.saveRecord(restored)
          break
        }
        case 'tag_add': {
          const res = await recordStore.addTag(entry.eventId, entry.teamNumber, entry.tag, entry.color, entry.isPreset)
          if (!res.success) {
            throw new Error(res.error || `Failed to restore tag "${entry.tag}"`)
          }
          break
        }
        case 'tag_remove': {
          const res = await recordStore.removeTag(entry.eventId, entry.teamNumber, entry.tag)
          if (!res.success) {
            throw new Error(res.error || `Failed to remove tag "${entry.tag}"`)
          }
          break
        }
        case 'ban_team': {
          if (entry.wasBanned) {
            await recordStore.banTeam(entry.eventId, entry.teamNumber)
          } else {
            await recordStore.unbanTeam(entry.eventId, entry.teamNumber)
          }
          break
        }
        case 'assign_scout': {
          await scheduleStore.assignStation(
            entry.eventId,
            entry.matchNumber,
            entry.station,
            entry.prevScoutId,
            entry.prevScoutName,
            true,
            entry.tournamentLevel,
            entry.series
          )
          break
        }
        case 'set_my_team': {
          aiStore.setMyTeamNumber(entry.eventId, entry.prevTeamNumber)
          break
        }
        case 'custom_field_delete': {
          const targetId = resolveCurrentFieldId(entry.eventId, entry.fieldId)
          await customFieldsStore.deleteField(entry.eventId, targetId)
          break
        }
        case 'custom_field_restore': {
          const payload = buildCustomFieldUndoPayload(entry.field)
          if (entry.existed) {
            const targetId = resolveCurrentFieldId(entry.eventId, entry.field.id, entry.field.fieldKey, entry.field.target)
            await customFieldsStore.updateField(entry.eventId, targetId, {
              ...payload,
              id: targetId,
              eventId: entry.field.eventId
            })
          } else {
            const recreated = await customFieldsStore.createField(entry.eventId, payload)
            if (entry.field.id && recreated?.id && recreated.id !== entry.field.id) {
              remappedCustomFieldIds.set(entry.field.id, recreated.id)
            }
          }
          break
        }
        case 'playoff_snapshot': {
          playoffStore.restoreSnapshot(entry.eventId, entry.snapshot as unknown as PersistedPlayoffState)
          break
        }
      }
    }
    return { ok: true }
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message ? String(err.message) : String(err)
    }
  }
}

/**
 * Atomic transactional execution for write & sandbox tool calls:
 * 1) Pre-flight validates every action before mutating any store/API (zero mutations on validation error).
 * 2) Captures an `UndoEntry` before each mutation `i`.
 * 3) If mutation `k` throws or fails at runtime, rolls back `k-1 .. 0` in reverse order.
 */
export async function executeAtomicToolBatch(
  params: TurboExecutionParams
): Promise<AtomicBatchExecutionResult> {
  const { eventId, actions, userId, username, isHost, locale } = params
  const isZh = isZhLocale(locale)
  const boundedActions = actions.slice(0, MAX_ACTIONS_PER_TURN)

  if (boundedActions.length === 0) {
    return { allSucceeded: true, rolledBack: false, results: [], toolOutputs: [] }
  }

  const preflightErrors = preflightValidateBatch(boundedActions, {
    eventId,
    userId,
    isHost,
    isZh
  })
  if (preflightErrors.length > 0) {
    const errByIdx = new Map(preflightErrors.map(e => [e.index, e]))
    const executedAt = new Date().toISOString()
    const results: AiTurboActionResult[] = boundedActions.map((act, idx) => {
      const err = errByIdx.get(idx)
      const tier = getToolCatalogEntry(act.type)?.riskTier || 'low_write'
      return {
        id: `turbo_${Date.now()}_${idx}`,
        ...(act.callId ? { callId: act.callId } : {}),
        type: act.type,
        status: 'error',
        riskTier: tier,
        summary: summarizeToolAction(act.type, act, locale),
        error: err ? err.error : (isZh ? '同批次前置校验未通过，未执行' : 'Skipped due to batch pre-flight validation error'),
        actedAsUsername: username,
        executedAt
      }
    })
    const toolOutputs = boundedActions.map((act, idx) => {
      const err = errByIdx.get(idx)
      return {
        callId: act.callId || `call_${idx}`,
        name: act.type,
        result: {
          ok: false,
          error: err ? err.error : 'Batch pre-flight validation failed; zero mutations applied'
        }
      }
    })
    return {
      allSucceeded: false,
      rolledBack: false,
      results,
      toolOutputs,
      error: preflightErrors.map(e => e.error).join('; ')
    }
  }

  const recordStore = useRecordStore()
  const pitStore = usePitScoutStore()
  const scheduleStore = useScheduleStore()
  const customFieldsStore = useCustomFieldsStore()
  const aiStore = useAiStore()
  const playoffStore = usePlayoffStore()

  const ensurePlayoffLoaded = () => {
    if (eventId && playoffStore.currentEventId !== eventId) {
      playoffStore.loadEventState(eventId)
    }
  }

  const results: AiTurboActionResult[] = []
  const toolOutputs: Array<{ callId: string; name: string; result: unknown }> = []
  const undoEntries: AiUndoEntry[] = []
  let capturedPlayoffSnapshotForBatch = false

  const capturePlayoffOnce = () => {
    ensurePlayoffLoaded()
    if (!capturedPlayoffSnapshotForBatch) {
      capturedPlayoffSnapshotForBatch = true
      undoEntries.push({
        kind: 'playoff_snapshot',
        eventId,
        snapshot: clonePlain(playoffStore.captureSnapshot(eventId)) as unknown as Record<string, unknown>
      })
    }
  }

  for (let i = 0; i < boundedActions.length; i++) {
    const action = boundedActions[i]!
    const actionId = `turbo_${Date.now()}_${i}`
    const callId = action.callId || `call_${i}`
    const executedAt = new Date().toISOString()
    const tier = getToolCatalogEntry(action.type)?.riskTier || 'low_write'

    const fail = (summary: string, error: string): AiTurboActionResult => ({
      id: actionId,
      ...(action.callId ? { callId: action.callId } : {}),
      type: action.type,
      status: 'error',
      riskTier: tier,
      summary,
      error,
      actedAsUsername: username,
      executedAt
    })

    const ok = (summary: string, detail?: string): AiTurboActionResult => ({
      id: actionId,
      ...(action.callId ? { callId: action.callId } : {}),
      type: action.type,
      status: 'success',
      riskTier: tier,
      summary,
      detail,
      actedAsUsername: username,
      executedAt
    })

    let failedErr: string | null = null
    let failedSummary = summarizeToolAction(action.type, action, locale)

    try {
      switch (action.type) {
        case 'add_tag': {
          const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
          const tag = String(action.tag || '').trim()
          const color = VALID_TAG_COLORS.has(String(action.color || '').toLowerCase())
            ? String(action.color).toLowerCase()
            : 'blue'
          const alreadyExists = recordStore.teamTags.find(
            t => (!t.eventId || t.eventId === eventId) && t.teamNumber === teamNumber && t.tag.toLowerCase() === tag.toLowerCase()
          )
          let pushedUndo = false
          if (!alreadyExists) {
            undoEntries.push({ kind: 'tag_remove', eventId, teamNumber, tag })
            pushedUndo = true
          } else if (alreadyExists.color !== color) {
            undoEntries.push({
              kind: 'tag_add',
              eventId,
              teamNumber,
              tag: alreadyExists.tag,
              color: alreadyExists.color,
              isPreset: alreadyExists.isPreset
            })
            pushedUndo = true
          }
          const res = await recordStore.addTag(eventId, teamNumber, tag, color)
          if (!res.success) {
            if (pushedUndo) undoEntries.pop()
            failedSummary = isZh ? `为 #${teamNumber} 添加标签「${tag}」` : `Add tag "${tag}" to #${teamNumber}`
            failedErr = res.error || 'Failed to add tag'
          } else {
            const summary = isZh ? `已为 #${teamNumber} 添加标签「${res.tag?.tag || tag}」` : `Added tag "${res.tag?.tag || tag}" to #${teamNumber}`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, summary, tag: res.tag } })
          }
          break
        }

        case 'remove_tag': {
          const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
          const tag = String(action.tag || '').trim()
          const existingTag = recordStore.teamTags.find(
            t => (!t.eventId || t.eventId === eventId) && t.teamNumber === teamNumber && t.tag.toLowerCase() === tag.toLowerCase()
          )
          if (existingTag) {
            undoEntries.push({
              kind: 'tag_add',
              eventId,
              teamNumber,
              tag: existingTag.tag,
              color: existingTag.color,
              isPreset: existingTag.isPreset
            })
          }
          const res = await recordStore.removeTag(eventId, teamNumber, tag)
          if (!res.success) {
            if (existingTag) undoEntries.pop()
            failedSummary = isZh ? `移除 #${teamNumber} 标签「${tag}」` : `Remove tag "${tag}" on #${teamNumber}`
            failedErr = res.error || 'Failed to remove tag'
          } else {
            const summary = isZh ? `已移除 #${teamNumber} 标签「${tag}」` : `Removed tag "${tag}" from #${teamNumber}`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          }
          break
        }

        case 'create_match_record': {
          const built = buildMatchRawDataAndScores(action)
          const nowIso = new Date().toISOString()
          const id =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
          const newRec: ScoutingRecord = {
            id,
            eventId,
            scoutId: userId,
            scoutName: username,
            matchNumber: built.matchNumber,
            teamNumber: built.teamNumber,
            autoScore: built.autoScore,
            teleopScore: built.teleopScore,
            endgameScore: built.endgameScore,
            totalScore: built.totalScore,
            notes: built.notes,
            rawData: built.rawData,
            syncStatus: 'PENDING',
            createdAt: nowIso,
            updatedAt: nowIso,
            isBroken: built.isBroken,
            version: 0
          }
          undoEntries.push({ kind: 'match_record_create', recordId: id })
          await recordStore.addRecord(newRec)
          const summary = isZh
            ? `已新增 M${built.matchNumber} #${built.teamNumber} 比赛记录（总分 ${built.totalScore}）`
            : `Created M${built.matchNumber} #${built.teamNumber} match record (Total ${built.totalScore})`
          const detail = `Auto ${built.autoScore} / TeleOp ${built.teleopScore} / Endgame ${built.endgameScore}`
          results.push(ok(summary, detail))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, id, summary, totalScore: built.totalScore } })
          break
        }

        case 'update_match_record': {
          const target = findTargetMatchRecord(recordStore.records, eventId, action, userId)
          if (!target) {
            failedSummary = isZh ? '更新比赛记录' : 'Update match record'
            failedErr = isZh ? '未找到匹配的比赛记录' : 'Target match record not found'
            break
          }
          undoEntries.push({ kind: 'match_record_restore', record: clonePlain(target) })
          const patch = action.patch && typeof action.patch === 'object' ? action.patch : action
          const existingRaw = extractExistingMatchRaw(target)
          const built = buildMatchRawDataAndScores(patch, existingRaw)
          const updatedRec: ScoutingRecord = {
            ...target,
            matchNumber: built.matchNumber,
            teamNumber: built.teamNumber,
            autoScore: built.autoScore,
            teleopScore: built.teleopScore,
            endgameScore: built.endgameScore,
            totalScore: built.totalScore,
            notes: built.notes,
            rawData: built.rawData,
            isBroken: built.isBroken
          }
          await recordStore.updateRecord(updatedRec)
          const summary = isZh
            ? `已更新 M${updatedRec.matchNumber} #${updatedRec.teamNumber} 记录（总分 ${updatedRec.totalScore}）`
            : `Updated M${updatedRec.matchNumber} #${updatedRec.teamNumber} (Total ${updatedRec.totalScore})`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, id: updatedRec.id, summary, totalScore: updatedRec.totalScore } })
          break
        }

        case 'delete_match_record': {
          const target = findTargetMatchRecord(recordStore.records, eventId, action, userId)
          if (!target) {
            failedSummary = isZh ? '删除比赛记录' : 'Delete match record'
            failedErr = isZh ? '未找到匹配的比赛记录' : 'Target match record not found'
            break
          }
          undoEntries.push({ kind: 'match_record_restore', record: clonePlain(target) })
          const res = await recordStore.deleteRecord(target.id)
          if (!res.success) {
            undoEntries.pop()
            failedSummary = isZh ? `删除 M${target.matchNumber} #${target.teamNumber} 记录` : `Delete M${target.matchNumber} #${target.teamNumber}`
            failedErr = 'Delete failed'
          } else {
            const summary = isZh
              ? `已删除 M${target.matchNumber} #${target.teamNumber} 记录`
              : `Deleted M${target.matchNumber} #${target.teamNumber} record`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, id: target.id, summary } })
          }
          break
        }

        case 'upsert_pit_record': {
          const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
          const patch = action.patch && typeof action.patch === 'object' ? action.patch : action
          const existing = pitStore.activeRecords.find(p => p.teamNumber === teamNumber && (!p.eventId || p.eventId === eventId))
          const existingAny = pitStore.records.find(p => p.teamNumber === teamNumber && (!p.eventId || p.eventId === eventId))
          if (existing) {
            undoEntries.push({ kind: 'pit_record_restore', record: clonePlain(existing) })
          } else {
            undoEntries.push({ kind: 'pit_record_delete', eventId, teamNumber })
          }

          let existingCustomFields: Record<string, any> = {}
          if (existing?.customFields && typeof existing.customFields === 'object') {
            existingCustomFields = { ...existing.customFields }
          } else if (existing?.rawData) {
            try {
              const parsedRaw = JSON.parse(existing.rawData)
              if (parsedRaw?.customFields && typeof parsedRaw.customFields === 'object') {
                existingCustomFields = { ...parsedRaw.customFields }
              }
            } catch {}
          }

          const mergedCustomFields = {
            ...existingCustomFields,
            ...(patch.customFields && typeof patch.customFields === 'object' ? patch.customFields : {})
          }

          const drivetrainType = VALID_DRIVETRAINS.has(patch.drivetrainType)
            ? patch.drivetrainType
            : existing?.drivetrainType || 'mecanum'
          const ballCompatibility = VALID_BALL_COMPAT.has(patch.ballCompatibility)
            ? patch.ballCompatibility
            : existing?.ballCompatibility || 'universal'
          const claimedAutoScore = Math.max(0, Math.round(toFiniteNumber(patch.claimedAutoScore, existing?.claimedAutoScore ?? 0)))
          const claimedTeleopCycles = Math.max(0, Math.round(toFiniteNumber(patch.claimedTeleopCycles, existing?.claimedTeleopCycles ?? 0)))
          const claimedTeleopScore = Math.max(0, Math.round(toFiniteNumber(patch.claimedTeleopScore, existing?.claimedTeleopScore ?? 0)))
          const claimedTeleopPark = patch.claimedTeleopPark !== undefined ? Boolean(patch.claimedTeleopPark) : Boolean(existing?.claimedTeleopPark)
          const claimedFlowerNectars = clampInt(patch.claimedFlowerNectars ?? existing?.claimedFlowerNectars ?? 0, 0, 8)
          const claimedFlowerBottomBonus = clampInt(
            patch.claimedFlowerBottomBonus ?? existing?.claimedFlowerBottomBonus ?? 0,
            0,
            Math.min(4, claimedFlowerNectars)
          )
          const claimedFlowerPollens = clampInt(patch.claimedFlowerPollens ?? existing?.claimedFlowerPollens ?? 0, 0, 12)
          const claimedGardenBalls = clampInt(patch.claimedGardenBalls ?? existing?.claimedGardenBalls ?? 0, 0, 12)

          const hasStructuredEndgame =
            claimedTeleopPark ||
            claimedFlowerNectars > 0 ||
            claimedFlowerBottomBonus > 0 ||
            claimedFlowerPollens > 0 ||
            claimedGardenBalls > 0
          const structuredEndgame =
            (claimedTeleopPark ? 5 : 0) +
            claimedFlowerNectars * 2 +
            claimedFlowerBottomBonus * 5 +
            claimedFlowerPollens * 2 +
            claimedGardenBalls
          const claimedEndgameScore = hasStructuredEndgame
            ? structuredEndgame
            : Math.max(0, Math.round(toFiniteNumber(patch.claimedEndgameScore, existing?.claimedEndgameScore ?? 0)))
          const claimedTotalScore =
            !hasStructuredEndgame && patch.claimedTotalScore !== undefined
              ? Math.max(0, Math.round(toFiniteNumber(patch.claimedTotalScore, claimedAutoScore + claimedTeleopScore + claimedEndgameScore)))
              : claimedAutoScore + claimedTeleopScore + claimedEndgameScore

          const baseVersion = Math.max(existing?.version || 0, existingAny?.version || 0)
          const pitRecord: PitScoutingRecord = {
            id: existing?.id || existingAny?.id || `${eventId}_pit_${teamNumber}`,
            eventId,
            teamNumber,
            scoutId: userId,
            scoutName: username,
            robotName: patch.robotName !== undefined ? String(patch.robotName).slice(0, 100) : existing?.robotName,
            drivetrainType,
            weightLbs: Math.max(0, toFiniteNumber(patch.weightLbs, existing?.weightLbs ?? 0)),
            chassisSize: patch.chassisSize !== undefined ? String(patch.chassisSize).slice(0, 64) : existing?.chassisSize || '',
            ballCompatibility,
            launcherType: patch.launcherType !== undefined ? String(patch.launcherType).slice(0, 100) : existing?.launcherType || '',
            flowerMechanism: patch.flowerMechanism !== undefined ? String(patch.flowerMechanism).slice(0, 100) : existing?.flowerMechanism || '',
            hasColorSensor: patch.hasColorSensor !== undefined ? Boolean(patch.hasColorSensor) : Boolean(existing?.hasColorSensor),
            hasDescoreMech: patch.hasDescoreMech !== undefined ? Boolean(patch.hasDescoreMech) : Boolean(existing?.hasDescoreMech),
            hasApriltagVision: patch.hasApriltagVision !== undefined ? Boolean(patch.hasApriltagVision) : Boolean(existing?.hasApriltagVision),
            odometryType: patch.odometryType !== undefined ? String(patch.odometryType).slice(0, 30) : existing?.odometryType || 'none',
            claimedAutoStrategy: patch.claimedAutoStrategy !== undefined ? String(patch.claimedAutoStrategy).slice(0, 500) : existing?.claimedAutoStrategy || '',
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
            photoKeys: existing?.photoKeys || [],
            customFields: mergedCustomFields,
            rawData: JSON.stringify({ customFields: mergedCustomFields }),
            version: baseVersion,
            isDeleted: false,
            createdAt: existing?.createdAt || new Date().toISOString()
          }

          if (pitStore.currentEventId !== eventId) {
            pitStore.currentEventId = eventId
          }
          await pitStore.saveRecord(pitRecord)
          const summary = isZh
            ? `已保存 #${teamNumber} 展位档案（自述总分 ${claimedTotalScore}）`
            : `Saved Pit profile for #${teamNumber} (Claimed Total ${claimedTotalScore})`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary, claimedTotalScore } })
          break
        }

        case 'ban_team': {
          const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
          const wasBanned = recordStore.bannedTeams.includes(teamNumber)
          undoEntries.push({ kind: 'ban_team', eventId, teamNumber, wasBanned })
          await recordStore.banTeam(eventId, teamNumber)
          const summary = isZh ? `已将 #${teamNumber} 加入禁选名单` : `Banned team #${teamNumber}`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'unban_team': {
          const teamNumber = Math.round(toFiniteNumber(action.teamNumber, 0))
          const wasBanned = recordStore.bannedTeams.includes(teamNumber)
          undoEntries.push({ kind: 'ban_team', eventId, teamNumber, wasBanned })
          await recordStore.unbanTeam(eventId, teamNumber)
          const summary = isZh ? `已将 #${teamNumber} 移出禁选名单` : `Unbanned team #${teamNumber}`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'assign_scout': {
          const matchNumber = Math.round(toFiniteNumber(action.matchNumber, 0))
          const station = String(action.station || '').toLowerCase() as StationType
          const tournamentLevel = normalizeTournamentLevel(String(action.tournamentLevel || 'QUALIFICATION'))
          const series = normalizeMatchSeries(action.series ?? action.matchSeries, tournamentLevel)
          const existingAssign = scheduleStore.getStationAssignment(matchNumber, station, tournamentLevel, series)
          undoEntries.push({
            kind: 'assign_scout',
            eventId,
            matchNumber,
            station,
            tournamentLevel,
            series,
            prevScoutId: existingAssign?.scoutId ?? null,
            prevScoutName: existingAssign?.scoutName ?? null
          })

          let targetScoutId: string | null = action.scoutId != null ? String(action.scoutId).trim() : null
          let targetScoutName: string | null = action.scoutName != null ? String(action.scoutName).trim() : null
          if (targetScoutId === '' || targetScoutId === 'null') targetScoutId = null
          if (targetScoutName === '' || targetScoutName === 'null') targetScoutName = null

          if (
            targetScoutId?.toLowerCase() === 'self' ||
            targetScoutName?.toLowerCase() === 'self' ||
            (targetScoutName && targetScoutName.toLowerCase() === username.toLowerCase())
          ) {
            targetScoutId = userId
            targetScoutName = username
          } else if (targetScoutName && !targetScoutId) {
            const matchedAssign = Object.values(scheduleStore.assignments).find(
              a => a.scoutName && a.scoutName.toLowerCase() === targetScoutName!.toLowerCase() && a.scoutId
            )
            const matchedRec = recordStore.records.find(
              r => r.scoutName && r.scoutName.toLowerCase() === targetScoutName!.toLowerCase() && r.scoutId
            )
            targetScoutId = matchedAssign?.scoutId || matchedRec?.scoutId || targetScoutName
          } else if (targetScoutId && !targetScoutName) {
            targetScoutName = targetScoutId === userId ? username : targetScoutId
          }

          await scheduleStore.assignStation(eventId, matchNumber, station, targetScoutId, targetScoutName, true, tournamentLevel, series)
          const badge = formatMatchBadge({ matchNumber, tournamentLevel, series })
          const summary = targetScoutName
            ? isZh
              ? `已指派 ${targetScoutName} 侦察 ${badge} ${station}`
              : `Assigned ${targetScoutName} to ${badge} ${station}`
            : isZh
              ? `已清空 ${badge} ${station} 排班`
              : `Unassigned ${badge} ${station}`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'set_my_team': {
          const prevTeamNumber = aiStore.getMyTeamNumber(eventId)
          undoEntries.push({ kind: 'set_my_team', eventId, prevTeamNumber })
          const rawTeam = action.teamNumber
          const nextNum = rawTeam === null || rawTeam === '' || Number(rawTeam) <= 0 ? null : Math.round(Number(rawTeam))
          aiStore.setMyTeamNumber(eventId, nextNum)
          const summary = nextNum
            ? isZh ? `已将我方队号设为 #${nextNum}` : `Set my team number to #${nextNum}`
            : isZh ? '已清除我方队号设置' : 'Cleared my team number'
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary, teamNumber: nextNum } })
          break
        }

        case 'create_custom_field': {
          const name = String(action.name || '').trim().slice(0, 100)
          const target = String(action.target || 'MATCH').toUpperCase() as CustomFieldTarget
          const rawFieldType = String(action.fieldType || (target === 'TEAM' ? 'formula' : 'number')).toLowerCase() as CustomFieldType
          const fieldType: CustomFieldType = target === 'TEAM' ? 'formula' : rawFieldType
          const phase = VALID_PHASES.has(action.phase) ? (action.phase as CustomFieldPhase) : 'overall'
          const rawKey = String(action.fieldKey || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100)
          const fieldKey = rawKey || `field_${Math.random().toString(16).slice(2, 10)}`

          const created = await customFieldsStore.createField(eventId, {
            name,
            target,
            phase,
            fieldKey,
            fieldType,
            formulaExpr: fieldType === 'formula' ? String(action.formulaExpr || '').trim() : null,
            unit: action.unit !== undefined ? String(action.unit).slice(0, 30) : null,
            description: action.description !== undefined ? String(action.description).slice(0, 300) : null,
            required: Boolean(action.required),
            defaultVal: action.defaultVal !== undefined ? String(action.defaultVal) : null,
            minVal: action.minVal != null ? Number(action.minVal) : null,
            maxVal: action.maxVal != null ? Number(action.maxVal) : null,
            stepVal: action.stepVal != null ? Number(action.stepVal) : null,
            options: Array.isArray(action.options) ? action.options : undefined,
            aggregationMode: VALID_AGG_MODES.has(action.aggregationMode) ? action.aggregationMode : 'avg',
            displayFormat: VALID_DISPLAY_FORMATS.has(action.displayFormat) ? action.displayFormat : 'number',
            isActive: action.isActive !== false
          })
          undoEntries.push({ kind: 'custom_field_delete', eventId, fieldId: created.id })
          const summary = isZh ? `已创建自定义字段「${created.name}」(${created.fieldKey})` : `Created custom field "${created.name}" (${created.fieldKey})`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, id: created.id, fieldKey: created.fieldKey, summary } })
          break
        }

        case 'update_custom_field': {
          const existingFields = customFieldsStore.getFields(eventId)
          const resolved = resolveTargetCustomField(existingFields, action, isZh)
          if (!resolved.field) {
            failedSummary = isZh ? '更新自定义字段' : 'Update custom field'
            failedErr = resolved.error!
            break
          }
          const targetField = resolved.field
          undoEntries.push({
            kind: 'custom_field_restore',
            eventId,
            field: clonePlain(targetField),
            existed: true
          })
          const patch = action.patch && typeof action.patch === 'object' ? action.patch : action
          const nextType: CustomFieldType = targetField.target === 'TEAM'
            ? 'formula'
            : (VALID_FIELD_TYPES.has(patch.fieldType) ? (patch.fieldType as CustomFieldType) : targetField.fieldType)
          const nextExpr = patch.formulaExpr !== undefined ? String(patch.formulaExpr || '').trim() : targetField.formulaExpr

          const updated = await customFieldsStore.updateField(eventId, targetField.id, {
            ...targetField,
            name: patch.name !== undefined ? (String(patch.name).trim().slice(0, 100) || targetField.name) : targetField.name,
            phase: patch.phase !== undefined && VALID_PHASES.has(patch.phase) ? patch.phase : targetField.phase,
            unit: patch.unit !== undefined ? (patch.unit === null ? null : String(patch.unit).slice(0, 30)) : targetField.unit,
            description: patch.description !== undefined ? (patch.description === null ? null : String(patch.description).slice(0, 300)) : targetField.description,
            required: patch.required !== undefined ? Boolean(patch.required) : targetField.required,
            defaultVal: patch.defaultVal !== undefined ? (patch.defaultVal === null ? null : String(patch.defaultVal)) : targetField.defaultVal,
            minVal: patch.minVal !== undefined ? (patch.minVal == null ? null : Number(patch.minVal)) : targetField.minVal,
            maxVal: patch.maxVal !== undefined ? (patch.maxVal == null ? null : Number(patch.maxVal)) : targetField.maxVal,
            stepVal: patch.stepVal !== undefined ? (patch.stepVal == null ? null : Number(patch.stepVal)) : targetField.stepVal,
            options: Array.isArray(patch.options) ? patch.options : targetField.options,
            aggregationMode: patch.aggregationMode !== undefined && VALID_AGG_MODES.has(patch.aggregationMode) ? patch.aggregationMode : targetField.aggregationMode,
            displayFormat: patch.displayFormat !== undefined && VALID_DISPLAY_FORMATS.has(patch.displayFormat) ? patch.displayFormat : targetField.displayFormat,
            isActive: patch.isActive !== undefined ? Boolean(patch.isActive) : targetField.isActive,
            id: targetField.id,
            eventId: targetField.eventId,
            target: targetField.target,
            fieldKey: targetField.fieldKey,
            fieldType: nextType,
            formulaExpr: nextType === 'formula' ? nextExpr : null
          })
          const summary = isZh ? `已更新自定义字段「${updated.name}」` : `Updated custom field "${updated.name}"`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, id: updated.id, summary } })
          break
        }

        case 'delete_custom_field': {
          const existingFields = customFieldsStore.getFields(eventId)
          const resolved = resolveTargetCustomField(existingFields, action, isZh)
          if (!resolved.field) {
            failedSummary = isZh ? '删除自定义字段' : 'Delete custom field'
            failedErr = resolved.error!
            break
          }
          const targetField = resolved.field
          undoEntries.push({
            kind: 'custom_field_restore',
            eventId,
            field: clonePlain(targetField),
            existed: false
          })
          await customFieldsStore.deleteField(eventId, targetField.id)
          const summary = isZh ? `已删除自定义字段「${targetField.name}」` : `Deleted custom field "${targetField.name}"`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, id: targetField.id, summary } })
          break
        }

        case 'playoff_configure': {
          capturePlayoffOnce()
          if (action.bracketSize !== undefined) {
            playoffStore.setBracketSize(action.bracketSize as BracketSize)
          }
          if (action.allianceSize !== undefined) {
            playoffStore.setAllianceSize(action.allianceSize as AllianceSize)
          }
          playoffStore.requestPlayoffTabFocus()
          const summary = isZh
            ? `已配置 Playoff：${playoffStore.bracketSize} 联盟 · ${playoffStore.allianceSize} 机阵容`
            : `Configured Playoff: ${playoffStore.bracketSize}-Alliance, ${playoffStore.allianceSize}-Robot`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary, bracketSize: playoffStore.bracketSize, allianceSize: playoffStore.allianceSize } })
          break
        }

        case 'playoff_set_alliance': {
          capturePlayoffOnce()
          const allianceNumber = action.allianceNumber as number
          const validTeams = action.teams as number[]
          const starterIndices = Array.isArray(action.starterIndices)
            ? ([action.starterIndices[0], action.starterIndices[1]] as [number, number])
            : undefined
          playoffStore.setAllianceRoster(allianceNumber, validTeams, starterIndices)
          playoffStore.requestPlayoffTabFocus()
          const summary = isZh
            ? `已设置联盟 ${allianceNumber}：${validTeams.map(t => `#${t}`).join(', ')}`
            : `Set Alliance ${allianceNumber}: ${validTeams.map(t => `#${t}`).join(', ')}`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'playoff_set_match_winner': {
          capturePlayoffOnce()
          const matchId = String(action.matchId || '').trim().toUpperCase()
          const rawWinner = action.winner
          if (rawWinner === null) {
            playoffStore.restoreOfficialForMatch(matchId)
            playoffStore.requestPlayoffTabFocus()
            const summary = isZh ? `已恢复 ${matchId} 为官方赛果 / 模型预测` : `Restored ${matchId} to official/predicted result`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
            break
          }
          const normalizedWinner = String(rawWinner).trim().toLowerCase()
          if (normalizedWinner === 'red' || normalizedWinner === 'blue') {
            const targetProjBefore = playoffStore.projections.find(p => p.matchId === matchId)
            if (targetProjBefore?.isSkippedReset) {
              failedSummary = isZh ? `设置 ${matchId} 胜方` : `Set ${matchId} winner`
              failedErr = isZh
                ? `${matchId} 为条件加赛 (Bracket Reset)，由于 Final 1 已由胜者组冠军获胜，该场次已跳过且无需进行`
                : `${matchId} is a skipped Bracket Reset (Upper bracket champion already won Final 1)`
              break
            }
            if (targetProjBefore?.node.isReset && !targetProjBefore.isPlayable) {
              failedSummary = isZh ? `设置 ${matchId} 胜方` : `Set ${matchId} winner`
              failedErr = isZh
                ? `${matchId} 为条件加赛 (Bracket Reset)，仅当败者组冠军赢得 Final 1 时才会触发`
                : `${matchId} is a conditional Bracket Reset that is only playable when the Lower bracket champion wins Final 1`
              break
            }
            playoffStore.setMatchOverride(matchId, normalizedWinner)
            const appliedWinner = playoffStore.overrides[matchId]
            const targetProjAfter = playoffStore.projections.find(p => p.matchId === matchId)
            if (appliedWinner !== normalizedWinner || targetProjAfter?.isSkippedReset) {
              failedSummary = isZh ? `设置 ${matchId} 胜方` : `Set ${matchId} winner`
              failedErr = targetProjAfter?.isSkippedReset
                ? (isZh ? `${matchId} 为条件加赛 (Bracket Reset)，该场次已跳过` : `${matchId} is a skipped Bracket Reset`)
                : (isZh ? `无法为 ${matchId} 设置手动假设胜方` : `Cannot set override for ${matchId}: match participants are not resolved or match is not playable`)
              break
            }
            playoffStore.requestPlayoffTabFocus()
            const summary = isZh
              ? `已假设 ${matchId} ${normalizedWinner === 'red' ? '红方' : '蓝方'}获胜`
              : `Set ${matchId} winner override to ${normalizedWinner}`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          } else {
            playoffStore.restoreOfficialForMatch(matchId)
            playoffStore.requestPlayoffTabFocus()
            const summary = isZh ? `已恢复 ${matchId} 为官方赛果 / 模型预测` : `Restored ${matchId} to official/predicted result`
            results.push(ok(summary))
            toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          }
          break
        }

        case 'playoff_clear_overrides': {
          capturePlayoffOnce()
          playoffStore.clearAllOverrides()
          playoffStore.requestPlayoffTabFocus()
          const summary = isZh ? '已清空全部 Playoff 手动假设锁' : 'Cleared all manual Playoff overrides'
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'playoff_sync_official': {
          capturePlayoffOnce()
          const optYear = typeof action.ftcYear === 'number' && Number.isFinite(action.ftcYear) ? action.ftcYear : undefined
          const optCode = typeof action.ftcEventCode === 'string' && action.ftcEventCode.trim() ? action.ftcEventCode.trim() : undefined
          const syncRes = await playoffStore.syncOfficialNow(eventId, optYear, optCode)
          if (syncRes.status === 'error') {
            failedSummary = isZh ? '同步官方 Playoff 赛况' : 'Sync official Playoff'
            failedErr = syncRes.error || (isZh ? '官方赛况同步失败' : 'Official Playoff sync failed')
          } else {
            playoffStore.requestPlayoffTabFocus()
            const summary =
              syncRes.status === 'offline_cached'
                ? isZh
                  ? `离线已恢复 ${syncRes.matchesCount} 场官网缓存赛况`
                  : `Restored ${syncRes.matchesCount} cached official match(es) offline`
                : isZh
                  ? `已同步 ${syncRes.matchesCount} 场官方 Playoff 赛况`
                  : `Synced ${syncRes.matchesCount} official Playoff match(es)`
            results.push(ok(summary))
            toolOutputs.push({
              callId,
              name: action.type,
              result: {
                ok: true,
                summary,
                status: syncRes.status,
                matchesCount: syncRes.matchesCount,
                bracketSize: playoffStore.bracketSize,
                allianceSize: playoffStore.allianceSize,
                alliances: playoffStore.alliances,
                projections: playoffStore.projections.map(p => ({
                  matchId: p.matchId,
                  redAllianceNumber: p.redAllianceNumber,
                  blueAllianceNumber: p.blueAllianceNumber,
                  effectiveWinner: p.effectiveWinner,
                  sourceState: p.sourceState
                }))
              }
            })
          }
          break
        }

        case 'playoff_switch_view': {
          capturePlayoffOnce()
          const rawView = String(action.viewMode || '').trim().toLowerCase() as PlayoffViewMode
          playoffStore.setViewMode(rawView)
          if (action.highlightedAlliance !== undefined) {
            playoffStore.setHighlightedAlliance(
              action.highlightedAlliance === null ? null : (action.highlightedAlliance as number)
            )
          }
          playoffStore.requestPlayoffTabFocus()
          const summary = isZh ? `已切换 Playoff 视图至 ${rawView}` : `Switched Playoff view to ${rawView}`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary } })
          break
        }

        case 'playoff_save_scenario': {
          capturePlayoffOnce()
          const rawName = String(action.name || '').trim().slice(0, 80)
          const saved = playoffStore.saveScenario(rawName)
          playoffStore.requestPlayoffTabFocus()
          const summary = isZh ? `已保存 Playoff 方案「${saved.name}」` : `Saved Playoff scenario "${saved.name}"`
          results.push(ok(summary))
          toolOutputs.push({ callId, name: action.type, result: { ok: true, summary, scenarioId: saved.id, scenarioName: saved.name } })
          break
        }
      }
    } catch (err: any) {
      failedErr = err?.message ? String(err.message) : String(err)
    }

    if (failedErr !== null) {
      // Runtime failure: immediately roll back all previously committed mutations (k-1 .. 0)
      const rollbackSnap: AiTurnUndoSnapshot = {
        eventId,
        capturedAt: new Date().toISOString(),
        entries: undoEntries
      }
      await rollbackUndoSnapshot(rollbackSnap)

      const rolledResults: AiTurboActionResult[] = results.map(r => ({
        ...r,
        status: 'rolled_back'
      }))
      rolledResults.push(fail(failedSummary, failedErr))
      for (let j = i + 1; j < boundedActions.length; j++) {
        const skippedAct = boundedActions[j]!
        rolledResults.push({
          id: `turbo_${Date.now()}_${j}`,
          ...(skippedAct.callId ? { callId: skippedAct.callId } : {}),
          type: skippedAct.type,
          status: 'rolled_back',
          riskTier: getToolCatalogEntry(skippedAct.type)?.riskTier || 'low_write',
          summary: summarizeToolAction(skippedAct.type, skippedAct, locale),
          error: isZh ? '同批次操作失败，已回滚' : 'Rolled back due to batch failure',
          actedAsUsername: username,
          executedAt
        })
      }

      const rolledOutputs = boundedActions.map((act, idx) => ({
        callId: act.callId || `call_${idx}`,
        name: act.type,
        result: idx === i
          ? { ok: false, error: failedErr, rolledBack: true }
          : { ok: false, error: 'Rolled back due to failure in atomic batch', rolledBack: true }
      }))

      return {
        allSucceeded: false,
        rolledBack: true,
        results: rolledResults,
        toolOutputs: rolledOutputs,
        error: failedErr
      }
    }
  }

  return {
    allSucceeded: true,
    rolledBack: false,
    results,
    toolOutputs,
    ...(undoEntries.length > 0
      ? {
          undoSnapshot: {
            eventId,
            capturedAt: new Date().toISOString(),
            entries: undoEntries
          }
        }
      : {})
  }
}

export async function executeTurboActions(params: TurboExecutionParams): Promise<AiTurboActionResult[]> {
  const res = await executeAtomicToolBatch(params)
  return res.results
}

// Why: retained strictly as a read-only display/copy/TTS sanitizer for historical threads or raw
// model text containing legacy fenced `sp27-action` blocks (CONTRACT.md §12). Action execution uses
// native tool_calls exclusively and never parses or executes these blocks.
export function stripTurboActionBlocks(content: string): {
  displayContent: string
  hasPendingBlock: boolean
} {
  if (!content) {
    return { displayContent: '', hasPendingBlock: false }
  }
  let stripped = content.replace(/```sp27-action[ \t]*(?:\r?\n)?[\s\S]*?```/gi, '')
  let hasPendingBlock = false
  const openIdx = stripped.search(/```sp27-action(?:\s|$)/i)
  if (openIdx !== -1) {
    hasPendingBlock = true
    stripped = stripped.slice(0, openIdx)
  }
  return {
    displayContent: stripped.replace(/\n{3,}/g, '\n\n').trim(),
    hasPendingBlock
  }
}
