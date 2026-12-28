<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { MODAL_BACKDROP, MODAL_CARD, isReducedMotionPreferred } from '@/utils/motion'
import { VT_INSTANT_TRANSITION } from '@/utils/viewTransition'
import { hasVisibleDetachTrigger, useLiquidDetach, type LiquidDetachSize } from '@/utils/liquidDetach'
import { hapticLight } from '@/utils/haptics'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    open: boolean
    size?: LiquidDetachSize
    overlayClass?: string | string[] | Record<string, boolean>
    cardClass?: string | string[] | Record<string, boolean>
    cardStyle?: Record<string, string>
    maxWidth?: string
    zIndex?: number
    padding?: string
    gap?: string
    borderRadius?: string
    scrollable?: boolean
    tone?: 'default' | 'warning' | 'danger' | 'info'
    role?: 'dialog' | 'alertdialog'
    ariaModal?: boolean
    ariaLabelledby?: string
    ariaLabel?: string
    closeOnBackdrop?: boolean
    closeOnEsc?: boolean
    teleport?: boolean
    disableTeleportInTest?: boolean
    triggerEl?: HTMLElement | null
    vtName?: string
    backdropVtName?: string
    preload?: () => Promise<unknown>
  }>(),
  {
    size: 'large',
    overlayClass: 'modal-overlay',
    cardClass: 'modal-card',
    cardStyle: undefined,
    maxWidth: '520px',
    zIndex: 1100,
    padding: '0px',
    gap: '0px',
    borderRadius: '16px',
    scrollable: false,
    tone: 'default',
    role: 'dialog',
    ariaModal: true,
    ariaLabelledby: undefined,
    ariaLabel: undefined,
    closeOnBackdrop: true,
    closeOnEsc: true,
    teleport: true,
    disableTeleportInTest: false,
    triggerEl: null,
    vtName: undefined,
    backdropVtName: undefined,
    preload: undefined
  }
)

const resolvedOverlayStyle = computed(() => ({
  zIndex: String(props.zIndex)
}))

const resolvedCardStyle = computed<Record<string, string>>(() => ({
  '--lm-max-width': props.maxWidth,
  '--lm-padding': props.padding,
  '--lm-gap': props.gap,
  '--lm-radius': props.borderRadius,
  ...(props.cardStyle ?? {})
}))

const emit = defineEmits<{
  (e: 'close'): void
}>()

const isTestMode = import.meta.env.MODE === 'test'
const renderedOpen = ref(props.open)
const vtActive = ref(false)
const vtOpening = ref(false)

const overlayRef = ref<unknown>(null)
const cardRef = ref<unknown>(null)

function resolveEl(target: unknown): HTMLElement | null {
  if (!target) return null
  if (target instanceof HTMLElement) return target
  const comp = target as { $el?: unknown }
  return comp.$el instanceof HTMLElement ? comp.$el : null
}

const { open: openDetach, close: closeDetach, rememberedTrigger, reset: resetDetach } =
  useLiquidDetach({
    vtName: props.vtName,
    backdropVtName: props.backdropVtName
  })

let modalOpSeq = 0

function focusModalSurface() {
  const card = resolveEl(cardRef.value)
  if (!card) return
  const autoTarget = card.querySelector<HTMLElement>('[autofocus]')
  if (autoTarget && typeof autoTarget.focus === 'function') {
    autoTarget.focus({ preventScroll: true })
    return
  }
  const active = typeof document !== 'undefined' ? document.activeElement : null
  if (active && card.contains(active)) return
  if (typeof card.focus === 'function') {
    card.focus({ preventScroll: true })
  }
}

