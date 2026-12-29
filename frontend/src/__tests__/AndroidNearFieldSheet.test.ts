import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { i18n } from '@/i18n'
import AndroidNearFieldSheet from '@/components/common/AndroidNearFieldSheet.vue'
import { useNearbyStore, buildRequiredNearbyPermissions } from '@/stores/nearby'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { androidBridge, type Sp27NativeHostPort } from '@/utils/androidBridge'
import { createSyncPackage } from '@/utils/offlineSync'
import { buildRecordCanonicalPayload } from '@/services/scoutingSync/recordSignature'
import {
  exportEcdsaPublicKey,
  generateEcdsaKeyPair,
  signDataEcdsa
} from 'prometheus-sync/utils/crypto'
import type { ScoutingEvent, ScoutingRecord } from '@/types'

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function makeRecord(overrides: Partial<ScoutingRecord> = {}): ScoutingRecord {
  return {
    id: 'rec_1',
    eventId: 'evt-uuid-1',
    matchNumber: 5,
    teamNumber: 27570,
    scoutId: 'scout-alice',
    scoutName: 'Alice',
    autoScore: 20,
    teleopScore: 45,
    endgameScore: 15,
    totalScore: 80,
    notes: 'clean',
    rawData: '{}',
    isBroken: false,
    syncStatus: 'PENDING',
    createdAt: '2026-12-29T10:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
    version: 1,
    isDeleted: false,
    ...overrides
  }
}

interface FakeNativeController {
  port: Sp27NativeHostPort
  requests: Array<{ id: string; method: string; params: Record<string, any> }>
  emitEvent: (event: string, payload: unknown) => void
}

