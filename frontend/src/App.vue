<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { MotionConfig } from 'motion-v'
import { i18n } from '@/i18n'
import ToastProvider from '@/components/ToastProvider.vue'
import ConfirmModal from '@/components/common/ConfirmModal.vue'
import InboxWidget from '@/components/common/InboxWidget.vue'
import AppUpdateModal from '@/components/common/AppUpdateModal.vue'
import AppUpdateReadyPill from '@/components/common/AppUpdateReadyPill.vue'
import { useInboxStore } from '@/stores/inbox'
import { useToastStore } from '@/stores/toast'
import { useScoutAllianceHalo } from '@/composables/useScoutAllianceHalo'
import { useAppUpdater } from '@/composables/useAppUpdater'
import { isDesktopHost } from '@/services/photoStorage'
import { isAndroidShell } from '@/utils/androidBridge'
import { hideLoginLogoForBootHandoff, runAndroidBootHandoff } from '@/utils/androidBootHandoff'

const inboxStore = useInboxStore()
const toastStore = useToastStore()
const router = useRouter()
const { scoutAllianceHalo } = useScoutAllianceHalo()
const { runSilentBackgroundUpdateCheck } = useAppUpdater()
const tGlobal = (key: string, params?: Record<string, unknown>) =>
  params ? String(i18n.global.t(key, params)) : String(i18n.global.t(key))

const isViewTransitionSupported = typeof document !== 'undefined' && 'startViewTransition' in document
const isAndroid = isAndroidShell()
if (isAndroid) {
  hideLoginLogoForBootHandoff()
}
const bootActive = ref(!isAndroid)

let isUnmounted = false
let bootOverlayTimer: ReturnType<typeof setTimeout> | null = null
let splashCleanupTimer: ReturnType<typeof setTimeout> | null = null
let splashRafId: number | null = null
let bgUpdateTimer: ReturnType<typeof setTimeout> | null = null
let cleanupVisualViewport: (() => void) | null = null
let cleanupBootHandoff: (() => void) | null = null

function attachVisualViewportImeSync() {
  if (typeof window === 'undefined' || !window.visualViewport || isAndroidShell()) return
  const vv = window.visualViewport
  const update = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
    document.documentElement.style.setProperty('--ime-inset-bottom', kb > 100 ? `${kb}px` : '0px')
  }
  vv.addEventListener('resize', update, { passive: true })
  vv.addEventListener('scroll', update, { passive: true })
  update()
  cleanupVisualViewport = () => {
    vv.removeEventListener('resize', update)
    vv.removeEventListener('scroll', update)
    document.documentElement.style.setProperty('--ime-inset-bottom', '0px')
  }
}

async function dismissWebBootSplash() {
  if (typeof document === 'undefined') return
  const splash = document.getElementById('web-boot-splash')
  if (!splash) return

  if (router && typeof router.isReady === 'function') {
    await router.isReady().catch(() => {})
  }
  if (isUnmounted) return

  const startFade = () => {
    if (isUnmounted || !splash.isConnected) return

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (prefersReducedMotion) {
      splash.remove()
      return
    }

    let cleaned = false
    const finalizeRemoval = (e?: Event) => {
      if (e && e.target !== splash) return
      if (cleaned) return
      cleaned = true
      if (splashCleanupTimer !== null) {
        clearTimeout(splashCleanupTimer)
        splashCleanupTimer = null
      }
      splash.removeEventListener('transitionend', finalizeRemoval)
      splash.remove()
    }

    splash.addEventListener('transitionend', finalizeRemoval)
    splash.classList.add('is-fading')
    splashCleanupTimer = setTimeout(finalizeRemoval, 280)
  }

  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    splashRafId = window.requestAnimationFrame(() => {
      splashRafId = null
      startFade()
    })
  } else {
    startFade()
  }
}

