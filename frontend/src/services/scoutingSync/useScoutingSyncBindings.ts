import { watch, type Ref } from 'vue'
import type { Router } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useEventStore, clearPendingHostPin } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { useInboxStore } from '@/stores/inbox'
import { useToastStore } from '@/stores/toast'
import { useScheduleStore } from '@/stores/schedule'
import { usePitScoutStore } from '@/stores/pitScout'
import { useCustomFieldsStore } from '@/stores/customFields'
import { usePitBoxStore } from '@/stores/pitBox'
import {
  extractRoomExtraMetadata,
  getEpochWitnessRecord,
  isPlaceholderEventId,
  isPlaceholderHostUserId,
  saveEpochWitnessRecord,
  type EventEpochWitnessRecord,
  type WebRtcCallbacks,
  type WebRtcService
} from 'prometheus-sync/webrtc'
import { migrateClockAnchor } from 'prometheus-sync/clock'
import {
  disposeEventCrdt,
  extractMaxHlcPtFromSnapshot,
  getExistingEventCrdt,
  migrateEventCrdtId,
  type EventCrdtHandle
} from 'prometheus-sync/crdt'
import { useSyncRoomRuntime } from 'prometheus-sync/sync/useSyncRoomRuntime'
import { syncRecords, syncPitRecordsBatch, addEventMember, hasLocalHostStorage } from '@/services/api'
import { removeKnownScout, saveKnownScout } from '@/services/scoutStorage'
import { canActAsHost, flushOfflinePhotos, isDesktopHost } from '@/services/photoStorage'
import { hasAndroidLocalHostDb, isAndroidShell } from '@/utils/androidBridge'
import { notifyClientConnectedToHost, notifyClientDisconnected } from '@/services/devLogClient'
import { isMobileDevice } from '@/composables/useIsMobile'
import type { ScoutingRecord, ScoutingEvent, WebRtcMessage } from '@/types'
import {
  readAssignmentsFromCrdt,
  readPitBatteriesFromCrdt,
  readPitOpsStateFromCrdt,
  readPitRecordsFromCrdt,
  readSchedulesFromCrdt,
  readScoutingRecordsFromCrdt,
  readTeamTagsFromCrdt,
  writeCustomFieldToCrdt,
  writeMemberIdentityToCrdt,
  writePitBatteryToCrdt,
  writePitRecordToCrdt,
  writeScheduleToCrdt,
  writeScoutingRecordToCrdt,
  writeTeamTagToCrdt
} from './crdtSchema'
import {
  buildRecordCanonicalPayload,
  countersignPendingMemberIdentities,
  sanitizeIncomingCrdtSyncBody
} from './recordSignature'
import { hydrateAndBindEventCrdt } from './crdtStoreBridge'

export interface EventWebRtcBridgeOptions {
  eventId: Ref<string>
  event: Ref<ScoutingEvent | null>
  router: Router
  t: (key: string, values?: Record<string, any>) => string
}

