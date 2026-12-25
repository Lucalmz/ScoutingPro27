<script lang="ts">
let activeCloseHandler: (() => void) | null = null
let uidCounter = 0

export interface LiquidSelectOption<T extends string | number = string | number> {
  value: T
  label: string
  disabled?: boolean
  dotStatus?: 'online' | 'offline' | 'primary' | 'warning' | 'danger' | null
  colorSwatch?: string | null
  description?: string
}
</script>

<script setup lang="ts" generic="T extends string | number = string | number">
import { computed, nextTick, onBeforeUnmount, ref, useAttrs, watch } from 'vue'
import { LayoutGroup, motion } from 'motion-v'
import LiquidMorphPopover from './LiquidMorphPopover.vue'
import { SPRING_SNAPPY, type LiquidPopoverAnchor } from '@/utils/motion'

defineOptions({
  inheritAttrs: false
})

const props = withDefaults(
  defineProps<{
    modelValue?: T | null
    options: LiquidSelectOption<T>[]
    placeholder?: string
    disabled?: boolean
    size?: 'xs' | 'sm' | 'md'
    block?: boolean
    id?: string
    dataTestid?: string
    triggerClass?: string | string[] | Record<string, boolean>
    menuClass?: string | string[] | Record<string, boolean>
    ariaLabel?: string
    ariaLabelledby?: string
    title?: string
    minMenuWidth?: number
  }>(),
  {
    modelValue: undefined,
    placeholder: '',
    disabled: false,
    size: 'sm',
    block: false,
    id: undefined,
    dataTestid: undefined,
    triggerClass: undefined,
    menuClass: undefined,
    ariaLabel: undefined,
    ariaLabelledby: undefined,
    title: undefined,
    minMenuWidth: 0
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: T]
  change: [value: T]
}>()

const attrs = useAttrs()
const isTestEnv = import.meta.env.MODE === 'test'
const uid = ++uidCounter
const listboxId = `liquid-select-list-${uid}`

const triggerRef = ref<HTMLButtonElement | null>(null)
const portalRef = ref<HTMLDivElement | null>(null)
const isOpen = ref(false)
const hasOpened = ref(isTestEnv)
const placement = ref<'bottom' | 'top'>('bottom')
const horizontalAlign = ref<'left' | 'right'>('left')
const highlightedIndex = ref(-1)
const teleportTarget = ref<string | Element>('body')

const portalStyle = ref<Record<string, string>>({})
const popoverStyle = ref<Record<string, string>>({})
const seedSize = ref({ width: 44, height: 28 })
let openedTriggerPos: { top: number; left: number } | null = null

const selectedOption = computed(() =>
  props.options.find((opt) => String(opt.value) === String(props.modelValue ?? '')) ?? null
)

const displayLabel = computed(() => {
  if (selectedOption.value) return selectedOption.value.label
  if (props.placeholder) return props.placeholder
  return props.options[0]?.label ?? ''
})

const popoverAnchor = computed<LiquidPopoverAnchor>(() => {
  if (placement.value === 'top') {
    return horizontalAlign.value === 'right' ? 'bottom-right' : 'bottom-left'
  }
  return horizontalAlign.value === 'right' ? 'top-right' : 'top-left'
})

const activeOptionId = computed(() => {
  if (highlightedIndex.value < 0 || highlightedIndex.value >= props.options.length) return undefined
  return `liquid-select-opt-${uid}-${highlightedIndex.value}`
})

const passthroughTriggerAttrs = computed(() => {
  const { class: cls, style: _style, ...rest } = attrs
  return { cls, rest }
})

function isSelected(value: string | number): boolean {
  return String(value) === String(props.modelValue ?? '')
}

function findFirstEnabledIndex(from = 0, step: 1 | -1 = 1): number {
  const len = props.options.length
  if (len === 0) return -1
  let i = from
  for (let count = 0; count < len; count++) {
    const idx = ((i % len) + len) % len
    if (!props.options[idx]?.disabled) return idx
    i += step
  }
  return -1
}

