export interface LiquidOriginPoint {
  x: number
  y: number
}

export interface LiquidTriggerSnapshot extends LiquidOriginPoint {
  el: HTMLElement | null
  rect: DOMRect | null
  borderRadius: string
  backgroundColor: string
  borderColor: string
}

interface RecordedLiquidOrigin extends LiquidOriginPoint {
  t: number
  triggerEl: WeakRef<HTMLElement> | HTMLElement | null
  triggerRect: DOMRect | null
  triggerRadius: string
  triggerBg: string
  triggerBorder: string
}

const DEFAULT_MAX_AGE_MS = 800
const TRIGGER_SELECTOR = 'button, [role="button"], a, .event-card, .po-match-card, [data-liquid-trigger]'

let lastOrigin: RecordedLiquidOrigin | null = null
let trackerInstalled = false

function resolveWeakEl(ref: WeakRef<HTMLElement> | HTMLElement | null): HTMLElement | null {
  if (!ref) return null
  if (typeof WeakRef !== 'undefined' && ref instanceof WeakRef) {
    return ref.deref() ?? null
  }
  return ref as HTMLElement
}

function captureTriggerSnapshot(target: EventTarget | null): {
  el: WeakRef<HTMLElement> | HTMLElement | null
  rect: DOMRect | null
  borderRadius: string
  backgroundColor: string
  borderColor: string
} {
  if (!target || typeof (target as Element).closest !== 'function') {
    return { el: null, rect: null, borderRadius: '10px', backgroundColor: '', borderColor: '' }
  }
  const el = (target as Element).closest(TRIGGER_SELECTOR) as HTMLElement | null
  if (!el) {
    return { el: null, rect: null, borderRadius: '10px', backgroundColor: '', borderColor: '' }
  }
  const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
  const borderRadius = style?.borderRadius || '10px'
  const backgroundColor = style?.backgroundColor || ''
  const borderColor = style?.borderBottomColor || style?.borderColor || ''
  const ref = typeof WeakRef !== 'undefined' ? new WeakRef(el) : el
  return { el: ref, rect, borderRadius, backgroundColor, borderColor }
}

function onDocumentPointerDown(event: Event): void {
  const pointer = event as Partial<PointerEvent>
  if (typeof pointer.clientX !== 'number' || typeof pointer.clientY !== 'number') return
  if (!Number.isFinite(pointer.clientX) || !Number.isFinite(pointer.clientY)) return
  const snap = captureTriggerSnapshot(event.target)
  lastOrigin = {
    x: pointer.clientX,
    y: pointer.clientY,
    t: Date.now(),
    triggerEl: snap.el,
    triggerRect: snap.rect,
    triggerRadius: snap.borderRadius,
    triggerBg: snap.backgroundColor,
    triggerBorder: snap.borderColor
  }
}

function onDocumentKeyDown(event: Event): void {
  const keyEvent = event as Partial<KeyboardEvent>
  if (
    keyEvent.key === 'Enter' ||
    keyEvent.key === ' ' ||
    keyEvent.key === 'Spacebar' ||
    keyEvent.code === 'Space'
  ) {
    lastOrigin = null
  }
}

/**
 * Installs idempotent global listeners on document to capture the latest pointer
 * activation coordinates for modal liquid-bloom origin calculations.
 * Keyboard activations (Enter/Space) clear the recorded origin so keyboard-opened
 * dialogs bloom symmetrically from their center.
 */
export function installLiquidOriginTracker(): void {
  if (trackerInstalled || typeof document === 'undefined') return
  document.addEventListener('pointerdown', onDocumentPointerDown, {
    capture: true,
    passive: true
  })
  document.addEventListener('keydown', onDocumentKeyDown, {
    capture: true,
    passive: true
  })
  trackerInstalled = true
}

/**
 * Consumes and clears the most recently recorded pointerdown origin if it is
 * within `maxAgeMs` (default 800ms). Returns null when missing or expired.
 */
export function consumeLiquidOrigin(maxAgeMs = DEFAULT_MAX_AGE_MS): LiquidOriginPoint | null {
  const recorded = lastOrigin
  lastOrigin = null
  if (!recorded) return null
  const age = Date.now() - recorded.t
  if (age < 0 || age > maxAgeMs) return null
  return { x: recorded.x, y: recorded.y }
}

function toTriggerSnapshot(recorded: RecordedLiquidOrigin | null, maxAgeMs: number): LiquidTriggerSnapshot | null {
  if (!recorded) return null
  const age = Date.now() - recorded.t
  if (age < 0 || age > maxAgeMs) return null
  const el = resolveWeakEl(recorded.triggerEl)
  const validEl = el && el.isConnected ? el : null
  const rect = validEl && typeof validEl.getBoundingClientRect === 'function'
    ? validEl.getBoundingClientRect()
    : recorded.triggerRect
  return {
    x: recorded.x,
    y: recorded.y,
    el: validEl,
    rect,
    borderRadius: recorded.triggerRadius,
    backgroundColor: recorded.triggerBg,
    borderColor: recorded.triggerBorder
  }
}

/**
 * Peeks at the most recently recorded pointerdown trigger snapshot without consuming it.
 */
export function peekLiquidTrigger(maxAgeMs = DEFAULT_MAX_AGE_MS): LiquidTriggerSnapshot | null {
  return toTriggerSnapshot(lastOrigin, maxAgeMs)
}

/**
 * Consumes and clears the most recently recorded pointerdown trigger snapshot if fresh.
 */
export function consumeLiquidTrigger(maxAgeMs = DEFAULT_MAX_AGE_MS): LiquidTriggerSnapshot | null {
  const recorded = lastOrigin
  lastOrigin = null
  return toTriggerSnapshot(recorded, maxAgeMs)
}

/**
 * Clears any recorded origin without removing document listeners.
 */
export function clearLiquidOrigin(): void {
  lastOrigin = null
}

/**
 * Removes document listeners and resets recorded state (primarily for unit tests).
 */
export function resetLiquidOriginTracker(): void {
  lastOrigin = null
  if (trackerInstalled && typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', onDocumentPointerDown, { capture: true })
    document.removeEventListener('keydown', onDocumentKeyDown, { capture: true })
  }
  trackerInstalled = false
}
