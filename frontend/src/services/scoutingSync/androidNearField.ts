import { sha256Hex } from 'prometheus-sync/utils/crypto'
import { getSyncNamespaceConfig } from 'prometheus-sync/sync/namespaceConfig'
import {
  androidBridge,
  isAndroidShell,
  type NearFieldMode,
  type NearFieldPayloadEvent,
  type NearFieldPayloadType
} from '@/utils/androidBridge'
import {
  parseSyncPackage,
  validateSyncPackageSecurity,
  type SyncPackageFile
} from '@/utils/offlineSync'
import { getExistingEventCrdt } from 'prometheus-sync/crdt'
import { sanitizeIncomingCrdtSyncBody, verifyScoutingRecordSignature } from './recordSignature'
import type { ScoutingRecord } from '@/types'

export async function computeNearFieldRoomHash(inviteCode: string): Promise<string> {
  const cleanCode = (inviteCode || '').trim().toUpperCase()
  const suffix = getSyncNamespaceConfig().topicHashSuffix || ''
  return await sha256Hex(cleanCode + suffix)
}

function decodeBase64ToUtf8(b64: string): string {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

function encodeUtf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export interface NearFieldEndpointDisplay {
  displayName: string
  shortDeviceId?: string
}

/**
 * Decodes GoogleNearbyEngine's "SP27|<roomPrefix>|<shortDev>|<username>" wire format
 * into a human-friendly peer name while safely falling back for AOSP endpoint labels.
 */
export function parseNearFieldEndpointDisplayName(
  endpointName: string | undefined,
  endpointId: string
): NearFieldEndpointDisplay {
  const raw = (endpointName || '').trim()
  if (raw.startsWith('SP27|')) {
    const parts = raw.split('|')
    const shortDev = (parts[2] || '').trim()
    const user = parts.slice(3).join('|').trim()
    if (user) {
      return {
        displayName: user,
        ...(shortDev ? { shortDeviceId: shortDev } : {})
      }
    }
    if (shortDev) {
      return { displayName: shortDev, shortDeviceId: shortDev }
    }
  }
  return { displayName: raw || endpointId }
}

export interface NearFieldInboundHandlers {
  currentEventId: string
  isHost: boolean
  eventHostId?: string
  expectedHostUserId?: string
  senderUserId?: string
  existingRecordOwners?: ReadonlyMap<string, string> | (() => ReadonlyMap<string, string>)
  onSyncPackageAccepted?: (pkg: SyncPackageFile, verifiedRecords: ScoutingRecord[], droppedIds: string[]) => void | Promise<void>
  onCrdtDeltaAccepted?: (sanitizedBody: unknown, message: number) => void | Promise<void>
  onDirectMessage?: (payload: unknown) => void
  onBatteryUpdate?: (payload: unknown) => void
}

export async function processInboundNearFieldPayload(
  event: NearFieldPayloadEvent,
  handlers: NearFieldInboundHandlers
): Promise<{ accepted: boolean; droppedIds: string[]; reason?: string }> {
  if (!event.dataBase64) {
    return { accepted: false, droppedIds: [], reason: 'empty_payload' }
  }

  let text: string
  try {
    text = decodeBase64ToUtf8(event.dataBase64)
  } catch {
    return { accepted: false, droppedIds: [], reason: 'invalid_base64' }
  }

  if (event.payloadType === 'sync_package') {
    let pkg: SyncPackageFile
    try {
      pkg = parseSyncPackage(text)
    } catch (err) {
      return {
        accepted: false,
        droppedIds: [],
        reason: err instanceof Error ? err.message : 'invalid_sync_package'
      }
    }

    const resolvedOwners =
      typeof handlers.existingRecordOwners === 'function'
        ? handlers.existingRecordOwners()
        : handlers.existingRecordOwners
    const sec = validateSyncPackageSecurity(pkg, handlers.currentEventId, handlers.isHost, {
      expectedHostUserId: handlers.expectedHostUserId,
      existingRecordOwners: resolvedOwners
    })
    if (!sec.valid) {
      return { accepted: false, droppedIds: sec.droppedRecordIds, reason: sec.error || 'security_rejected' }
    }

    const droppedSet = new Set(sec.droppedRecordIds)
    const verifiedRecords: ScoutingRecord[] = []
    for (const rec of sec.legitimateRecords) {
      const ok = await verifyScoutingRecordSignature(rec)
      if (!ok) {
        droppedSet.add(rec.id)
      } else {
        verifiedRecords.push(rec)
      }
    }

    const droppedIds = Array.from(droppedSet)
    if (verifiedRecords.length === 0 && droppedIds.length > 0) {
      return { accepted: false, droppedIds, reason: 'all_records_failed_signature' }
    }

    await handlers.onSyncPackageAccepted?.(pkg, verifiedRecords, droppedIds)
    return { accepted: true, droppedIds }
  }

  if (event.payloadType === 'crdt_delta') {
    let parsed: { message?: unknown; body?: unknown }
    try {
      parsed = JSON.parse(text) as { message?: unknown; body?: unknown }
    } catch {
      return { accepted: false, droppedIds: [], reason: 'invalid_crdt_json' }
    }
    const handle = getExistingEventCrdt(handlers.currentEventId)
    if (!handle) {
      return { accepted: false, droppedIds: ['crdt_delta'], reason: 'crdt_store_unavailable' }
    }
    const messageNum = typeof parsed?.message === 'number' ? parsed.message : 2
    const rawBody = parsed?.body !== undefined ? parsed.body : parsed
    const sanitized = await sanitizeIncomingCrdtSyncBody({
      store: handle.store,
      eventId: handlers.currentEventId,
      eventHostId: handlers.eventHostId ?? handlers.expectedHostUserId,
      isHostMode: handlers.isHost,
      senderPeerId: event.endpointId,
      boundSenderUserId: handlers.senderUserId,
      message: messageNum,
      body: rawBody
    })
    const droppedIds = [
      ...sanitized.rejectedRecords.map((r) => r.recordId),
      ...sanitized.rejectedIdentities.map((i) => i.rowId),
      ...(sanitized.rejectedTableMutations ?? []).map((t) => `${t.tableId}:${t.rowId ?? ''}`)
    ]
    await handlers.onCrdtDeltaAccepted?.(sanitized.msgBody, messageNum)
    return { accepted: true, droppedIds }
  }

  if (event.payloadType === 'direct_message') {
    try {
      handlers.onDirectMessage?.(JSON.parse(text))
      return { accepted: true, droppedIds: [] }
    } catch {
      return { accepted: false, droppedIds: [], reason: 'invalid_dm_json' }
    }
  }

  if (event.payloadType === 'battery_update') {
    try {
      handlers.onBatteryUpdate?.(JSON.parse(text))
      return { accepted: true, droppedIds: [] }
    } catch {
      return { accepted: false, droppedIds: [], reason: 'invalid_battery_json' }
    }
  }

  return { accepted: false, droppedIds: [], reason: `unsupported_type:${event.payloadType}` }
}

export class AndroidNearFieldController {
  private unsubPayload: (() => void) | null = null
  private packetSeq = 0

  private nextPacketId(prefix: string): string {
    return `${prefix}_${(++this.packetSeq).toString(36)}_${Date.now().toString(36)}`.slice(0, 16)
  }

  async start(params: {
    inviteCode: string
    deviceId: string
    username: string
    mode?: NearFieldMode
    isLanHostConnected?: boolean
    handlers: NearFieldInboundHandlers | (() => NearFieldInboundHandlers)
  }): Promise<{ engineId: string; policy: string } | null> {
    if (!isAndroidShell()) return null
    const roomHash = await computeNearFieldRoomHash(params.inviteCode)
    this.unsubPayload?.()
    this.unsubPayload = androidBridge.on<NearFieldPayloadEvent>('nearby.payloadReceived', (ev) => {
      // Resolve handlers lazily per packet so role/owner changes during a session stay accurate.
      const liveHandlers = typeof params.handlers === 'function' ? params.handlers() : params.handlers
      void processInboundNearFieldPayload(ev, liveHandlers)
    })
    return await androidBridge.nearby.start({
      inviteCode: params.inviteCode.trim().toUpperCase(),
      roomHash,
      deviceId: params.deviceId,
      username: params.username,
      mode: params.mode ?? 'auto',
      isLanHostConnected: Boolean(params.isLanHostConnected)
    })
  }

  async stop(): Promise<void> {
    this.unsubPayload?.()
    this.unsubPayload = null
    if (isAndroidShell()) {
      await androidBridge.nearby.stop().catch(() => {})
    }
  }

  async setLanConnected(connected: boolean, mode: NearFieldMode = 'auto'): Promise<void> {
    if (!isAndroidShell()) return
    await androidBridge.nearby.setMode(mode, connected).catch(() => {})
  }

  async acceptPeer(endpointId: string): Promise<void> {
    if (!isAndroidShell()) return
    await androidBridge.nearby.acceptPeer(endpointId)
  }

  async rejectPeer(endpointId: string): Promise<void> {
    if (!isAndroidShell()) return
    await androidBridge.nearby.rejectPeer(endpointId)
  }

  private async sendJsonPayload(
    payloadType: NearFieldPayloadType,
    prefix: string,
    jsonStr: string,
    endpointId?: string
  ): Promise<boolean> {
    if (!isAndroidShell()) return false
    const res = await androidBridge.nearby.sendBytes({
      endpointId,
      payloadType,
      packetId: this.nextPacketId(prefix),
      bytes: encodeUtf8ToBytes(jsonStr)
    })
    return Boolean(res?.sent)
  }

  sendSyncPackage(pkgJson: string, endpointId?: string): Promise<boolean> {
    return this.sendJsonPayload('sync_package', 'sp', pkgJson, endpointId)
  }

  sendCrdtDelta(deltaJson: string, endpointId?: string): Promise<boolean> {
    return this.sendJsonPayload('crdt_delta', 'cr', deltaJson, endpointId)
  }

  sendDirectMessage(msg: unknown, endpointId?: string): Promise<boolean> {
    return this.sendJsonPayload('direct_message', 'dm', JSON.stringify(msg), endpointId)
  }

  sendBatteryUpdate(update: unknown, endpointId?: string): Promise<boolean> {
    return this.sendJsonPayload('battery_update', 'bt', JSON.stringify(update), endpointId)
  }
}

export const androidNearField = new AndroidNearFieldController()
