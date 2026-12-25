import { nextTick } from 'vue'
import {
  EASE_LIQUID,
  EASE_LIQUID_LEAD,
  EASE_OUT,
  MIN_MOTION_MS,
  isReducedMotionPreferred
} from '@/utils/motion'

export type LocalTransitionType =
  | 'liquid-split'
  | 'liquid-merge'
  | 'liquid-expand'
  | 'liquid-modal-open'
  | 'liquid-modal-close'
  | 'image-zoom'

/** Instant transition for motion-v nodes while a View Transition pseudo-element owns the animation */
export const VT_INSTANT_TRANSITION = { duration: 0 } // motion-exempt: covered by VT pseudo

export interface ViewTransitionLike {
  ready: Promise<void>
  updateCallbackDone: Promise<void>
  finished: Promise<void>
  skipTransition?: () => void
}

export interface RunLocalViewTransitionOptions {
  type: LocalTransitionType
  update: () => void | Promise<void>
  onReady?: (vt: ViewTransitionLike) => void
  onFinish?: () => void
  dataset?: Record<string, string>
}

let activeLocalVt: ViewTransitionLike | null = null
let activeVtToken = 0
let globalVtEpoch = 0
let activeExternalLocalSkip: (() => void) | null = null

export function claimGlobalVtEpoch(): number {
  return ++globalVtEpoch
}

export function getGlobalVtEpoch(): number {
  return globalVtEpoch
}

export function registerExternalLocalVtSkip(skipFn: (() => void) | null): void {
  activeExternalLocalSkip = skipFn
}

export function skipActiveLocalViewTransition(): void {
  const hasLocalScope =
    typeof document !== 'undefined' && document.documentElement.dataset.vtScope === 'local'
  if (activeLocalVt === null && activeExternalLocalSkip === null && !hasLocalScope) {
    // Why: Do not bump globalVtEpoch when no local VT is active, otherwise calling this during an
    // in-flight root/shared route VT permanently prevents router's finally block from cleaning up <html>.
    return
  }
  activeVtToken++
  claimGlobalVtEpoch()
  if (activeExternalLocalSkip) {
    const fn = activeExternalLocalSkip
    activeExternalLocalSkip = null
    try {
      fn()
    } catch {
      // Ignore skip errors from already-finished external local transitions
    }
  }
  if (activeLocalVt) {
    try {
      activeLocalVt.skipTransition?.()
    } catch {
      // Ignore skip errors from already-finished transitions
    }
    activeLocalVt = null
  }
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    if (root.dataset.vtScope === 'local') {
      delete root.dataset.transitionType
      delete root.dataset.vtScope
      delete root.dataset.tabDirection
      delete root.dataset.zoomDirection
      delete root.dataset.profilePhase
      delete root.dataset.profileLiquid
    }
  }
}

export function clampMotionMs(ms: number): number {
  if (import.meta.env?.DEV && ms < MIN_MOTION_MS) {
    console.warn(`[motion] Duration ${ms}ms clamped to ${MIN_MOTION_MS}ms minimum`)
  }
  return Math.max(MIN_MOTION_MS, ms)
}

export function canUseViewTransition(): boolean {
  if (typeof document === 'undefined') return false
  const doc = document as Document & { startViewTransition?: unknown }
  if (typeof doc.startViewTransition !== 'function') return false
  if (isReducedMotionPreferred()) return false
  if (document.hidden) return false
  return true
}

export async function runLocalViewTransition(options: RunLocalViewTransitionOptions): Promise<void> {
  const { type, update, onReady, onFinish, dataset } = options

  if (!canUseViewTransition()) {
    await update()
    onFinish?.()
    return
  }

  const root = document.documentElement
  // If an external VT (e.g., router or user-profile) is currently running, do not stack or interrupt it.
  if (root.dataset.transitionType && !activeLocalVt) {
    await update()
    onFinish?.()
    return
  }

  if (activeLocalVt) {
    try {
      activeLocalVt.skipTransition?.()
    } catch {
      // Ignore skip errors from already-finished transitions
    }
    activeLocalVt = null
  }

  const token = ++activeVtToken
  const vtEpoch = claimGlobalVtEpoch()
  const extraKeys = dataset ? Object.keys(dataset) : []

  root.dataset.transitionType = type
  root.dataset.vtScope = 'local'
  if (dataset) {
    for (const key of extraKeys) {
      root.dataset[key] = dataset[key]
    }
  }

  const doc = document as Document & {
    startViewTransition: (cb: () => Promise<void>) => ViewTransitionLike
  }

  let vt: ViewTransitionLike
  try {
    vt = doc.startViewTransition(async () => {
      await update()
      await nextTick()
    })
  } catch {
    if (token === activeVtToken && vtEpoch === getGlobalVtEpoch()) {
      delete root.dataset.transitionType
      delete root.dataset.vtScope
      for (const key of extraKeys) {
        delete root.dataset[key]
      }
    }
    await update()
    onFinish?.()
    return
  }

  activeLocalVt = vt

  Promise.resolve(vt.ready)
    .then(() => {
      if (token === activeVtToken && vtEpoch === getGlobalVtEpoch()) {
        onReady?.(vt)
      }
    })
    .catch((err: unknown) => {
      if (import.meta.env?.DEV) {
        const name = (err as { name?: string } | null)?.name
        if (name !== 'AbortError') {
          console.warn(`[viewTransition] VT "${type}" ready rejected:`, err)
        }
      }
    })

  Promise.resolve(vt.updateCallbackDone).catch(() => {})

  Promise.resolve(vt.finished)
    .catch(() => {})
    .finally(() => {
      if (token === activeVtToken && vtEpoch === getGlobalVtEpoch()) {
        activeLocalVt = null
        delete root.dataset.transitionType
        delete root.dataset.vtScope
        for (const key of extraKeys) {
          delete root.dataset[key]
        }
      }
      onFinish?.()
    })

  await Promise.resolve(vt.updateCallbackDone).catch(() => {})
}

