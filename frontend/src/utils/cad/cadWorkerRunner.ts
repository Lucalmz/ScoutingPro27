import {
  isBinaryStlBuffer,
  MAX_RECOMMENDED_TRIANGLES,
  parseObjBuffer,
  parseObjText,
  parseStlBuffer,
  type ParsedCadGeometryData,
  type ParsedCadGeometryGroup
} from './cadParseCore'
import {
  parseThreeMfArchiveBuffer,
  type ParsedThreeMfArchiveData
} from './cadThreeMfParser'
import type {
  CadParseWorkerProgressPhase,
  CadParseWorkerRequest,
  CadParseWorkerResponse,
  CadParseWorkerResultMessage
} from './cadParseWorker'

export {
  isBinaryStlBuffer,
  MAX_RECOMMENDED_TRIANGLES,
  parseObjBuffer,
  parseObjText,
  parseStlBuffer,
  parseThreeMfArchiveBuffer
}
export type { ParsedCadGeometryData, ParsedCadGeometryGroup, ParsedThreeMfArchiveData }

export interface CadWorkerLike {
  onmessage: ((event: MessageEvent<CadParseWorkerResponse>) => void) | null
  onerror?: ((event: unknown) => void) | null
  postMessage: (message: CadParseWorkerRequest, transfer?: Transferable[]) => void
  terminate: () => void
}

export interface ParseCadWorkerOptions {
  workerFactory?: () => CadWorkerLike | null
  signal?: AbortSignal
  onProgress?: (info: {
    phase: CadParseWorkerProgressPhase
    percent: number | null
    detail?: string
  }) => void
}

let workerSeq = 0

export function createCadAbortError(): Error {
  const err = new Error('CAD load cancelled')
  err.name = 'AbortError'
  return err
}

export function isCadAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError')
}

function createDefaultWorker(): CadWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  try {
    return new Worker(new URL('./cadParseWorker.ts', import.meta.url), {
      type: 'module'
    }) as unknown as CadWorkerLike
  } catch {
    return null
  }
}

async function runWorkerTask<TResult>(
  format: 'stl' | 'obj' | '3mf',
  buffer: ArrayBuffer,
  extractResult: (msg: CadParseWorkerResultMessage) => TResult | undefined,
  mainThreadFallback: (buf: ArrayBuffer) => TResult,
  options?: ParseCadWorkerOptions
): Promise<TResult> {
  if (options?.signal?.aborted) {
    throw createCadAbortError()
  }

  const copy = buffer.slice(0)
  const worker = options?.workerFactory ? options.workerFactory() : createDefaultWorker()

  if (!worker) {
    return mainThreadFallback(copy)
  }

  const seq = ++workerSeq
  return new Promise<TResult>((resolve, reject) => {
    let settled = false

    const cleanup = () => {
      options?.signal?.removeEventListener('abort', handleAbort)
      try {
        worker.terminate()
      } catch {
        // ignore termination error
      }
    }

    const handleAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(createCadAbortError())
    }

    if (options?.signal) {
      if (options.signal.aborted) {
        handleAbort()
        return
      }
      options.signal.addEventListener('abort', handleAbort, { once: true })
    }

    worker.onmessage = (event: MessageEvent<CadParseWorkerResponse>) => {
      const res = event.data
      if (!res || res.seq !== seq || settled) return

      if (res.type === 'progress') {
        options?.onProgress?.({
          phase: res.phase,
          percent: res.percent,
          detail: res.detail
        })
        return
      }

      settled = true
      cleanup()
      if (res.error) {
        reject(new Error(res.error))
        return
      }
      const extracted = extractResult(res)
      if (extracted === undefined) {
        reject(new Error('Failed to parse CAD buffer in worker'))
        return
      }
      resolve(extracted)
    }

    worker.onerror = () => {
      if (settled) return
      settled = true
      cleanup()
      if (options?.signal?.aborted) {
        reject(createCadAbortError())
        return
      }
      try {
        resolve(mainThreadFallback(buffer.slice(0)))
      } catch (err) {
        reject(err)
      }
    }

    try {
      worker.postMessage({ seq, format, buffer: copy }, [copy])
    } catch (err) {
      if (!settled) {
        settled = true
        cleanup()
        reject(err)
      }
    }
  })
}

export async function parseCadBufferInWorker(
  format: 'stl' | 'obj',
  buffer: ArrayBuffer,
  options?: ParseCadWorkerOptions
): Promise<ParsedCadGeometryData> {
  return runWorkerTask(
    format,
    buffer,
    (res) => res.data,
    (buf) =>
      format === 'stl'
        ? parseStlBuffer(buf, options?.onProgress)
        : parseObjBuffer(buf, options?.onProgress),
    options
  )
}

export async function parseThreeMfInWorker(
  buffer: ArrayBuffer,
  options?: ParseCadWorkerOptions
): Promise<ParsedThreeMfArchiveData> {
  return runWorkerTask(
    '3mf',
    buffer,
    (res) => res.threeMfData,
    (buf) => parseThreeMfArchiveBuffer(buf, options?.onProgress),
    options
  )
}