async function handleOpenTransition() {
  const seq = ++modalOpSeq
  if (!hasVisibleDetachTrigger(props.triggerEl)) {
    // Why: Keyboard or programmatic reopens carry no fresh pointerdown origin; without resetDetach(),
    // an in-flight closeDetach() keeps running and clears renderedOpen ~160ms later while props.open is true.
    resetDetach()
    if (props.preload && !isReducedMotionPreferred()) {
      try {
        await Promise.race([props.preload(), new Promise<void>((r) => setTimeout(r, 400))])
      } catch {}
      if (seq !== modalOpSeq) return
    }
    vtActive.value = false
    vtOpening.value = false
    renderedOpen.value = true
    void nextTick(() => {
      if (seq === modalOpSeq && renderedOpen.value) {
        focusModalSurface()
      }
    })
    return
  }

  vtOpening.value = true
  vtActive.value = true
  const res = await openDetach({
    triggerEl: props.triggerEl,
    size: props.size,
    preload: props.preload,
    getTargetEl: () => resolveEl(cardRef.value),
    getBackdropEl: () => resolveEl(overlayRef.value),
    update: () => {
      if (seq !== modalOpSeq) return
      renderedOpen.value = true
    },
    onFinish: () => {
      if (seq === modalOpSeq) {
        vtActive.value = false
        vtOpening.value = false
        if (renderedOpen.value) {
          focusModalSurface()
        }
      }
    }
  })

  if (!res.usedVt && seq === modalOpSeq) {
    vtActive.value = false
    vtOpening.value = false
    void nextTick(() => {
      if (seq === modalOpSeq && renderedOpen.value) {
        focusModalSurface()
      }
    })
  }
}

async function handleCloseTransition() {
  const seq = ++modalOpSeq
  vtOpening.value = false

  if (isReducedMotionPreferred() || !rememberedTrigger.value) {
    const fallbackTrigger = rememberedTrigger.value
    resetDetach()
    vtActive.value = false
    renderedOpen.value = false
    if (
      fallbackTrigger &&
      fallbackTrigger.isConnected &&
      typeof fallbackTrigger.focus === 'function'
    ) {
      void nextTick(() => fallbackTrigger.focus({ preventScroll: true }))
    }
    return
  }

  vtActive.value = true
  await nextTick()
  if (seq !== modalOpSeq) return

  const usedVt = await closeDetach({
    getTargetEl: () => resolveEl(cardRef.value),
    getBackdropEl: () => resolveEl(overlayRef.value),
    update: () => {
      if (seq !== modalOpSeq) return
      renderedOpen.value = false
    },
    onFinish: () => {
      if (seq === modalOpSeq) {
        vtActive.value = false
      }
    }
  })

  if (!usedVt && seq === modalOpSeq) {
    vtActive.value = false
  }
}

watch(
  () => props.open,
  (isOpen, wasOpen) => {
    if (wasOpen === undefined) {
      if (isOpen) {
        void handleOpenTransition()
      }
      return
    }
    if (isOpen === wasOpen) return
    if (isOpen) {
      void handleOpenTransition()
    } else {
      void handleCloseTransition()
    }
  },
  { immediate: true }
)

function onBackdropClick() {
  if (!props.closeOnBackdrop) return
  hapticLight()
  emit('close')
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (!props.closeOnEsc || !renderedOpen.value || !props.open) return
  if (e.key === 'Escape') {
    emit('close')
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown)
  }
})

onBeforeUnmount(() => {
  modalOpSeq++
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
})
</script>

<template>
  <Teleport to="body" :disabled="!teleport || (disableTeleportInTest && isTestMode)">
    <MotionPresence>
      <motion.div
        v-if="renderedOpen"
        ref="overlayRef"
        :class="['liquid-modal-overlay', overlayClass]"
        :style="resolvedOverlayStyle"
        :initial="vtActive ? false : MODAL_BACKDROP.initial"
        :animate="vtActive ? { opacity: 1 } : MODAL_BACKDROP.animate"
        :exit="vtActive ? undefined : MODAL_BACKDROP.exit"
        :transition="vtActive ? VT_INSTANT_TRANSITION : MODAL_BACKDROP.transition"
        @click.self="onBackdropClick"
      >
        <motion.div
          ref="cardRef"
          v-bind="$attrs"
          v-liquid-bloom="size"
          :data-liquid-vt-opened="vtOpening ? 'true' : undefined"
          :class="['liquid-modal-card', `tone-${tone}`, { 'is-scrollable': scrollable, 'is-sheet-mobile': size === 'large' && role === 'dialog' }, cardClass]"
          :style="resolvedCardStyle"
          :role="role"
          :aria-modal="ariaModal ? 'true' : undefined"
          :aria-labelledby="ariaLabelledby"
          :aria-label="ariaLabel"
          tabindex="-1"
          :initial="vtActive ? false : MODAL_CARD.initial"
          :animate="vtActive ? { opacity: 1, scale: 1 } : MODAL_CARD.animate"
          :exit="vtActive ? undefined : MODAL_CARD.exit"
          :transition="vtActive ? VT_INSTANT_TRANSITION : MODAL_CARD.transition"
        >
          <slot />
        </motion.div>
      </motion.div>
    </MotionPresence>
  </Teleport>