export function animateVtPseudo(
  pseudo: string,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  opts: Omit<KeyframeAnimationOptions, 'pseudoElement'> = {}
): Animation | null {
  if (typeof document === 'undefined' || typeof document.documentElement?.animate !== 'function') {
    return null
  }
  const rawDur = typeof opts.duration === 'number' ? opts.duration : 360
  const duration = clampMotionMs(rawDur)
  try {
    return document.documentElement.animate(keyframes, {
      fill: 'both',
      easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      ...opts,
      duration,
      pseudoElement: pseudo
    })
  } catch {
    return null
  }
}

export function rectFrame(r: DOMRect, extra: Record<string, string | number> = {}): Keyframe {
  return {
    transform: `translate(${r.left}px, ${r.top}px)`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    ...extra
  }
}

export interface LiquidDragFramesOptions {
  crossedCount?: number
  baseOrigin?: { left: number; top: number }
  /** Peak vertical stretch during drag; defaults to 1.5 for thin underlines (<=8px) and 1.06 for capsules */
  peakScaleY?: number
}

function toCssCubicBezier(tuple: [number, number, number, number]): string {
  return `cubic-bezier(${tuple.join(', ')})`
}

function roundPx(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Builds the 4-keyframe Solid-Liquid droplet drag sequence for tab underlines,
 * sub-tab indicators, and mode capsules:
 *   0.00 -> rest at oldRect (segment easing: EASE_LIQUID_LEAD)
 *   0.42 -> lead edge reaches target while trailing edge lags (ratio 0.18 -> 0.08 by crossedCount), scaleY 1.5 (easing: EASE_LIQUID)
 *   0.82 -> trailing edge catches up with 2px symmetric overshoot, scaleY 1.1 (easing: EASE_OUT)
 *   1.00 -> settles cleanly at newRect, scaleY 1
 *
 * Note on scaleY: Applying `scaleY(...)` directly inside `transform` on the
 * `::view-transition-group(...)` (alongside `translate(...)` and `width`/`height`)
 * keeps the group's `overflow: clip` from clipping the vertical droplet swell,
 * whereas `scaleY` on `::view-transition-image-pair` alone would be clipped by
 * a 2px-tall group box. Pass `{ duration: LIQUID_MS.tab, easing: 'linear' }` to
 * `animateVtPseudo` so each keyframe's per-segment `easing` controls its leg.
 */
export function liquidDragFrames(
  oldRect: DOMRect,
  newRect: DOMRect,
  opts: LiquidDragFramesOptions = {}
): Keyframe[] {
  const originX = opts.baseOrigin?.left ?? 0
  const originY = opts.baseOrigin?.top ?? 0

  const l0 = oldRect.left - originX
  const r0 = l0 + oldRect.width
  const t0 = oldRect.top - originY
  const h0 = oldRect.height

  const l1 = newRect.left - originX
  const r1 = l1 + newRect.width
  const t1 = newRect.top - originY
  const h1 = newRect.height

  const oldCenter = (l0 + r0) / 2
  const newCenter = (l1 + r1) / 2
  const movingRight = newCenter >= oldCenter

  const crossedCount = Math.max(1, opts.crossedCount ?? 1)
  const trailRatio = Math.max(0.08, 0.18 - 0.02 * (crossedCount - 1))

  const midLeft = movingRight ? l0 + (l1 - l0) * trailRatio : l1
  const midRight = movingRight ? r1 : r0 + (r1 - r0) * trailRatio
  const midWidth = Math.max(1, midRight - midLeft)
  const midTop = t0 + (t1 - t0) * 0.5
  const midHeight = h0 + (h1 - h0) * 0.5

  const overLeft = l1 - 2
  const overRight = r1 + 2
  const overWidth = Math.max(1, overRight - overLeft)

  const maxH = Math.max(h0, h1)
  const peakScaleY = opts.peakScaleY ?? (maxH <= 8 ? 1.5 : 1.06)
  const settleScaleY = peakScaleY === 1.5 ? 1.1 : roundPx(1 + (peakScaleY - 1) * 0.2)

  return [
    {
      offset: 0,
      transform: `translate(${roundPx(l0)}px, ${roundPx(t0)}px) scaleY(1)`,
      width: `${roundPx(oldRect.width)}px`,
      height: `${roundPx(h0)}px`,
      easing: toCssCubicBezier(EASE_LIQUID_LEAD)
    },
    {
      offset: 0.42,
      transform: `translate(${roundPx(midLeft)}px, ${roundPx(midTop)}px) scaleY(${peakScaleY})`,
      width: `${roundPx(midWidth)}px`,
      height: `${roundPx(midHeight)}px`,
      easing: toCssCubicBezier(EASE_LIQUID)
    },
    {
      offset: 0.82,
      transform: `translate(${roundPx(overLeft)}px, ${roundPx(t1)}px) scaleY(${settleScaleY})`,
      width: `${roundPx(overWidth)}px`,
      height: `${roundPx(h1)}px`,
      easing: toCssCubicBezier(EASE_OUT)
    },
    {
      offset: 1,
      transform: `translate(${roundPx(l1)}px, ${roundPx(t1)}px) scaleY(1)`,
      width: `${roundPx(newRect.width)}px`,
      height: `${roundPx(h1)}px`
    }
  ]
}
