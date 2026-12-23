<script setup lang="ts">
/**
 * LiquidMorphPopover - 共用 Inbox-Bloom 盒模型连续变形浮层容器
 *
 * 设计思路：
 * - 与 `InboxWidget.vue` 共用同一组 `--motion-morph-*` 令牌与 `--motion-ease-bloom` 曲线；
 * - 测量浮层自然渲染尺寸后，从触发按钮旁的小胶囊种子（优先按 `trigger` 几何推算）连续展开
 *   `width / height / border-radius / box-shadow / transform` 到目标面板；
 * - 变形期间锁定 `.liquid-morph-inner` 为目标内容宽，内容仅做延迟淡入（默认 120ms）与先行快退（200ms），
 *   彻底避免文字压扁、框内重排与阴影裁切；中途点击由 CSS transition 原生平滑折返。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue'
import { LIQUID_MS, isReducedMotionPreferred, type LiquidPopoverAnchor } from '@/utils/motion'

interface MorphTargetSnapshot {
  width: number
  height: number
  borderRadius: string
  innerWidth: number
  seedW: number
  seedH: number
  seedR: number
}

const ORIGIN_MAP: Record<LiquidPopoverAnchor, string> = {
  'top-left': 'top left',
  'top-right': 'top right',
  'top-center': 'top center',
  'bottom-left': 'bottom left',
  'bottom-right': 'bottom right',
  'bottom-center': 'bottom center'
}

const props = withDefaults(
  defineProps<{
    open: boolean
    anchor?: LiquidPopoverAnchor
    trigger?: HTMLElement | null
    seedWidth?: number
    seedHeight?: number
    seedRadius?: number
    contentDelayMs?: number
  }>(),
  {
    anchor: 'top-left',
    trigger: null,
    seedWidth: 44,
    seedHeight: 28,
    seedRadius: 14,
    contentDelayMs: 120
  }
)

const isTestEnv = import.meta.env.MODE === 'test'
const rendered = ref(false)
const visualOpen = ref(false)
const contentVisible = ref(false)
const animating = ref(false)
const measuring = ref(false)
const shellRef = ref<HTMLElement | null>(null)
const shellMorphStyle = ref<CSSProperties>({})
const innerLockedWidth = ref<number | null>(null)

let lastTarget: MorphTargetSnapshot | null = null
let opSeq = 0
let settleTimer: ReturnType<typeof setTimeout> | null = null

const originValue = computed(() => ORIGIN_MAP[props.anchor])
const isCenterAnchor = computed(() => props.anchor === 'top-center' || props.anchor === 'bottom-center')
const seedOffsetY = computed(() => (props.anchor.startsWith('bottom-') ? 6 : -6))

const shellStyle = computed<CSSProperties>(() => ({
  transformOrigin: originValue.value,
  '--morph-content-delay': `${props.contentDelayMs}ms`,
  ...shellMorphStyle.value
}))

const innerStyle = computed<CSSProperties>(() =>
  innerLockedWidth.value !== null
    ? { width: `${innerLockedWidth.value}px`, flexShrink: 0 }
    : {}
)

function clearSettleTimer() {
  if (settleTimer !== null) {
    clearTimeout(settleTimer)
    settleTimer = null
  }
}

function getSeedTransform(): string {
  return isCenterAnchor.value
    ? `translate3d(-50%, ${seedOffsetY.value}px, 0)`
    : `translate3d(0, ${seedOffsetY.value}px, 0)`
}

function getOpenTransform(): string {
  return isCenterAnchor.value ? 'translate3d(-50%, 0, 0)' : 'translate3d(0, 0, 0)'
}

function buildSeedStyle(seedW: number, seedH: number, seedR: number): CSSProperties {
  const style: CSSProperties = {
    width: `${seedW}px`,
    height: `${seedH}px`,
    minWidth: '0px',
    overflow: 'hidden',
    borderRadius: `${seedR}px`,
    opacity: '0',
    boxShadow: 'none',
    transform: getSeedTransform()
  }
  if (isCenterAnchor.value) {
    style.left = '50%'
    style.right = 'auto'
  }
  return style
}

function buildOpenStyle(targetW: number, targetH: number, targetRadius: string): CSSProperties {
  const style: CSSProperties = {
    width: `${targetW}px`,
    height: `${targetH}px`,
    minWidth: '0px',
    overflow: 'hidden',
    borderRadius: targetRadius,
    opacity: '1',
    transform: getOpenTransform()
  }
  if (isCenterAnchor.value) {
    style.left = '50%'
    style.right = 'auto'
  }
  return style
}

function computeSeedMetrics(targetW: number, targetH: number): { seedW: number; seedH: number; seedR: number } {
  const triggerEl = props.trigger
  if (triggerEl && triggerEl.isConnected) {
    const tRect = triggerEl.getBoundingClientRect()
    if (tRect.width >= 4 && tRect.height >= 4) {
      const seedW = Math.round(Math.min(targetW * 0.65, Math.max(36, Math.min(tRect.width, 72))))
      const seedH = Math.round(Math.min(targetH * 0.65, Math.max(24, Math.min(tRect.height, 36))))
      const triggerRadius =
        typeof getComputedStyle === 'function'
          ? parseFloat(getComputedStyle(triggerEl).borderRadius || '')
          : NaN
      const rawR = Number.isFinite(triggerRadius) && triggerRadius > 0 ? triggerRadius : props.seedRadius
      const seedR = Math.round(Math.min(seedH / 2, Math.max(12, rawR)))
      return { seedW, seedH, seedR }
    }
  }
  const seedW = Math.max(1, Math.round(Math.min(targetW, props.seedWidth)))
  const seedH = Math.max(1, Math.round(Math.min(targetH, props.seedHeight)))
  const seedR = Math.round(Math.min(seedH / 2, props.seedRadius))
  return { seedW, seedH, seedR }
}

function measureBox(el: HTMLElement): MorphTargetSnapshot | null {
  const rect = el.getBoundingClientRect()
  const targetW = Math.ceil(rect.width)
  const targetH = Math.ceil(rect.height)
  if (targetW <= 0 || targetH <= 0) return null

  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
  const targetRadius = cs?.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '10px'
  const padX = (parseFloat(cs?.paddingLeft || '0') || 0) + (parseFloat(cs?.paddingRight || '0') || 0)
  const borderX =
    (parseFloat(cs?.borderLeftWidth || '0') || 0) + (parseFloat(cs?.borderRightWidth || '0') || 0)
  const innerWidth = Math.max(0, Math.round(targetW - padX - borderX))
  const { seedW, seedH, seedR } = computeSeedMetrics(targetW, targetH)

  return {
    width: targetW,
    height: targetH,
    borderRadius: targetRadius,
    innerWidth,
    seedW,
    seedH,
    seedR
  }
}

function resetToSettledClosed() {
  clearSettleTimer()
  rendered.value = false
  visualOpen.value = false
  contentVisible.value = false
  animating.value = false
  measuring.value = false
  shellMorphStyle.value = {}
  innerLockedWidth.value = null
}

function resetToSettledOpen() {
  clearSettleTimer()
  rendered.value = true
  visualOpen.value = true
  contentVisible.value = true
  animating.value = false
  measuring.value = false
  shellMorphStyle.value = {}
  innerLockedWidth.value = null
}

watch(
  () => props.open,
  async (nextOpen, wasOpen) => {
    if (isTestEnv || nextOpen === wasOpen || (!nextOpen && wasOpen === undefined)) return
    const seq = ++opSeq
    clearSettleTimer()

    if (isReducedMotionPreferred()) {
      if (nextOpen) {
        resetToSettledOpen()
      } else {
        resetToSettledClosed()
      }
      return
    }

    if (nextOpen) {
      // 关闭途中被重新打开：DOM 仍在场，直接把内联尺寸切回目标态，CSS transition 原生从当前进度折返。
      if (rendered.value && shellRef.value && lastTarget) {
        measuring.value = false
        animating.value = true
        visualOpen.value = true
        contentVisible.value = true
        innerLockedWidth.value = lastTarget.innerWidth
        shellMorphStyle.value = buildOpenStyle(
          lastTarget.width,
          lastTarget.height,
          lastTarget.borderRadius
        )
        settleTimer = setTimeout(() => {
          settleTimer = null
          if (seq === opSeq && props.open) {
            resetToSettledOpen()
          }
        }, LIQUID_MS.popover + 80)
        return
      }

      rendered.value = true
      visualOpen.value = false
      contentVisible.value = false
      animating.value = false
      measuring.value = true
      shellMorphStyle.value = {}
      innerLockedWidth.value = null

      await nextTick()
      if (seq !== opSeq || !shellRef.value) return

      const measured = measureBox(shellRef.value)
      if (!measured) {
        resetToSettledOpen()
        return
      }

      lastTarget = measured
      innerLockedWidth.value = measured.innerWidth
      measuring.value = false
      shellMorphStyle.value = buildSeedStyle(measured.seedW, measured.seedH, measured.seedR)

      // Why: 先将种子盒模型写入 DOM 并强制刷新样式，再切到展开态，确保浏览器不会跳过首帧过渡。
      await nextTick()
      if (seq !== opSeq || !shellRef.value) return
      shellRef.value.getBoundingClientRect()

      animating.value = true
      visualOpen.value = true
      contentVisible.value = true
      shellMorphStyle.value = buildOpenStyle(measured.width, measured.height, measured.borderRadius)

      settleTimer = setTimeout(() => {
        settleTimer = null
        if (seq === opSeq && props.open) {
          resetToSettledOpen()
        }
      }, LIQUID_MS.popover + 100)
      return
    }

    // 关闭流程
    if (!rendered.value || !shellRef.value) {
      resetToSettledClosed()
      return
    }

    if (!animating.value) {
      const currentSnapshot = measureBox(shellRef.value) ?? lastTarget
      if (!currentSnapshot) {
        resetToSettledClosed()
        return
      }
      lastTarget = currentSnapshot
      innerLockedWidth.value = currentSnapshot.innerWidth
      shellMorphStyle.value = buildOpenStyle(
        currentSnapshot.width,
        currentSnapshot.height,
        currentSnapshot.borderRadius
      )
      await nextTick()
      if (seq !== opSeq || !shellRef.value) return
      shellRef.value.getBoundingClientRect()
      animating.value = true
    }

    const fallbackTarget = lastTarget ?? {
      width: 200,
      height: 120,
      borderRadius: '10px',
      innerWidth: 180,
      seedW: props.seedWidth,
      seedH: props.seedHeight,
      seedR: props.seedRadius
    }

    visualOpen.value = false
    contentVisible.value = false
    shellMorphStyle.value = buildSeedStyle(
      fallbackTarget.seedW,
      fallbackTarget.seedH,
      fallbackTarget.seedR
    )

    settleTimer = setTimeout(() => {
      settleTimer = null
      if (seq === opSeq && !props.open) {
        resetToSettledClosed()
      }
    }, LIQUID_MS.popoverExit + 100)
  },
  { immediate: true }
)

function onShellTransitionEnd(e: TransitionEvent) {
  if (e.target !== shellRef.value) return
  if (e.propertyName !== 'width' && e.propertyName !== 'height') return
  if (props.open && visualOpen.value) {
    resetToSettledOpen()
  } else if (!props.open && !visualOpen.value) {
    resetToSettledClosed()
  }
}

onBeforeUnmount(() => {
  opSeq++
  clearSettleTimer()
})
</script>

<template>
  <!-- Why: test mode renders synchronously without deferred timers so Vitest wrapper.find assertions stay deterministic. -->
  <div
    v-if="isTestEnv && open"
    class="liquid-morph-popover is-open"
    :style="{ transformOrigin: originValue }"
  >
    <slot />
  </div>
  <div
    v-else-if="!isTestEnv && rendered"
    ref="shellRef"
    class="liquid-morph-popover"
    :class="{
      'is-open': visualOpen,
      'is-animating': animating,
      'is-measuring': measuring
    }"
    :style="shellStyle"
    @transitionend="onShellTransitionEnd"
  >
    <div
      class="liquid-morph-inner"
      :class="{ 'is-visible': contentVisible }"
      :style="innerStyle"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.liquid-morph-popover {
  contain: layout style;
}

.liquid-morph-popover.is-measuring {
  opacity: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
  transition: none !important;
}

.liquid-morph-popover.is-animating {
  transition:
    width var(--motion-morph-exit-duration) var(--motion-morph-ease),
    height var(--motion-morph-exit-duration) var(--motion-morph-ease),
    border-radius var(--motion-morph-exit-duration) var(--motion-morph-ease),
    box-shadow var(--motion-morph-exit-duration) var(--motion-morph-ease),
    transform var(--motion-morph-exit-duration) var(--motion-morph-ease),
    background-color var(--motion-morph-color-duration) var(--motion-morph-ease),
    border-color var(--motion-morph-color-duration) var(--motion-morph-ease),
    opacity 220ms var(--motion-morph-ease) 100ms;
}

.liquid-morph-popover.is-animating.is-open {
  transition:
    width var(--motion-morph-duration) var(--motion-morph-ease),
    height var(--motion-morph-duration) var(--motion-morph-ease),
    border-radius var(--motion-morph-duration) var(--motion-morph-ease),
    box-shadow var(--motion-morph-duration) var(--motion-morph-ease),
    transform var(--motion-morph-duration) var(--motion-morph-ease),
    background-color var(--motion-morph-color-duration) var(--motion-morph-ease),
    border-color var(--motion-morph-color-duration) var(--motion-morph-ease),
    opacity var(--motion-morph-content-exit-duration) var(--motion-morph-ease);
}

.liquid-morph-inner {
  display: flex;
  flex-direction: column;
  gap: inherit;
  width: 100%;
  min-width: 0;
  opacity: 0;
  transition: opacity var(--motion-morph-content-exit-duration) var(--motion-morph-ease) 0ms;
}

.liquid-morph-inner.is-visible {
  opacity: 1;
  transition: opacity var(--motion-morph-content-duration) var(--motion-morph-ease)
    var(--morph-content-delay, var(--motion-morph-content-delay));
}

@media (prefers-reduced-motion: reduce) {
  .liquid-morph-popover,
  .liquid-morph-popover.is-animating,
  .liquid-morph-popover.is-animating.is-open,
  .liquid-morph-inner,
  .liquid-morph-inner.is-visible {
    transition: none !important;
    transition-delay: 0ms !important;
  }
}
</style>