</template>

<style scoped>
.liquid-modal-overlay {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 84%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  padding:
    max(16px, calc(12px + var(--sat, env(safe-area-inset-top, 0px))))
    max(16px, calc(12px + var(--sar, env(safe-area-inset-right, 0px))))
    max(16px, calc(12px + var(--sab, env(safe-area-inset-bottom, 0px))), calc(12px + var(--ime-inset-bottom, 0px)))
    max(16px, calc(12px + var(--sal, env(safe-area-inset-left, 0px))));
  overflow-y: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
}

.liquid-modal-card {
  position: relative;
  width: 100%;
  max-width: var(--lm-max-width, 520px);
  padding: var(--lm-padding, 0px);
  gap: var(--lm-gap, 0px);
  border-radius: var(--lm-radius, 16px);
  max-height: 90vh;
  max-height: min(90dvh, calc(100dvh - var(--sat, env(safe-area-inset-top, 0px)) - max(var(--sab, env(safe-area-inset-bottom, 0px)), var(--ime-inset-bottom, 0px)) - 32px));
  background: var(--popover);
  border: 1px solid var(--border-strong);
  box-shadow: var(--shadow-3);
  color: var(--foreground);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  overscroll-behavior: contain;
  box-sizing: border-box;
  outline: none;
}

.liquid-modal-card.is-scrollable {
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.liquid-modal-card.tone-warning {
  border-top: 3px solid var(--status-warning);
}

.liquid-modal-card.tone-danger {
  border-top: 3px solid var(--status-error);
}

.liquid-modal-card.tone-info {
  border-top: 3px solid var(--status-info);
}

@media (max-width: 600px) {
  .liquid-modal-overlay:has(.liquid-modal-card.is-sheet-mobile) {
    align-items: flex-end;
    padding:
      max(16px, calc(12px + var(--sat, env(safe-area-inset-top, 0px))))
      var(--sar, env(safe-area-inset-right, 0px))
      var(--ime-inset-bottom, 0px)
      var(--sal, env(safe-area-inset-left, 0px));
  }
  .liquid-modal-card.is-sheet-mobile {
    max-width: 100%;
    width: 100%;
    border-radius: 20px 20px 0 0;
    border-bottom: none;
    max-height: calc(92dvh - var(--sat, env(safe-area-inset-top, 0px)) - var(--ime-inset-bottom, 0px));
    padding-bottom: calc(var(--lm-padding, 16px) + var(--sab, env(safe-area-inset-bottom, 0px)));
  }
  .liquid-modal-card.is-sheet-mobile::before {
    content: '';
    display: block;
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--g-50) 25%, transparent);
    margin: 0 auto 12px;
    flex-shrink: 0;
  }
}

@media (max-width: 480px) {
  .liquid-modal-overlay {
    padding:
      max(12px, var(--sat, env(safe-area-inset-top, 0px)))
      max(12px, var(--sar, env(safe-area-inset-right, 0px)))
      max(12px, var(--sab, env(safe-area-inset-bottom, 0px)), var(--ime-inset-bottom, 0px))
      max(12px, var(--sal, env(safe-area-inset-left, 0px)));
  }
  .liquid-modal-card {
    max-height: 94vh;
    max-height: min(94dvh, calc(100dvh - var(--sat, env(safe-area-inset-top, 0px)) - var(--ime-inset-bottom, 0px) - 24px));
  }
}
</style>
