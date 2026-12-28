import { getActivePinia } from 'pinia'
import * as api from '@/services/api'
import * as identityStoreMod from '@/utils/identityStore'
import { registerBeforeLogoutHook, useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useInboxStore } from '@/stores/inbox'
import { flushAllCrdtToH2 } from 'prometheus-sync/crdt'
import {
  configureSyncHostAdapters,
  type PartialSyncHostAdapters,
  type SyncIdentityInfo
} from 'prometheus-sync/sync/adapters'
import {
  configureSyncNamespace,
  createSyncNamespaceConfig,
  type SyncNamespaceConfig
} from 'prometheus-sync/sync/namespaceConfig'
import { setDiagnosticsAppName, setDiagnosticsEnabled } from 'prometheus-sync/utils/logger'
import { ENABLE_DIAGNOSTICS } from '@/config/features'
import { isDevLogCaptureActive } from '@/services/devLogClient'
import { androidBridge, hasAndroidLocalHostDb, hasPairedLanHost, isAndroidShell } from '@/utils/androidBridge'
import { canActAsHost } from '@/services/photoStorage'
import { scoutingPhotoChannelPlugin } from './photoChannelPlugin'
import { scoutingDevLogChannelPlugin } from './devLogChannelPlugin'
import { CRDT_TABLES } from './crdtSchema'

export const SCOUTING_NAMESPACE_CONFIG: SyncNamespaceConfig = createSyncNamespaceConfig('scoutingpro27')

export const SCOUTING_BLOCKED_SIGNALING_TYPES: readonly string[] = [
  'SYNC_DATA',
  'DIRECT_MESSAGE',
  'REQUEST_SYNC',
  'ACK_SYNC',
  'TEAM_TAGS_UPDATE',
  'REQUEST_TAGS_SYNC',
  'TAGS_FULL_SYNC',
  'REQUEST_SCHEDULE_SYNC',
  'SCHEDULE_FULL_SYNC',
  'SCHEDULE_BATCH_SYNC',
  'ASSIGNMENT_UPDATE',
  'PIT_SCOUT_UPDATE',
  'PIT_SCOUT_FULL_SYNC',
  'PIT_SCOUT_BATCH_SYNC',
  'PIT_SCOUT_ACK',
  'REQUEST_PIT_SYNC',
  'OFFICIAL_ROSTER_SYNC',
  'CUSTOM_FIELDS_FULL_SYNC',
  'CUSTOM_FIELD_UPDATE',
  'REQUEST_CUSTOM_FIELDS_SYNC',
  'CRDT_SYNC_MSG',
  'CRDT_SYNC_CHUNK',
  'DEV_LOG_CONFIG',
  'DEV_LOG_BATCH',
  'DEV_LOG_ACK'
]

/**
 * 静默控制台日志的 DataChannel 消息类型：
 * 原因：DEV_LOG_BATCH 与 DEV_LOG_ACK 是手机端开发日志回传自身的停等协议帧；
 * 若每帧都在两端打印 Sending/Received 日志，手机端的 devLogClient 会把这 2 条日志再次入库并每 250ms
 * 触发新一轮上报，形成死循环。保留 DEV_LOG_CONFIG 打印便于排查启停状态。
 */
export const SCOUTING_SILENT_LOG_MESSAGE_TYPES: readonly string[] = [
  'DEV_LOG_BATCH',
  'DEV_LOG_ACK'
]

function readScoutingStorageIdentity(): SyncIdentityInfo | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      userId: typeof parsed.id === 'string' ? parsed.id : typeof parsed.userId === 'string' ? parsed.userId : undefined,
      username: typeof parsed.username === 'string' ? parsed.username : undefined,
      token: typeof parsed.token === 'string' ? parsed.token : undefined
    }
  } catch {
    return null
  }
}

