import type { MatchScheduleItem, OfficialMatch } from '@/types'
import type { BatteryAsset, PitOpsState } from '@/types/pitBox'
import type { AndroidAlarmSpec } from '@/utils/androidBridge'
import { BATTERY_CHEMISTRY_PROFILES, diagnoseBattery } from './batteryEngine'
import {
  buildTeamMatchTimeline,
  computeNextMatchStatus,
  QUEUEING_THRESHOLD_MS,
  SWAP_WARNING_THRESHOLD_MS
} from './nextMatchEngine'

export interface PitAlarmPlannerInput {
  eventId: string
  nowMs: number
  batteries: BatteryAsset[]
  opsState: PitOpsState
  officialMatches: OfficialMatch[]
  schedules: MatchScheduleItem[]
  brokenMatchKeys?: Set<string>
  targetTeamNumber: number | null
}

/**
 * Pure planner translating match countdown & battery timers into deterministic Android Alarm specs.
 */
export function buildPitBoxAlarmSpecs(input: PitAlarmPlannerInput): AndroidAlarmSpec[] {
  const {
    eventId,
    nowMs,
    batteries,
    opsState,
    officialMatches,
    schedules,
    brokenMatchKeys,
    targetTeamNumber
  } = input

  if (!eventId) return []

  const specs: AndroidAlarmSpec[] = []
  const deepLinkRoute = `/event/${encodeURIComponent(eventId)}?tab=pitbox`

  const activeInRobot =
    batteries
      .filter((b) => !b.isDeleted && b.status === 'IN_ROBOT')
      .sort((a, b) => b.statusChangedAt - a.statusChangedAt)[0] ?? null

  const timeline = buildTeamMatchTimeline(targetTeamNumber, officialMatches, schedules)
  const status = computeNextMatchStatus({
    nowMs,
    timeline,
    opsState,
    activeInRobotBattery: activeInRobot,
    brokenMatchKeys,
    allEventOfficialMatches: officialMatches,
    allEventSchedules: schedules
  })

  const nextMatch = timeline.nextMatch
  if (nextMatch && status.effectiveStartMs !== null) {
    const startMs = status.effectiveStartMs
    const prepAt = startMs - SWAP_WARNING_THRESHOLD_MS
    const queueAt = startMs - QUEUEING_THRESHOLD_MS

    if (prepAt > nowMs) {
      specs.push({
        id: `${eventId}:MATCH_PREP_20M:${nextMatch.key}`,
        eventId,
        kind: 'MATCH_PREP_20M',
        title: `${nextMatch.badge} in 20m`,
        body: 'Check battery swap, tools, and robot inspection before queueing.',
        triggerEpochMs: Math.floor(prepAt),
        deepLinkRoute,
        severity: 'warning',
        matchBadge: nextMatch.badge
      })
    }

    if (queueAt > nowMs) {
      specs.push({
        id: `${eventId}:MATCH_QUEUE_8M:${nextMatch.key}`,
        eventId,
        kind: 'MATCH_QUEUE_8M',
        title: `Queue Now: ${nextMatch.badge}`,
        body: 'Match starts in 8 minutes. Head to queueing immediately.',
        triggerEpochMs: Math.floor(queueAt),
        deepLinkRoute,
        severity: 'critical',
        matchBadge: nextMatch.badge
      })
    }

    if (status.needsBatterySwapWarning) {
      const swapAt = Math.max(nowMs + 5_000, startMs - 15 * 60_000)
      if (swapAt < startMs) {
        specs.push({
          id: `${eventId}:BATTERY_SWAP:${nextMatch.key}`,
          eventId,
          kind: 'BATTERY_SWAP',
          title: `Swap Battery for ${nextMatch.badge}`,
          body: 'Active in-robot battery needs attention before this match.',
          triggerEpochMs: Math.floor(swapAt),
          deepLinkRoute,
          severity: 'critical',
          matchBadge: nextMatch.badge,
          batteryId: activeInRobot?.id ?? null
        })
      }
    }
  }

  for (const bat of batteries) {
    if (!bat || bat.isDeleted || bat.status === 'RETIRED') continue

    if (bat.status === 'COOLDOWN' && bat.statusChangedAt > 0 && bat.cooldownMinutes > 0) {
      const doneAt = bat.statusChangedAt + bat.cooldownMinutes * 60_000
      if (doneAt > nowMs) {
        specs.push({
          id: `${eventId}:BATTERY_COOLDOWN_DONE:${bat.id}`,
          eventId,
          kind: 'BATTERY_COOLDOWN_DONE',
          title: `${bat.label} Cooldown Done`,
          body: 'Battery is cool enough to start charging safely.',
          triggerEpochMs: Math.floor(doneAt),
          deepLinkRoute,
          severity: 'info',
          batteryId: bat.id
        })
      }
    }

    if (bat.status === 'CHARGING' && bat.statusChangedAt > 0 && bat.chargeTargetMinutes > 0) {
      const doneAt = bat.statusChangedAt + bat.chargeTargetMinutes * 60_000
      if (doneAt > nowMs) {
        specs.push({
          id: `${eventId}:BATTERY_CHARGE_DONE:${bat.id}`,
          eventId,
          kind: 'BATTERY_CHARGE_DONE',
          title: `${bat.label} Charge Target Reached`,
          body: 'Inspect charger peak status and begin surface-charge rest.',
          triggerEpochMs: Math.floor(doneAt),
          deepLinkRoute,
          severity: 'warning',
          batteryId: bat.id
        })
      }
    }

    if (bat.chargedAt > 0) {
      const diag = diagnoseBattery(bat, nowMs, brokenMatchKeys)
      if (diag.surfaceRestRemainingMs > 0) {
        const profile = BATTERY_CHEMISTRY_PROFILES[bat.chemistry] ?? BATTERY_CHEMISTRY_PROFILES.NIMH_12V
        const restDoneAt = bat.chargedAt + profile.surfaceRestMin * 60_000
        if (restDoneAt > nowMs) {
          specs.push({
            id: `${eventId}:BATTERY_SURFACE_REST_DONE:${bat.id}`,
            eventId,
            kind: 'BATTERY_SURFACE_REST_DONE',
            title: `${bat.label} Surface Rest Complete`,
            body: 'Ready for settled OCV/DCIR load check.',
            triggerEpochMs: Math.floor(restDoneAt),
            deepLinkRoute,
            severity: 'info',
            batteryId: bat.id
          })
        }
      }
    }
  }

  return specs.sort((a, b) => a.triggerEpochMs - b.triggerEpochMs)
}
