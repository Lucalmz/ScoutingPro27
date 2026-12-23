import { clearDiagnosticLogs, setDiagnosticsEnabled } from 'prometheus-sync/utils/logger'
import { isMobileDevice } from '@/composables/useIsMobile'
import { isDesktopHost } from '@/services/photoStorage'
import { isStaticCloudHost, uploadDevLogBatch } from '@/services/api'
import { useUserStore } from '@/stores/user'
import { getActivePinia } from 'pinia'
import type { ConnectionStatus, DevLogEntry, WebRtcDevLogAck, WebRtcDevLogBatch, WebRtcDevLogConfig } from '@/types'

export const DEV_LOG_LEASE_KEY = 'sp27_dev_log_lease'
export const DEV_LOG_DB_NAME = 'ScoutingPro_DevLogs'
export const DEV_LOG_STORE_NAME = 'log_entries'
export const DEFAULT_LEASE_TTL_MS = 15 * 60 * 1000
export const MAX_LEASE_TTL_MS = 60 * 60 * 1000
export const NON_DEV_HOST_REVOKE_MS = 8_000
export const BOOT_SEQ_STRIDE = 1_000_000
export const MAX_STORED_LOG_ENTRIES = 1_500
export const MAX_BATCH_ENTRIES = 20
export const MAX_BATCH_BYTES = 4_096
export const INITIAL_UPLOAD_DELAY_MS = 1_500
export const NEXT_BATCH_DELAY_MS = 250
export const RETRY_UPLOAD_DELAY_MS = 2_500
export const ACK_TIMEOUT_MS = 10_000

export interface DevLogLease {
  inviteCode: string
  hostSessionId?: string
  expiresAt: number
  bootCount?: number
}

type ConsoleLevel = 'log' | 'info' | 'warn' | 'error'

interface SendContext {
  sendMessage: (msg: WebRtcDevLogBatch) => Promise<void>
  getStatus: () => ConnectionStatus
  inviteCode: string
  deviceId?: string
  scoutName?: string
}

const textEncoder = new TextEncoder()

let captureActive = false
let isCapturingInternally = false
let origConsole: Partial<Record<ConsoleLevel, (...args: unknown[]) => void>> | null = null
let errorListener: ((ev: ErrorEvent) => void) | null = null
let rejectionListener: ((ev: PromiseRejectionEvent) => void) | null = null
let visibilityListener: (() => void) | null = null
let onlineListener: (() => void) | null = null
let offlineListener: (() => void) | null = null

let nextSeq = 1
let pendingWriteBuffer: DevLogEntry[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let uploadTimer: ReturnType<typeof setTimeout> | null = null
let nonDevRevokeTimer: ReturnType<typeof setTimeout> | null = null
let ackTimeoutTimer: ReturnType<typeof setTimeout> | null = null

let dbPromise: Promise<IDBDatabase | null> | null = null
let cachedIdbFactory: IDBFactory | undefined
const memoryStore: DevLogEntry[] = []

let activeSendContext: SendContext | null = null
let authorizedInCurrentSession = false
let inFlightBatch: { batchId: string; maxSeq: number } | null = null

function isEligibleClientRuntime(): boolean {
  if (typeof window === 'undefined') return false
  return !isDesktopHost() || isMobileDevice()
}

export function readDevLogLease(): DevLogLease | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(DEV_LOG_LEASE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DevLogLease>
    if (
      !parsed ||
      typeof parsed.inviteCode !== 'string' ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= Date.now()
    ) {
      localStorage.removeItem(DEV_LOG_LEASE_KEY)
      return null
    }
    return {
      inviteCode: parsed.inviteCode.trim().toUpperCase(),
      hostSessionId: typeof parsed.hostSessionId === 'string' ? parsed.hostSessionId : undefined,
      expiresAt: parsed.expiresAt,
      bootCount:
        typeof parsed.bootCount === 'number' && Number.isFinite(parsed.bootCount) && parsed.bootCount >= 1
          ? Math.floor(parsed.bootCount)
          : undefined
    }
  } catch {
    return null
  }
}