function installFakeAndroidHost(opts: {
  sdkInt?: number
  bluetoothGranted?: boolean
  wifiGranted?: boolean
  bluetoothEnabled?: boolean
  wifiEnabled?: boolean
  locationEnabled?: boolean
  locationServiceRequiredForNearby?: boolean
  oemGuidanceKey?: string
  permanentlyDeniedOnRequest?: string[]
  flavor?: 'full' | 'foss'
  gmsAvailable?: boolean
} = {}): FakeNativeController {
  const state = {
    sdkInt: opts.sdkInt ?? 34,
    bluetoothGranted: opts.bluetoothGranted ?? true,
    wifiGranted: opts.wifiGranted ?? true,
    bluetoothEnabled: opts.bluetoothEnabled ?? true,
    wifiEnabled: opts.wifiEnabled ?? true,
    locationEnabled: opts.locationEnabled ?? true,
    locationServiceRequiredForNearby: opts.locationServiceRequiredForNearby ?? false,
    oemGuidanceKey: opts.oemGuidanceKey ?? 'generic',
    permanentlyDeniedOnRequest: opts.permanentlyDeniedOnRequest ?? [],
    flavor: opts.flavor ?? 'full',
    gmsAvailable: opts.gmsAvailable ?? true
  }
  const listeners = new Set<(ev: MessageEvent) => void>()
  const requests: Array<{ id: string; method: string; params: Record<string, any> }> = []

  const emitRaw = (data: string) => {
    const ev = { data } as MessageEvent
    for (const fn of listeners) fn(ev)
  }

  const respond = (id: string, result: unknown) => {
    queueMicrotask(() => {
      emitRaw(JSON.stringify({ id, ok: true, result }))
    })
  }

  const port: Sp27NativeHostPort = {
    postMessage: vi.fn((data: string | ArrayBuffer) => {
      if (data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(data)
        const view = new DataView(data)
        const hdrLen = view.getUint32(4, false)
        const hdr = JSON.parse(new TextDecoder().decode(bytes.slice(8, 8 + hdrLen)))
        requests.push({ id: hdr.id, method: hdr.method, params: hdr })
        if (hdr.method === 'nearby.sendBytes') {
          respond(hdr.id, { sent: true })
        } else if (hdr.method === 'nearby.sendToBleInbox') {
          respond(hdr.id, { started: true })
          queueMicrotask(() => {
            emitRaw(
              JSON.stringify({
                event: 'nearby.bleInboxStatus',
                payload: {
                  direction: 'outbound',
                  address: hdr.address,
                  state: 'accepted',
                  sas: '9680',
                  accepted: 1,
                  dropped: 0
                }
              })
            )
          })
        } else {
          respond(hdr.id, { ok: true })
        }
        return
      }
      const req = JSON.parse(data)
      requests.push({ id: req.id, method: req.method, params: req.params || {} })
      switch (req.method) {
        case 'system.getInfo':
          respond(req.id, {
            flavor: state.flavor,
            hasGmsNearby: state.flavor === 'full',
            gmsAvailable: state.gmsAvailable,
            versionName: '1.4.1',
            versionCode: 1004011,
            sdkInt: state.sdkInt,
            manufacturer: 'Google',
            supportsArrayBuffer: true
          })
          break
        case 'system.getReadinessStatus':
          respond(req.id, {
            notificationsEnabled: true,
            fullScreenIntentAllowed: true,
            exactAlarmAllowed: true,
            ignoringBatteryOptimizations: true,
            bluetoothPermissionsGranted: state.bluetoothGranted,
            nearbyWifiPermissionsGranted: state.wifiGranted,
            bluetoothEnabled: state.bluetoothEnabled,
            wifiEnabled: state.wifiEnabled,
            locationEnabled: state.locationEnabled,
            locationServiceRequiredForNearby: state.locationServiceRequiredForNearby,
            manufacturer: state.oemGuidanceKey === 'xiaomi' ? 'Xiaomi' : 'Google',
            oemGuidanceKey: state.oemGuidanceKey
          })
          break
        case 'system.requestPermissions':
          if (state.permanentlyDeniedOnRequest.length > 0) {
            respond(req.id, {
              results: Object.fromEntries(
                (req.params?.permissions || []).map((p: string) => [
                  p,
                  !state.permanentlyDeniedOnRequest.includes(p)
                ])
              ),
              permanentlyDenied: state.permanentlyDeniedOnRequest
            })
          } else {
            state.bluetoothGranted = true
            state.wifiGranted = true
            respond(req.id, {
              results: Object.fromEntries(
                (req.params?.permissions || []).map((p: string) => [p, true])
              ),
              permanentlyDenied: []
            })
          }
          break
        case 'system.openAppSettings':
          respond(req.id, { opened: true, resolvedTarget: req.params?.target || 'app_details' })
          break
        case 'system.haptic':
          respond(req.id, { fired: true, style: req.params?.style || 'light' })
          break
        case 'nearby.start':
          respond(req.id, {
            started: true,
            engineId:
              req.params?.mode === 'aosp_compat' || !state.gmsAvailable
                ? 'aosp_wifi_direct_ble'
                : 'google_nearby',
            policy: req.params?.isLanHostConnected ? 'non_disruptive' : 'balanced',
            bleInboxRunning: true
          })
          break
        case 'nearby.scanBleInboxes':
          respond(req.id, { scanning: true })
          queueMicrotask(() => {
            emitRaw(
              JSON.stringify({
                event: 'nearby.bleInboxDeviceFound',
                payload: { address: 'AA:BB:CC:DD:EE:01', name: 'SP27 Host Inbox', rssi: -52 }
              })
            )
          })
          break
        case 'nearby.sendToBleInbox':
          respond(req.id, { started: true })
          queueMicrotask(() => {
            emitRaw(
              JSON.stringify({
                event: 'nearby.bleInboxStatus',
                payload: {
                  direction: 'outbound',
                  address: req.params?.address,
                  state: 'accepted',
                  sas: '9680',
                  accepted: 1,
                  dropped: 0
                }
              })
            )
          })
          break
        case 'nearby.setMode':
          respond(req.id, {
            mode: req.params?.mode || 'auto',
            policy: req.params?.isLanHostConnected ? 'non_disruptive' : 'balanced'
          })
          break
        case 'nearby.acceptPeer':
          respond(req.id, { accepted: true })
          break
        case 'nearby.rejectPeer':
          respond(req.id, { rejected: true })
          break
        case 'nearby.stop':
          respond(req.id, { stopped: true })
          break
        default:
          respond(req.id, { ok: true })
      }
    }),
    onmessage: null,
    addEventListener: (_type, fn) => {
      listeners.add(fn)
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn)
    }
  }

  window.__SP27_ANDROID_SHELL__ = true
  window.sp27AndroidHost = port

  return {
    port,
    requests,
    emitEvent: (event: string, payload: unknown) => {
      emitRaw(JSON.stringify({ event, payload }))
    }
  }
}

