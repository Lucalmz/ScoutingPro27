<script setup lang="ts">
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventStore } from '@/stores/events'
import { useUserStore } from '@/stores/user'
import { useInboxStore } from '@/stores/inbox'
import { hapticLight, hapticMedium } from '@/utils/haptics'
import type { EventTab } from '@/stores/navigation'

const props = defineProps<{
  activeTab: EventTab
  isHost?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:activeTab', tab: EventTab): void
  (e: 'openRename'): void
  (e: 'openQr'): void
  (e: 'openOfflineSync'): void
  (e: 'exitEvent'): void
}>()

const { t } = useI18n()
const eventStore = useEventStore()
const userStore = useUserStore()
const inboxStore = useInboxStore()
const showMoreSheet = ref(false)

interface NavItem {
  key: EventTab | 'more'
  label: string
  icon: string
  badge?: boolean
}

// Dynamic 5th tab
const fifthItem = computed<NavItem>(() => {
  if (props.activeTab === 'pitbox') {
    return { key: 'pitbox', label: t('bottom_nav.pitbox'), icon: 'precision_manufacturing' }
  }
  if (props.activeTab === 'whiteboard') {
    return { key: 'whiteboard', label: t('bottom_nav.whiteboard'), icon: 'draw' }
  }
  if (props.activeTab === 'playoff') {
    return { key: 'playoff', label: t('bottom_nav.playoff'), icon: 'account_tree' }
  }
  if (props.activeTab === 'history') {
    return { key: 'history', label: t('bottom_nav.history'), icon: 'history' }
  }
  if (props.activeTab === 'ai') {
    return { key: 'ai', label: t('bottom_nav.ai'), icon: 'smart_toy' }
  }
  if (props.activeTab === 'scouts') {
    return { key: 'scouts', label: t('bottom_nav.scouts'), icon: 'groups' }
  }
  return { key: 'more', label: t('bottom_nav.more'), icon: 'more_horiz' }
})

const navItems = computed<NavItem[]>(() => {
  return [
    { key: 'scout', label: t('bottom_nav.scout'), icon: 'sports_score' },
    { key: 'pit', label: t('bottom_nav.pit'), icon: 'storefront' },
    { key: 'schedule', label: t('bottom_nav.schedule'), icon: 'calendar_month' },
    { key: 'rankings', label: t('bottom_nav.rankings'), icon: 'leaderboard' },
    fifthItem.value
  ]
})

// Secondary Tabs (in More sheet)
const moreItems = computed<NavItem[]>(() => {
  const items: NavItem[] = [
    { key: 'pitbox', label: t('bottom_nav.pitbox'), icon: 'precision_manufacturing' },
    { key: 'whiteboard', label: t('bottom_nav.whiteboard'), icon: 'draw' },
    { key: 'playoff', label: t('bottom_nav.playoff'), icon: 'account_tree' },
    { key: 'history', label: t('bottom_nav.history'), icon: 'history' },
    { key: 'ai', label: t('bottom_nav.ai'), icon: 'smart_toy' }
  ]
  if (props.isHost || eventStore.isHost) {
    items.push({ key: 'scouts', label: t('bottom_nav.scouts'), icon: 'groups' })
  }
  return items
})

const isFifthActive = computed(() => {
  return ['pitbox', 'whiteboard', 'playoff', 'history', 'ai', 'scouts'].includes(props.activeTab)
})

function handleSelect(key: EventTab | 'more') {
  hapticLight()
  if (key === 'more') {
    showMoreSheet.value = !showMoreSheet.value
    return
  }
  // If clicking on the active 5th tab item, toggle the more sheet so user can switch among sub-tabs
  if (key === fifthItem.value.key && isFifthActive.value) {
    showMoreSheet.value = !showMoreSheet.value
    return
  }
  showMoreSheet.value = false
  emit('update:activeTab', key as EventTab)
}

function handleSelectMore(key: EventTab) {
  hapticLight()
  showMoreSheet.value = false
  emit('update:activeTab', key)
}

function handleOpenRename() {
  hapticLight()
  showMoreSheet.value = false
  emit('openRename')
}

function handleOpenInbox() {
  hapticLight()
  showMoreSheet.value = false
  inboxStore.toggleOpen()
}

function handleOpenQr() {
  hapticLight()
  showMoreSheet.value = false
  emit('openQr')
}

function handleOpenOfflineSync() {
  hapticLight()
  showMoreSheet.value = false
  emit('openOfflineSync')
}

function handleExit() {
  hapticMedium()
  showMoreSheet.value = false
  emit('exitEvent')
}
</script>

