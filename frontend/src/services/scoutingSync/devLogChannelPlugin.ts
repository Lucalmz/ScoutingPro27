import type { WebRtcCustomHandlerContext, WebRtcCustomMessageHandler } from 'prometheus-sync/sync/adapters'
import { handleDevLogAckFromHost, handleDevLogConfigFromHost } from '@/services/devLogClient'
import { useConnectionStore } from '@/stores/connection'
import { getOrCreateDeviceIdentity } from '@/utils/identityStore'

const DEV_LOG_MESSAGE_TYPES = new Set([
  'DEV_LOG_CONFIG',
  'DEV_LOG_BATCH',
  'DEV_LOG_ACK'
])

export function isChannelDevLogMessageType(type: string | undefined): boolean {
  return Boolean(type && DEV_LOG_MESSAGE_TYPES.has(type))
}

export async function handleChannelDevLogMessage(
  ctx: WebRtcCustomHandlerContext,
  msg: any,
  senderId?: string
): Promise<boolean> {
  if (!isChannelDevLogMessageType(msg?.type)) {
    return false
  }

  const isHostMode = ctx.isHostMode()
  const inviteCode = ctx.currentInviteCode()

  if (msg.type === 'DEV_LOG_CONFIG') {
    if (!isHostMode) {
      let deviceId: string | undefined
      try {
        deviceId = (await getOrCreateDeviceIdentity())?.deviceId
      } catch {
        deviceId = undefined
      }
      await handleDevLogConfigFromHost(msg, {
        sendMessage: (payload) => ctx.sendMessage(payload),
        getStatus: () => useConnectionStore().status,
        inviteCode,
        deviceId
      })
    }
    return true
  }

  if (msg.type === 'DEV_LOG_ACK') {
    if (!isHostMode) {
      await handleDevLogAckFromHost(msg)
    }
    return true
  }

  if (msg.type === 'DEV_LOG_BATCH') {
    if (isHostMode && import.meta.env.VITE_DISABLE_HOST_DEV_LOG !== 'true') {
      const { handleHostDevLogBatch } = await import('@/services/devLogHost')
      await handleHostDevLogBatch(ctx.sendMessage, msg, senderId, inviteCode)
    }
    return true
  }

  return false
}

export const scoutingDevLogChannelPlugin: WebRtcCustomMessageHandler = {
  id: 'scouting-dev-log',
  canHandle: isChannelDevLogMessageType,
  handle: handleChannelDevLogMessage,
  clearState: () => {
    if (import.meta.env.VITE_DISABLE_HOST_DEV_LOG !== 'true') {
      void import('@/services/devLogHost').then((m) => m.clearDevLogHostState())
    }
  }
}
