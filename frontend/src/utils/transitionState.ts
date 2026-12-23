import { reactive } from 'vue'

// Why: Kept outside reactive() so Vue's Proxy never wraps or tracks Promise instances.
let activeRouteTransitionPromise: Promise<void> | null = null
let activeRouteEpoch = 0

export const transitionState = reactive({
  sharedElementId: null as string | null,
  activeToken: null as number | null,
  isSharedDashboardEnter: false as boolean,

  startSharedTransition(id: string): number {
    this.sharedElementId = id
    this.activeToken = Date.now() + Math.random()
    return this.activeToken
  },

  clear(token: number) {
    // Only clear if the token matches, avoiding race conditions during rapid interrupted navigations
    if (this.activeToken === token) {
      this.sharedElementId = null
      this.activeToken = null
    }
  },

  markSharedDashboardEnter(flag: boolean) {
    this.isSharedDashboardEnter = flag
  },

  beginRouteTransition(
    finishedPromise: Promise<void> | undefined,
    opts: { sharedDashboardEnter: boolean }
  ): number {
    const epoch = ++activeRouteEpoch
    this.isSharedDashboardEnter = opts.sharedDashboardEnter
    activeRouteTransitionPromise = finishedPromise
      ? Promise.resolve(finishedPromise).catch(() => {})
      : null
    return epoch
  },

  endRouteTransition(epoch: number) {
    if (epoch === activeRouteEpoch) {
      activeRouteTransitionPromise = null
      this.isSharedDashboardEnter = false
    }
  },

  waitForRouteTransition(timeoutMs = 850): Promise<void> {
    const pending = activeRouteTransitionPromise
    if (!pending) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      pending.then(done, done)
    })
  }
})