onMounted(() => {
  attachVisualViewportImeSync()
  if (import.meta.env.MODE !== 'test' && (isDesktopHost() || isAndroidShell())) {
    bgUpdateTimer = setTimeout(() => {
      bgUpdateTimer = null
      void runSilentBackgroundUpdateCheck({
        onAndroidUpdateAvailable: (version) => {
          toastStore.showToast(tGlobal('app_update.toast_available', { version }), 'info')
        },
        onDesktopUpdateReady: (version) => {
          toastStore.showToast(tGlobal('app_update.toast_ready', { version }), 'info', 4500)
        },
        onDesktopUpdateFallback: (version) => {
          toastStore.showToast(tGlobal('app_update.toast_available', { version }), 'info')
        }
      })
    }, 2500)
  }
  if (isAndroid) {
    // Why: Android's NativeSplashOverlay already owns the full-screen #0B0E10 splash and
    // executes the 0px logo flight itself; drop the legacy HTML splash immediately and report
    // LoginView's measured `.login-brand-logo` rect.
    document.getElementById('web-boot-splash')?.remove()
    cleanupBootHandoff = runAndroidBootHandoff(router)
    return
  }
  void dismissWebBootSplash()
  bootOverlayTimer = setTimeout(() => {
    bootActive.value = false
    bootOverlayTimer = null
  }, 480)
})

onBeforeUnmount(() => {
  isUnmounted = true
  cleanupBootHandoff?.()
  cleanupBootHandoff = null
  cleanupVisualViewport?.()
  cleanupVisualViewport = null
  if (bgUpdateTimer !== null) {
    clearTimeout(bgUpdateTimer)
    bgUpdateTimer = null
  }
  if (bootOverlayTimer !== null) {
    clearTimeout(bootOverlayTimer)
    bootOverlayTimer = null
  }
  if (splashCleanupTimer !== null) {
    clearTimeout(splashCleanupTimer)
    splashCleanupTimer = null
  }
  if (splashRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(splashRafId)
    splashRafId = null
  }
})

watch(() => inboxStore.messages.length, (newLen, oldLen) => {
  if (newLen > oldLen) {
    const latest = inboxStore.messages[0]
    if (latest && !latest.read) {
      toastStore.showToast(`New message: ${latest.title}`, 'info')
    }
  }
})
</script>

<template>
  <MotionConfig reduced-motion="user">
    <div class="ambient-halo-stage" aria-hidden="true">
      <div class="ambient-halo-layer is-default" :class="{ active: scoutAllianceHalo === 'none' }"></div>
      <div class="ambient-halo-layer is-red" :class="{ active: scoutAllianceHalo === 'red' }"></div>
      <div class="ambient-halo-layer is-blue" :class="{ active: scoutAllianceHalo === 'blue' }"></div>
    </div>
    <ToastProvider />
    <ConfirmModal />
    <!-- Minimal non-blocking boot line (no text) -->
    <div v-if="bootActive" class="tactical-boot-overlay" aria-hidden="true">
      <div class="tactical-boot-scanline"></div>
    </div>
    <div class="router-view-container">
      <router-view v-slot="{ Component, route }">
        <transition 
          :name="isViewTransitionSupported ? 'none' : 'page'" 
          :css="!isViewTransitionSupported"
          :mode="isViewTransitionSupported ? undefined : 'out-in'">
          <component :is="Component" :key="(route.name === 'event' || route.name === 'team-detail') ? 'event-view' : route.path" />
        </transition>
      </router-view>
    </div>
    <Teleport to="body">
      <InboxWidget />
      <AppUpdateModal v-if="isDesktopHost() || isAndroidShell()" />
      <AppUpdateReadyPill v-if="isDesktopHost()" />
    </Teleport>
  </MotionConfig>
</template>

<style>
/* Global styles are in assets/main.css */

.page-enter-active,
.page-leave-active {
  transition: opacity var(--motion-duration-page) var(--motion-ease-page),
              transform var(--motion-duration-page) var(--motion-ease-page);
}

