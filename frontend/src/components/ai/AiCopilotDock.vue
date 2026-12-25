<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import { useAiStore } from '@/stores/ai'
import { AI_LAYOUT, DEFAULT_DOCK_WIDTH } from '@/components/ai/constants'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  DRAWER_RIGHT,
  EASE_LIQUID,
  LIQUID_MS,
  MODAL_BACKDROP,
  SPRING_GENTLE,
  SPRING_LINEAR_SMOOTH,
  isReducedMotionPreferred
} from '@/utils/motion'
import AiCopilotWorkspace from './AiCopilotWorkspace.vue'

const props = defineProps<{
  eventId: string
}>()

const { t } = useI18n()
const aiStore = useAiStore()
const isDragging = ref(false)
const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1440)
const dockAsideRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
let dockSurfaceAnim: Animation | null = null
let dockExpandAnim: Animation | null = null
let dockExpandToken = 0

function resolveDockEl(): HTMLElement | null {
  const rawRef = dockAsideRef.value
  return rawRef && '$el' in rawRef ? (rawRef.$el ?? null) : (rawRef as HTMLElement | null)
}

function cancelDockSurfaceAnim() {
  if (dockSurfaceAnim) {
    dockSurfaceAnim.cancel()
    dockSurfaceAnim = null
  }
  const el = resolveDockEl()
  if (el) {
    el.style.removeProperty('will-change')
    el.style.removeProperty('transform-origin')
  }
}

function cancelDockExpandAnim() {
  if (dockExpandAnim) {
    dockExpandAnim.cancel()
    dockExpandAnim = null
  }
  const el = resolveDockEl()
  if (el) {
    el.style.removeProperty('will-change')
    el.style.removeProperty('transform-origin')
  }
}

function playDockDrawerSurfaceTension() {
  cancelDockSurfaceAnim()
  if (isReducedMotionPreferred()) return
  const el = resolveDockEl()
  if (!el || typeof el.animate !== 'function') return
  el.style.transformOrigin = 'right center'
  el.style.willChange = 'transform, opacity'
  const anim = el.animate(
    [
      { transform: 'translate3d(24px, 0, 0) scaleX(0.975)', opacity: 0.85 },
      { transform: 'translate3d(0px, 0, 0) scaleX(1)', opacity: 1 }
    ],
    {
      duration: LIQUID_MS.sheet,
      easing: SPRING_LINEAR_SMOOTH,
      fill: 'none'
    }
  )
  dockSurfaceAnim = anim
  void Promise.resolve(anim?.finished)
    .catch(() => {})
    .finally(() => {
      if (dockSurfaceAnim === anim) {
        dockSurfaceAnim = null
        el.style.removeProperty('will-change')
        el.style.removeProperty('transform-origin')
      }
    })
}

const isWideDesktop = computed(() => viewportWidth.value >= AI_LAYOUT.WIDE_DESKTOP_BREAKPOINT)

const isOverlayDock = computed(
  () => aiStore.isDockOpen && (!isWideDesktop.value || aiStore.isDockExpanded)
)

const showBackdrop = isOverlayDock

const spacerStyle = computed(() => ({
  '--ai-dock-width': `${aiStore.dockWidth}px`
}))

const dockStyle = computed(() => ({
  '--ai-dock-width': `${aiStore.dockWidth}px`
}))

function syncRootRightOffset() {
  if (typeof document === 'undefined') return
  const shouldOffset = aiStore.isDockOpen && isWideDesktop.value && !aiStore.isDockExpanded
  const offset = shouldOffset ? `${aiStore.dockWidth}px` : '0px'
  document.documentElement.style.setProperty('--ai-dock-right-offset', offset)
  if (isOverlayDock.value) {
    document.documentElement.dataset.aiDockOverlay = 'true'
  } else {
    delete document.documentElement.dataset.aiDockOverlay
  }
}

watch(
  [() => aiStore.isDockOpen, () => aiStore.dockWidth, () => aiStore.isDockExpanded, isWideDesktop, isOverlayDock],
  () => {
    syncRootRightOffset()
  },
  { immediate: true }
)

function onWindowResize() {
  viewportWidth.value = window.innerWidth
}

let dragStartX = 0
let dragStartWidth = DEFAULT_DOCK_WIDTH

function onSplitterPointerDown(e: PointerEvent) {
  if (!isWideDesktop.value || aiStore.isDockExpanded) return
  e.preventDefault()
  isDragging.value = true
  dragStartX = e.clientX
  dragStartWidth = aiStore.dockWidth
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerUp)
  window.addEventListener('blur', onWindowPointerUp)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onWindowPointerMove(e: PointerEvent) {
  if (!isDragging.value) return
  const delta = dragStartX - e.clientX
  aiStore.setDockWidth(dragStartWidth + delta)
}

