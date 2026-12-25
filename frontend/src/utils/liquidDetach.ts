import { nextTick, onBeforeUnmount, ref } from 'vue'
import {
  EASE_BLOOM,
  EASE_OUT,
  isReducedMotionPreferred
} from '@/utils/motion'
import { consumeLiquidTrigger, peekLiquidTrigger } from '@/utils/liquidOrigin'
import { clampMotionMs } from '@/utils/viewTransition'

export const MODAL_DETACH_OPEN_LARGE_MS = 380
export const MODAL_DETACH_OPEN_SMALL_MS = 300
export const MODAL_DETACH_CLOSE_MS = 240

export type LiquidDetachSize = 'large' | 'small'

export interface LiquidDetachOpenOptions {
  triggerEl?: HTMLElement | null
  getTargetEl: () => HTMLElement | null
  getBackdropEl?: () => HTMLElement | null
  update: () => void | Promise<void>
  preload?: () => Promise<unknown>
  size?: LiquidDetachSize
  vtName?: string
  backdropVtName?: string
  onFinish?: () => void
}

export interface LiquidDetachOpenResult {
  usedVt: boolean
  triggerEl: HTMLElement | null
}

export interface LiquidDetachCloseOptions {
  triggerEl: HTMLElement | null
  getTargetEl: () => HTMLElement | null
  getBackdropEl?: () => HTMLElement | null
  update: () => void | Promise<void>
  vtName?: string
  backdropVtName?: string
  restoreFocus?: boolean
  shouldAbort?: () => boolean
  onFinish?: () => void
}

const MAX_DETACH_BLOOM_ITEMS = 6

function toCssBezier(tuple: [number, number, number, number]): string {
  return `cubic-bezier(${tuple.join(', ')})`
}

function roundPx(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isRectMeasurable(rect: DOMRect | null | undefined): rect is DOMRect {
  if (!rect) return false
  return (
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 1 &&
    rect.height > 1
  )
}

function isRectVisibleInViewport(rect: DOMRect | null | undefined): rect is DOMRect {
  if (!isRectMeasurable(rect)) return false
  if (typeof window === 'undefined') return true
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 800
  return rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh
}

export function clearLiquidDetachStyles(el: HTMLElement | null | undefined): void {
  if (!el) return
  el.style.viewTransitionName = ''
  el.style.removeProperty('view-transition-class')
  el.style.removeProperty('will-change')
}

function computeAnchoredOffset(startRect: DOMRect, endRect: DOMRect): { dx: number; dy: number } {
  const sw = Math.max(4, startRect.width)
  const sh = Math.max(4, startRect.height)
  const ew = Math.max(8, endRect.width)
  const eh = Math.max(8, endRect.height)
  const startCx = startRect.left + sw * 0.5
  const startCy = startRect.top + sh * 0.5
  const endCx = endRect.left + ew * 0.5
  const endCy = endRect.top + eh * 0.5

  const dx = roundPx(clamp((startCx - endCx) * 0.12, -32, 32))
  let dy = roundPx(clamp((startCy - endCy) * 0.12, -24, 24))
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2) {
    dy = 12
  }
  return { dx, dy }
}

function computeAnchoredOrigin(startRect: DOMRect, endRect: DOMRect): string {
  const sw = Math.max(4, startRect.width)
  const sh = Math.max(4, startRect.height)
  const ew = Math.max(8, endRect.width)
  const eh = Math.max(8, endRect.height)
  const startCx = startRect.left + sw * 0.5
  const startCy = startRect.top + sh * 0.5
  const ox = roundPx(clamp(startCx - endRect.left, ew * 0.2, ew * 0.8))
  const oy = roundPx(clamp(startCy - endRect.top, eh * 0.2, eh * 0.8))
  return `${ox}px ${oy}px`
}

/**
 * Pure GPU compositor keyframes for directional lift & crisp settle on modal open.
 * Starts immediately at `opacity: 0, scale(0.94)` with a clamped directional offset toward
 * the trigger button so there is zero blank delay and zero trigger button deformation.
 */
