import type { MergeableStore } from 'tinybase'
import type { CrdtPullContext, WebRtcCrdtSyncMsg } from 'prometheus-sync/sync/protocol'
import type { ScoutingRecord } from '@/types'
import { hasSubtleCrypto, signDataEcdsa, verifyDataEcdsa } from 'prometheus-sync/utils/crypto'
import { getOrCreateDeviceIdentity } from '@/utils/identityStore'
import { setCrdtDeviceId } from 'prometheus-sync/crdt'
import {
  CRDT_TABLES,
  memberIdentityRowId,
  readMemberIdentitiesFromCrdt,
  writeMemberIdentityToCrdt,
  writeScoutingRecordToCrdt,
  type MemberIdentityEntry
} from './crdtSchema'

const MSG_RESPONSE = 0
const MSG_CONTENT_DIFF = 3

export interface CanonicalRecordInput {
  id?: string
  eventId?: string
  scoutId?: string
  matchNumber?: number
  teamNumber?: number
  autoScore?: number
  teleopScore?: number
  endgameScore?: number
  totalScore?: number
  notes?: string
  rawData?: string
  rawDataJson?: string
  isBroken?: boolean
  isDeleted?: boolean
}

export function buildRecordCanonicalPayload(rec: CanonicalRecordInput): string {
  const raw =
    typeof rec.rawData === 'string' && rec.rawData
      ? rec.rawData
      : typeof rec.rawDataJson === 'string' && rec.rawDataJson
      ? rec.rawDataJson
      : '{}'
  return JSON.stringify([
    'SP27_REC_V1',
    rec.id || '',
    rec.eventId || '',
    rec.scoutId || '',
    Number(rec.matchNumber || 0),
    Number(rec.teamNumber || 0),
    Number(rec.autoScore || 0),
    Number(rec.teleopScore || 0),
    Number(rec.endgameScore || 0),
    Number(rec.totalScore || 0),
    rec.notes ?? '',
    raw,
    Boolean(rec.isBroken),
    Boolean(rec.isDeleted)
  ])
}

export function buildMemberIdentityCanonicalPayload(entry: {
  eventId?: string
  userId: string
  deviceId: string
  signingPubKeyHex: string
}): string {
  return JSON.stringify([
    'SP27_ID_V1',
    entry.eventId || '',
    entry.userId,
    entry.deviceId,
    entry.signingPubKeyHex
  ])
}

export async function signScoutingRecordWithDeviceKey(
  record: ScoutingRecord
): Promise<{ signed: boolean; authorPubKey?: string; authorSig?: string }> {
  if (!hasSubtleCrypto()) {
    // Clear stale signature fields when WebCrypto is unavailable (e.g., plain HTTP LAN)
    // so a mutated record never carries an invalid signature from an earlier version.
    delete record.authorPubKey
    delete record.authorSig
    return { signed: false }
  }
  try {
    const identity = await getOrCreateDeviceIdentity()
    if (!identity.signingKeyPair?.privateKey || !identity.signingPubKey) {
      delete record.authorPubKey
      delete record.authorSig
      return { signed: false }
    }
    const payload = buildRecordCanonicalPayload(record)
    const authorSig = await signDataEcdsa(identity.signingKeyPair.privateKey, payload)
    record.authorPubKey = identity.signingPubKey
    record.authorSig = authorSig
    return { signed: true, authorPubKey: identity.signingPubKey, authorSig }
  } catch {
    delete record.authorPubKey
    delete record.authorSig
    return { signed: false }
  }
}

export async function verifyScoutingRecordSignature(record: CanonicalRecordInput & {
  authorPubKey?: string
  authorSig?: string
}): Promise<boolean> {
  if (!record.authorPubKey || !record.authorSig || !hasSubtleCrypto()) {
    return false
  }
  const payload = buildRecordCanonicalPayload(record)
  return await verifyDataEcdsa(record.authorPubKey, payload, record.authorSig)
}

