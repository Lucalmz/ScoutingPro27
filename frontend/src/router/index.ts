import { createRouter, createWebHashHistory } from 'vue-router'
import { nextTick } from 'vue'
import { transitionState } from '@/utils/transitionState'
import {
  canUseViewTransition,
  claimGlobalVtEpoch,
  getGlobalVtEpoch,
  skipActiveLocalViewTransition
} from '@/utils/viewTransition'

const router = createRouter({
  // Use hash history so the JCEF embedded browser never hits the Java
  // backend for unknown paths — everything stays in the SPA.
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { depth: 0 }
    },
    {
      path: '/dashboard',
      name: 'dashboard',
      component: () => import('@/views/DashboardView.vue'),
      meta: { depth: 1 }
    },
    {
      path: '/event/:eventId',
      name: 'event',
      component: () => import('@/views/EventView.vue'),
      props: true,
      meta: { depth: 2 },
      children: [
        {
          path: 'team/:teamNumber',
          name: 'team-detail',
          component: () => import('@/views/TeamDetailView.vue'),
          props: true,
          meta: { depth: 3 }
        }
      ]
    },
    {
      path: '/join',
      redirect: (to) => ({ path: '/', query: to.query })
    },
  ],
})

let currentTransition: any = null // Use any if ViewTransition type is missing in older TS

router.beforeEach((to, from) => {
  // Enforce mandatory password/session authentication for all app routes
  if (to.name !== 'login') {
    const rawUser = localStorage.getItem('scoutingpro-user')
    let hasValidSession = false
    if (rawUser) {
      try {
        const u = JSON.parse(rawUser)
        if (u && u.id && u.token) {
          hasValidSession = true
        }
      } catch {
        hasValidSession = false
      }
    }
    if (!hasValidSession) {
      return { name: 'login', query: to.query }
    }
  }

  if (to.name === 'dashboard' && from.name === 'event') {
    transitionState.startSharedTransition(`event-card-${from.params.eventId}`)
  }
})

// Why: Vue Router 5 deprecates the `next` callback; returning a Promise resolved inside
// `startViewTransition`'s update callback keeps the exact old-frame snapshot timing
// while guaranteeing one-shot settlement so navigation cannot hang if VT aborts.
router.beforeResolve((to, from) => {
  // Why: While Android's NativeSplashOverlay covers the screen, skip the invisible ViewTransition
  // during cold-start auto-login redirect (/ -> /dashboard) so it neither wastes 620ms nor delays
  // measuring `.dashboard .brand-logo`.
  const isSplashCovering =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('sp27-boot-morphing')

  if (to.path === from.path || isSplashCovering || !canUseViewTransition()) {
    if (currentTransition) {
      try { currentTransition.skipTransition?.() } catch {}
    }
    transitionState.markSharedDashboardEnter(false)
    if (transitionState.activeToken) {
      transitionState.clear(transitionState.activeToken)
    }
    return
  }

  const isSameEventDetailTransition =
    (from.name === 'event' || from.name === 'team-detail') &&
    (to.name === 'event' || to.name === 'team-detail') &&
    Boolean(from.params.eventId) &&
    String(from.params.eventId) === String(to.params.eventId)

  if (isSameEventDetailTransition) {
    if (currentTransition) {
      try { currentTransition.skipTransition?.() } catch {}
    }
    transitionState.markSharedDashboardEnter(false)
    if (transitionState.activeToken) {
      transitionState.clear(transitionState.activeToken)
    }
    return
  }

  // Interruption handling: cancel any active local or root VT before starting a root VT
  skipActiveLocalViewTransition()
  if (currentTransition) {
    currentTransition.skipTransition()
  }
  const vtEpoch = claimGlobalVtEpoch()

  let direction = 'fade'
  const toDepth = to.meta.depth as number | undefined
  const fromDepth = from.meta.depth as number | undefined
  
  if (toDepth !== undefined && fromDepth !== undefined && toDepth !== fromDepth) {
    direction = toDepth < fromDepth ? 'back' : 'forward'
  }

  // Synchronously set dataset right before startViewTransition
  document.documentElement.dataset.direction = direction
  document.documentElement.dataset.transitionType = transitionState.sharedElementId ? 'shared' : 'root'
  document.documentElement.dataset.toType = String(to.name)
  document.documentElement.dataset.fromType = String(from.name)

  // Capture the transaction token assigned by the click
  const token = transitionState.activeToken
  const sharedDashboardEnter =
    from.name === 'dashboard' &&
    to.name === 'event' &&
    Boolean(transitionState.sharedElementId)
  // Set synchronously before startViewTransition so EventView setup always reads the right gating flag.
  transitionState.markSharedDashboardEnter(sharedDashboardEnter)

  return new Promise<void>(resolveGuard => {
    let guardSettled = false
    const proceedGuard = () => {
      if (guardSettled) return
      guardSettled = true
      resolveGuard()
    }

    let thisTransition: any
    try {
      thisTransition = (document as any).startViewTransition(() => {
        return new Promise<void>(resolve => {
          let settled = false
          const finishUpdate = () => {
            if (settled) return
            settled = true
            clearTimeout(failsafeTimer)
            unregisterAfter()
            unregisterError()
            resolve()
          }
          const failsafeTimer = setTimeout(finishUpdate, 1200)
          const unregisterAfter = router.afterEach((_to, _from, failure) => {
            if (failure) {
              finishUpdate()
              return
            }
            nextTick().then(finishUpdate).catch(finishUpdate)
          })
          const unregisterError = router.onError(() => {
            finishUpdate()
          })
          proceedGuard()
        })
      })
    } catch {
      if (token !== null) {
        transitionState.clear(token)
      }
      transitionState.markSharedDashboardEnter(false)
      document.documentElement.removeAttribute('data-direction')
      document.documentElement.removeAttribute('data-transition-type')
      document.documentElement.removeAttribute('data-to-type')
      document.documentElement.removeAttribute('data-from-type')
      proceedGuard()
      return
    }

    currentTransition = thisTransition
    const routeEpoch = transitionState.beginRouteTransition(thisTransition.finished, {
      sharedDashboardEnter
    })

    // Prevent unhandled promise rejections and guarantee guard resolution on aborted or skipped transitions
    thisTransition.ready?.catch(() => {})
    thisTransition.updateCallbackDone?.catch(proceedGuard)

    // Always release route-level locks when this transition is still current; gate only
    // shared data-transition-type removal on matching global epoch so a newer VT keeps its attribute.
    thisTransition.finished.catch(() => {}).finally(() => {
      proceedGuard()
      if (currentTransition === thisTransition) {
        currentTransition = null
        transitionState.endRouteTransition(routeEpoch)
        if (token !== null) {
          transitionState.clear(token)
        }
        document.documentElement.removeAttribute('data-direction')
        document.documentElement.removeAttribute('data-to-type')
        document.documentElement.removeAttribute('data-from-type')
        if (getGlobalVtEpoch() === vtEpoch) {
          document.documentElement.removeAttribute('data-transition-type')
        }
      }
    })
  })
})

export default router
