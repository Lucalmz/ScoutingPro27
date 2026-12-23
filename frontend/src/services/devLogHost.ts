import { getNetworkInfo, uploadDevLogBatch } from '@/services/api'
import type { DevLogEntry, WebRtcDevLogBatch } from '@/types'

const MAX_TRACKED_PEERS = 64
const lastWrittenSeqByPeer = new Map<string, number>()

let cachedBackendDevLogAllowed: boolean | null = null
let pendingBackendProbe: Promise<boolean> | null = null

export async function isHostDevLogRuntimeAllowed(): Promise<boolean> {
  if (import.meta.env.VITE_DISABLE_HOST_DEV_LOG === 'true') {
    return false
  }
  if (cachedBackendDevLogAllowed !== null) {
    return cachedBackendDevLogAllowed
  }
  if (pendingBackendProbe) {
    return pendingBackendProbe
  }
  pendingBackendProbe = getNetworkInfo()
    .then((info) => {
      const allowed = Boolean(info && info.devLogEnabled === true)
      if (info !== null) {
        cachedBackendDevLogAllowed = allowed
      }
      return allowed
    })
    .catch(() => false)
    .finally(() => {
      pendingBackendProbe = null
    })
  return pendingBackendProbe
}

export async function notifyPeerDevLogEnabled(
  sendMessage: (msg: any, targetId?: string) => Promise<void>,
  peerId: string,
  inviteCode?: string,
  hostSessionId?: string
): Promise<boolean> {
  if (!peerId || import.meta.env.VITE_DISABLE_HOST_DEV_LOG === 'true') {
    return false
  }
  const allowed = await isHostDevLogRuntimeAllowed()
  if (!allowed) {
    return false
  }
  try {
    await sendMessage(
      {
        type: 'DEV_LOG_CONFIG',
        enabled: true,
        hostSessionId,
        leaseTtlMs: 15 * 60 * 1000,
        authCode: inviteCode
      },
      peerId
    )
    return true
  } catch {
    return false
  }
}

function trackWrittenPeerSeq(peerKey: string, seq: number): void {
  if (lastWrittenSeqByPeer.has(peerKey)) {
    lastWrittenSeqByPeer.delete(peerKey)
  }
  lastWrittenSeqByPeer.set(peerKey, seq)
  while (lastWrittenSeqByPeer.size > MAX_TRACKED_PEERS) {
    const oldestKey = lastWrittenSeqByPeer.keys().next().value
    if (oldestKey === undefined) break
    lastWrittenSeqByPeer.delete(oldestKey)
  }
}

function formatLogLine(entry: DevLogEntry): string {
  const ts = typeof entry.ts === 'string' && entry.ts ? entry.ts : new Date().toISOString()
  const level = typeof entry.level === 'string' && entry.level ? entry.level.toUpperCase() : 'INFO'
  const tagPart = entry.tag ? ` [${entry.tag}]` : ''
  const msg = typeof entry.msg === 'string' ? entry.msg : String(entry.msg ?? '')
  return `[${ts}] [${level}]${tagPart} ${msg}`
}

export async function handleHostDevLogBatch(
  sendMessage: (msg: any, targetId?: string) => Promise<void>,
  msg: WebRtcDevLogBatch,
  senderId: string | undefined,
  inviteCode: string | undefined
): Promise<void> {
  if (!senderId || import.meta.env.VITE_DISABLE_HOST_DEV_LOG === 'true') {
    return
  }

  const allowed = await isHostDevLogRuntimeAllowed()
  if (!allowed) {
    try {
      await sendMessage(
        {
          type: 'DEV_LOG_CONFIG',
          enabled: false,
          authCode: inviteCode
        },
        senderId
      )
    } catch {
      // Ignore
    }
    return
  }

  const entries = Array.isArray(msg.entries) ? msg.entries : []
  if (entries.length === 0 || !msg.batchId) {
    return
  }

  const peerKey = `${senderId}::${msg.deviceId || ''}`
  const lastSeq = lastWrittenSeqByPeer.get(peerKey) ?? 0
  const freshEntries = entries.filter(
    (e) => e && typeof e.seq === 'number' && Number.isFinite(e.seq) && e.seq > lastSeq
  )

  const maxSeqInBatch = entries.reduce(
    (max, e) => (typeof e?.seq === 'number' && Number.isFinite(e.seq) ? Math.max(max, e.seq) : max),
    lastSeq
  )

  if (freshEntries.length > 0) {
    const sourceParts = [msg.scoutName, msg.deviceId || senderId].filter(Boolean)
    const source = sourceParts.join('_') || 'mobile'
    const lines = freshEntries.map(formatLogLine)
    try {
      const res = await uploadDevLogBatch(source, lines)
      if (!res?.success) {
        return
      }
    } catch {
      return
    }
    trackWrittenPeerSeq(peerKey, maxSeqInBatch)
  }

  try {
    await sendMessage(
      {
        type: 'DEV_LOG_ACK',
        batchId: msg.batchId,
        ackedUpToSeq: maxSeqInBatch,
        success: true,
        authCode: inviteCode
      },
      senderId
    )
  } catch {
    // Ignore transient send error; client will retry idempotently
  }
}

export function clearDevLogHostState(): void {
  lastWrittenSeqByPeer.clear()
  cachedBackendDevLogAllowed = null
  pendingBackendProbe = null
}