export function useScoutingSyncBindings({
  eventId,
  event,
  router,
  t
}: EventWebRtcBridgeOptions) {
  const userStore = useUserStore()
  const eventStore = useEventStore()
  const recordStore = useRecordStore()
  const connStore = useConnectionStore()
  const inboxStore = useInboxStore()
  const scheduleStore = useScheduleStore()
  const pitStore = usePitScoutStore()
  const customFieldsStore = useCustomFieldsStore()
  const pitBoxStore = usePitBoxStore()
  const toastStore = useToastStore()

  const syncedMemberNames = new Map<string, string>()

  function persistMemberProfile(targetEventId: string, uid: string, uname: string): void {
    if (!targetEventId || !uid) return
    const cleanName = (uname || uid).trim() || uid
    saveKnownScout(targetEventId, { id: uid, name: cleanName, lastSeen: Date.now() })
    if (eventStore.isHost && hasLocalHostStorage() && syncedMemberNames.get(uid) !== cleanName) {
      syncedMemberNames.set(uid, cleanName)
      addEventMember(targetEventId, uid, cleanName).catch((err) => {
        console.warn(`[WebRTC Bridge] Failed to persist member ${uid} to backend:`, err)
        if (syncedMemberNames.get(uid) === cleanName) {
          syncedMemberNames.delete(uid)
        }
      })
    }
  }
  let crdtUnbind: (() => void) | null = null

  function publishE2eBridge(): void {
    if (!(import.meta.env.DEV || import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true')) return
    if (typeof window === 'undefined') return
    ;(window as any).__sp27E2eBridge = {
      getEventId: () => runtime.getActiveCrdtRoomId() || eventId.value,
      getHostEpoch: () => connStore.rtcService?.getHostEpoch?.() || 0,
      isHostMode: () => Boolean(connStore.rtcService?.isHostMode?.()),
      isStandbyHost: () => Boolean(connStore.isStandbyHost),
      getConnectionStatus: () => connStore.status,
      getClockNow: () => getExistingEventCrdt(runtime.getActiveCrdtRoomId() || eventId.value)?.clock.now() || 0,
      getMaxHlcPt: () => {
        const h = getExistingEventCrdt(runtime.getActiveCrdtRoomId() || eventId.value)
        return h ? extractMaxHlcPtFromSnapshot(h.store.getMergeableContent()) : 0
      },
      getCrdtSnapshot: () => getExistingEventCrdt(runtime.getActiveCrdtRoomId() || eventId.value)?.store.getMergeableContent() || null,
      flushCrdtNow: async () => await getExistingEventCrdt(runtime.getActiveCrdtRoomId() || eventId.value)?.flushNow(),
      getNormalizedState: async () => {
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        if (!h) return null
        return {
          scoutingRecords: readScoutingRecordsFromCrdt(h.store, eid)
            .map((r) => {
              let tournamentLevel = 'QUALIFICATION'
              try {
                const parsed = r.rawData ? JSON.parse(r.rawData) : null
                if (typeof parsed?.tournamentLevel === 'string' && parsed.tournamentLevel) {
                  tournamentLevel = parsed.tournamentLevel.toUpperCase()
                }
              } catch {}
              return {
                id: r.id,
                eventId: r.eventId,
                scoutId: r.scoutId,
                matchNumber: r.matchNumber,
                teamNumber: r.teamNumber,
                tournamentLevel,
                autoScore: r.autoScore,
                teleopScore: r.teleopScore,
                endgameScore: r.endgameScore,
                totalScore: r.totalScore,
                notes: r.notes,
                isBroken: Boolean(r.isBroken),
                version: r.version || 1,
                isDeleted: Boolean(r.isDeleted),
                authorPubKey: r.authorPubKey || ''
              }
            })
            .sort((a, b) => a.id.localeCompare(b.id)),
          pitRecords: readPitRecordsFromCrdt(h.store, eid)
            .map((p) => ({
              teamNumber: p.teamNumber,
              robotName: p.robotName || '',
              drivetrainType: p.drivetrainType || 'mecanum',
              weightLbs: p.weightLbs || 0,
              launcherType: p.launcherType || '',
              photoKeys: [...(p.photoKeys || [])].sort(),
              isDeleted: Boolean(p.isDeleted)
            }))
            .sort((a, b) => a.teamNumber - b.teamNumber),
          teamTags: readTeamTagsFromCrdt(h.store, eid)
            .map((tg) => ({ teamNumber: tg.teamNumber, tag: tg.tag }))
            .sort((a, b) => a.teamNumber - b.teamNumber || a.tag.localeCompare(b.tag)),
          schedules: readSchedulesFromCrdt(h.store, eid)
            .map((s) => ({
              matchNumber: s.matchNumber,
              tournamentLevel: s.tournamentLevel || 'QUALIFICATION',
              series: s.series || 0,
              red1: s.red1,
              red2: s.red2,
              blue1: s.blue1,
              blue2: s.blue2
            }))
            .sort((a, b) => a.tournamentLevel.localeCompare(b.tournamentLevel) || a.series - b.series || a.matchNumber - b.matchNumber),
          assignments: Object.values(readAssignmentsFromCrdt(h.store, eid))
            .map((a) => ({
              matchNumber: a.matchNumber,
              tournamentLevel: a.tournamentLevel || 'QUALIFICATION',
              series: a.series || 0,
              station: a.station,
              teamNumber: a.teamNumber,
              scoutId: a.scoutId || null,
              scoutName: a.scoutName || null
            }))
            .sort(
              (a, b) =>
                a.tournamentLevel.localeCompare(b.tournamentLevel) ||
                a.series - b.series ||
                a.matchNumber - b.matchNumber ||
                a.station.localeCompare(b.station)
            ),
          pitBatteries: readPitBatteriesFromCrdt(h.store, eid)
            .map((b) => ({
              id: b.id,
              label: b.label,
              status: b.status,
              cycleCount: b.cycleCount,
              isDeleted: b.isDeleted
            }))
            .sort((a, b) => a.id.localeCompare(b.id)),
          pitOpsState: readPitOpsStateFromCrdt(h.store, eid),
          conflicts: Array.from(recordStore.conflictCoords).sort()
        }
      },
      softDeleteOwnRecord: async (recordId: string) => await recordStore.deleteRecord(recordId),
      getOwnRecordIdByMatch: (matchNumber: number) =>
        recordStore.activeRecords.find((r) => r.matchNumber === Number(matchNumber) && r.scoutId === userStore.userId)?.id || null,
      updatePitFields: async (teamNumber: number, patch: Record<string, any>) => {
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        pitStore.currentEventId = eid
        const existing = pitStore.records.find((r) => r.teamNumber === Number(teamNumber))
        const base: import('@/types').PitScoutingRecord = {
          id: existing?.id || `${eid}_pit_${teamNumber}`,
          eventId: eid,
          teamNumber: Number(teamNumber),
          scoutId: userStore.userId || existing?.scoutId || '',
          scoutName: userStore.username || existing?.scoutName || '',
          robotName: existing?.robotName ?? '',
          drivetrainType: existing?.drivetrainType || 'mecanum',
          weightLbs: existing?.weightLbs ?? 0,
          chassisSize: existing?.chassisSize ?? '',
          ballCompatibility: existing?.ballCompatibility || 'universal',
          launcherType: existing?.launcherType ?? '',
          flowerMechanism: existing?.flowerMechanism ?? '',
          hasColorSensor: Boolean(existing?.hasColorSensor),
          hasDescoreMech: Boolean(existing?.hasDescoreMech),
          hasApriltagVision: Boolean(existing?.hasApriltagVision),
          odometryType: existing?.odometryType || 'none',
          claimedAutoStrategy: existing?.claimedAutoStrategy ?? '',
          claimedAutoScore: existing?.claimedAutoScore ?? 0,
          claimedTeleopCycles: existing?.claimedTeleopCycles ?? 0,
          claimedTeleopScore: existing?.claimedTeleopScore ?? 0,
          claimedTeleopPark: Boolean(existing?.claimedTeleopPark),
          claimedFlowerNectars: existing?.claimedFlowerNectars ?? 0,
          claimedFlowerBottomBonus: existing?.claimedFlowerBottomBonus ?? 0,
          claimedFlowerPollens: existing?.claimedFlowerPollens ?? 0,
          claimedGardenBalls: existing?.claimedGardenBalls ?? 0,
          claimedEndgameScore: existing?.claimedEndgameScore ?? 0,
          claimedTotalScore: existing?.claimedTotalScore ?? 0,
          photoKeys: existing?.photoKeys ? [...existing.photoKeys] : [],
          version: existing?.version ?? 1,
          isDeleted: Boolean(existing?.isDeleted)
        }
        await pitStore.saveRecord({ ...base, ...patch, eventId: eid, teamNumber: Number(teamNumber) })
      },
      addTag: async (teamNumber: number, tag: string, color = 'blue') =>
        await recordStore.addTag(runtime.getActiveCrdtRoomId() || eventId.value, Number(teamNumber), tag, color, false),
      removeTag: async (teamNumber: number, tag: string) =>
        await recordStore.removeTag(runtime.getActiveCrdtRoomId() || eventId.value, Number(teamNumber), tag),
      assignMatchScout: async (
        matchNumber: number,
        station: import('@/types').StationType,
        teamNumber: number,
        scoutId: string,
        scoutName: string
      ) => {
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        scheduleStore.currentEventId = eid
        if (!scheduleStore.schedules.some((s) => s.matchNumber === Number(matchNumber))) {
          await scheduleStore
            .importSchedules(
              eid,
              [
                {
                  id: `${eid}_M${matchNumber}`,
                  eventId: eid,
                  matchNumber: Number(matchNumber),
                  tournamentLevel: 'QUALIFICATION',
                  red1: station === 'red1' ? Number(teamNumber) : 0,
                  red2: station === 'red2' ? Number(teamNumber) : 0,
                  blue1: station === 'blue1' ? Number(teamNumber) : 0,
                  blue2: station === 'blue2' ? Number(teamNumber) : 0,
                  scoreRedFinal: null,
                  scoreBlueFinal: null
                }
              ],
              false,
              true
            )
            .catch(() => {})
        }
        await scheduleStore.assignStation(eid, Number(matchNumber), station, scoutId, scoutName, true, 'QUALIFICATION')
      },
      exportOfflineSyncPackage: async () => {
        const { createSyncPackage, buildClientExportCrdtSnapshot } = await import('@/utils/offlineSync')
        const evt = event.value || eventStore.currentEvent
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        const rawCrdt = h?.store.getMergeableContent()
        const eventRecords = recordStore.records.filter((r) => r.eventId === eid)
        return createSyncPackage({
          packetType: eventStore.isHost ? 'HOST_BROADCAST' : 'CLIENT_PUSH',
          eventId: eid,
          eventName: evt?.ftcEventCode || evt?.name || eid,
          sender: {
            userId: userStore.userId,
            username: userStore.username,
            role: eventStore.isHost ? 'HOST' : 'SCOUT'
          },
          target: {
            recipientType: eventStore.isHost ? 'ALL_SCOUTS' : 'HOST'
          },
          records: eventStore.isHost ? eventRecords : eventRecords.filter((r) => r.scoutId === userStore.userId),
          teamTags: eventStore.isHost ? recordStore.teamTags.filter((tg) => tg.eventId === eid) : undefined,
          crdtSnapshot: eventStore.isHost
            ? rawCrdt
            : buildClientExportCrdtSnapshot(rawCrdt, userStore.userId, eid)
        })
      },
      importOfflineSyncPackage: async (rawText: string, fileName = 'sync.info') => {
        const { scanFilesAndFolders, executeBatchSyncImport } = await import('@/utils/offlineSync')
        const { getOrCreateEventCrdt } = await import('prometheus-sync/crdt')
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const existingRecordOwners = new Map<string, string>()
        for (const r of recordStore.records) {
          if (r.id && r.scoutId && (!eid || !r.eventId || r.eventId === eid)) {
            existingRecordOwners.set(r.id, r.scoutId)
          }
        }
        const existingCrdt = eid ? getExistingEventCrdt(eid) : undefined
        if (existingCrdt) {
          for (const [rid, row] of Object.entries(existingCrdt.store.getTable('scouting_records'))) {
            if (typeof row?.scoutId === 'string' && row.scoutId) {
              existingRecordOwners.set(rid, row.scoutId)
            }
          }
        }
        const file = new File([rawText], fileName, { type: 'application/json' })
        const scanResult = await scanFilesAndFolders([file], eid)
        return await executeBatchSyncImport({
          scanResult,
          targetEventId: eid,
          isHost: Boolean(eventStore.isHost && !connStore.isStandbyHost),
          events: eventStore.events,
          expectedHostUserId: (event.value || eventStore.currentEvent)?.hostId,
          existingRecordOwners,
          bulkSync: recordStore.bulkSync,
          persistRecordsToDb: async (recs) => {
            if (!eventStore.isHost || connStore.isStandbyHost || !hasLocalHostStorage()) return
            await syncRecords(recs)
          },
          markSynced: recordStore.markSynced,
          applyTagsFullSync: recordStore.applyTagsFullSync,
          applyScheduleFullSync: scheduleStore.applyScheduleFullSync,
          syncExternalEvent: eventStore.syncExternal,
          applyCrdtSnapshot: (snap, snapshotEventId) =>
            getOrCreateEventCrdt(snapshotEventId || eid).persistence.applyMergeableSnapshot(snap, true),
          sanitizeClientCrdtSnapshot: async (snap, senderUserId, targetEid) => {
            if (!Array.isArray(snap) || snap.length < 2) return undefined
            const handle = getOrCreateEventCrdt(targetEid || eid)
            const curEvt = event.value || eventStore.currentEvent
            const res = await sanitizeIncomingCrdtSyncBody({
              store: handle.store,
              eventId: targetEid || eid,
              eventHostId: curEvt?.hostId,
              isHostMode: true,
              senderPeerId: `offline:${senderUserId}`,
              boundSenderUserId: senderUserId,
              localDeviceId: handle.deviceId,
              message: 3,
              body: [snap[0], snap[1], 1]
            })
            if (Array.isArray(res.msgBody) && res.msgBody.length >= 2) {
              return [res.msgBody[0], res.msgBody[1]]
            }
            return undefined
          }
        })
      },
      sendPoisonedFutureHlcFrame: async (futureYears = 10) => {
        const rtc = connStore.rtcService
        if (!rtc) throw new Error('No active WebRTC service')
        const { createMergeableStore } = await import('tinybase')
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        const evt = event.value || eventStore.currentEvent
        const futureMs = (h ? h.clock.now() : Date.now()) + Number(futureYears) * 365 * 24 * 3600 * 1000
        const poisonStore = createMergeableStore('poison-peer', () => futureMs, 300)
        writePitRecordToCrdt(
          poisonStore,
          {
            id: `${eid}_pit_99999`,
            eventId: eid,
            teamNumber: 99999,
            scoutId: userStore.userId || 'poison',
            scoutName: 'Poison',
            robotName: 'Poisoned2036',
            drivetrainType: 'mecanum',
            weightLbs: 99,
            ballCompatibility: 'universal',
            launcherType: 'None',
            flowerMechanism: 'None',
            hasColorSensor: false,
            hasDescoreMech: false,
            hasApriltagVision: false,
            odometryType: 'none',
            claimedAutoStrategy: '',
            claimedAutoScore: 0,
            claimedTeleopCycles: 0,
            claimedTeleopScore: 0,
            claimedTeleopPark: false,
            claimedFlowerNectars: 0,
            claimedFlowerBottomBonus: 0,
            claimedFlowerPollens: 0,
            claimedGardenBalls: 0,
            claimedEndgameScore: 0,
            claimedTotalScore: 0,
            photoKeys: [],
            version: 1,
            isDeleted: false
          },
          { syncPhotoKeys: false }
        )
        const snap = poisonStore.getMergeableContent()
        await rtc.sendMessage({
          type: 'CRDT_SYNC_MSG',
          eventId: eid,
          fromClientId: 'poison-peer',
          toClientId: 'host',
          requestId: null,
          message: 3,
          body: [snap[0], snap[1], 1],
          authCode: evt?.inviteCode
        })
      },
      sendForgedRecordAttacks: async (targetScoutId: string, legitRecordOverride?: ScoutingRecord) => {
        const rtc = connStore.rtcService
        if (!rtc) throw new Error('No active WebRTC service')
        const { createMergeableStore } = await import('tinybase')
        const { generateEcdsaKeyPair, exportEcdsaPublicKey, signDataEcdsa } = await import('prometheus-sync/utils/crypto')
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        if (!h) throw new Error('CRDT handle missing for forged attack test')
        const legitRecord =
          legitRecordOverride ||
          readScoutingRecordsFromCrdt(h.store, eid).find((r) => r.scoutId === targetScoutId && Boolean(r.authorSig))
        if (!legitRecord) {
          throw new Error(`No signed record found in local CRDT for scout ${targetScoutId}`)
        }
        const evt = event.value || eventStore.currentEvent
        const now = h.clock.now() + 250

        // Attack 1: Tamper totalScore while keeping legitRecord's original ECDSA signature
        const tamperStore = createMergeableStore('e2e-tamper', () => now, 300)
        writeScoutingRecordToCrdt(tamperStore, {
          ...legitRecord,
          id: 'rec-attack-tampered',
          eventId: eid,
          totalScore: 9999
        })
        const snap1 = tamperStore.getMergeableContent()
        await rtc.sendMessage({
          type: 'CRDT_SYNC_MSG',
          eventId: eid,
          fromClientId: 'e2e-tamper',
          toClientId: 'host',
          requestId: null,
          message: 3,
          body: [snap1[0], snap1[1], 1],
          authCode: evt?.inviteCode
        })

        // Attack 2: Generate a rogue ECDSA keypair, claim scoutId=targetScoutId and self-sign
        const rogueKp = await generateEcdsaKeyPair()
        const roguePubHex = await exportEcdsaPublicKey(rogueKp.publicKey)
        const forgedRec: ScoutingRecord = {
          ...legitRecord,
          id: 'rec-attack-rogue',
          eventId: eid,
          scoutId: targetScoutId,
          matchNumber: 88,
          teamNumber: 8888,
          totalScore: 8888,
          authorPubKey: roguePubHex,
          authorSig: ''
        }
        forgedRec.authorSig = await signDataEcdsa(rogueKp.privateKey, buildRecordCanonicalPayload(forgedRec))

        const rogueStore = createMergeableStore('e2e-rogue', () => now + 50, 300)
        writeMemberIdentityToCrdt(rogueStore, {
          eventId: eid,
          userId: targetScoutId,
          deviceId: 'dev_rogue_e2e',
          signingPubKeyHex: roguePubHex,
          trustedAt: now
        })
        writeScoutingRecordToCrdt(rogueStore, forgedRec)
        const snap2 = rogueStore.getMergeableContent()
        await rtc.sendMessage({
          type: 'CRDT_SYNC_MSG',
          eventId: eid,
          fromClientId: 'e2e-rogue',
          toClientId: 'host',
          requestId: null,
          message: 3,
          body: [snap2[0], snap2[1], 1],
          authCode: evt?.inviteCode
        })
      },
      sendUnauthorizedTableAttack: async (targetTeamNumber: number, targetHostTag: string) => {
        const rtc = connStore.rtcService
        if (!rtc) throw new Error('No active WebRTC service')
        const { createMergeableStore } = await import('tinybase')
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        const evt = event.value || eventStore.currentEvent
        const now = (h ? h.clock.now() : Date.now()) + 1000
        const attackStore = createMergeableStore('e2e-table-attack', () => now, 300)
        writeCustomFieldToCrdt(attackStore, {
          id: 'cf-e2e-rogue',
          eventId: eid,
          target: 'MATCH',
          phase: 'overall',
          name: 'Rogue Field',
          fieldKey: 'rogue_e2e_field',
          fieldType: 'number',
          required: false,
          orderSeq: 99,
          isActive: true
        })
        writeScheduleToCrdt(attackStore, {
          id: `${eid}_QUALIFICATION_99`,
          eventId: eid,
          matchNumber: 99,
          tournamentLevel: 'QUALIFICATION',
          red1: 9991,
          red2: 9992,
          blue1: 9993,
          blue2: 9994
        })
        writeTeamTagToCrdt(
          attackStore,
          {
            id: `${eid}_tag_${targetTeamNumber}_${targetHostTag}`,
            eventId: eid,
            teamNumber: Number(targetTeamNumber),
            tag: targetHostTag,
            color: 'blue',
            isPreset: false,
            createdBy: evt?.hostId || 'host'
          },
          false
        )
        const snap = attackStore.getMergeableContent()
        await rtc.sendMessage({
          type: 'CRDT_SYNC_MSG',
          eventId: eid,
          fromClientId: 'e2e-table-attack',
          toClientId: 'host',
          requestId: null,
          message: 3,
          body: [snap[0], snap[1], 1],
          authCode: evt?.inviteCode
        })
      },
      addBatteryForTest: (id: string, label: string) => {
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        if (!h) throw new Error('CRDT handle missing')
        writePitBatteryToCrdt(h.store, {
          id,
          eventId: eid,
          label,
          tagColor: 'green',
          status: 'READY',
          chemistry: 'NIMH_12V',
          voltageV: 13.1,
          internalResistanceMOhm: 35,
          loadedVoltageV: -1,
          loadTestCurrentA: -1,
          postChargeVoltageV: -1,
          chargedAt: Date.now(),
          lastChargeDurationMin: 45,
          lastChargedMah: 2200,
          lastMeasuredAt: Date.now(),
          skippedCooldown: false,
          baselineIrMOhm: 30,
          postMatchVoltageV: -1,
          cycleCount: 1,
          lastMatchKey: '',
          statusChangedAt: Date.now(),
          cooldownMinutes: 15,
          chargeTargetMinutes: 45,
          healthGrade: 'A',
          notes: 'E2E stability test battery',
          updatedBy: userStore.username || 'e2e',
          isDeleted: false
        })
      },
      seedLargeRecordsForTest: async (count: number) => {
        const eid = runtime.getActiveCrdtRoomId() || eventId.value
        const h = getExistingEventCrdt(eid)
        if (!h) throw new Error('CRDT handle missing')
        const pad = 'Z'.repeat(2400)
        const nowIso = new Date().toISOString()
        const recs: ScoutingRecord[] = []
        for (let i = 1; i <= count; i++) {
          recs.push({
            id: `e2e_large_${i}`,
            eventId: eid,
            scoutId: userStore.userId || 'host',
            scoutName: userStore.username || 'host',
            matchNumber: i,
            teamNumber: 27570,
            autoScore: 20,
            teleopScore: 40,
            endgameScore: 10,
            totalScore: 70,
            notes: `Large payload record ${i}`,
            rawData: JSON.stringify({ allianceColor: 'red', notesPad: pad }),
            syncStatus: 'SYNCED',
            createdAt: nowIso,
            updatedAt: nowIso,
            isBroken: false,
            isDeleted: false,
            version: 1
          })
        }
        await recordStore.bulkSync(recs)
        h.store.transaction(() => {
          for (const rec of recs) {
            writeScoutingRecordToCrdt(h.store, rec)
          }
        })
      }
    }
  }

  async function migrateBridgeCrdtId(oldId: string, newId: string, inviteCode?: string): Promise<void> {
    if (!oldId || !newId || oldId === newId) return
    await runtime.migrateCrdtRoomId(oldId, newId, inviteCode, async () => {
      crdtUnbind?.()
      crdtUnbind = null
      await migrateEventCrdtId(oldId, newId, { inviteCode })
      const curEvt = event.value || eventStore.currentEvent
      const hasLocalDb = isDesktopHost() || hasAndroidLocalHostDb()
      const session = await hydrateAndBindEventCrdt({
        eventId: newId,
        inviteCode,
        userId: userStore.userId,
        eventHostId: curEvt?.hostId,
        getHostEpoch: () => Math.max(1, connStore.rtcService?.getHostEpoch?.() || 0, getEpochWitnessRecord(inviteCode || curEvt?.inviteCode || '')?.highestSeenEpoch || 0),
        isDesktopHost: hasLocalDb && (!isAndroidShell() || hasAndroidLocalHostDb()),
        ...(hasAndroidLocalHostDb() && !isPlaceholderEventId(newId) ? { enableHttp: true } : {}),
        stores: { pitStore, scheduleStore, customFieldsStore, recordStore, pitBoxStore }
      })
      await recordStore.reSignEventAuthorRecords?.(newId)
      crdtUnbind = session.unbind
      return session.handle
    })
    publishE2eBridge()
  }

  async function migrateEventScopedState(oldId: string, newId: string, inviteCode?: string): Promise<void> {
    recordStore.migrateEventId(oldId, newId)
    pitStore.migrateEventId(oldId, newId)
    scheduleStore.migrateEventId(oldId, newId)
    customFieldsStore.migrateEventId?.(oldId, newId)
    pitBoxStore.migrateEventId?.(oldId, newId)
    migrateClockAnchor(oldId, newId)
    if (inviteCode) {
      migrateClockAnchor(inviteCode, newId)
    }
    try {
      const { migrateMobilePhotosEventId } = await import('@/services/mobilePhotoCache')
      await migrateMobilePhotosEventId(oldId, newId)
    } catch {}
    await migrateBridgeCrdtId(oldId, newId, inviteCode)
  }

  const runtime = useSyncRoomRuntime<ScoutingEvent, ScoutingRecord, WebRtcMessage>({
    getRoomId: () => eventId.value,
    getRoomMetadata: () => event.value || eventStore.currentEvent,
    getIdentity: () => ({
      userId: userStore.userId,
      username: userStore.username,
      token: userStore.user?.token
    }),
    canActAsHost: () => canActAsHost(),
    isRoomHost: () => eventStore.isHost,
    isSessionConflictActive: () => Boolean(connStore.sessionConflict),
    isStandbyHost: () => {
      const rtc = connStore.rtcService
      return Boolean(connStore.isStandbyHost || (typeof rtc?.isStandbyHost === 'function' && rtc.isStandbyHost()))
    },
    getConnectionStatus: () => connStore.status,
    getCurrentRtcService: () => connStore.rtcService as WebRtcService<ScoutingEvent, ScoutingRecord, WebRtcMessage> | null,
    setCurrentRtcService: (rtc) => {
      connStore.setRtcService(rtc)
    },
    setCrdtSyncTrigger: (fn) => {
      connStore.setCrdtSyncTrigger(fn)
    },
    onCrdtFutureClockSkew: ({ handle, senderPeerId, scan }) => {
      console.warn('[CRDT:ClockGuard] Future HLC skew detected:', {
        senderPeerId,
        maxSkewMs: scan.maxSkewMs,
        maxIncomingPt: scan.maxIncomingPt
      })
      if (import.meta.env.DEV || import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true') {
        if (typeof window !== 'undefined') {
          const win = window as any
          const list = Array.isArray(win.__LAST_CRDT_FUTURE_SKEW__) ? win.__LAST_CRDT_FUTURE_SKEW__ : []
          list.push({
            ts: Date.now(),
            eventId: handle.eventId,
            senderPeerId,
            maxSkewMs: scan.maxSkewMs,
            maxIncomingPt: scan.maxIncomingPt
          })
          if (list.length > 50) {
            list.splice(0, list.length - 50)
          }
          win.__LAST_CRDT_FUTURE_SKEW__ = list
        }
      }
    },
    sanitizeIncomingCrdtMessage: async ({ handle, senderPeerId, msg, pullContext, rtc, metadata }) => {
      const isHost = Boolean(rtc?.isHostMode?.())
      const eventHostId = metadata?.hostId || undefined
      const boundSenderUserId = isHost
        ? rtc?.getPeerUserId?.(senderPeerId)
        : (rtc?.getPeerUserId?.(senderPeerId) || eventHostId)
      const res = await sanitizeIncomingCrdtSyncBody({
        store: handle.store,
        eventId: handle.eventId,
        eventHostId,
        isHostMode: isHost,
        senderPeerId,
        boundSenderUserId,
        localDeviceId: handle.deviceId,
        pullContext,
        message: msg.message,
        body: msg.body
      })
      if (
        res.rejectedRecords.length > 0 ||
        res.rejectedIdentities.length > 0 ||
        (res.rejectedTableMutations?.length ?? 0) > 0
      ) {
        console.warn(
          '[CRDT:Security] Rejected inbound CRDT rows:',
          JSON.stringify({
            senderPeerId,
            rejectedRecords: res.rejectedRecords,
            rejectedIdentities: res.rejectedIdentities,
            rejectedTableMutations: res.rejectedTableMutations ?? []
          })
        )
        if (import.meta.env.DEV || import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true') {
          if (typeof window !== 'undefined') {
            const win = window as any
            const list = Array.isArray(win.__LAST_CRDT_SECURITY_REJECTS__)
              ? win.__LAST_CRDT_SECURITY_REJECTS__
              : []
            list.push({
              ts: Date.now(),
              eventId: handle.eventId,
              senderPeerId,
              rejectedRecords: res.rejectedRecords,
              rejectedIdentities: res.rejectedIdentities,
              rejectedTableMutations: res.rejectedTableMutations ?? []
            })
            if (list.length > 50) {
              list.splice(0, list.length - 50)
            }
            win.__LAST_CRDT_SECURITY_REJECTS__ = list
          }
        }
      }
      return { ...msg, body: res.msgBody }
    },
    onCrdtPeerSyncSettled: ({ handle, rtc }) => {
      if (rtc?.isHostMode?.()) {
        void countersignPendingMemberIdentities({
          store: handle.store,
          eventId: handle.eventId,
          eventHostId: (event.value || eventStore.currentEvent)?.hostId,
          currentUserId: userStore.userId
        })
        return
      }
      const pendingIds = recordStore.records
        .filter((r) => r.eventId === handle.eventId && r.syncStatus === 'PENDING')
        .map((r) => r.id)
      if (pendingIds.length > 0) {
        void recordStore.markSynced(pendingIds)
      }
    },
    getExtraRtcCallbacks: (): Partial<WebRtcCallbacks<ScoutingEvent, ScoutingRecord>> => ({
      onRecordsReceived: async (records: ScoutingRecord[]): Promise<ScoutingRecord[]> => {
        const accepted = await recordStore.bulkSync(records)
        if (accepted.length > 0) {
          const first = accepted[0]
          if (accepted.length === 1 && first) {
            toastStore.showToast(
              t('webrtc.single_record_received', {
                team: first.teamNumber,
                match: first.matchNumber
              }),
              'info'
            )
          } else {
            toastStore.showToast(
              t('webrtc.batch_records_received', {
                count: accepted.length
              }),
              'info'
            )
          }
        }
        return accepted
      },
      onAckReceived: (ids: string[], _stampedRecords?: ScoutingRecord[], rejectedRecordIds?: string[]) => {
        const rejectedSet = new Set(rejectedRecordIds || [])
        const acceptedIds = ids.filter((id) => !rejectedSet.has(id))
        if (acceptedIds.length > 0) {
          void recordStore.markSynced(acceptedIds)
        }
      },
      onRequestSync: (_sinceVersion, senderId) => {
        // Data sync is handled exclusively by TinyBase CRDT synchronizer;
        // REQUEST_SYNC only performs peer identity binding & outbox flush.
        if (
          import.meta.env.VITE_DISABLE_HOST_DEV_LOG !== 'true' &&
          isDesktopHost() &&
          eventStore.isHost &&
          !connStore.isStandbyHost &&
          senderId &&
          connStore.rtcService
        ) {
          const inviteCode = event.value?.inviteCode || eventStore.currentEvent?.inviteCode
          const rtc = connStore.rtcService
          const hostSessionId = rtc.getCurrentHostSessionId?.() || undefined
          void import('@/services/devLogHost').then(({ notifyPeerDevLogEnabled }) =>
            notifyPeerDevLogEnabled(
              (payload, targetId) => rtc.sendMessage(payload, targetId),
              senderId,
              inviteCode,
              hostSessionId
            )
          )
        }
      },
      onTagUpdateReceived: (tag, action, eventIdVal) => {
        const curId = eventStore.currentEvent?.id
        const isMatch =
          eventIdVal === curId ||
          (Boolean(curId) &&
            Boolean(eventIdVal) &&
            (isPlaceholderEventId(curId) || isPlaceholderEventId(eventIdVal)))
        if (isMatch) {
          recordStore.applyTagUpdate(tag, action)
        }
      },
      onRequestTagsSync: (senderId) => {
        if (eventStore.currentEvent?.id && connStore.rtcService) {
          connStore.rtcService.sendTagsFullSync(
            recordStore.getTagsForEvent(eventStore.currentEvent.id),
            eventStore.currentEvent.id,
            senderId
          )
        }
      },
      onTagsFullSyncReceived: (tags, eventIdVal) => {
        const curId = eventStore.currentEvent?.id
        const isMatch =
          eventIdVal === curId ||
          (Boolean(curId) &&
            Boolean(eventIdVal) &&
            (isPlaceholderEventId(curId) || isPlaceholderEventId(eventIdVal)))
        if (isMatch) {
          const targetEid = eventIdVal && !isPlaceholderEventId(eventIdVal) ? eventIdVal : curId || eventIdVal
          recordStore.applyTagsFullSync(tags, targetEid)
        }
      },
      onRequestScheduleSync: async (senderId) => {
        try {
          if (eventStore.isHost && connStore.rtcService) {
            const eid = eventStore.currentEvent?.id || eventId.value
            const allSchedules = eid
              ? scheduleStore.schedules.filter((s) => !s.eventId || s.eventId === eid)
              : scheduleStore.schedules
            const allAssignments = Object.values(scheduleStore.assignments).filter(
              (a) => !eid || !a.eventId || a.eventId === eid
            )
            const CHUNK_SIZE = 20
            if (allSchedules.length <= CHUNK_SIZE) {
              await connStore.rtcService.sendMessage(
                {
                  type: 'SCHEDULE_FULL_SYNC',
                  schedules: allSchedules,
                  assignments: allAssignments
                },
                senderId
              )
            } else {
              const totalBatches = Math.ceil(allSchedules.length / CHUNK_SIZE)
              const syncId = `sched-${Date.now()}`
              const allMatchNums = new Set(allSchedules.map((s) => Number(s.matchNumber)))
              for (let i = 0; i < totalBatches; i++) {
                const batchSchedules = allSchedules.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
                const batchMatchNums = new Set(batchSchedules.map((s) => Number(s.matchNumber)))
                const batchAssignments =
                  i === totalBatches - 1
                    ? allAssignments.filter(
                        (a) => batchMatchNums.has(Number(a.matchNumber)) || !allMatchNums.has(Number(a.matchNumber))
                      )
                    : allAssignments.filter((a) => batchMatchNums.has(Number(a.matchNumber)))

                await connStore.rtcService.sendMessage(
                  {
                    type: 'SCHEDULE_BATCH_SYNC',
                    batchIndex: i,
                    totalBatches,
                    schedules: batchSchedules,
                    assignments: batchAssignments,
                    syncId
                  },
                  senderId
                )
              }
            }
          }
        } catch (err) {
          console.warn('[EventView] Failed to respond to onRequestScheduleSync:', err)
        }
      },
      onScheduleFullSyncReceived: (incomingSchedules, incomingAssignments) => {
        scheduleStore.applyScheduleFullSync(incomingSchedules, incomingAssignments)
      },
      onScheduleBatchSyncReceived: (incomingSchedules, incomingAssignments, batchIndex, totalBatches) => {
        scheduleStore.applyScheduleBatchSync(incomingSchedules, incomingAssignments, batchIndex, totalBatches)
      },
      onAssignmentUpdateReceived: (incomingAssignment) => {
        if (eventStore.isHost && !connStore.isStandbyHost) return
        scheduleStore.applyAssignmentUpdate(incomingAssignment)
      },
      onPitScoutUpdateReceived: (incomingRecord) => {
        pitStore.applyRemoteUpdate(incomingRecord)
      },
      onPitScoutBatchSyncReceived: (incomingRecords) => {
        pitStore.applyFullSync(incomingRecords)
        if (eventStore.isHost && hasLocalHostStorage() && eventStore.currentEvent?.id) {
          syncPitRecordsBatch(eventStore.currentEvent.id, incomingRecords).catch((e) => {
            console.warn('[Host] Failed to persist remote pit batch to DB:', e)
          })
        }
      },
      onPitScoutAckReceived: (teamNumbers) => {
        pitStore.markSynced(teamNumbers)
      },
      onPitScoutFullSyncReceived: (incomingRecords) => {
        pitStore.applyFullSync(incomingRecords)
      },
      onRequestPitSync: async (senderId) => {
        try {
          if (eventStore.isHost && connStore.rtcService) {
            const eid = eventStore.currentEvent?.id || eventId.value
            const allRecords = eid
              ? pitStore.records.filter((r) => !r.eventId || r.eventId === eid)
              : pitStore.records
            const CHUNK_SIZE = 15
            if (allRecords.length <= CHUNK_SIZE) {
              await connStore.rtcService.sendMessage(
                {
                  type: 'PIT_SCOUT_FULL_SYNC',
                  records: allRecords
                },
                senderId
              )
            } else {
              for (let i = 0; i < allRecords.length; i += CHUNK_SIZE) {
                const chunk = allRecords.slice(i, i + CHUNK_SIZE)
                await connStore.rtcService.sendMessage(
                  {
                    type: 'PIT_SCOUT_BATCH_SYNC',
                    records: chunk
                  },
                  senderId
                )
              }
            }
          }
        } catch (err) {
          console.warn('[EventView] Failed to respond to onRequestPitSync:', err)
        }
      },
      onOfficialRosterSyncReceived: (incomingTeams) => {
        pitStore.applyOfficialRosterSync(incomingTeams)
      },
      onRequestCustomFieldsSync: (senderId) => {
        try {
          if (eventStore.isHost && connStore.rtcService && eventStore.currentEvent?.id) {
            connStore.rtcService
              .sendMessage(
                {
                  type: 'CUSTOM_FIELDS_FULL_SYNC',
                  eventId: eventStore.currentEvent.id,
                  fields: customFieldsStore.getFields(eventStore.currentEvent.id)
                },
                senderId
              )
              .catch((err: any) => {
                console.warn('[EventView] Failed to send custom fields full sync:', err)
              })
          }
        } catch (err) {
          console.warn('[EventView] Failed to respond to onRequestCustomFieldsSync:', err)
        }
      },
      onCustomFieldsFullSyncReceived: (incomingFields, eventIdVal) => {
        const targetId = eventIdVal || eventStore.currentEvent?.id
        if (targetId) {
          customFieldsStore.applyFullSync(targetId, incomingFields)
        }
      },
      onCustomFieldUpdateReceived: (field, action, eventIdVal) => {
        if (eventStore.isHost && !connStore.isStandbyHost) return
        const targetId = eventIdVal || eventStore.currentEvent?.id
        if (targetId) {
          customFieldsStore.applyRemoteUpdate(targetId, field, action)
        }
      },
      onIdentityMigration: async (eventIdVal: string, oldScoutId: string, newScoutId: string, newScoutName: string) => {
        recordStore.migrateScoutId(oldScoutId, newScoutId, newScoutName)
        scheduleStore.migrateScoutId(oldScoutId, newScoutId, newScoutName)
        pitStore.migrateScoutId(oldScoutId, newScoutId, newScoutName)
        if (oldScoutId && oldScoutId !== newScoutId) {
          removeKnownScout(eventIdVal, oldScoutId)
          syncedMemberNames.delete(oldScoutId)
        }
        const existingConnected = connStore.connectedScouts.find(
          (s) => s.id === oldScoutId || s.id === newScoutId
        )
        if (existingConnected) {
          if (oldScoutId && oldScoutId !== newScoutId) {
            connStore.removeConnectedScout(oldScoutId)
          }
          const initialTransport =
            connStore.rtcService?.getScoutTransportInfo?.(newScoutId) ?? existingConnected.transportInfo ?? null
          connStore.addConnectedScout(newScoutId, newScoutName, initialTransport)
        }
        persistMemberProfile(eventIdVal, newScoutId, newScoutName)
        if (eventStore.isHost && hasLocalHostStorage()) {
          try {
            const { migrateScoutRecords } = await import('@/services/api')
            await migrateScoutRecords(eventIdVal, oldScoutId, newScoutId, newScoutName)
          } catch (e) {
            console.warn('[Host] Failed to migrate scout records in DB:', e)
          }
        }
      }
    }),
    events: {
      onAuthRequired: () => {
        router.replace('/')
      },
      onStatusChange: (s) => {
        connStore.setStatus(s)
        if (!eventStore.isHost || connStore.isStandbyHost) {
          const inviteCode = event.value?.inviteCode || eventStore.currentEvent?.inviteCode || ''
          if (s === 'connected' && inviteCode) {
            notifyClientConnectedToHost(inviteCode)
          } else if (s === 'offline' || s === 'long_offline' || s === 'degraded' || s === 'unstable') {
            notifyClientDisconnected()
          }
        }
      },
      onPeerConnected: (userId, userName) => {
        const initialTransport = connStore.rtcService?.getScoutTransportInfo?.(userId) ?? null
        connStore.addConnectedScout(userId, userName, initialTransport)
        if (connStore.rtcService) {
          inboxStore.flushOutbox(connStore.rtcService, userId)
        }
        const currentEventId = eventStore.currentEvent?.id || eventId.value
        if (currentEventId && userId) {
          persistMemberProfile(currentEventId, userId, userName)
        }
      },
      onPeerDisconnected: (userId) => {
        connStore.removeConnectedScout(userId)
      },
      onPeerTransportInfoChanged: (userId, info) => {
        connStore.setScoutTransportInfo(userId, info)
      },
      onTransportInfoChanged: (info) => {
        connStore.setTransportInfo(info)
      },
      onSessionConflict: (conflict) => {
        connStore.setSessionConflict(conflict)
      },
      onTakeoverPrompt: (requesterUsername, timeoutSeconds) => {
        connStore.setTakeoverPrompt({ requesterUsername, timeoutSeconds })
      },
      onTakeoverSuccess: () => {
        connStore.clearSessionConflict()
        toastStore.showToast(t('conflict.takeover_success') || '会话接管成功！', 'success')
      },
      onSessionKicked: (reason) => {
        connStore.setIsKicked({ reason })
        connStore.setStatus('offline')
        const msg = reason === 'TAKEOVER_TIMEOUT' ? t('kicked.timeout_msg') : t('kicked.permit_msg')
        toastStore.showError(msg)
      },
      onSasVerificationRequired: (peer, fingerprint) => {
        connStore.setPendingSas({
          peerId: peer.peerId,
          username: peer.username,
          ecdhPublicKey: peer.ecdhPublicKey,
          fingerprint
        })
      },
      onSasVerified: (peerId) => {
        connStore.clearPendingSas(peerId)
        toastStore.showToast(t('connection.sas_verified_toast'), 'success')
      },
      onSasRejected: (peerId, reason) => {
        connStore.clearPendingSas(peerId)
        toastStore.showToast(t('event.sas_rejected_toast', { reason: reason || '' }), 'warning')
      },
      onIceStalled: (isStalled) => {
        connStore.setIsIceStalled(isStalled)
      },
      onStandbyChange: (isStandby, info) => {
        connStore.setStandbyHost(isStandby, info)
        if (isStandby) {
          toastStore.showToast(t('event.standby_host_toast'), 'info')
        }
      },
      onHostPromoted: () => {
        connStore.setStandbyHost(false)
        toastStore.showToast(t('event.host_activated'), 'success')
      },
      onHostDemoted: (info) => {
        connStore.setStandbyHost(true, info)
        toastStore.showToast(t('event.demoted_to_standby'), 'warning')
      },
      onActiveHostLeft: (wasStandby) => {
        connStore.setTransportInfo(null)
        if (wasStandby) {
          connStore.setStatus('degraded')
          toastStore.showToast(t('event.host_exited_takeover_available'), 'warning', 7000)
        } else {
          connStore.setStatus('offline')
          toastStore.showToast(t('event.host_left'), 'info')
        }
      },
      onHostDisconnected: () => {
        connStore.setTransportInfo(null)
        connStore.setStatus('degraded')
      },
      onWitnessDiscovered: async (witness: EventEpochWitnessRecord) => {
        const curEvt = event.value || eventStore.currentEvent
        const curId = (router.currentRoute.value.params.eventId as string) || curEvt?.id || eventId.value
        const upperCode = (witness.inviteCode || curEvt?.inviteCode || '').trim().toUpperCase()
        const alreadyAuthoritative = !isPlaceholderEventId(curId) && curId === witness.authoritativeEventId

        // Authoritative event shield: once this client/host holds a non-placeholder event UUID,
        // ignore foreign epoch witnesses carrying a conflicting event UUID or hostUserId so
        // poisoned MQTT retained beacons cannot rename or migrate a legitimate event.
        if (!isPlaceholderEventId(curId)) {
          if (witness.authoritativeEventId && !isPlaceholderEventId(witness.authoritativeEventId) && witness.authoritativeEventId !== curId) {
            console.warn(
              `[WebRTC Bridge] Blocked foreign witness eventId "${witness.authoritativeEventId}" against authoritative "${curId}"`
            )
            return { abortUpgrade: true }
          }
          if (
            curEvt?.hostId &&
            !isPlaceholderHostUserId(curEvt.hostId) &&
            witness.hostUserId &&
            !isPlaceholderHostUserId(witness.hostUserId) &&
            witness.hostUserId !== curEvt.hostId
          ) {
            console.warn(
              `[WebRTC Bridge] Blocked foreign witness hostUserId "${witness.hostUserId}" against authoritative "${curEvt.hostId}"`
            )
            return { abortUpgrade: true }
          }
        }
        const witnessFtcYear =
          typeof witness.extra?.ftcYear === 'number' ? witness.extra.ftcYear : undefined
        const witnessFtcEventCode =
          typeof witness.extra?.ftcEventCode === 'string' ? witness.extra.ftcEventCode : undefined

        let actualEvent: ScoutingEvent =
          alreadyAuthoritative && curEvt && curEvt.hostId === witness.hostUserId
            ? curEvt
            : {
                id: witness.authoritativeEventId,
                name: witness.eventName || curEvt?.name || `Event ${upperCode}`,
                inviteCode: upperCode,
                hostId: witness.hostUserId || curEvt?.hostId || 'external_host',
                ftcYear: witnessFtcYear ?? curEvt?.ftcYear,
                ftcEventCode: witnessFtcEventCode ?? curEvt?.ftcEventCode
              }

        if (!alreadyAuthoritative || curEvt?.hostId !== actualEvent.hostId) {
          // 原因：仅运行本地独立 H2 后端的桌面端节点（如备用 Host）才需要将远端权威赛事落库并过户本地 ext_ 存根；
          // 手机端或局域网浏览器从 Host 同源页面加载，其 /api 请求会直接打到 Host 自己的本地后端，
          // 调用 external-sync 会触发 403（非赛事 Host 禁止修改权威赛事）并在蜂窝网下产生无效 fetch 超时。
          if (isDesktopHost() || hasAndroidLocalHostDb()) {
            try {
              const { hasLocalHostStorage, syncExternalEvent } = await import('@/services/api')
              if (hasLocalHostStorage()) {
                const synced = await syncExternalEvent(actualEvent)
                if (synced && synced.id) {
                  actualEvent = synced
                }
              }
            } catch {}
          }

          eventStore.migratePlaceholder(curId, actualEvent)
          connStore.rtcService?.setEventMetadata(actualEvent)
          if (curId && actualEvent.id && curId !== actualEvent.id) {
            await migrateEventScopedState(curId, actualEvent.id, upperCode)
            await router.replace({
              path: `/event/${actualEvent.id}`,
              query: router.currentRoute.value.query
            })
          }
        }

        return { resolvedHostUserId: actualEvent.hostId }
      },
      onRoomMetadataReceived: async (eventMeta: ScoutingEvent) => {
        if (!eventMeta || !eventMeta.id) {
          console.warn('[EventView] Received invalid empty event metadata:', eventMeta)
          return
        }
        let actualEvent = eventMeta
        // 原因：手机端/局域网浏览器的 origin 即为主机自身后端（或纯静态 PWA），直接在内存中采纳权威元数据即可；
        // 若盲目请求 POST /api/events/external-sync，打到 Host 本机后端必报 403（防夺权守卫），切蜂窝后还会挂起等待超时。
        // 仅运行本地 H2 后端的桌面节点（如电脑备用 Host）才需要通过 external-sync 持久化权威赛事与清理存根。
        if (isDesktopHost() || hasAndroidLocalHostDb()) {
          try {
            const { hasLocalHostStorage, syncExternalEvent } = await import('@/services/api')
            if (hasLocalHostStorage()) {
              const synced = await syncExternalEvent(eventMeta)
              if (synced && typeof synced === 'object' && !Array.isArray(synced) && synced.id) {
                actualEvent = synced
              }
            }
          } catch (e) {
            console.warn('[EventView] Failed to sync external event metadata:', e)
          }
        }

        const currentRouteEventId = router.currentRoute.value.params.eventId as string
        const upperRouteId = (currentRouteEventId || '').trim().toUpperCase()
        const upperInviteCode = (actualEvent.inviteCode || '').trim().toUpperCase()

        // Guard against conflicting metadata arriving for an already-authoritative local event.
        const existingCur = event.value || eventStore.currentEvent
        if (currentRouteEventId && !isPlaceholderEventId(currentRouteEventId)) {
          if (actualEvent.id !== currentRouteEventId) {
            console.warn(
              `[WebRTC Bridge] Blocked conflicting EVENT_METADATA "${actualEvent.id}" against authoritative "${currentRouteEventId}"`
            )
            return
          }
          if (
            existingCur?.hostId &&
            !isPlaceholderHostUserId(existingCur.hostId) &&
            actualEvent.hostId &&
            !isPlaceholderHostUserId(actualEvent.hostId) &&
            actualEvent.hostId !== existingCur.hostId
          ) {
            console.warn(
              `[WebRTC Bridge] Blocked conflicting EVENT_METADATA hostId "${actualEvent.hostId}" against authoritative "${existingCur.hostId}"`
            )
            return
          }
        }

        if (upperInviteCode && actualEvent.id && !isPlaceholderEventId(actualEvent.id)) {
          clearPendingHostPin(upperInviteCode)
          const metaExtra = extractRoomExtraMetadata(actualEvent)
          saveEpochWitnessRecord({
            inviteCode: upperInviteCode,
            authoritativeEventId: actualEvent.id,
            eventName: actualEvent.name || '',
            hostUserId: actualEvent.hostId || '',
            ...(metaExtra ? { extra: metaExtra } : {}),
            highestSeenEpoch: 0
          })
        }
        connStore.rtcService?.setEventMetadata(actualEvent)

        const isEphemeralPlaceholder = Boolean(
          upperRouteId &&
          upperInviteCode &&
          (
            (!isDesktopHost() && upperRouteId === `EVT-${upperInviteCode}`) ||
            upperRouteId === `EXT_${upperInviteCode}`
          )
        )

        if (isEphemeralPlaceholder && currentRouteEventId) {
          eventStore.migratePlaceholder(currentRouteEventId, actualEvent)
        } else {
          eventStore.setCurrentEvent(actualEvent)
          const existingIdx = eventStore.events.findIndex((e) => e.id === actualEvent.id)
          if (existingIdx >= 0) {
            eventStore.events[existingIdx] = actualEvent
          } else {
            eventStore.events.push(actualEvent)
          }
        }

        if (actualEvent.id && isEphemeralPlaceholder && actualEvent.id !== currentRouteEventId) {
          console.log(`[EventView] Migrating temporary event ID "${currentRouteEventId}" to authoritative UUID "${actualEvent.id}"`)
          await migrateEventScopedState(currentRouteEventId, actualEvent.id, upperInviteCode)
          await router.replace({
            path: `/event/${actualEvent.id}`,
            query: router.currentRoute.value.query
          })
          if (Date.now() - runtime.getLastSyncPipelineTriggeredAt() < 2000) {
            customFieldsStore.fetchFields(actualEvent.id).catch(() => {})
            void runtime.getCrdtHub()?.triggerFullSyncWithPeer('host')
          } else {
            void runtime.triggerClientSyncPipeline()
          }
        }
      },
      onConnected: () => {
        if (connStore.rtcService) {
          inboxStore.flushOutbox(connStore.rtcService)
        }
      },
      onTransientRecoveryProjection: (roomId) => {
        recordStore.syncRecordsFromCrdt(roomId)
      },
      onTransientRecovery: async ({ roomId }) => {
        try {
          await pitStore.flushPendingPitRecords(roomId)
        } catch (e) {
          console.warn('[EventView] Failed to flush pending pit records:', e)
        }
        flushOfflinePhotos(roomId)
      },
      onClientSyncPipelineTriggered: async ({ roomId }) => {
        try {
          await pitStore.flushPendingPitRecords(roomId)
        } catch (e) {
          console.warn('[EventView] Failed to flush pending pit records:', e)
        }
        flushOfflinePhotos(roomId)
      },
      onHostConnected: ({ roomId }) => {
        flushOfflinePhotos(roomId)
      },
      onServiceReady: () => {
        publishE2eBridge()
      },
      onRoomCleanedUp: () => {
        connStore.clearConnectedScouts()
        connStore.setStandbyHost(false)
        connStore.setStatus('offline')
        syncedMemberNames.clear()
        notifyClientDisconnected()
      }
    }
  })

  async function initEventCrdt(targetEventId?: string): Promise<EventCrdtHandle | undefined> {
    const evt = event.value || eventStore.currentEvent
    const eid = (targetEventId || evt?.id || eventId.value || '').trim()
    if (!eid) return undefined

    if (runtime.getActiveCrdtRoomId() === eid && runtime.getCrdtHub()) {
      return getExistingEventCrdt(eid)
    }

    if (runtime.getActiveCrdtRoomId() && runtime.getActiveCrdtRoomId() !== eid) {
      crdtUnbind?.()
      crdtUnbind = null
      await runtime.detachCrdtHandle()
    }

    const hasLocalDb = isDesktopHost() || hasAndroidLocalHostDb()
    const session = await hydrateAndBindEventCrdt({
      eventId: eid,
      inviteCode: evt?.inviteCode,
      userId: userStore.userId,
      eventHostId: evt?.hostId,
      getHostEpoch: () => Math.max(1, connStore.rtcService?.getHostEpoch?.() || 0, getEpochWitnessRecord(evt?.inviteCode || '')?.highestSeenEpoch || 0),
      isDesktopHost: hasLocalDb && (!isAndroidShell() || hasAndroidLocalHostDb()),
      ...(hasAndroidLocalHostDb() && !isPlaceholderEventId(eid) ? { enableHttp: true } : {}),
      stores: { pitStore, scheduleStore, customFieldsStore, recordStore, pitBoxStore }
    })
    crdtUnbind = session.unbind
    await runtime.attachCrdtHandle(session.handle)
    publishE2eBridge()
    return session.handle
  }

  async function disposeEventCrdtSession(): Promise<void> {
    const eid = runtime.getActiveCrdtRoomId() || eventId.value
    crdtUnbind?.()
    crdtUnbind = null
    await runtime.detachCrdtHandle()
    if (eid) {
      if ((isDesktopHost() && !isMobileDevice()) || hasAndroidLocalHostDb()) {
        await getExistingEventCrdt(eid)?.flushNow().catch(() => {})
      }
      await disposeEventCrdt(eid)
    }
    if (import.meta.env.DEV || import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true') {
      if (typeof window !== 'undefined') {
        delete (window as any).__sp27E2eBridge
      }
    }
  }

  watch(
    () => connStore.status,
    async (status, oldStatus) => {
      console.log(`[EventView] connStore.status changed: ${oldStatus} -> ${status}`)
      await runtime.handleStatusTransition(status, oldStatus)
    }
  )

  watch(
    () => connStore.sessionConflict,
    async (conflict, oldConflict) => {
      if (oldConflict && !conflict) {
        console.log('[EventView] Session conflict resolved, resuming auto-sync pipeline...')
        await runtime.handleConflictResolved()
      }
    }
  )

  return {
    initEventCrdt,
    disposeEventCrdtSession,
    setupWebRTC: runtime.setupRoom,
    cleanupWebRTC: runtime.cleanupRoom,
    handleBeforeUnload: runtime.handleBeforeUnload
  }
}
