import * as api from '@/services/api'
import * as mobilePhotoCache from '@/services/mobilePhotoCache'
import { isDesktopHost } from '@/services/photoStorage'
import { hasAndroidLocalHostDb, isAndroidShell } from '@/utils/androidBridge'
import type { WebRtcCustomHandlerContext, WebRtcCustomMessageHandler } from 'prometheus-sync/sync/adapters'

async function persistHostReceivedPhoto(eventId: string, key: string, dataUrl: string): Promise<void> {
  const hasDesktopDb =
    isDesktopHost() && !(typeof api.isStaticCloudHost === 'function' && api.isStaticCloudHost())
  if (hasDesktopDb || hasAndroidLocalHostDb()) {
    await api.uploadPitPhoto(eventId, key, dataUrl)
    return
  }
  if (isAndroidShell()) {
    await mobilePhotoCache.saveMobileCachedPhoto(key, dataUrl, eventId, 'SYNCED')
    return
  }
  throw new Error('Non-host client cannot persist incoming pit photo')
}

interface PhotoChunkBuffer {
  transferId: string
  eventId: string
  key: string
  totalChunks: number
  chunks: string[]
  receivedCount: number
  updatedAt: number
}

const photoChunkBuffers = new Map<string, PhotoChunkBuffer>()
const MAX_PHOTO_CHUNK_TRANSFERS = 64

export function clearPhotoChunkBuffers(): void {
  photoChunkBuffers.clear()
}

// 为什么 Host 端用当前权威 eventId 覆盖入站照片 eventId：
// 离线端在迁入完成前可能仍携带 ext_<CODE> 占位符；统一绑定到 Host 当前权威赛事 ID 可防止照片跨赛事串目录落盘。
function resolveAuthoritativePhotoEventId(ctx: WebRtcCustomHandlerContext, incomingEventId: string): string {
  const hostAuthEventId = ctx.getCurrentEventId?.()?.trim()
  return hostAuthEventId || incomingEventId
}

function evictOverflowPhotoChunkBuffers(): void {
  while (photoChunkBuffers.size >= MAX_PHOTO_CHUNK_TRANSFERS) {
    let oldestId: string | null = null
    let oldestAt = Infinity
    for (const [id, buf] of photoChunkBuffers.entries()) {
      if (buf.updatedAt < oldestAt) {
        oldestAt = buf.updatedAt
        oldestId = id
      }
    }
    if (!oldestId) break
    photoChunkBuffers.delete(oldestId)
  }
}

const PHOTO_MESSAGE_TYPES = new Set([
  'PIT_PHOTO_UPLOAD',
  'PIT_PHOTO_CHUNK',
  'PIT_PHOTO_ACK'
])

export function isChannelPhotoMessageType(type: string | undefined): boolean {
  return Boolean(type && PHOTO_MESSAGE_TYPES.has(type))
}

/**
 * 处理 PIT_PHOTO_UPLOAD、PIT_PHOTO_CHUNK 与 PIT_PHOTO_ACK 照片分片组装与持久化消息
 * @returns true 表示该消息属于照片传输协议并已处理完毕
 */