<template>
  <Teleport to="body">
    <!-- More Actions Sheet Backdrop -->
    <Transition name="sheet-fade">
      <div
        v-if="showMoreSheet"
        class="more-sheet-backdrop"
        @click="showMoreSheet = false"
      />
    </Transition>

    <!-- More Actions Bottom Sheet -->
    <Transition name="sheet-slide">
      <div v-if="showMoreSheet" class="more-sheet" role="dialog" aria-modal="true">
        <div class="sheet-header">
          <div class="sheet-handle"></div>
          <span class="sheet-title">{{ t('bottom_nav.more') }}</span>
        </div>

        <!-- User Profile Card in Drawer -->
        <div class="sheet-user-card" @click="handleOpenRename">
          <div class="sheet-user-left">
            <span class="material-icons sheet-user-avatar">account_circle</span>
            <div class="sheet-user-info">
              <span class="sheet-user-name">{{ userStore.username }}</span>
              <span class="sheet-user-role">{{ (isHost || eventStore.isHost) ? t('event.host') : t('event.client') }}</span>
            </div>
          </div>
          <button type="button" class="btn-sheet-edit-profile" :title="t('user.edit_nickname')">
            <span class="material-icons" style="font-size: 16px;">edit</span>
          </button>
        </div>

        <!-- Secondary Navigation Views -->
        <div class="sheet-section-title">{{ t('bottom_nav.views') || 'Views' }}</div>
        <div class="sheet-grid">
          <button
            v-for="item in moreItems"
            :key="item.key"
            class="sheet-item-btn"
            :class="{ 'is-active': activeTab === item.key }"
            @click="handleSelectMore(item.key as EventTab)"
          >
            <span class="material-icons sheet-icon">{{ item.icon }}</span>
            <span class="sheet-label">{{ item.label }}</span>
          </button>
        </div>

        <!-- Quick System Tools -->
        <div class="sheet-section-title" style="margin-top: 14px;">{{ t('bottom_nav.tools') || 'Tools' }}</div>
        <div class="sheet-tools-list">
          <button type="button" class="sheet-tool-row" @click="handleOpenInbox">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon">inbox</span>
              <span>{{ t('inbox.title') }}</span>
            </div>
            <span v-if="inboxStore.unreadCount > 0" class="sheet-tool-badge">{{ inboxStore.unreadCount }}</span>
          </button>

          <button v-if="isHost || eventStore.isHost" type="button" class="sheet-tool-row" @click="handleOpenQr">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon">qr_code_2</span>
              <span>{{ t('event.mobile_qr_btn') }}</span>
            </div>
            <span class="material-icons sheet-tool-chevron">chevron_right</span>
          </button>

          <button type="button" class="sheet-tool-row" @click="handleOpenOfflineSync">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon">usb</span>
              <span>{{ t('offline_sync.open_modal') }}</span>
            </div>
            <span class="material-icons sheet-tool-chevron">chevron_right</span>
          </button>
        </div>

        <!-- Exit Event / Back to Dashboard -->
        <div class="sheet-exit-wrap">
          <button type="button" class="btn-sheet-exit" @click="handleExit">
            <span class="material-icons" style="font-size: 18px; margin-right: 6px;">arrow_back</span>
            <span>{{ t('event.back') }} / {{ t('dashboard.title') || 'Dashboard' }}</span>
          </button>
        </div>
      </div>
    </Transition>

    <!-- Bottom Navigation Bar -->
    <nav class="mobile-bottom-nav" aria-label="Mobile Navigation">
      <div class="mobile-bottom-nav-inner">
        <button
          v-for="(item, idx) in navItems"
          :key="item.key + '-' + idx"
          class="nav-item-btn"
          :class="{
            'is-active': idx === 4 ? isFifthActive : activeTab === item.key,
            'is-more-opened': idx === 4 && showMoreSheet
          }"
          @click="handleSelect(item.key)"
        >
          <div class="nav-icon-wrap">
            <span class="material-icons nav-icon">{{ item.icon }}</span>
            <span v-if="(idx === 4 ? isFifthActive : activeTab === item.key) && !showMoreSheet" class="nav-active-dot"></span>
          </div>
          <span class="nav-label">{{ item.label }}</span>
        </button>
      </div>
    </nav>
  </Teleport>
</template>

<style scoped>
.mobile-bottom-nav {
  display: none;
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  height: calc(56px + var(--sab, env(safe-area-inset-bottom, 0px)));
  padding-bottom: var(--sab, env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  background: var(--card);
  border-top: 1px solid var(--border);
  z-index: 850;
  box-shadow: 0 -6px 24px color-mix(in srgb, var(--g-950) 65%, transparent);
  user-select: none;
}

@media (max-width: 768px) {
  .mobile-bottom-nav {
    display: block;
  }
}

.mobile-bottom-nav-inner {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-around;
  width: 100%;
}

.nav-item-btn {
  flex: 1;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  padding: 4px 0;
  transition: color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  min-height: 44px;
}

.nav-item-btn:active {
  transform: scale(0.92);
}

.nav-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.nav-active-dot {
  position: absolute;
  bottom: -3px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--primary);
  animation: dot-pop var(--motion-duration-moderate) var(--motion-ease-spring) both;
}