export function buildLiquidDetachOpenFrames(
  startRect: DOMRect,
  endRect: DOMRect,
  _startRadius = '10px',
  _endRadius = '16px'
): Keyframe[] {
  const { dx, dy } = computeAnchoredOffset(startRect, endRect)
  return [
    {
      offset: 0,
      transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.94)`,
      opacity: 0
    },
    {
      offset: 1,
      transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
      opacity: 1
    }
  ]
}

/**
 * Pure GPU compositor keyframes retracting the closing modal subtly toward its trigger button.
 */
export function buildLiquidDetachCloseFrames(
  endRect: DOMRect,
  startRect: DOMRect,
  _endRadius = '16px',
  _startRadius = '10px'
): Keyframe[] {
  const { dx, dy } = computeAnchoredOffset(startRect, endRect)
  return [
    {
      offset: 0,
      transform: 'translate3d(0px, 0px, 0) scale(1, 1)',
      opacity: 1
    },
    {
      offset: 1,
      transform: `translate3d(${roundPx(dx * 0.55)}px, ${roundPx(dy * 0.55)}px, 0) scale(0.96)`,
      opacity: 0
    }
  ]
}

function resolveVtArcTrajectory(startRect: DOMRect, endRect: DOMRect) {
  const sw = Math.max(4, startRect.width)
  const sh = Math.max(4, startRect.height)
  const ew = Math.max(8, endRect.width)
  const eh = Math.max(8, endRect.height)

  const startCx = startRect.left + sw * 0.5
  const startCy = startRect.top + sh * 0.5
  const endCx = endRect.left + ew * 0.5
  const endCy = endRect.top + eh * 0.5

  const dx = endCx - startCx
  const dy = endCy - startCy

  const direction =
    Math.abs(dy) >= Math.abs(dx) * 0.62
      ? dy >= 0
        ? 'down'
        : 'up'
      : dx >= 0
        ? 'right'
        : 'left'

  const normalX = direction === 'right' ? 1 : direction === 'left' ? -1 : 0
  const normalY = direction === 'down' ? 1 : direction === 'up' ? -1 : 0
  const ballRadius = roundPx(clamp(Math.min(sw, sh) * 0.44, 11, 18))
  const cornerMargin = 8

  let span: number
  let anchorX: number
  let anchorY: number

  if (direction === 'down' || direction === 'up') {
    span = roundPx(clamp(sw * 0.44, Math.min(sw * 0.82, 22), 54))
    const halfGuard = Math.min(sw * 0.42, span * 0.5 + cornerMargin * 0.35)
    const biasedX = startCx + clamp(dx * 0.18, -sw * 0.26, sw * 0.26)
    anchorX = roundPx(clamp(biasedX, startRect.left + halfGuard, startRect.right - halfGuard))
    anchorY = roundPx(direction === 'down' ? startRect.bottom : startRect.top)
  } else {
    span = roundPx(clamp(sh * 0.58, Math.min(sh * 0.85, 18), 44))
    const halfGuard = Math.min(sh * 0.42, span * 0.5 + cornerMargin * 0.35)
    const biasedY = startCy + clamp(dy * 0.18, -sh * 0.26, sh * 0.26)
    anchorX = roundPx(direction === 'right' ? startRect.right : startRect.left)
    anchorY = roundPx(clamp(biasedY, startRect.top + halfGuard, startRect.bottom - halfGuard))
  }

  const snapDist = roundPx(ballRadius * 1.65 + 6)
  const snapCenterX = roundPx(anchorX + normalX * snapDist)
  const snapCenterY = roundPx(anchorY + normalY * snapDist)

  const flightDist = Math.hypot(endCx - snapCenterX, endCy - snapCenterY)
  const leadThrow = clamp(flightDist * 0.24, ballRadius * 1.35, 64)
  const ctrlCenterX = roundPx(snapCenterX + normalX * leadThrow)
  const ctrlCenterY = roundPx(snapCenterY + normalY * leadThrow)

  return {
    anchorX,
    anchorY,
    normalX,
    normalY,
    span,
    ballRadius,
    snapCenterX,
    snapCenterY,
    ctrlCenterX,
    ctrlCenterY,
    endCenterX: roundPx(endCx),
    endCenterY: roundPx(endCy)
  }
}

/**
 * Dedicated `::view-transition-group` frame builder for `user-profile` and `status-island` VT morphs.
 * Why: Shapes the group box through nascent button bulge -> round detached liquid sphere (`borderRadius: '999px'`)
 * -> inflating rounded cushion -> settled modal card, while keeping `frame.easing === undefined` on every
 * keyframe so a single overall deceleration curve drives continuous non-zero velocity without mid-flight stalls.
 */
export function buildLiquidVtOpenFrames(
  startRect: DOMRect,
  endRect: DOMRect,
  _startRadius = '10px',
  endRadius = '18px'
): Keyframe[] {
  const ew = Math.max(2, endRect.width)
  const eh = Math.max(2, endRect.height)
  const ex = roundPx(endRect.left)
  const ey = roundPx(endRect.top)

  const traj = resolveVtArcTrajectory(startRect, endRect)
  const ballDiam = roundPx(traj.ballRadius * 2)

  // Stage A (offset 0): nascent bulge emerging right at the button's facing anchor edge
  const bulgeW = roundPx(Math.max(ballDiam, traj.span))
  const bulgeH = roundPx(Math.max(12, ballDiam * 0.72))
  const bulgeCx = traj.anchorX + traj.normalX * (bulgeH * 0.25)
  const bulgeCy = traj.anchorY + traj.normalY * (bulgeH * 0.25)

  // Stage B (offset 0.24): protruding & detaching spherical liquid ball outside the button edge
  const ballLeft = roundPx(traj.snapCenterX - ballDiam * 0.5)
  const ballTop = roundPx(traj.snapCenterY - ballDiam * 0.5)

  // Stage C (offset 0.56): inflating round liquid cushion midway along the curved flight path
  const midCx = 0.25 * traj.snapCenterX + 0.5 * traj.ctrlCenterX + 0.25 * traj.endCenterX
  const midCy = 0.25 * traj.snapCenterY + 0.5 * traj.ctrlCenterY + 0.25 * traj.endCenterY
  const midW = roundPx(ballDiam + (ew - ballDiam) * 0.46)
  const midH = roundPx(ballDiam + (eh - ballDiam) * 0.46)
  const midRadius = `${roundPx(Math.max(parseFloat(endRadius) || 18, Math.min(midW, midH) * 0.34))}px`

  return [
    {
      offset: 0,
      transform: `translate(${roundPx(bulgeCx - bulgeW * 0.5)}px, ${roundPx(bulgeCy - bulgeH * 0.5)}px)`,
      width: `${bulgeW}px`,
      height: `${bulgeH}px`,
      borderRadius: '999px'
    },
    {
      offset: 0.24,
      transform: `translate(${ballLeft}px, ${ballTop}px)`,
      width: `${ballDiam}px`,
      height: `${ballDiam}px`,
      borderRadius: '999px'
    },
    {
      offset: 0.56,
      transform: `translate(${roundPx(midCx - midW * 0.5)}px, ${roundPx(midCy - midH * 0.5)}px)`,
      width: `${midW}px`,
      height: `${midH}px`,
      borderRadius: midRadius
    },
    {
      offset: 1,
      transform: `translate(${ex}px, ${ey}px)`,
      width: `${roundPx(ew)}px`,
      height: `${roundPx(eh)}px`,
      borderRadius: endRadius
    }
  ]
}

/**
 * Reverse VT geometry contraction: shrinks the panel back into a flying spherical liquid droplet
 * (`borderRadius: '999px'`) before merging cleanly into the trigger button box.
 */
export function buildLiquidVtCloseFrames(
  endRect: DOMRect,
  startRect: DOMRect,
  endRadius = '18px',
  startRadius = '10px'
): Keyframe[] {
  const ex = roundPx(endRect.left)
  const ey = roundPx(endRect.top)
  const ew = Math.max(2, endRect.width)
  const eh = Math.max(2, endRect.height)

  const sx = roundPx(startRect.left)
  const sy = roundPx(startRect.top)
  const sw = Math.max(2, startRect.width)
  const sh = Math.max(2, startRect.height)

  const traj = resolveVtArcTrajectory(startRect, endRect)
  const ballDiam = roundPx(traj.ballRadius * 2)
  const ballLeft = roundPx(traj.snapCenterX - ballDiam * 0.5)
  const ballTop = roundPx(traj.snapCenterY - ballDiam * 0.5)

  return [
    {
      offset: 0,
      transform: `translate(${ex}px, ${ey}px)`,
      width: `${roundPx(ew)}px`,
      height: `${roundPx(eh)}px`,
      borderRadius: endRadius
    },
    {
      offset: 0.62,
      transform: `translate(${ballLeft}px, ${ballTop}px)`,
      width: `${ballDiam}px`,
      height: `${ballDiam}px`,
      borderRadius: '999px'
    },
    {
      offset: 1,
      transform: `translate(${sx}px, ${sy}px)`,
      width: `${roundPx(sw)}px`,
      height: `${roundPx(sh)}px`,
      borderRadius: startRadius
    }
  ]
}

export function hasVisibleDetachTrigger(explicitTrigger?: HTMLElement | null): boolean {
  if (isReducedMotionPreferred()) return false
  const snapped = peekLiquidTrigger()
  const candidateEl = explicitTrigger ?? snapped?.el ?? null
  const triggerEl = candidateEl && candidateEl.isConnected ? candidateEl : null
  const startRect = triggerEl ? triggerEl.getBoundingClientRect() : (snapped?.rect ?? null)
  return isRectVisibleInViewport(startRect)
}

export async function openLiquidDetach(
  options: LiquidDetachOpenOptions,
  trackAnim?: (anim: Animation | null | undefined) => void
): Promise<LiquidDetachOpenResult> {
  const {
    triggerEl: explicitTrigger,
    getTargetEl,
    getBackdropEl,
    update,
    preload,
    size = 'large',
    onFinish
  } = options

  const snapped = peekLiquidTrigger()

  if (preload) {
    try {
      await Promise.race([preload(), new Promise<void>((r) => setTimeout(r, 400))])
    } catch {
      // Preload failure will still resolve or surface cleanly when update mounts
    }
  }

  const candidateEl = explicitTrigger ?? snapped?.el ?? null
  const triggerEl = candidateEl && candidateEl.isConnected ? candidateEl : null
  const startRect = triggerEl
    ? triggerEl.getBoundingClientRect()
    : snapped?.rect ?? null

  if (isReducedMotionPreferred() || !isRectVisibleInViewport(startRect)) {
    await update()
    onFinish?.()
    return { usedVt: false, triggerEl: null }
  }

  consumeLiquidTrigger()
  await update()
  await nextTick()

  const targetEl = getTargetEl()
  const backdropEl = getBackdropEl ? getBackdropEl() : null
  const endRect = targetEl ? targetEl.getBoundingClientRect() : null

  if (!targetEl || typeof targetEl.animate !== 'function' || !isRectMeasurable(endRect)) {
    onFinish?.()
    return { usedVt: false, triggerEl }
  }

  const dur = clampMotionMs(
    size === 'small' ? MODAL_DETACH_OPEN_SMALL_MS : MODAL_DETACH_OPEN_LARGE_MS
  )
  const activeAnims: Animation[] = []
  const trackedNodes: HTMLElement[] = [targetEl]

  targetEl.style.transformOrigin = computeAnchoredOrigin(startRect, endRect)
  targetEl.style.willChange = 'transform, opacity'

  if (backdropEl && typeof backdropEl.animate === 'function') {
    backdropEl.style.willChange = 'opacity'
    trackedNodes.push(backdropEl)
    const backdropAnim = backdropEl.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: clampMotionMs(Math.min(dur, 260)),
      easing: toCssBezier(EASE_OUT),
      fill: 'none'
    })
    if (backdropAnim) {
      activeAnims.push(backdropAnim)
      trackAnim?.(backdropAnim)
    }
  }

  const cardAnim = targetEl.animate(buildLiquidDetachOpenFrames(startRect, endRect), {
    duration: dur,
    easing: toCssBezier(EASE_BLOOM),
    fill: 'none'
  })
  if (cardAnim) {
    activeAnims.push(cardAnim)
    trackAnim?.(cardAnim)
  }

  if (size === 'large') {
    const items = Array.from(targetEl.querySelectorAll<HTMLElement>('[data-bloom-item]')).slice(
      0,
      MAX_DETACH_BLOOM_ITEMS
    )
    items.forEach((item, index) => {
      if (typeof item.animate !== 'function') return
      item.style.willChange = 'transform, opacity'
      trackedNodes.push(item)
      const itemAnim = item.animate(
        [
          { transform: 'translate3d(0, 6px, 0)', opacity: 0 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 }
        ],
        {
          duration: 260,
          delay: 70 + index * 35,
          easing: toCssBezier(EASE_BLOOM),
          fill: 'both'
        }
      )
      if (itemAnim) {
        activeAnims.push(itemAnim)
        trackAnim?.(itemAnim)
      }
    })
  }

  void Promise.all(
    activeAnims.map((a) => Promise.resolve(a.finished).catch(() => {}))
  ).finally(() => {
    // Cancel finished fill:'both' animations so elements do not keep permanent transform containing blocks.
    for (const anim of activeAnims) {
      if (anim !== cardAnim) {
        try { anim.cancel() } catch {}
      }
    }
    for (const node of trackedNodes) {
      node.style.removeProperty('will-change')
    }
    targetEl.style.removeProperty('transform-origin')
    onFinish?.()
  })

  return { usedVt: true, triggerEl }
}

export async function closeLiquidDetach(
  options: LiquidDetachCloseOptions,
  trackAnim?: (anim: Animation | null | undefined) => void
): Promise<boolean> {
  const {
    triggerEl,
    getTargetEl,
    getBackdropEl,
    update,
    restoreFocus = true,
    shouldAbort,
    onFinish
  } = options

  const targetEl = getTargetEl()
  const backdropEl = getBackdropEl ? getBackdropEl() : null
  const endRect = targetEl ? targetEl.getBoundingClientRect() : null
  const startRect = triggerEl && triggerEl.isConnected ? triggerEl.getBoundingClientRect() : null

  const canReverse = Boolean(
    !isReducedMotionPreferred() &&
      triggerEl &&
      triggerEl.isConnected &&
      targetEl &&
      typeof targetEl.animate === 'function' &&
      isRectMeasurable(endRect) &&
      isRectVisibleInViewport(startRect)
  )

  if (!canReverse || !triggerEl || !targetEl || !endRect || !startRect) {
    await update()
    if (restoreFocus && triggerEl && triggerEl.isConnected && typeof triggerEl.focus === 'function') {
      triggerEl.focus({ preventScroll: true })
    }
    onFinish?.()
    return false
  }

  const dur = clampMotionMs(MODAL_DETACH_CLOSE_MS)
  const activeAnims: Animation[] = []

  targetEl.style.transformOrigin = computeAnchoredOrigin(startRect, endRect)
  targetEl.style.willChange = 'transform, opacity'

  const cardAnim = targetEl.animate(buildLiquidDetachCloseFrames(endRect, startRect), {
    duration: dur,
    easing: toCssBezier(EASE_OUT),
    fill: 'forwards'
  })
  if (cardAnim) {
    activeAnims.push(cardAnim)
    trackAnim?.(cardAnim)
  }

  if (backdropEl && typeof backdropEl.animate === 'function') {
    backdropEl.style.willChange = 'opacity'
    const backdropAnim = backdropEl.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: dur,
      easing: toCssBezier(EASE_OUT),
      fill: 'forwards'
    })
    if (backdropAnim) {
      activeAnims.push(backdropAnim)
      trackAnim?.(backdropAnim)
    }
  }

  if (activeAnims.length > 0) {
    await Promise.all(activeAnims.map((a) => Promise.resolve(a.finished).catch(() => {})))
  }

  for (const anim of activeAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  targetEl.style.removeProperty('will-change')
  targetEl.style.removeProperty('transform-origin')
  if (backdropEl) backdropEl.style.removeProperty('will-change')

  if (shouldAbort?.()) {
    onFinish?.()
    return false
  }

  await update()
  if (restoreFocus && triggerEl.isConnected && typeof triggerEl.focus === 'function') {
    triggerEl.focus({ preventScroll: true })
  }
  onFinish?.()
  return true
}

/**
 * Composable managing pure-compositor directional lift & crisp settle modal open/close lifecycle with interruption safety.
 */
export function useLiquidDetach(options: { vtName?: string; backdropVtName?: string } = {}) {
  const isDetachActive = ref(false)
  const openedWithVt = ref(false)
  const rememberedTrigger = ref<HTMLElement | null>(null)
  let activeAnims: Animation[] = []
  let seq = 0

  function cancelTrackedAnims() {
    for (const anim of activeAnims) {
      if (anim && typeof anim.cancel === 'function') {
        anim.cancel()
      }
    }
    activeAnims = []
  }

  function trackAnim(anim: Animation | null | undefined) {
    if (anim) activeAnims.push(anim)
  }

  async function open(
    openOpts: Omit<LiquidDetachOpenOptions, 'vtName' | 'backdropVtName'>
  ): Promise<LiquidDetachOpenResult> {
    const token = ++seq
    cancelTrackedAnims()
    const willDetach = hasVisibleDetachTrigger(openOpts.triggerEl)
    isDetachActive.value = true
    openedWithVt.value = willDetach
    const res = await openLiquidDetach(
      {
        ...openOpts,
        vtName: options.vtName,
        backdropVtName: options.backdropVtName,
        onFinish: () => {
          if (token === seq) {
            isDetachActive.value = false
          }
          openOpts.onFinish?.()
        }
      },
      trackAnim
    )
    if (token === seq) {
      openedWithVt.value = res.usedVt
      rememberedTrigger.value = res.triggerEl
      if (!res.usedVt) {
        isDetachActive.value = false
      }
    }
    return res
  }

  async function close(
    closeOpts: Omit<LiquidDetachCloseOptions, 'triggerEl' | 'vtName' | 'backdropVtName'>
  ): Promise<boolean> {
    const token = ++seq
    cancelTrackedAnims()
    const triggerEl = rememberedTrigger.value
    rememberedTrigger.value = null
    openedWithVt.value = false

    if (!triggerEl) {
      isDetachActive.value = false
      await closeOpts.update()
      closeOpts.onFinish?.()
      return false
    }

    isDetachActive.value = true
    const usedVt = await closeLiquidDetach(
      {
        ...closeOpts,
        triggerEl,
        vtName: options.vtName,
        backdropVtName: options.backdropVtName,
        shouldAbort: () => token !== seq,
        onFinish: () => {
          if (token === seq) {
            isDetachActive.value = false
          }
          closeOpts.onFinish?.()
        }
      },
      trackAnim
    )
    if (token === seq && !usedVt) {
      isDetachActive.value = false
    }
    return usedVt
  }

  function reset() {
    seq++
    cancelTrackedAnims()
    clearLiquidDetachStyles(rememberedTrigger.value)
    rememberedTrigger.value = null
    openedWithVt.value = false
    isDetachActive.value = false
  }

  onBeforeUnmount(() => {
    reset()
  })

  return {
    isDetachActive,
    openedWithVt,
    rememberedTrigger,
    open,
    close,
    reset
  }
}
