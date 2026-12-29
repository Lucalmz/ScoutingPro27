// ============================================================
// ScoutingPro27 Android Native Shell Bridge Client (v1)
// ============================================================

export interface PairedLanHost {
  host: string
  port: number
  scheme: 'http' | 'https'
}

export interface BridgeRequest {
  id: string
  method: string
  params?: Record<string, unknown>
}

export interface BridgeError {
  code: string
  message: string
}

export interface BridgeResponse {
  id: string
  ok: boolean
  result?: unknown
  error?: BridgeError
}

export interface BridgeEvent {
  event: string
  payload: unknown
}

export interface AndroidSystemInfo {
  flavor: 'full' | 'foss'
  hasGmsNearby: boolean
  gmsAvailable: boolean
  versionName: string
  versionCode: number
  sdkInt: number
  manufacturer: string
  supportsArrayBuffer: boolean
}

export interface AndroidBootLogoRect {
  left: number
  top: number
  width: number
  height: number
  dpr: number
  viewportWidth: number
  viewportHeight: number
}

export interface AndroidBootReadyParams {
  hasTarget: boolean
  targetRect?: AndroidBootLogoRect
  reducedMotion?: boolean
}

export interface AndroidInsets {
  top: number
  bottom: number
  left: number
  right: number
  imeBottom: number
}

export type AndroidHapticStyle =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'selection'
  | 'success'
  | 'warning'
  | 'error'

export interface AndroidReadinessStatus {
  notificationsEnabled: boolean
  fullScreenIntentAllowed: boolean
  exactAlarmAllowed: boolean
  ignoringBatteryOptimizations: boolean
  bluetoothPermissionsGranted: boolean
  nearbyWifiPermissionsGranted: boolean
  bluetoothEnabled?: boolean
  wifiEnabled?: boolean
  locationEnabled?: boolean
  locationServiceRequiredForNearby?: boolean
  manufacturer: string
  oemGuidanceKey: 'xiaomi' | 'huawei' | 'oppo' | 'vivo' | 'samsung' | 'generic' | string
}

export interface AndroidAlarmSpec {
  id: string
  eventId: string
  kind:
    | 'MATCH_PREP_20M'
    | 'MATCH_QUEUE_8M'
    | 'BATTERY_SWAP'
    | 'BATTERY_COOLDOWN_DONE'
    | 'BATTERY_CHARGE_DONE'
    | 'BATTERY_SURFACE_REST_DONE'
    | string
  title: string
  body: string
  triggerEpochMs: number
  deepLinkRoute: string
  severity: 'info' | 'warning' | 'critical'
  matchBadge?: string | null
  batteryId?: string | null
}

export interface LanHttpRequestParams {
  method: string
  path: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
}

export interface LanHttpResponse {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
}

export interface NativeWsEventPayload {
  socketId: string
  type: 'open' | 'message' | 'error' | 'close'
  data?: string
  code?: number
  reason?: string
}

export interface SaveOrShareParams {
  filename: string
  content?: string
  base64Content?: string
  mimeType?: string
  mode?: 'save' | 'share'
}

export type NearFieldMode = 'auto' | 'aosp_compat'
export type NearFieldPayloadType =
  | 'crdt_delta'
  | 'sync_package'
  | 'direct_message'
  | 'battery_update'
  | 'pit_photo'

export interface NearFieldStartParams {
  inviteCode: string
  roomHash: string
  deviceId: string
  username: string
  mode?: NearFieldMode
  isLanHostConnected?: boolean
}

export interface NearFieldPayloadEvent {
  endpointId: string
  payloadType: NearFieldPayloadType | 'file'
  packetId?: string
  dataBase64?: string
  filePath?: string
  metaJson?: string
}

export interface NearFieldPeerEvent {
  endpointId: string
  endpointName: string
  authDigits?: string | null
  engineId: string
}

export interface NearFieldTransferProgressEvent {
  endpointId: string
  payloadId: string
  bytesTransferred: number
  totalBytes: number
  status: 'in_progress' | 'success' | 'failure' | 'canceled' | string
}

export interface NearFieldErrorEvent {
  code: string
  message: string
}

export interface BleInboxDeviceEvent {
  address: string
  name: string
  rssi: number
}

