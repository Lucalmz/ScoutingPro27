<script setup lang="ts">
import { computed, ref, nextTick, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import { useConfirm } from '@/composables/useConfirm'
import {
  DRAWER_RIGHT,
  EASE_LIQUID,
  LIQUID_MS,
  SPRING_GENTLE,
  SPRING_LINEAR_SMOOTH,
  SPRING_LIQUID,
  isReducedMotionPreferred
} from '@/utils/motion'
import type { AiThreadSummary } from '@/types'

const props = defineProps<{
  threads: AiThreadSummary[]
  activeThreadId: string
  streamingByThread: Record<string, any>
  docked?: boolean
}>()

const emit = defineEmits<{
  select: [threadId: string]
  create: []
  rename: [payload: { threadId: string; title: string }]
  togglePin: [threadId: string]
  delete: [threadId: string]
  exportActive: []
  close: []
}>()

const { t } = useI18n()
const { showConfirm } = useConfirm()

const searchQuery = ref('')
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const renameInputRef = ref<HTMLInputElement[] | null>(null)
const sidebarAsideRef = ref<HTMLElement | { $el?: HTMLElement } | null>(null)
let sidebarSurfaceAnim: Animation | null = null

onMounted(() => {
  if (props.docked || isReducedMotionPreferred()) return
  const rawRef = sidebarAsideRef.value
  const el = rawRef && '$el' in rawRef ? rawRef.$el : (rawRef as HTMLElement | null)
  if (!el || typeof el.animate !== 'function') return
  el.style.transformOrigin = 'left center'
  el.style.willChange = 'transform, opacity'
  const anim = el.animate(
    [
      { transform: 'translate3d(-18px, 0, 0) scaleX(0.975)', opacity: 0.85 },
      { transform: 'translate3d(0px, 0, 0) scaleX(1)', opacity: 1 }
    ],
    {
      duration: LIQUID_MS.sheet,
      easing: SPRING_LINEAR_SMOOTH,
      fill: 'none'
    }
  )
  sidebarSurfaceAnim = anim
  void Promise.resolve(anim?.finished)
    .catch(() => {})
    .finally(() => {
      if (sidebarSurfaceAnim === anim) {
        sidebarSurfaceAnim = null
        el.style.removeProperty('will-change')
      }
    })
})

onUnmounted(() => {
  if (sidebarSurfaceAnim) {
    sidebarSurfaceAnim.cancel()
    sidebarSurfaceAnim = null
  }
})

const filteredThreads = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return props.threads
  return props.threads.filter(
    tr =>
      tr.title.toLowerCase().includes(q) ||
      (tr.lastMessagePreview || '').toLowerCase().includes(q)
  )
})

function startRename(tr: AiThreadSummary) {
  renamingId.value = tr.id
  renameDraft.value = tr.title
  nextTick(() => {
    renameInputRef.value?.[0]?.focus()
    renameInputRef.value?.[0]?.select()
  })
}

function commitRename(threadId: string) {
  if (renamingId.value !== threadId) return
  const clean = renameDraft.value.trim()
  renamingId.value = null
  if (clean) {
    emit('rename', { threadId, title: clean })
  }
}

async function confirmDelete(tr: AiThreadSummary) {
  const ok = await showConfirm({
    title: t('confirm_dialog.title'),
    message: t('ai.delete_thread_confirm', { title: tr.title }),
    type: 'danger',
    confirmText: t('confirm_dialog.danger_confirm'),
    cancelText: t('confirm_dialog.cancel')
  })
  if (ok) {
    emit('delete', tr.id)
  }
}
</script>

