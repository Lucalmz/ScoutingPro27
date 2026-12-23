import { ref, watch, onScopeDispose, type Ref } from 'vue'

interface TweenJob {
  startTime: number
  duration: number
  start: number
  change: number
  target: number
  tweened: Ref<number>
}

const activeTweens = new Set<TweenJob>()
let sharedRafId: number | null = null

function stepSharedTweens(currentTime: number) {
  sharedRafId = null
  // Iterate over snapshot in case a job removes itself
  for (const job of Array.from(activeTweens)) {
    const elapsed = currentTime - job.startTime
    if (elapsed >= job.duration) {
      job.tweened.value = job.target
      activeTweens.delete(job)
    } else {
      const progress = Math.max(0, elapsed / job.duration)
      const easeProgress = 1 - Math.pow(1 - progress, 3)
      job.tweened.value = job.start + job.change * easeProgress
    }
  }
  if (activeTweens.size > 0 && typeof requestAnimationFrame === 'function') {
    sharedRafId = requestAnimationFrame(stepSharedTweens)
  }
}

function scheduleSharedTick() {
  if (sharedRafId !== null || activeTweens.size === 0) return
  if (typeof requestAnimationFrame === 'function') {
    sharedRafId = requestAnimationFrame(stepSharedTweens)
  }
}

/**
 * Shared-scheduler numeric tween hook for telemetry cells.
 * Why: Shares a single module-level requestAnimationFrame loop across all mounted
 * instances (e.g., 200+ RankingsTable cells) instead of spawning 200+ independent
 * rAF callbacks, and snaps immediately when delta < 0.05 or duration <= 0.
 */
export function useTween(sourceTarget: Ref<number | string>, duration: number = 600) {
  const tweened = ref(Number(sourceTarget.value) || 0)
  let currentJob: TweenJob | null = null

  const cancelCurrentAnimation = () => {
    if (currentJob) {
      activeTweens.delete(currentJob)
      currentJob = null
    }
  }

  watch(sourceTarget, (newVal) => {
    cancelCurrentAnimation()
    const target = Number(newVal) || 0
    const start = tweened.value
    const change = target - start
    if (change === 0 || Math.abs(change) < 0.05 || duration <= 0) {
      tweened.value = target
      return
    }

    // Honor prefers-reduced-motion or environments without rAF
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ) {
      tweened.value = target
      return
    }
    if (typeof requestAnimationFrame !== 'function') {
      tweened.value = target
      return
    }

    currentJob = {
      startTime: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      duration,
      start,
      change,
      target,
      tweened
    }
    activeTweens.add(currentJob)
    scheduleSharedTick()
  })

  onScopeDispose(() => {
    cancelCurrentAnimation()
  })

  return tweened
}