export interface BleInboxStatusEvent {
  direction?: 'inbound' | 'outbound' | string
  address?: string
  sid?: number
  state: string
  sas?: string
  room?: string
  bytesTransferred?: number
  totalBytes?: number
  accepted?: number
  dropped?: number
  code?: string
  msg?: string
}

// M4 (NFC), M5 (USB Serial), M6 (Android In-App Updater)
export interface NfcStatusResult {
  supported: boolean
  adapterEnabled: boolean
  readerEnabled: boolean
  armedBatteryId?: string | null
}

export interface NfcArmWriteParams {
  batteryId: string
  eventId: string
  payloadBase64: string
  forceRebind?: boolean
}

export interface NfcTagReadEvent {
  tagUidHex: string
  payloadBase64: string
  batteryId: string
  label: string
  verdict: string
  healthGrade: string
  falseChargeScore: number
  cycleCount: number
  feedbackTier: 'healthy' | 'warning' | 'danger' | string
  boundBatteryId?: string | null
  source: string
}

export interface NfcWriteResultEvent {
  ok: boolean
  tagUidHex: string
  batteryId: string
  boundBatteryId?: string
  attempts?: number
  verified?: boolean
  errorCode?: string
  message?: string
}

export interface UsbDeviceDescriptor {
  deviceId: string
  deviceName: string
  vendorId: number
  productId: number
  manufacturerName: string
  productName: string
  driverName: string
  hasPermission: boolean
}

export interface UsbInstrumentSample {
  tsMs: number
  voltageV: number
  currentA: number
  irMOhm?: number | null
  mah?: number | null
  tempC?: number | null
  phase: string
  note?: string
}

export interface UsbSamplesEvent {
  source: string
  samples: UsbInstrumentSample[]
}

export interface UsbConnectParams {
  deviceId: string
  baudRate?: number
  batteryId?: string
}

export interface AndroidUpdateDownloadProgressEvent {
  phase: 'downloading' | 'verifying'
  bytesDownloaded?: number
  totalBytes?: number
  percent: number
  source?: string
}

export interface AndroidUpdateInstallResult {
  ok: boolean
  launchedInstaller?: boolean
  needsInstallPermission?: boolean
  errorCode?: string | null
  message?: string | null
  apkPath?: string | null
  sha256?: string | null
}

export interface AndroidHostDbStats {
  dbName: string
  journalMode: string
  users: number
  events: number
  records: number
  pitRecords: number
  photos: number
  photoBytes: number
}

export interface Sp27NativeHostPort {
  postMessage: (data: string | ArrayBuffer) => void
  onmessage: ((ev: MessageEvent) => void) | null
  addEventListener?: (type: string, listener: (ev: MessageEvent) => void) => void
  removeEventListener?: (type: string, listener: (ev: MessageEvent) => void) => void
}

declare global {
  interface Window {
    __SP27_ANDROID_SHELL__?: boolean
    __SP27_ANDROID_FLAVOR__?: 'full' | 'foss'
    sp27AndroidHost?: Sp27NativeHostPort
    __sp27NativeWsBridge?: {
      open: (socketId: string, path: string) => void
      send: (socketId: string, data: string) => void
      close: (socketId: string, code: number, reason: string) => void
    }
    __sp27NativeWsDispatch?: (ev: NativeWsEventPayload) => void
    __sp27HandleAndroidBack?: () => 'handled' | 'root'
  }
}

export const PAIRED_LAN_HOST_STORAGE_KEY = 'sp27-paired-lan-host'
const DEFAULT_RPC_TIMEOUT_MS = 10_000
const BINARY_MAGIC = [0x53, 0x50, 0x32, 0x42] // "SP2B"

export function isAndroidShell(): boolean {
  if (typeof window === 'undefined') return false
  if (window.__SP27_ANDROID_SHELL__ === true) return true
  return (
    import.meta.env.VITE_ANDROID_SHELL === 'true' &&
    typeof window.sp27AndroidHost !== 'undefined'
  )
}

