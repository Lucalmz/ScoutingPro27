import type { OfficialAlliance, OfficialMatch } from './index'

export type BracketSize = 4 | 6 | 8
export type AllianceSize = 2 | 3
export type PlayoffViewMode = 'bracket' | 'matrix' | 'schedule' | 'path'
export type PlayoffSyncStatus = 'idle' | 'syncing' | 'live' | 'offline_cached' | 'error'

export interface PlayoffAlliance {
  number: number
  teams: (number | null)[]
  starterIndices?: [number, number]
}

export type TeamStrengthSource =
  | 'blended'
  | 'scout_only'
  | 'opr_only'
  | 'pit_fallback'
  | 'event_median'
  | 'default'

export interface TeamStrength {
  teamNumber: number
  meanScore: number
  stdDev: number
  autoMean: number
  teleopMean: number
  endgameMean: number
  avgMobilityRpPts: number
  brokenRate: number
  sampleCount: number
  totalMatchCount: number
  brokenCount: number
  spNpOpr: number | null
  avgRating: number | null
  pitClaimedScore: number | null
  source: TeamStrengthSource
}

export interface AllianceStrength {
  allianceNumber: number
  activeTeams: number[]
  rosterTeams: number[]
  meanScore: number
  stdDev: number
  autoMean: number
  teleopMean: number
  endgameMean: number
  mobilityRpPts: number
  hasSwarmRp: boolean
  combinedBrokenRisk: number
  isComplete: boolean
}

export type BracketSlotSource =
  | { type: 'seed'; seed: number }
  | { type: 'winner'; matchId: string }
  | { type: 'loser'; matchId: string }

export interface PlayoffBracketNode {
  id: string
  label: string
  roundLabel: string
  bracket: 'upper' | 'lower' | 'finals'
  round: number
  order: number
  isReset?: boolean
  redSource: BracketSlotSource
  blueSource: BracketSlotSource
  winnerTo?: { matchId: string; slot: 'red' | 'blue' } | null
  loserTo?: { matchId: string; slot: 'red' | 'blue' } | null
}

/**
 * Official FTC playoff match mapped onto a bracket node.
 * Note: `redScore`, `blueScore`, `winner`, `redTeams`, and `blueTeams` are normalized
 * to the bracket node's Red/Blue slot orientation; `sidesSwapped` is true when
 * the raw FTC API match had Red/Blue reversed relative to the bracket template.
 */
export interface OfficialPlayoffMatchSync {
  matchId: string
  matchNum: number
  series: number
  description?: string | null
  startTime?: string | null
  redScore: number
  blueScore: number
  winner: 'red' | 'blue' | 'tie'
  sidesSwapped: boolean
  redTeams: number[]
  blueTeams: number[]
}

export interface OfficialPlayoffScheduleHint {
  matchId: string
  matchNum: number
  series: number
  description?: string | null
  startTime?: string | null
  sidesSwapped: boolean
  redTeams?: number[]
  blueTeams?: number[]
}

export interface MatchProjection {
  matchId: string
  node: PlayoffBracketNode
  redAllianceNumber: number | null
  blueAllianceNumber: number | null
  redTeams: number[]
  blueTeams: number[]
  redExpectedScore: number
  blueExpectedScore: number
  redWinProb: number
  blueWinProb: number
  predictedWinner: 'red' | 'blue' | null
  effectiveWinner: 'red' | 'blue' | null
  sourceState: 'manual' | 'official' | 'predicted' | 'pending'
  officialResult?: OfficialPlayoffMatchSync
  officialSchedule?: OfficialPlayoffScheduleHint
  manualOverride?: 'red' | 'blue'
  isPlayable: boolean
  isSkippedReset?: boolean
}

export interface AllianceOdds {
  allianceNumber: number
  titleProb: number
  finalsProb: number
  top3Prob: number
  expectedPlayoffPoints: number
  expectedRank: number
}

export interface PlayoffSimulationSummary {
  iterations: number
  durationMs: number
  allianceOdds: Record<number, AllianceOdds>
  topFinalsMatchups: Array<{ allianceA: number; allianceB: number; prob: number }>
}

export interface SwingMatchImpact {
  matchId: string
  label: string
  allianceNumber: number
  redAllianceNumber: number | null
  blueAllianceNumber: number | null
  titleProbIfRedWins: number
  titleProbIfBlueWins: number
  swingDelta: number
}

export interface PlayoffScenario {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  bracketSize: BracketSize
  allianceSize: AllianceSize
  alliances: PlayoffAlliance[]
  overrides: Record<string, 'red' | 'blue'>
}

export interface PlayoffPackageFile {
  format: 'SCOUTING_PRO_27_PLAYOFF'
  version: 1
  exportedAt: string
  eventMeta?: {
    eventId?: string
    eventName?: string
    ftcYear?: number | null
    ftcEventCode?: string | null
  }
  bracketSize: BracketSize
  allianceSize: AllianceSize
  alliances: PlayoffAlliance[]
  overrides: Record<string, 'red' | 'blue'>
  scenarios: PlayoffScenario[]
  lastOfficialSnapshot?: OfficialMatch[]
  lastOfficialAlliances?: OfficialAlliance[]
  lastOfficialTeamCount?: number | null
  lastOfficialSyncAt?: string | null
}

export interface PlayoffWorkerRequest {
  seq: number
  template: PlayoffBracketNode[]
  alliances: PlayoffAlliance[]
  overrides: Record<string, 'red' | 'blue'>
  officialResults: Record<string, OfficialPlayoffMatchSync>
  teamStrengthMap: Record<number, TeamStrength>
  iterations: number
  targetAllianceNumber: number | null
  seed?: number
}

export interface PlayoffWorkerResponse {
  seq: number
  simulation: PlayoffSimulationSummary
  swingMatches: SwingMatchImpact[]
  durationMs: number
  error?: string
}