.page-enter-from {
  opacity: 0;
  transform: translate3d(24px, 0, 0) scale(0.994);
}

.page-leave-to {
  opacity: 0;
  transform: translate3d(-20px, 0, 0) scale(0.996);
}

:root {
  view-transition-name: none;
}

.router-view-container {
  view-transition-name: page-view;
  min-height: 100vh;
  width: 100%;
}

/* Allow rapid taps/clicks to pass through VT snapshot overlays so <html> never swallows input */
::view-transition,
::view-transition-group(*) {
  pointer-events: none;
}

/* InboxWidget: captured by View Transitions but stays completely static and single-layered (zero glow-doubling) */
::view-transition-group(inbox-widget) {
  animation: none !important;
  z-index: 99999;
}
::view-transition-old(inbox-widget) {
  display: none !important;
}
::view-transition-new(inbox-widget) {
  animation: none !important;
  opacity: 1 !important;
  mix-blend-mode: normal !important;
}

/* ToastProvider: stays static above page-view during root/shared route View Transitions */
::view-transition-group(toast-layer) {
  animation: none !important;
  z-index: 99998;
  pointer-events: none;
}
::view-transition-old(toast-layer) {
  display: none !important;
}
::view-transition-new(toast-layer) {
  animation: none !important;
  opacity: 1 !important;
  mix-blend-mode: normal !important;
}

/* View Transitions API Animations */
::view-transition-group(*),
::view-transition-old(*),
::view-transition-new(*) {
  animation-duration: var(--motion-duration-page);
  animation-timing-function: var(--motion-ease-page);
}

[data-direction='forward']::view-transition-new(page-view) {
  animation-name: slide-from-right;
  animation-duration: 440ms;
  animation-timing-function: var(--motion-ease-bloom);
}
[data-direction='forward']::view-transition-old(page-view) {
  animation-name: slide-to-left;
  animation-duration: 280ms;
  animation-timing-function: var(--motion-ease-out);
}
[data-direction='back']::view-transition-new(page-view) {
  animation-name: slide-from-left;
  animation-duration: 440ms;
  animation-timing-function: var(--motion-ease-bloom);
}
[data-direction='back']::view-transition-old(page-view) {
  animation-name: slide-to-right;
  animation-duration: 280ms;
  animation-timing-function: var(--motion-ease-out);
}
[data-direction='fade']::view-transition-old(page-view) {
  animation-name: fade-out;
}
[data-direction='fade']::view-transition-new(page-view) {
  animation-name: fade-in;
}

/* Shared Dashboard <-> Event card-to-page Solid-Liquid expansion */
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .event-stage-shell {
  view-transition-name: event-card-shell;
}

/* Keep EventView internal regions inside event-card-shell during Dashboard <-> EventView shared flight */
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .topbar,
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .topbar-right,
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .tab-bar,
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .tab-indicator,
html[data-transition-type='shared']:not([data-vt-scope='local']) .event-view .tab-content {
  view-transition-name: none !important;
}

::view-transition-group(event-card-shell) {
  z-index: 20;
  overflow: clip;
  background: var(--background);
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-bloom);
}

[data-direction='back']::view-transition-group(event-card-shell) {
  animation-duration: 460ms;
  animation-timing-function: var(--motion-ease-liquid);
}

/* Keep ::view-transition-group(event-card-shell) composited with spring timing without per-frame border-radius rasterization */
::view-transition-image-pair(event-card-shell) {
  overflow: clip;
  border-radius: 12px;
}

::view-transition-old(event-card-shell),
::view-transition-new(event-card-shell) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  mix-blend-mode: normal;
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-spring-smooth);
}

[data-direction='back']::view-transition-old(event-card-shell),
[data-direction='back']::view-transition-new(event-card-shell) {
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-liquid);
}

