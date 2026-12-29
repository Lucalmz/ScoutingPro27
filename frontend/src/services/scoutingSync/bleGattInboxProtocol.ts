// ============================================================
// Unbonded BLE GATT Inbox v1 — WebCrypto Protocol Core
// Matches shared/ble-gatt-inbox-vectors.json byte-for-byte.
// ============================================================

export const BLE_GATT_INBOX_UUIDS = {
  serviceUuid: '27570001-2727-4e46-9b27-53503237424c',
  infoCharUuid: '27570002-2727-4e46-9b27-53503237424c',
  handshakeCharUuid: '27570003-2727-4e46-9b27-53503237424c',
  txChunkCharUuid: '27570004-2727-4e46-9b27-53503237424c',
  statusCharUuid: '27570005-2727-4e46-9b27-53503237424c',
  cccdUuid: '00002902-0000-1000-8000-00805f9b34fb'
} as const

export const BLE_TOPIC_HASH_SUFFIX = '-scoutingpro27'
export const BLE_HKDF_INFO = 'sp27-ble-gatt-inbox-v1'
export const BLE_AAD_PREFIX = 'SP27BLE1|'
export const BLE_CHUNK_HEADER_BYTES = 8
export const BLE_CHUNK_FLAG_LAST = 0x0001
export const BLE_MAX_PAYLOAD_BYTES = 512 * 1024
export const BLE_ACK_WINDOW_CHUNKS = 8

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase()
  if (clean.length % 2 !== 0) throw new Error('Hex string must have even length')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!)
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function base64UrlDecode(text: string): Uint8Array {
  const normalized = text.trim().replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  const bin = atob(normalized + '='.repeat(padLen))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.byteLength
  }
  return out
}

function compareUnsigned(a: Uint8Array, b: Uint8Array): number {
  const min = Math.min(a.length, b.length)
  for (let i = 0; i < min; i++) {
    const diff = a[i]! - b[i]!
    if (diff !== 0) return diff
  }
  return a.length - b.length
}

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes))
  return new Uint8Array(digest)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(bytes))
}

export async function computeBleRoomHashHex(inviteCode: string): Promise<string> {
  const normalized = `${(inviteCode || '').trim().toUpperCase()}${BLE_TOPIC_HASH_SUFFIX}`
  return await sha256Hex(new TextEncoder().encode(normalized))
}

export async function computeBleRoomHashPrefix(inviteCode: string): Promise<string> {
  return (await computeBleRoomHashHex(inviteCode)).slice(0, 16)
}

export interface BleEphemeralKeyPair {
  privateKey: CryptoKey
  publicKey: CryptoKey
  publicKey65: Uint8Array
}

export async function generateBleEphemeralKeyPair(): Promise<BleEphemeralKeyPair> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))
  return {
    privateKey: kp.privateKey,
    publicKey: kp.publicKey,
    publicKey65: rawPub
  }
}

export async function importBleKeyPairFromPkcs8AndPub65(
  pkcs8Base64: string,
  pub65: Uint8Array
): Promise<BleEphemeralKeyPair> {
  const pkcs8Bin = atob(pkcs8Base64.trim())
  const pkcs8Bytes = new Uint8Array(pkcs8Bin.length)
  for (let i = 0; i < pkcs8Bin.length; i++) pkcs8Bytes[i] = pkcs8Bin.charCodeAt(i)
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(pkcs8Bytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const publicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(pub65),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  )
  return { privateKey, publicKey, publicKey65: pub65.slice() }
}

export function buildBleAad(
  roomHashPrefix: string,
  sidHex: string,
  pktId: string,
  payloadType: string
): Uint8Array {
  return new TextEncoder().encode(
    `${BLE_AAD_PREFIX}${roomHashPrefix.toLowerCase()}|${sidHex.toLowerCase()}|${pktId}|${payloadType}`
  )
}

export interface DerivedBleInboxSession {
  sharedSecret: Uint8Array
  aesKeyBytes: Uint8Array
  aesKey: CryptoKey
  sasDigits: string
}

