import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  BATTERY_NFC_UNMEASURED_U16,
  FALSE_CHARGE_FLAG_ORDER,
  bitmaskToFlags,
  buildNfcPayloadFromBattery,
  crc16CcittFalse,
  decodeBatteryNfcPayload,
  encodeBatteryNfcPayload,
  flagsToBitmask,
  type BatteryNfcPayload
} from '@/utils/pitbox/batteryNfcCodec'
import {
  mergeNfcSnapshotIntoBattery,
  settleUsbCurveSamples
} from '@/utils/pitbox/pitBoxHardware'
import { usePitBoxStore } from '@/stores/pitBox'

describe('PitBox NFC binary codec & USB load curve settlement', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('round-trips all 13 FalseChargeFlag bits and unmeasured sentinels identically to Kotlin codec', () => {
    expect(FALSE_CHARGE_FLAG_ORDER).toHaveLength(13)
    const allMask = flagsToBitmask(FALSE_CHARGE_FLAG_ORDER)
    expect(allMask).toBe((1 << 13) - 1)
    expect(bitmaskToFlags(allMask)).toEqual([...FALSE_CHARGE_FLAG_ORDER])

    const payload: BatteryNfcPayload = {
      schemaVer: 1,
      flagsBitmask: flagsToBitmask([
        'SURFACE_CHARGE_UNSETTLED',
        'CRITICAL_INTERNAL_RESISTANCE',
        'BROKEN_MATCH_LINKED'
      ]),
      chemistry: 'NIMH_12V',
      status: 'READY',
      verdict: 'FALSE_CHARGE',
      healthGrade: 'WARN',
      falseChargeScore: 85,
      cycleCount: 17,
      voltageMv: 13250,
      irTenthsMOhm: 2425,
      baselineIrTenthsMOhm: 1100,
      lastChargedEpochSec: 1700000000,
      lastChargedMah: BATTERY_NFC_UNMEASURED_U16,
      lastChargeDurMin: 12,
      updatedAtSec: 1700000500,
      batteryId: 'bat_01',
      label: 'A-1'
    }

    const encoded = encodeBatteryNfcPayload(payload)
    expect(encoded.length).toBe(28 + 1 + 6 + 1 + 3 + 2)
    expect(encoded[0]).toBe(0x53) // 'S'
    expect(encoded[1]).toBe(0x50) // 'P'

    // Known cross-platform CRC-16/CCITT-FALSE check vector ("123456789" -> 0x29B1)
    expect(crc16CcittFalse(new TextEncoder().encode('123456789'))).toBe(0x29b1)

    const decoded = decodeBatteryNfcPayload(encoded)
    expect(decoded).toEqual(payload)

    // Counter-proof: flipping 1 bit must fail CRC check
    const tampered = encoded.slice()
    tampered[7] = tampered[7]! ^ 0x01
    expect(() => decodeBatteryNfcPayload(tampered)).toThrow(/CRC-16 mismatch/)
  })

  it('truncates multi-byte UTF-8 labels cleanly without producing invalid code points', () => {
    const encoded = encodeBatteryNfcPayload({
      schemaVer: 1,
      flagsBitmask: 0,
      chemistry: 'SLA_12V',
      status: 'CHARGING',
      verdict: 'VERIFIED_REAL',
      healthGrade: 'A',
      falseChargeScore: 0,
      cycleCount: 3,
      voltageMv: 12900,
      irTenthsMOhm: 210,
      baselineIrTenthsMOhm: 200,
      lastChargedEpochSec: 0,
      lastChargedMah: 1800,
      lastChargeDurMin: 45,
      updatedAtSec: 1700001000,
      batteryId: 'bat_utf8',
      label: '主赛备用电池一号测试超长'
    })
    const decoded = decodeBatteryNfcPayload(encoded)
    expect(decoded.label.includes('\uFFFD')).toBe(false)
    expect(new TextEncoder().encode(decoded.label).length).toBeLessThanOrEqual(16)
  })

  it('merges NFC snapshots monotonically so cycleCount never regresses', () => {
    const store = usePitBoxStore()
    store.currentEventId = 'evt_hw'
    const bat = store.addBattery({
      label: 'PACK-A',
      voltageV: 13.1,
      internalResistanceMOhm: 85
    })!
    store.updateBattery(bat.id, { cycleCount: 12, lastMeasuredAt: 1_700_000_900_000 })

    // Stale NFC tag with lower cycleCount and older timestamp
    const staleTag = buildNfcPayloadFromBattery(
      {
        ...bat,
        cycleCount: 4,
        voltageV: 12.2,
        internalResistanceMOhm: 190,
        lastMeasuredAt: 1_700_000_100_000,
        statusChangedAt: 1_700_000_100_000
      },
      1_700_000_100_000
    )
    const mergedStale = mergeNfcSnapshotIntoBattery(
      store.activeBatteries[0]!,
      staleTag,
      'evt_hw',
      1_700_000_950_000
    )
    expect(mergedStale.battery.cycleCount).toBe(12)
    expect(mergedStale.battery.voltageV).toBe(13.1)
    expect(mergedStale.tagNewer).toBe(false)

    // Newer NFC tag raises cycleCount and updates measurements
    const futureSec = Math.floor(Date.now() / 1000) + 120
    const newerTag: BatteryNfcPayload = {
      ...staleTag,
      cycleCount: 15,
      voltageMv: 13580,
      irTenthsMOhm: 2420,
      updatedAtSec: futureSec
    }
    const updated = store.applyNfcTagSnapshot(newerTag)
    expect(updated?.cycleCount).toBe(15)
    expect(updated?.voltageV).toBeCloseTo(13.58, 2)
    expect(updated?.internalResistanceMOhm).toBeCloseTo(242, 1)

    // Even if a tag carries an older timestamp, a higher monotonic cycleCount must win and be returned
    const olderTsHigherCycle: BatteryNfcPayload = {
      ...staleTag,
      cycleCount: 18,
      voltageMv: 12100,
      updatedAtSec: futureSec - 600
    }
    const monotonic = store.applyNfcTagSnapshot(olderTsHigherCycle)
    expect(monotonic?.cycleCount).toBe(18)
    expect(monotonic?.voltageV).toBeCloseTo(13.58, 2)
  })

  it('settles streamed USB virtual curve into false-charge diagnosis inside pitBoxStore', () => {
    const samples = [
      { tsMs: 1, voltageV: 13.6, currentA: 0.2, phase: 'OCV' },
      { tsMs: 2, voltageV: 13.58, currentA: 0.2, phase: 'OCV' },
      { tsMs: 3, voltageV: 9.8, currentA: 18.0, phase: 'LOAD_TEST', irMOhm: 242.0 },
      { tsMs: 4, voltageV: 9.22, currentA: 18.0, phase: 'LOAD_TEST', irMOhm: 242.0 }
    ]
    const settled = settleUsbCurveSamples(samples, 'NIMH_12V')
    expect(settled?.ocvV).toBeCloseTo(13.59, 2)
    expect(settled?.loadedV).toBeCloseTo(9.22, 2)
    expect(settled?.directIrMOhm).toBe(242)

    const store = usePitBoxStore()
    store.currentEventId = 'evt_usb'
    const bat = store.addBattery({ label: 'PACK-SAG' })!
    const diag = store.applyUsbLoadCurve(bat.id, samples)
    expect(diag?.verdict).toBe('FALSE_CHARGE')
    expect(diag?.flags).toContain('CRITICAL_INTERNAL_RESISTANCE')
    expect(store.getBatteryHistory(bat.id)).toHaveLength(1)
  })
})
