import type { Directive } from 'vue'
import { EASE_BLOOM, LIQUID_MS, SPRING_LINEAR_CARD, isReducedMotionPreferred } from '@/utils/motion'
import { consumeLiquidOrigin } from '@/utils/liquidOrigin'

export type LiquidBloomSize = 'large' | 'small'

interface BloomGeometry {
  ox: number
  oy: number
  dx: number
  dy: number
}

const OUTSIDE_OFFSET_FACTOR = 0.12
const MAX_BLOOM_ITEMS = 6
const ITEM_DURATION_MS = 400
const ITEM_BASE_DELAY_MS = 140

const activeAnimations = new WeakMap<HTMLElement, Animation[]>()
const willChangeTargets = new WeakMap<HTMLElement, HTMLElement[]>()

function getBloomEasing(): string {
  return `cubic-bezier(${EASE_BLOOM.join(', ')})`
}

function roundPx(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function computeBloomGeometry(el: HTMLElement): BloomGeometry {
  const rect = el.getBoundingClientRect()
  const width = Math.max(0, Number.isFinite(rect.width) ? rect.width : 0)
  const height = Math.max(0, Number.isFinite(rect.height) ? rect.height : 0)
  const centerX = width / 2
  const centerY = height / 2

  const origin = consumeLiquidOrigin()

  let ox = centerX
  let oy = centerY
  let dx = 0
  let dy = 0

  if (origin) {
    const left = Number.isFinite(rect.left) ? rect.left : 0
    const top = Number.isFinite(rect.top) ? rect.top : 0
    const relX = origin.x - left
    const relY = origin.y - top

    ox = clamp(relX, 0, width)
    oy = clamp(relY, 0, height)

    const isOutside = relX < 0 || relX > width || relY < 0 || relY > height
    if (isOutside) {
      dx = (relX - centerX) * OUTSIDE_OFFSET_FACTOR
      dy = (relY - centerY) * OUTSIDE_OFFSET_FACTOR
    }
  }

  return {
    ox: roundPx(ox),
    oy: roundPx(oy),
    dx: roundPx(dx),
    dy: roundPx(dy)
  }
}

function cancelBloomAnimations(el: HTMLElement): void {
  const handles = activeAnimations.get(el)
  if (handles) {
    for (const anim of handles) {
      if (anim && typeof anim.cancel === 'function') {
        anim.cancel()
      }
    }
    activeAnimations.delete(el)
  }
  const tracked = willChangeTargets.get(el)
  if (tracked) {
    for (const target of tracked) {
      target.style.removeProperty('will-change')
    }
    willChangeTargets.delete(el)
  }
}

function runCardBloom(
  el: HTMLElement,
  size: LiquidBloomSize,
  handles: Animation[],
  tracked: HTMLElement[]
): void {
  const { ox, oy, dx, dy } = computeBloomGeometry(el)
  const duration = size === 'small' ? LIQUID_MS.modalSmall : LIQUID_MS.modal

  // Pure GPU compositor FLIP-bloom from pointerdown origin using sampled damped spring
  // (avoids per-frame software clip-path circle mask rasterization across large dialog surfaces).
  el.style.transformOrigin = `${ox}px ${oy}px`
  el.style.willChange = 'transform, opacity'
  tracked.push(el)

  const keyframes: Keyframe[] = [
    {
      transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.88)`,
      opacity: 0
    },
    {
      transform: 'translate3d(0px, 0px, 0) scale(1)',
      opacity: 1
    }
  ]

  const cardAnim = el.animate(keyframes, {
    duration,
    easing: SPRING_LINEAR_CARD,
    fill: 'none'
  })
  if (cardAnim) {
    handles.push(cardAnim)
  }
}

function runChildItemsBloom(el: HTMLElement, handles: Animation[], tracked: HTMLElement[]): void {
  const items = Array.from(el.querySelectorAll<HTMLElement>('[data-bloom-item]')).slice(0, MAX_BLOOM_ITEMS)
  items.forEach((item, index) => {
    if (typeof item.animate !== 'function') return
    item.style.willChange = 'transform, opacity'
    tracked.push(item)
    const itemAnim = item.animate(
      [
        {
          transform: 'translateY(10px)',
          opacity: 0
        },
        {
          transform: 'translateY(0px)',
          opacity: 1
        }
      ],
      {
        duration: ITEM_DURATION_MS,
        delay: ITEM_BASE_DELAY_MS + index * LIQUID_MS.stagger,
        easing: getBloomEasing(),
        fill: 'both'
      }
    )
    if (itemAnim) {
      handles.push(itemAnim)
    }
  })
}

export const vLiquidBloom: Directive<HTMLElement, LiquidBloomSize | undefined> = {
  mounted(el, binding) {
    cancelBloomAnimations(el)

    const vtType = typeof document !== 'undefined' ? document.documentElement.dataset.transitionType : undefined
    if (
      isReducedMotionPreferred() ||
      el.dataset.liquidVtOpened === 'true' ||
      vtType === 'liquid-modal-open' ||
      vtType === 'user-profile'
    ) {
      return
    }

    const size: LiquidBloomSize = binding.value === 'small' ? 'small' : 'large'
    const handles: Animation[] = []
    const tracked: HTMLElement[] = []

    if (typeof el.animate === 'function') {
      runCardBloom(el, size, handles, tracked)
    } else {
      // Still consume any pending origin so an un-animated mount does not leak stale click coords.
      consumeLiquidOrigin()
    }

    if (size === 'large') {
      runChildItemsBloom(el, handles, tracked)
    }

    if (tracked.length > 0) {
      willChangeTargets.set(el, tracked)
    }

    if (handles.length > 0) {
      activeAnimations.set(el, handles)
      Promise.all(handles.map((a) => Promise.resolve(a.finished).catch(() => {}))).finally(() => {
        if (activeAnimations.get(el) === handles) {
          for (const anim of handles) {
            try { anim.cancel() } catch {}
          }
          for (const target of tracked) {
            target.style.removeProperty('will-change')
          }
          willChangeTargets.delete(el)
        }
      })
    }
  },
  beforeUnmount(el) {
    cancelBloomAnimations(el)
  },
  unmounted(el) {
    cancelBloomAnimations(el)
  }
}
