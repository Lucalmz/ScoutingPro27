import type {
  ScoutingRecord,
  RankingRow,
  ScoutingEvent,
  TeamTagItem,
  PitScoutingRecord,
  MatchScheduleItem,
  CustomFieldDefinition,
  AiContextSections,
  AiContextFocusMatch,
  AiChatMessageInput
} from '@/types'
import { calculateBragIndex } from '@/utils/bragIndex'
import { parseScoutRawData } from '@/utils/analytics/rankings'
import { calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime'
import {
  formatMatchBadge,
  getRecordMatchSeries,
  getRecordTournamentLevel,
  getTournamentLevelOrder,
  normalizeMatchSeries,
  normalizeTournamentLevel
} from '@/utils/tournament'
import { computeTeamMatchCustomMetrics, computeTeamFormulaMetrics } from '@/views/composables/useTeamCustomMetrics'

export interface ModelWindowSpec {
  pattern: RegExp
  contextWindow: number
}

export const MODEL_CONTEXT_WINDOWS: readonly ModelWindowSpec[] = [
  { pattern: /^gemini-/, contextWindow: 1_000_000 },
  { pattern: /^claude-/, contextWindow: 200_000 },
  { pattern: /^(gpt-5|gpt-4\.1|o3|o4)/, contextWindow: 200_000 },
  { pattern: /^(gpt-4o|gpt-4-|o1)/, contextWindow: 128_000 },
  { pattern: /^(kimi|moonshot|glm-4)/, contextWindow: 128_000 },
  { pattern: /^deepseek-/, contextWindow: 64_000 },
  { pattern: /^(qwen|qwq)/, contextWindow: 64_000 },
  { pattern: /^(llama-?3|phi|gemma)/, contextWindow: 8_192 },
  { pattern: /^(llama|mistral)/, contextWindow: 32_000 },
  { pattern: /^gpt-3\.5/, contextWindow: 16_385 }
]

export const DEFAULT_MODEL_CONTEXT_WINDOW = 16_000
export const DEFAULT_MAX_CHARS_BUDGET = 28_000
const DEFAULT_OUTPUT_TOKENS = 4096
const DEFAULT_RESERVED_TOKENS = 3500

export function stripModelProviderPrefix(modelName?: string | null): string {
  const raw = (modelName || '').trim().toLowerCase()
  if (!raw) return ''
  const slashIdx = raw.lastIndexOf('/')
  return slashIdx >= 0 ? raw.slice(slashIdx + 1).trim() : raw
}

export function resolveModelContextWindow(modelName?: string | null): number {
  const clean = stripModelProviderPrefix(modelName)
  if (!clean) return DEFAULT_MODEL_CONTEXT_WINDOW
  for (const entry of MODEL_CONTEXT_WINDOWS) {
    if (entry.pattern.test(clean)) {
      return entry.contextWindow
    }
  }
  return DEFAULT_MODEL_CONTEXT_WINDOW
}

export interface PromptContextBudgets {
  windowTokens: number
  promptTokenBudget: number
  dataTokenBudget: number
  dataCharsBudget: number
  historyTokenBudget: number
  staticAndToolsReserveTokens: number
}

export function resolvePromptContextBudgets(options?: {
  modelName?: string | null
  maxOutputTokens?: number
  reservedTokens?: number
  maxCharsBudget?: number
  maxTokensBudget?: number
}): PromptContextBudgets {
  const windowTokens = resolveModelContextWindow(options?.modelName)
  const outputMaxTokens =
    typeof options?.maxOutputTokens === 'number' && options.maxOutputTokens > 0
      ? Math.min(options.maxOutputTokens, Math.floor(windowTokens * 0.5))
      : Math.min(DEFAULT_OUTPUT_TOKENS, Math.floor(windowTokens * 0.4))
  const safetyReserve =
    typeof options?.reservedTokens === 'number' && options.reservedTokens > 0
      ? options.reservedTokens
      : Math.min(DEFAULT_RESERVED_TOKENS, Math.floor(windowTokens * 0.25))

  const promptTokenBudget = Math.max(
    1500,
    Math.min(48_000, windowTokens - outputMaxTokens - safetyReserve)
  )

  const explicitTokens =
    typeof options?.maxTokensBudget === 'number' && options.maxTokensBudget > 0
      ? options.maxTokensBudget
      : undefined
  const dataTokenBudget = explicitTokens ?? Math.max(900, Math.floor(promptTokenBudget * 0.55))

  const dataCharsBudget =
    typeof options?.maxCharsBudget === 'number' && options.maxCharsBudget > 0
      ? options.maxCharsBudget
      : explicitTokens !== undefined
        ? Math.max(600, Math.round(explicitTokens * 2.8))
        : options?.modelName
          ? Math.max(2200, Math.min(48_000, Math.round(dataTokenBudget * 2.8)))
          : DEFAULT_MAX_CHARS_BUDGET

  const historyTokenBudget = Math.max(800, Math.floor(promptTokenBudget * 0.3))
  const staticAndToolsReserveTokens = Math.max(600, promptTokenBudget - dataTokenBudget - historyTokenBudget)

  return {
    windowTokens,
    promptTokenBudget,
    dataTokenBudget,
    dataCharsBudget,
    historyTokenBudget,
    staticAndToolsReserveTokens
  }
}

export interface ContextOptions {
  event?: ScoutingEvent | null
  rankings: RankingRow[]
  records: ScoutingRecord[]
  bannedTeams?: number[]
  tags?: TeamTagItem[]
  pitRecords?: PitScoutingRecord[]
  schedules?: MatchScheduleItem[]
  customFields?: CustomFieldDefinition[]
  myTeamNumber?: number | null
  focusTeams?: number[]
  focusMatch?: AiContextFocusMatch | null
  playoffContextText?: string
  sections?: Partial<AiContextSections>
  maxCharsBudget?: number
  maxTokensBudget?: number
  modelName?: string
  maxOutputTokens?: number
  reservedTokens?: number
}

export interface ContextPreviewStats {
  text: string
  estimatedTokens: number
  chars: number
  activeRecordsCount: number
  trackedTeamsCount: number
  pitCount: number
  scheduleCount: number
  focusTeamsCount: number
  truncatedMatchesCount: number
}

function sanitizePromptField(raw: unknown, maxLen = 400): string {
  if (raw == null) return ''
  return String(raw)
    .replace(/```+/g, "'''")
    .replace(/={3,}/g, '---')
    .replace(/\|/g, '/')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen)
}

function formatTagForPrompt(tag: TeamTagItem): string {
  return sanitizePromptField(tag.tag, 60)
}

/**
 * Estimates token count with higher accuracy for CJK text and Markdown numeric tables:
 * - CJK characters: ~1.25 tokens/char
 * - Numeric runs (`\d+(?:\.\d+)?`): `ceil(len / 2.2)` tokens per number
 * - Markdown table delimiters (`|`, `:`, `-` clusters): ~0.55 tokens/char
 * - Remaining prose: `remaining / 3.6`
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0
  let tokens = 0
  let consumed = 0

  let cjkCount = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount++
    }
  }
  tokens += cjkCount * 1.25
  consumed += cjkCount

  const numMatches = text.match(/\d+(?:\.\d+)?/g)
  if (numMatches) {
    for (const num of numMatches) {
      tokens += Math.ceil(num.length / 2.2)
      consumed += num.length
    }
  }

  const delimMatches = text.match(/[|:-]{2,}|\|/g)
  if (delimMatches) {
    for (const d of delimMatches) {
      tokens += d.length * 0.55
      consumed += d.length
    }
  }

  const remaining = Math.max(0, text.length - consumed)
  tokens += remaining / 3.6
  return Math.ceil(tokens)
}

function buildMatchLine(rec: ScoutingRecord): string {
  const cleanNotes = sanitizePromptField(rec.notes, 300) || '-'
  const cleanScout = sanitizePromptField(rec.scoutName || 'Scout', 60) || 'Scout'
  const brokenStr = rec.isBroken ? 'YES (Broken)' : 'NO'
  const level = getRecordTournamentLevel(rec)
  const series = getRecordMatchSeries(rec)
  const matchLabel =
    level === 'PLAYOFF'
      ? series > 0
        ? `Playoff ${formatMatchBadge(rec)}`
        : `Playoff Match ${rec.matchNumber}`
      : `Match ${rec.matchNumber}`

  const parsed = parseScoutRawData(rec.rawData)
  const detailTokens: string[] = []
  if (parsed.autoPark) detailTokens.push('AutoPark')
  if (parsed.endgame.teleopPark) detailTokens.push('EndPark')
  if (parsed.endgame.flowerNectars > 0) detailTokens.push(`N:${parsed.endgame.flowerNectars}`)
  if (parsed.endgame.flowerBottomBonusCount > 0) detailTokens.push(`B:${parsed.endgame.flowerBottomBonusCount}`)
  if (parsed.endgame.flowerPollens > 0) detailTokens.push(`P:${parsed.endgame.flowerPollens}`)
  if (parsed.endgame.gardenBalls > 0) detailTokens.push(`G:${parsed.endgame.gardenBalls}`)
  if (parsed.endgame.flowerDescore) detailTokens.push('Descore')
  if (parsed.endgame.g410EarlyFlowerFoul) detailTokens.push('G410!')
  const endgameDetailsStr = detailTokens.length > 0 ? detailTokens.join(' ') : '-'

  const matchPredictCycle =
    parsed.predictCycleTimeSec ??
    calcMatchPredictCycleTime(parsed.teleopCycles, parsed.teleopCycleTimestamps)
  const predictCycleStr = matchPredictCycle !== null ? `${matchPredictCycle.toFixed(1)}s` : '-'

  return `${matchLabel} | Team ${rec.teamNumber} | ${cleanScout} | ${rec.totalScore} | ${rec.autoScore} | ${rec.teleopScore} | ${rec.endgameScore} | ${brokenStr} | ${cleanNotes} | ${endgameDetailsStr} | ${predictCycleStr}`
}

interface BudgetTracker {
  maxChars: number
  maxTokens?: number
}

function fitsWithinBudget(currentText: string, addition: string, tracker: BudgetTracker, reserveFooterChars: number): boolean {
  const candidateLen = currentText.length + addition.length + reserveFooterChars
  if (candidateLen > tracker.maxChars) return false
  if (tracker.maxTokens !== undefined) {
    const candidateTokens = estimateTokenCount(currentText + addition) + 8
    if (candidateTokens > tracker.maxTokens) return false
  }
  return true
}

function appendBudgetedSectionLines(
  lines: string[],
  headerLines: string[],
  rowLines: string[],
  markerFactory: (omittedCount: number) => string,
  tracker: BudgetTracker,
  footerChars: number
): void {
  if (rowLines.length === 0) return
  const currentText = lines.join('\n')
  const fullBlock = `\n${headerLines.join('\n')}\n${rowLines.join('\n')}`
  if (fitsWithinBudget(currentText, fullBlock, tracker, footerChars)) {
    lines.push(...headerLines, ...rowLines)
    return
  }

  const headerBlock = `\n${headerLines.join('\n')}`
  const worstMarker = markerFactory(rowLines.length)
  if (!fitsWithinBudget(currentText, `${headerBlock}\n${worstMarker}`, tracker, footerChars)) {
    const shortMarker = `\n${markerFactory(rowLines.length)}`
    if (fitsWithinBudget(currentText, shortMarker, tracker, footerChars)) {
      lines.push(shortMarker)
    }
    return
  }

  const keptRows: string[] = []
  let runningText = `${currentText}${headerBlock}`
  for (let i = 0; i < rowLines.length; i++) {
    const row = rowLines[i]!
    const remainingOmitted = rowLines.length - (i + 1)
    const markerIfStoppedHere = remainingOmitted > 0 ? `\n${markerFactory(remainingOmitted)}` : ''
    if (fitsWithinBudget(runningText, `\n${row}${markerIfStoppedHere}`, tracker, footerChars)) {
      keptRows.push(row)
      runningText += `\n${row}`
    } else {
      break
    }
  }

  const omittedCount = rowLines.length - keptRows.length
  if (keptRows.length === 0) {
    const shortMarker = `\n${markerFactory(rowLines.length)}`
    if (fitsWithinBudget(currentText, shortMarker, tracker, footerChars)) {
      lines.push(shortMarker)
    }
    return
  }

  lines.push(...headerLines, ...keptRows)
  if (omittedCount > 0) {
    lines.push(markerFactory(omittedCount))
  }
}

function appendFocusSection(
  lines: string[],
  myTeamNumber: number | null | undefined,
  focusSet: Set<number>,
  focusMatch: AiContextFocusMatch | null | undefined
): void {
  if (!myTeamNumber && focusSet.size === 0 && !focusMatch) return
  const focusParts: string[] = []
  if (myTeamNumber) focusParts.push(`My Team: #${myTeamNumber}`)
  if (focusSet.size > 0) focusParts.push(`Focused Teams: ${Array.from(focusSet).map(t => `#${t}`).join(', ')}`)
  if (focusMatch) {
    const normLevel = normalizeTournamentLevel(focusMatch.tournamentLevel)
    const lvl = normLevel === 'PLAYOFF' ? 'Playoff' : 'Qual'
    const series = normalizeMatchSeries(focusMatch.series, normLevel)
    const matchText = series > 0 ? formatMatchBadge(focusMatch) : `Match ${focusMatch.matchNumber}`
    focusParts.push(`Focused Match: ${lvl} ${matchText}`)
  }
  lines.push(`\n[Perspective & Focus]\n${focusParts.join(' | ')}`)
}

function appendRankingsSection(
  lines: string[],
  rankings: RankingRow[],
  tracker: BudgetTracker,
  footerChars: number
): void {
  if (rankings.length === 0) return
  const hasTips = rankings.some(r => r.avgTipsPerMatch !== undefined && r.avgTipsPerMatch > 0)
  const hasBiobuzzStats = rankings.some(
    r =>
      r.teleopParkRate !== undefined ||
      r.avgMobilityRpPts !== undefined ||
      r.avgFlowerNectars !== undefined ||
      r.predictCycleTime !== undefined
  )
  const hasSpreadOrDescore = rankings.some(
    r => r.predictCycleSpread != null || (r.descoreRate != null && r.descoreRate > 0)
  )
  const hasAdvancement = rankings.some(
    r => (r.advancementPoints ?? 0) > 0 || (r.advancementStatus != null && r.advancementStatus !== 'NONE')
  )
  const hasNpOpr = rankings.some(r => r.spNpOpr !== undefined && r.spNpOpr !== null)
  const hasAutoCycle = rankings.some(r => r.autoCycleTime != null)

  const headerParts = ['Team', 'Matches', 'Avg Auto', 'Avg TeleOp', 'Avg Endgame']
  if (hasTips) headerParts.push('Avg Tips')
  headerParts.push('Overall Avg', 'Max Score', 'Broken Matches', 'Trend')
  if (hasNpOpr) {
    headerParts.push('SP-NP OPR', 'Raw NP OPR', 'OPR Splits (A/T/E)')
  }
  if (hasAutoCycle) {
    headerParts.push('Auto Cycle')
  }
  if (hasBiobuzzStats) {
    headerParts.push(
      'TeleOp Park %',
      'Mobility RP (/13)',
      'BIOBUZZ Endgame (N/B/P/G)',
      'G410 %',
      'Predict Cycle',
      'Est. Max Cycles'
    )
  }
  if (hasSpreadOrDescore) headerParts.push('Cycle Spread', 'Descore %')
  if (hasAdvancement) headerParts.push('Advancement Pts', 'Advancement Status')

  const headerLines = [
    '\n[Teams Overall Rankings & Aggregated Performance Summary]',
    headerParts.join(' | '),
    headerParts.map(() => '---').join('|')
  ]

  const rowLines: string[] = []
  for (const r of rankings) {
    const rowParts: Array<string | number> = [
      r.teamNumber,
      r.matchCount,
      r.avgAutoScore,
      r.avgTeleopScore,
      r.avgEndgameScore
    ]
    if (hasTips) rowParts.push(r.avgTipsPerMatch ?? 0)
    rowParts.push(r.avgRating, r.maxScore, r.brokenCount, r.trend)
    if (hasNpOpr) {
      const spStr = r.spNpOpr != null ? `${r.spNpOpr.toFixed(1)} (${r.spNpOprConfidence || '-'})` : '-'
      const rawStr = r.rawNpOpr != null ? r.rawNpOpr.toFixed(1) : '-'
      const splitStr = r.spNpOprAuto != null
        ? `${r.spNpOprAuto.toFixed(1)}/${(r.spNpOprTeleop ?? 0).toFixed(1)}/${(r.spNpOprEndgame ?? 0).toFixed(1)}`
        : '-'
      rowParts.push(spStr, rawStr, splitStr)
    }
    if (hasAutoCycle) {
      const autoCycleStr = r.autoCycleTime != null ? `${r.autoCycleTime.toFixed(1)}s (${r.autoCycleMatches ?? 0}m)` : '-'
      rowParts.push(autoCycleStr)
    }
    if (hasBiobuzzStats) {
      const parkPct = `${Math.round((r.teleopParkRate ?? 0) * 100)}%`
      const mobilityRp = r.avgMobilityRpPts ?? 0
      const flowerSummary = `N:${r.avgFlowerNectars ?? 0} B:${r.avgFlowerBottomBonus ?? 0} P:${r.avgFlowerPollens ?? 0} G:${r.avgGardenBalls ?? 0}`
      const g410Pct = `${Math.round((r.g410FoulRate ?? 0) * 100)}%`
      const teleopCycleVal = r.teleopCycleTime ?? r.predictCycleTime
      const predictCycleStr =
        teleopCycleVal != null
          ? `${teleopCycleVal.toFixed(1)}s (${r.predictCycleMatches ?? 0}m)`
          : 'Insufficient'
      const estMaxCyclesStr = r.estimatedMaxCycles != null ? r.estimatedMaxCycles : '-'
      rowParts.push(parkPct, mobilityRp, flowerSummary, g410Pct, predictCycleStr, estMaxCyclesStr)
    }
    if (hasSpreadOrDescore) {
      rowParts.push(
        r.predictCycleSpread != null ? `${r.predictCycleSpread.toFixed(1)}s` : '-',
        `${Math.round((r.descoreRate ?? 0) * 100)}%`
      )
    }
    if (hasAdvancement) {
      const advStatus = r.advancementStatus || '-'
      rowParts.push(
        r.advancementPoints ?? 0,
        r.advancementRolledDown ? `${advStatus} (Rolled Down)` : advStatus
      )
    }
    rowLines.push(rowParts.join(' | '))
  }

  appendBudgetedSectionLines(
    lines,
    headerLines,
    rowLines,
    omitted => `[... ${omitted} lower-ranked team rows omitted to fit context budget ...]`,
    tracker,
    footerChars
  )
}

function appendScheduleSection(
  lines: string[],
  scheduleList: MatchScheduleItem[],
  myTeamNumber: number | null | undefined,
  focusSet: Set<number>,
  focusMatch: AiContextFocusMatch | null | undefined,
  tracker: BudgetTracker,
  footerChars: number
): void {
  if (scheduleList.length === 0) return
  const sortedSched = [...scheduleList].sort((a, b) => {
    const ordDiff = getTournamentLevelOrder(a.tournamentLevel) - getTournamentLevelOrder(b.tournamentLevel)
    if (ordDiff !== 0) return ordDiff
    const serDiff = (a.series || 0) - (b.series || 0)
    return serDiff !== 0 ? serDiff : a.matchNumber - b.matchNumber
  })

  const isRelevantSchedule = (m: MatchScheduleItem) => {
    if (focusMatch && m.matchNumber === focusMatch.matchNumber) {
      const ml = normalizeTournamentLevel(m.tournamentLevel)
      const fl = normalizeTournamentLevel(focusMatch.tournamentLevel || ml)
      if (ml === fl) {
        if (focusMatch.series == null) return true
        return normalizeMatchSeries(m.series, ml) === normalizeMatchSeries(focusMatch.series, fl)
      }
    }
    const teams = [m.red1, m.red2, m.blue1, m.blue2]
    if (myTeamNumber && teams.includes(myTeamNumber)) return true
    return teams.some(t => focusSet.has(t))
  }

  const prioritized = sortedSched.filter(isRelevantSchedule)
  const rest = sortedSched.filter(m => !isRelevantSchedule(m))
  const selectedSched = [...prioritized, ...rest.slice(0, Math.max(0, 32 - prioritized.length))]
    .sort((a, b) => {
      const ordDiff = getTournamentLevelOrder(a.tournamentLevel) - getTournamentLevelOrder(b.tournamentLevel)
      if (ordDiff !== 0) return ordDiff
      const serDiff = (a.series || 0) - (b.series || 0)
      return serDiff !== 0 ? serDiff : a.matchNumber - b.matchNumber
    })

  const headerLines = [
    '\n[Match Schedule]',
    'Match | Red Alliance | Blue Alliance | Official Score',
    '---|---|---|---'
  ]
  const rowLines = selectedSched.map(m => {
    const badge = formatMatchBadge(m)
    const descLabel = m.description ? ` (${sanitizePromptField(m.description, 48)})` : ''
    const scoreStr =
      m.scoreRedFinal != null && m.scoreBlueFinal != null
        ? `${m.scoreRedFinal} - ${m.scoreBlueFinal}`
        : 'Upcoming'
    return `${badge}${descLabel} | #${m.red1}, #${m.red2} | #${m.blue1}, #${m.blue2} | ${scoreStr}`
  })
  const baseOmitted = sortedSched.length - selectedSched.length

  appendBudgetedSectionLines(
    lines,
    headerLines,
    rowLines,
    omitted => `[... ${omitted + baseOmitted} other non-focus scheduled matches omitted to fit context budget ...]`,
    tracker,
    footerChars
  )
  if (baseOmitted > 0 && lines.every(l => !l.includes('scheduled matches omitted'))) {
    const marker = `[... ${baseOmitted} other non-focus scheduled matches omitted ...]`
    if (fitsWithinBudget(lines.join('\n'), `\n${marker}`, tracker, footerChars)) {
      lines.push(marker)
    }
  }
}

function appendTagsSection(
  lines: string[],
  tags: TeamTagItem[] | undefined,
  tracker: BudgetTracker,
  footerChars: number
): void {
  if (!tags || tags.length === 0) return
  const teamMap = new Map<number, string[]>()
  for (const t of tags) {
    const list = teamMap.get(t.teamNumber) || []
    list.push(formatTagForPrompt(t))
    teamMap.set(t.teamNumber, list)
  }

  const sortedTeams = Array.from(teamMap.keys()).sort((a, b) => a - b)
  let tagsTotalChars = 0
  const MAX_TAG_CHARS = 1500
  let truncatedByTagLimit = 0
  const rowLines: string[] = []

  for (let i = 0; i < sortedTeams.length; i++) {
    const teamNum = sortedTeams[i]!
    const teamLine = `Team ${teamNum}: ${(teamMap.get(teamNum) || []).join(', ')}`
    if (tagsTotalChars + teamLine.length + 1 > MAX_TAG_CHARS) {
      truncatedByTagLimit = sortedTeams.length - i
      break
    }
    rowLines.push(teamLine)
    tagsTotalChars += teamLine.length + 1
  }

  const headerLines = [
    '\n[Scouter Tactical Observation Tags (Subjective Field Notes - Cross-Validate with Match Stats)]'
  ]
  if (rowLines.length > 0) {
    appendBudgetedSectionLines(
      lines,
      headerLines,
      rowLines,
      () => '[... Remaining team observation tags truncated for length limits ...]',
      tracker,
      footerChars
    )
    if (
      truncatedByTagLimit > 0 &&
      !lines.some(l => l.includes('Remaining team observation tags truncated'))
    ) {
      const marker = '[... Remaining team observation tags truncated for length limits ...]'
      if (fitsWithinBudget(lines.join('\n'), `\n${marker}`, tracker, footerChars)) {
        lines.push(marker)
      }
    }
  }
}

function appendPitSection(
  lines: string[],
  activePitRecords: PitScoutingRecord[],
  activeRecords: ScoutingRecord[],
  tracker: BudgetTracker,
  footerChars: number
): void {
  if (activePitRecords.length === 0) return
  const hasExtraHardwareNotes = activePitRecords.some(
    p => p.weightLbs > 0 || p.hasDescoreMech || p.hasApriltagVision || p.claimedTeleopPark
  )
  const headerLines = [
    '\n[Pit Scouting & Robot Hardware Profiles (Self-Reported Specs & Brag Audit)]',
    hasExtraHardwareNotes
      ? 'Team # | Drivetrain | Ball Compat | Launcher | Flower Mech | Sensor | Odom | Claimed Auto | Claimed TeleOp | Claimed Endgame | Claimed Total | Brag Index (Audit) | Chassis Size | Weight & Capabilities'
      : 'Team # | Drivetrain | Ball Compat | Launcher | Flower Mech | Sensor | Odom | Claimed Auto | Claimed TeleOp | Claimed Endgame | Claimed Total | Brag Index (Audit) | Chassis Size',
    hasExtraHardwareNotes
      ? '---|---|---|---|---|---|---|---|---|---|---|---|---|---'
      : '---|---|---|---|---|---|---|---|---|---|---|---|---'
  ]

  const sortedPits = [...activePitRecords].sort((a, b) => a.teamNumber - b.teamNumber)
  const rowLines: string[] = []
  for (const pit of sortedPits) {
    const teamMatches = activeRecords.filter(r => r.teamNumber === pit.teamNumber)
    const brag = calculateBragIndex(pit, teamMatches)

    let bragStr = 'Pending'
    if (brag) {
      if (brag.tier === 'pending') {
        bragStr = 'Pending (No Matches)'
      } else {
        const notices: string[] = []
        if (brag.flowerVerified || brag.endgameVerified || brag.hangVerified) {
          notices.push('Flower Verified')
        } else if (brag.flowerPending || brag.endgamePardoned || brag.hangPardoned) {
          notices.push('Flower Pending Verification')
        }
        if (brag.parkVerified) {
          notices.push('Park Verified')
        } else if (brag.parkPending) {
          notices.push('Park Unstable')
        }
        const bragNoticeStr = notices.length > 0 ? `, ${notices.join(', ')}` : ''
        bragStr = `${brag.overallRatio}x (${brag.tier}${bragNoticeStr})`
      }
    }

    const cleanAutoStrategy = sanitizePromptField(pit.claimedAutoStrategy, 200)
    const autoStr = cleanAutoStrategy
      ? `${pit.claimedAutoScore} pts (${cleanAutoStrategy})`
      : `${pit.claimedAutoScore} pts`
    const teleopStr = pit.claimedTeleopCycles != null
      ? `${pit.claimedTeleopScore} pts (${pit.claimedTeleopCycles} cycles)`
      : `${pit.claimedTeleopScore} pts`
    const baseRow = [
      pit.teamNumber,
      sanitizePromptField(pit.drivetrainType, 40) || 'N/A',
      sanitizePromptField(pit.ballCompatibility, 40) || 'N/A',
      sanitizePromptField(pit.launcherType, 80) || 'N/A',
      sanitizePromptField(pit.flowerMechanism, 80) || 'N/A',
      pit.hasColorSensor ? 'Yes' : 'No',
      sanitizePromptField(pit.odometryType, 40) || 'N/A',
      autoStr,
      teleopStr,
      `${pit.claimedEndgameScore ?? 0} pts`,
      `${pit.claimedTotalScore} pts`,
      bragStr,
      sanitizePromptField(pit.chassisSize, 64) || 'N/A'
    ].join(' | ')

    if (hasExtraHardwareNotes) {
      const capTokens: string[] = []
      if (pit.weightLbs > 0) capTokens.push(`${pit.weightLbs}lbs`)
      if (pit.hasDescoreMech) capTokens.push('DescoreMech')
      if (pit.hasApriltagVision) capTokens.push('AprilTag')
      if (pit.claimedTeleopPark) capTokens.push('ClaimsTeleOpPark')
      rowLines.push(`${baseRow} | ${capTokens.length > 0 ? capTokens.join(', ') : '-'}`)
    } else {
      rowLines.push(baseRow)
    }
  }

  appendBudgetedSectionLines(
    lines,
    headerLines,
    rowLines,
    omitted => `[... ${omitted} pit profiles omitted to fit context budget ...]`,
    tracker,
    footerChars
  )
}

function appendCustomMetricsSection(
  lines: string[],
  customFields: CustomFieldDefinition[] | undefined,
  activeRecords: ScoutingRecord[],
  rankings: RankingRow[],
  activePitRecords: PitScoutingRecord[],
  tracker: BudgetTracker,
  footerChars: number
): void {
  const activeFields = (customFields || []).filter(f => f.isActive)
  const activeMatchFields = activeFields.filter(f => f.target === 'MATCH')
  const activeTeamFields = activeFields.filter(f => f.target === 'TEAM')
  if (activeMatchFields.length === 0 && activeTeamFields.length === 0) return

  const byTeam = new Map<number, ScoutingRecord[]>()
  for (const r of activeRecords) {
    const list = byTeam.get(r.teamNumber) || []
    list.push(r)
    byTeam.set(r.teamNumber, list)
  }

  const rankingByTeam = new Map<number, RankingRow>()
  for (const row of rankings) {
    rankingByTeam.set(row.teamNumber, row)
  }

  const pitByTeam = new Map<number, PitScoutingRecord>()
  for (const pit of activePitRecords) {
    pitByTeam.set(pit.teamNumber, pit)
  }

  const allTeamNums = new Set<number>([
    ...byTeam.keys(),
    ...(activeTeamFields.length > 0 ? rankingByTeam.keys() : []),
    ...(activeTeamFields.length > 0 ? pitByTeam.keys() : [])
  ])
  if (allTeamNums.size === 0) return

  const customLines: string[] = []
  for (const teamNum of Array.from(allTeamNums).sort((a, b) => a - b)) {
    const teamRecs = byTeam.get(teamNum) || []
    const matchSummaries = teamRecs.length > 0
      ? computeTeamMatchCustomMetrics(activeMatchFields, teamRecs, activeFields)
      : []
    const teamSummaries = activeTeamFields.length > 0
      ? computeTeamFormulaMetrics(activeTeamFields, {
          rankingRow: rankingByTeam.get(teamNum),
          pitRecord: pitByTeam.get(teamNum),
          matchRecords: teamRecs,
          allFields: activeFields
        })
      : []

    const tokens: string[] = []
    for (const s of [...matchSummaries, ...teamSummaries]) {
      if (s.error) continue
      const fieldName = sanitizePromptField(s.definition.name, 80)
      const fieldUnit = sanitizePromptField(s.definition.unit, 24)
      if (s.fieldType === 'boolean' && s.rate != null) {
        tokens.push(`${fieldName}: ${Math.round(s.rate)}%`)
      } else if (s.aggregatedDisplay != null) {
        const unit = fieldUnit && s.definition.displayFormat !== 'percent' ? fieldUnit : ''
        tokens.push(`${fieldName}: ${sanitizePromptField(s.aggregatedDisplay, 40)}${unit}`)
      } else if (s.avg != null) {
        tokens.push(`${fieldName}: ${s.avg.toFixed(1)}${fieldUnit}`)
      }
    }
    if (tokens.length > 0) {
      customLines.push(`Team ${teamNum}: ${tokens.join(' · ')}`)
    }
  }

  if (customLines.length > 0) {
    appendBudgetedSectionLines(
      lines,
      ['\n[Custom Metrics]'],
      customLines,
      omitted => `[... ${omitted} team custom metric lines omitted to fit context budget ...]`,
      tracker,
      footerChars
    )
  }
}

function appendBudgetedMatchesSection(
  lines: string[],
  activeRecords: ScoutingRecord[],
  myTeamNumber: number | null | undefined,
  focusSet: Set<number>,
  focusMatch: AiContextFocusMatch | null | undefined,
  tracker: BudgetTracker
): number {
  if (activeRecords.length === 0) return 0
  const sorted = [...activeRecords].sort((a, b) => {
    const diffLevel = getTournamentLevelOrder(getRecordTournamentLevel(a)) - getTournamentLevelOrder(getRecordTournamentLevel(b))
    if (diffLevel !== 0) return diffLevel
    const diffSeries = getRecordMatchSeries(a) - getRecordMatchSeries(b)
    if (diffSeries !== 0) return diffSeries
    return a.matchNumber - b.matchNumber || a.teamNumber - b.teamNumber
  })

  const isFocusedRecord = (rec: ScoutingRecord) => {
    if (focusSet.has(rec.teamNumber) || (myTeamNumber && rec.teamNumber === myTeamNumber)) {
      return true
    }
    if (focusMatch && rec.matchNumber === focusMatch.matchNumber) {
      const rl = getRecordTournamentLevel(rec)
      const fl = normalizeTournamentLevel(focusMatch.tournamentLevel || rl)
      if (rl === fl) {
        if (focusMatch.series == null) return true
        return getRecordMatchSeries(rec) === normalizeMatchSeries(focusMatch.series, fl)
      }
    }
    return false
  }

  const headerLines = [
    '\n[Detailed Match Scouting Records]',
    'Match # | Team # | Scouter | Total Score | Auto | TeleOp | Endgame | Broken | Notes | Endgame Details | Predict Cycle',
    '---|---|---|---|---|---|---|---|---|---|---'
  ]
  const footerChars = '\n=== END OF EVENT DATA ==='.length
  const omissionNotice = `[... ${sorted.length} earlier non-focus match records omitted to stay within ~${tracker.maxChars} chars context budget ...]`
  const currentText = lines.join('\n')
  const headerStr = headerLines.join('\n')

  if (!fitsWithinBudget(currentText, `\n${headerStr}\n${omissionNotice}`, tracker, footerChars)) {
    const compactNotice = `\n[... ${sorted.length} match records omitted to stay within ~${tracker.maxChars} chars context budget ...]`
    if (fitsWithinBudget(currentText, compactNotice, tracker, footerChars)) {
      lines.push(compactNotice)
    }
    return sorted.length
  }

  const builtLines = sorted.map(buildMatchLine)
  const focusedIndices = new Set<number>()
  const selectedIndices = new Set<number>()
  let runningText = `${currentText}\n${headerStr}`

  for (let i = 0; i < sorted.length; i++) {
    if (isFocusedRecord(sorted[i]!)) {
      const row = builtLines[i]!
      if (fitsWithinBudget(runningText, `\n${row}\n${omissionNotice}`, tracker, footerChars) || selectedIndices.size === 0) {
        focusedIndices.add(i)
        selectedIndices.add(i)
        runningText += `\n${row}`
      }
    }
  }

  let truncatedMatchesCount = 0
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (selectedIndices.has(i)) continue
    const row = builtLines[i]!
    const pendingOmitted = sorted.length - (selectedIndices.size + 1)
    const marker = pendingOmitted > 0
      ? `\n[... ${pendingOmitted} earlier non-focus match records omitted to stay within ~${tracker.maxChars} chars context budget ...]`
      : ''
    if (!fitsWithinBudget(runningText, `\n${row}${marker}`, tracker, footerChars)) {
      truncatedMatchesCount++
      continue
    }
    selectedIndices.add(i)
    runningText += `\n${row}`
  }

  if (selectedIndices.size === 0) {
    const compactNotice = `\n[... ${sorted.length} match records omitted to stay within ~${tracker.maxChars} chars context budget ...]`
    if (fitsWithinBudget(currentText, compactNotice, tracker, footerChars)) {
      lines.push(compactNotice)
    }
    return sorted.length
  }

  lines.push(...headerLines)
  for (let i = 0; i < sorted.length; i++) {
    if (selectedIndices.has(i)) {
      lines.push(builtLines[i]!)
    }
  }
  if (truncatedMatchesCount > 0) {
    lines.push(`[... ${truncatedMatchesCount} earlier non-focus match records omitted to stay within ~${tracker.maxChars} chars context budget ...]`)
  }
  return truncatedMatchesCount
}

function appendBudgetedPlayoffSection(
  lines: string[],
  cleanPlayoffContext: string,
  tracker: BudgetTracker,
  reserveForMatches: boolean
): void {
  if (!cleanPlayoffContext) return
  const currentChars = lines.join('\n').length
  const footerChars = '\n=== END OF EVENT DATA ==='.length
  const availableTotal = Math.max(0, tracker.maxChars - currentChars - 2 - footerChars)
  const matchesReserve = reserveForMatches
    ? Math.min(2000, Math.floor(availableTotal * 0.45))
    : 0
  const playoffBudget = Math.max(0, availableTotal - matchesReserve)

  if (
    cleanPlayoffContext.length <= playoffBudget &&
    fitsWithinBudget(lines.join('\n'), `\n${cleanPlayoffContext}`, tracker, footerChars + (reserveForMatches ? 600 : 0))
  ) {
    lines.push(`\n${cleanPlayoffContext}`)
    return
  }

  if (playoffBudget <= 0) return

  const marker = `[... Playoff context truncated to stay within ~${tracker.maxChars} chars context budget ...]`
  if (playoffBudget <= marker.length + 10) {
    const shortMarker = '[... Playoff context truncated ...]'
    if (playoffBudget >= shortMarker.length && fitsWithinBudget(lines.join('\n'), `\n${shortMarker}`, tracker, footerChars)) {
      lines.push(`\n${shortMarker}`)
    }
    return
  }

  const contentBudget = playoffBudget - marker.length - 1
  const rawLines = cleanPlayoffContext.split('\n')
  const kept: string[] = []
  let used = 0
  const currentText = lines.join('\n')

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!
    const cost = i === 0 ? line.length : line.length + 1
    const candidateBlock = `\n${[...kept, line, marker].join('\n')}`
    if (
      used + cost <= contentBudget &&
      fitsWithinBudget(currentText, candidateBlock, tracker, footerChars)
    ) {
      kept.push(line)
      used += cost
    } else {
      if (i === 0 && contentBudget > 20) {
        const sliced = line.slice(0, Math.min(contentBudget, Math.max(20, Math.floor(contentBudget * 0.6))))
        if (fitsWithinBudget(currentText, `\n${sliced}\n${marker}`, tracker, footerChars)) {
          kept.push(sliced)
        }
      }
      break
    }
  }

  kept.push(marker)
  lines.push(`\n${kept.join('\n')}`)
}

function buildContextInternal(options: ContextOptions): {
  text: string
  truncatedMatchesCount: number
  activeRecordsCount: number
  trackedTeamsCount: number
  pitCount: number
  scheduleCount: number
} {
  const {
    event,
    rankings,
    records,
    bannedTeams,
    tags,
    pitRecords,
    schedules,
    customFields,
    myTeamNumber,
    focusTeams,
    focusMatch,
    playoffContextText,
    sections,
    maxCharsBudget,
    maxTokensBudget,
    modelName,
    maxOutputTokens,
    reservedTokens
  } = options

  const budgets = resolvePromptContextBudgets({
    modelName,
    maxOutputTokens,
    reservedTokens,
    maxCharsBudget,
    maxTokensBudget
  })

  const tracker: BudgetTracker = {
    maxChars: budgets.dataCharsBudget,
    ...(maxCharsBudget === undefined && (maxTokensBudget !== undefined || modelName !== undefined)
      ? { maxTokens: budgets.dataTokenBudget }
      : {})
  }

  const secRankings = sections?.rankings !== false
  const secSchedule = sections?.schedule !== false
  const secPit = sections?.pit !== false
  const secMatches = sections?.matches !== false
  const secTags = sections?.tags !== false
  const secPlayoff = sections?.playoff !== false

  const cleanPlayoffContext = (playoffContextText || '')
    .replace(/```+/g, "'''")
    .replace(/={3,}/g, '---')
    .trim()

  const targetEventId = event?.id || ''
  const activeRecords = records.filter(r => !r.isDeleted && (!targetEventId || !r.eventId || r.eventId === targetEventId))
  const activePitRecords = (pitRecords || []).filter(p => !p.isDeleted && (!targetEventId || !p.eventId || p.eventId === targetEventId))
  const scopedTags = (tags || []).filter(t => !targetEventId || !t.eventId || t.eventId === targetEventId)
  const scheduleList = (schedules || []).filter(s => !targetEventId || !s.eventId || s.eventId === targetEventId)
  const focusSet = new Set<number>((focusTeams || []).map(Number).filter(n => !isNaN(n) && n > 0))

  if (
    activeRecords.length === 0 &&
    rankings.length === 0 &&
    scopedTags.length === 0 &&
    activePitRecords.length === 0 &&
    scheduleList.length === 0 &&
    !(secPlayoff && cleanPlayoffContext.length > 0)
  ) {
    return {
      text: '[Current Event Data: No scouting records or match data have been recorded yet.]',
      truncatedMatchesCount: 0,
      activeRecordsCount: 0,
      trackedTeamsCount: 0,
      pitCount: 0,
      scheduleCount: 0
    }
  }

  const footerStr = '=== END OF EVENT DATA ==='
  const footerChars = footerStr.length + 1

  const lines: string[] = ['=== CURRENT FTC EVENT SCOUTING DATA ===']
  if (event) {
    lines.push(`Event Name: ${sanitizePromptField(event.name, 120)}`)
    if (event.ftcEventCode) {
      lines.push(`Event Code: ${sanitizePromptField(event.ftcEventCode, 40)} (Year: ${event.ftcYear || 'N/A'})`)
    }
  }
  lines.push(
    `Total Active Records: ${activeRecords.length} | Total Tracked Teams: ${rankings.length}` +
      `${activePitRecords.length > 0 ? ` | Pit Profiles: ${activePitRecords.length}` : ''}` +
      `${scheduleList.length > 0 ? ` | Scheduled Matches: ${scheduleList.length}` : ''}`
  )

  appendFocusSection(lines, myTeamNumber, focusSet, focusMatch)
  if (bannedTeams && bannedTeams.length > 0) {
    lines.push(`Banned / Marked Weak Teams: ${bannedTeams.join(', ')}`)
  }
  if (secRankings) appendRankingsSection(lines, rankings, tracker, footerChars)
  if (secSchedule) appendScheduleSection(lines, scheduleList, myTeamNumber, focusSet, focusMatch, tracker, footerChars)
  if (secPlayoff && cleanPlayoffContext) {
    appendBudgetedPlayoffSection(lines, cleanPlayoffContext, tracker, secMatches && activeRecords.length > 0)
  }
  if (secTags) appendTagsSection(lines, scopedTags, tracker, footerChars)
  if (secPit) appendPitSection(lines, activePitRecords, activeRecords, tracker, footerChars)
  appendCustomMetricsSection(lines, customFields, activeRecords, rankings, activePitRecords, tracker, footerChars)

  const truncatedMatchesCount = secMatches
    ? appendBudgetedMatchesSection(lines, activeRecords, myTeamNumber, focusSet, focusMatch, tracker)
    : 0

  lines.push(footerStr)
  return {
    text: lines.join('\n'),
    truncatedMatchesCount,
    activeRecordsCount: activeRecords.length,
    trackedTeamsCount: rankings.length,
    pitCount: activePitRecords.length,
    scheduleCount: scheduleList.length
  }
}

export function buildContextPreviewStats(options: ContextOptions): ContextPreviewStats {
  const res = buildContextInternal(options)
  return {
    text: res.text,
    estimatedTokens: estimateTokenCount(res.text),
    chars: res.text.length,
    activeRecordsCount: res.activeRecordsCount,
    trackedTeamsCount: res.trackedTeamsCount,
    pitCount: res.pitCount,
    scheduleCount: res.scheduleCount,
    focusTeamsCount: (options.focusTeams || []).length,
    truncatedMatchesCount: res.truncatedMatchesCount
  }
}

/**
 * Builds a structured, compact text snapshot of the entire event's scouting data
 * for consumption by OpenAI, Gemini, and Anthropic models.
 */
export function buildEventDataContext(options: ContextOptions): string {
  return buildContextInternal(options).text
}

export interface CompactHistoryParams {
  messages: AiChatMessageInput[]
  maxContextMsgs?: number
  historyTokenBudget?: number
  existingSummary?: string
}

export interface CompactHistoryResult {
  messages: AiChatMessageInput[]
  compactedSummary?: string
  wasCompacted: boolean
}

function estimateMessageTokens(msg: AiChatMessageInput): number {
  let total = estimateTokenCount(msg.content || '')
  if (msg.reasoning) {
    total += Math.min(200, Math.ceil(estimateTokenCount(msg.reasoning) * 0.25))
  }
  if (msg.toolCalls && msg.toolCalls.length > 0) {
    for (const tc of msg.toolCalls) {
      total += estimateTokenCount(`${tc.name} ${tc.arguments}`) + 12
    }
  }
  return Math.max(8, total + 6)
}

function extractCompactBullet(msg: AiChatMessageInput): string | null {
  const content = (msg.content || '').trim()
  if (msg.role === 'user') {
    if (!content) return null
    const clean = content.replace(/^\[Conversation History Summary\]\s*/i, '').replace(/\s+/g, ' ').trim()
    if (!clean) return null
    return `User: ${clean.slice(0, 180)}${clean.length > 180 ? '...' : ''}`
  }
  if (msg.role === 'assistant') {
    const parts: string[] = []
    if (msg.toolCalls && msg.toolCalls.length > 0) {
      parts.push(`[ToolCalls: ${msg.toolCalls.map(t => t.name).join(', ')}]`)
    }
    if (content) {
      const teams = Array.from(new Set(content.match(/(?:#\d{1,6}|Team\s+\d{1,6})/gi) || [])).slice(0, 6)
      const teamTag = teams.length > 0 ? ` (${teams.join(', ')})` : ''
      const clean = content.replace(/\s+/g, ' ').trim()
      parts.push(`Assistant${teamTag}: ${clean.slice(0, 180)}${clean.length > 180 ? '...' : ''}`)
    }
    return parts.length > 0 ? parts.join(' ') : null
  }
  if (msg.role === 'tool') {
    const name = msg.toolName || 'tool'
    const clean = content.replace(/\s+/g, ' ').trim().slice(0, 100)
    return `[Action/Tool ${name}: ${clean}]`
  }
  return null
}

/**
 * Compacts older conversation turns into a leading `user` summary message instead of
 * hard-truncating history. Never splits an `assistant(toolCalls)` message from its `tool`
 * result messages so OpenAI/Gemini/Anthropic tool-call invariants remain valid.
 */
export function compactConversationHistory(params: CompactHistoryParams): CompactHistoryResult {
  const raw = params.messages || []
  if (raw.length === 0) {
    return { messages: [], wasCompacted: false }
  }

  const maxMsgs = params.maxContextMsgs && params.maxContextMsgs > 0 ? params.maxContextMsgs : 16
  const historyBudget = params.historyTokenBudget && params.historyTokenBudget > 0 ? params.historyTokenBudget : 6000
  const recentTokenBudget = Math.max(400, Math.floor(historyBudget * 0.7))
  const summaryTokenBudget = Math.max(200, Math.floor(historyBudget * 0.3))

  // Group into atomic turns so assistant(toolCalls) + following tool results never separate
  const groups: AiChatMessageInput[][] = []
  let i = 0
  while (i < raw.length) {
    const msg = raw[i]!
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const group: AiChatMessageInput[] = [msg]
      i++
      while (i < raw.length && raw[i]!.role === 'tool') {
        group.push(raw[i]!)
        i++
      }
      groups.push(group)
    } else if (msg.role === 'tool') {
      // Skip orphan leading tool message if one somehow exists
      if (groups.length > 0) {
        groups[groups.length - 1]!.push(msg)
      }
      i++
    } else {
      groups.push([msg])
      i++
    }
  }

  const recentGroups: AiChatMessageInput[][] = []
  let keptMsgCount = 0
  let keptTokens = 0

  for (let g = groups.length - 1; g >= 0; g--) {
    const grp = groups[g]!
    const grpTokens = grp.reduce((acc, m) => acc + estimateMessageTokens(m), 0)
    const countOk = keptMsgCount + grp.length <= maxMsgs
    const tokenOk = keptTokens + grpTokens <= recentTokenBudget
    if (recentGroups.length === 0 || (countOk && tokenOk)) {
      recentGroups.unshift(grp)
      keptMsgCount += grp.length
      keptTokens += grpTokens
    } else {
      break
    }
  }

  const splitIdx = groups.length - recentGroups.length
  const olderGroups = groups.slice(0, splitIdx)
  const recentMessages = recentGroups.flat()

  if (olderGroups.length === 0 && !params.existingSummary) {
    return { messages: recentMessages, wasCompacted: false }
  }

  const olderMessages = olderGroups.flat()
  const bullets: string[] = []
  if (params.existingSummary && params.existingSummary.trim()) {
    bullets.push(params.existingSummary.trim())
  }
  for (const m of olderMessages) {
    const bullet = extractCompactBullet(m)
    if (bullet) bullets.push(`- ${bullet}`)
  }

  const teamMentions = new Set<string>()
  for (const m of olderMessages) {
    const text = m.content || ''
    const matches = text.match(/#\d{1,6}/g)
    if (matches) {
      for (const tm of matches) teamMentions.add(tm)
    }
  }

  const headerLines = ['[Conversation History Summary]']
  if (teamMentions.size > 0) {
    headerLines.push(`Teams discussed: ${Array.from(teamMentions).slice(0, 12).join(', ')}`)
  }

  const summaryLines = [...headerLines]
  for (let b = bullets.length - 1; b >= 0; b--) {
    const candidate = [summaryLines[0]!, ...(headerLines.length > 1 ? [headerLines[1]!] : []), bullets[b]!, ...summaryLines.slice(headerLines.length)].join('\n')
    if (estimateTokenCount(candidate) <= summaryTokenBudget || summaryLines.length === headerLines.length) {
      summaryLines.splice(headerLines.length, 0, bullets[b]!)
    } else {
      break
    }
  }

  const compactedSummary = summaryLines.join('\n')
  const summaryMsg: AiChatMessageInput = {
    role: 'user',
    content: compactedSummary
  }

  return {
    messages: [summaryMsg, ...recentMessages],
    compactedSummary,
    wasCompacted: true
  }
}
