<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useInboxStore } from '@/stores/inbox'
import { useUserStore } from '@/stores/user'
import { useToastStore } from '@/stores/toast'
import { useRouter, useRoute } from 'vue-router'
import type { SystemMessage } from '@/types'

let t = (key: string): string => {
  if (key === 'inbox.title') return '消息箱'
  if (key === 'inbox.mark_all_read') return '全部标为已读'
  if (key === 'inbox.clear_all') return '清空'
  if (key === 'inbox.no_messages') return '暂无新消息'
  if (key === 'inbox.mark_read') return '标为已读'
  if (key === 'inbox.delete') return '删除'
  if (key === 'inbox.enter_event_to_view_conflict') return '请先进入对应赛事以查看冲突记录'
  return key
}

try {
  const i18n = useI18n()
  t = i18n.t
} catch {
  // Fallback for isolated unit tests mounted without i18n plugin
}

const inboxStore = useInboxStore()
const userStore = useUserStore()
const router = useRouter()
const route = useRoute()

const isOpen = computed({
  get: () => inboxStore.isOpen,
  set: (val: boolean) => inboxStore.setOpen(val)
})

/** Visibility controlled internally — parent renders this component unconditionally */
const shouldShow = computed(() => userStore.isLoggedIn && route.name !== 'login')

function toggleOpen() {
  inboxStore.toggleOpen()
}

function handleMarkRead(id: string) {
  inboxStore.markRead(id)
}

function handleDelete(id: string) {
  inboxStore.deleteMessage(id)
}

function handleMarkAllRead() {
  inboxStore.markAllRead()
}

function handleClearAll() {
  inboxStore.clearAllMessages()
}

const toastStore = useToastStore()

function handleMessageClick(msg: SystemMessage) {
  if (msg.type === 'conflict' && msg.conflictMatchNumber && msg.conflictTeamNumber) {
    const eventId = msg.eventId || (route.params.eventId as string)
    if (eventId) {
      const levelQuery = msg.conflictTournamentLevel ? `&highlightLevel=${msg.conflictTournamentLevel}` : ''
      router.push(`/event/${eventId}?tab=history&highlightMatch=${msg.conflictMatchNumber}&highlightTeam=${msg.conflictTeamNumber}${levelQuery}`)
      inboxStore.setOpen(false)
    } else {
      toastStore.showToast(t('inbox.enter_event_to_view_conflict'), 'warning')
    }
  }
}
</script>

<template>
  <div class="inbox-widget" v-show="shouldShow" :class="{ 'is-open': isOpen }">
    <!-- Backdrop overlay on mobile/desktop when open to dismiss by tapping outside -->
    <transition name="fade">
      <div v-if="isOpen" class="inbox-backdrop" @click.stop="toggleOpen"></div>
    </transition>

    <div class="inbox-morph-container" @click="!isOpen && toggleOpen()">
      <!-- FAB Content (visible when closed) -->
      <transition name="fade">
        <div v-if="!isOpen" class="inbox-btn-content">
          <span class="material-icons" style="font-size: 26px;">inbox</span>
          <span v-if="inboxStore.unreadCount > 0" class="badge">{{ inboxStore.unreadCount }}</span>
        </div>
      </transition>

      <!-- Dropdown Content (visible when open) -->
      <transition name="fade-delay">
        <div v-if="isOpen" class="inbox-dropdown-content">
          <div class="inbox-header" style="display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <h3 style="margin: 0;">{{ t('inbox.title') }}</h3>
              <span v-if="inboxStore.messages.length > 0" class="inbox-actions" style="display: flex; gap: 6px;">
                <button type="button" class="action-btn" :title="t('inbox.mark_all_read')" @click.stop="handleMarkAllRead">{{ t('inbox.mark_all_read') }}</button>
                <button type="button" class="action-btn clear-all-btn" :title="t('inbox.clear_all')" @click.stop="handleClearAll">{{ t('inbox.clear_all') }}</button>
              </span>
            </div>
            <span class="material-icons close-btn" style="font-size: 20px; cursor: pointer;" @click.stop="toggleOpen">close</span>
          </div>
          <div class="inbox-list">
            <div v-if="inboxStore.messages.length === 0" class="empty">{{ t('inbox.no_messages') }}</div>
            <div
              v-for="msg in inboxStore.messages"
              :key="msg.id"
              class="inbox-item"
              :class="{ unread: !msg.read, clickable: msg.type === 'conflict' }"
              @click.stop="handleMessageClick(msg)"
            >
              <div class="inbox-item-header">
                <h4>{{ msg.title }}</h4>
                <span class="time">{{ new Date(msg.timestamp).toLocaleTimeString() }}</span>
              </div>
              <p>{{ msg.body }}</p>
              <div class="item-actions" style="display: flex; gap: 8px; align-items: center; margin-top: 6px;">
                <button v-if="!msg.read" type="button" @click.stop="handleMarkRead(msg.id)" class="mark-read">{{ t('inbox.mark_read') }}</button>
                <button type="button" @click.stop="handleDelete(msg.id)" class="delete-msg-btn">{{ t('inbox.delete') }}</button>
              </div>
            </div>
          </div>
        </div>
      </transition>
    </div>
  </div>
</template>

<style scoped>
.inbox-widget {
  position: fixed;
  bottom: 2rem;
  right: 2rem;
  transform: translate3d(calc(-1 * var(--ai-dock-right-offset, 0px)), 0, 0);
  z-index: 960;
  transition: transform 320ms var(--motion-profile-ease-flight),
              opacity var(--motion-duration-fast) var(--motion-ease-out);
}

