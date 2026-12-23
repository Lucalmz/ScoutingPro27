/**
 * Persistent Device Identity & TOFU (Trust On First Use) Security Store
 *
 * Guarantees:
 * 1. Persistent Device Identity Key: ECDH P-256 key pair + stable deviceId stored in IndexedDB.
 *    Survives browser reloads, restarts, and tab closures.
 * 2. Explicit TOFU Model: First connection records peer's public key as trusted baseline.
 * 3. Multi-Device Trust Binding: Records keyed by (eventId, userId, deviceId) to avoid false alarms
 *    when the same user switches between laptop/phone.
 * 4. Graduated Alerting (Anti-Fatigue): Distinguishes normal new devices from in-session key flapping.
 * 5. Strict Local-Only Write Path: Only local evaluation and confirmSas can write to trust store.
 */

import {
  generateEcdhKeyPair,
  exportEcdhPublicKey,
  importEcdhPublicKey,
  generateEcdsaKeyPair,
  exportEcdsaPublicKey,
  importEcdsaPublicKey,
  generateNonce,
  deriveFallbackPublicKeyHex
} from 'prometheus-sync/utils/crypto'

export interface DeviceIdentity {
  deviceId: string
  keyPair: CryptoKeyPair | null
  publicKeyHex: string
  signingKeyPair?: CryptoKeyPair | null
  signingPubKey?: string
  createdAt: number
}

export interface PeerTrustRecord {
  eventId: string
  userId: string
  username: string
  deviceId: string
  publicKeyHex: string
  firstSeenAt: number
  lastSeenAt: number
  trustedAt: number
  trustLevel: 'TOFU_TRUSTED' | 'MANUAL_VERIFIED'
}

export type TrustEvaluationResult =
  | {
      status: 'TRUSTED_MATCH'
      record: PeerTrustRecord
    }
  | {
      status: 'TOFU_FIRST_SEEN'
      isNewDeviceForUser: boolean
      existingDeviceCount: number
      notice: string
    }
  | {
      status: 'KEY_ROTATION_ALERT'
      level: 'WARNING' | 'CRITICAL'
      previousKeyHex: string
      reason: string
      message: string
    }
  | {
      status: 'MULTI_USER_DEVICE_SWITCH'
      existingRecord: PeerTrustRecord
      requestedUserId: string
      requestedUsername: string
      message: string
    }

const DB_NAME = 'scoutingpro_security_v1'
const STORE_DEVICE = 'device_identity'
const STORE_PEERS = 'trusted_peers'
const MAX_MEM_TRUSTED_PEERS = 200

// In-memory fallback cache if IndexedDB is unavailable (bounded LRU when IDB is active)
let memDeviceIdentity: DeviceIdentity | null = null
export const memTrustedPeers = new Map<string, PeerTrustRecord>()
let dbPromise: Promise<IDBDatabase | null> | null = null
let cachedIdbFactory: IDBFactory | undefined

function setMemTrustedPeer(key: string, record: PeerTrustRecord): void {
  if (memTrustedPeers.has(key)) {
    memTrustedPeers.delete(key)
  }
  memTrustedPeers.set(key, record)
  if (typeof indexedDB === 'undefined') return
  while (memTrustedPeers.size > MAX_MEM_TRUSTED_PEERS) {
    const oldestKey = memTrustedPeers.keys().next().value
    if (!oldestKey) break
    memTrustedPeers.delete(oldestKey)
  }
}

export function evictTrustedPeersMemoryCache(eventId?: string): void {
  if (typeof indexedDB === 'undefined') return
  if (!eventId) {
    memTrustedPeers.clear()
    return
  }
  for (const [key, record] of memTrustedPeers.entries()) {
    if (record.eventId === eventId) {
      memTrustedPeers.delete(key)
    }
  }
}

