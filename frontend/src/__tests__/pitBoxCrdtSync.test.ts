import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMergeableStore } from 'tinybase'
import { resetClockRegistryForTesting } from 'prometheus-sync/clock'
import {
  getOrCreateEventCrdt,
  migrateEventCrdtId,
  resetCrdtRegistryForTesting
} from 'prometheus-sync/crdt'
import {
  CRDT_TABLES,
  hydrateAndBindEventCrdt,
  readPitBatteriesFromCrdt,
  readPitOpsStateFromCrdt,
  writePitBatteryToCrdt,
  writePitOpsStateToCrdt
} from '@/services/scoutingSync'
import { clearCadAssetStorageForTesting } from '@/services/cadAssetStorage'
import { useCustomFieldsStore } from '@/stores/customFields'
import { usePitBoxStore, detectCadFormatFromName, getPitBoxBatteryLogsKey } from '@/stores/pitBox'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import { useScheduleStore } from '@/stores/schedule'
import { clearBeforeLogoutHooksForTesting, useUserStore } from '@/stores/user'

describe('pitBox CRDT sync & .pitbox.json package', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    await clearCadAssetStorageForTesting()
  })

  afterEach(async () => {
    clearBeforeLogoutHooksForTesting()
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    await clearCadAssetStorageForTesting()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('merges concurrent cell edits on pit_batteries between two MergeableStores without losing either edit', () => {
    const storeA = createMergeableStore('peer-a', () => 1_700_000_000_000, 300)
    const storeB = createMergeableStore('peer-b', () => 1_700_000_001_000, 300)

    writePitBatteryToCrdt(storeA, {
      id: 'bat_1',
      eventId: 'evt-1',
      label: 'BAT-01',
      tagColor: 'green',
      status: 'READY',
      chemistry: 'NIMH_12V',
      voltageV: 13.4,
      internalResistanceMOhm: 85,
      loadedVoltageV: -1,
      loadTestCurrentA: -1,
      postChargeVoltageV: -1,
      chargedAt: 0,
      lastChargeDurationMin: -1,
      lastChargedMah: -1,
      lastMeasuredAt: 1_700_000_000_000,
      skippedCooldown: false,
      baselineIrMOhm: 85,
      postMatchVoltageV: -1,
      cycleCount: 1,
      lastMatchKey: '',
      statusChangedAt: 1_700_000_000_000,
      cooldownMinutes: 15,
      chargeTargetMinutes: 45,
      healthGrade: 'A',
      notes: '',
      updatedBy: 'Alice',
      isDeleted: false
    })

    // Sync initial state to B
    storeB.applyMergeableChanges(storeA.getMergeableContent())

    // Concurrent edits: A updates voltage, B updates notes & cycleCount
    storeA.setCell(CRDT_TABLES.PIT_BATTERIES, 'bat_1', 'voltageV', 13.62)
    storeB.setCell(CRDT_TABLES.PIT_BATTERIES, 'bat_1', 'notes', 'Inspected at pit')
    storeB.setCell(CRDT_TABLES.PIT_BATTERIES, 'bat_1', 'cycleCount', 2)

    storeA.applyMergeableChanges(storeB.getMergeableContent())
    storeB.applyMergeableChanges(storeA.getMergeableContent())

    const listA = readPitBatteriesFromCrdt(storeA, 'evt-1')
    const listB = readPitBatteriesFromCrdt(storeB, 'evt-1')
    expect(listA).toHaveLength(1)
    expect(listA[0]?.voltageV).toBe(13.62)
    expect(listA[0]?.notes).toBe('Inspected at pit')
    expect(listA[0]?.cycleCount).toBe(2)
    expect(listB).toEqual(listA)
  })

  it('atomically swaps batteries in a transaction and excludes CAD/joints from CRDT snapshots', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'PitLead', token: 'tok' }

    const pitBoxStore = usePitBoxStore()
    const pitStore = usePitScoutStore()
    const scheduleStore = useScheduleStore()
    const customFieldsStore = useCustomFieldsStore()
    const recordStore = useRecordStore()

    await pitBoxStore.loadEventState('evt-sync-1')
    const session = await hydrateAndBindEventCrdt({
      eventId: 'evt-sync-1',
      userId: 'u1',
      stores: { pitStore, scheduleStore, customFieldsStore, recordStore, pitBoxStore }
    })

    const b1 = pitBoxStore.addBattery({ label: 'BAT-01', status: 'IN_ROBOT', voltageV: 13.3 })!
    const b2 = pitBoxStore.addBattery({ label: 'BAT-02', status: 'READY', voltageV: 13.55 })!

    // Give b1 an old lastMatchKey to verify swap clears/sets upcomingMatchKey on b2 without carrying Q1 over
    pitBoxStore.updateBattery(b1.id, { lastMatchKey: 'Q1' })
    pitBoxStore.updateBattery(b2.id, { lastMatchKey: 'Q0' })

    const swapped = pitBoxStore.swapBatteryToRobot(b2.id)
    expect(swapped).toBe(true)

    const updated1 = pitBoxStore.batteries.find((b) => b.id === b1.id)!
    const updated2 = pitBoxStore.batteries.find((b) => b.id === b2.id)!
    expect(updated1.status).toBe('COOLDOWN')
    expect(updated1.cycleCount).toBe(1)
    expect(updated2.status).toBe('IN_ROBOT')
    expect(updated2.lastMatchKey).toBe('')

    // Update opsState and verify CRDT projection
    pitBoxStore.updateOpsState({ targetTeamNumber: 27570, delayOffsetMin: 12 })
    expect(readPitOpsStateFromCrdt(session.handle.store, 'evt-sync-1')?.delayOffsetMin).toBe(12)

    // Import CAD + joint + pose locally and assert ZERO CAD/joint data enters CRDT snapshot
    const cadBytes = new TextEncoder().encode('solid test\nendsolid test').buffer
    await pitBoxStore.importCadFile('robot.stl', cadBytes)
    pitBoxStore.upsertJoint({
      id: 'j_arm',
      name: 'Arm Lift',
      nodePath: 'Root/Arm[0]',
      type: 'hinge',
      axis: 'x',
      min: 0,
      max: 110,
      defaultValue: 0
    })
    pitBoxStore.upsertPosePreset({
      id: 'pose_high',
      name: 'High Score',
      jointValues: { j_arm: 95 },
      transitionMs: 650
    })

    const snapshotJson = JSON.stringify(session.handle.store.getMergeableContent())
    expect(snapshotJson).not.toContain('robot.stl')
    expect(snapshotJson).not.toContain('Arm Lift')
    expect(snapshotJson).not.toContain('High Score')
    expect(Object.keys(session.handle.store.getTables())).toEqual(
      expect.arrayContaining(['pit_batteries', 'pit_ops_state'])
    )

    // Test recordLoadTest, completeCharging, recordPostMatchCheck & CRDT persistence while on evt-sync-1
    const diagLoad = pitBoxStore.recordLoadTest(b2.id, {
      ocvV: 13.4,
      loadedV: 13.25,
      loadResistanceOhm: 10
    })
    expect(diagLoad).not.toBeNull()
    expect(diagLoad!.effectiveIrMOhm).toBeCloseTo(113.2, 1)
    expect(diagLoad!.verdict).toBe('VERIFIED_REAL')

    pitBoxStore.transitionBatteryStatus(b1.id, 'CHARGING')
    const diagCharge = pitBoxStore.completeCharging(b1.id, {
      postChargeVoltageV: 14.0,
      chargedMah: 300,
      actualDurationMin: 9
    })
    expect(diagCharge).not.toBeNull()
    expect(diagCharge!.verdict).toBe('FALSE_CHARGE')

    const diagPostMatch = pitBoxStore.recordPostMatchCheck(b2.id, 11.4, 'Q7')
    expect(diagPostMatch!.flags).toContain('POST_MATCH_COLLAPSE')
    expect(pitBoxStore.getBatteryHistory(b2.id)).toHaveLength(2)

    const crdtBats = readPitBatteriesFromCrdt(session.handle.store, 'evt-sync-1')
    expect(crdtBats.find((b) => b.id === b2.id)?.loadedVoltageV).toBeCloseTo(13.25, 2)
    expect(crdtBats.find((b) => b.id === b1.id)?.lastChargedMah).toBe(300)

    // .pitbox.json export/import roundtrip (switches to evt-sync-2)
    const pkgJson = await pitBoxStore.exportPitBoxPackage({ includeModelBytes: true, eventName: 'State Champ' })
    await pitBoxStore.loadEventState('evt-sync-2')
    const imported = await pitBoxStore.importPitBoxPackage(pkgJson)
    expect(imported.format).toBe('SCOUTING_PRO_27_PITBOX')
    expect(pitBoxStore.localConfig.joints).toHaveLength(1)
    expect(pitBoxStore.localConfig.presets).toHaveLength(1)
    expect(pitBoxStore.loadedAssetData?.byteLength).toBe(cadBytes.byteLength)

    // Reject malformed .pitbox.json
    await expect(pitBoxStore.importPitBoxPackage('{"format":"WRONG","version":1}')).rejects.toThrow()
    await expect(pitBoxStore.importPitBoxPackage('not-json')).rejects.toThrow()

    session.unbind()
  })

  it('migrates pitBoxStore placeholder event ID and reactively projects remote pit_batteries & pit_ops_state updates', async () => {
    const pitBoxStore = usePitBoxStore()
    const pitStore = usePitScoutStore()
    const scheduleStore = useScheduleStore()
    const customFieldsStore = useCustomFieldsStore()
    const recordStore = useRecordStore()

    await pitBoxStore.loadEventState('EVT-ABC123')
    await hydrateAndBindEventCrdt({
      eventId: 'EVT-ABC123',
      userId: 'scout-1',
      stores: { pitStore, scheduleStore, customFieldsStore, recordStore, pitBoxStore }
    })

    // Simulate placeholder promotion + rebinding CRDT handle to authoritative UUID
    pitBoxStore.migrateEventId('EVT-ABC123', 'uuid-real-event')
    await migrateEventCrdtId('EVT-ABC123', 'uuid-real-event', { inviteCode: 'ABC123' })
    const session = await hydrateAndBindEventCrdt({
      eventId: 'uuid-real-event',
      inviteCode: 'ABC123',
      userId: 'scout-1',
      stores: { pitStore, scheduleStore, customFieldsStore, recordStore, pitBoxStore }
    })

    expect(pitBoxStore.currentEventId).toBe('uuid-real-event')

    // Remote Host peer creates a battery and updates ops state under uuid-real-event
    const hostPeer = createMergeableStore('host-peer', () => 1_700_000_050_000, 300)
    writePitBatteryToCrdt(hostPeer, {
      id: 'bat_remote_1',
      eventId: 'uuid-real-event',
      label: 'BAT-HOST',
      tagColor: 'green',
      status: 'IN_ROBOT',
      chemistry: 'NIMH_12V',
      voltageV: 13.5,
      internalResistanceMOhm: 82,
      loadedVoltageV: -1,
      loadTestCurrentA: -1,
      postChargeVoltageV: -1,
      chargedAt: 0,
      lastChargeDurationMin: -1,
      lastChargedMah: -1,
      lastMeasuredAt: 0,
      skippedCooldown: false,
      baselineIrMOhm: 82,
      postMatchVoltageV: -1,
      cycleCount: 2,
      lastMatchKey: '',
      statusChangedAt: 1_700_000_050_000,
      cooldownMinutes: 15,
      chargeTargetMinutes: 45,
      healthGrade: 'A',
      notes: 'Mounted by Host',
      updatedBy: 'HostUser',
      isDeleted: false
    })
    writePitOpsStateToCrdt(hostPeer, {
      eventId: 'uuid-real-event',
      targetTeamNumber: 12345,
      delayOffsetMin: 6,
      manualCurrentMatchNum: 0,
      avgMatchIntervalMin: 7,
      manualTargetEpochMs: 0,
      autoPredictEnabled: true,
      updatedBy: 'HostUser',
      updatedAt: 1_700_000_050_000
    })

    // Applying mergeable changes should trigger crdtStoreBridge -> pitBoxStore.syncFromCrdt('uuid-real-event')
    session.handle.store.applyMergeableChanges(hostPeer.getMergeableContent())

    expect(pitBoxStore.batteries.some((b) => b.label === 'BAT-HOST' && b.status === 'IN_ROBOT')).toBe(true)
    expect(pitBoxStore.opsState.targetTeamNumber).toBe(12345)
    expect(pitBoxStore.opsState.delayOffsetMin).toBe(6)

    session.unbind()
  })

  it('imports .fbx and .3mf CAD files, auto-detects pending unit only on fresh import, and roundtrips via .pitbox.json', async () => {
    expect(detectCadFormatFromName('FusionRobot.FBX')).toBe('fbx')
    expect(detectCadFormatFromName('BambuBot.3MF')).toBe('3mf')
    expect(detectCadFormatFromName('robot.glb')).toBe('glb')
    expect(detectCadFormatFromName('unknown.step')).toBeNull()

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-fbx-1')

    const fbxBytes = new TextEncoder().encode('; FBX 7.4.0\nFBXVersion: 7400').buffer
    const meta = await pitBoxStore.importCadFile('fusion_robot.fbx', fbxBytes)
    expect(meta?.format).toBe('fbx')
    expect(pitBoxStore.localConfig.modelUnit).toBe('m')

    // Pending unit detection applies once on fresh import
    pitBoxStore.applyDetectedModelUnitIfPending('cm')
    expect(pitBoxStore.localConfig.modelUnit).toBe('cm')
    expect(pitBoxStore.localConfig.assetMeta?.unit).toBe('cm')

    // Subsequent calls without a fresh import do NOT override user/saved unit
    pitBoxStore.setModelUnit('mm')
    pitBoxStore.applyDetectedModelUnitIfPending('cm')
    expect(pitBoxStore.localConfig.modelUnit).toBe('mm')

    // Export & import .pitbox.json preserves .fbx bytes and package modelUnit
    pitBoxStore.setModelUnit('cm')
    const pkgJson = await pitBoxStore.exportPitBoxPackage({ includeModelBytes: true, eventName: 'Regionals' })
    await pitBoxStore.loadEventState('evt-fbx-2')
    const imported = await pitBoxStore.importPitBoxPackage(pkgJson)
    expect(imported.assetMeta?.format).toBe('fbx')
    expect(pitBoxStore.localConfig.assetMeta?.format).toBe('fbx')
    expect(pitBoxStore.localConfig.modelUnit).toBe('cm')
    expect(pitBoxStore.loadedAssetData?.byteLength).toBe(fbxBytes.byteLength)

    // Importing a .3mf file preserves format & roundtrips cleanly via .pitbox.json
    const threeMfBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]).buffer
    const threeMfMeta = await pitBoxStore.importCadFile('assembly.3mf', threeMfBytes)
    expect(threeMfMeta?.format).toBe('3mf')
    pitBoxStore.applyDetectedModelUnitIfPending('mm')
    expect(pitBoxStore.localConfig.modelUnit).toBe('mm')

    const threeMfPkgJson = await pitBoxStore.exportPitBoxPackage({ includeModelBytes: true, eventName: 'Worlds' })
    await pitBoxStore.loadEventState('evt-3mf-2')
    const importedThreeMf = await pitBoxStore.importPitBoxPackage(threeMfPkgJson)
    expect(importedThreeMf.assetMeta?.format).toBe('3mf')
    expect(pitBoxStore.localConfig.assetMeta?.format).toBe('3mf')
    expect(pitBoxStore.localConfig.modelUnit).toBe('mm')
    expect(pitBoxStore.loadedAssetData?.byteLength).toBe(threeMfBytes.byteLength)

    // Importing a fresh .glb resets pending unit back to 'm'
    const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46]).buffer
    await pitBoxStore.importCadFile('robot.glb', glbBytes)
    pitBoxStore.applyDetectedModelUnitIfPending('m')
    expect(pitBoxStore.localConfig.modelUnit).toBe('m')
    expect(pitBoxStore.localConfig.assetMeta?.format).toBe('glb')
  })

  it('reloads authoritative batteryLogs in memory during migrateEventId when target key already exists', async () => {
    const oldLogsKey = getPitBoxBatteryLogsKey('EVT-MIG1')
    const newLogsKey = getPitBoxBatteryLogsKey('uuid-mig-real')
    localStorage.setItem(
      oldLogsKey,
      JSON.stringify({
        bat_1: [
          {
            ts: 1000,
            kind: 'OCV',
            voltageV: 12.6,
            falseChargeScore: 15,
            verdict: 'UNVERIFIED'
          }
        ]
      })
    )
    localStorage.setItem(
      newLogsKey,
      JSON.stringify({
        bat_1: [
          {
            ts: 2000,
            kind: 'LOAD_TEST',
            voltageV: 13.1,
            loadedVoltageV: 11.9,
            loadCurrentA: 15,
            falseChargeScore: 5,
            verdict: 'VERIFIED_REAL'
          }
        ]
      })
    )

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('EVT-MIG1')
    expect(pitBoxStore.getBatteryHistory('bat_1').map((l) => ({ ts: l.ts, kind: l.kind }))).toEqual([
      { ts: 1000, kind: 'OCV' }
    ])

    pitBoxStore.migrateEventId('EVT-MIG1', 'uuid-mig-real')
    expect(pitBoxStore.getBatteryHistory('bat_1').map((l) => ({ ts: l.ts, kind: l.kind }))).toEqual([
      { ts: 2000, kind: 'LOAD_TEST' }
    ])
    expect(localStorage.getItem(oldLogsKey)).toBeNull()
  })
})