export async function registerLocalMemberIdentity(params: {
  store: MergeableStore
  eventId: string
  userId?: string
  eventHostId?: string
}): Promise<void> {
  const { store, eventId, userId, eventHostId } = params
  if (!eventId || !userId) return
  try {
    const identity = await getOrCreateDeviceIdentity()
    if (identity.deviceId) {
      setCrdtDeviceId(identity.deviceId)
    }
    if (!identity.signingPubKey) return

    const existingRow = store.getRow(
      CRDT_TABLES.MEMBER_IDENTITIES,
      memberIdentityRowId(userId, identity.deviceId)
    )

    if (eventHostId && userId === eventHostId && identity.signingKeyPair?.privateKey && hasSubtleCrypto()) {
      const payload = buildMemberIdentityCanonicalPayload({
        eventId,
        userId,
        deviceId: identity.deviceId,
        signingPubKeyHex: identity.signingPubKey
      })
      const hostSig = await signDataEcdsa(identity.signingKeyPair.privateKey, payload)
      writeMemberIdentityToCrdt(store, {
        eventId,
        userId,
        deviceId: identity.deviceId,
        signingPubKeyHex: identity.signingPubKey,
        trustedAt: Number(existingRow?.trustedAt || Date.now()),
        hostPubKey: identity.signingPubKey,
        hostSig
      })
      return
    }

    writeMemberIdentityToCrdt(store, {
      eventId,
      userId,
      deviceId: identity.deviceId,
      signingPubKeyHex: identity.signingPubKey,
      trustedAt: Number(existingRow?.trustedAt || Date.now()),
      hostPubKey: typeof existingRow?.hostPubKey === 'string' && existingRow.hostPubKey ? existingRow.hostPubKey : undefined,
      hostSig: typeof existingRow?.hostSig === 'string' && existingRow.hostSig ? existingRow.hostSig : undefined
    })
  } catch {
    // Ignore when WebCrypto/IDB is unavailable in stripped unit contexts
  }
}

export async function countersignPendingMemberIdentities(params: {
  store: MergeableStore
  eventId: string
  eventHostId?: string
  currentUserId?: string
}): Promise<number> {
  const { store, eventId, eventHostId, currentUserId } = params
  if (!eventId || !eventHostId || !currentUserId || currentUserId !== eventHostId || !hasSubtleCrypto()) {
    return 0
  }
  try {
    const identity = await getOrCreateDeviceIdentity()
    if (!identity.signingKeyPair?.privateKey || !identity.signingPubKey) {
      return 0
    }
    const entries = readMemberIdentitiesFromCrdt(store, eventId)
    let signedCount = 0
    for (const entry of entries) {
      let alreadyValid = false
      if (entry.hostPubKey && entry.hostSig) {
        const payload = buildMemberIdentityCanonicalPayload({
          eventId: entry.eventId || eventId,
          userId: entry.userId,
          deviceId: entry.deviceId,
          signingPubKeyHex: entry.signingPubKeyHex
        })
        alreadyValid = await verifyDataEcdsa(entry.hostPubKey, payload, entry.hostSig)
      }
      if (alreadyValid) continue

      const nextPayload = buildMemberIdentityCanonicalPayload({
        eventId: entry.eventId || eventId,
        userId: entry.userId,
        deviceId: entry.deviceId,
        signingPubKeyHex: entry.signingPubKeyHex
      })
      const hostSig = await signDataEcdsa(identity.signingKeyPair.privateKey, nextPayload)
      writeMemberIdentityToCrdt(store, {
        ...entry,
        eventId: entry.eventId || eventId,
        hostPubKey: identity.signingPubKey,
        hostSig
      })
      signedCount++
    }
    return signedCount
  } catch {
    return 0
  }
}

export interface RejectedRecordNotice {
  recordId: string
  scoutId?: string
  reason: string
}

export interface RejectedIdentityNotice {
  rowId: string
  userId?: string
  reason: string
}

export type CrdtPullTrustContext = CrdtPullContext

export interface SanitizeCrdtSyncParams {
  store: MergeableStore
  eventId: string
  eventHostId?: string
  isHostMode: boolean
  senderPeerId: string
  boundSenderUserId?: string
  localDeviceId?: string
  pullContext?: CrdtPullTrustContext
  message: number
  body: unknown
}

export interface RejectedTableMutationNotice {
  tableId: string
  rowId?: string
  reason: string
}

export interface SanitizeCrdtSyncResult {
  msgBody: unknown
  rejectedRecords: RejectedRecordNotice[]
  rejectedIdentities: RejectedIdentityNotice[]
  rejectedTableMutations?: RejectedTableMutationNotice[]
  acceptedPeerIdentities: MemberIdentityEntry[]
}

// 为什么必须在 Host WebRTC 入站侧镜像拦截 HOST_ONLY_CRDT_TABLES 与越权标签/Pit 软删：
// 后端 CrdtProjectionService 的权限守卫只保护 H2 持久化；若不在 P2P 入口提前剥离越权行，
// 恶意/异常端的数据仍会污染 Host 本地 MergeableStore 并被广播转发给全场其他侦察员。
// 此外 scouting_records 故意按独立 record.id 行存放而非按 (match, team) 合并，防止跨作者破坏 ECDSA 签名。
const HOST_ONLY_CRDT_TABLES: readonly string[] = [
  CRDT_TABLES.CUSTOM_FIELDS,
  CRDT_TABLES.SCHEDULES,
  CRDT_TABLES.ASSIGNMENTS
]

const EVENT_SCOPED_COLLAB_TABLES: readonly string[] = [
  CRDT_TABLES.PIT_RECORDS,
  CRDT_TABLES.TEAM_TAGS,
  CRDT_TABLES.PIT_BATTERIES,
  CRDT_TABLES.PIT_OPS_STATE
]