export function isStrictRfc1918Ipv4(host: string): boolean {
  const trimmed = (host || '').trim()
  if (!trimmed) return false
  const parts = trimmed.split('.')
  if (parts.length !== 4) return false

  const octets: number[] = []
  for (const p of parts) {
    if (!p || p.length > 3) return false
    if (p.length > 1 && p[0] === '0') return false
    if (!/^\d+$/.test(p)) return false
    const v = Number(p)
    if (!Number.isInteger(v) || v < 0 || v > 255) return false
    octets.push(v)
  }

  const a = octets[0]!
  const b = octets[1]!
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  return false
}

let cachedPairedHost: PairedLanHost | null = null
let pairedHostLoaded = false

function readPairedHostFromStorage(): PairedLanHost | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(PAIRED_LAN_HOST_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PairedLanHost>
    if (
      parsed &&
      typeof parsed.host === 'string' &&
      isStrictRfc1918Ipv4(parsed.host) &&
      typeof parsed.port === 'number' &&
      parsed.port >= 1 &&
      parsed.port <= 65535 &&
      (parsed.scheme === 'http' || parsed.scheme === 'https')
    ) {
      return { host: parsed.host.trim(), port: parsed.port, scheme: parsed.scheme }
    }
  } catch {
    // ignore invalid storage state
  }
  return null
}

export function getPairedLanHost(): PairedLanHost | null {
  if (!pairedHostLoaded) {
    cachedPairedHost = readPairedHostFromStorage()
    pairedHostLoaded = true
  }
  return cachedPairedHost
}

export function hasPairedLanHost(): boolean {
  return getPairedLanHost() !== null
}

export function hasAndroidLocalHostDb(): boolean {
  return (
    isAndroidShell() &&
    !hasPairedLanHost() &&
    typeof window !== 'undefined' &&
    typeof window.sp27AndroidHost !== 'undefined'
  )
}

export function resetPairedLanHostCacheForTesting(): void {
  cachedPairedHost = null
  pairedHostLoaded = false
}

export async function setPairedLanHost(host: PairedLanHost): Promise<PairedLanHost> {
  if (!isStrictRfc1918Ipv4(host.host)) {
    throw new Error(`Refusing non-RFC1918 LAN host: ${host.host}`)
  }
  if (!Number.isInteger(host.port) || host.port < 1 || host.port > 65535) {
    throw new Error(`Invalid LAN host port: ${host.port}`)
  }
  const normalized: PairedLanHost = {
    host: host.host.trim(),
    port: host.port,
    scheme: host.scheme === 'https' ? 'https' : 'http'
  }
  cachedPairedHost = normalized
  pairedHostLoaded = true
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(PAIRED_LAN_HOST_STORAGE_KEY, JSON.stringify(normalized))
    } catch {}
  }
  if (isAndroidShell() && typeof window.sp27AndroidHost !== 'undefined') {
    await androidBridge.invoke('net.setPairedLanHost', normalized as unknown as Record<string, unknown>)
  }
  return normalized
}

export async function clearPairedLanHost(): Promise<void> {
  cachedPairedHost = null
  pairedHostLoaded = true
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(PAIRED_LAN_HOST_STORAGE_KEY)
    } catch {}
  }
  if (isAndroidShell() && typeof window.sp27AndroidHost !== 'undefined') {
    await androidBridge.invoke('net.clearPairedLanHost').catch(() => {})
  }
}

export async function restorePairedLanHost(): Promise<PairedLanHost | null> {
  pairedHostLoaded = false
  const host = getPairedLanHost()
  if (host && isAndroidShell() && typeof window.sp27AndroidHost !== 'undefined') {
    await androidBridge.invoke('net.setPairedLanHost', host as unknown as Record<string, unknown>).catch(() => {})
  }
  return host
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function encodeBinaryBridgeFrame(
  header: Record<string, unknown>,
  payload: ArrayBuffer | Uint8Array
): ArrayBuffer {
  const encoder = new TextEncoder()
  const headerBytes = encoder.encode(JSON.stringify(header))
  const payloadBytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload)
  const total = 4 + 4 + headerBytes.byteLength + payloadBytes.byteLength
  const out = new ArrayBuffer(total)
  const view = new DataView(out)
  const u8 = new Uint8Array(out)
  for (let i = 0; i < 4; i++) {
    u8[i] = BINARY_MAGIC[i]!
  }
  view.setUint32(4, headerBytes.byteLength, false)
  u8.set(headerBytes, 8)
  u8.set(payloadBytes, 8 + headerBytes.byteLength)
  return out
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class AndroidBridgeError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'AndroidBridgeError'
    this.code = code
  }
}

