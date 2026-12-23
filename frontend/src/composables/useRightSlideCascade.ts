import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type Ref } from 'vue'
import { SPRING_LINEAR_SMOOTH, isReducedMotionPreferred } from '@/utils/motion'

/**
 * Shared timing preset for tab-entry right-slide list cascades (Rankings & History).
 * Why: Starting at 240ms lets the 600ms EventView workbench glide bring the panel cleanly into
 * view before row 0 slides in; a fixed 85ms step between consecutive rows keeps short and long
 * lists feeling identically paced without clamping overflow items into a sudden batch pop.
 */
export const RIGHT_SLIDE_CASCADE = {
  baseDelayMs: 240,
  stepMs: 85,
  durationMs: 540,
  maxVisibleItems: 20,
  initialTransform: 'translate3d(84px, -6px, 0) scaleY(0.94)',
  settledTransform: 'translate3d(0px, 0px, 0) scaleY(1)'
} as const

export interface RightSlideCascadeOptions {
  containerRef: Ref<HTMLElement | null>
  itemSelector: string
  isLoading: () => boolean
  itemCount: () => number
  baseDelayMs?: number
  stepMs?: number
  durationMs?: number
  maxVisibleItems?: number
}

/**
 * Replays a compositor-only WAAPI right-slide cascade on initial mount and KeepAlive tab
 * re-activation without interfering with incremental CRDT updates or sticky table columns.
 */
export function useRightSlideCascade(options: RightSlideCascadeOptions) {
  const {
    containerRef,
    itemSelector,
    isLoading,
    itemCount,
    baseDelayMs = RIGHT_SLIDE_CASCADE.baseDelayMs,
    stepMs = RIGHT_SLIDE_CASCADE.stepMs,
    durationMs = RIGHT_SLIDE_CASCADE.durationMs,
    maxVisibleItems = RIGHT_SLIDE_CASCADE.maxVisibleItems
  } = options

  const pendingCascade = ref(true)
  let activeAnims: Animation[] = []
  let cascadeSeq = 0

  function cancelCascade() {
    cascadeSeq++
    for (const anim of activeAnims) {
      if (anim && typeof anim.cancel === 'function') {
        anim.cancel()
      }
    }
    activeAnims = []
  }

  function selectVisibleTargets(items: HTMLElement[]): HTMLElement[] {
    if (items.length === 0) return []
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0
    const hasLayoutGeometry =
      viewportHeight > 0 && items.some((el) => el.getBoundingClientRect().height > 0)

    if (!hasLayoutGeometry) {
      return items.slice(0, maxVisibleItems)
    }

    const minBottom = -60
    const maxTop = viewportHeight + 120
    const visible = items.filter((el) => {
      const rect = el.getBoundingClientRect()
      return rect.bottom >= minBottom && rect.top <= maxTop
    })

    if (visible.length > 0) {
      return visible.slice(0, maxVisibleItems)
    }
    return items.slice(0, Math.min(maxVisibleItems, items.length))
  }

  async function playCascade() {
    if (!pendingCascade.value || itemCount() <= 0) return
    if (isReducedMotionPreferred()) {
      pendingCascade.value = false
      return
    }

    const token = cascadeSeq + 1
    pendingCascade.value = false
    cancelCascade()
    cascadeSeq = token
    await nextTick()
    if (token !== cascadeSeq || !containerRef.value) return

    const allItems = Array.from(containerRef.value.querySelectorAll<HTMLElement>(itemSelector))
    const targets = selectVisibleTargets(allItems)

    targets.forEach((el, index) => {
      if (typeof el.animate !== 'function') return
      const delay = baseDelayMs + index * stepMs
      // Why: `fill: 'backwards'` holds opacity 0 during stagger delay and releases inline
      // transform once settled so sticky columns (Rankings) and hover lifts (History) stay intact.
      const anim = el.animate(
        [
          { transform: RIGHT_SLIDE_CASCADE.initialTransform, opacity: 0 },
          { transform: RIGHT_SLIDE_CASCADE.settledTransform, opacity: 1 }
        ],
        {
          duration: durationMs,
          delay,
          easing: SPRING_LINEAR_SMOOTH,
          fill: 'backwards'
        }
      )
      if (anim) activeAnims.push(anim)
    })
  }

  watch(
    [isLoading, itemCount],
    ([loading, len]) => {
      if (!loading && len > 0 && pendingCascade.value) {
        void playCascade()
      }
    },
    { immediate: true, flush: 'post' }
  )

  onMounted(() => {
    if (!isLoading() && itemCount() > 0 && pendingCascade.value) {
      void playCascade()
    }
  })

  onActivated(() => {
    pendingCascade.value = true
    if (!isLoading() && itemCount() > 0) {
      void playCascade()
    }
  })

  onDeactivated(() => {
    cancelCascade()
    pendingCascade.value = true
  })

  onBeforeUnmount(() => {
    cancelCascade()
  })

  return {
    cancelCascade
  }
}