/**
 * Open IndexedDB database with object stores (reuses singleton connection per IDBFactory)
 */
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    dbPromise = null
    cachedIdbFactory = undefined
    return Promise.resolve(null)
  }
  if (cachedIdbFactory !== indexedDB) {
    dbPromise = null
    cachedIdbFactory = indexedDB
  }
  if (dbPromise) {
    return dbPromise
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1)

      request.onupgradeneeded = (event: any) => {
        const db = event.target.result as IDBDatabase
        if (!db.objectStoreNames.contains(STORE_DEVICE)) {
          db.createObjectStore(STORE_DEVICE, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(STORE_PEERS)) {
          const store = db.createObjectStore(STORE_PEERS, { keyPath: 'id' })
          store.createIndex('eventId_userId', ['eventId', 'userId'], { unique: false })
        }
      }

      request.onsuccess = () => {
        const db = request.result
        db.onclose = () => {
          dbPromise = null
        }
        db.onversionchange = () => {
          try { db.close() } catch {}
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        dbPromise = null
        console.warn('[Security Store] Failed to open IndexedDB, falling back to memory.')
        resolve(null)
      }
    } catch (e) {
      dbPromise = null
      console.warn('[Security Store] IndexedDB error, using memory fallback:', e)
      resolve(null)
    }
  })
  return dbPromise
}

/**
 * Export ECDH private key to JWK
 */
export async function exportPrivateKeyJwk(key: CryptoKey): Promise<JsonWebKey> {
  return await crypto.subtle.exportKey('jwk', key)
}

/**
 * Import ECDH private key from JWK
 */
export async function importPrivateKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  )
}

/**
 * Export ECDSA signing private key to JWK
 */
export async function exportEcdsaPrivateKeyJwk(key: CryptoKey): Promise<JsonWebKey> {
  return await crypto.subtle.exportKey('jwk', key)
}

/**
 * Import ECDSA signing private key from JWK
 */
export async function importEcdsaPrivateKeyJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign']
  )
}

/**
 * 1. Persistent Device Identity Key:
 * Retrieve existing key pair & deviceId from IndexedDB, or create & persist a fresh one.
 */
/**
 * 原因：手机通过局域网纯 HTTP（http://192.168.x.x:8080）访问时处于非安全上下文，
 * 浏览器会隐藏 crypto.subtle（为 undefined）。先检测可用性再调用 WebCrypto 生成密钥，
 * 避免每次进入页面都抛出 TypeError 堆栈告警刷屏。
 */
function hasWebCryptoSubtle(): boolean {
  return typeof crypto !== 'undefined' && Boolean(crypto.subtle)
}