function writeDevLogLease(lease: DevLogLease): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(DEV_LOG_LEASE_KEY, JSON.stringify(lease))
  } catch {
    // Ignore storage quota / sandbox error
  }
}

function clearDevLogLease(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(DEV_LOG_LEASE_KEY)
  } catch {
    // Ignore
  }
}

function safeSerializeArg(arg: unknown): string {
  if (typeof arg === 'string') return arg
  if (typeof arg === 'number' || typeof arg === 'boolean' || arg === null || arg === undefined) {
    return String(arg)
  }
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}${arg.stack ? ` | ${arg.stack.split('\n').slice(0, 3).join(' ')}` : ''}`
  }
  try {
    const seen = new WeakSet<object>()
    return JSON.stringify(arg, (_k, val) => {
      if (typeof val === 'function') return '[Function]'
      if (typeof val === 'object' && val !== null) {
        if (seen.has(val)) return '[Circular]'
        seen.add(val)
      }
      return val
    })
  } catch {
    return String(arg)
  }
}

export function formatConsoleArgs(args: unknown[]): { tag?: string; msg: string } {
  if (args.length === 0) return { msg: '' }
  let consumedStyleArgs = 0
  let firstText = safeSerializeArg(args[0])

  if (typeof args[0] === 'string' && args[0].includes('%c')) {
    const matches = args[0].match(/%c/g)
    consumedStyleArgs = matches ? matches.length : 0
    firstText = args[0].replace(/%c/g, '').trim()
  }

  const parts: string[] = []
  if (firstText) parts.push(firstText)
  for (let i = 1 + consumedStyleArgs; i < args.length; i++) {
    const text = safeSerializeArg(args[i]).trim()
    if (text) parts.push(text)
  }

  let combined = parts.join(' ').replace(/\s+/g, ' ').trim()
  let tag: string | undefined
  const tagMatch = combined.match(/^(?:\[\d{2}:\d{2}:\d{2}(?:\.\d{3})?\]\s*)?\[([^\]]{1,40})\]\s*(.*)$/)
  if (tagMatch) {
    tag = tagMatch[1]
    combined = tagMatch[2] || combined
  }
  if (combined.length > 1200) {
    combined = combined.slice(0, 1200) + '...(truncated)'
  }
  return { tag, msg: combined }
}

function openDevLogDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    dbPromise = null
    cachedIdbFactory = undefined
    return Promise.resolve(null)
  }
  if (cachedIdbFactory !== indexedDB) {
    dbPromise = null
    cachedIdbFactory = indexedDB
  }
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DEV_LOG_DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(DEV_LOG_STORE_NAME)) {
          db.createObjectStore(DEV_LOG_STORE_NAME, { keyPath: 'seq' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onclose = () => {
          dbPromise = null
        }
        db.onversionchange = () => {
          try { db.close() } catch {}
          dbPromise = null
        }
        try {
          const tx = db.transaction(DEV_LOG_STORE_NAME, 'readonly')
          const cursorReq = tx.objectStore(DEV_LOG_STORE_NAME).openCursor(null, 'prev')
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (cursor && typeof cursor.value?.seq === 'number') {
              nextSeq = Math.max(nextSeq, cursor.value.seq + 1)
            }
            resolve(db)
          }
          cursorReq.onerror = () => resolve(db)
        } catch {
          resolve(db)
        }
      }
      req.onerror = () => {
        dbPromise = null
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })
  return dbPromise
}

async function flushPendingToStorage(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  if (pendingWriteBuffer.length === 0) return
  const batch = pendingWriteBuffer.splice(0, pendingWriteBuffer.length)

  for (const item of batch) {
    memoryStore.push(item)
  }
  if (memoryStore.length > MAX_STORED_LOG_ENTRIES) {
    memoryStore.splice(0, memoryStore.length - MAX_STORED_LOG_ENTRIES)
  }

  const db = await openDevLogDb()
  if (!db) return

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DEV_LOG_STORE_NAME, 'readwrite')
      const store = tx.objectStore(DEV_LOG_STORE_NAME)
      for (const item of batch) {
        store.put(item)
      }
      const countReq = store.count()
      countReq.onsuccess = () => {
        const total = countReq.result
        if (total > MAX_STORED_LOG_ENTRIES + 100) {
          let toDelete = total - MAX_STORED_LOG_ENTRIES
          const curReq = store.openCursor()
          curReq.onsuccess = () => {
            const cursor = curReq.result
            if (cursor && toDelete > 0) {
              cursor.delete()
              toDelete--
              cursor.continue()
            }
          }
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function readOldestStoredEntries(limit: number): Promise<DevLogEntry[]> {
  await flushPendingToStorage()
  const db = await openDevLogDb()
  if (!db) {
    return memoryStore.slice(0, limit)
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DEV_LOG_STORE_NAME, 'readonly')
      const store = tx.objectStore(DEV_LOG_STORE_NAME)
      const results: DevLogEntry[] = []
      const req = store.openCursor()
      req.onsuccess = () => {
        const cursor = req.result
        if (cursor && results.length < limit) {
          results.push(cursor.value as DevLogEntry)
          cursor.continue()
        } else {
          resolve(results)
        }
      }
      req.onerror = () => resolve(memoryStore.slice(0, limit))
    } catch {
      resolve(memoryStore.slice(0, limit))
    }
  })
}

async function deleteEntriesUpToSeq(maxSeq: number): Promise<void> {
  while (memoryStore.length > 0 && memoryStore[0]!.seq <= maxSeq) {
    memoryStore.shift()
  }
  pendingWriteBuffer = pendingWriteBuffer.filter((e) => e.seq > maxSeq)

  const db = await openDevLogDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DEV_LOG_STORE_NAME, 'readwrite')
      const store = tx.objectStore(DEV_LOG_STORE_NAME)
      store.delete(IDBKeyRange.upperBound(maxSeq))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function clearAllStoredEntries(): Promise<void> {
  pendingWriteBuffer = []
  memoryStore.length = 0
  const db = await openDevLogDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DEV_LOG_STORE_NAME, 'readwrite')
      tx.objectStore(DEV_LOG_STORE_NAME).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/**
 * 纵深防御过滤：识别 DevLog 自身传输链路产生的控制台噪音（Sending/Received DEV_LOG_BATCH/ACK 或 /system/log-batch）。
 * 原因：除在 prometheus-sync 适配器层静默 DEV_LOG_BATCH/ACK 收发日志外，客户端采集器也必须自过滤自身传输日志，
 * 防止未初始化适配器或外部调试语句引发“采集→上传→打印→再采集”的 250ms 正反馈死循环。
 */
function isSelfDevLogTransportNoise(formatted: { tag?: string; msg: string }): boolean {
  const combined = formatted.tag ? `[${formatted.tag}] ${formatted.msg}` : formatted.msg
  if (/\bDEV_LOG_(?:BATCH|ACK)\b/.test(combined) && /\b(?:Sending|Received|Buffering)\b/i.test(combined)) {
    return true
  }
  if (combined.includes('/system/log-batch')) {
    return true
  }
  return false
}

function enqueueCapturedEntry(level: ConsoleLevel, tag: string | undefined, msg: string): void {
  if (!captureActive || !msg) return
  const entry: DevLogEntry = {
    seq: nextSeq++,
    ts: new Date().toISOString(),
    level,
    ...(tag ? { tag } : {}),
    msg
  }
  pendingWriteBuffer.push(entry)
  if (pendingWriteBuffer.length >= 25) {
    void flushPendingToStorage()
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      void flushPendingToStorage()
    }, 1_200)
  }
}

function startCapture(): void {
  if (captureActive) return
  captureActive = true
  setDiagnosticsEnabled(true)

  const levels: ConsoleLevel[] = ['log', 'info', 'warn', 'error']
  origConsole = {}
  for (const lvl of levels) {
    const original = console[lvl].bind(console)
    origConsole[lvl] = original
    console[lvl] = (...args: unknown[]) => {
      original(...args)
      if (isCapturingInternally || !captureActive) return
      isCapturingInternally = true
      try {
        const formatted = formatConsoleArgs(args)
        if (!isSelfDevLogTransportNoise(formatted)) {
          enqueueCapturedEntry(lvl, formatted.tag, formatted.msg)
        }
      } finally {
        isCapturingInternally = false
      }
    }
  }

  if (typeof window !== 'undefined') {
    errorListener = (ev: ErrorEvent) => {
      enqueueCapturedEntry('error', 'WindowError', `${ev.message} (${ev.filename}:${ev.lineno})`)
    }
    rejectionListener = (ev: PromiseRejectionEvent) => {
      enqueueCapturedEntry('error', 'UnhandledRejection', safeSerializeArg(ev.reason))
    }
    onlineListener = () => {
      enqueueCapturedEntry('info', 'NetEvent', 'window online')
    }
    offlineListener = () => {
      enqueueCapturedEntry('warn', 'NetEvent', 'window offline')
    }
    window.addEventListener('error', errorListener)
    window.addEventListener('unhandledrejection', rejectionListener)
    window.addEventListener('online', onlineListener)
    window.addEventListener('offline', offlineListener)
  }

  if (typeof document !== 'undefined') {
    visibilityListener = () => {
      enqueueCapturedEntry('info', 'Visibility', `state=${document.visibilityState}`)
      if (document.visibilityState === 'hidden') {
        void flushPendingToStorage()
      }
    }
    document.addEventListener('visibilitychange', visibilityListener)
  }
}

function stopCapture(): void {
  if (!captureActive) return
  captureActive = false
  setDiagnosticsEnabled(false)
  clearDiagnosticLogs()

  if (origConsole) {
    for (const lvl of Object.keys(origConsole) as ConsoleLevel[]) {
      const fn = origConsole[lvl]
      if (fn) {
        console[lvl] = fn as (...args: unknown[]) => void
      }
    }
    origConsole = null
  }

  if (typeof window !== 'undefined') {
    if (errorListener) window.removeEventListener('error', errorListener)
    if (rejectionListener) window.removeEventListener('unhandledrejection', rejectionListener)
    if (onlineListener) window.removeEventListener('online', onlineListener)
    if (offlineListener) window.removeEventListener('offline', offlineListener)
  }
  if (typeof document !== 'undefined' && visibilityListener) {
    document.removeEventListener('visibilitychange', visibilityListener)
  }
  errorListener = null
  rejectionListener = null
  visibilityListener = null
  onlineListener = null
  offlineListener = null

  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
}

function clearTimers(): void {
  if (uploadTimer) {
    clearTimeout(uploadTimer)
    uploadTimer = null
  }
  if (nonDevRevokeTimer) {
    clearTimeout(nonDevRevokeTimer)
    nonDevRevokeTimer = null
  }
  if (ackTimeoutTimer) {
    clearTimeout(ackTimeoutTimer)
    ackTimeoutTimer = null
  }
}

function buildBoundedBatch(candidates: DevLogEntry[], sendMeta: SendContext): DevLogEntry[] {
  const chosen: DevLogEntry[] = []
  for (const item of candidates) {
    chosen.push(item)
    const testMsg: WebRtcDevLogBatch = {
      type: 'DEV_LOG_BATCH',
      batchId: 'b_probe',
      deviceId: sendMeta.deviceId,
      scoutName: sendMeta.scoutName,
      entries: chosen,
      authCode: sendMeta.inviteCode
    }
    if (textEncoder.encode(JSON.stringify(testMsg)).byteLength > MAX_BATCH_BYTES) {
      if (chosen.length > 1) {
        chosen.pop()
      }
      break
    }
  }
  return chosen
}

function resolveCurrentScoutName(): string | undefined {
  if (!getActivePinia()) return undefined
  try {
    return useUserStore().username || undefined
  } catch {
    return undefined
  }
}

function scheduleNextUpload(delayMs: number): void {
  if (uploadTimer) {
    clearTimeout(uploadTimer)
  }
  uploadTimer = setTimeout(() => {
    uploadTimer = null
    void pumpDevLogUpload()
  }, delayMs)
}

async function tryLanHttpFallback(entries: DevLogEntry[], sendMeta: SendContext): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (isStaticCloudHost() || window.location.protocol !== 'http:') return false
  try {
    const source = [sendMeta.scoutName, sendMeta.deviceId].filter(Boolean).join('@') || 'lan-client'
    const lines = entries.map(
      (e) => `[${e.ts}] [${e.level.toUpperCase()}]${e.tag ? ` [${e.tag}]` : ''} ${e.msg}`
    )
    const res = await uploadDevLogBatch(source, lines)
    return Boolean(res?.success)
  } catch {
    return false
  }
}

export async function pumpDevLogUpload(): Promise<void> {
  if (!authorizedInCurrentSession || !activeSendContext) return
  if (inFlightBatch) return

  const ctx = activeSendContext
  const status = ctx.getStatus()
  if (status !== 'connected') {
    const lease = readDevLogLease()
    if (lease && !isStaticCloudHost() && typeof window !== 'undefined' && window.location.protocol === 'http:') {
      const entries = await readOldestStoredEntries(MAX_BATCH_ENTRIES)
      if (entries.length > 0) {
        const ok = await tryLanHttpFallback(entries, ctx)
        if (ok) {
          await deleteEntriesUpToSeq(entries[entries.length - 1]!.seq)
          scheduleNextUpload(NEXT_BATCH_DELAY_MS)
        }
      }
    }
    return
  }

  const candidates = await readOldestStoredEntries(MAX_BATCH_ENTRIES)
  if (candidates.length === 0) return

  const batchEntries = buildBoundedBatch(candidates, ctx)
  const batchId = `dlog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const maxSeq = batchEntries[batchEntries.length - 1]!.seq
  inFlightBatch = { batchId, maxSeq }

  if (ackTimeoutTimer) clearTimeout(ackTimeoutTimer)
  ackTimeoutTimer = setTimeout(() => {
    ackTimeoutTimer = null
    if (inFlightBatch?.batchId === batchId) {
      inFlightBatch = null
      scheduleNextUpload(RETRY_UPLOAD_DELAY_MS)
    }
  }, ACK_TIMEOUT_MS)

  try {
    await ctx.sendMessage({
      type: 'DEV_LOG_BATCH',
      batchId,
      deviceId: ctx.deviceId,
      scoutName: ctx.scoutName || resolveCurrentScoutName(),
      entries: batchEntries,
      authCode: ctx.inviteCode
    })
  } catch {
    if (ackTimeoutTimer) {
      clearTimeout(ackTimeoutTimer)
      ackTimeoutTimer = null
    }
    if (inFlightBatch?.batchId === batchId) {
      inFlightBatch = null
    }
    const fallbackOk = await tryLanHttpFallback(batchEntries, ctx)
    if (fallbackOk) {
      await deleteEntriesUpToSeq(maxSeq)
      scheduleNextUpload(NEXT_BATCH_DELAY_MS)
    } else {
      scheduleNextUpload(RETRY_UPLOAD_DELAY_MS)
    }
  }
}

