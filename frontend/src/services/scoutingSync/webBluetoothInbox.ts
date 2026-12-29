import { isAndroidShell } from '@/utils/androidBridge'
import {
  BLE_ACK_WINDOW_CHUNKS,
  BLE_CHUNK_HEADER_BYTES,
  BLE_GATT_INBOX_UUIDS,
  BLE_MAX_PAYLOAD_BYTES,
  base64UrlDecode,
  base64UrlEncode,
  buildBleAad,
  buildBleHandshakeJson,
  computeBleRoomHashPrefix,
  deriveBleInboxSession,
  encryptBleInboxPayload,
  generateBleEphemeralKeyPair,
  maybeGzipCompress,
  sha256Hex,
  splitBleChunks
} from './bleGattInboxProtocol'

export type BleDropoffCapability =
  | 'android_native'
  | 'web_bluetooth'
  | 'unsupported_ios'
  | 'unsupported_insecure_context'
  | 'unsupported_browser'

export type WebBluetoothErrorCode =
  | 'cancelled'
  | 'permission_denied'
  | 'adapter_unavailable'
  | 'room_mismatch'
  | 'payload_too_large'
  | 'timeout'
  | 'rejected'
  | 'generic'

export function classifyWebBluetoothError(err: unknown): {
  code: WebBluetoothErrorCode
  rawMessage: string
} {
  const e = err as { name?: string; message?: string } | null
  const name = String(e?.name || '')
  const msg = String(e?.message || err || '')
  const lower = `${name} ${msg}`.toLowerCase()

  if (name === 'NotFoundError' && /cancel|no device|user/i.test(msg)) {
    return { code: 'cancelled', rawMessage: msg }
  }
  if (name === 'NotAllowedError' || name === 'SecurityError' || /permission|denied|policy|not allowed/.test(lower)) {
    return { code: 'permission_denied', rawMessage: msg }
  }
  if (/adapter|bluetooth.*disabled|bluetooth.*off|networkerror|gatt.*disconnect|unsupported/.test(lower)) {
    return { code: 'adapter_unavailable', rawMessage: msg }
  }
  if (/event mismatch|room mismatch/.test(lower)) {
    return { code: 'room_mismatch', rawMessage: msg }
  }
  if (/exceeds receiver limit|too large/.test(lower)) {
    return { code: 'payload_too_large', rawMessage: msg }
  }
  if (/timed out|timeout/.test(lower)) {
    return { code: 'timeout', rawMessage: msg }
  }
  if (/rejected/.test(lower)) {
    return { code: 'rejected', rawMessage: msg }
  }
  return { code: 'generic', rawMessage: msg }
}

export interface MinimalBluetoothRemoteCharacteristic {
  value?: DataView | null
  readValue: () => Promise<DataView>
  writeValueWithResponse?: (value: BufferSource) => Promise<void>
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>
  writeValue?: (value: BufferSource) => Promise<void>
  startNotifications: () => Promise<MinimalBluetoothRemoteCharacteristic>
  stopNotifications?: () => Promise<MinimalBluetoothRemoteCharacteristic>
  addEventListener: (type: string, listener: (ev: Event) => void) => void
  removeEventListener: (type: string, listener: (ev: Event) => void) => void
}

export interface MinimalBluetoothDevice {
  name?: string
  gatt?: {
    connected: boolean
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<MinimalBluetoothRemoteCharacteristic>
      }>
    }>
    disconnect: () => void
  }
}

export interface MinimalBluetoothApi {
  requestDevice: (options: {
    filters: Array<{ services: string[] }>
    optionalServices?: string[]
  }) => Promise<MinimalBluetoothDevice>
}

export interface BleInboxStatusMessage {
  sid?: number
  state?: 'ready' | 'ack' | 'accepted' | 'rejected' | string
  sas?: string
  mtu?: number
  nextSeq?: number
  accepted?: number
  dropped?: number
  duplicate?: boolean
  code?: string
  msg?: string
}

