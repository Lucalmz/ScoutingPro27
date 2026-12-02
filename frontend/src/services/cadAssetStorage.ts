import type { CadFileFormat } from '@/types/pitBox'

export interface StoredCadAsset {
  id: string
  eventId: string
  fileName: string
  format: CadFileFormat
  byteSize: number
  sha256: string
  data: ArrayBuffer
  thumbnailDataUrl?: string
  uploadedAt: number
}

export interface SaveCadAssetInput {
  eventId: string
  fileName: string
  format: CadFileFormat
  data: ArrayBuffer
  thumbnailDataUrl?: string
  preferredId?: string
}

const DB_NAME = 'sp27_cad_assets_v1'
const DB_VERSION = 1
const STORE_NAME = 'cad_assets'

const memoryStore = new Map<string, StoredCadAsset>()
let dbPromise: Promise<IDBDatabase | null> | null = null
let cachedIdbFactory: IDBFactory | undefined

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
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const os = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
          os.createIndex('eventId', 'eventId', { unique: false })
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
        resolve(db)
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

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

function deterministicFallbackHash(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < view.length; i++) {
    const b = view[i]!
    h1 ^= b
    h1 = Math.imul(h1, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (b + (i & 0xff)), 0x85ebca6b) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${view.byteLength.toString(16)}`
}

export async function computeArrayBufferSha256(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const digest = await crypto.subtle.digest('SHA-256', buffer)
      return bytesToHex(new Uint8Array(digest))
    }
  } catch {
    // Non-secure context fallback below
  }
  return deterministicFallbackHash(buffer)
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length === 0) return ''
  const chunkSize = 8192
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
    parts.push(String.fromCharCode(...slice))
  }
  if (typeof btoa === 'function') {
    return btoa(parts.join(''))
  }
  return Buffer.from(bytes).toString('base64')
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = (b64 || '').trim()
  if (!clean) return new ArrayBuffer(0)
  if (typeof atob === 'function') {
    const bin = atob(clean)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i)
    }
    return out.buffer
  }
  const buf = Buffer.from(clean, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}

function cloneStoredAsset(asset: StoredCadAsset): StoredCadAsset {
  return {
    ...asset,
    data: asset.data.slice(0)
  }
}

export async function listCadAssetsByEvent(eventId: string): Promise<StoredCadAsset[]> {
  const cleanEventId = (eventId || '').trim()
  if (!cleanEventId) return []

  const db = await openDb()
  if (!db) {
    const out: StoredCadAsset[] = []
    for (const item of memoryStore.values()) {
      if (item.eventId === cleanEventId) {
        out.push(cloneStoredAsset(item))
      }
    }
    return out.sort((a, b) => b.uploadedAt - a.uploadedAt)
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const os = tx.objectStore(STORE_NAME)
      const hasIndex = typeof os.index === 'function' && os.indexNames?.contains?.('eventId')
      const req =
        hasIndex && typeof IDBKeyRange !== 'undefined'
          ? os.index('eventId').getAll(IDBKeyRange.only(cleanEventId))
          : os.getAll()
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as StoredCadAsset[]) : []
        const filtered = rows
          .filter((r) => r && r.eventId === cleanEventId && r.data instanceof ArrayBuffer)
          .map(cloneStoredAsset)
          .sort((a, b) => b.uploadedAt - a.uploadedAt)
        resolve(filtered)
      }
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function getCadAsset(id: string): Promise<StoredCadAsset | null> {
  const cleanId = (id || '').trim()
  if (!cleanId) return null

  const db = await openDb()
  if (!db) {
    const mem = memoryStore.get(cleanId)
    return mem ? cloneStoredAsset(mem) : null
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const os = tx.objectStore(STORE_NAME)
      const req = os.get(cleanId)
      req.onsuccess = () => {
        const res = req.result as StoredCadAsset | undefined
        if (res && res.data instanceof ArrayBuffer) {
          resolve(cloneStoredAsset(res))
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

export async function saveCadAsset(input: SaveCadAssetInput): Promise<StoredCadAsset> {
  const cleanEventId = (input.eventId || '').trim()
  const copy = input.data.slice(0)
  const sha256 = await computeArrayBufferSha256(copy)

  const existingList = await listCadAssetsByEvent(cleanEventId)
  const duplicate = existingList.find((item) => item.sha256 === sha256 && item.format === input.format)
  if (duplicate) {
    const updated: StoredCadAsset = {
      ...duplicate,
      fileName: input.fileName || duplicate.fileName,
      thumbnailDataUrl: input.thumbnailDataUrl ?? duplicate.thumbnailDataUrl
    }
    const db = await openDb()
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite')
          const req = tx.objectStore(STORE_NAME).put(updated)
          req.onsuccess = () => resolve()
          req.onerror = () => resolve()
        } catch {
          resolve()
        }
      })
    } else {
      memoryStore.set(updated.id, cloneStoredAsset(updated))
    }
    return cloneStoredAsset(updated)
  }

  const id =
    input.preferredId?.trim() ||
    `cad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const asset: StoredCadAsset = {
    id,
    eventId: cleanEventId,
    fileName: input.fileName,
    format: input.format,
    byteSize: copy.byteLength,
    sha256,
    data: copy,
    thumbnailDataUrl: input.thumbnailDataUrl,
    uploadedAt: Date.now()
  }

  const db = await openDb()
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        const req = tx.objectStore(STORE_NAME).put(asset)
        req.onsuccess = () => resolve()
        req.onerror = () => resolve()
      } catch {
        resolve()
      }
    })
  } else {
    memoryStore.set(id, cloneStoredAsset(asset))
  }

  return cloneStoredAsset(asset)
}

export async function deleteCadAsset(id: string): Promise<void> {
  const cleanId = (id || '').trim()
  if (!cleanId) return
  memoryStore.delete(cleanId)

  const db = await openDb()
  if (!db) return

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const req = tx.objectStore(STORE_NAME).delete(cleanId)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function deleteCadAssetsByEvent(eventId: string): Promise<void> {
  const cleanEventId = (eventId || '').trim()
  if (!cleanEventId) return

  for (const [id, item] of memoryStore.entries()) {
    if (item.eventId === cleanEventId) {
      memoryStore.delete(id)
    }
  }

  const db = await openDb()
  if (!db) return

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const os = tx.objectStore(STORE_NAME)
      const hasIndex = typeof os.index === 'function' && os.indexNames?.contains?.('eventId')
      const req =
        hasIndex && typeof IDBKeyRange !== 'undefined'
          ? os.index('eventId').getAllKeys(IDBKeyRange.only(cleanEventId))
          : os.getAll()
      req.onsuccess = () => {
        if (hasIndex && typeof IDBKeyRange !== 'undefined') {
          const keys = Array.isArray(req.result) ? req.result : []
          for (const key of keys) {
            os.delete(key)
          }
        } else {
          const rows = Array.isArray(req.result) ? (req.result as StoredCadAsset[]) : []
          for (const row of rows) {
            if (row && row.eventId === cleanEventId) {
              os.delete(row.id)
            }
          }
        }
        resolve()
      }
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function clearCadAssetStorageForTesting(): Promise<void> {
  memoryStore.clear()
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const req = tx.objectStore(STORE_NAME).clear()
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}
