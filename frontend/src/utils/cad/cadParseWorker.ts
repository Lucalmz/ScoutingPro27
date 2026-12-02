import { parseObjBuffer, parseStlBuffer, type ParsedCadGeometryData } from './cadParseCore'
import { parseThreeMfArchiveBuffer, type ParsedThreeMfArchiveData } from './cadThreeMfParser'

export interface CadParseWorkerRequest {
  seq: number
  format: 'stl' | 'obj' | '3mf'
  buffer: ArrayBuffer
}

export type CadParseWorkerProgressPhase = 'decompressing' | 'parsing' | 'building'

export interface CadParseWorkerProgressMessage {
  type: 'progress'
  seq: number
  phase: CadParseWorkerProgressPhase
  percent: number | null
  detail?: string
}

export interface CadParseWorkerResultMessage {
  type?: 'result'
  seq: number
  data?: ParsedCadGeometryData
  threeMfData?: ParsedThreeMfArchiveData
  error?: string
}

export type CadParseWorkerResponse = CadParseWorkerProgressMessage | CadParseWorkerResultMessage

interface WorkerScope {
  onmessage: ((event: MessageEvent<CadParseWorkerRequest>) => void) | null
  postMessage: (message: CadParseWorkerResponse, transfer?: Transferable[]) => void
}

const workerScope = self as unknown as WorkerScope

function collectThreeMfTransferables(archive: ParsedThreeMfArchiveData): Transferable[] {
  const buffers = new Set<ArrayBuffer>()
  for (const part of Object.values(archive.models)) {
    for (const obj of Object.values(part.objects)) {
      for (const prim of obj.primitives) {
        buffers.add(prim.positions.buffer as ArrayBuffer)
        if (prim.indices) buffers.add(prim.indices.buffer as ArrayBuffer)
        if (prim.colors) buffers.add(prim.colors.buffer as ArrayBuffer)
        if (prim.normals) buffers.add(prim.normals.buffer as ArrayBuffer)
      }
    }
  }
  return Array.from(buffers)
}

workerScope.onmessage = (event: MessageEvent<CadParseWorkerRequest>) => {
  const req = event.data
  if (!req || typeof req.seq !== 'number') return

  let lastProgressMs = 0
  const postProgress = (info: {
    phase: CadParseWorkerProgressPhase
    percent: number | null
    detail?: string
  }) => {
    const now = Date.now()
    if (info.percent !== null && info.percent < 99 && now - lastProgressMs < 45) {
      return
    }
    lastProgressMs = now
    workerScope.postMessage({
      type: 'progress',
      seq: req.seq,
      phase: info.phase,
      percent: info.percent,
      detail: info.detail
    })
  }

  try {
    if (req.format === '3mf') {
      const threeMfData = parseThreeMfArchiveBuffer(req.buffer, postProgress)
      const transfer = collectThreeMfTransferables(threeMfData)
      workerScope.postMessage({ type: 'result', seq: req.seq, threeMfData }, transfer)
      return
    }

    const parsed =
      req.format === 'stl'
        ? parseStlBuffer(req.buffer, postProgress)
        : parseObjBuffer(req.buffer, postProgress)

    const transfer: Transferable[] = [
      parsed.positions.buffer as ArrayBuffer,
      parsed.normals.buffer as ArrayBuffer
    ]
    if (parsed.colors) {
      transfer.push(parsed.colors.buffer as ArrayBuffer)
    }
    workerScope.postMessage({ type: 'result', seq: req.seq, data: parsed }, transfer)
  } catch (err) {
    workerScope.postMessage({
      type: 'result',
      seq: req.seq,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}