describe('AndroidNearFieldSheet.vue & useNearbyStore', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }
  const origFlag = window.__SP27_ANDROID_SHELL__
  const origHost = window.sp27AndroidHost

  const testEvent: ScoutingEvent = {
    id: 'evt-uuid-1',
    name: 'Regional Finals',
    inviteCode: 'ABC2345',
    hostId: 'host-1'
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    document.body.innerHTML = ''
    androidBridge.dispose()
  })

  afterEach(async () => {
    while (wrappers.length) wrappers.pop()!.unmount()
    androidBridge.dispose()
    if (origFlag !== undefined) window.__SP27_ANDROID_SHELL__ = origFlag
    else delete window.__SP27_ANDROID_SHELL__
    if (origHost !== undefined) window.sp27AndroidHost = origHost
    else delete window.sp27AndroidHost
    localStorage.clear()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('computes SDK-accurate runtime permission sets matching ReadinessChecker.kt', () => {
    expect(
      buildRequiredNearbyPermissions(34, {
        notificationsEnabled: true,
        fullScreenIntentAllowed: true,
        exactAlarmAllowed: true,
        ignoringBatteryOptimizations: true,
        bluetoothPermissionsGranted: false,
        nearbyWifiPermissionsGranted: false,
        manufacturer: 'Google',
        oemGuidanceKey: 'generic'
      })
    ).toEqual([
      'android.permission.BLUETOOTH_SCAN',
      'android.permission.BLUETOOTH_ADVERTISE',
      'android.permission.BLUETOOTH_CONNECT',
      'android.permission.NEARBY_WIFI_DEVICES'
    ])

    expect(
      buildRequiredNearbyPermissions(32, {
        notificationsEnabled: true,
        fullScreenIntentAllowed: true,
        exactAlarmAllowed: true,
        ignoringBatteryOptimizations: true,
        bluetoothPermissionsGranted: false,
        nearbyWifiPermissionsGranted: false,
        manufacturer: 'Xiaomi',
        oemGuidanceKey: 'xiaomi'
      })
    ).toEqual([
      'android.permission.BLUETOOTH_SCAN',
      'android.permission.BLUETOOTH_ADVERTISE',
      'android.permission.BLUETOOTH_CONNECT',
      'android.permission.ACCESS_FINE_LOCATION'
    ])
  })

  it('prompts for missing permissions, starts radio, verifies 4-digit SAS, preserves peer displayName, and syncs verified packets', async () => {
    const fake = installFakeAndroidHost({
      sdkInt: 34,
      bluetoothGranted: false,
      wifiGranted: false
    })

    const userStore = useUserStore()
    const eventStore = useEventStore()
    const recordStore = useRecordStore()
    const nearbyStore = useNearbyStore()

    userStore.user = { id: 'host-1', username: 'HostAdmin', token: 'jwt-host' }
    eventStore.events = [testEvent]
    eventStore.currentEvent = testEvent
    recordStore.records = [makeRecord({ id: 'rec_host_1', scoutId: 'host-1', scoutName: 'HostAdmin' })]

    const wrapper = track(
      mount(AndroidNearFieldSheet, {
        props: {
          visible: true,
          eventId: testEvent.id,
          eventName: testEvent.name,
          inviteCode: testEvent.inviteCode,
          eventHostId: testEvent.hostId,
          isHost: true
        },
        global: {
          plugins: [i18n]
        }
      })
    )
    await flushPromises()

    // Permission readiness banner is rendered before radio can start
    const alertBanner = document.body.querySelector('.nf-alert-banner')
    expect(alertBanner).not.toBeNull()
    const grantBtn = document.body.querySelector('.nf-alert-actions .nf-btn-secondary') as HTMLButtonElement
    expect(grantBtn).not.toBeNull()
    grantBtn.click()
    await flushPromises()

    const permReq = fake.requests.find((r) => r.method === 'system.requestPermissions')
    expect(permReq).toBeDefined()
    expect(permReq!.params.permissions).toContain('android.permission.NEARBY_WIFI_DEVICES')
    expect(document.body.querySelector('.nf-alert-banner')).toBeNull()

    // Start radio (getOrCreateDeviceIdentity + computeNearFieldRoomHash run real async WebCrypto)
    const toggleBtn = document.body.querySelector('.nf-btn-primary-toggle') as HTMLButtonElement
    toggleBtn.click()
    await vi.waitFor(() => {
      expect(nearbyStore.isActive).toBe(true)
    })
    await flushPromises()
    expect(nearbyStore.engineId).toBe('google_nearby')
    expect(document.body.querySelector('.nf-radar-empty')).not.toBeNull()
    expect(document.body.querySelector('.nf-chip-ble-inbox')).not.toBeNull()

    // Scan and push to a nearby Desktop BLE Helper peripheral (unbonded BLE GATT Inbox)
    const scanBtn = document.body.querySelector('.nf-ble-dropoff-card .nf-btn-secondary') as HTMLButtonElement
    scanBtn.click()
    await vi.waitFor(() => {
      expect(document.body.querySelector('.nf-ble-device-row')).not.toBeNull()
    })
    expect(document.body.querySelector('.nf-ble-device-row')?.textContent).toContain('SP27 Host Inbox')
    ;(document.body.querySelector('.nf-btn-ble-push') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(nearbyStore.bleInboxLastReceipt?.sasDigits).toBe('9680')
    })
    expect(fake.requests.some((r) => r.method === 'nearby.sendToBleInbox')).toBe(true)

    // Peer found with SP27 encoded endpointName + 4-digit authDigits
    fake.emitEvent('nearby.peerFound', {
      endpointId: 'ep-alice',
      endpointName: 'SP27|0123456789abcdef|dev12345|Alice',
      authDigits: '4829',
      engineId: 'google_nearby'
    })
    await flushPromises()

    const sasCard = document.body.querySelector('.nf-sas-card')
    expect(sasCard).not.toBeNull()
    expect(sasCard!.textContent).toContain('Alice')
    expect(sasCard!.querySelector('.nf-sas-digits')?.textContent?.replace(/\s+/g, '')).toBe('4829')

    // Confirm SAS code
    ;(sasCard!.querySelector('.nf-btn-accept') as HTMLButtonElement).click()
    await flushPromises()
    expect(fake.requests.some((r) => r.method === 'nearby.acceptPeer' && r.params.endpointId === 'ep-alice')).toBe(true)

    // GoogleNearbyEngine.onConnectionResult emits endpointId as endpointName and null authDigits;
    // verify the UI keeps human-readable "Alice" rather than overwriting it with "ep-alice".
    fake.emitEvent('nearby.connected', {
      endpointId: 'ep-alice',
      endpointName: 'ep-alice',
      authDigits: null,
      engineId: 'google_nearby'
    })
    await flushPromises()
    expect(document.body.querySelector('.nf-sas-card')).toBeNull()
    const peerRow = document.body.querySelector('.nf-peer-row')
    expect(peerRow).not.toBeNull()
    expect(peerRow!.textContent).toContain('Alice')
    expect(peerRow!.textContent).not.toContain('ep-alice')

    // One-tap sync sends binary SP2B frame
    const syncAllBtn = document.body.querySelector('.nf-btn-sync-all') as HTMLButtonElement
    expect(syncAllBtn).not.toBeNull()
    syncAllBtn.click()
    await flushPromises()
    expect(fake.requests.some((r) => r.method === 'nearby.sendBytes' && r.params.payloadType === 'sync_package')).toBe(true)

    // Inbound signed sync_package accepts valid record and drops tampered record
    const ecdsa = await generateEcdsaKeyPair()
    const pubKey = await exportEcdsaPublicKey(ecdsa.publicKey)
    const validRec = makeRecord({ id: 'rec_in_valid', scoutId: 'scout-alice', matchNumber: 8 })
    validRec.authorPubKey = pubKey
    validRec.authorSig = await signDataEcdsa(ecdsa.privateKey, buildRecordCanonicalPayload(validRec))
    const tamperedRec = makeRecord({ id: 'rec_in_tampered', scoutId: 'scout-alice', matchNumber: 9 })
    tamperedRec.authorPubKey = pubKey
    tamperedRec.authorSig = await signDataEcdsa(ecdsa.privateKey, buildRecordCanonicalPayload(tamperedRec))
    tamperedRec.autoScore = 999

    const pkgJson = createSyncPackage({
      packetType: 'CLIENT_PUSH',
      eventId: testEvent.id,
      eventName: testEvent.name,
      sender: { userId: 'scout-alice', username: 'Alice', role: 'SCOUT' },
      target: { recipientType: 'HOST' },
      records: [validRec, tamperedRec]
    })

    fake.emitEvent('nearby.payloadReceived', {
      endpointId: 'ep-alice',
      payloadType: 'sync_package',
      packetId: 'pkt_in_1',
      dataBase64: utf8ToBase64(pkgJson)
    })
    await vi.waitFor(() => {
      expect(recordStore.records.some((r) => r.id === 'rec_in_valid')).toBe(true)
    })
    await flushPromises()

    expect(recordStore.records.some((r) => r.id === 'rec_in_tampered')).toBe(false)
    expect(document.body.querySelector('.nf-activity-list')?.textContent).toContain('Alice')

    // Switching mode while active restarts the native engine to swap GMS <-> AOSP
    const aospSegBtn = document.body.querySelectorAll('.nf-seg-btn')[1] as HTMLButtonElement
    aospSegBtn.click()
    await vi.waitFor(() => {
      expect(nearbyStore.engineId).toBe('aosp_wifi_direct_ble')
    })
    await flushPromises()
    const startCalls = fake.requests.filter((r) => r.method === 'nearby.start')
    expect(startCalls.length).toBeGreaterThanOrEqual(2)
    expect(startCalls[startCalls.length - 1]!.params.mode).toBe('aosp_compat')

    // Non-fatal radios_disabled warning keeps radio active while showing warning banner
    fake.emitEvent('nearby.error', {
      code: 'radios_disabled',
      message: 'Bluetooth disabled'
    })
    await flushPromises()
    expect(nearbyStore.isActive).toBe(true)
    expect(document.body.querySelector('.nf-alert-banner.is-warning')?.textContent).toContain('Bluetooth disabled')

    // Idle timeout resets store and UI back to idle
    fake.emitEvent('nearby.error', {
      code: 'idle_timeout',
      message: 'idle'
    })
    await flushPromises()
    expect(nearbyStore.isActive).toBe(false)
    expect(document.body.querySelector('.nf-btn-primary-toggle')?.classList.contains('is-active')).toBe(false)

    // Escape closes sheet
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.emitted('update:visible')).toEqual([[false]])
  })

  it('auto-opens app settings with OEM path on permanent denial and refreshes on lifecycle resume', async () => {
    const fake = installFakeAndroidHost({
      sdkInt: 34,
      bluetoothGranted: false,
      wifiGranted: false,
      oemGuidanceKey: 'xiaomi',
      permanentlyDeniedOnRequest: ['android.permission.BLUETOOTH_SCAN']
    })
    const userStore = useUserStore()
    const eventStore = useEventStore()
    userStore.user = { id: 'scout-1', username: 'Scout', token: 'jwt' }
    eventStore.events = [testEvent]
    eventStore.currentEvent = testEvent

    track(
      mount(AndroidNearFieldSheet, {
        props: {
          visible: true,
          eventId: testEvent.id,
          eventName: testEvent.name,
          inviteCode: testEvent.inviteCode,
          isHost: false
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    // OEM breadcrumb rendered inside banner (Vitest default locale is 'en')
    expect(document.body.querySelector('.nf-oem-path')?.textContent).toContain('Nearby devices')
    ;(document.body.querySelector('.nf-alert-actions .nf-btn-secondary') as HTMLButtonElement).click()
    await vi.waitFor(() => {
      expect(
        fake.requests.some(
          (r) => r.method === 'system.openAppSettings' && r.params.target === 'app_details'
        )
      ).toBe(true)
    })
    await flushPromises()
    expect(document.body.querySelector('.nf-alert-banner')?.textContent).toContain('permanently denied')

    // Lifecycle resume triggers readiness re-check
    const beforeRefreshCount = fake.requests.filter((r) => r.method === 'system.getReadinessStatus').length
    fake.emitEvent('system.lifecycle', { state: 'resumed' })
    await vi.waitFor(() => {
      expect(fake.requests.filter((r) => r.method === 'system.getReadinessStatus').length).toBeGreaterThan(
        beforeRefreshCount
      )
    })
  })

  it('shows targeted Bluetooth/Wi-Fi/Location settings buttons and receives BLE receipt after stopping scan', async () => {
    const fake = installFakeAndroidHost({
      sdkInt: 32,
      bluetoothGranted: true,
      wifiGranted: true,
      bluetoothEnabled: false,
      wifiEnabled: false,
      locationEnabled: false,
      locationServiceRequiredForNearby: true
    })
    const userStore = useUserStore()
    const eventStore = useEventStore()
    const nearbyStore = useNearbyStore()
    userStore.user = { id: 'scout-1', username: 'Scout', token: 'jwt' }
    eventStore.events = [testEvent]
    eventStore.currentEvent = testEvent

    track(
      mount(AndroidNearFieldSheet, {
        props: {
          visible: true,
          eventId: testEvent.id,
          eventName: testEvent.name,
          inviteCode: testEvent.inviteCode,
          isHost: false
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    ;(document.body.querySelector('.nf-btn-open-bt-settings') as HTMLButtonElement).click()
    ;(document.body.querySelector('.nf-btn-open-wifi-settings') as HTMLButtonElement).click()
    ;(document.body.querySelector('.nf-btn-open-location-settings') as HTMLButtonElement).click()
    await flushPromises()

    const settingsTargets = fake.requests
      .filter((r) => r.method === 'system.openAppSettings')
      .map((r) => r.params.target)
    expect(settingsTargets).toEqual(['bluetooth', 'wifi', 'location'])

    // Even after stopping BLE scan, pushing to a discovered device keeps its status listener alive
    // and updates bleInboxLastReceipt cleanly (no dropped receipt, no duplicate listener).
    nearbyStore.bleInboxDevices = [{ address: 'AA:BB:CC:DD:EE:01', name: 'Pit Laptop', rssi: -48 }]
    await nearbyStore.stopBleInboxScan()
    await nearbyStore.sendCurrentEventToBleInbox('AA:BB:CC:DD:EE:01', testEvent.inviteCode)
    await vi.waitFor(() => {
      expect(nearbyStore.bleInboxLastReceipt?.sasDigits).toBe('9680')
    })
    await flushPromises()
    expect(document.body.querySelector('.nf-ble-receipt-pill')?.textContent).toContain('9680')
  })
})