.inbox-widget.is-open {
  z-index: 1010;
}

@media (max-width: 768px) {
  /* Mobile: hide floating FAB when closed; mobile accesses Inbox from the topbar button */
  .inbox-widget:not(.is-open) {
    display: none !important;
  }

  .inbox-widget {
    bottom: calc(var(--mobile-nav-height, 60px) + var(--sab, env(safe-area-inset-bottom, 0px)) + 16px);
    right: 16px;
    transform: none;
  }
}

.inbox-backdrop {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--g-950) 72%, transparent);
  z-index: 999;
}

@media (min-width: 769px) {
  .inbox-backdrop {
    display: none;
  }
}

.inbox-morph-container {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--primary);
  border: 1px solid color-mix(in srgb, var(--primary) 50%, transparent);
  box-shadow: var(--shadow-2);
  overflow: hidden;
  transition: width var(--motion-morph-duration) var(--motion-morph-ease),
              height var(--motion-morph-duration) var(--motion-morph-ease),
              border-radius var(--motion-morph-duration) var(--motion-morph-ease),
              box-shadow var(--motion-morph-duration) var(--motion-morph-ease),
              background-color var(--motion-morph-color-duration) var(--motion-morph-ease),
              border-color var(--motion-morph-color-duration) var(--motion-morph-ease);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  view-transition-name: inbox-widget;
  z-index: 1000;
}

.inbox-widget.is-open .inbox-morph-container {
  width: 350px;
  height: 430px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 120px);
  border-radius: 16px;
  background-color: var(--card);
  border: 1px solid var(--border);
  border-top: 2px solid var(--primary);
  box-shadow: var(--shadow-3);
  cursor: default;
}

.inbox-btn-content {
  width: 56px;
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--on-primary);
  position: absolute;
  top: 0;
  left: 0;
}

.badge {
  position: absolute;
  top: 0;
  right: 0;
  background: var(--status-error);
  color: var(--destructive-foreground);
  font-size: 11px;
  font-weight: 700;
  border-radius: 10px;
  padding: 1px 5px;
  transform: translate(-10%, 10%);
}

.inbox-dropdown-content {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  position: absolute;
  top: 0;
  right: 0;
}

/* Crossfade transitions for content (>= 200ms motion floor compliant) */
.fade-enter-active, .fade-leave-active,
.fade-delay-enter-active, .fade-delay-leave-active {
  transition: opacity var(--motion-morph-content-duration) var(--motion-morph-ease);
}

.fade-delay-enter-active {
  transition-delay: 240ms;
}
.fade-delay-leave-active {
  transition-duration: var(--motion-morph-content-exit-duration);
}

@media (prefers-reduced-motion: reduce) {
  .inbox-morph-container,
  .fade-enter-active,
  .fade-leave-active,
  .fade-delay-enter-active,
  .fade-delay-leave-active {
    transition: none !important;
    transition-delay: 0ms !important;
  }
}

.fade-enter-from, .fade-leave-to,
.fade-delay-enter-from, .fade-delay-leave-to {
  opacity: 0;
}

.inbox-header {
  padding: 0.9rem 1rem;
  background: var(--surface-elevated);
  border-bottom: 1px solid var(--border);
}

.inbox-header h3 {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--foreground);
}

.inbox-actions .action-btn {
  font-size: 11px;
  padding: 2px 6px;
  cursor: pointer;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text-muted);
}

.inbox-actions .clear-all-btn {
  border-color: var(--status-error-border);
  background: var(--status-error-bg);
  color: var(--status-error);
}

.close-btn {
  color: var(--muted-foreground);
  transition: color var(--motion-duration-fast) var(--motion-ease-out);
}

.close-btn:hover {
  color: var(--foreground);
}

.inbox-list {
  flex: 1;
  overflow-y: auto;
  padding: 0;
  background: var(--card);
}

.empty {
  padding: 2.5rem 1.5rem;
  text-align: center;
  color: var(--muted-foreground);
  font-size: 0.9rem;
}

.inbox-item {
  padding: 0.95rem 1rem;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.inbox-item.clickable {
  cursor: pointer;
}

.inbox-item.clickable:hover {
  background: var(--surface-elevated);
}

.inbox-item.unread {
  background: var(--surface-recessed);
  border-left: 3px solid var(--primary);
}

.inbox-item-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.45rem;
}

.inbox-item-header h4 {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--foreground);
}

.time {
  font-size: 0.75rem;
  color: var(--muted-foreground);
  font-variant-numeric: tabular-nums;
}

.inbox-item p {
  margin: 0 0 0.5rem 0;
  font-size: 0.86rem;
  color: var(--muted-foreground);
  line-height: 1.45;
}

.mark-read {
  background: none;
  border: none;
  color: var(--primary);
  cursor: pointer;
  font-size: 0.78rem;
  font-weight: 700;
  padding: 0;
}
.mark-read:hover {
  text-decoration: underline;
}

.delete-msg-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 11px;
  padding: 0;
}
.delete-msg-btn:hover {
  color: var(--status-error);
}
</style>

<style>
/* When AI Copilot is in expanded focus mode or narrow-desktop slide-over drawer, hide closed FAB so it never blocks the Send button.
   Kept in an unscoped <style> block so Vue's scoped CSS compiler never strips the descendant selector after :global(...). */
html[data-ai-dock-overlay='true'] .inbox-widget:not(.is-open) {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: scale(0.85);
}
</style>