<template>
  <motion.aside
    ref="sidebarAsideRef"
    class="thread-sidebar"
    :class="{ docked }"
    :initial="docked ? { opacity: 0, x: -20, scale: 0.985 } : { opacity: 0, x: '-100%' }"
    :animate="docked ? { opacity: 1, x: 0, scale: 1 } : { opacity: 1, x: 0 }"
    :exit="docked ? { opacity: 0, x: -20, scale: 0.985, transition: { duration: 0.26, ease: EASE_LIQUID } } : { opacity: 0, x: '-100%', transition: { duration: 0.26, ease: EASE_LIQUID } }"
    :transition="docked ? SPRING_GENTLE : DRAWER_RIGHT.transition"
  >
    <div class="sidebar-top">
      <button type="button" class="btn-new-thread" @click="emit('create')">
        <span class="material-icons">add_comment</span>
        <span>{{ t('ai.new_thread') }}</span>
      </button>
      <button v-if="!docked" type="button" class="btn-close-sidebar" @click="emit('close')" :aria-label="t('team_drawer.close')">
        <span class="material-icons">close</span>
      </button>
    </div>

    <div class="sidebar-search">
      <span class="material-icons search-icon">search</span>
      <input
        v-model="searchQuery"
        type="text"
        :placeholder="t('ai.search_threads')"
      />
    </div>

    <LayoutGroup id="ai-thread-sidebar">
      <div class="threads-scroll">
        <div v-if="filteredThreads.length === 0" class="threads-empty">
          {{ t('ai.no_threads_match') }}
        </div>
        <div
          v-for="tr in filteredThreads"
          :key="tr.id"
          class="thread-row"
          :class="{ active: tr.id === activeThreadId }"
          @click="emit('select', tr.id)"
        >
          <motion.span
            v-if="tr.id === activeThreadId"
            layout-id="ai-thread-active-pill"
            :transition="SPRING_LIQUID"
            class="thread-active-pill"
            aria-hidden="true"
          />
          <div v-if="renamingId === tr.id" class="rename-row" @click.stop>
            <input
              ref="renameInputRef"
              v-model="renameDraft"
              type="text"
              @keydown.enter.prevent="commitRename(tr.id)"
              @keydown.esc="renamingId = null"
              @blur="commitRename(tr.id)"
            />
          </div>
          <template v-else>
            <div class="thread-row-main">
              <span v-if="tr.pinned" class="material-icons pin-indicator">push_pin</span>
              <span v-if="streamingByThread[tr.id]" class="streaming-dot"></span>
              <span class="thread-title">{{ tr.title }}</span>
              <span class="thread-count">{{ tr.messageCount }}</span>
            </div>
            <div v-if="tr.lastMessagePreview" class="thread-preview">
              {{ tr.lastMessagePreview }}
            </div>
            <div class="thread-hover-actions" @click.stop>
              <button
                type="button"
                class="btn-thr-act"
                @click="emit('togglePin', tr.id)"
                :title="tr.pinned ? t('ai.unpin_thread') : t('ai.pin_thread')"
                :aria-label="tr.pinned ? t('ai.unpin_thread') : t('ai.pin_thread')"
              >
                <span class="material-icons" aria-hidden="true">{{ tr.pinned ? 'keep_off' : 'push_pin' }}</span>
              </button>
              <button
                type="button"
                class="btn-thr-act"
                @click="startRename(tr)"
                :title="t('ai.rename_thread')"
                :aria-label="t('ai.rename_thread')"
              >
                <span class="material-icons" aria-hidden="true">edit</span>
              </button>
              <button
                type="button"
                class="btn-thr-act danger"
                @click="confirmDelete(tr)"
                :title="t('ai.delete_thread')"
                :aria-label="t('ai.delete_thread')"
              >
                <span class="material-icons" aria-hidden="true">delete_outline</span>
              </button>
            </div>
          </template>
        </div>
      </div>
    </LayoutGroup>

    <div class="sidebar-bottom">
      <button type="button" class="btn-export-md" @click="emit('exportActive')" :disabled="!activeThreadId">
        <span class="material-icons">download</span>
        <span>{{ t('ai.export_markdown') }}</span>
      </button>
    </div>
  </motion.aside>
</template>

