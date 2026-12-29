import type { Router } from 'vue-router'
import { androidBridge, isAndroidShell, type AndroidBootReadyParams } from '@/utils/androidBridge'

const MORPHING_CLASS = 'sp27-boot-morphing'
const SETTLED_CLASS = 'sp27-boot-settled'
const SAFETY_TIMEOUT_MS = 6000
const DECODE_TIMEOUT_MS = 400

function nextAnimationFrame(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve())
  })
}

async function waitForImageDecode(img: HTMLImageElement): Promise<void> {
  if (typeof img.decode !== 'function') return
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, DECODE_TIMEOUT_MS)
  })
  await Promise.race([img.decode().catch(() => {}), timeout]).finally(() => {
    if (timer !== null) clearTimeout(timer)
  })
}

/**
 * Synchronously adds `sp27-boot-morphing` before LoginView renders so `.login-brand-logo`
 * stays hidden and `.login-card` skips its entry translation while the native splash covers it.
 */
export function hideLoginLogoForBootHandoff(): void {
  if (!isAndroidShell() || typeof document === 'undefined') return
  document.documentElement.classList.add(MORPHING_CLASS)
  // Keep login card entrance animations permanently suppressed across the handoff so
  // removing `sp27-boot-morphing` never restarts `login-card-enter` / `tactical-stagger-rise`.
  document.documentElement.classList.add(SETTLED_CLASS)
}

/**
 * Measures LoginView's real `.login-brand-logo` CSS rect after router mount and hands it
 * to Android's NativeSplashOverlay via `system.bootReady` for a 0px native-to-WebView logo flight.
 * Returns a cleanup function for `onBeforeUnmount`.
 */
export function runAndroidBootHandoff(router: Router): () => void {
  if (!isAndroidShell() || typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {}
  }

  let disposed = false
  let safetyTimer: ReturnType<typeof setTimeout> | null = null
  let unsubFinished: (() => void) | null = null

  const clearMorphingClass = () => {
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer)
      safetyTimer = null
    }
    if (unsubFinished) {
      unsubFinished()
      unsubFinished = null
    }
    document.documentElement.classList.remove(MORPHING_CLASS)
  }

  unsubFinished = androidBridge.on('system.bootSplashFinished', () => {
    clearMorphingClass()
  })
  // Hard fallback in case native fails to emit `system.bootSplashFinished` (e.g. renderer reset).
  safetyTimer = setTimeout(clearMorphingClass, SAFETY_TIMEOUT_MS)

  const sendReady = async () => {
    if (router && typeof router.isReady === 'function') {
      await router.isReady().catch(() => {})
    }
    if (disposed) return

    await nextAnimationFrame()
    if (disposed) return

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const logo = document.querySelector('.login-brand-logo') as HTMLImageElement | null
    let payload: AndroidBootReadyParams = { hasTarget: false, reducedMotion }

    if (logo) {
      await waitForImageDecode(logo)
      if (disposed) return
      await nextAnimationFrame()
      if (disposed) return

      const r = logo.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        payload = {
          hasTarget: true,
          reducedMotion,
          targetRect: {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            dpr: window.devicePixelRatio || 1,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
          },
        }
      } else {
        clearMorphingClass()
      }
    } else {
      // No login logo target (e.g. cached session redirected straight to /dashboard).
      clearMorphingClass()
    }

    try {
      await androidBridge.system.bootReady(payload)
    } catch {
      // If bridge call fails (e.g. non-attached test env), never leave the logo stuck hidden.
      clearMorphingClass()
    }
  }

  void sendReady()

  return () => {
    disposed = true
    clearMorphingClass()
  }
}