function computePosition() {
  if (isTestEnv || !triggerRef.value) return
  const rect = triggerRef.value.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight

  openedTriggerPos = { top: rect.top, left: rect.left }
  seedSize.value = {
    width: Math.max(36, Math.round(rect.width)),
    height: Math.max(24, Math.round(rect.height))
  }

  const hostDialog = triggerRef.value.closest('dialog')
  teleportTarget.value = hostDialog ?? 'body'

  const estHeight = Math.min(256, Math.max(44, props.options.length * 32 + 12))
  const spaceBelow = vh - rect.bottom - 8
  const spaceAbove = rect.top - 8
  const openAbove = spaceBelow < Math.min(210, estHeight) && spaceAbove > spaceBelow
  placement.value = openAbove ? 'top' : 'bottom'

  const targetMinWidth = Math.max(rect.width, props.minMenuWidth || 0)
  const nearRightEdge = rect.left + Math.max(targetMinWidth, 210) > vw - 8 && rect.right > vw - rect.left
  horizontalAlign.value = nearRightEdge ? 'right' : 'left'

  const topPx = openAbove ? Math.max(8, rect.top - 6) : Math.min(vh - 8, rect.bottom + 6)
  const clampedWidth = Math.max(32, Math.round(rect.width))
  const minW = Math.max(clampedWidth, props.minMenuWidth || 0)

  if (nearRightEdge) {
    const rightOffset = Math.max(8, Math.round(vw - rect.right))
    const maxAvailWidth = Math.min(360, Math.max(180, rect.right - 8))
    portalStyle.value = {
      position: 'fixed',
      top: `${Math.round(topPx)}px`,
      right: `${rightOffset}px`,
      width: `${clampedWidth}px`,
      height: '0px',
      zIndex: '10050'
    }
    popoverStyle.value = {
      '--ls-min-w': `${minW}px`,
      maxWidth: `${Math.round(maxAvailWidth)}px`,
      maxHeight: `${Math.max(120, Math.round((openAbove ? spaceAbove : spaceBelow) - 8))}px`
    }
  } else {
    const clampedLeft = Math.max(8, Math.min(rect.left, vw - Math.min(vw - 16, Math.max(clampedWidth, 160)) - 8))
    const maxAvailWidth = Math.min(360, Math.max(180, vw - clampedLeft - 8))
    portalStyle.value = {
      position: 'fixed',
      top: `${Math.round(topPx)}px`,
      left: `${Math.round(clampedLeft)}px`,
      width: `${clampedWidth}px`,
      height: '0px',
      zIndex: '10050'
    }
    popoverStyle.value = {
      '--ls-min-w': `${minW}px`,
      maxWidth: `${Math.round(maxAvailWidth)}px`,
      maxHeight: `${Math.max(120, Math.round((openAbove ? spaceAbove : spaceBelow) - 8))}px`
    }
  }
}

function attachGlobalListeners() {
  document.addEventListener('pointerdown', onOutsidePointerDown, true)
  window.addEventListener('scroll', onExternalScroll, true)
  window.addEventListener('resize', closeMenu)
}

function detachGlobalListeners() {
  document.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('scroll', onExternalScroll, true)
  window.removeEventListener('resize', closeMenu)
}

function prewarmPopover() {
  if (!props.disabled && !hasOpened.value) {
    hasOpened.value = true
  }
}

function scrollOptionIntoView(el: Element | null | undefined) {
  if (!(el instanceof HTMLElement)) return
  const listEl = el.closest('.liquid-morph-popover')
  if (!(listEl instanceof HTMLElement)) return
  const elTop = el.offsetTop
  const elBottom = elTop + el.offsetHeight
  if (elTop < listEl.scrollTop) {
    listEl.scrollTop = elTop
  } else if (elBottom > listEl.scrollTop + listEl.clientHeight) {
    listEl.scrollTop = elBottom - listEl.clientHeight
  }
}

let isUnmounted = false