<style scoped>
.thread-sidebar {
  width: 248px;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface-recessed);
  border-right: 1px solid var(--border);
  flex-shrink: 0;
  min-height: 0;
}

.thread-sidebar:not(.docked) {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 30;
  box-shadow: var(--shadow-2);
}

.sidebar-top {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.btn-new-thread {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--status-ai-bg);
  color: var(--status-ai);
  border: 1px solid var(--status-ai-border);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.btn-new-thread .material-icons {
  font-size: 16px;
}

.btn-close-sidebar {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  padding: 4px;
  cursor: pointer;
  display: inline-flex;
}

.sidebar-search {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px 10px 4px;
  padding: 5px 8px;
  border-radius: 7px;
  background: var(--input);
  border: 1px solid var(--border);
}

.search-icon {
  font-size: 15px;
  color: var(--muted-foreground);
}

.sidebar-search input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: none;
  color: var(--foreground);
  font-size: 12px;
  outline: none;
}

.threads-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.threads-empty {
  padding: 16px 8px;
  font-size: 12px;
  color: var(--muted-foreground);
  text-align: center;
}

.thread-row {
  position: relative;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.thread-row:hover {
  background: var(--surface);
  border-color: var(--border-subtle);
}

.thread-row.active {
  background: transparent;
  border-color: var(--status-ai-border);
}

.thread-active-pill {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: color-mix(in srgb, var(--status-ai-bg) 55%, var(--surface));
  pointer-events: none;
  z-index: 0;
}

.thread-row-main,
.thread-preview,
.rename-row {
  position: relative;
  z-index: 1;
}

.thread-row-main {
  display: flex;
  align-items: center;
  gap: 5px;
}

.pin-indicator {
  font-size: 13px;
  color: var(--primary);
  flex-shrink: 0;
}

.streaming-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--status-ai);
  flex-shrink: 0;
}

.thread-title {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.thread-count {
  font-size: 10px;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.thread-preview {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.thread-hover-actions {
  display: inline-flex;
  gap: 2px;
  position: absolute;
  right: 6px;
  top: 6px;
  z-index: 2;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1px;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-2px);
  transition:
    opacity var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.thread-row:hover .thread-hover-actions,
.thread-row:focus-within .thread-hover-actions {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

.btn-thr-act {
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  padding: 2px 4px;
  cursor: pointer;
  display: inline-flex;
  border-radius: 4px;
}

.btn-thr-act:hover {
  color: var(--foreground);
  background: var(--surface-hover);
}

.btn-thr-act.danger:hover {
  color: var(--status-error);
}

.btn-thr-act .material-icons {
  font-size: 13px;
}

.rename-row input {
  width: 100%;
  box-sizing: border-box;
  padding: 4px 6px;
  border-radius: 5px;
  border: 1px solid var(--status-ai);
  background: var(--input);
  color: var(--foreground);
  font-size: 12px;
}

.sidebar-bottom {
  padding: 10px;
  border-top: 1px solid var(--border-subtle);
}

.btn-export-md {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-export-md:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.btn-export-md:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-export-md .material-icons {
  font-size: 15px;
}

@media (hover: none), (pointer: coarse) {
  .btn-new-thread,
  .btn-export-md {
    min-height: 44px;
    font-size: 13px;
  }
  .btn-close-sidebar {
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
  }
  .sidebar-search input,
  .rename-row input {
    font-size: 16px;
    min-height: 40px;
  }
  .thread-count,
  .thread-preview {
    font-size: 12px;
  }
  .thread-hover-actions {
    position: static;
    opacity: 1;
    pointer-events: auto;
    transform: none;
    margin-top: 6px;
    justify-content: flex-end;
    gap: 8px;
    background: transparent;
    border: none;
    padding: 0;
  }
  .btn-thr-act {
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    background: var(--surface-elevated);
    border: 1px solid var(--border);
  }
  .btn-thr-act .material-icons {
    font-size: 18px;
  }
}
</style>