export interface WebBluetoothSendResult {
  receiverName: string
  sasDigits: string
  accepted: number
  dropped: number
  duplicate?: boolean
  totalBytes: number
}

export type WebBluetoothStage =
  | 'selecting'
  | 'connecting'
  | 'handshaking'
  | 'streaming'
  | 'awaiting_receipt'
  | 'accepted'

export function isIosWebKit(uaOverride?: string): boolean {
  const ua =
    uaOverride ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '')
  if (/iPad|iPhone|iPod/i.test(ua)) return true
  if (
    typeof navigator !== 'undefined' &&
    /Macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1
  ) {
    return true
  }
  return false
}

export function isWebBluetoothAvailable(opts?: {
  ua?: string
  isSecureContext?: boolean
  bluetooth?: unknown
}): boolean {
  if (isAndroidShell()) return false
  if (isIosWebKit(opts?.ua)) return false
  const secure =
    opts?.isSecureContext ??
    (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false)
  if (!secure) return false
  const bt =
    opts && 'bluetooth' in opts
      ? opts.bluetooth
      : typeof navigator !== 'undefined'
        ? (navigator as { bluetooth?: unknown }).bluetooth
        : undefined
  return Boolean(bt && typeof (bt as MinimalBluetoothApi).requestDevice === 'function')
}

export function detectBleDropoffCapability(opts?: {
  ua?: string
  isSecureContext?: boolean
  bluetooth?: unknown
}): BleDropoffCapability {
  if (isAndroidShell()) return 'android_native'
  if (isIosWebKit(opts?.ua)) return 'unsupported_ios'
  const secure =
    opts?.isSecureContext ??
    (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false)
  if (!secure) return 'unsupported_insecure_context'
  if (isWebBluetoothAvailable(opts)) return 'web_bluetooth'
  return 'unsupported_browser'
}

function decodeDataViewToText(view: DataView): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
  return new TextDecoder().decode(bytes)
}

async function writeCharacteristic(
  ch: MinimalBluetoothRemoteCharacteristic,
  bytes: Uint8Array,
  withResponse: boolean
): Promise<void> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  if (!withResponse && typeof ch.writeValueWithoutResponse === 'function') {
    await ch.writeValueWithoutResponse(buf)
    return
  }
  if (typeof ch.writeValueWithResponse === 'function') {
    await ch.writeValueWithResponse(buf)
    return
  }
  if (typeof ch.writeValue === 'function') {
    await ch.writeValue(buf)
    return
  }
  throw new Error('Bluetooth characteristic does not support write operations')
}

/**
 * Unbonded Web Bluetooth one-way drop-off client (Android Chrome/Edge PWA & Desktop Chrome/Edge).
 * 为什么不请求系统蓝牙配对：
 * 接收端特征值仅声明 READ/WRITE 权限（无加密标志），安全由应用层 ECDH P-256 + HKDF-SHA256 + AES-256-GCM
 * 与外层 ECDSA P-256 逐条记录签名共同保证。
 */