async function openMenu() {
  if (props.disabled || isUnmounted) return
  if (activeCloseHandler && activeCloseHandler !== closeMenu) {
    activeCloseHandler()
  }
  activeCloseHandler = closeMenu
  computePosition()

  const selectedIdx = props.options.findIndex((opt) => isSelected(opt.value) && !opt.disabled)
  highlightedIndex.value = selectedIdx >= 0 ? selectedIdx : findFirstEnabledIndex(0, 1)

  if (!hasOpened.value) {
    hasOpened.value = true
    if (!isTestEnv) {
      await nextTick()
      if (isUnmounted) return
    }
  }

  isOpen.value = true
  attachGlobalListeners()

  await nextTick()
  if (isUnmounted) return
  const activeEl = portalRef.value?.querySelector('.liquid-select-option.active, .liquid-select-option.highlighted')
  scrollOptionIntoView(activeEl)
}

function closeMenu() {
  if (!isOpen.value) return
  isOpen.value = false
  openedTriggerPos = null
  if (activeCloseHandler === closeMenu) {
    activeCloseHandler = null
  }
  detachGlobalListeners()
}

function toggleMenu() {
  if (props.disabled) return
  if (isOpen.value) {
    closeMenu()
  } else {
    void openMenu()
  }
}

function selectOption(opt: LiquidSelectOption<T>) {
  if (opt.disabled) return
  const changed = !isSelected(opt.value)
  emit('update:modelValue', opt.value)
  if (changed) {
    emit('change', opt.value)
  }
  closeMenu()
  triggerRef.value?.focus({ preventScroll: true })
}

function moveHighlight(step: 1 | -1) {
  if (props.options.length === 0) return
  const start = highlightedIndex.value < 0 ? (step > 0 ? 0 : props.options.length - 1) : highlightedIndex.value + step
  const next = findFirstEnabledIndex(start, step)
  if (next >= 0) {
    highlightedIndex.value = next
    nextTick().then(() => {
      const el = portalRef.value?.querySelector(`#liquid-select-opt-${uid}-${next}`)
      scrollOptionIntoView(el)
    })
  }
}

function onTriggerKeydown(e: KeyboardEvent) {
  if (props.disabled) return
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault()
      if (!isOpen.value) {
        void openMenu()
      } else {
        moveHighlight(1)
      }
      break
    case 'ArrowUp':
      e.preventDefault()
      if (!isOpen.value) {
        void openMenu()
      } else {
        moveHighlight(-1)
      }
      break
    case 'Home':
      if (isOpen.value) {
        e.preventDefault()
        highlightedIndex.value = findFirstEnabledIndex(0, 1)
      }
      break
    case 'End':
      if (isOpen.value) {
        e.preventDefault()
        highlightedIndex.value = findFirstEnabledIndex(props.options.length - 1, -1)
      }
      break
    case 'Enter':
    case ' ':
      e.preventDefault()
      if (!isOpen.value) {
        void openMenu()
      } else {
        const highlightedOpt = highlightedIndex.value >= 0 ? props.options[highlightedIndex.value] : undefined
        if (highlightedOpt) {
          selectOption(highlightedOpt)
        } else {
          closeMenu()
        }
      }
      break
    case 'Escape':
      if (isOpen.value) {
        e.preventDefault()
        e.stopPropagation()
        closeMenu()
      }
      break
    case 'Tab':
      if (isOpen.value) {
        closeMenu()
      }
      break
  }
}

function onOutsidePointerDown(e: PointerEvent) {
  const target = e.target as Node | null
  if (!target) return
  if (triggerRef.value?.contains(target)) return
  if (portalRef.value?.contains(target)) return
  closeMenu()
}

function onExternalScroll(e: Event) {
  const target = e.target as Node | null
  if (target && portalRef.value?.contains(target)) return
  if (triggerRef.value && openedTriggerPos) {
    const cur = triggerRef.value.getBoundingClientRect()
    if (Math.abs(cur.top - openedTriggerPos.top) < 8 && Math.abs(cur.left - openedTriggerPos.left) < 8) {
      return
    }
  }
  closeMenu()
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled && isOpen.value) closeMenu()
  }
)

onBeforeUnmount(() => {
  isUnmounted = true
  if (activeCloseHandler === closeMenu) {
    activeCloseHandler = null
  }
  detachGlobalListeners()
})
</script>