export async function handleChannelPhotoMessage(
  ctx: WebRtcCustomHandlerContext,
  msg: any,
  senderId?: string
): Promise<boolean> {
  const isHostMode = ctx.isHostMode()
  const currentInviteCode = ctx.currentInviteCode()

  switch (msg.type) {
    case 'PIT_PHOTO_UPLOAD': {
      if (isHostMode && msg.eventId && msg.key && msg.dataUrl) {
        const effectiveEventId = resolveAuthoritativePhotoEventId(ctx, msg.eventId)
        try {
          await persistHostReceivedPhoto(effectiveEventId, msg.key, msg.dataUrl)
          console.log(`[WebRTC Host] Successfully saved pit photo ${msg.key} for event ${effectiveEventId}`)
          await ctx.sendMessage(
            {
              type: 'PIT_PHOTO_ACK',
              eventId: effectiveEventId,
              key: msg.key,
              success: true,
              authCode: currentInviteCode
            },
            senderId
          )
        } catch (err) {
          console.error(`[WebRTC Host] Failed to save pit photo ${msg.key}:`, err)
          await ctx.sendMessage(
            {
              type: 'PIT_PHOTO_ACK',
              eventId: effectiveEventId,
              key: msg.key,
              success: false,
              authCode: currentInviteCode
            },
            senderId
          )
        }
      }
      return true
    }

    case 'PIT_PHOTO_CHUNK': {
      if (!isHostMode) return true
      const { transferId, eventId, key, chunkIndex, totalChunks, chunkData } = msg
      if (
        !transferId ||
        !eventId ||
        !key ||
        typeof chunkIndex !== 'number' ||
        typeof totalChunks !== 'number' ||
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        totalChunks <= 0 ||
        totalChunks > 500 ||
        chunkIndex < 0 ||
        chunkIndex >= totalChunks ||
        typeof chunkData !== 'string'
      ) {
        return true
      }

      const effectiveEventId = resolveAuthoritativePhotoEventId(ctx, eventId)
      // 为什么分片缓冲键包含 senderId::transferId：防止不同手机端并发生成相同 transferId 时互相污染分片，
      // 配合 64 槽位上限避免多端同时传图时提前淘汰未完成任务。
      const bufferKey = `${senderId || 'peer'}::${transferId}`

      // 清理超过 5 分钟未完成的过期分片缓冲
      const now = Date.now()
      for (const [tId, buf] of photoChunkBuffers.entries()) {
        if (now - buf.updatedAt > 300000) {
          photoChunkBuffers.delete(tId)
        }
      }

      let buffer = photoChunkBuffers.get(bufferKey)
      if (!buffer) {
        evictOverflowPhotoChunkBuffers()
        buffer = {
          transferId,
          eventId: effectiveEventId,
          key,
          totalChunks,
          chunks: new Array(totalChunks),
          receivedCount: 0,
          updatedAt: now
        }
        photoChunkBuffers.set(bufferKey, buffer)
      } else if (
        buffer.totalChunks !== totalChunks ||
        buffer.key !== key ||
        buffer.eventId !== effectiveEventId ||
        chunkIndex >= buffer.totalChunks
      ) {
        console.warn(
          `[WebRTC Host] Dropped mismatched PIT_PHOTO_CHUNK for transfer ${bufferKey} (expected total=${buffer.totalChunks}, key=${buffer.key}, event=${buffer.eventId})`
        )
        return true
      }

      if (buffer.chunks[chunkIndex] === undefined) {
        buffer.chunks[chunkIndex] = chunkData
        buffer.receivedCount++
        buffer.updatedAt = now
      }

      if (buffer.receivedCount === buffer.totalChunks) {
        photoChunkBuffers.delete(bufferKey)
        const assembledDataUrl = buffer.chunks.join('')
        try {
          await persistHostReceivedPhoto(buffer.eventId, buffer.key, assembledDataUrl)
          console.log(`[WebRTC Host] Successfully assembled and saved pit photo ${buffer.key} (${buffer.totalChunks} chunks)`)
          await ctx.sendMessage(
            {
              type: 'PIT_PHOTO_ACK',
              eventId: buffer.eventId,
              key: buffer.key,
              success: true,
              authCode: currentInviteCode
            },
            senderId
          )
        } catch (err) {
          console.error(`[WebRTC Host] Failed to save assembled pit photo ${buffer.key}:`, err)
          await ctx.sendMessage(
            {
              type: 'PIT_PHOTO_ACK',
              eventId: buffer.eventId,
              key: buffer.key,
              success: false,
              authCode: currentInviteCode
            },
            senderId
          )
        }
      }
      return true
    }

    case 'PIT_PHOTO_ACK': {
      if (!isHostMode && msg.key && msg.success) {
        try {
          await mobilePhotoCache.markMobilePhotoSynced(msg.key)
          console.log(`[WebRTC Client] Pit photo ${msg.key} acknowledged and marked synced`)
        } catch (err) {
          console.warn('[WebRTC Client] Failed to mark photo synced upon ACK:', err)
        }
      }
      return true
    }

    default:
      return false
  }
}

export const scoutingPhotoChannelPlugin: WebRtcCustomMessageHandler = {
  id: 'scouting-pit-photo',
  canHandle: isChannelPhotoMessageType,
  handle: handleChannelPhotoMessage,
  clearState: clearPhotoChunkBuffers
}
