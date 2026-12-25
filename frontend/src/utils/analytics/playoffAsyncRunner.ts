import type {
  OfficialPlayoffMatchSync,
  PlayoffAlliance,
  PlayoffBracketNode,
  PlayoffWorkerRequest,
  PlayoffWorkerResponse,
  SwingMatchImpact
} from '@/types/playoff'
import {
  resolveProjectedBracket,
  simulatePlayoffMonteCarlo,
  teamStrengthMapToRecord,
  type TeamStrengthInput
} from './playoffEngine'

export interface PlayoffRunnerInput {
  template: PlayoffBracketNode[]
  alliances: PlayoffAlliance[]
  overrides: Record<string, 'red' | 'blue'>
  officialResults: Record<string, OfficialPlayoffMatchSync>
  teamStrengthMap: TeamStrengthInput
  iterations?: number
  targetAllianceNumber?: number | null
  seed?: number
}

export interface WorkerLike {
  onmessage: ((event: MessageEvent<PlayoffWorkerResponse>) => void) | null
  onerror?: ((event: unknown) => void) | null
  postMessage: (message: PlayoffWorkerRequest) => void
  terminate: () => void
}

export interface PlayoffAsyncRunnerOptions {
  debounceMs?: number
  workerFactory?: () => WorkerLike | null
}

export interface PlayoffAsyncRunner {
  run: (input: PlayoffRunnerInput) => Promise<PlayoffWorkerResponse | null>
  getLatestSeq: () => number
  terminate: () => void
}

const DEFAULT_DEBOUNCE_MS = 60

export function getAdaptiveIterations(): number {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency > 0 &&
    navigator.hardwareConcurrency <= 4
  ) {
    return 3000
  }
  return 5000
}

