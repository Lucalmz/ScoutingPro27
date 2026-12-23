import { ref } from 'vue'
import {
  animateVtPseudo,
  canUseViewTransition,
  clampMotionMs,
  rectFrame,
  runLocalViewTransition
} from '@/utils/viewTransition'

export interface LiquidMorphSplitOptions {
  type?: 'liquid-split' | 'liquid-expand'
  anchorEl: HTMLElement | null | (() => HTMLElement | null)
  update: () => void | Promise<void>
  pieces: () => Array<HTMLElement | null | undefined>
  duration?: number
}

export interface LiquidMorphMergeOptions {
  type?: 'liquid-merge' | 'liquid-expand'
  anchorEl: HTMLElement | null | (() => HTMLElement | null)
  update: () => void | Promise<void>
  pieces: () => Array<HTMLElement | null | undefined>
  duration?: number
}

function roundPx(value: number): number {
  const r = Math.round(value * 100) / 100
  return Object.is(r, -0) ? 0 : r
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function getVtName(el: HTMLElement): string {
  const computed = typeof getComputedStyle === 'function' ? getComputedStyle(el).viewTransitionName : ''
  const raw = computed && computed !== 'none' ? computed : el.style.viewTransitionName
  return raw && raw !== 'none' ? raw : ''
}

export function supportsVtClass(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('view-transition-class', 'liquid-piece')
  )
}

function buildBallRect(cx: number, cy: number, size: number): DOMRect {
  const half = size * 0.5
  return {
    x: roundPx(cx - half),
    y: roundPx(cy - half),
    left: roundPx(cx - half),
    top: roundPx(cy - half),
    width: roundPx(size),
    height: roundPx(size),
    right: roundPx(cx + half),
    bottom: roundPx(cy + half),
    toJSON: () => ({})
  } as DOMRect
}

