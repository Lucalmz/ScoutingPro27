import { getActivePinia } from 'pinia'
import { uploadPitPhoto, deletePitPhoto, isStaticCloudHost } from './api'
import {
  saveMobileCachedPhoto,
  getMobileCachedPhoto,
  getPendingMobilePhotos,
  markMobilePhotoSynced,
  deleteMobileCachedPhoto
} from './mobilePhotoCache'

import { isMobileDevice } from '@/composables/useIsMobile'
import { hasAndroidLocalHostDb, isAndroidShell } from '@/utils/androidBridge'

/**
 * 判定当前运行环境是否拥有桌面端本地 Java/H2 后端。
 * 注意：这仅表示桌面端 H2/磁盘服务存在性；Android 原生壳拥有独立 Room SQLite WAL 主机库。
 */
export function isDesktopHost(): boolean {
  if (typeof window === 'undefined') return true
  if (isAndroidShell() || isMobileDevice()) return false
  const host = window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
}

/**
 * 严格主机能力边界：仅允许桌面应用（Java/H2）与 Android 原生壳（Room SQLite WAL）作为 Host。
 * 手机浏览器与云端 PWA 严禁创建赛事、进入 Standby Host、接管 Host 或执行 Host-only 操作。
 */
export function canActAsHost(): boolean {
  return isDesktopHost() || isAndroidShell()
}

function isStaticCloudHostSafe(): boolean {
  return typeof isStaticCloudHost === 'function' && isStaticCloudHost()
}

async function isActiveAndroidHost(): Promise<boolean> {
  if (!isAndroidShell() || !getActivePinia()) return false
  try {
    const [{ useEventStore }, { useConnectionStore }] = await Promise.all([
      import('@/stores/events'),
      import('@/stores/connection')
    ])
    const eventStore = useEventStore()
    const connStore = useConnectionStore()
    return Boolean(eventStore.isHost && !connStore.isStandbyHost)
  } catch {
    return false
  }
}

/**
 * 通过 WebRTC DataChannel 分片发送照片（每片 24KB，规避 64KB 硬限制与通道拥塞）
 */
export async function uploadPhotoViaWebRtcChunks(
  eventId: string,
  key: string,
  dataUrl: string
): Promise<boolean> {
  try {
    const { useConnectionStore } = await import('@/stores/connection')
    const connStore = useConnectionStore()
    if (connStore.status !== 'connected' || !connStore.rtcService) {
      return false
    }

    const CHUNK_SIZE = 24 * 1024
    const totalChunks = Math.max(1, Math.ceil(dataUrl.length / CHUNK_SIZE))
    const transferId = `photo_${key}_${Date.now()}`

    for (let i = 0; i < totalChunks; i++) {
      const chunkData = dataUrl.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
      await connStore.rtcService.sendMessage({
        type: 'PIT_PHOTO_CHUNK',
        transferId,
        eventId,
        key,
        chunkIndex: i,
        totalChunks,
        chunkData
      })
    }
    return true
  } catch (err) {
    console.warn('[photoStorage] WebRTC chunk upload failed:', err)
    return false
  }
}

function isHttpNetworkOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; message?: string; status?: number }
  if (typeof e.status === 'number' && e.status >= 400 && e.status < 500) {
    return false
  }
  if (e.name === 'LocalApiTimeoutError' || e.name === 'AbortError') return true
  const msg = String(e.message || '').toLowerCase()
  return (
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('static cloud host') ||
    msg.includes('offline')
  )
}

async function uploadPhotoViaRtcOrHttp(
  eventId: string,
  key: string,
  dataUrl: string,
  skipLanHttp: boolean
): Promise<{ ok: boolean; httpUnreachable: boolean }> {
  if (skipLanHttp) {
    const sent = await uploadPhotoViaWebRtcChunks(eventId, key, dataUrl)
    return { ok: sent, httpUnreachable: true }
  }
  try {
    await uploadPitPhoto(eventId, key, dataUrl)
    await markMobilePhotoSynced(key)
    return { ok: true, httpUnreachable: false }
  } catch (httpErr) {
    // HTTP API 失败（如 502 Bad Gateway 或蜂窝网络拦截），无缝回退 WebRTC DataChannel 直传
    const unreachable = isHttpNetworkOrTimeoutError(httpErr)
    const sent = await uploadPhotoViaWebRtcChunks(eventId, key, dataUrl)
    return { ok: sent, httpUnreachable: unreachable }
  }
}

/**
 * 保存展位照片
 * 电脑端：100% 物理绝缘 IndexedDB，直接通过已鉴权 API 上传至电脑磁盘；
 * 手机端：存入手机专属 IndexedDB 暂存队列，若在线则即刻静默回传。
 */
