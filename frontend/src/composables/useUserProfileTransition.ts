import { ref, nextTick } from 'vue'
import { isReducedMotionPreferred } from '@/utils/motion'
import {
  animateVtPseudo,
  claimGlobalVtEpoch,
  getGlobalVtEpoch,
  registerExternalLocalVtSkip,
  skipActiveLocalViewTransition
} from '@/utils/viewTransition'
import { buildLiquidVtCloseFrames, buildLiquidVtOpenFrames } from '@/utils/liquidDetach'

export type ProfileTransitionPhase = 'idle' | 'open' | 'close'

const isProfileTransitioning = ref(false)
const profileTransitionPhase = ref<ProfileTransitionPhase>('idle')
const lastLandingSeq = ref(0)

let transitionSeq = 0
let lastTriggerEl: HTMLElement | null = null
let safetyTimer: ReturnType<typeof setTimeout> | null = null
let activeVt: { skipTransition?: () => void } | null = null
let activePanelAnims: Animation[] = []

function cancelPanelAnims() {
  for (const anim of activePanelAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  activePanelAnims = []
}

function isMeasurableRect(rect: DOMRect | null | undefined): rect is DOMRect {
  return Boolean(
    rect &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 1 &&
    rect.height > 1
  )
}

export function supportsViewTransitionApi(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === 'function'
  )
}

function canUseProfileViewTransition(): boolean {
  if (!supportsViewTransitionApi()) return false
  if (isReducedMotionPreferred()) return false
  if (typeof document !== 'undefined' && document.hidden) return false
  return true
}

function clearSafetyTimer() {
  if (safetyTimer !== null) {
    clearTimeout(safetyTimer)
    safetyTimer = null
  }
}

function setDocumentPhaseAttrs(phase: 'open' | 'close', hasLiquidPanel = false) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.transitionType = 'user-profile'
  document.documentElement.dataset.vtScope = 'local'
  document.documentElement.dataset.profilePhase = phase
  if (hasLiquidPanel) {
    document.documentElement.dataset.profileLiquid = 'true'
  } else {
    document.documentElement.removeAttribute('data-profile-liquid')
  }
}

function clearDocumentPhaseAttrs() {
  if (typeof document === 'undefined') return
  document.documentElement.removeAttribute('data-transition-type')
  document.documentElement.removeAttribute('data-vt-scope')
  document.documentElement.removeAttribute('data-profile-phase')
  document.documentElement.removeAttribute('data-profile-liquid')
}

function setTriggerVtNames(trigger: HTMLElement | null, enabled: boolean) {
  if (!trigger) return
  trigger.style.viewTransitionName = enabled ? 'user-profile-box' : ''
  const textEl = trigger.querySelector('.username-text') as HTMLElement | null
  if (textEl) {
    textEl.style.viewTransitionName = enabled ? 'user-profile-text' : ''
  }
}

function restoreTriggerFocus() {
  if (lastTriggerEl && lastTriggerEl.isConnected && typeof lastTriggerEl.focus === 'function') {
    lastTriggerEl.focus({ preventScroll: true })
  }
  lastTriggerEl = null
}

/**
 * Coordinates shared-element open/close View Transitions for the Edit Profile modal.
 */