const MAX_TAGS_PER_TEAM = 15
const VALID_TEAM_TAG_REGEX = /^[\p{L}\p{N} _#-]+$/u

function isPlaceholderLikeEventId(id: string): boolean {
  const upper = id.trim().toUpperCase()
  return upper.startsWith('EVT-') || upper.startsWith('EXT_')
}

function isValidTeamTagNameForSync(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.length < 1 || trimmed.length > 30) return false
  if (trimmed.includes('.')) return false
  return VALID_TEAM_TAG_REGEX.test(trimmed)
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function extractIncomingCells(rowStamp: unknown): Record<string, unknown> | null {
  if (!Array.isArray(rowStamp) || !isPlainObject(rowStamp[0])) return null
  const out: Record<string, unknown> = {}
  for (const [cellId, cellStamp] of Object.entries(rowStamp[0])) {
    if (Array.isArray(cellStamp) && cellStamp.length >= 1) {
      out[cellId] = cellStamp[0]
    }
  }
  return out
}

function resolveTablesMapTarget(
  message: number,
  body: unknown
): { tablesStamp: unknown[]; variant: 'diff' | 'responseTuple' | 'responseDirect' } | null {
  if (message === MSG_CONTENT_DIFF && Array.isArray(body) && Array.isArray(body[0]) && isPlainObject(body[0][0])) {
    return { tablesStamp: body[0], variant: 'diff' }
  }
  if (message === MSG_RESPONSE && Array.isArray(body)) {
    if (body.length >= 1 && Array.isArray(body[0]) && isPlainObject(body[0][0])) {
      return { tablesStamp: body[0], variant: 'responseTuple' }
    }
    if (body.length >= 1 && isPlainObject(body[0])) {
      return { tablesStamp: body, variant: 'responseDirect' }
    }
  }
  return null
}

function addBinding(map: Map<string, Set<string>>, userId: string, pubKey: string): void {
  if (!userId || !pubKey) return
  let set = map.get(userId)
  if (!set) {
    set = new Set<string>()
    map.set(userId, set)
  }
  set.add(pubKey)
}

/**
 * Inspects inbound TinyBase CRDT sync payloads BEFORE Store merge:
 * 1. Authenticates `member_identities` bindings (host-signed anchors or host-verified direct peers).
 * 2. Verifies EVERY `scouting_records` row's ECDSA `authorSig` AND confirms `authorPubKey` is bound
 *    either to `record.scoutId` (including teammate disaster-relief relays) or to `eventHostId`.
 * Strips any unverified or forged rows from the cloned payload before `MergeableStore` touches them.
 */
export async function sanitizeIncomingCrdtSyncBody(
  params: SanitizeCrdtSyncParams
): Promise<SanitizeCrdtSyncResult> {
  const {
    store,
    eventId,
    eventHostId,
    isHostMode,
    boundSenderUserId,
    localDeviceId,
    pullContext,
    message,
    body
  } = params

  const target = resolveTablesMapTarget(message, body)
  if (!target) {
    return { msgBody: body, rejectedRecords: [], rejectedIdentities: [], acceptedPeerIdentities: [] }
  }

  const rawTablesMap = target.tablesStamp[0] as Record<string, unknown>
  const idTableStampRaw = rawTablesMap[CRDT_TABLES.MEMBER_IDENTITIES]
  const recTableStampRaw = rawTablesMap[CRDT_TABLES.SCOUTING_RECORDS]
  const hasIdRows = Array.isArray(idTableStampRaw) && isPlainObject(idTableStampRaw[0]) && Object.keys(idTableStampRaw[0]).length > 0
  const hasRecRows = Array.isArray(recTableStampRaw) && isPlainObject(recTableStampRaw[0]) && Object.keys(recTableStampRaw[0]).length > 0
  const isNonHostSenderOnHost = isHostMode && (!eventHostId || !boundSenderUserId || boundSenderUserId !== eventHostId)
  const hasGuardedTableRows =
    isNonHostSenderOnHost &&
    [...HOST_ONLY_CRDT_TABLES, ...EVENT_SCOPED_COLLAB_TABLES].some((tid) => {
      const tStamp = rawTablesMap[tid]
      return Array.isArray(tStamp) && isPlainObject(tStamp[0]) && Object.keys(tStamp[0]).length > 0
    })

  if (!hasIdRows && !hasRecRows && !hasGuardedTableRows) {
    return {
      msgBody: body,
      rejectedRecords: [],
      rejectedIdentities: [],
      rejectedTableMutations: [],
      acceptedPeerIdentities: []
    }
  }

  // Deep-clone only when we have rows to validate or strip
  const clonedBody = JSON.parse(JSON.stringify(body))
  const clonedTarget = resolveTablesMapTarget(message, clonedBody)!
  const clonedTablesMap = clonedTarget.tablesStamp[0] as Record<string, unknown>
  const rejectedTableMutations: RejectedTableMutationNotice[] = []
  let mutatedTables = false

  const localEntries = readMemberIdentitiesFromCrdt(store, eventId)
  const effectiveBindings = new Map<string, Set<string>>()
  const knownHostPubKeys = new Set<string>()
  const localKnownPairs = new Set<string>()

  for (const entry of localEntries) {
    addBinding(effectiveBindings, entry.userId, entry.signingPubKeyHex)
    localKnownPairs.add(`${entry.userId}::${entry.signingPubKeyHex}`)
    if (eventHostId && entry.userId === eventHostId) {
      knownHostPubKeys.add(entry.signingPubKeyHex)
    }
    if (entry.hostPubKey && entry.hostSig) {
      knownHostPubKeys.add(entry.hostPubKey)
    }
  }
  if (pullContext) {
    for (const hostKey of pullContext.knownHostKeys) {
      knownHostPubKeys.add(hostKey)
    }
    for (const [uid, pubKeys] of pullContext.bindings.entries()) {
      for (const pubKey of pubKeys) {
        addBinding(effectiveBindings, uid, pubKey)
      }
    }
  }

  // Determine whether local node is in cold-recovery state (no peer-originated member anchors or scouting records stored yet)
  const hasExternalPeerAnchors = localEntries.some((e) => !localDeviceId || e.deviceId !== localDeviceId)
  const hasExistingRecords = Object.keys(store.getTable(CRDT_TABLES.SCOUTING_RECORDS)).length > 0
  const isEmptyStoreForRecovery = !hasExternalPeerAnchors && !hasExistingRecords

  const rejectedIdentities: RejectedIdentityNotice[] = []
  const acceptedPeerIdentities: MemberIdentityEntry[] = []
  const acceptedPeerRowIds: string[] = []

  // Step A: Sanitize `member_identities`
  const idTableStamp = clonedTarget.tablesStamp[0]
    ? (clonedTablesMap[CRDT_TABLES.MEMBER_IDENTITIES] as unknown[] | undefined)
    : undefined
  let idRowsMap: Record<string, unknown> | undefined
  let idTableMutated = false
  if (Array.isArray(idTableStamp) && isPlainObject(idTableStamp[0])) {
    idRowsMap = idTableStamp[0] as Record<string, unknown>
    const parsedIncomingEntries = new Map<string, MemberIdentityEntry>()

    for (const [rowId, rowStamp] of Object.entries(idRowsMap)) {
      const existingRow = store.getRow(CRDT_TABLES.MEMBER_IDENTITIES, rowId)
      const incomingCells = extractIncomingCells(rowStamp) ?? {}
      const merged = { ...existingRow, ...incomingCells }
      const entry: MemberIdentityEntry = {
        eventId: typeof merged.eventId === 'string' && merged.eventId ? merged.eventId : eventId,
        userId: typeof merged.userId === 'string' ? merged.userId : '',
        deviceId: typeof merged.deviceId === 'string' ? merged.deviceId : '',
        signingPubKeyHex: typeof merged.signingPubKeyHex === 'string' ? merged.signingPubKeyHex : '',
        trustedAt: Number(merged.trustedAt || 0),
        hostPubKey: typeof merged.hostPubKey === 'string' && merged.hostPubKey ? merged.hostPubKey : undefined,
        hostSig: typeof merged.hostSig === 'string' && merged.hostSig ? merged.hostSig : undefined
      }
      parsedIncomingEntries.set(rowId, entry)

      // Cold-start recovery anchor bootstrap (e.g. empty HostC receiving HostA/HostB anchor from Client1):
      // Allow self-signed Host keys (`userId === eventHostId`) ONLY when local store has no prior external peer anchors.
      if (
        isEmptyStoreForRecovery &&
        eventHostId &&
        entry.userId === eventHostId &&
        entry.signingPubKeyHex &&
        entry.hostPubKey === entry.signingPubKeyHex &&
        entry.hostSig &&
        hasSubtleCrypto()
      ) {
        const selfPayload = buildMemberIdentityCanonicalPayload({
          eventId: entry.eventId || eventId,
          userId: entry.userId,
          deviceId: entry.deviceId,
          signingPubKeyHex: entry.signingPubKeyHex
        })
        if (await verifyDataEcdsa(entry.hostPubKey, selfPayload, entry.hostSig)) {
          knownHostPubKeys.add(entry.hostPubKey)
          pullContext?.knownHostKeys.add(entry.hostPubKey)
        }
      }
    }

    for (const [rowId, entry] of parsedIncomingEntries.entries()) {
      let accepted = false
      let reason = 'unverified_identity_binding'

      if (!entry.userId || !entry.deviceId || !entry.signingPubKeyHex) {
        reason = 'malformed_identity_entry'
      } else if (
        entry.hostPubKey &&
        entry.hostSig &&
        (knownHostPubKeys.has(entry.hostPubKey) || (!isHostMode && boundSenderUserId === eventHostId))
      ) {
        const payload = buildMemberIdentityCanonicalPayload({
          eventId: entry.eventId || eventId,
          userId: entry.userId,
          deviceId: entry.deviceId,
          signingPubKeyHex: entry.signingPubKeyHex
        })
        if (await verifyDataEcdsa(entry.hostPubKey, payload, entry.hostSig)) {
          accepted = true
          if (eventHostId && entry.userId === eventHostId) {
            knownHostPubKeys.add(entry.signingPubKeyHex)
            pullContext?.knownHostKeys.add(entry.signingPubKeyHex)
          }
        } else {
          reason = 'invalid_host_signature'
        }
      } else if (isHostMode && boundSenderUserId && entry.userId === boundSenderUserId) {
        // Peer submitting its own key over an authenticated DataChannel -> Host accepts & countersigns before merge
        accepted = true
        acceptedPeerIdentities.push(entry)
        acceptedPeerRowIds.push(rowId)
      } else if (!isHostMode && boundSenderUserId && eventHostId && boundSenderUserId === eventHostId && entry.userId === eventHostId) {
        accepted = true
        knownHostPubKeys.add(entry.signingPubKeyHex)
        pullContext?.knownHostKeys.add(entry.signingPubKeyHex)
      } else if (localKnownPairs.has(`${entry.userId}::${entry.signingPubKeyHex}`)) {
        accepted = true
      }

      if (accepted) {
        addBinding(effectiveBindings, entry.userId, entry.signingPubKeyHex)
        if (pullContext) {
          addBinding(pullContext.bindings, entry.userId, entry.signingPubKeyHex)
        }
      } else if (idRowsMap) {
        delete idRowsMap[rowId]
        idTableMutated = true
        mutatedTables = true
        rejectedIdentities.push({ rowId, userId: entry.userId, reason })
      }
    }

    if (idTableMutated) {
      clonedTablesMap[CRDT_TABLES.MEMBER_IDENTITIES] = idTableStamp.slice(0, 2)
    }
  }

  // Step B: Sanitize `scouting_records`
  const rejectedRecords: RejectedRecordNotice[] = []
  const acceptedUnsignedHttpRecords: Array<{ rowId: string; record: ScoutingRecord }> = []
  const recTableStamp = clonedTablesMap[CRDT_TABLES.SCOUTING_RECORDS] as unknown[] | undefined
  let recRowsMapRef: Record<string, unknown> | undefined
  let recTableMutated = false
  if (Array.isArray(recTableStamp) && isPlainObject(recTableStamp[0]) && hasSubtleCrypto()) {
    const recRowsMap = recTableStamp[0] as Record<string, unknown>
    recRowsMapRef = recRowsMap

    for (const [rowId, rowStamp] of Object.entries(recRowsMap)) {
      const existingRow = store.getRow(CRDT_TABLES.SCOUTING_RECORDS, rowId)
      const incomingCells = extractIncomingCells(rowStamp) ?? {}
      const merged = { ...existingRow, ...incomingCells } as CanonicalRecordInput & {
        scoutId?: string
        scoutName?: string
        createdAt?: string
        updatedAt?: string
        version?: number
        authorPubKey?: string
        authorSig?: string
        hostSig?: string
      }

      const scoutId = typeof merged.scoutId === 'string' ? merged.scoutId : ''
      const authorPubKey = typeof merged.authorPubKey === 'string' ? merged.authorPubKey : ''
      const authorSig = typeof merged.authorSig === 'string' ? merged.authorSig : ''
      const incomingEventId = typeof merged.eventId === 'string' ? merged.eventId.trim() : ''
      const existingScoutId = typeof existingRow.scoutId === 'string' ? existingRow.scoutId.trim() : ''

      let rejectReason: string | null = null
      // Why: enforce cross-event isolation on scouting_records directly (it is excluded from
      // EVENT_SCOPED_COLLAB_TABLES because it has ECDSA row checks in Step B).
      if (incomingEventId && incomingEventId !== eventId && !isPlaceholderLikeEventId(incomingEventId)) {
        rejectReason = 'cross_event_row'
      } else if (!authorPubKey || !authorSig) {
        // Why allow unsigned self-authored rows on Host when boundSenderUserId === scoutId:
        // Mobile scouts opening plain-HTTP LAN URLs (`http://<lan-ip>:8080`) lack `crypto.subtle`
        // and cannot sign ECDSA payloads locally. After checking transport-authenticated author
        // identity and immutability, Host signs the row with its own key in Step C before merging
        // so all HTTPS peers and backend EcdsaRecordVerifier accept it.
        if (isHostMode && boundSenderUserId && scoutId === boundSenderUserId) {
          if (existingScoutId && existingScoutId !== boundSenderUserId) {
            rejectReason = 'cannot_alter_author'
          } else if (!(Number(merged.matchNumber || 0) > 0 && Number(merged.teamNumber || 0) > 0)) {
            // Why: validate required numeric coordinates here so malformed unsigned rows are stripped
            // and reported instead of hitting `continue` in Step C.2 and leaking into the store.
            rejectReason = 'invalid_record_fields'
          } else {
            const rawDataStr =
              typeof merged.rawDataJson === 'string' && merged.rawDataJson
                ? merged.rawDataJson
                : typeof merged.rawData === 'string' && merged.rawData
                ? merged.rawData
                : '{}'
            acceptedUnsignedHttpRecords.push({
              rowId,
              record: {
                id: typeof merged.id === 'string' && merged.id ? merged.id : rowId,
                eventId: typeof merged.eventId === 'string' && merged.eventId ? merged.eventId : eventId,
                scoutId,
                scoutName: typeof merged.scoutName === 'string' ? merged.scoutName : '',
                matchNumber: Number(merged.matchNumber || 0),
                teamNumber: Number(merged.teamNumber || 0),
                autoScore: Number(merged.autoScore || 0),
                teleopScore: Number(merged.teleopScore || 0),
                endgameScore: Number(merged.endgameScore || 0),
                totalScore: Number(merged.totalScore || 0),
                notes: typeof merged.notes === 'string' ? merged.notes : '',
                rawData: rawDataStr,
                syncStatus: 'SYNCED',
                createdAt: typeof merged.createdAt === 'string' ? merged.createdAt : '',
                updatedAt: typeof merged.updatedAt === 'string' ? merged.updatedAt : '',
                isBroken: Boolean(merged.isBroken),
                isDeleted: Boolean(merged.isDeleted),
                version: Math.max(1, Number(merged.version || 1)),
                ...(typeof merged.hostSig === 'string' && merged.hostSig ? { hostSig: merged.hostSig } : {})
              }
            })
            continue
          }
        } else {
          rejectReason = 'missing_author_signature'
        }
      } else {
        const sigValid = await verifyScoutingRecordSignature(merged)
        if (!sigValid) {
          rejectReason = 'invalid_author_signature'
        } else {
          const scoutKeys = effectiveBindings.get(scoutId)
          const hostKeys = eventHostId ? effectiveBindings.get(eventHostId) : undefined
          const isBoundToScout = Boolean(scoutKeys?.has(authorPubKey))
          const isBoundToHost = Boolean(hostKeys?.has(authorPubKey))
          if (!isBoundToScout && !isBoundToHost) {
            rejectReason = 'unbound_author_pubkey'
          } else if (existingScoutId && scoutId && existingScoutId !== scoutId && !isBoundToHost) {
            // Why: without this check, Scout B can reuse Scout A's existing record.id, set
            // scoutId='scoutB' + isDeleted=true, sign with Scout B's own valid key, and overwrite
            // Scout A's record on Host (mirroring backend RecordRoutes author-immutability gate).
            rejectReason = 'cannot_alter_author'
          }
        }
      }

      if (rejectReason) {
        delete recRowsMap[rowId]
        recTableMutated = true
        mutatedTables = true
        rejectedRecords.push({
          recordId: rowId,
          scoutId,
          reason: rejectReason
        })
      }
    }

    if (recTableMutated) {
      clonedTablesMap[CRDT_TABLES.SCOUTING_RECORDS] = recTableStamp.slice(0, 2)
    }
  }

  // Step B.5: Enforce Host-side table permissions, ownership rules, and eventId isolation for non-Host peers
  // (mirroring CrdtProjectionService so unauthorized P2P mutations are never laundered via Host JWT).
  if (isNonHostSenderOnHost) {
    for (const tableId of HOST_ONLY_CRDT_TABLES) {
      const tStamp = clonedTablesMap[tableId]
      if (Array.isArray(tStamp) && isPlainObject(tStamp[0]) && Object.keys(tStamp[0]).length > 0) {
        delete clonedTablesMap[tableId]
        mutatedTables = true
        rejectedTableMutations.push({ tableId, reason: 'host_only_table' })
      }
    }

    // Cross-event eventId guard on collaborative tables
    for (const tableId of EVENT_SCOPED_COLLAB_TABLES) {
      const tStamp = clonedTablesMap[tableId]
      if (!Array.isArray(tStamp) || !isPlainObject(tStamp[0])) continue
      const rowsMap = tStamp[0] as Record<string, unknown>
      let tableMutated = false
      for (const [rowId, rowStamp] of Object.entries(rowsMap)) {
        const incomingCells = extractIncomingCells(rowStamp) ?? {}
        const incomingEventId = typeof incomingCells.eventId === 'string' ? incomingCells.eventId.trim() : ''
        if (incomingEventId && incomingEventId !== eventId && !isPlaceholderLikeEventId(incomingEventId)) {
          delete rowsMap[rowId]
          tableMutated = true
          mutatedTables = true
          rejectedTableMutations.push({ tableId, rowId, reason: 'cross_event_row' })
        }
      }
      if (tableMutated) {
        clonedTablesMap[tableId] = tStamp.slice(0, 2)
      }
    }

    // Collaborative `pit_records`: allow field edits & additions, block non-Host soft-deletion of other scouts' records
    const pitStamp = clonedTablesMap[CRDT_TABLES.PIT_RECORDS]
    if (Array.isArray(pitStamp) && isPlainObject(pitStamp[0])) {
      const pitRowsMap = pitStamp[0] as Record<string, unknown>
      let pitMutated = false
      for (const [rowId, rowStamp] of Object.entries(pitRowsMap)) {
        const incomingCells = extractIncomingCells(rowStamp) ?? {}
        if (incomingCells.isDeleted === true) {
          const existingRow = store.getRow(CRDT_TABLES.PIT_RECORDS, rowId)
          const existingScoutId = typeof existingRow.scoutId === 'string' ? existingRow.scoutId.trim() : ''
          if (existingScoutId && existingScoutId !== boundSenderUserId) {
            delete pitRowsMap[rowId]
            pitMutated = true
            mutatedTables = true
            rejectedTableMutations.push({
              tableId: CRDT_TABLES.PIT_RECORDS,
              rowId,
              reason: 'unauthorized_pit_delete'
            })
          }
        }
      }
      if (pitMutated) {
        clonedTablesMap[CRDT_TABLES.PIT_RECORDS] = pitStamp.slice(0, 2)
      }
    }

    // Collaborative `team_tags`: enforce creator-only delete/mutate, disallow isPreset spoofing,
    // disallow creator spoofing, validate tag characters, and cap active tags per team at 15.
    const tagStamp = clonedTablesMap[CRDT_TABLES.TEAM_TAGS]
    if (Array.isArray(tagStamp) && isPlainObject(tagStamp[0])) {
      const tagRowsMap = tagStamp[0] as Record<string, unknown>
      const existingTags = store.getTable(CRDT_TABLES.TEAM_TAGS)
      const activeCountByTeam = new Map<number, Set<string>>()
      for (const [exRowId, exRow] of Object.entries(existingTags)) {
        if (exRow.active !== true) continue
        const tn = Number(exRow.teamNumber || 0)
        if (tn <= 0) continue
        let set = activeCountByTeam.get(tn)
        if (!set) {
          set = new Set<string>()
          activeCountByTeam.set(tn, set)
        }
        set.add(exRowId)
      }

      let tagMutated = false
      for (const [rowId, rowStamp] of Object.entries(tagRowsMap)) {
        const existingRow = store.getRow(CRDT_TABLES.TEAM_TAGS, rowId)
        const hasExisting = Object.keys(existingRow).length > 0
        const incomingCells = extractIncomingCells(rowStamp) ?? {}
        const merged = { ...existingRow, ...incomingCells }
        const existingCreator = typeof existingRow.createdBy === 'string' ? existingRow.createdBy.trim() : ''
        const nextCreator = typeof merged.createdBy === 'string' ? merged.createdBy.trim() : ''
        const rawTag = typeof merged.tag === 'string' ? merged.tag : ''
        const teamNumber = Number(merged.teamNumber || 0)
        const nextActive = merged.active !== false

        let rejectReason: string | null = null
        if (merged.isPreset === true && existingRow.isPreset !== true) {
          rejectReason = 'preset_tag_spoof'
        } else if (hasExisting && existingCreator && existingCreator !== boundSenderUserId) {
          if (incomingCells.active === false || (typeof incomingCells.createdBy === 'string' && incomingCells.createdBy.trim() !== existingCreator)) {
            rejectReason = 'unauthorized_tag_mutation'
          }
        } else if (!hasExisting && boundSenderUserId && nextCreator && nextCreator !== boundSenderUserId) {
          rejectReason = 'tag_creator_spoof'
        } else if (!isValidTeamTagNameForSync(rawTag)) {
          rejectReason = 'invalid_tag_name'
        } else if (nextActive && teamNumber > 0) {
          const teamSet = activeCountByTeam.get(teamNumber) ?? new Set<string>()
          if (!teamSet.has(rowId) && teamSet.size >= MAX_TAGS_PER_TEAM) {
            rejectReason = 'team_tag_limit_exceeded'
          } else {
            teamSet.add(rowId)
            activeCountByTeam.set(teamNumber, teamSet)
          }
        }

        if (rejectReason) {
          delete tagRowsMap[rowId]
          tagMutated = true
          mutatedTables = true
          rejectedTableMutations.push({
            tableId: CRDT_TABLES.TEAM_TAGS,
            rowId,
            reason: rejectReason
          })
        }
      }
      if (tagMutated) {
        clonedTablesMap[CRDT_TABLES.TEAM_TAGS] = tagStamp.slice(0, 2)
      }
    }
  }

  // Step C: On Host, countersign accepted unsigned peer identities & persist BEFORE MergeableStore merges this payload.
  // Stripping the un-countersigned rows from the cloned inbound payload guarantees Host emits the complete countersigned
  // `member_identities` delta to all attached peers strictly before fanning out this peer's `scouting_records`.
  if (isHostMode && acceptedPeerIdentities.length > 0 && hasSubtleCrypto()) {
    try {
      const identity = await getOrCreateDeviceIdentity()
      if (identity.signingKeyPair?.privateKey && identity.signingPubKey) {
        const signedEntries: MemberIdentityEntry[] = []
        for (const entry of acceptedPeerIdentities) {
          if (!entry.userId || !entry.deviceId || !entry.signingPubKeyHex) continue
          const payload = buildMemberIdentityCanonicalPayload({
            eventId: entry.eventId || eventId,
            userId: entry.userId,
            deviceId: entry.deviceId,
            signingPubKeyHex: entry.signingPubKeyHex
          })
          const hostSig = await signDataEcdsa(identity.signingKeyPair.privateKey, payload)
          signedEntries.push({
            ...entry,
            eventId: entry.eventId || eventId,
            hostPubKey: identity.signingPubKey,
            hostSig
          })
        }
        if (signedEntries.length > 0) {
          store.transaction(() => {
            for (const signed of signedEntries) {
              writeMemberIdentityToCrdt(store, signed)
            }
          })
          if (idRowsMap && idTableStamp) {
            for (const rId of acceptedPeerRowIds) {
              delete idRowsMap[rId]
            }
            idTableMutated = true
            clonedTablesMap[CRDT_TABLES.MEMBER_IDENTITIES] = idTableStamp.slice(0, 2)
            mutatedTables = true
          }
        }
      }
    } catch {
      // Leave un-stripped on transient signing failure so post-settle countersign can retry
    }
  }

  // Step C.2: On Host, sign accepted plain-HTTP self-authored scouting records with Host's ECDSA key
  // and write them directly into the local MergeableStore before stripping the unsigned copies from the
  // cloned inbound payload (mirrors Step C member_identities countersigning).
  if (isHostMode && acceptedUnsignedHttpRecords.length > 0 && hasSubtleCrypto()) {
    try {
      const identity = await getOrCreateDeviceIdentity()
      if (identity.signingKeyPair?.privateKey && identity.signingPubKey) {
        const signedRecords: Array<{ rowId: string; record: ScoutingRecord }> = []
        for (const item of acceptedUnsignedHttpRecords) {
          if (!item.record.matchNumber || !item.record.teamNumber) continue
          const payload = buildRecordCanonicalPayload(item.record)
          const authorSig = await signDataEcdsa(identity.signingKeyPair.privateKey, payload)
          signedRecords.push({
            rowId: item.rowId,
            record: {
              ...item.record,
              authorPubKey: identity.signingPubKey,
              authorSig
            }
          })
        }
        if (signedRecords.length > 0) {
          store.transaction(() => {
            for (const item of signedRecords) {
              // Why: never let a stale unsigned plain-HTTP retry downgrade a strictly newer local version.
              const existingRow = store.getRow(CRDT_TABLES.SCOUTING_RECORDS, item.rowId)
              if (Number(existingRow.version || 0) > Number(item.record.version || 0)) {
                continue
              }
              writeScoutingRecordToCrdt(store, item.record)
            }
          })
        }
        // Always strip all queued unsigned rows from the inbound payload so skipped rows never leak unsigned
        if (recRowsMapRef && recTableStamp) {
          for (const item of acceptedUnsignedHttpRecords) {
            delete recRowsMapRef[item.rowId]
          }
          recTableMutated = true
          clonedTablesMap[CRDT_TABLES.SCOUTING_RECORDS] = recTableStamp.slice(0, 2)
          mutatedTables = true
        }
      }
    } catch {
      // Fail-closed: drop unsigned rows if Host signing fails so they never enter CRDT unsigned
      if (recRowsMapRef && recTableStamp) {
        for (const item of acceptedUnsignedHttpRecords) {
          delete recRowsMapRef[item.rowId]
        }
        recTableMutated = true
        clonedTablesMap[CRDT_TABLES.SCOUTING_RECORDS] = recTableStamp.slice(0, 2)
        mutatedTables = true
      }
    }
  }

  if (mutatedTables) {
    if (clonedTarget.tablesStamp.length > 2) {
      clonedTarget.tablesStamp.length = 2
    }
    return {
      msgBody: clonedBody,
      rejectedRecords,
      rejectedIdentities,
      rejectedTableMutations,
      acceptedPeerIdentities
    }
  }

  return {
    msgBody: body,
    rejectedRecords,
    rejectedIdentities,
    rejectedTableMutations,
    acceptedPeerIdentities
  }
}