export async function savePhoto(key: string, dataUrl: string, eventId: string): Promise<string> {
  if (isDesktopHost()) {
    // 电脑端：直接调用 Java 后端落盘，绝对 0% IndexedDB
    try {
      await uploadPitPhoto(eventId, key, dataUrl)
    } catch (err) {
      console.error('[photoStorage PC] Direct photo disk upload failed:', err)
      throw err
    }
    return key
  }

  // Android 原生壳活跃 Host：优先走原生 filesDir/pit_photos/ + Room 索引；无桥接的单测环境回退 IndexedDB
  if (await isActiveAndroidHost()) {
    if (hasAndroidLocalHostDb()) {
      await uploadPitPhoto(eventId, key, dataUrl)
      return key
    }
    if (isStaticCloudHostSafe()) {
      await saveMobileCachedPhoto(key, dataUrl, eventId, 'SYNCED')
      return key
    }
  }

  // 手机端：写入专属离线安全缓冲区
  await saveMobileCachedPhoto(key, dataUrl, eventId, 'PENDING')

  // 若当前连网，即刻触发静默后台上传（失败时回退 WebRTC 分片）
  if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
    uploadPitPhoto(eventId, key, dataUrl)
      .then(() => markMobilePhotoSynced(key))
      .catch(async (err) => {
        console.warn('[photoStorage Mobile] HTTP upload deferred, trying WebRTC fallback:', err)
        await uploadPhotoViaWebRtcChunks(eventId, key, dataUrl)
      })
  }

  return key
}

/**
 * 获取展位照片预览 URL
 * 电脑端：直接返回 HTTP 流式读取地址 /api/events/{eventId}/pit/photos/{key}；
 * 手机端：优先返回本地 IndexedDB 中的数据，不存在则回退请求电脑后端。
 */
export async function getPhotoUrl(key: string, eventId: string): Promise<string | null> {
  if (isDesktopHost()) {
    // 电脑端：原生 HTTP 流式加载，享用 Java 静态服务与浏览器磁盘强缓存
    return `/api/events/${encodeURIComponent(eventId)}/pit/photos/${encodeURIComponent(key)}`
  }

  // 手机端：优先读取本地离线缓存
  const cached = await getMobileCachedPhoto(key)
  if (cached) {
    return cached
  }

  // 本地无缓存时（如查看其他人上传的照片），从电脑端 HTTP 拉取
  return `/api/events/${encodeURIComponent(eventId)}/pit/photos/${encodeURIComponent(key)}`
}

/**
 * 删除展位照片
 */
export async function deletePhoto(key: string, eventId: string): Promise<void> {
  if (!isDesktopHost()) {
    await deleteMobileCachedPhoto(key)
    if (isStaticCloudHostSafe() && !hasAndroidLocalHostDb()) {
      return
    }
  }
  try {
    await deletePitPhoto(eventId, key)
  } catch (err) {
    console.warn('[photoStorage] Server photo deletion deferred or failed:', err)
  }
}

let isFlushingPhotos = false

/**
 * 手机端离线待上传照片批量回传 (Flush Queue)
 */
export async function flushOfflinePhotos(eventId: string): Promise<number> {
  if (isDesktopHost()) return 0
  if (isStaticCloudHostSafe() && !hasAndroidLocalHostDb() && (await isActiveAndroidHost())) return 0
  if (isFlushingPhotos) {
    console.log('[photoStorage] Photo flush already in progress, skipping concurrent run')
    return 0
  }
  isFlushingPhotos = true
  try {
    const pending = await getPendingMobilePhotos(eventId)
    if (!pending || pending.length === 0) return 0

    console.log(`[photoStorage] Flushing ${pending.length} offline photos for event ${eventId}...`)
    let successCount = 0
    // 为什么首错后或仅走 MQTT 中继时直接跳过局域网 HTTP：
    // 手机走蜂窝网络通过 TURN/MQTT 协同但连不上电脑局域网 IP 时，若逐张重试 HTTP 会造成 N × 8s 串行超时卡顿；
    // 熔断后立即切入 WebRTC 分片回传通道。
    let skipLanHttp = false
    try {
      const { useConnectionStore } = await import('@/stores/connection')
      const rtc = useConnectionStore().rtcService as { isUsingMqttFallbackOnly?: () => boolean } | null
      if (rtc?.isUsingMqttFallbackOnly?.() === true) {
        skipLanHttp = true
      }
    } catch {}

    for (const item of pending) {
      const res = await uploadPhotoViaRtcOrHttp(item.eventId, item.key, item.dataUrl, skipLanHttp)
      if (res.httpUnreachable) {
        skipLanHttp = true
      }
      if (res.ok) {
        successCount++
      }
    }

    return successCount
  } finally {
    isFlushingPhotos = false
  }
}

// 手机端自动注册网络恢复事件监听器
if (typeof window !== 'undefined' && !isDesktopHost()) {
  window.addEventListener('online', () => {
    // 提取当前 URL 或路由中的 eventId 执行自动回传
    const hash = window.location.hash || ''
    const match = hash.match(/\/event\/([^\/?#]+)/)
    if (match && match[1]) {
      flushOfflinePhotos(match[1]).catch(console.error)
    }
  })
}
