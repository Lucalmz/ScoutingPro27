import type { Router } from 'vue-router'
import { androidBridge, isAndroidShell, type AndroidBootReadyParams } from '@/utils/androidBridge'

const MORPHING_CLASS = 'sp27-boot-morphing'
const SETTLED_CLASS = 'sp27-boot-settled'
const SAFETY_TIMEOUT_MS = 6000
const DECODE_TIMEOUT_MS = 400
const AUTO_LOGIN_REDIRECT_TIMEOUT_MS = 1500
const TARGET_LOGO_POLL_TIMEOUT_MS = 800
const INSETS_TIMEOUT_MS = 400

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
 * Matches `router/index.ts`'s session check so we only wait for the LoginView -> DashboardView
 * auto-login redirect when a valid cached session is actually allowed through `beforeEach`.
 */
function hasCachedUserSession(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    const raw = localStorage.getItem('scoutingpro-user')
    if (!raw) return false
    const u = JSON.parse(raw) as { id?: unknown; token?: unknown } | null
    return Boolean(u && u.id && u.token)
  } catch {
    return false
  }
}

function waitForAutoLoginRedirect(router: Router): Promise<void> {
  if (router.currentRoute.value.name !== 'login' || !hasCachedUserSession()) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let removeAfterEach: (() => void) | null = null

    const finish = () => {
      if (settled) return
      settled = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      removeAfterEach?.()
      removeAfterEach = null
      resolve()
    }

    removeAfterEach = router.afterEach((to) => {
      if (to.name !== 'login') {
        finish()
      }
    })
    timer = setTimeout(finish, AUTO_LOGIN_REDIRECT_TIMEOUT_MS)

    // Guard in case redirect completed synchronously right before subscribing.
    if (router.currentRoute.value.name !== 'login') {
      finish()
    }
  })
}

/**
 * Ensures CSS safe-area variables (especially `--sat`) are populated before measuring
 * `.dashboard .brand-logo`; otherwise the topbar rect omits the entire status bar height.
 */
async function ensureSafeAreaInsetsApplied(): Promise<void> {
  if (typeof document === 'undefined') return
  const style = document.documentElement.style
  if (style.getPropertyValue('--sat')) return

  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), INSETS_TIMEOUT_MS)
  })

  try {
    const insets = await Promise.race([
      androidBridge.system.getInsets().catch(() => null),
      timeout,
    ])
    if (insets) {
      style.setProperty('--sat', `${insets.top}px`)
      style.setProperty('--sab', `${insets.bottom}px`)
      style.setProperty('--sal', `${insets.left}px`)
      style.setProperty('--sar', `${insets.right}px`)
      style.setProperty('--ime-inset-bottom', `${insets.imeBottom}px`)
      await nextAnimationFrame()
    }
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function waitForTargetLogo(selector: string, timeoutMs: number): Promise<HTMLImageElement | null> {
  const existing = document.querySelector(selector) as HTMLImageElement | null
  if (existing) return existing

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await nextAnimationFrame()
    const el = document.querySelector(selector) as HTMLImageElement | null
    if (el) return el
  }
  return null
}

/**
 * Synchronously adds `sp27-boot-morphing` before LoginView/DashboardView renders so the
 * target brand logo stays hidden and entrance animations are suppressed while native splash covers it.
 */
export function hideLoginLogoForBootHandoff(): void {
  if (!isAndroidShell() || typeof document === 'undefined') return
  document.documentElement.classList.add(MORPHING_CLASS)
  // Keep landing entrance animations permanently suppressed across the handoff so
  // removing `sp27-boot-morphing` never restarts card/form/header fade-ins.
  document.documentElement.classList.add(SETTLED_CLASS)
}

/**
 * Measures the active landing brand logo (`.login-brand-logo` when signed out, or
 * `.dashboard .brand-logo` when auto-logged in) after router settlement and safe-area
 * inset sync, then hands its exact CSS rect to Android's NativeSplashOverlay via
 * `system.bootReady` for a 0px native-to-WebView logo flight.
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

    await waitForAutoLoginRedirect(router)
    if (disposed) return

    await nextAnimationFrame()
    if (disposed) return

    const routeName = router.currentRoute.value.name
    const selector =
      routeName === 'dashboard'
        ? '.dashboard .brand-logo'
        : routeName === 'login'
          ? '.login-brand-logo'
          : null

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let payload: AndroidBootReadyParams = { hasTarget: false, reducedMotion }

    if (selector) {
      await ensureSafeAreaInsetsApplied()
      if (disposed) return

      const logo = await waitForTargetLogo(selector, TARGET_LOGO_POLL_TIMEOUT_MS)
      if (disposed) return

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
        clearMorphingClass()
      }
    } else {
      // Redirected straight to a non-landing route (e.g. `/event/:id` auto-join).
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