export async function getOrCreateDeviceIdentity(): Promise<DeviceIdentity> {
  if (memDeviceIdentity) {
    return memDeviceIdentity
  }

  const db = await openDb()
  if (db) {
    try {
      const tx = db.transaction(STORE_DEVICE, 'readonly')
      const store = tx.objectStore(STORE_DEVICE)
      const existing: any = await new Promise((resolve) => {
        const req = store.get('current_device')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(null)
      })

      if (existing && existing.publicKeyHex && existing.deviceId) {
        let keyPair: any = null
        if (existing.privateKeyJwk) {
          try {
            const privateKey = await importPrivateKeyJwk(existing.privateKeyJwk)
            const publicKey = await importEcdhPublicKey(existing.publicKeyHex)
            keyPair = { privateKey, publicKey }
          } catch {
            keyPair = null
          }
        }

        let signingKeyPair: CryptoKeyPair | null = null
        let signingPubKey: string | undefined = existing.signingPubKey
        let signingPrivateKeyJwk: JsonWebKey | null = existing.signingPrivateKeyJwk || null
        let needsSigningUpgrade = false

        if (signingPrivateKeyJwk && signingPubKey) {
          try {
            const signPriv = await importEcdsaPrivateKeyJwk(signingPrivateKeyJwk)
            const signPub = await importEcdsaPublicKey(signingPubKey)
            signingKeyPair = { privateKey: signPriv, publicKey: signPub }
          } catch {
            signingKeyPair = null
          }
        }

        if (!signingKeyPair && hasWebCryptoSubtle()) {
          try {
            signingKeyPair = await generateEcdsaKeyPair()
            signingPubKey = await exportEcdsaPublicKey(signingKeyPair.publicKey)
            signingPrivateKeyJwk = await exportEcdsaPrivateKeyJwk(signingKeyPair.privateKey)
            needsSigningUpgrade = true
          } catch (err) {
            console.warn('[Security Store] ECDSA lazy upgrade unavailable in insecure context:', err)
          }
        }

        if (needsSigningUpgrade && signingPrivateKeyJwk && signingPubKey) {
          try {
            const writeTx = db.transaction(STORE_DEVICE, 'readwrite')
            writeTx.objectStore(STORE_DEVICE).put({
              ...existing,
              id: 'current_device',
              signingPrivateKeyJwk,
              signingPubKey
            })
          } catch (e) {
            console.warn('[Security Store] Failed to persist ECDSA lazy upgrade:', e)
          }
        }

        memDeviceIdentity = {
          deviceId: existing.deviceId,
          keyPair,
          publicKeyHex: existing.publicKeyHex,
          signingKeyPair,
          signingPubKey,
          createdAt: existing.createdAt || Date.now()
        }
        console.log(`[Security Store] Loaded persistent device identity: ${existing.deviceId} (pub: ${existing.publicKeyHex.slice(0, 10)}...)`)
        return memDeviceIdentity
      }
    } catch (e) {
      console.warn('[Security Store] Error reading device identity from IndexedDB:', e)
    }
  }

  // Generate new persistent device identity
  const deviceId = `dev_${Date.now().toString(36)}_${generateNonce(8)}`
  let keyPair: any = null
  let publicKeyHex = ''
  let privateKeyJwk: any = null
  if (hasWebCryptoSubtle()) {
    try {
      keyPair = await generateEcdhKeyPair()
      if (keyPair) {
        publicKeyHex = await exportEcdhPublicKey(keyPair.publicKey)
        privateKeyJwk = await exportPrivateKeyJwk(keyPair.privateKey)
      }
    } catch (err) {
      console.warn('[Security Store] ECDH key generation unavailable in insecure context, using deterministic identity key:', err)
    }
  } else {
    console.info('[Security Store] WebCrypto subtle unavailable in plain-HTTP context; using deterministic fallback device key.')
  }
  if (!publicKeyHex) {
    publicKeyHex = deriveFallbackPublicKeyHex(deviceId)
  }

  let signingKeyPair: CryptoKeyPair | null = null
  let signingPubKey: string | undefined = undefined
  let signingPrivateKeyJwk: JsonWebKey | null = null
  if (hasWebCryptoSubtle()) {
    try {
      signingKeyPair = await generateEcdsaKeyPair()
      signingPubKey = await exportEcdsaPublicKey(signingKeyPair.publicKey)
      signingPrivateKeyJwk = await exportEcdsaPrivateKeyJwk(signingKeyPair.privateKey)
    } catch (err) {
      console.warn('[Security Store] ECDSA key generation unavailable in insecure context:', err)
    }
  }

  const createdAt = Date.now()

  memDeviceIdentity = {
    deviceId,
    keyPair,
    publicKeyHex,
    signingKeyPair,
    signingPubKey,
    createdAt
  }

  if (db) {
    try {
      const tx = db.transaction(STORE_DEVICE, 'readwrite')
      const store = tx.objectStore(STORE_DEVICE)
      store.put({
        id: 'current_device',
        deviceId,
        privateKeyJwk,
        publicKeyHex,
        signingPrivateKeyJwk,
        signingPubKey,
        createdAt
      })
      console.log(`[Security Store] Generated and persisted new device identity: ${deviceId}`)
    } catch (e) {
      console.warn('[Security Store] Error saving device identity to IndexedDB:', e)
    }
  }

  return memDeviceIdentity
}

/**
 * 2. Get trusted peer record by (eventId, userId, deviceId)
 */