function createDefaultWorker(): WorkerLike | null {
  if (typeof Worker === 'undefined') return null
  try {
    return new Worker(new URL('./playoffWorker.ts', import.meta.url), {
      type: 'module'
    }) as unknown as WorkerLike
  } catch {
    return null
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

async function runFallbackSimulation(
  seq: number,
  isStale: () => boolean,
  input: PlayoffRunnerInput,
  iterations: number
): Promise<PlayoffWorkerResponse | null> {
  await yieldToEventLoop()
  if (isStale()) return null

  const start = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const simulation = simulatePlayoffMonteCarlo(
    input.template,
    input.alliances,
    input.overrides,
    input.officialResults,
    input.teamStrengthMap,
    {
      iterations,
      seed: input.seed
    }
  )

  if (isStale()) return null

  let swingMatches: SwingMatchImpact[] = []
  const target = input.targetAllianceNumber ?? null
  if (target !== null && target > 0 && input.alliances.some((a) => a.number === target)) {
    const swingIterations = Math.max(400, Math.min(1000, Math.floor(iterations / 4)))
    const baseSeed = input.seed ?? 0x5f3759df
    const projections = resolveProjectedBracket(
      input.template,
      input.alliances,
      input.overrides,
      input.officialResults,
      input.teamStrengthMap
    )
    const candidates = projections.filter(
      (p) => p.isPlayable && !p.isSkippedReset && p.sourceState === 'predicted'
    )
    const impacts: SwingMatchImpact[] = []
    for (const proj of candidates) {
      // Why: Yield between candidate evaluations in main-thread fallback mode so rapid edits
      // can preempt stale simulations without freezing the UI.
      await yieldToEventLoop()
      if (isStale()) return null

      const redSim = simulatePlayoffMonteCarlo(
        input.template,
        input.alliances,
        { ...input.overrides, [proj.matchId]: 'red' },
        input.officialResults,
        input.teamStrengthMap,
        { iterations: swingIterations, seed: baseSeed }
      )
      const blueSim = simulatePlayoffMonteCarlo(
        input.template,
        input.alliances,
        { ...input.overrides, [proj.matchId]: 'blue' },
        input.officialResults,
        input.teamStrengthMap,
        { iterations: swingIterations, seed: baseSeed }
      )
      const titleProbIfRedWins = redSim.allianceOdds[target]?.titleProb ?? 0
      const titleProbIfBlueWins = blueSim.allianceOdds[target]?.titleProb ?? 0
      const swingDelta = Math.round(Math.abs(titleProbIfRedWins - titleProbIfBlueWins) * 10000) / 10000
      impacts.push({
        matchId: proj.matchId,
        label: proj.node.label,
        allianceNumber: target,
        redAllianceNumber: proj.redAllianceNumber,
        blueAllianceNumber: proj.blueAllianceNumber,
        titleProbIfRedWins,
        titleProbIfBlueWins,
        swingDelta: Object.is(swingDelta, -0) ? 0 : swingDelta
      })
    }
    const orderById = new Map<string, number>()
    for (const node of input.template) {
      orderById.set(node.id, node.order)
    }
    impacts.sort((a, b) => {
      if (b.swingDelta !== a.swingDelta) return b.swingDelta - a.swingDelta
      return (orderById.get(a.matchId) ?? 0) - (orderById.get(b.matchId) ?? 0)
    })
    swingMatches = impacts
  }

  if (isStale()) return null

  const end = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const durationMs = Math.max(0, Math.round((end - start) * 10) / 10)

  return {
    seq,
    simulation,
    swingMatches,
    durationMs
  }
}

export function createPlayoffAsyncRunner(
  options?: PlayoffAsyncRunnerOptions
): PlayoffAsyncRunner {
  const debounceMs = Math.max(0, options?.debounceMs ?? DEFAULT_DEBOUNCE_MS)
  const workerFactory = options?.workerFactory ?? createDefaultWorker

  let latestSeq = 0
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let worker: WorkerLike | null = null
  let workerDisabled = false

  interface PendingEntry {
    resolve: (value: PlayoffWorkerResponse | null) => void
    input: PlayoffRunnerInput
    iterations: number
    inWorker: boolean
    inFallback: boolean
  }

  const pendingEntries = new Map<number, PendingEntry>()

  const resolvePendingAsStale = (exceptSeq?: number) => {
    for (const [seq, entry] of Array.from(pendingEntries.entries())) {
      if (exceptSeq !== undefined && seq === exceptSeq) continue
      pendingEntries.delete(seq)
      entry.resolve(null)
    }
  }

  const triggerFallback = (seq: number, entry: PendingEntry): void => {
    if (entry.inFallback) return
    entry.inFallback = true
    void runFallbackSimulation(seq, () => seq !== latestSeq, entry.input, entry.iterations)
      .then((res) => {
        const current = pendingEntries.get(seq)
        if (!current) return
        pendingEntries.delete(seq)
        current.resolve(seq === latestSeq ? res : null)
      })
      .catch(() => {
        const current = pendingEntries.get(seq)
        if (!current) return
        pendingEntries.delete(seq)
        current.resolve(null)
      })
  }

  const ensureWorker = (): WorkerLike | null => {
    if (workerDisabled) return null
    if (worker) return worker

    const created = workerFactory()
    if (!created) return null

    created.onmessage = (event: MessageEvent<PlayoffWorkerResponse>) => {
      const data = event.data
      if (!data || typeof data.seq !== 'number') return

      // Discard out-of-order / stale worker responses
      if (data.seq !== latestSeq) {
        const staleEntry = pendingEntries.get(data.seq)
        if (staleEntry) {
          pendingEntries.delete(data.seq)
          staleEntry.resolve(null)
        }
        return
      }

      const entry = pendingEntries.get(data.seq)
      if (entry) {
        pendingEntries.delete(data.seq)
        entry.resolve(data)
      }
    }

    created.onerror = () => {
      workerDisabled = true
      const target = worker ?? created
      worker = null
      try {
        target.terminate()
      } catch {
        // ignore
      }

      for (const [seq, entry] of Array.from(pendingEntries.entries())) {
        if (seq !== latestSeq) {
          pendingEntries.delete(seq)
          entry.resolve(null)
          continue
        }
        if (!entry.inWorker) {
          continue
        }
        entry.inWorker = false
        triggerFallback(seq, entry)
      }
    }

    worker = created
    return worker
  }

  const dispatchSeq = (seq: number): void => {
    const entry = pendingEntries.get(seq)
    if (!entry) return

    if (seq !== latestSeq) {
      pendingEntries.delete(seq)
      entry.resolve(null)
      return
    }

    const activeWorker = ensureWorker()

    if (activeWorker) {
      try {
        const request: PlayoffWorkerRequest = {
          seq,
          template: entry.input.template,
          alliances: entry.input.alliances,
          overrides: entry.input.overrides,
          officialResults: entry.input.officialResults,
          teamStrengthMap: teamStrengthMapToRecord(entry.input.teamStrengthMap),
          iterations: entry.iterations,
          targetAllianceNumber: entry.input.targetAllianceNumber ?? null,
          seed: entry.input.seed
        }
        entry.inWorker = true
        activeWorker.postMessage(request)
        return
      } catch {
        entry.inWorker = false
        workerDisabled = true
        try {
          activeWorker.terminate()
        } catch {
          // ignore
        }
        worker = null
      }
    }

    triggerFallback(seq, entry)
  }

  const run = (input: PlayoffRunnerInput): Promise<PlayoffWorkerResponse | null> => {
    latestSeq += 1
    const mySeq = latestSeq

    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }

    resolvePendingAsStale(mySeq)

    const iterations = Math.max(1, Math.floor(input.iterations ?? getAdaptiveIterations()))

    return new Promise<PlayoffWorkerResponse | null>((resolve) => {
      pendingEntries.set(mySeq, {
        resolve,
        input,
        iterations,
        inWorker: false,
        inFallback: false
      })

      if (debounceMs === 0) {
        dispatchSeq(mySeq)
        return
      }

      debounceTimer = setTimeout(() => {
        debounceTimer = null
        dispatchSeq(mySeq)
      }, debounceMs)
    })
  }

  const terminate = (): void => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    latestSeq += 1
    resolvePendingAsStale()
    if (worker) {
      try {
        worker.terminate()
      } catch {
        // ignore
      }
      worker = null
    }
  }

  return {
    run,
    getLatestSeq: () => latestSeq,
    terminate
  }
}

let singletonRunner: PlayoffAsyncRunner | null = null

function getSingletonRunner(): PlayoffAsyncRunner {
  if (!singletonRunner) {
    singletonRunner = createPlayoffAsyncRunner()
  }
  return singletonRunner
}

export function runPlayoffSimulationAsync(
  input: PlayoffRunnerInput
): Promise<PlayoffWorkerResponse | null> {
  return getSingletonRunner().run(input)
}

export function terminatePlayoffWorker(): void {
  if (singletonRunner) {
    singletonRunner.terminate()
    singletonRunner = null
  }
}