export async function sendPackageViaWebBluetooth(params: {
  inviteCode: string
  pkgJson: string
  payloadType?: string
  packetId?: string
  bluetooth?: MinimalBluetoothApi
  onStage?: (stage: WebBluetoothStage) => void
  onSasCode?: (sasDigits: string, receiverName: string) => void
  onProgress?: (bytesTransferred: number, totalBytes: number) => void
}): Promise<WebBluetoothSendResult> {
  const bt =
    params.bluetooth ??
    (typeof navigator !== 'undefined'
      ? ((navigator as { bluetooth?: MinimalBluetoothApi }).bluetooth ?? null)
      : null)
  if (!bt || typeof bt.requestDevice !== 'function') {
    throw new Error('Web Bluetooth is not supported in this browser')
  }

  const payloadType = params.payloadType ?? 'sync_package'
  const pktId =
    params.packetId ??
    `wp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const expectedRoom = await computeBleRoomHashPrefix(params.inviteCode)

  params.onStage?.('selecting')
  const device = await bt.requestDevice({
    filters: [{ services: [BLE_GATT_INBOX_UUIDS.serviceUuid] }],
    optionalServices: [BLE_GATT_INBOX_UUIDS.serviceUuid]
  })
  if (!device.gatt) {
    throw new Error('Selected BLE device does not expose a GATT server')
  }

  const statusQueue: BleInboxStatusMessage[] = []
  const waiter: {
    resolve: ((msg: BleInboxStatusMessage) => void) | null
    reject: ((err: Error) => void) | null
  } = { resolve: null, reject: null }
  let statusChar: MinimalBluetoothRemoteCharacteristic | null = null

  const onStatusChanged = (ev: Event) => {
    const target = ev.target as MinimalBluetoothRemoteCharacteristic | null
    const val = target?.value
    if (!val) return
    try {
      const parsed = JSON.parse(decodeDataViewToText(val)) as BleInboxStatusMessage
      if (waiter.resolve) {
        const resolve = waiter.resolve
        waiter.resolve = null
        waiter.reject = null
        resolve(parsed)
      } else {
        statusQueue.push(parsed)
      }
    } catch {
      // Ignore malformed notification frames
    }
  }

  const waitForStatus = (timeoutMs = 10_000): Promise<BleInboxStatusMessage> => {
    const queued = statusQueue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiter.resolve = null
        waiter.reject = null
        reject(new Error('Timed out waiting for BLE receiver response'))
      }, timeoutMs)
      waiter.resolve = (msg) => {
        clearTimeout(timer)
        resolve(msg)
      }
      waiter.reject = (err) => {
        clearTimeout(timer)
        reject(err)
      }
    })
  }

  try {
    params.onStage?.('connecting')
    const server = await device.gatt.connect()
    const service = await server.getPrimaryService(BLE_GATT_INBOX_UUIDS.serviceUuid)
    const infoChar = await service.getCharacteristic(BLE_GATT_INBOX_UUIDS.infoCharUuid)
    const handshakeChar = await service.getCharacteristic(BLE_GATT_INBOX_UUIDS.handshakeCharUuid)
    const txChunkChar = await service.getCharacteristic(BLE_GATT_INBOX_UUIDS.txChunkCharUuid)
    statusChar = await service.getCharacteristic(BLE_GATT_INBOX_UUIDS.statusCharUuid)

    const infoView = await infoChar.readValue()
    const info = JSON.parse(decodeDataViewToText(infoView)) as {
      v?: number
      room?: string
      name?: string
      maxBytes?: number
      pub?: string
    }
    const receiverName = info.name || device.name || 'SP27 Inbox'
    if (String(info.room || '').toLowerCase() !== expectedRoom) {
      throw new Error(`Receiver event mismatch (${info.room || 'unknown'} != ${expectedRoom})`)
    }
    if (!info.pub) {
      throw new Error('Receiver INFO characteristic missing public key')
    }

    params.onStage?.('handshaking')
    const localKp = await generateBleEphemeralKeyPair()
    const remotePub65 = base64UrlDecode(info.pub)
    const nonce = crypto.getRandomValues(new Uint8Array(16))
    const sidArr = crypto.getRandomValues(new Uint32Array(1))
    const sid = (sidArr[0]! & 0x7fffffff) || 1
    const sidHex = sid.toString(16).padStart(8, '0')

    const derived = await deriveBleInboxSession(localKp, remotePub65, expectedRoom, nonce)
    const rawBytes = new TextEncoder().encode(params.pkgJson)
    const { data: preparedPlain, comp } = await maybeGzipCompress(rawBytes)
    const aad = buildBleAad(expectedRoom, sidHex, pktId, payloadType)
    const blob = await encryptBleInboxPayload(derived.aesKey, preparedPlain, aad)
    const maxAllowed = Math.min(BLE_MAX_PAYLOAD_BYTES, info.maxBytes || BLE_MAX_PAYLOAD_BYTES)
    if (blob.byteLength > maxAllowed) {
      throw new Error(`Encrypted package (${blob.byteLength}B) exceeds receiver limit (${maxAllowed}B)`)
    }
    const sha256 = await sha256Hex(blob)

    params.onSasCode?.(derived.sasDigits, receiverName)

    statusChar.addEventListener('characteristicvaluechanged', onStatusChanged)
    await statusChar.startNotifications()

    const handshakeJson = buildBleHandshakeJson({
      v: 1,
      sid,
      room: expectedRoom,
      pub: base64UrlEncode(localKp.publicKey65),
      nonce: base64UrlEncode(nonce),
      pktId,
      type: payloadType,
      enc: 'aes-256-gcm',
      comp,
      totalLen: blob.byteLength,
      sha256
    })
    await writeCharacteristic(handshakeChar, new TextEncoder().encode(handshakeJson), true)

    const readyMsg = await waitForStatus(8_000)
    if (readyMsg.state !== 'ready') {
      throw new Error(readyMsg.msg || readyMsg.code || 'Receiver rejected handshake')
    }
    if (readyMsg.sid !== undefined && Number(readyMsg.sid) !== sid) {
      throw new Error(`Handshake session mismatch (${readyMsg.sid} != ${sid})`)
    }
    if (readyMsg.sas && readyMsg.sas !== derived.sasDigits) {
      throw new Error(`SAS verification mismatch (${readyMsg.sas} != ${derived.sasDigits})`)
    }

    const negotiatedMtu = Math.max(23, Math.min(517, readyMsg.mtu || 247))
    // ATT MTU=23 扣除 3B ATT 头与 8B 分片头后最小净载荷为 12B。
    const chunkDataMax = Math.max(12, negotiatedMtu - 3 - BLE_CHUNK_HEADER_BYTES)
    const chunks = splitBleChunks(sid, blob, chunkDataMax)

    params.onStage?.('streaming')
    let transferred = 0
    for (let i = 0; i < chunks.length; i++) {
      const frame = chunks[i]!
      const isLast = i === chunks.length - 1
      const needsAck = !isLast && (i + 1) % BLE_ACK_WINDOW_CHUNKS === 0
      await writeCharacteristic(txChunkChar, frame, isLast || needsAck)
      transferred += frame.byteLength - BLE_CHUNK_HEADER_BYTES
      params.onProgress?.(transferred, blob.byteLength)
      if (needsAck) {
        const ack = await waitForStatus(8_000)
        if (ack.state === 'rejected') {
          throw new Error(ack.msg || ack.code || 'Receiver rejected chunk')
        }
      }
    }

    params.onStage?.('awaiting_receipt')
    const receipt = await waitForStatus(15_000)
    if (receipt.state !== 'accepted') {
      throw new Error(receipt.msg || receipt.code || 'Receiver rejected package')
    }

    params.onStage?.('accepted')
    return {
      receiverName,
      sasDigits: receipt.sas || derived.sasDigits,
      accepted: Number(receipt.accepted ?? 0),
      dropped: Number(receipt.dropped ?? 0),
      ...(receipt.duplicate ? { duplicate: true } : {}),
      totalBytes: blob.byteLength
    }
  } finally {
    // 立即拒绝对挂起 waiter 的承诺，防止对端断连或抛错后留下悬挂 Promise 泄漏定时器。
    waiter.reject?.(new Error('Connection closed'))
    waiter.resolve = null
    waiter.reject = null
    if (statusChar) {
      statusChar.removeEventListener('characteristicvaluechanged', onStatusChanged)
      await statusChar.stopNotifications?.().catch(() => {})
    }
    try {
      device.gatt.disconnect()
    } catch {}
  }
}