export function createScoutingSyncHostAdapters(): PartialSyncHostAdapters {
  const getIdentity = (): SyncIdentityInfo | null => {
    if (getActivePinia()) {
      try {
        const userStore = useUserStore()
        if (userStore.user || userStore.username || userStore.userId) {
          return {
            userId: userStore.userId || userStore.user?.id || '',
            username: userStore.username || userStore.user?.username || '',
            token: userStore.user?.token
          }
        }
      } catch {}
    }
    return readScoutingStorageIdentity()
  }

  return {
    identity: {
      getIdentity,
      getAuthToken: () => getIdentity()?.token ?? readScoutingStorageIdentity()?.token ?? null,
      getHandshakeTicket: (roomCode, ecdhPublicKey) => api.createWebRtcTicket(roomCode, ecdhPublicKey),
      verifyTicket: (ticket, roomCode, ecdhPublicKey) => api.verifyWebRtcTicket(ticket, roomCode, ecdhPublicKey),
      verifyToken: (token) => api.verifyToken(token),
      authenticateCredentials: (username, password) => api.login({ username, password })
    },
    platform: {
      // Only Desktop (Java/H2) and Android Native Shell (Room SQLite WAL) may act as WebRTC Host / Standby / Takeover;
      // mobile browsers and cloud PWA remain strictly client-only.
      isMobileDevice: () => !canActAsHost(),
      isStaticCloudHost: () => api.isStaticCloudHost(),
      getNetworkInfo: () => api.getNetworkInfo(),
      registerBeforeLogoutHook: (hook) => registerBeforeLogoutHook(hook)
    },
    trust: {
      getOrCreateDeviceIdentity: () => identityStoreMod.getOrCreateDeviceIdentity(),
      evaluatePeerKeyTrust: (params) => identityStoreMod.evaluatePeerKeyTrust(params),
      savePeerTrustRecord: (record) => identityStoreMod.savePeerTrustRecord(record)
    },
    notifications: {
      onDirectMessageReceived: (msg) => {
        if (!getActivePinia()) return
        try {
          useInboxStore().addMessage({
            id: msg.messageId || msg.id,
            title: msg.title,
            body: msg.body,
            type: 'direct',
            senderId: msg.senderId,
            senderName: msg.senderName,
            targetId: msg.targetId,
            targetName: msg.targetName,
            deliveryStatus: 'DELIVERED'
          })
        } catch {}
      }
    },
    records: {
      persistSyncedRecords: async (records) => {
        if (!api.hasLocalHostStorage()) return
        await api.syncRecords(records as any)
      }
    },
    webrtc: {
      blockedSignalingTypes: SCOUTING_BLOCKED_SIGNALING_TYPES,
      customMessageHandlers: [scoutingPhotoChannelPlugin, scoutingDevLogChannelPlugin],
      silentLogMessageTypes: SCOUTING_SILENT_LOG_MESSAGE_TYPES,
      isInboundMessageAuthorized: ({ isHostMode, senderUserId, message }) => {
        if (!isHostMode) return true
        const msgType = typeof message.type === 'string' ? message.type : ''
        if (msgType === 'CUSTOM_FIELD_UPDATE' || msgType === 'ASSIGNMENT_UPDATE') {
          let hostId = ''
          if (getActivePinia()) {
            try {
              const eventStore = useEventStore()
              hostId = eventStore.currentEvent?.hostId || ''
              if (!hostId && eventStore.isHost) {
                hostId = useUserStore().userId || ''
              }
            } catch {}
          }
          // 为什么采用 fail-closed（未绑定 senderUserId 或无法确认 hostId 一律拒绝）：
          // 防止握手竞态或未绑定身份的 Peer 在 Host 上注入配置变更并被广播给全场其他设备。
          if (!senderUserId || !hostId || senderUserId !== hostId) return false
        }
        return true
      }
    },
    crdt: {
      excludedDiffTables: [CRDT_TABLES.MEMBER_IDENTITIES]
    },
    snapshot: {
      fetchSnapshot: isAndroidShell()
        ? async (eventId: string) => {
            const useLocalDb = hasAndroidLocalHostDb()
            if (!eventId || (!useLocalDb && !hasPairedLanHost())) return null
            const token = getIdentity()?.token ?? readScoutingStorageIdentity()?.token ?? null
            if (!token) return null
            const reqParams = {
              method: 'GET',
              path: `/api/events/${encodeURIComponent(eventId)}/crdt-state`,
              headers: { Authorization: `Bearer ${token}` }
            }
            const relayRes = useLocalDb
              ? await androidBridge.hostDb.request(reqParams)
              : await androidBridge.net.httpRequest(reqParams)
            const refreshed = relayRes.headers?.['x-refreshed-token']
            if (refreshed && typeof localStorage !== 'undefined') {
              try {
                const raw = localStorage.getItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser)
                if (raw) {
                  const parsed = JSON.parse(raw)
                  parsed.token = refreshed
                  localStorage.setItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser, JSON.stringify(parsed))
                }
              } catch {}
            }
            if (relayRes.status === 401 && typeof window !== 'undefined') {
              try {
                localStorage.removeItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser)
              } catch {}
              window.dispatchEvent(new Event('auth-unauthorized'))
            }
            if (relayRes.status < 200 || relayRes.status >= 300) {
              throw new Error(`CRDT GET /api/events/${eventId}/crdt-state failed (${relayRes.status})`)
            }
            return relayRes.body ? JSON.parse(relayRes.body) : null
          }
        : undefined,
      pushSnapshot: isAndroidShell()
        ? async (eventId: string, payload: any) => {
            const useLocalDb = hasAndroidLocalHostDb()
            if (!useLocalDb && !hasPairedLanHost()) {
              throw new Error('No paired LAN host for CRDT snapshot push')
            }
            const token = getIdentity()?.token ?? readScoutingStorageIdentity()?.token ?? null
            if (!token) {
              throw new Error('Missing auth token for CRDT state save')
            }
            const reqParams = {
              method: 'PUT',
              path: `/api/events/${encodeURIComponent(eventId)}/crdt-state`,
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
              },
              body: JSON.stringify(payload)
            }
            const relayRes = useLocalDb
              ? await androidBridge.hostDb.request(reqParams)
              : await androidBridge.net.httpRequest(reqParams)
            const refreshed = relayRes.headers?.['x-refreshed-token']
            if (refreshed && typeof localStorage !== 'undefined') {
              try {
                const raw = localStorage.getItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser)
                if (raw) {
                  const parsed = JSON.parse(raw)
                  parsed.token = refreshed
                  localStorage.setItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser, JSON.stringify(parsed))
                }
              } catch {}
            }
            if (relayRes.status === 401 && typeof window !== 'undefined') {
              try {
                localStorage.removeItem(SCOUTING_NAMESPACE_CONFIG.storageKeys.authUser)
              } catch {}
              window.dispatchEvent(new Event('auth-unauthorized'))
            }
            let parsed: any = null
            try {
              parsed = relayRes.body ? JSON.parse(relayRes.body) : null
            } catch {}
            if (relayRes.status === 409 && parsed) {
              return {
                saved: false,
                stale: true,
                error: parsed.error || 'stale_revision',
                eventId: parsed.eventId || eventId,
                hostEpoch: parsed.hostEpoch ?? payload.hostEpoch,
                snapshotRevision: parsed.snapshotRevision ?? payload.snapshotRevision
              }
            }
            if (relayRes.status < 200 || relayRes.status >= 300) {
              throw new Error(parsed?.error || `CRDT PUT /api/events/${eventId}/crdt-state failed (${relayRes.status})`)
            }
            return parsed ?? {
              saved: true,
              eventId,
              hostEpoch: payload.hostEpoch,
              snapshotRevision: payload.snapshotRevision
            }
          }
        : undefined
    }
  }
}

