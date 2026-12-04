import { getActivePinia } from 'pinia'
import * as api from '@/services/api'
import * as isMobileMod from '@/composables/useIsMobile'
import * as identityStoreMod from '@/utils/identityStore'
import { registerBeforeLogoutHook, useUserStore } from '@/stores/user'
import { useInboxStore } from '@/stores/inbox'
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
import { scoutingPhotoChannelPlugin } from './photoChannelPlugin'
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
  'CRDT_SYNC_CHUNK'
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
      isMobileDevice: () => isMobileMod.isMobileDevice(),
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
        await api.syncRecords(records as any)
      }
    },
    webrtc: {
      blockedSignalingTypes: SCOUTING_BLOCKED_SIGNALING_TYPES,
      customMessageHandlers: [scoutingPhotoChannelPlugin]
    },
    crdt: {
      excludedDiffTables: [CRDT_TABLES.MEMBER_IDENTITIES]
    }
  }
}

export function installScoutingSyncRuntime(): void {
  setDiagnosticsEnabled(ENABLE_DIAGNOSTICS)
  setDiagnosticsAppName('ScoutingPro27')
  configureSyncNamespace(SCOUTING_NAMESPACE_CONFIG)
  configureSyncHostAdapters(createScoutingSyncHostAdapters())
}