/* If a shared element is transitioning, tone down and recede the non-selected page-view underneath */
[data-transition-type='shared']::view-transition-group(page-view) {
  z-index: 1;
}
[data-transition-type='shared']::view-transition-old(page-view) {
  animation-name: shared-page-recede;
  animation-duration: 360ms;
  animation-timing-function: var(--motion-ease-out);
}
[data-transition-type='shared']::view-transition-new(page-view) {
  animation-name: shared-page-reveal;
  animation-duration: 520ms;
  animation-timing-function: var(--motion-ease-bloom);
}

@keyframes shared-page-recede {
  from {
    opacity: 1;
    transform: scale(1);
  }
  to {
    opacity: 0;
    transform: scale(0.975);
  }
}

@keyframes shared-page-reveal {
  from {
    opacity: 0;
    transform: scale(0.985);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes slide-from-right {
  from {
    transform: translate3d(32px, 0, 0) scale(0.988);
    opacity: 0;
  }
  to {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 1;
  }
}

@keyframes slide-to-left {
  to {
    transform: translate3d(-24px, 0, 0) scale(0.992);
    opacity: 0;
  }
}

@keyframes slide-from-left {
  from {
    transform: translate3d(-32px, 0, 0) scale(0.988);
    opacity: 0;
  }
  to {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 1;
  }
}

@keyframes slide-to-right {
  to {
    transform: translate3d(24px, 0, 0) scale(0.992);
    opacity: 0;
  }
}

@keyframes fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes fade-out {
  from { opacity: 1; }
  to { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  ::view-transition-group(*),
  ::view-transition-image-pair(*),
  ::view-transition-old(*),
  ::view-transition-new(*) {
    animation: none !important;
  }
}

/* EventView Staggered Entrance and Exit (Native View Transitions - 核心保留并调优) */
::view-transition-group(event-topbar),
::view-transition-group(event-tabs),
::view-transition-group(event-content),
::view-transition-group(event-status) {
  z-index: 30;
}

::view-transition-new(event-topbar),
::view-transition-new(event-tabs),
::view-transition-new(event-content),
::view-transition-new(event-status),
::view-transition-old(event-topbar),
::view-transition-old(event-tabs),
::view-transition-old(event-content),
::view-transition-old(event-status) {
  animation-duration: var(--motion-duration-page);
  animation-timing-function: var(--motion-ease-bloom);
  animation-fill-mode: both;
}

::view-transition-group(event-card-title) {
  z-index: 9999;
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-spring-smooth);
}

[data-direction='back']::view-transition-group(event-card-title),
[data-direction='back']::view-transition-old(event-card-title),
[data-direction='back']::view-transition-new(event-card-title) {
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-liquid);
}

::view-transition-image-pair(event-card-title) {
  overflow: clip;
}

/* The title snapshot keeps its aspect ratio, stays anchored to the text's left edge,
   and cross-fades on the exact same duration/easing as the group travel so the two
   text boxes always line up smoothly in both directions. */
::view-transition-old(event-card-title),
::view-transition-new(event-card-title) {
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: left center;
  overflow: clip;
  mix-blend-mode: normal;
  animation-duration: 540ms;
  animation-timing-function: var(--motion-ease-spring-smooth);
}

/* Prevent router container, Inbox FAB, and EventView sections from participating in or overlapping
   user-profile modal transitions. */
html[data-transition-type='user-profile'] .router-view-container,
html[data-transition-type='user-profile'] .inbox-widget,
html[data-transition-type='user-profile'] .toast-container,
html[data-transition-type='user-profile'] .event-view .topbar,
html[data-transition-type='user-profile'] .event-view .event-name,
html[data-transition-type='user-profile'] .event-view .topbar-right,
html[data-transition-type='user-profile'] .event-view .tab-bar,
html[data-transition-type='user-profile'] .event-view .tab-content {
  view-transition-name: none !important;
}

/* Local View Transitions (tab-switch / liquid-*) isolate page-level shells so the rest
   of the UI stays interactive and uncaptured. */
html[data-vt-scope='local'] .router-view-container,
html[data-vt-scope='local'] .inbox-widget,
html[data-vt-scope='local'] .toast-container,
html[data-vt-scope='local'] .event-view .topbar,
html[data-vt-scope='local'] .event-view .event-name,
html[data-vt-scope='local'] .event-view .topbar-right,
html[data-vt-scope='local'] .dashboard .event-name,
html[data-vt-scope='local'] .event-view .tab-bar,
html[data-vt-scope='local'] .event-view .tab-content {
  view-transition-name: none !important;
}

/* Why: user-profile VT sets data-vt-scope='local' to isolate page shells while still pairing
   the topbar profile pill & username text with RenameModal's .input-text-morph. */
html[data-vt-scope='local']:not([data-transition-type='user-profile']) .event-view .user-profile-btn,
html[data-vt-scope='local']:not([data-transition-type='user-profile']) .event-view .username-text,
html[data-vt-scope='local']:not([data-transition-type='user-profile']) .dashboard .user-profile-btn,
html[data-vt-scope='local']:not([data-transition-type='user-profile']) .dashboard .username-text {
  view-transition-name: none !important;
}

html[data-vt-scope='local']:not([data-transition-type='liquid-expand']) .status-pill,
html[data-vt-scope='local']:not([data-transition-type='liquid-expand']) .hud-popover {
  view-transition-name: none !important;
}

/* Liquid VT group & snapshot rules (WAAPI takes over group geometry; no descendant space on :root) */
html[data-vt-scope='local']::view-transition-group(status-island) {
  background: var(--popover);
}

html[data-vt-scope='local']::view-transition-group(status-island),
html[data-vt-scope='local']::view-transition-group(alliance-pick-flight),
html[data-vt-scope='local']::view-transition-group(*.liquid-piece) {
  animation: none;
  overflow: clip;
}

html[data-vt-scope='local']::view-transition-old(status-island),
html[data-vt-scope='local']::view-transition-new(status-island),
html[data-vt-scope='local']::view-transition-old(alliance-pick-flight),
html[data-vt-scope='local']::view-transition-new(alliance-pick-flight),
html[data-vt-scope='local']::view-transition-old(*.liquid-piece),
html[data-vt-scope='local']::view-transition-new(*.liquid-piece) {
  width: 100%;
  height: 100%;
  object-fit: none;
  object-position: left center;
  mix-blend-mode: normal;
}

html[data-vt-scope='local']::view-transition-old(status-island),
html[data-vt-scope='local']::view-transition-new(status-island) {
  object-position: top center;
}

/* Local View Transitions isolate page-level shells so the rest of the UI stays interactive. */

/* Image zoom shared VT + backdrop */
html[data-vt-scope='local']::view-transition-group(image-zoom-backdrop) {
  animation: none;
  z-index: 9015;
}
html[data-vt-scope='local']::view-transition-old(image-zoom-backdrop),
html[data-vt-scope='local']::view-transition-new(image-zoom-backdrop) {
  animation: none;
  width: 100%;
  height: 100%;
  mix-blend-mode: normal;
}
html[data-vt-scope='local']::view-transition-group(*.image-zoom-piece) {
  overflow: clip;
  z-index: 9020;
}
html[data-vt-scope='local']::view-transition-old(*.image-zoom-piece),
html[data-vt-scope='local']::view-transition-new(*.image-zoom-piece) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  mix-blend-mode: normal;
}