export {
  androidNearField,
  computeNearFieldRoomHash,
  processInboundNearFieldPayload
} from './androidNearField'

export function installScoutingSyncRuntime(): void {
  setDiagnosticsEnabled(ENABLE_DIAGNOSTICS || isDevLogCaptureActive())
  setDiagnosticsAppName('ScoutingPro27')
  configureSyncNamespace(SCOUTING_NAMESPACE_CONFIG)
  configureSyncHostAdapters(createScoutingSyncHostAdapters())
  if (typeof window !== 'undefined') {
    if (isAndroidShell()) {
      androidBridge.on<{ state?: string }>('system.lifecycle', (ev) => {
        if (ev?.state === 'paused' && hasAndroidLocalHostDb()) {
          void flushAllCrdtToH2({ keepalive: false }).catch(() => {})
        }
      })
    }
    // 为什么在 finally 中无条件打印 [SP27_SHUTDOWN_FLUSH_DONE]：
    // Java 端 JCEF windowClosing 通过 CountDownLatch 等待该标记后再销毁 H2/Javalin；
    // 即使某次刷盘请求抛错也必须释放闩锁，避免桌面端关闭时卡死。
    ;(window as any).__sp27FlushAndDisconnect = async () => {
      try {
        ;(window as any).__rtcDisconnect?.()
      } catch {}
      try {
        await flushAllCrdtToH2({ keepalive: false })
      } catch (err) {
        console.warn('[Shutdown] Failed to flush CRDT state to H2:', err)
      } finally {
        console.info('[SP27_SHUTDOWN_FLUSH_DONE]')
      }
    }
  }
}
