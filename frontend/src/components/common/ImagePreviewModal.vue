<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { MODAL_BACKDROP, SPRING_CRISP, EASE_OUT, EASE_BLOOM } from '@/utils/motion'
import {
  VT_INSTANT_TRANSITION,
  animateVtPseudo,
  canUseViewTransition,
  runLocalViewTransition
} from '@/utils/viewTransition'

let t = (key: string): string => {
  if (key === 'image_preview.view_original') return '查看原图'
  if (key === 'image_preview.close') return '关闭'
  if (key === 'image_preview.prev_image') return '上一张'
  if (key === 'image_preview.next_image') return '下一张'
  return key
}

try {
  const i18n = useI18n()
  t = i18n.t
} catch {
  // Fallback for isolated unit tests mounted without i18n plugin
}

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    imageUrl?: string | null
    images?: string[]
    initialIndex?: number
    title?: string
    zoomId?: string | null
  }>(),
  {
    imageUrl: null,
    images: () => [],
    initialIndex: 0,
    title: '',
    zoomId: null
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const activeIndex = ref(props.initialIndex)
const vtActive = ref(false)
const activeZoomName = ref<string | null>(null)
let activeZoomSourceEl: HTMLElement | null = null
let openedZoomIndex = 0
let isClosingZoom = false

function sanitizeZoomId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_')
}

const effectiveZoomName = computed(() => {
  if (activeZoomName.value) return activeZoomName.value
  if (props.zoomId) return `image-zoom-${sanitizeZoomId(props.zoomId)}`
  return ''
})

function clearSourceElZoomStyles(el: HTMLElement | null) {
  if (!el) return
  el.style.viewTransitionName = ''
  el.style.removeProperty('view-transition-class')
}

function animateImageZoomGroup(vtName: string, direction: 'open' | 'close') {
  const duration = direction === 'open' ? 600 : 360
  const keyframes: Keyframe[] =
    direction === 'open'
      ? [{ borderRadius: '12px' }, { borderRadius: '0px' }]
      : [{ borderRadius: '0px' }, { borderRadius: '12px' }]
  animateVtPseudo(`::view-transition-group(${vtName})`, keyframes, {
    duration,
    easing: `cubic-bezier(${EASE_BLOOM.join(', ')})`
  })
}

async function openWithZoom(
  sourceEl: HTMLElement | null | undefined,
  id: string,
  openModal: () => void
): Promise<void> {
  if (!sourceEl || !sourceEl.isConnected || !canUseViewTransition()) {
    vtActive.value = false
    activeZoomName.value = null
    activeZoomSourceEl = null
    openModal()
    return
  }

  const vtName = `image-zoom-${sanitizeZoomId(id)}`
  activeZoomSourceEl = sourceEl
  activeZoomName.value = vtName
  openedZoomIndex = props.initialIndex
  vtActive.value = true

  sourceEl.style.viewTransitionName = vtName
  sourceEl.style.setProperty('view-transition-class', 'image-zoom-piece')

  await runLocalViewTransition({
    type: 'image-zoom',
    dataset: { zoomDirection: 'open' },
    update: async () => {
      clearSourceElZoomStyles(sourceEl)
      openModal()
      await nextTick()
      openedZoomIndex = activeIndex.value
    },
    onReady: () => {
      animateImageZoomGroup(vtName, 'open')
      animateVtPseudo(
        '::view-transition-new(image-zoom-backdrop)',
        [{ opacity: 0 }, { opacity: 1 }],
        { duration: 360, easing: `cubic-bezier(${EASE_OUT.join(', ')})`, fill: 'both' }
      )
    },
    onFinish: () => {
      clearSourceElZoomStyles(sourceEl)
      vtActive.value = false
    }
  })
}

defineExpose({ openWithZoom })

watch(
  () => props.initialIndex,
  (val) => {
    activeIndex.value = val
  }
)

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      activeIndex.value = props.initialIndex
    } else if (!isClosingZoom) {
      clearSourceElZoomStyles(activeZoomSourceEl)
      activeZoomName.value = null
      activeZoomSourceEl = null
      vtActive.value = false
    }
  }
)

const currentDisplayUrl = computed(() => {
  if (props.images && props.images.length > 0) {
    const idx = Math.max(0, Math.min(activeIndex.value, props.images.length - 1))
    return props.images[idx] || props.imageUrl || ''
  }
  return props.imageUrl || ''
})

const hasMultiple = computed(() => props.images && props.images.length > 1)

let closeZoomEpoch = 0