/* ScoutingForm Single <-> Alliance uses pure FLIP + GPU clip-path in ScoutingForm.vue (no VT bitmap capture) */

[data-direction='forward']::view-transition-new(event-topbar) {
  animation-name: slide-down-fade-in;
  animation-delay: var(--motion-page-stagger);
}
[data-direction='forward']::view-transition-new(event-status) {
  animation-name: slide-from-left-fade-in;
  animation-delay: calc(var(--motion-page-stagger) * 2);
}
[data-direction='forward']::view-transition-new(event-tabs) {
  animation-name: slide-from-right-fade-in;
  animation-delay: calc(var(--motion-page-stagger) * 3);
}
[data-direction='forward']::view-transition-new(event-content) {
  animation-name: slide-up-fade-in;
  animation-delay: calc(var(--motion-page-stagger) * 4);
}

[data-direction='back']::view-transition-old(event-topbar) {
  animation-name: slide-up-fade-out;
  animation-delay: 0ms;
}
[data-direction='back']::view-transition-old(event-status) {
  animation-name: slide-to-left-fade-out;
  animation-delay: var(--motion-page-stagger);
}
[data-direction='back']::view-transition-old(event-tabs) {
  animation-name: slide-to-right-fade-out;
  animation-delay: calc(var(--motion-page-stagger) * 2);
}
[data-direction='back']::view-transition-old(event-content) {
  animation-name: slide-down-fade-out;
  animation-delay: calc(var(--motion-page-stagger) * 3);
}