export class AndroidBridgeClient {
  private pending = new Map<string, PendingRpc>()
  private listeners = new Map<string, Set<(payload: unknown) => void>>()
  private seq = 0
  private attachedHost: Sp27NativeHostPort | null = null
  private supportsArrayBuffer = true
  private messageHandler = (ev: MessageEvent) => {
    this.handleIncomingMessage(ev.data)
  }

  private getHost(): Sp27NativeHostPort | null {
    if (typeof window === 'undefined' || !window.sp27AndroidHost) return null
    return window.sp27AndroidHost
  }

  private ensureAttached(): Sp27NativeHostPort {
    const host = this.getHost()
    if (!host) {
      throw new AndroidBridgeError('bridge_unavailable', 'Android native host bridge is not attached')
    }
    if (this.attachedHost !== host) {
      if (typeof host.addEventListener === 'function') {
        host.addEventListener('message', this.messageHandler)
      } else {
        host.onmessage = this.messageHandler
      }
      this.attachedHost = host
    }
    return host
  }

  setSupportsArrayBuffer(supported: boolean): void {
    this.supportsArrayBuffer = supported
  }

  handleIncomingMessage(raw: unknown): void {
    let text = ''
    if (typeof raw === 'string') {
      text = raw
    } else if (raw instanceof ArrayBuffer) {
      text = new TextDecoder().decode(new Uint8Array(raw))
    } else {
      return
    }
    let parsed: Partial<BridgeResponse & BridgeEvent>
    try {
      parsed = JSON.parse(text)
    } catch {
      return
    }

    if (typeof parsed.event === 'string') {
      const set = this.listeners.get(parsed.event)
      if (set) {
        for (const fn of Array.from(set)) {
          try {
            fn(parsed.payload)
          } catch {
            // keep fan-out isolated
          }
        }
      }
      return
    }

    if (typeof parsed.id === 'string') {
      const entry = this.pending.get(parsed.id)
      if (!entry) return
      clearTimeout(entry.timer)
      this.pending.delete(parsed.id)
      if (parsed.ok) {
        entry.resolve(parsed.result)
      } else {
        entry.reject(
          new AndroidBridgeError(
            parsed.error?.code || 'bridge_error',
            parsed.error?.message || 'Unknown Android bridge error'
          )
        )
      }
    }
  }