async function close() {
  if (isClosingZoom) return
  const vtName = effectiveZoomName.value
  const sourceEl = activeZoomSourceEl
  const canReverseZoom = Boolean(
    vtName &&
    sourceEl &&
    sourceEl.isConnected &&
    activeIndex.value === openedZoomIndex &&
    canUseViewTransition()
  )

  if (!canReverseZoom || !vtName || !sourceEl) {
    clearSourceElZoomStyles(sourceEl)
    activeZoomName.value = null
    activeZoomSourceEl = null
    vtActive.value = false
    emit('update:modelValue', false)
    return
  }

  const epoch = ++closeZoomEpoch
  isClosingZoom = true
  vtActive.value = true
  await runLocalViewTransition({
    type: 'image-zoom',
    dataset: { zoomDirection: 'close' },
    update: async () => {
      emit('update:modelValue', false)
      sourceEl.style.viewTransitionName = vtName
      sourceEl.style.setProperty('view-transition-class', 'image-zoom-piece')
      await nextTick()
    },
    onReady: () => {
      animateImageZoomGroup(vtName, 'close')
      animateVtPseudo(
        '::view-transition-old(image-zoom-backdrop)',
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: 260, easing: `cubic-bezier(${EASE_OUT.join(', ')})`, fill: 'both' }
      )
    },
    onFinish: () => {
      if (epoch !== closeZoomEpoch) return
      clearSourceElZoomStyles(sourceEl)
      activeZoomName.value = null
      activeZoomSourceEl = null
      vtActive.value = false
      isClosingZoom = false
    }
  })
}

function prev() {
  if (!props.images || props.images.length <= 1) return
  activeIndex.value = (activeIndex.value - 1 + props.images.length) % props.images.length
}

function next() {
  if (!props.images || props.images.length <= 1) return
  activeIndex.value = (activeIndex.value + 1) % props.images.length
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.modelValue) return
  if (e.key === 'Escape') {
    close()
  } else if (e.key === 'ArrowLeft') {
    prev()
  } else if (e.key === 'ArrowRight') {
    next()
  }
}

function openOriginal() {
  const url = currentDisplayUrl.value
  if (!url || typeof window === 'undefined') return

  if (url.startsWith('data:')) {
    try {
      const parts = url.split(',')
      const mimeMatch = parts[0]?.match(/:(.*?);/)
      const mime = mimeMatch ? mimeMatch[1] : 'image/webp'
      const base64Data = parts[1] || ''
      const binaryStr = atob(base64Data)
      const len = binaryStr.length
      const bytes = new Uint8Array(len)
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i)
      }
      const blob = new Blob([bytes], { type: mime })
      const blobUrl = URL.createObjectURL(blob)
      window.open(blobUrl, '_blank')
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl)
        } catch {}
      }, 60000)
      return
    } catch (err) {
      console.warn('[ImagePreviewModal] Failed to convert dataUrl to blobUrl:', err)
    }
  }

  window.open(url, '_blank')
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
  }
})

onUnmounted(() => {
  clearSourceElZoomStyles(activeZoomSourceEl)
  activeZoomSourceEl = null
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown)
  }
})
</script>

<template>
  <Teleport to="body">
    <MotionPresence>
      <motion.div
        v-if="modelValue && currentDisplayUrl"
        :initial="vtActive ? false : MODAL_BACKDROP.initial"
        :animate="vtActive ? { opacity: 1 } : MODAL_BACKDROP.animate"
        :exit="vtActive ? undefined : MODAL_BACKDROP.exit"
        :transition="vtActive ? VT_INSTANT_TRANSITION : MODAL_BACKDROP.transition"
        :style="{ viewTransitionName: vtActive ? 'image-zoom-backdrop' : 'none' }"
        class="image-preview-overlay"
        @click.self="close"
        role="dialog"
        aria-modal="true"
      >
        <!-- 顶部操作栏 -->
        <div class="preview-header">
          <div class="header-left">
            <span v-if="title" class="preview-title">{{ title }}</span>
            <span v-if="hasMultiple" class="preview-counter">
              {{ activeIndex + 1 }} / {{ images.length }}
            </span>
          </div>
          <div class="header-actions">
            <button
              type="button"
              class="icon-btn"
              @click="openOriginal"
              :title="t('image_preview.view_original')"
              :aria-label="t('image_preview.view_original')"
            >
              <span class="material-icons">open_in_new</span>
            </button>
            <button
              type="button"
              class="icon-btn close-btn"
              @click="close"
              :title="t('image_preview.close')"
              :aria-label="t('image_preview.close')"
            >
              <span class="material-icons">close</span>
            </button>
          </div>
        </div>

        <!-- 主体图片展示区 -->
        <div class="preview-body" @click.self="close">
          <!-- 上一张按钮 -->
          <button
            v-if="hasMultiple"
            type="button"
            class="nav-btn prev-btn"
            @click.stop="prev"
            :aria-label="t('image_preview.prev_image')"
          >
            <span class="material-icons">chevron_left</span>
          </button>

          <!-- 图片主体 -->
          <motion.div
            :initial="vtActive ? false : { opacity: 0, scale: 0.96 }"
            :animate="{ opacity: 1, scale: 1 }"
            :exit="vtActive ? undefined : { opacity: 0, scale: 0.96 }"
            :transition="vtActive ? VT_INSTANT_TRANSITION : SPRING_CRISP"
            class="img-container"
          >
            <MotionPresence mode="popLayout" :initial="!vtActive">
              <motion.img
                :key="activeIndex"
                :src="currentDisplayUrl"
                :alt="title || 'Preview'"
                :initial="vtActive ? false : { opacity: 0, scale: 0.985 }"
                :animate="{ opacity: 1, scale: 1 }"
                :exit="vtActive ? undefined : { opacity: 0, scale: 0.985 }"
                :transition="vtActive ? VT_INSTANT_TRANSITION : { duration: 0.2, ease: EASE_OUT }"
                :style="{
                  viewTransitionName: effectiveZoomName || 'none',
                  viewTransitionClass: effectiveZoomName ? 'image-zoom-piece' : undefined
                }"
                class="preview-image"
              />
            </MotionPresence>
          </motion.div>

          <!-- 下一张按钮 -->
          <button
            v-if="hasMultiple"
            type="button"
            class="nav-btn next-btn"
            @click.stop="next"
            :aria-label="t('image_preview.next_image')"
          >
            <span class="material-icons">chevron_right</span>
          </button>
        </div>
      </motion.div>
    </MotionPresence>
  </Teleport>