function onWindowPointerUp() {
  isDragging.value = false
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.removeEventListener('blur', onWindowPointerUp)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onMounted(() => {
  window.addEventListener('resize', onWindowResize)
  syncRootRightOffset()
})

watch(
  () => aiStore.isDockExpanded,
  async (expanded, prevExpanded) => {
    if (expanded === prevExpanded || !aiStore.isDockOpen || isReducedMotionPreferred()) return
    const token = ++dockExpandToken
    cancelDockExpandAnim()
    const elBefore = resolveDockEl()
    const oldRect = elBefore ? elBefore.getBoundingClientRect() : null

    await nextTick()
    if (token !== dockExpandToken || !aiStore.isDockOpen) return

    const elAfter = resolveDockEl()
    if (!elAfter || typeof elAfter.animate !== 'function' || !oldRect || oldRect.width < 2) return
    const newRect = elAfter.getBoundingClientRect()
    if (newRect.width < 2 || newRect.height < 2) return

    const oldCx = oldRect.left + oldRect.width / 2
    const oldCy = oldRect.top + oldRect.height / 2
    const newCx = newRect.left + newRect.width / 2
    const newCy = newRect.top + newRect.height / 2
    const dx = Math.round((oldCx - newCx) * 100) / 100
    const dy = Math.round((oldCy - newCy) * 100) / 100
    const sx = Math.min(2.5, Math.max(0.35, Math.round((oldRect.width / newRect.width) * 1000) / 1000))
    const sy = Math.min(2.2, Math.max(0.4, Math.round((oldRect.height / newRect.height) * 1000) / 1000))

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) {
      return
    }

    elAfter.style.transformOrigin = 'center center'
    elAfter.style.willChange = 'transform'
    const anim = elAfter.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
        { transform: 'translate3d(0px, 0px, 0) scale(1, 1)' }
      ],
      { duration: LIQUID_MS.sheet, easing: SPRING_LINEAR_SMOOTH, fill: 'none' }
    )
    dockExpandAnim = anim
    void Promise.resolve(anim?.finished)
      .catch(() => {})
      .finally(() => {
        if (token === dockExpandToken && dockExpandAnim === anim) {
          dockExpandAnim = null
          elAfter.style.removeProperty('will-change')
          elAfter.style.removeProperty('transform-origin')
        }
      })
  },
  { flush: 'pre' }
)

watch(
  [() => aiStore.isDockOpen, () => aiStore.isDockExpanded, dockAsideRef],
  ([isOpen, isExpanded, node]) => {
    if (isOpen && !isExpanded && node) {
      playDockDrawerSurfaceTension()
    } else if (!isOpen || isExpanded) {
      cancelDockSurfaceAnim()
    }
  },
  { flush: 'post' }
)

onUnmounted(() => {
  dockExpandToken++
  cancelDockSurfaceAnim()
  cancelDockExpandAnim()
  window.removeEventListener('resize', onWindowResize)
  onWindowPointerUp()
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--ai-dock-right-offset', '0px')
    delete document.documentElement.dataset.aiDockOverlay
  }
})
</script>

<template>
  <!-- Wide-desktop layout spacer: smoothly reserves/releases flex width while the fixed dock animates -->
  <div
    v-if="isWideDesktop"
    class="ai-dock-spacer"
    :class="{ 'is-open': aiStore.isDockOpen, 'is-dragging': isDragging }"
    :style="spacerStyle"
    aria-hidden="true"
  ></div>

  <MotionPresence>
    <motion.div
      v-if="showBackdrop"
      key="ai-dock-backdrop"
      class="dock-overlay-backdrop"
      v-bind="MODAL_BACKDROP"
      @click="aiStore.isDockExpanded ? aiStore.setDockExpanded(false) : aiStore.setDockOpen(false)"
    />
  </MotionPresence>

  <MotionPresence>
    <motion.aside
      v-if="aiStore.isDockOpen"
      ref="dockAsideRef"
      key="ai-copilot-dock"
      class="ai-copilot-dock"
      :class="{
        'is-expanded': aiStore.isDockExpanded,
        'is-narrow-overlay': !isWideDesktop,
        'is-dragging': isDragging
      }"
      :style="dockStyle"
      :initial="aiStore.isDockExpanded ? { opacity: 0, x: 48, scale: 0.95 } : { opacity: 0.96 }"
      :animate="aiStore.isDockExpanded ? { opacity: 1, x: 0, scale: 1 } : { opacity: 1 }"
      :exit="aiStore.isDockExpanded ? { opacity: 0, x: 48, scale: 0.95, transition: { duration: 0.26, ease: EASE_LIQUID } } : DRAWER_RIGHT.exit"
      :transition="aiStore.isDockExpanded ? SPRING_GENTLE : { duration: 0.24, ease: EASE_LIQUID }"
    >
      <!-- Why: Non-expanded dock enter defers transform motion to WAAPI playDockDrawerSurfaceTension() to avoid dual-transform contention with motion-v. -->
      <div
        v-if="isWideDesktop && !aiStore.isDockExpanded"
        class="dock-splitter"
        :class="{ dragging: isDragging }"
        :title="t('ai.dock_resize_hint')"
        @pointerdown="onSplitterPointerDown"
        @dblclick="aiStore.resetDockWidth()"
      ></div>
      <div class="dock-inner">
        <AiCopilotWorkspace :event-id="eventId" mode="dock" />
      </div>
    </motion.aside>
  </MotionPresence>
</template>

<style scoped src="./AiCopilotDock.css"></style>