  invoke<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS
  ): Promise<T> {
    const host = this.ensureAttached()
    const id = `rpc_${++this.seq}_${Date.now()}`
    const req: BridgeRequest = { id, method, params }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new AndroidBridgeError('timeout', `Android bridge call "${method}" timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })
      try {
        host.postMessage(JSON.stringify(req))
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  sendBinary<T = unknown>(
    method: string,
    header: Record<string, unknown>,
    payload: ArrayBuffer | Uint8Array,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS
  ): Promise<T> {
    if (!this.supportsArrayBuffer) {
      const u8 = payload instanceof Uint8Array ? payload : new Uint8Array(payload)
      return this.invoke<T>(
        method,
        {
          ...header,
          dataBase64: uint8ToBase64(u8)
        },
        timeoutMs
      )
    }

    const host = this.ensureAttached()
    const id = `bin_${++this.seq}_${Date.now()}`
    const frame = encodeBinaryBridgeFrame({ ...header, id, method }, payload)
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new AndroidBridgeError('timeout', `Android binary call "${method}" timed out after ${timeoutMs}ms`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })
      try {
        host.postMessage(frame)
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  on<T = unknown>(event: string, handler: (payload: T) => void): () => void {
    this.getHost() && this.ensureAttached()
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    const wrapped = handler as (payload: unknown) => void
    set.add(wrapped)
    return () => {
      set?.delete(wrapped)
    }
  }

  dispose(): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new AndroidBridgeError('disposed', 'Android bridge client disposed'))
    }
    this.pending.clear()
    this.listeners.clear()
    if (this.attachedHost && typeof this.attachedHost.removeEventListener === 'function') {
      this.attachedHost.removeEventListener('message', this.messageHandler)
    }
    this.attachedHost = null
  }

  // Domain facades
  readonly system = {
    getInfo: () => this.invoke<AndroidSystemInfo>('system.getInfo'),
    getInsets: () => this.invoke<AndroidInsets>('system.getInsets'),
    haptic: (style: AndroidHapticStyle) =>
      this.invoke<{ fired: boolean; style: string }>('system.haptic', { style }, 1500),
    bootReady: (params: AndroidBootReadyParams) =>
      this.invoke<{ accepted: boolean }>(
        'system.bootReady',
        params as unknown as Record<string, unknown>,
        3000
      ),
    getReadinessStatus: () => this.invoke<AndroidReadinessStatus>('system.getReadinessStatus'),
    openAppSettings: (
      target:
        | 'app_details'
        | 'app_permissions'
        | 'bluetooth'
        | 'wifi'
        | 'location'
        | 'notifications'
        | 'full_screen_intent'
        | 'exact_alarm'
        | 'battery_optimization'
        | string
    ) => this.invoke<{ opened: boolean; resolvedTarget?: string }>('system.openAppSettings', { target }),
    requestPermissions: (permissions: string[]) =>
      this.invoke<{ results: Record<string, boolean>; permanentlyDenied?: string[] }>(
        'system.requestPermissions',
        { permissions }
      )
  }

  readonly net = {
    setPairedLanHost: (host: PairedLanHost) =>
      this.invoke<PairedLanHost>('net.setPairedLanHost', host as unknown as Record<string, unknown>),
    clearPairedLanHost: () => this.invoke<{ cleared: boolean }>('net.clearPairedLanHost'),
    httpRequest: (params: LanHttpRequestParams) =>
      this.invoke<LanHttpResponse>(
        'net.httpRequest',
        params as unknown as Record<string, unknown>,
        Math.max(DEFAULT_RPC_TIMEOUT_MS, (params.timeoutMs ?? 8000) + 2000)
      ),
    wsOpen: (socketId: string, path: string) =>
      this.invoke<{ opened: boolean }>('net.wsOpen', { socketId, path }),
    wsSend: (socketId: string, data: string) =>
      this.invoke<{ sent: boolean }>('net.wsSend', { socketId, data }),
    wsClose: (socketId: string, code = 1000, reason = 'Client closed') =>
      this.invoke<{ closed: boolean }>('net.wsClose', { socketId, code, reason })
  }

  readonly file = {
    saveOrShare: (params: SaveOrShareParams) =>
      this.invoke<{ ok: boolean; uri?: string }>(
        'file.saveOrShare',
        params as unknown as Record<string, unknown>,
        30_000
      )
  }

  readonly alarm = {
    syncSchedule: (eventId: string, specs: AndroidAlarmSpec[]) =>
      this.invoke<{ count: number }>('alarm.syncSchedule', { eventId, specs }),
    cancelById: (id: string) => this.invoke<{ cancelled: boolean }>('alarm.cancelById', { id }),
    listActive: () => this.invoke<AndroidAlarmSpec[]>('alarm.listActive'),
    testFireAlert: (params: {
      title?: string
      body?: string
      deepLinkRoute?: string
      severity?: string
    }) => this.invoke<{ fired: boolean }>('alarm.testFireAlert', params)
  }

  readonly keepalive = {
    start: (params: { title?: string; text?: string }) =>
      this.invoke<{ started: boolean }>('keepalive.start', params),
    stop: () => this.invoke<{ stopped: boolean }>('keepalive.stop'),
    updateNotification: (title: string, text: string) =>
      this.invoke<{ updated: boolean }>('keepalive.updateNotification', { title, text }),
    getState: () => this.invoke<{ running: boolean; reason: string }>('keepalive.getState')
  }

  readonly nearby = {
    setMode: (mode: NearFieldMode, isLanHostConnected?: boolean) =>
      this.invoke<{ mode: string; policy: string }>('nearby.setMode', {
        mode,
        ...(isLanHostConnected !== undefined ? { isLanHostConnected } : {})
      }),
    start: (params: NearFieldStartParams) =>
      this.invoke<{ started: boolean; engineId: string; policy: string; bleInboxRunning?: boolean }>(
        'nearby.start',
        params as unknown as Record<string, unknown>
      ),
    stop: () => this.invoke<{ stopped: boolean }>('nearby.stop'),
    startBleInbox: (params: { roomHash: string; name?: string; eventId?: string }) =>
      this.invoke<{ running: boolean }>('nearby.startBleInbox', params),
    stopBleInbox: () => this.invoke<{ stopped: boolean }>('nearby.stopBleInbox'),
    scanBleInboxes: () => this.invoke<{ scanning: boolean }>('nearby.scanBleInboxes'),
    stopBleScan: () => this.invoke<{ stopped: boolean }>('nearby.stopBleScan'),
    sendToBleInbox: (params: {
      address: string
      roomHash: string
      packetId: string
      payloadType: NearFieldPayloadType
      bytes: Uint8Array
    }) =>
      this.sendBinary<{ started: boolean }>(
        'nearby.sendToBleInbox',
        {
          address: params.address,
          roomHash: params.roomHash,
          packetId: params.packetId,
          payloadType: params.payloadType
        },
        params.bytes
      ),
    sendBytes: (params: {
      endpointId?: string
      payloadType: NearFieldPayloadType
      packetId: string
      bytes: Uint8Array
    }) =>
      this.sendBinary<{ sent: boolean }>(
        'nearby.sendBytes',
        {
          ...(params.endpointId ? { endpointId: params.endpointId } : {}),
          payloadType: params.payloadType,
          packetId: params.packetId
        },
        params.bytes
      ),
    sendFile: (params: { endpointId?: string; filePath: string; metaJson?: string }) =>
      this.invoke<{ sent: boolean }>('nearby.sendFile', params),
    acceptPeer: (endpointId: string) =>
      this.invoke<{ accepted: boolean }>('nearby.acceptPeer', { endpointId }),
    rejectPeer: (endpointId: string) =>
      this.invoke<{ rejected: boolean }>('nearby.rejectPeer', { endpointId })
  }

  // M4 (NFC), M5 (USB Serial), M6 (Signed APK Updater)
  readonly nfc = {
    getStatus: () => this.invoke<NfcStatusResult>('nfc.getStatus'),
    setEnabled: (enabled: boolean) => this.invoke<{ enabled: boolean }>('nfc.setEnabled', { enabled }),
    armWrite: (params: NfcArmWriteParams) =>
      this.invoke<{ armed: boolean; batteryId: string }>(
        'nfc.armWrite',
        params as unknown as Record<string, unknown>
      ),
    cancelWrite: () => this.invoke<{ cancelled: boolean }>('nfc.cancelWrite'),
    unbindTagUid: (tagUidHex: string) =>
      this.invoke<{ unbound: boolean }>('nfc.unbindTagUid', { tagUidHex })
  }

  readonly usb = {
    listDevices: () => this.invoke<UsbDeviceDescriptor[]>('usb.listDevices'),
    connect: (params: UsbConnectParams) =>
      this.invoke<{ state: string; deviceId: string }>(
        'usb.connect',
        params as unknown as Record<string, unknown>
      ),
    disconnect: () => this.invoke<{ disconnected: boolean }>('usb.disconnect'),
    setParser: (parserId: 'raw_stream' | 'virtual_curve') =>
      this.invoke<{ parserId: string }>('usb.setParser', { parserId }),
    startRecording: (label: string) =>
      this.invoke<{ recording: boolean; label: string }>('usb.startRecording', { label }),
    stopRecording: () =>
      this.invoke<{ recording: boolean; lines: number }>('usb.stopRecording'),
    exportRecording: () =>
      this.invoke<{ path: string; filename: string; lines: number; bytes: number }>('usb.exportRecording'),
    injectVirtualProfile: (params: {
      profileId: 'HEALTHY_18A_LOAD' | 'HIGH_IR_FALSE_CHARGE_SAG' | 'FALSE_PEAK_EARLY_CUTOFF'
      intervalMs?: number
      batteryId?: string
    }) =>
      this.invoke<{ started: boolean; profileId: string; parserId: string }>(
        'usb.injectVirtualProfile',
        params as unknown as Record<string, unknown>
      )
  }

  readonly update = {
    check: <T = unknown>(force = false) =>
      this.invoke<T>('update.check', { force }, 15_000),
    downloadAndInstall: (forceCheck = false) =>
      this.invoke<AndroidUpdateInstallResult>('update.downloadAndInstall', { forceCheck }, 120_000),
    openReleasesPage: (url?: string) =>
      this.invoke<{ opened: boolean }>('update.openReleasesPage', url ? { url } : {}),
    getInstallPermissionStatus: () =>
      this.invoke<{ allowed: boolean }>('update.getInstallPermissionStatus'),
    openInstallPermissionSettings: () =>
      this.invoke<{ opened: boolean }>('update.openInstallPermissionSettings')
  }

  readonly hostDb = {
    request: (params: LanHttpRequestParams) =>
      this.invoke<LanHttpResponse>(
        'hostDb.request',
        params as unknown as Record<string, unknown>,
        Math.max(DEFAULT_RPC_TIMEOUT_MS, (params.timeoutMs ?? 8000) + 2000)
      ),
    getStats: () => this.invoke<AndroidHostDbStats>('hostDb.getStats')
  }
}

export const androidBridge = new AndroidBridgeClient()

const APP_WS_SIGNAL_RE = /^wss?:\/\/appassets\.androidplatform\.net(\/ws\/signal\/.+)$/i
const LAN_WS_SIGNAL_RE =
  /^ws:\/\/(?:10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)(?::\d+)?(\/ws\/signal\/.+)$/i

export function matchAndroidLanSignalPath(rawUrl: string): string | null {
  const s = String(rawUrl || '')
  const m1 = s.match(APP_WS_SIGNAL_RE)
  if (m1 && m1[1]) return m1[1]
  const m2 = s.match(LAN_WS_SIGNAL_RE)
  if (m2 && m2[1]) return m2[1]
  return null
}

export interface NativeWsRelayAdapter {
  open: (socketId: string, path: string) => void
  send: (socketId: string, data: string) => void
  close: (socketId: string, code: number, reason: string) => void
}

/**
 * Installs (or returns) a narrow-scope WebSocket shim mirroring SecureWebBridge.buildDocumentStartScript().
 * Intercepts only LAN /ws/signal/* URLs; external wss:// brokers pass straight through to NativeWS.
 */
export function createAndroidWebSocketShim(
  NativeWS: typeof WebSocket,
  relay: NativeWsRelayAdapter
): {
  WebSocketImpl: typeof WebSocket
  dispatch: (ev: NativeWsEventPayload) => void
} {
  const sockets = new Map<string, any>()
  let seq = 0

  function dispatch(ev: NativeWsEventPayload): void {
    const sock = sockets.get(ev.socketId)
    if (!sock) return
    if (ev.type === 'open') {
      sock.readyState = 1
      sock._emit('open', new Event('open'))
    } else if (ev.type === 'message') {
      sock._emit('message', new MessageEvent('message', { data: ev.data }))
    } else if (ev.type === 'error') {
      sock._emit('error', new Event('error'))
    } else if (ev.type === 'close') {
      sock.readyState = 3
      sockets.delete(sock._id)
      const ce =
        typeof CloseEvent === 'function'
          ? new CloseEvent('close', { code: ev.code ?? 1000, reason: ev.reason ?? '' })
          : new Event('close')
      sock._emit('close', ce)
    }
  }

  class ShimmedWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3

    url!: string
    readyState = 0
    binaryType = 'arraybuffer'
    bufferedAmount = 0
    protocol = ''
    extensions = ''
    onopen: ((ev: Event) => void) | null = null
    onmessage: ((ev: MessageEvent) => void) | null = null
    onerror: ((ev: Event) => void) | null = null
    onclose: ((ev: CloseEvent | Event) => void) | null = null
    private _listeners = new Map<string, Array<(ev: any) => void>>()
    private _id!: string

    constructor(url: string | URL, protocols?: string | string[]) {
      const signalPath = matchAndroidLanSignalPath(String(url))
      if (!signalPath) {
        return (protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url)) as any
      }
      this.url = String(url)
      this._id = `ws_${++seq}_${Date.now()}`
      sockets.set(this._id, this)
      relay.open(this._id, signalPath)
    }

    addEventListener(type: string, fn: (ev: any) => void): void {
      if (!fn) return
      const arr = this._listeners.get(type) ?? []
      arr.push(fn)
      this._listeners.set(type, arr)
    }

    removeEventListener(type: string, fn: (ev: any) => void): void {
      const arr = this._listeners.get(type)
      if (!arr) return
      this._listeners.set(
        type,
        arr.filter((x) => x !== fn)
      )
    }

    _emit(type: string, event: Event): void {
      const handler = (this as any)[`on${type}`]
      if (typeof handler === 'function') {
        handler.call(this, event)
      }
      const list = this._listeners.get(type) ?? []
      for (const fn of list) {
        fn.call(this, event)
      }
    }

    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
      if (this.readyState !== 1) return
      relay.send(this._id, typeof data === 'string' ? data : String(data))
    }

    close(code = 1000, reason = ''): void {
      if (this.readyState >= 2) return
      this.readyState = 2
      relay.close(this._id, code, reason)
    }
  }

  return {
    WebSocketImpl: ShimmedWebSocket as unknown as typeof WebSocket,
    dispatch
  }
}

export function applyAndroidInsetsToRoot(insets: AndroidInsets | null | undefined): void {
  if (typeof document === 'undefined' || !insets) return
  const s = document.documentElement?.style
  if (!s) return
  const clampPx = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.ceil(v) : 0
  s.setProperty('--sat', `${clampPx(insets.top)}px`)
  s.setProperty('--sab', `${clampPx(insets.bottom)}px`)
  s.setProperty('--sal', `${clampPx(insets.left)}px`)
  s.setProperty('--sar', `${clampPx(insets.right)}px`)
  s.setProperty('--ime-inset-bottom', `${clampPx(insets.imeBottom)}px`)
}

export function dismissTopmostMobileOverlay(
  doc: Document = document,
  win: Window = window
): boolean {
  const openDialog = doc.querySelector('dialog[open]') as HTMLDialogElement | null
  if (openDialog && typeof openDialog.close === 'function') {
    openDialog.close()
    return true
  }
  const overlay = doc.querySelector(
    '.liquid-modal-overlay, .drawer-overlay, .more-sheet, .hud-popover, .near-field-sheet, .ble-dropoff-sheet'
  )
  if (overlay) {
    win.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    return true
  }
  return false
}

let initialized = false

export function initAndroidShellIntegration(router: {
  push: (to: string) => unknown
  back: () => void
  currentRoute: { value: { path: string } }
}): void {
  if (!isAndroidShell() || initialized) return
  initialized = true

  window.__sp27NativeWsBridge = {
    open: (socketId, path) => {
      void androidBridge.net.wsOpen(socketId, path).catch(() => {
        window.__sp27NativeWsDispatch?.({ socketId, type: 'error' })
        window.__sp27NativeWsDispatch?.({ socketId, type: 'close', code: 1006, reason: 'Relay open failed' })
      })
    },
    send: (socketId, data) => {
      void androidBridge.net.wsSend(socketId, data).catch(() => {})
    },
    close: (socketId, code, reason) => {
      void androidBridge.net.wsClose(socketId, code, reason).catch(() => {})
    }
  }

  androidBridge.on<NativeWsEventPayload>('net.wsEvent', (ev) => {
    window.__sp27NativeWsDispatch?.(ev)
  })

  androidBridge.on<AndroidInsets>('system.insetsChanged', (insets) => {
    applyAndroidInsetsToRoot(insets)
  })

  // Pull initial insets synchronously over the bridge to avoid racing the first load against about:blank.
  void androidBridge.system
    .getInsets()
    .then((insets) => applyAndroidInsetsToRoot(insets))
    .catch(() => {})

  androidBridge.on<{ deepLinkRoute?: string }>('alarm.actionTapped', (payload) => {
    if (payload?.deepLinkRoute) {
      void router.push(payload.deepLinkRoute)
    }
  })

  window.__sp27HandleAndroidBack = () => {
    if (dismissTopmostMobileOverlay(document, window)) {
      return 'handled'
    }
    const path = router.currentRoute.value.path
    if (path === '/' || path === '/dashboard') {
      return 'root'
    }
    router.back()
    return 'handled'
  }

  void restorePairedLanHost()
  void androidBridge.system
    .getInfo()
    .then((info) => {
      androidBridge.setSupportsArrayBuffer(Boolean(info.supportsArrayBuffer))
    })
    .catch(() => {})
}