export function useLiquidMorph() {
  const liquidActive = ref(false)

  async function split(options: LiquidMorphSplitOptions): Promise<void> {
    const { type = 'liquid-split', anchorEl, update, pieces, duration = 460 } = options
    const anchor = typeof anchorEl === 'function' ? anchorEl() : anchorEl
    if (!anchor || !canUseViewTransition()) {
      await update()
      return
    }

    const anchorRect = anchor.getBoundingClientRect()
    const anchorCx = anchorRect.left + anchorRect.width * 0.5
    const anchorCy = anchorRect.top + anchorRect.height * 0.5
    const anchorRadius = (typeof getComputedStyle === 'function' ? getComputedStyle(anchor).borderRadius : '') || '999px'
    const dur = clampMotionMs(duration)

    liquidActive.value = true
    await runLocalViewTransition({
      type,
      update,
      onReady: () => {
        const pieceEls = pieces().filter((el): el is HTMLElement => Boolean(el))
        for (const el of pieceEls) {
          const name = getVtName(el)
          if (!name) continue
          const newRect = el.getBoundingClientRect()
          const newCx = newRect.left + newRect.width * 0.5
          const newCy = newRect.top + newRect.height * 0.5
          const finalRadius =
            (typeof getComputedStyle === 'function' ? getComputedStyle(el).borderRadius : '') || '10px'

          const ballSize = roundPx(
            clamp(
              Math.min(
                Math.max(8, anchorRect.height),
                Math.max(8, Math.min(newRect.width, newRect.height))
              ) * 0.72,
              11,
              22
            )
          )

          // Protruding & detached round liquid ball waypoint before inflating to final piece shape
          const detachCx = anchorCx + (newCx - anchorCx) * 0.36
          const detachCy = anchorCy + (newCy - anchorCy) * 0.36
          const ballRect = buildBallRect(detachCx, detachCy, ballSize)

          animateVtPseudo(
            `::view-transition-group(${name})`,
            [
              { offset: 0, ...rectFrame(anchorRect, { borderRadius: anchorRadius }) },
              { offset: 0.3, ...rectFrame(ballRect, { borderRadius: '999px' }) },
              { offset: 1, ...rectFrame(newRect, { borderRadius: finalRadius }) }
            ],
            { duration: dur, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
          )

          animateVtPseudo(
            `::view-transition-new(${name})`,
            [
              { offset: 0, opacity: 0 },
              { offset: 0.24, opacity: 0.15 },
              { offset: 0.85, opacity: 1 },
              { offset: 1, opacity: 1 }
            ],
            { duration: dur, easing: 'linear' }
          )
        }
      },
      onFinish: () => {
        liquidActive.value = false
      }
    })
  }

  async function merge(options: LiquidMorphMergeOptions): Promise<void> {
    const { type = 'liquid-merge', anchorEl, update, pieces, duration = 360 } = options
    if (!canUseViewTransition()) {
      await update()
      return
    }

    const pieceSnapshots = pieces()
      .filter((el): el is HTMLElement => Boolean(el))
      .map((el) => ({
        name: getVtName(el),
        oldRect: el.getBoundingClientRect(),
        startRadius:
          (typeof getComputedStyle === 'function' ? getComputedStyle(el).borderRadius : '') || '10px'
      }))
      .filter((s) => Boolean(s.name))

    if (pieceSnapshots.length === 0) {
      await update()
      return
    }

    const dur = clampMotionMs(duration)
    liquidActive.value = true

    await runLocalViewTransition({
      type,
      update,
      onReady: () => {
        const anchor = typeof anchorEl === 'function' ? anchorEl() : anchorEl
        if (!anchor) return
        const anchorRect = anchor.getBoundingClientRect()
        const anchorCx = anchorRect.left + anchorRect.width * 0.5
        const anchorCy = anchorRect.top + anchorRect.height * 0.5
        const anchorRadius =
          (typeof getComputedStyle === 'function' ? getComputedStyle(anchor).borderRadius : '') || '999px'

        for (const snap of pieceSnapshots) {
          const oldCx = snap.oldRect.left + snap.oldRect.width * 0.5
          const oldCy = snap.oldRect.top + snap.oldRect.height * 0.5
          const ballSize = roundPx(
            clamp(
              Math.min(
                Math.max(8, anchorRect.height),
                Math.max(8, Math.min(snap.oldRect.width, snap.oldRect.height))
              ) * 0.72,
              11,
              22
            )
          )
          const ballCx = oldCx + (anchorCx - oldCx) * 0.58
          const ballCy = oldCy + (anchorCy - oldCy) * 0.58
          const ballRect = buildBallRect(ballCx, ballCy, ballSize)

          animateVtPseudo(
            `::view-transition-group(${snap.name})`,
            [
              { offset: 0, ...rectFrame(snap.oldRect, { borderRadius: snap.startRadius }) },
              { offset: 0.52, ...rectFrame(ballRect, { borderRadius: '999px' }) },
              { offset: 1, ...rectFrame(anchorRect, { borderRadius: anchorRadius }) }
            ],
            { duration: dur, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
          )

          animateVtPseudo(
            `::view-transition-old(${snap.name})`,
            [{ offset: 0, opacity: 1 }, { offset: 0.52, opacity: 0.75 }, { offset: 1, opacity: 0 }],
            { duration: dur, easing: 'linear' }
          )
        }
      },
      onFinish: () => {
        liquidActive.value = false
        const anchor = typeof anchorEl === 'function' ? anchorEl() : anchorEl
        if (anchor && anchor.isConnected && typeof anchor.animate === 'function') {
          try {
            anchor.animate(
              [
                { transform: 'scale(1, 1)' },
                { offset: 0.4, transform: 'scale(1.055, 0.945)' },
                { offset: 0.75, transform: 'scale(0.99, 1.015)' },
                { transform: 'scale(1, 1)' }
              ],
              { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'none' }
            )
          } catch {
            // Ignore environments without element.animate support
          }
        }
      }
    })
  }

  return {
    liquidActive,
    split,
    merge,
    supportsVtClass
  }
}