export async function disableAndPurgeDevLogs(): Promise<void> {
  authorizedInCurrentSession = false
  activeSendContext = null
  inFlightBatch = null
  clearTimers()
  stopCapture()
  clearDevLogLease()
  await clearAllStoredEntries()
}

export function initDevLogClientIfLeased(): void {
  if (!isEligibleClientRuntime()) return
  const lease = readDevLogLease()
  if (!lease) return
  const nextBoot = (lease.bootCount && lease.bootCount >= 1 ? lease.bootCount : 1) + 1
  writeDevLogLease({
    ...lease,
    bootCount: nextBoot
  })
  nextSeq = Math.max(nextSeq, nextBoot * BOOT_SEQ_STRIDE + 1)
  startCapture()
  enqueueCapturedEntry('info', 'DevLog', `Resumed leased dev capture for room ${lease.inviteCode}`)
}

export async function handleDevLogConfigFromHost(
  msg: WebRtcDevLogConfig,
  sendCtx: SendContext
): Promise<void> {
  if (!isEligibleClientRuntime()) return

  if (!msg.enabled) {
    await disableAndPurgeDevLogs()
    return
  }

  if (nonDevRevokeTimer) {
    clearTimeout(nonDevRevokeTimer)
    nonDevRevokeTimer = null
  }

  const rawTtl = typeof msg.leaseTtlMs === 'number' && Number.isFinite(msg.leaseTtlMs)
    ? msg.leaseTtlMs
    : DEFAULT_LEASE_TTL_MS
  const clampedTtl = Math.max(60_000, Math.min(MAX_LEASE_TTL_MS, rawTtl))
  const code = (sendCtx.inviteCode || '').trim().toUpperCase()
  const existingLease = readDevLogLease()
  const bootCount =
    existingLease && existingLease.inviteCode === code && existingLease.bootCount && existingLease.bootCount >= 1
      ? existingLease.bootCount
      : 1
  nextSeq = Math.max(nextSeq, bootCount * BOOT_SEQ_STRIDE + 1)

  writeDevLogLease({
    inviteCode: code,
    hostSessionId: msg.hostSessionId,
    expiresAt: Date.now() + clampedTtl,
    bootCount
  })

  activeSendContext = {
    ...sendCtx,
    inviteCode: code,
    scoutName: sendCtx.scoutName || resolveCurrentScoutName()
  }
  authorizedInCurrentSession = true

  const wasActive = captureActive
  startCapture()
  if (!wasActive) {
    enqueueCapturedEntry('info', 'DevLog', `Activated by dev host for room ${code}`)
  }
  scheduleNextUpload(INITIAL_UPLOAD_DELAY_MS)
}

