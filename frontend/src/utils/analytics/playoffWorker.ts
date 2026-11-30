import type { PlayoffWorkerRequest, PlayoffWorkerResponse } from '@/types/playoff'
import { computeSwingMatches, simulatePlayoffMonteCarlo } from './playoffEngine'

interface WorkerScope {
  onmessage: ((event: MessageEvent<PlayoffWorkerRequest>) => void) | null
  postMessage: (message: PlayoffWorkerResponse) => void
}

const workerScope = self as unknown as WorkerScope

workerScope.onmessage = (event: MessageEvent<PlayoffWorkerRequest>) => {
  const req = event.data
  if (!req || typeof req.seq !== 'number') return

  const start = typeof performance !== 'undefined' ? performance.now() : Date.now()
  try {
    const simulation = simulatePlayoffMonteCarlo(
      req.template,
      req.alliances,
      req.overrides,
      req.officialResults,
      req.teamStrengthMap,
      {
        iterations: req.iterations,
        seed: req.seed
      }
    )

    const swingMatches =
      req.targetAllianceNumber !== null && req.targetAllianceNumber > 0
        ? computeSwingMatches(
            req.template,
            req.alliances,
            req.overrides,
            req.officialResults,
            req.teamStrengthMap,
            req.targetAllianceNumber,
            {
              iterations: Math.max(400, Math.min(1000, Math.floor(req.iterations / 4))),
              seed: req.seed
            }
          )
        : []

    const end = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const durationMs = Math.max(0, Math.round((end - start) * 10) / 10)

    workerScope.postMessage({
      seq: req.seq,
      simulation,
      swingMatches,
      durationMs
    })
  } catch (err) {
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now()
    workerScope.postMessage({
      seq: req.seq,
      simulation: {
        iterations: 0,
        durationMs: 0,
        allianceOdds: {},
        topFinalsMatchups: []
      },
      swingMatches: [],
      durationMs: Math.max(0, Math.round((end - start) * 10) / 10),
      error: err instanceof Error ? err.message : String(err)
    })
  }
}