export async function getPeerTrustRecord(
  eventId: string,
  userId: string,
  deviceId: string
): Promise<PeerTrustRecord | null> {
  const recordId = `${eventId}:${userId}:${deviceId}`
  if (memTrustedPeers.has(recordId)) {
    return memTrustedPeers.get(recordId)!
  }

  const db = await openDb()
  if (!db) return null

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PEERS, 'readonly')
      const store = tx.objectStore(STORE_PEERS)
      const req = store.get(recordId)
      req.onsuccess = () => {
        const res = req.result
        if (res) {
          setMemTrustedPeer(recordId, res)
          resolve(res)
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export function isInvalidPseudoUser(userId?: string): boolean {
  if (!userId || !userId.trim()) return true
  const lower = userId.trim().toLowerCase()
  return (
    lower === 'host' ||
    lower === 'node' ||
    lower === 'device_default' ||
    lower.startsWith('device:') ||
    lower.startsWith('peer:') ||
    lower.startsWith('node_') ||
    lower.startsWith('dev_pub_') ||
    lower.startsWith('dev_')
  )
}

/**
 * 判断是否为临时匿名/过渡期侦察员账号（如 scout-xxx, anon-xxx, temp-xxx）或伪造用户。
 * 过渡账号在与正式账号合并或登录切换时，若公钥匹配可平滑认领，不触发多真人串机 SAS 报警。
 */
export function isTemporaryPseudoUser(userId?: string): boolean {
  if (!userId || !userId.trim()) return true
  const lower = userId.trim().toLowerCase()
  return (
    isInvalidPseudoUser(userId) ||
    lower.startsWith('scout-') ||
    lower.startsWith('anon-') ||
    lower.startsWith('temp-')
  )
}

/**
 * 2b. Find trusted peer record by (eventId, deviceId) across all users
 */
export async function findPeerTrustRecordByDevice(
  eventId: string,
  deviceId: string
): Promise<PeerTrustRecord | null> {
  if (!deviceId) return null

  // Check memory for the most recently seen record for this device
  let latestRecord: PeerTrustRecord | null = null
  for (const [key, record] of memTrustedPeers.entries()) {
    if (isInvalidPseudoUser(record.userId)) {
      memTrustedPeers.delete(key)
      continue
    }
    if (record.eventId === eventId && record.deviceId === deviceId) {
      if (!latestRecord || (record.lastSeenAt || 0) > (latestRecord.lastSeenAt || 0)) {
        latestRecord = record
      }
    }
  }

  const db = await openDb()
  if (!db) return latestRecord

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PEERS, 'readwrite')
      const store = tx.objectStore(STORE_PEERS)
      const req = store.openCursor()
      req.onsuccess = (e: any) => {
        const cursor = e.target.result
        if (cursor) {
          const val = cursor.value as PeerTrustRecord
          if (val && isInvalidPseudoUser(val.userId)) {
            // 物理清除旧版本残留的伪造 'host' 脏记录
            cursor.delete()
            cursor.continue()
            return
          }
          if (val && val.eventId === eventId && val.deviceId === deviceId) {
            if (!latestRecord || (val.lastSeenAt || 0) > (latestRecord.lastSeenAt || 0)) {
              latestRecord = val
            }
          }
          cursor.continue()
        } else {
          if (latestRecord) {
            setMemTrustedPeer(`${latestRecord.eventId}:${latestRecord.userId}:${latestRecord.deviceId}`, latestRecord)
          }
          resolve(latestRecord)
        }
      }
      req.onerror = () => resolve(latestRecord)
    } catch {
      resolve(latestRecord)
    }
  })
}

/**
 * 2c. Find trusted peer record by (eventId, publicKeyHex) across all devices and users
 * 核心安全机制：允许对端公钥白名单模型，杜绝多主机切换/重连时的虚假中间人警报
 */
export async function findPeerTrustRecordByPublicKey(
  eventId: string,
  publicKeyHex: string
): Promise<PeerTrustRecord | null> {
  if (!publicKeyHex) return null
  const targetHex = publicKeyHex.toLowerCase()

  // 1. Check memory
  for (const [key, record] of memTrustedPeers.entries()) {
    if (isInvalidPseudoUser(record.userId)) {
      memTrustedPeers.delete(key)
      continue
    }
    if (record.eventId === eventId && record.publicKeyHex.toLowerCase() === targetHex) {
      return record
    }
  }

  // 2. Check IndexedDB
  const db = await openDb()
  if (!db) return null

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PEERS, 'readwrite')
      const store = tx.objectStore(STORE_PEERS)
      const req = store.openCursor()
      req.onsuccess = (e: any) => {
        const cursor = e.target.result
        if (cursor) {
          const val = cursor.value as PeerTrustRecord
          if (val && isInvalidPseudoUser(val.userId)) {
            cursor.delete()
            cursor.continue()
            return
          }
          if (val && val.eventId === eventId && val.publicKeyHex.toLowerCase() === targetHex) {
            setMemTrustedPeer(`${val.eventId}:${val.userId}:${val.deviceId}`, val)
            resolve(val)
            return
          }
          cursor.continue()
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/**
 * 3. List all trusted devices for a user in a given event
 */
export async function listUserTrustedDevices(
  eventId: string,
  userId: string
): Promise<PeerTrustRecord[]> {
  const db = await openDb()
  const results: PeerTrustRecord[] = []

  // Check memory
  for (const record of memTrustedPeers.values()) {
    if (record.eventId === eventId && record.userId === userId) {
      results.push(record)
    }
  }

  if (!db) return results

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PEERS, 'readonly')
      const store = tx.objectStore(STORE_PEERS)
      const index = store.index('eventId_userId')
      const req = index.getAll([eventId, userId])
      req.onsuccess = () => {
        const list: PeerTrustRecord[] = req.result || []
        // merge with memory
        const map = new Map<string, PeerTrustRecord>()
        for (const r of list) map.set(r.deviceId, r)
        for (const r of results) map.set(r.deviceId, r)
        resolve(Array.from(map.values()))
      }
      req.onerror = () => resolve(results)
    } catch {
      resolve(results)
    }
  })
}

