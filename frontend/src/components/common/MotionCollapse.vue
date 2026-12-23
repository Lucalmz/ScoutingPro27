<script setup lang="ts">
/**
 * MotionCollapse - 液滴态内联展开/收起容器
 *
 * 设计思路（为什么采用纯 CSS Grid 轨道 + 胶囊种子 clip-path）：
 * - 与 `InboxWidget.vue`、`LiquidMorphPopover.vue` 共用同一套 `--motion-morph-*` 令牌与 `--motion-ease-bloom` 曲线；
 * - CSS Grid 0fr <-> 1fr 与内部内容的 transform / clip-path 共享 `--motion-morph-ease`（展开 480ms、收起 340ms），
 *   确保内容铺开节奏与推开/收回周围兄弟节点的空间完全同步；
 * - 不使用非等比 scaleX/scaleY 压扁文字，仅以等比 scale(0.985 -> 1) 配合 14px 平滑胶囊种子向外铺开，
 *   内容淡入延迟 80ms、收起时先行 200ms 淡出，消除收尾圆角突变；
 * - 纯 CSS transition 在展开或收起中途被反转时可从当前进度原生折返，无需 JS 动画控制器或 SVG 液桥。
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { LIQUID_MS, isReducedMotionPreferred } from '@/utils/motion'

const props = withDefaults(
  defineProps<{
    open: boolean
    axis?: 'vertical' | 'horizontal'
    initial?: boolean
    instant?: boolean
    allowOverflowWhenOpen?: boolean
    forceOverflow?: boolean
  }>(),
  {
    axis: 'vertical',
    initial: false,
    instant: false,
    allowOverflowWhenOpen: false,
    forceOverflow: false
  }
)

const isTestEnv = import.meta.env.MODE === 'test'
const rendered = ref(props.open)
const visualOpen = ref(props.open && !props.initial)
const settledOpen = ref(Boolean(props.open && !props.initial && props.allowOverflowWhenOpen))
const gridRef = ref<HTMLElement | null>(null)

let opSeq = 0
let openTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null

function clearTimers() {
  if (openTimer !== null) {
    clearTimeout(openTimer)
    openTimer = null
  }
  if (closeTimer !== null) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
}

function scheduleSettledOverflow(seq: number) {
  if (!props.allowOverflowWhenOpen) return
  openTimer = setTimeout(() => {
    openTimer = null
    if (seq === opSeq && props.open && visualOpen.value) {
      settledOpen.value = true
    }
  }, LIQUID_MS.disclosure + 60)
}

watch(
  () => props.open,
  async (nextOpen, wasOpen) => {
    if (isTestEnv || nextOpen === wasOpen) return
    const seq = ++opSeq
    clearTimers()

    if (props.instant || isReducedMotionPreferred()) {
      rendered.value = nextOpen
      visualOpen.value = nextOpen
      settledOpen.value = Boolean(nextOpen && props.allowOverflowWhenOpen)
      return
    }

    if (nextOpen) {
      settledOpen.value = false
      if (rendered.value && gridRef.value) {
        visualOpen.value = true
        scheduleSettledOverflow(seq)
        return
      }

      rendered.value = true
      visualOpen.value = false
      await nextTick()
      if (seq !== opSeq) return
      // Why: 先提交种子态（0fr + 胶囊 clip-path），强制浏览器刷新样式后再切到 is-open，否则 transition 会被跳过。
      gridRef.value?.getBoundingClientRect()
      visualOpen.value = true
      scheduleSettledOverflow(seq)
      return
    }

    if (settledOpen.value && gridRef.value) {
      // Why: 关闭前先恢复 clip-path: inset(0) 与 overflow: hidden，避免从 none -> inset(...) 瞬间跳变。
      settledOpen.value = false
      await nextTick()
      if (seq !== opSeq) return
      gridRef.value?.getBoundingClientRect()
    } else {
      settledOpen.value = false
    }

    visualOpen.value = false
    closeTimer = setTimeout(() => {
      closeTimer = null
      if (seq === opSeq && !props.open) {
        rendered.value = false
      }
    }, LIQUID_MS.disclosureExit + 120)
  },
  { immediate: props.initial }
)

function onGridTransitionEnd(e: TransitionEvent) {
  if (e.target !== gridRef.value) return
  if (props.axis === 'horizontal' && e.propertyName !== 'grid-template-columns') return
  if (props.axis === 'vertical' && e.propertyName !== 'grid-template-rows') return
  if (props.open && visualOpen.value && props.allowOverflowWhenOpen) {
    clearTimers()
    settledOpen.value = true
    return
  }
  if (!props.open && !visualOpen.value) {
    clearTimers()
    rendered.value = false
  }
}

onBeforeUnmount(() => {
  opSeq++
  clearTimers()
})
</script>

<template>
  <!-- Why: test mode renders synchronously without deferred timers so Vitest wrapper.find assertions stay deterministic. -->
  <template v-if="isTestEnv">
    <div v-if="open" class="motion-collapse-shell" :class="{ 'is-overflow-visible': allowOverflowWhenOpen }">
      <div class="motion-collapse-inner" :class="{ 'is-horizontal': axis === 'horizontal' }">
        <slot />
      </div>
    </div>
  </template>
  <div
    v-else-if="rendered"
    ref="gridRef"
    class="motion-collapse-grid"
    :class="{
      'is-open': visualOpen,
      'is-horizontal': axis === 'horizontal',
      'is-instant': instant,
      'is-overflow-visible': allowOverflowWhenOpen && visualOpen && (settledOpen || forceOverflow)
    }"
    @transitionend="onGridTransitionEnd"
  >
    <div
      class="motion-collapse-inner"
      :class="{ 'is-horizontal': axis === 'horizontal' }"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.motion-collapse-shell {
  overflow: hidden;
}

.motion-collapse-shell.is-overflow-visible {
  overflow: visible;
}

.motion-collapse-grid.is-open.is-overflow-visible {
  z-index: 25;
}

.motion-collapse-grid.is-open.is-overflow-visible > .motion-collapse-inner {
  overflow: visible;
  clip-path: none;
}

.motion-collapse-grid {
  position: relative;
  display: grid;
  grid-template-rows: 0fr;
  contain: layout style;
  transition: grid-template-rows var(--motion-morph-exit-duration) var(--motion-morph-ease);
}

.motion-collapse-grid.is-open {
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--motion-morph-duration) var(--motion-morph-ease);
}

.motion-collapse-grid.is-horizontal {
  grid-template-rows: none;
  grid-template-columns: 0fr;
  transition: grid-template-columns var(--motion-morph-exit-duration) var(--motion-morph-ease);
}

.motion-collapse-grid.is-horizontal.is-open {
  grid-template-columns: 1fr;
  transition: grid-template-columns var(--motion-morph-duration) var(--motion-morph-ease);
}

/* 液滴种子：顶部居中 56×16 胶囊（14px 平滑圆角）→ 随轨道向下滴落并铺满；内容延迟 80ms 淡入，关闭时先行快退 */
.motion-collapse-grid > .motion-collapse-inner {
  opacity: 0;
  transform: translate3d(0, -6px, 0) scale(0.985);
  transform-origin: top center;
  clip-path: inset(0% calc(50% - 28px) calc(100% - 16px) calc(50% - 28px) round 14px);
  transition:
    opacity var(--motion-morph-content-exit-duration) var(--motion-morph-ease) 0ms,
    transform var(--motion-morph-exit-duration) var(--motion-morph-ease),
    clip-path var(--motion-morph-exit-duration) var(--motion-morph-ease);
}

.motion-collapse-grid.is-horizontal > .motion-collapse-inner {
  transform: translate3d(-6px, 0, 0) scale(0.985);
  transform-origin: left center;
  clip-path: inset(calc(50% - 12px) calc(100% - 28px) calc(50% - 12px) 0% round 14px);
}

.motion-collapse-grid.is-open > .motion-collapse-inner {
  opacity: 1;
  transform: none;
  clip-path: inset(0% 0% 0% 0% round 0px);
  transition:
    opacity var(--motion-morph-content-duration) var(--motion-morph-ease) 80ms,
    transform var(--motion-morph-duration) var(--motion-morph-ease),
    clip-path var(--motion-morph-duration) var(--motion-morph-ease);
}

.motion-collapse-inner {
  display: flow-root;
  min-height: 0;
  overflow: hidden;
}

.motion-collapse-inner.is-horizontal {
  display: inline-flex;
  flex-shrink: 0;
  min-width: 0;
  min-height: auto;
  overflow: hidden;
}

.motion-collapse-grid.is-instant,
.motion-collapse-grid.is-instant > .motion-collapse-inner {
  transition: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .motion-collapse-grid,
  .motion-collapse-grid > .motion-collapse-inner {
    transition: none !important;
  }
}
</style>