export async function handleDevLogAckFromHost(msg: WebRtcDevLogAck): Promise<void> {
  if (ackTimeoutTimer) {
    clearTimeout(ackTimeoutTimer)
    ackTimeoutTimer = null
  }
  if (!msg.success) {
    if (inFlightBatch?.batchId === msg.batchId) {
      inFlightBatch = null
    }
    scheduleNextUpload(RETRY_UPLOAD_DELAY_MS)
    return
  }

  const ackSeq = typeof msg.ackedUpToSeq === 'number' && Number.isFinite(msg.ackedUpToSeq)
    ? msg.ackedUpToSeq
    : (inFlightBatch?.batchId === msg.batchId ? inFlightBatch.maxSeq : 0)

  if (inFlightBatch?.batchId === msg.batchId) {
    inFlightBatch = null
  }
  if (ackSeq > 0) {
    await deleteEntriesUpToSeq(ackSeq)
  }
  const remaining = await readOldestStoredEntries(1)
  if (remaining.length > 0 && authorizedInCurrentSession) {
    scheduleNextUpload(NEXT_BATCH_DELAY_MS)
  }
}

export function notifyClientConnectedToHost(inviteCode: string): void {
  if (!isEligibleClientRuntime()) return
  const lease = readDevLogLease()
  if (!lease) return

  const cleanCode = (inviteCode || '').trim().toUpperCase()
  if (cleanCode && lease.inviteCode && cleanCode !== lease.inviteCode) {
    void disableAndPurgeDevLogs()
    return
  }

  if (authorizedInCurrentSession) {
    scheduleNextUpload(INITIAL_UPLOAD_DELAY_MS)
    return
  }

  if (nonDevRevokeTimer) clearTimeout(nonDevRevokeTimer)
  nonDevRevokeTimer = setTimeout(() => {
    nonDevRevokeTimer = null
    if (!authorizedInCurrentSession) {
      void disableAndPurgeDevLogs()
    }
  }, NON_DEV_HOST_REVOKE_MS)
}

export function notifyClientDisconnected(): void {
  authorizedInCurrentSession = false
  inFlightBatch = null
  if (uploadTimer) {
    clearTimeout(uploadTimer)
    uploadTimer = null
  }
  if (ackTimeoutTimer) {
    clearTimeout(ackTimeoutTimer)
    ackTimeoutTimer = null
  }
  if (nonDevRevokeTimer) {
    clearTimeout(nonDevRevokeTimer)
    nonDevRevokeTimer = null
  }
  if (captureActive) {
    void flushPendingToStorage()
  }
}

export function isDevLogCaptureActive(): boolean {
  return captureActive
}

export function isDevLogSessionAuthorized(): boolean {
  return authorizedInCurrentSession
}

export async function resetDevLogClientForTesting(): Promise<void> {
  await disableAndPurgeDevLogs()
  nextSeq = 1
}