/**
 * 4. Strict Local-Only Write Path:
 * Save or update peer trust record. Never accepts direct network payloads.
 */
export async function savePeerTrustRecord(record: PeerTrustRecord): Promise<void> {
  const recordId = `${record.eventId}:${record.userId}:${record.deviceId}`
  setMemTrustedPeer(recordId, record)

  const db = await openDb()
  if (!db) return

  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_PEERS, 'readwrite')
      const store = tx.objectStore(STORE_PEERS)
      const req = store.put({
        id: recordId,
        ...record
      })
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    } catch (e) {
      resolve() // silent memory fallback
    }
  })
}

/**
 * 5. Multi-Device & TOFU Evaluation with Graduated Alerting
 */
export async function evaluatePeerKeyTrust(params: {
  eventId: string
  userId: string
  username: string
  deviceId: string
  publicKeyHex: string
  isInSessionFlapping?: boolean
}): Promise<TrustEvaluationResult> {
  const { eventId, userId, username, deviceId, publicKeyHex, isInSessionFlapping } = params

  if (!publicKeyHex) {
    return {
      status: 'TOFU_FIRST_SEEN',
      isNewDeviceForUser: false,
      existingDeviceCount: 0,
      notice: 'No public key provided'
    }
  }

  let existingRecord = await getPeerTrustRecord(eventId, userId, deviceId)
  let latestDeviceRecord: PeerTrustRecord | null = null
  if (deviceId) {
    latestDeviceRecord = await findPeerTrustRecordByDevice(eventId, deviceId)
  }

  const isPreviousPseudo = isTemporaryPseudoUser(latestDeviceRecord?.userId)
  const isIncomingPseudo = isTemporaryPseudoUser(userId)

  // Case 1: Same device historically bound to a DIFFERENT real user!
  if (
    latestDeviceRecord &&
    !isPreviousPseudo &&
    !isIncomingPseudo &&
    latestDeviceRecord.userId !== userId
  ) {
    if (!existingRecord || (latestDeviceRecord.lastSeenAt || 0) > (existingRecord.lastSeenAt || 0)) {
      return {
        status: 'MULTI_USER_DEVICE_SWITCH',
        existingRecord: latestDeviceRecord,
        requestedUserId: userId,
        requestedUsername: username || userId,
        message: `检测到设备 [${deviceId}] 曾绑定侦察员 [${latestDeviceRecord.username || latestDeviceRecord.userId}]，当前请求用户为 [${username || userId}]。必须通过安全码核验重新绑定。`
      }
    }
  }

  // Case 1b: Seamless upgrade when previous record was temporary/pseudo (e.g. scout-xxx upgraded to real account),
  // or unauthenticated/empty userId reconnect on matching key without mutating the real user's record.
  if (
    latestDeviceRecord &&
    latestDeviceRecord.publicKeyHex.toLowerCase() === publicKeyHex.toLowerCase() &&
    (isPreviousPseudo || isIncomingPseudo)
  ) {
    if (!isPreviousPseudo && isIncomingPseudo) {
      if (isInvalidPseudoUser(userId)) {
        const updatedRecord: PeerTrustRecord = {
          ...latestDeviceRecord,
          lastSeenAt: Date.now()
        }
        await savePeerTrustRecord(updatedRecord)
        return {
          status: 'TRUSTED_MATCH',
          record: updatedRecord
        }
      }
      if (latestDeviceRecord.userId !== userId) {
        return {
          status: 'MULTI_USER_DEVICE_SWITCH',
          existingRecord: latestDeviceRecord,
          requestedUserId: userId,
          requestedUsername: username || userId,
          message: `检测到设备 [${deviceId}] 曾绑定侦察员 [${latestDeviceRecord.username || latestDeviceRecord.userId}]，当前请求用户为 [${username || userId}]。必须通过安全码核验重新绑定。`
        }
      }
    }

    const prevKey = `${latestDeviceRecord.eventId}:${latestDeviceRecord.userId}:${latestDeviceRecord.deviceId}`
    const nextUserId = userId && !isInvalidPseudoUser(userId) ? userId : latestDeviceRecord.userId
    const upgradedRecord: PeerTrustRecord = {
      ...latestDeviceRecord,
      userId: nextUserId,
      username: username || latestDeviceRecord.username,
      lastSeenAt: Date.now()
    }
    if (nextUserId !== latestDeviceRecord.userId) {
      memTrustedPeers.delete(prevKey)
    }
    await savePeerTrustRecord(upgradedRecord)
    return {
      status: 'TRUSTED_MATCH',
      record: upgradedRecord
    }
  }

  // Case 2: Historical record for (eventId, userId, deviceId) with matching public key
  if (existingRecord && existingRecord.publicKeyHex.toLowerCase() === publicKeyHex.toLowerCase()) {
    existingRecord.lastSeenAt = Date.now()
    if (username && username !== existingRecord.username) {
      existingRecord.username = username
    }
    await savePeerTrustRecord(existingRecord)
    return {
      status: 'TRUSTED_MATCH',
      record: existingRecord
    }
  }

  // Case 3: Public key already verified for this user in this event (e.g. multi-host standby switching or device roaming)
  const recordByPubKey = await findPeerTrustRecordByPublicKey(eventId, publicKeyHex)
  if (recordByPubKey && recordByPubKey.userId === userId) {
    recordByPubKey.lastSeenAt = Date.now()
    if (username && username !== recordByPubKey.username) {
      recordByPubKey.username = username
    }
    await savePeerTrustRecord(recordByPubKey)
    return {
      status: 'TRUSTED_MATCH',
      record: recordByPubKey
    }
  }

  // Case 4: Same device presents DIFFERENT, UNTRUSTED public key!
  if (existingRecord) {
    // Distinguish active in-session flapping from normal key reinstallation
    if (isInSessionFlapping) {
      return {
        status: 'KEY_ROTATION_ALERT',
        level: 'CRITICAL',
        previousKeyHex: existingRecord.publicKeyHex,
        reason: 'IN_SESSION_FLAPPING',
        message: `安全严重警报：设备 [${deviceId}] 在当前活跃会话中公钥突然变动！疑似网络中间人劫持，已切断通信。`
      }
    }

    return {
      status: 'KEY_ROTATION_ALERT',
      level: 'WARNING',
      previousKeyHex: existingRecord.publicKeyHex,
      reason: 'DEVICE_KEY_CHANGED',
      message: `设备公钥更新：侦察员 [${username}] 的设备公钥与历史记录不符（可能对端重装了应用或清除了数据）。请核对安全码确认。`
    }
  }

  // Case 5: Device not seen before for this (eventId, userId)
  // Check if user has other devices
  const userDevices = await listUserTrustedDevices(eventId, userId)
  const isNewDeviceForUser = userDevices.length > 0

  return {
    status: 'TOFU_FIRST_SEEN',
    isNewDeviceForUser,
    existingDeviceCount: userDevices.length,
    notice: isNewDeviceForUser
      ? `检测到侦察员 [${username}] 使用新设备连入（已绑定 ${userDevices.length} 台其他设备）。`
      : `首次连入活动：建立初次信任 (TOFU)。`
  }
}

/**
 * Test helper: resets memory and IndexedDB state
 */
export async function clearSecurityStoreForTesting(): Promise<void> {
  memDeviceIdentity = null
  memTrustedPeers.clear()

  const db = await openDb()
  if (db) {
    try {
      const tx = db.transaction([STORE_DEVICE, STORE_PEERS], 'readwrite')
      tx.objectStore(STORE_DEVICE).clear()
      tx.objectStore(STORE_PEERS).clear()
      await new Promise(r => { tx.oncomplete = r })
    } catch {}
  }
}