export function useUserProfileTransition() {
  function openProfileModal(setVisible: (val: boolean) => void, triggerEl?: HTMLElement | null) {
    const activeEl =
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement
        ? document.activeElement
        : null
    lastTriggerEl = triggerEl ?? activeEl

    const seq = ++transitionSeq
    clearSafetyTimer()

    const prevVt = activeVt
    activeVt = null
    if (prevVt) {
      try {
        prevVt.skipTransition?.()
      } catch {}
    }

    const rootRunningRouteVt =
      typeof document !== 'undefined' &&
      Boolean(document.documentElement.dataset.transitionType) &&
      document.documentElement.dataset.vtScope !== 'local'
    if (rootRunningRouteVt || !canUseProfileViewTransition()) {
      setTriggerVtNames(lastTriggerEl, false)
      isProfileTransitioning.value = false
      profileTransitionPhase.value = 'idle'
      if (!rootRunningRouteVt) {
        clearDocumentPhaseAttrs()
      }
      setVisible(true)
      lastLandingSeq.value++
      return
    }

    skipActiveLocalViewTransition()
    const vtEpoch = claimGlobalVtEpoch()

    const triggerRect =
      lastTriggerEl && lastTriggerEl.isConnected && typeof lastTriggerEl.getBoundingClientRect === 'function'
        ? lastTriggerEl.getBoundingClientRect()
        : null
    const hasMeasurableTrigger = isMeasurableRect(triggerRect)
    const triggerRadius =
      hasMeasurableTrigger && lastTriggerEl && typeof getComputedStyle === 'function'
        ? getComputedStyle(lastTriggerEl).borderRadius || '20px'
        : '20px'

    // Apply VT names synchronously before startViewTransition captures the OLD snapshot
    setTriggerVtNames(lastTriggerEl, true)
    isProfileTransitioning.value = true
    profileTransitionPhase.value = 'open'
    setDocumentPhaseAttrs('open', hasMeasurableTrigger)

    let finished = false
    const finishOpen = () => {
      if (finished || seq !== transitionSeq) return
      finished = true
      activeVt = null
      registerExternalLocalVtSkip(null)
      cancelPanelAnims()
      clearSafetyTimer()
      setTriggerVtNames(lastTriggerEl, false)
      isProfileTransitioning.value = false
      profileTransitionPhase.value = 'idle'
      if (vtEpoch === getGlobalVtEpoch()) {
        clearDocumentPhaseAttrs()
      }
      lastLandingSeq.value++
    }

    registerExternalLocalVtSkip(() => {
      const vtToSkip = activeVt
      activeVt = null
      if (vtToSkip) {
        try {
          vtToSkip.skipTransition?.()
        } catch {}
      }
      finishOpen()
    })

    safetyTimer = setTimeout(() => {
      if (seq !== transitionSeq) return
      const vtToSkip = activeVt
      activeVt = null
      if (vtToSkip) {
        try {
          vtToSkip.skipTransition?.()
        } catch {}
      }
      finishOpen()
    }, 1200)

    let callbackInvoked = false
    try {
      const vt = (document as any).startViewTransition(async () => {
        callbackInvoked = true
        setTriggerVtNames(lastTriggerEl, false)
        setVisible(true)
        await nextTick()
      })
      if (vt) {
        activeVt = vt
        Promise.resolve(vt.ready)
          .then(() => {
            if (finished || seq !== transitionSeq || vtEpoch !== getGlobalVtEpoch() || !hasMeasurableTrigger || !triggerRect) return
            const panelEl = document.querySelector('.rename-modal') as HTMLElement | null
            const endRect = panelEl ? panelEl.getBoundingClientRect() : null
            if (!panelEl || !isMeasurableRect(endRect)) return
            const panelRadius =
              typeof getComputedStyle === 'function' ? getComputedStyle(panelEl).borderRadius || '18px' : '18px'
            // Why: Matches --motion-profile-panel-in (580ms) and --motion-profile-ease-out so the modal
            // expands in one continuous deceleration while user-profile-text flies over it (620ms).
            const anim = animateVtPseudo(
              '::view-transition-group(user-profile-panel)',
              buildLiquidVtOpenFrames(triggerRect, endRect, triggerRadius, panelRadius),
              { duration: 580, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
            )
            if (anim) activePanelAnims.push(anim)

            // Why: Keep inner form snapshot hidden while user-profile-panel is still a compact spherical
            // liquid droplet (0 -> 0.26), then reveal smoothly as the detached sphere inflates into the card.
            const contentAnim = animateVtPseudo(
              '::view-transition-new(user-profile-panel)',
              [
                { offset: 0, opacity: 0 },
                { offset: 0.26, opacity: 0 },
                { offset: 0.82, opacity: 1 },
                { offset: 1, opacity: 1 }
              ],
              { duration: 580, easing: 'linear', fill: 'both' }
            )
            if (contentAnim) activePanelAnims.push(contentAnim)

            // Why: Deform the captured trigger pill downward along the droplet emission axis and snap back in recoil.
            const boxDeformAnim = animateVtPseudo(
              '::view-transition-old(user-profile-box)',
              [
                { offset: 0, transform: 'translateY(0px) scale(1, 1)', opacity: 1 },
                { offset: 0.32, transform: 'translateY(3px) scale(0.945, 1.13)', opacity: 0.92 },
                { offset: 0.62, transform: 'translateY(-1px) scale(1.028, 0.965)', opacity: 0.45 },
                { offset: 1, transform: 'translateY(0px) scale(1, 1)', opacity: 0 }
              ],
              { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'both' }
            )
            if (boxDeformAnim) activePanelAnims.push(boxDeformAnim)
          })
          .catch(() => {})
        vt.updateCallbackDone?.catch(() => {})
        Promise.resolve(vt.finished).catch(() => {}).finally(finishOpen)
      } else {
        if (!callbackInvoked) setVisible(true)
        finishOpen()
      }
    } catch {
      if (!callbackInvoked) setVisible(true)
      finishOpen()
    }
  }

  async function closeProfileModal(setVisible: (val: boolean) => void) {
    const seq = ++transitionSeq
    clearSafetyTimer()

    const prevVt = activeVt
    activeVt = null
    if (prevVt) {
      try {
        prevVt.skipTransition?.()
      } catch {}
    }

    const rootRunningRouteVtClose =
      typeof document !== 'undefined' &&
      Boolean(document.documentElement.dataset.transitionType) &&
      document.documentElement.dataset.vtScope !== 'local'
    if (rootRunningRouteVtClose || !canUseProfileViewTransition()) {
      setTriggerVtNames(lastTriggerEl, false)
      isProfileTransitioning.value = false
      profileTransitionPhase.value = 'idle'
      if (!rootRunningRouteVtClose) {
        clearDocumentPhaseAttrs()
      }
      setVisible(false)
      await nextTick()
      restoreTriggerFocus()
      return
    }

    skipActiveLocalViewTransition()
    const vtEpoch = claimGlobalVtEpoch()

    const panelEl =
      typeof document !== 'undefined' ? (document.querySelector('.rename-modal') as HTMLElement | null) : null
    const panelRect = panelEl ? panelEl.getBoundingClientRect() : null
    const triggerRect =
      lastTriggerEl && lastTriggerEl.isConnected && typeof lastTriggerEl.getBoundingClientRect === 'function'
        ? lastTriggerEl.getBoundingClientRect()
        : null
    const hasLiquidClose = isMeasurableRect(panelRect) && isMeasurableRect(triggerRect)
    const triggerRadius =
      hasLiquidClose && lastTriggerEl && typeof getComputedStyle === 'function'
        ? getComputedStyle(lastTriggerEl).borderRadius || '20px'
        : '20px'
    const panelRadius =
      panelEl && typeof getComputedStyle === 'function' ? getComputedStyle(panelEl).borderRadius || '18px' : '18px'

    isProfileTransitioning.value = true
    profileTransitionPhase.value = 'close'
    setDocumentPhaseAttrs('close', hasLiquidClose)

    if (
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement
    ) {
      document.activeElement.blur()
    }

    await nextTick()
    if (seq !== transitionSeq) return

    let finished = false
    const finishClose = () => {
      if (finished || seq !== transitionSeq) return
      finished = true
      activeVt = null
      registerExternalLocalVtSkip(null)
      cancelPanelAnims()
      clearSafetyTimer()
      setTriggerVtNames(lastTriggerEl, false)
      isProfileTransitioning.value = false
      profileTransitionPhase.value = 'idle'
      if (vtEpoch === getGlobalVtEpoch()) {
        clearDocumentPhaseAttrs()
      }
      restoreTriggerFocus()
    }

    registerExternalLocalVtSkip(() => {
      const vtToSkip = activeVt
      activeVt = null
      if (vtToSkip) {
        try {
          vtToSkip.skipTransition?.()
        } catch {}
      }
      finishClose()
    })

    safetyTimer = setTimeout(() => {
      if (seq !== transitionSeq) return
      const vtToSkip = activeVt
      activeVt = null
      if (vtToSkip) {
        try {
          vtToSkip.skipTransition?.()
        } catch {}
      }
      finishClose()
    }, 1000)

    let callbackInvoked = false
    try {
      const vt = (document as any).startViewTransition(async () => {
        callbackInvoked = true
        setVisible(false)
        setTriggerVtNames(lastTriggerEl, true)
        // Why: motion-v AnimatePresence unmounts exiting nodes in a chained microtask inside
        // exit-session.mjs when exit is undefined, so double-tick ensures .modal-overlay is gone before capture.
        await nextTick()
        await Promise.resolve()
        await nextTick()
      })
      if (vt) {
        activeVt = vt
        Promise.resolve(vt.ready)
          .then(() => {
            if (finished || seq !== transitionSeq || vtEpoch !== getGlobalVtEpoch() || !hasLiquidClose || !panelRect || !triggerRect) return
            const geomAnim = animateVtPseudo(
              '::view-transition-group(user-profile-panel)',
              buildLiquidVtCloseFrames(panelRect, triggerRect, panelRadius, triggerRadius),
              { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
            )
            if (geomAnim) activePanelAnims.push(geomAnim)
            const fadeAnim = animateVtPseudo(
              '::view-transition-group(user-profile-panel)',
              [{ opacity: 1 }, { opacity: 0 }],
              { duration: 340, easing: 'cubic-bezier(0.32, 0, 0.24, 1)', fill: 'both' }
            )
            if (fadeAnim) activePanelAnims.push(fadeAnim)
            const absorbAnim = animateVtPseudo(
              '::view-transition-new(user-profile-box)',
              [
                { offset: 0, transform: 'translateY(2px) scale(0.96, 1.08)', opacity: 0.25 },
                { offset: 0.58, transform: 'translateY(-1px) scale(1.035, 0.955)', opacity: 1 },
                { offset: 1, transform: 'translateY(0px) scale(1, 1)', opacity: 1 }
              ],
              { duration: 340, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'both' }
            )
            if (absorbAnim) activePanelAnims.push(absorbAnim)
          })
          .catch(() => {})
        vt.updateCallbackDone?.catch(() => {})
        Promise.resolve(vt.finished).catch(() => {}).finally(finishClose)
      } else {
        if (!callbackInvoked) setVisible(false)
        finishClose()
      }
    } catch {
      if (!callbackInvoked) setVisible(false)
      finishClose()
    }
  }

  function resetProfileTransition() {
    transitionSeq++
    claimGlobalVtEpoch()
    registerExternalLocalVtSkip(null)
    cancelPanelAnims()
    clearSafetyTimer()
    const vtToSkip = activeVt
    activeVt = null
    if (vtToSkip) {
      try {
        vtToSkip.skipTransition?.()
      } catch {}
    }
    setTriggerVtNames(lastTriggerEl, false)
    isProfileTransitioning.value = false
    profileTransitionPhase.value = 'idle'
    lastLandingSeq.value = 0
    lastTriggerEl = null
    clearDocumentPhaseAttrs()
  }

  return {
    isProfileTransitioning,
    profileTransitionPhase,
    lastLandingSeq,
    openProfileModal,
    closeProfileModal,
    resetProfileTransition
  }
}