</template>

<style scoped>
.image-preview-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--g-950) 94%, transparent);
  z-index: 9999;
  display: flex;
  flex-direction: column;
  user-select: none;
}

.preview-header {
  height: 56px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: linear-gradient(to bottom, color-mix(in srgb, var(--g-950) 75%, transparent), transparent);
  color: var(--g-50);
  z-index: 10;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.preview-title {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.2px;
  color: var(--g-100);
  max-width: 60vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-counter {
  font-size: 13px;
  padding: 2px 8px;
  background: color-mix(in srgb, var(--g-100) 14%, transparent);
  border-radius: 12px;
  color: var(--g-200);
  font-variant-numeric: tabular-nums;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-btn {
  background: color-mix(in srgb, var(--g-100) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--g-100) 16%, transparent);
  color: var(--g-50);
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.icon-btn:hover {
  background: color-mix(in srgb, var(--g-100) 22%, transparent);
  transform: scale(1.05);
}

.icon-btn:active {
  transform: scale(0.95);
}

.close-btn:hover {
  background: color-mix(in srgb, var(--status-error) 85%, transparent);
  border-color: transparent;
}

.preview-body {
  flex: 1;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  overflow: hidden;
}

.img-container {
  max-width: 92vw;
  max-height: 86vh;
  display: flex;
  align-items: center;
  justify-content: center;
}

.preview-image {
  max-width: 92vw;
  max-height: 86vh;
  object-fit: contain;
  border-radius: 8px;
  box-shadow: var(--shadow-3);
  pointer-events: auto;
}

.nav-btn {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  background: color-mix(in srgb, var(--g-950) 60%, transparent);
  border: 1px solid color-mix(in srgb, var(--g-100) 20%, transparent);
  color: var(--g-50);
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
  z-index: 10;
}

.nav-btn:hover {
  background: color-mix(in srgb, var(--g-100) 20%, transparent);
  transform: translateY(-50%) scale(1.1);
}

.prev-btn {
  left: 20px;
}

.next-btn {
  right: 20px;
}

/* Overlay & image crossfade handled by MotionPresence */
</style>

<style>
html[data-transition-type='image-zoom']::view-transition-group(*.image-zoom-piece) {
  z-index: 10000;
  overflow: clip;
  animation-duration: 600ms;
  animation-timing-function: var(--motion-ease-bloom);
}

html[data-transition-type='image-zoom'][data-zoom-direction='close']::view-transition-group(*.image-zoom-piece) {
  animation-duration: 360ms;
}

html[data-transition-type='image-zoom']::view-transition-old(*.image-zoom-piece),
html[data-transition-type='image-zoom']::view-transition-new(*.image-zoom-piece) {
  width: 100%;
  height: 100%;
  object-fit: contain;
  mix-blend-mode: normal;
  animation-duration: 600ms;
  animation-timing-function: var(--motion-ease-bloom);
}

html[data-transition-type='image-zoom'][data-zoom-direction='close']::view-transition-old(*.image-zoom-piece),
html[data-transition-type='image-zoom'][data-zoom-direction='close']::view-transition-new(*.image-zoom-piece) {
  animation-duration: 360ms;
}
</style>