@keyframes slide-down-fade-in {
  from {
    transform: translateY(-32px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

@keyframes slide-up-fade-in {
  from {
    transform: translateY(32px);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

@keyframes slide-from-left-fade-in {
  from {
    transform: translateX(-40px);
    opacity: 0;
  }
  to {
    transform: translateX(0);
    opacity: 1;
  }
}

@keyframes slide-from-right-fade-in {
  from {
    transform: translateX(40px);
    opacity: 0;
  }
  to {
    transform: translateX(0);
    opacity: 1;
  }
}

@keyframes slide-up-fade-out {
  from {
    transform: translateY(0);
    opacity: 1;
  }
  to {
    transform: translateY(-32px);
    opacity: 0;
  }
}

@keyframes slide-down-fade-out {
  from {
    transform: translateY(0);
    opacity: 1;
  }
  to {
    transform: translateY(32px);
    opacity: 0;
  }
}

@keyframes slide-to-left-fade-out {
  from {
    transform: translateX(0);
    opacity: 1;
  }
  to {
    transform: translateX(-40px);
    opacity: 0;
  }
}

@keyframes slide-to-right-fade-out {
  from {
    transform: translateX(0);
    opacity: 1;
  }
  to {
    transform: translateX(40px);
    opacity: 0;
  }
}

/* EventView tab transitions are pure GPU CSS + KeepAlive in EventView.vue / EventView.css (no VT bitmap capture) */

/* ==============================================================
   Minimal boot line (non-blocking, no text)
   ============================================================== */
.tactical-boot-overlay {
  position: fixed;
  inset: 0;
  z-index: 99990;
  pointer-events: none;
  overflow: hidden;
  animation: boot-overlay-fade var(--motion-duration-slow) var(--motion-ease-out) forwards;
}

.tactical-boot-scanline {
  position: absolute;
  left: 0;
  right: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--primary) 40%, transparent) 50%, transparent 100%);
  animation: tactical-scanline-sweep var(--motion-duration-slow) var(--motion-ease-out) forwards;
}

@keyframes boot-overlay-fade {
  0% { opacity: 1; }
  70% { opacity: 1; }
  100% { opacity: 0; }
}

/* Why: During Android native splash handoff, hide whichever landing brand logo
   (LoginView center logo or DashboardView top-left logo on auto-login) is the flight
   target until NativeSplashOverlay lands on its exact pixel rect. `sp27-boot-settled`
   stays on <html> after handoff so removing `sp27-boot-morphing` never replays entry fades. */
html.sp27-boot-morphing .login-brand-logo,
html.sp27-boot-morphing .dashboard .brand-logo {
  visibility: hidden;
}
html.sp27-boot-settled .login-card,
html.sp27-boot-settled .login-card .logo-area,
html.sp27-boot-settled .login-card form,
html.sp27-boot-settled .dashboard h2,
html.sp27-boot-settled .dashboard .action-buttons {
  animation: none !important;
}
</style>