<template>
  <div
    class="liquid-select"
    :class="[
      `size-${size}`,
      { 'is-open': isOpen, 'is-disabled': disabled, 'is-block': block }
    ]"
  >
    <button
      :id="id"
      ref="triggerRef"
      type="button"
      class="liquid-select-trigger"
      :class="[triggerClass, passthroughTriggerAttrs.cls, { open: isOpen }]"
      :disabled="disabled"
      :title="title || displayLabel"
      :aria-label="ariaLabel"
      :aria-labelledby="ariaLabelledby"
      aria-haspopup="listbox"
      :aria-expanded="isOpen"
      :aria-controls="listboxId"
      :aria-activedescendant="isOpen ? activeOptionId : undefined"
      :data-testid="dataTestid ?? (passthroughTriggerAttrs.rest['data-testid'] as string | undefined)"
      :data-value="modelValue ?? ''"
      v-bind="passthroughTriggerAttrs.rest"
      @pointerenter="prewarmPopover"
      @focus="prewarmPopover"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <span
        v-if="selectedOption?.dotStatus"
        class="liquid-select-dot"
        :class="`dot-${selectedOption.dotStatus}`"
        aria-hidden="true"
      />
      <span
        v-else-if="selectedOption?.colorSwatch"
        class="liquid-select-swatch"
        :style="{ backgroundColor: selectedOption.colorSwatch }"
        aria-hidden="true"
      />
      <span class="liquid-select-value" :class="{ 'is-placeholder': !selectedOption && placeholder }">
        {{ displayLabel }}
      </span>
      <span class="material-icons liquid-select-chevron" :class="{ rotated: isOpen }" aria-hidden="true">
        expand_more
      </span>
    </button>

    <Teleport v-if="hasOpened" :to="teleportTarget" :disabled="isTestEnv">
      <div
        ref="portalRef"
        class="liquid-select-portal"
        :class="[
          placement === 'top' ? 'placement-top' : 'placement-bottom',
          horizontalAlign === 'right' ? 'align-right' : 'align-left',
          { 'is-open': isOpen, 'is-test-env': isTestEnv }
        ]"
        :style="isTestEnv ? undefined : portalStyle"
      >
        <LiquidMorphPopover
          :id="listboxId"
          :open="isOpen"
          :anchor="popoverAnchor"
          :trigger="triggerRef"
          :seed-width="seedSize.width"
          :seed-height="seedSize.height"
          :seed-radius="10"
          :content-delay-ms="110"
          :style="isTestEnv ? undefined : popoverStyle"
          class="liquid-select-popover"
          :class="[menuClass, placement === 'top' ? 'is-above' : 'is-below']"
          role="listbox"
          :aria-labelledby="id"
          @mousedown.stop
        >
          <LayoutGroup :id="`liquid-select-lg-${uid}`">
            <div v-if="options.length === 0" class="liquid-select-empty">
              {{ placeholder || '—' }}
            </div>
            <button
              v-for="(opt, idx) in options"
              :id="`liquid-select-opt-${uid}-${idx}`"
              :key="String(opt.value)"
              type="button"
              role="option"
              class="liquid-select-option"
              :class="{
                active: isSelected(opt.value),
                highlighted: idx === highlightedIndex,
                disabled: Boolean(opt.disabled)
              }"
              :aria-selected="isSelected(opt.value)"
              :disabled="Boolean(opt.disabled)"
              :data-value="String(opt.value)"
              @mouseenter="highlightedIndex = idx"
              @click.stop="selectOption(opt)"
            >
              <motion.span
                v-if="isSelected(opt.value)"
                :layout-id="`liquid-select-pill-${uid}`"
                :transition="SPRING_SNAPPY"
                class="liquid-select-option-active-bg"
                aria-hidden="true"
              />
              <span class="liquid-select-option-content">
                <span
                  v-if="opt.dotStatus"
                  class="liquid-select-dot"
                  :class="`dot-${opt.dotStatus}`"
                  aria-hidden="true"
                />
                <span
                  v-else-if="opt.colorSwatch"
                  class="liquid-select-swatch"
                  :style="{ backgroundColor: opt.colorSwatch }"
                  aria-hidden="true"
                />
                <span class="liquid-select-option-text">
                  <span class="liquid-select-option-label">{{ opt.label }}</span>
                  <span v-if="opt.description" class="liquid-select-option-desc">{{ opt.description }}</span>
                </span>
                <span
                  v-if="isSelected(opt.value)"
                  class="material-icons liquid-select-check"
                  aria-hidden="true"
                >
                  check
                </span>
              </span>
            </button>
          </LayoutGroup>
        </LiquidMorphPopover>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.liquid-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}