export async function deriveBleInboxSession(
  localKeyPair: BleEphemeralKeyPair,
  remotePub65: Uint8Array,
  roomHashPrefix: string,
  nonceBytes: Uint8Array
): Promise<DerivedBleInboxSession> {
  if (remotePub65.length !== 65 || remotePub65[0] !== 0x04) {
    throw new Error('Remote public key must be a 65-byte uncompressed P-256 point')
  }
  const roomPrefixBytes = hexToBytes(roomHashPrefix)
  if (roomPrefixBytes.length !== 8) {
    throw new Error('roomHashPrefix must be 8 bytes (16 hex chars)')
  }
  if (nonceBytes.length !== 16) {
    throw new Error('nonce must be 16 bytes')
  }

  const remotePubKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(remotePub65),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: remotePubKey },
    localKeyPair.privateKey,
    256
  )
  const sharedSecret = new Uint8Array(sharedBits)

  // HKDF-SHA256 matching Node hkdfSync and Kotlin HMAC-SHA256 extract/expand
  const salt = concatBytes(roomPrefixBytes, nonceBytes)
  const hkdfKey = await crypto.subtle.importKey('raw', toArrayBuffer(sharedSecret), 'HKDF', false, [
    'deriveBits'
  ])
  const aesBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(new TextEncoder().encode(BLE_HKDF_INFO))
    },
    hkdfKey,
    256
  )
  const aesKeyBytes = new Uint8Array(aesBits)
  const aesKey = await crypto.subtle.importKey('raw', toArrayBuffer(aesKeyBytes), 'AES-GCM', false, [
    'encrypt',
    'decrypt'
  ])

  const cmp = compareUnsigned(localKeyPair.publicKey65, remotePub65)
  const first = cmp <= 0 ? localKeyPair.publicKey65 : remotePub65
  const second = cmp <= 0 ? remotePub65 : localKeyPair.publicKey65
  const sasDigest = await sha256Bytes(concatBytes(first, second, roomPrefixBytes, nonceBytes))
  const sasView = new DataView(sasDigest.buffer, sasDigest.byteOffset, 4)
  const sasNum = (sasView.getUint32(0, false) & 0x7fffffff) % 10_000
  const sasDigits = String(sasNum).padStart(4, '0')

  return { sharedSecret, aesKeyBytes, aesKey, sasDigits }
}

export async function encryptBleInboxPayload(
  aesKey: CryptoKey,
  plaintext: Uint8Array,
  aad: Uint8Array,
  ivOverride?: Uint8Array
): Promise<Uint8Array> {
  const iv = ivOverride ? ivOverride.slice() : crypto.getRandomValues(new Uint8Array(12))
  if (iv.length !== 12) throw new Error('GCM IV must be 12 bytes')
  const ctAndTag = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
        tagLength: 128
      },
      aesKey,
      toArrayBuffer(plaintext)
    )
  )
  return concatBytes(iv, ctAndTag)
}

export async function decryptBleInboxPayload(
  aesKey: CryptoKey,
  blob: Uint8Array,
  aad: Uint8Array
): Promise<Uint8Array> {
  if (blob.length <= 28) throw new Error('Ciphertext blob too short')
  const iv = blob.subarray(0, 12)
  const ctAndTag = blob.subarray(12)
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128
    },
    aesKey,
    toArrayBuffer(ctAndTag)
  )
  return new Uint8Array(plain)
}

export interface BleChunkFrame {
  sid: number
  chunkIndex: number
  isLast: boolean
  data: Uint8Array
}

export function encodeBleChunk(
  sid: number,
  chunkIndex: number,
  isLast: boolean,
  data: Uint8Array
): Uint8Array {
  const out = new Uint8Array(BLE_CHUNK_HEADER_BYTES + data.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, sid >>> 0, false)
  view.setUint16(4, chunkIndex & 0xffff, false)
  view.setUint16(6, isLast ? BLE_CHUNK_FLAG_LAST : 0, false)
  out.set(data, BLE_CHUNK_HEADER_BYTES)
  return out
}

export function decodeBleChunk(raw: Uint8Array): BleChunkFrame | null {
  if (raw.byteLength < BLE_CHUNK_HEADER_BYTES) return null
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  return {
    sid: view.getUint32(0, false),
    chunkIndex: view.getUint16(4, false),
    isLast: (view.getUint16(6, false) & BLE_CHUNK_FLAG_LAST) !== 0,
    data: raw.subarray(BLE_CHUNK_HEADER_BYTES)
  }
}

export function splitBleChunks(
  sid: number,
  blob: Uint8Array,
  maxDataPerChunk: number
): Uint8Array[] {
  // ATT MTU=23 扣除 3B ATT 头与 8B 分片头（sid+seq+flags）后，单片最小净载荷为 12B。
  const step = Math.max(12, maxDataPerChunk)
  const frames: Uint8Array[] = []
  let offset = 0
  let idx = 0
  while (offset < blob.byteLength) {
    const end = Math.min(offset + step, blob.byteLength)
    frames.push(encodeBleChunk(sid, idx, end === blob.byteLength, blob.subarray(offset, end)))
    offset = end
    idx++
  }
  return frames
}

export async function maybeGzipCompress(
  bytes: Uint8Array
): Promise<{ data: Uint8Array; comp: 'none' | 'gzip' }> {
  if (bytes.byteLength <= 1024 || typeof CompressionStream !== 'function') {
    return { data: bytes, comp: 'none' }
  }
  try {
    const stream = new Blob([toArrayBuffer(bytes)]).stream().pipeThrough(new CompressionStream('gzip'))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
    if (compressed.byteLength < bytes.byteLength) {
      return { data: compressed, comp: 'gzip' }
    }
  } catch {
    // Fallback cleanly to uncompressed payloads when CompressionStream isn't supported.
  }
  return { data: bytes, comp: 'none' }
}

export interface BleHandshakePayload {
  v: 1
  sid: number
  room: string
  pub: string
  nonce: string
  pktId: string
  type: string
  enc: 'aes-256-gcm'
  comp: 'none' | 'gzip'
  totalLen: number
  sha256: string
}

export function buildBleHandshakeJson(payload: BleHandshakePayload): string {
  return JSON.stringify(payload)
}