@keyframes dot-pop {
  from {
    opacity: 0;
    transform: scale(0);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.nav-item-btn.is-active {
  color: var(--primary);
  font-weight: 600;
}

.nav-item-btn.is-active .nav-icon {
  animation: nav-pop var(--motion-duration-moderate) var(--motion-ease-spring) both;
}

@keyframes nav-pop {
  0% {
    transform: scale(0.92);
  }
  40% {
    transform: scale(1.22);
  }
  100% {
    transform: scale(1);
  }
}

.nav-item-btn.is-more-opened {
  color: var(--primary);
}

.nav-icon {
  font-size: 22px;
}

.nav-label {
  font-size: 11px;
  line-height: 1;
}

/* More Sheet Backdrop */
.more-sheet-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 76%, transparent);
  z-index: 840;
}

/* More Actions Bottom Sheet */
.more-sheet {
  position: fixed;
  bottom: calc(56px + var(--sab, env(safe-area-inset-bottom, 0px)));
  left: 0;
  right: 0;
  margin: 0 auto;
  max-width: 540px;
  background: var(--popover);
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  border: 1px solid var(--border-strong);
  border-bottom: none;
  padding: 12px 16px 20px;
  box-sizing: border-box;
  z-index: 845;
  box-shadow: 0 -12px 36px color-mix(in srgb, var(--g-950) 78%, transparent);
}

.sheet-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}

.sheet-handle {
  width: 36px;
  height: 4px;
  background: color-mix(in srgb, var(--g-50) 25%, transparent);
  border-radius: 2px;
}

.sheet-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted-foreground);
  letter-spacing: 0.5px;
}

.sheet-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.sheet-item-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px 8px;
  background: color-mix(in srgb, var(--g-50) 4%, transparent);
  border: 1px solid var(--border);
  border-radius: 12px;
  color: var(--foreground);
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
  min-height: 48px;
  -webkit-tap-highlight-color: transparent;
}

.sheet-item-btn:active {
  transform: scale(0.95);
  background: var(--surface-hover);
}

.sheet-item-btn.is-active {
  background: color-mix(in srgb, var(--primary) 12%, transparent);
  border-color: var(--primary);
  color: var(--primary);
}

.sheet-icon {
  font-size: 24px;
}

.sheet-label {
  font-size: 12px;
  font-weight: 500;
  text-align: center;
}

/* Animations */
.sheet-fade-enter-active,
.sheet-fade-leave-active {
  transition: opacity var(--motion-duration-moderate) var(--motion-ease-out);
}
.sheet-fade-enter-from,
.sheet-fade-leave-to {
  opacity: 0;
}

.sheet-slide-enter-active {
  transition: transform var(--motion-duration-normal) var(--motion-ease-spring), opacity var(--motion-duration-moderate) var(--motion-ease-out);
}
.sheet-slide-leave-active {
  transition: transform var(--motion-duration-moderate) var(--motion-ease-out), opacity var(--motion-duration-fast) var(--motion-ease-out);
}
.sheet-slide-enter-from,
.sheet-slide-leave-to {
  transform: translateY(100%);
  opacity: 0;
}

.sheet-slide-enter-active .sheet-item-btn {
  animation: sheet-item-pop var(--motion-duration-normal) var(--motion-ease-out) both;
}
.sheet-slide-enter-active .sheet-item-btn:nth-child(1) { animation-delay: 30ms; }
.sheet-slide-enter-active .sheet-item-btn:nth-child(2) { animation-delay: 60ms; }
.sheet-slide-enter-active .sheet-item-btn:nth-child(3) { animation-delay: 90ms; }

@keyframes sheet-item-pop {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* User Profile Card in Drawer */
.sheet-user-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: color-mix(in srgb, var(--g-50) 5%, transparent);
  border: 1px solid var(--border);
  border-radius: 12px;
  margin-bottom: 14px;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out);
}

.sheet-user-card:active {
  background: var(--surface-hover);
}

.sheet-user-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sheet-user-avatar {
  font-size: 32px;
  color: var(--primary);
}

.sheet-user-info {
  display: flex;
  flex-direction: column;
}

.sheet-user-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--foreground);
}

.sheet-user-role {
  font-size: 11px;
  color: var(--muted-foreground);
}

.btn-sheet-edit-profile {
  background: var(--surface-hover);
  border: none;
  color: var(--muted-foreground);
  border-radius: 8px;
  padding: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sheet-section-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 8px;
  padding-left: 2px;
}

/* Tools List */
.sheet-tools-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sheet-tool-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: color-mix(in srgb, var(--g-50) 4%, transparent);
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--foreground);
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out);
  min-height: 46px;
}

.sheet-tool-row:active {
  background: var(--surface-hover);
}

.sheet-tool-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sheet-tool-icon {
  font-size: 20px;
  color: var(--muted-foreground);
}

.sheet-tool-chevron {
  font-size: 16px;
  color: var(--muted-foreground);
}

.sheet-tool-badge {
  background: var(--status-error);
  color: var(--destructive-foreground);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 9999px;
}

/* Exit Zone */
.sheet-exit-wrap {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
}

.btn-sheet-exit {
  width: 100%;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  color: var(--status-error);
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-sheet-exit:active {
  background: color-mix(in srgb, var(--status-error) 20%, transparent);
}
</style>
