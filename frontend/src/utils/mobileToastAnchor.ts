// ============================================================
// Priority-based mobile Toast anchor manager
// Positions ToastProvider strictly below the active mobile chrome
// (MobileStatusPill on EventView, or wrapped topbar on DashboardView)
// without transitioning layout properties (compositor-only motion).
// ============================================================

export const MOBILE_TOAST_GAP_PX = 10
export const MOBILE_TOAST_TOP_VAR = '--mobile-toast-top'

interface ToastAnchorEntry {
  priority: number
  topPx: number
}

const anchors = new Map<string, ToastAnchorEntry>()

function applyHighestPriorityAnchor(): void {
  if (typeof document === 'undefined' || !document.documentElement?.style) return
  let winner: ToastAnchorEntry | null = null
  for (const entry of anchors.values()) {
    if (!winner || entry.priority >= winner.priority) {
      winner = entry
    }
  }
  if (winner) {
    document.documentElement.style.setProperty(MOBILE_TOAST_TOP_VAR, `${winner.topPx}px`)
  } else {
    document.documentElement.style.removeProperty(MOBILE_TOAST_TOP_VAR)
  }
}

export function setMobileToastAnchor(id: string, bottomPx: number, priority = 10): void {
  if (!id || !Number.isFinite(bottomPx) || bottomPx <= 0) return
  anchors.set(id, {
    priority,
    topPx: Math.ceil(bottomPx) + MOBILE_TOAST_GAP_PX
  })
  applyHighestPriorityAnchor()
}

export function clearMobileToastAnchor(id: string): void {
  if (!id || !anchors.delete(id)) return
  applyHighestPriorityAnchor()
}

export function resetMobileToastAnchorsForTesting(): void {
  anchors.clear()
  if (typeof document !== 'undefined' && document.documentElement?.style) {
    document.documentElement.style.removeProperty(MOBILE_TOAST_TOP_VAR)
  }
}