.liquid-select.is-block {
  display: flex;
  width: 100%;
}

.liquid-select-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-width: 0;
  padding: 6px 8px 6px 10px;
  border-radius: 7px;
  background: var(--input);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  user-select: none;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

.liquid-select.size-xs .liquid-select-trigger {
  padding: 4px 6px 4px 8px;
  font-size: 11.5px;
  border-radius: 6px;
}

.liquid-select.size-md .liquid-select-trigger {
  padding: 8px 10px 8px 12px;
  font-size: 13px;
  border-radius: 8px;
}

.liquid-select-trigger:hover:not(:disabled) {
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.liquid-select-trigger.open,
.liquid-select-trigger:focus-visible {
  outline: none;
  border-color: var(--primary);
  box-shadow: var(--focus-ring-sm);
}

.liquid-select-trigger:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.liquid-select-value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.liquid-select-value.is-placeholder {
  color: var(--muted-foreground);
}

.liquid-select-chevron {
  font-size: 16px;
  line-height: 1;
  flex-shrink: 0;
  color: var(--muted-foreground);
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out);
}

.liquid-select-chevron.rotated {
  transform: rotate(180deg);
  color: var(--primary);
}

.liquid-select-portal {
  pointer-events: none;
}

.liquid-select-portal.is-open {
  pointer-events: auto;
}

.liquid-select-portal.is-test-env {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  min-width: 100%;
  z-index: 60;
}

.liquid-select-popover {
  position: absolute;
  left: 0;
  top: 0;
  width: max-content;
  min-width: var(--ls-min-w, 100%);
  max-height: 248px;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--popover);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: var(--shadow-3);
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  pointer-events: auto;
}

.liquid-select-popover.is-animating {
  min-width: 0;
  overflow: hidden;
}

.liquid-select-popover.is-above {
  top: auto;
  bottom: 0;
}

.liquid-select-portal.align-right .liquid-select-popover {
  left: auto;
  right: 0;
}

.liquid-select-portal.is-test-env .liquid-select-popover {
  position: relative;
}

.liquid-select-empty {
  padding: 8px 10px;
  font-size: 12px;
  color: var(--muted-foreground);
  text-align: center;
}

.liquid-select-option {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--foreground);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.liquid-select-option:hover:not(:disabled),
.liquid-select-option.highlighted:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-subtle, var(--border));
}

.liquid-select-option.active {
  border-color: var(--primary);
  background: transparent;
  font-weight: 700;
}

.liquid-select-option.active.highlighted:not(:disabled),
.liquid-select-option.active:hover:not(:disabled) {
  background: transparent;
  border-color: var(--primary);
}

.liquid-select-option:disabled,
.liquid-select-option.disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.liquid-select-option-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-success-bg, rgba(57, 255, 20, 0.1));
  pointer-events: none;
  z-index: 0;
}

.liquid-select-option-content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
}

.liquid-select-option-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.liquid-select-option-label {
  overflow-wrap: anywhere;
}

.liquid-select-option-desc {
  font-size: 10.5px;
  color: var(--muted-foreground);
  font-weight: 400;
}

.liquid-select-check {
  font-size: 14px;
  flex-shrink: 0;
  color: var(--primary);
}

.liquid-select-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
  background: var(--muted-foreground);
}

.liquid-select-dot.dot-online,
.liquid-select-dot.dot-primary {
  background: var(--primary);
}

.liquid-select-dot.dot-offline {
  background: var(--muted-foreground);
  opacity: 0.6;
}

.liquid-select-dot.dot-warning {
  background: var(--status-warning);
}

.liquid-select-dot.dot-danger {
  background: var(--destructive);
}

.liquid-select-swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
  border: 1px solid var(--border-strong);
}

@media (prefers-reduced-motion: reduce) {
  .liquid-select-trigger,
  .liquid-select-chevron,
  .liquid-select-option {
    /* motion-exempt: prefers-reduced-motion override */
    transition-duration: 0.01ms !important;
  }
}
</style>
