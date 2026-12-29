<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventStore } from '@/stores/events'
import { useUserStore } from '@/stores/user'
import { useInboxStore } from '@/stores/inbox'
import { useNearbyStore } from '@/stores/nearby'
import { isAndroidShell } from '@/utils/androidBridge'
import { isWebBluetoothAvailable } from '@/services/scoutingSync/webBluetoothInbox'
import { useIsMobile } from '@/composables/useIsMobile'
import { hapticLight, hapticMedium } from '@/utils/haptics'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import {
  EASE_BLOOM,
  EASE_LIQUID,
  LIQUID_MS,
  MODAL_BACKDROP,
  SHEET_BOTTOM,
  SPRING_LINEAR_SMOOTH,
  isReducedMotionPreferred
} from '@/utils/motion'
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
  (e: 'openNearField'): void
  (e: 'openBleDropoff'): void
  (e: 'exitEvent'): void
}>()

const { t } = useI18n()
const { isMobile } = useIsMobile()
const eventStore = useEventStore()
const userStore = useUserStore()
const inboxStore = useInboxStore()
const nearbyStore = useNearbyStore()

const showAndroidNearby = computed(() => isAndroidShell())
const showWebBleDropoff = computed(() => !isAndroidShell() && isWebBluetoothAvailable())
const nearbyToolBadge = computed(() => {
  if (nearbyStore.pendingPeers.length > 0) return t('nearby.badge_verify')
  if (nearbyStore.connectedPeers.length > 0) {
    return t('nearby.badge_connected', { count: nearbyStore.connectedPeers.length })
  }
  if (nearbyStore.isActive) return t('nearby.status_scanning')
  return ''
})
const showMoreSheet = ref(false)
const navElRef = ref<HTMLElement | null>(null)
const moreSheetSurfaceRef = ref<HTMLElement | null>(null)
let activeDotAnim: Animation | null = null
let activeSheetAnims: Animation[] = []

function cancelDotAnim() {
  if (activeDotAnim && typeof activeDotAnim.cancel === 'function') {
    activeDotAnim.cancel()
  }
  activeDotAnim = null
}

function cancelSheetAnims() {
  for (const anim of activeSheetAnims) {
    if (anim && typeof anim.cancel === 'function') {
      anim.cancel()
    }
  }
  activeSheetAnims = []
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && showMoreSheet.value) {
    hapticLight()
    showMoreSheet.value = false
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGlobalKeyDown)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGlobalKeyDown)
  }
  cancelDotAnim()
  cancelSheetAnims()
})

watch(
  () => props.activeTab,
  async (nextTab, prevTab) => {
    if (!prevTab || nextTab === prevTab || showMoreSheet.value || isReducedMotionPreferred()) {
      return
    }
    await nextTick()
    const dotCore = navElRef.value?.querySelector('.nav-active-dot-core') as HTMLElement | null
    if (!dotCore || typeof dotCore.animate !== 'function') return
    cancelDotAnim()
    activeDotAnim = dotCore.animate(
      [
        { transform: 'scaleX(1) scaleY(1)', offset: 0 },
        { transform: 'scaleX(2.6) scaleY(0.85)', offset: 0.4 },
        { transform: 'scaleX(1) scaleY(1)', offset: 1 }
      ],
      {
        duration: 360,
        easing: `cubic-bezier(${EASE_LIQUID.join(', ')})`,
        fill: 'none'
      }
    )
  }
)

watch(showMoreSheet, async (isOpen) => {
  cancelSheetAnims()
  if (!isOpen || isReducedMotionPreferred()) return
  await nextTick()
  const surface = moreSheetSurfaceRef.value
  if (!surface) return
  const bloomEasing = `cubic-bezier(${EASE_BLOOM.join(', ')})`
  if (typeof surface.animate === 'function') {
    surface.style.transformOrigin = 'bottom center'
    surface.style.willChange = 'transform, opacity'
    const sheetAnim = surface.animate(
      [
        {
          transform: 'translate3d(0, 18px, 0) scaleY(1.02)',
          opacity: 0.88
        },
        {
          transform: 'translate3d(0, 0px, 0) scaleY(1)',
          opacity: 1
        }
      ],
      {
        duration: LIQUID_MS.sheet,
        easing: SPRING_LINEAR_SMOOTH,
        fill: 'none'
      }
    )
    if (sheetAnim) {
      activeSheetAnims.push(sheetAnim)
      void Promise.resolve(sheetAnim.finished).catch(() => {}).finally(() => surface.style.removeProperty('will-change'))
    }
  }

  const items = Array.from(
    surface.querySelectorAll<HTMLElement>(
      '.sheet-user-card, .sheet-item-btn, .sheet-tool-row, .btn-sheet-exit'
    )
  )
  items.forEach((item, index) => {
    if (typeof item.animate !== 'function') return
    const delay = Math.min(index, LIQUID_MS.listStaggerMax) * LIQUID_MS.listStagger
    const itemAnim = item.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'translateY(0px)' }
      ],
      {
        duration: 280,
        delay,
        easing: bloomEasing,
        fill: 'both'
      }
    )
    if (itemAnim) activeSheetAnims.push(itemAnim)
  })
})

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

const activeSlotIndex = computed(() => {
  if (showMoreSheet.value) return 4
  switch (props.activeTab) {
    case 'scout':
      return 0
    case 'pit':
      return 1
    case 'schedule':
      return 2
    case 'rankings':
      return 3
    default:
      return 4
  }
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

function handleOpenNearField() {
  hapticLight()
  showMoreSheet.value = false
  emit('openNearField')
}

function handleOpenBleDropoff() {
  hapticLight()
  showMoreSheet.value = false
  emit('openBleDropoff')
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
    <MotionPresence>
      <motion.div
        v-if="showMoreSheet"
        :initial="MODAL_BACKDROP.initial"
        :animate="MODAL_BACKDROP.animate"
        :exit="MODAL_BACKDROP.exit"
        :transition="MODAL_BACKDROP.transition"
        class="more-sheet-backdrop"
        @click="showMoreSheet = false"
      />
    </MotionPresence>

    <!-- More Actions Bottom Sheet -->
    <MotionPresence>
      <motion.div
        v-if="showMoreSheet"
        :initial="SHEET_BOTTOM.initial"
        :animate="SHEET_BOTTOM.animate"
        :exit="SHEET_BOTTOM.exit"
        :transition="SHEET_BOTTOM.transition"
        class="more-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="more-sheet-title"
      >
        <div ref="moreSheetSurfaceRef" class="more-sheet-surface">
        <div class="sheet-header">
          <div class="sheet-handle" aria-hidden="true"></div>
          <span id="more-sheet-title" class="sheet-title">{{ t('bottom_nav.more') }}</span>
        </div>

        <!-- User Profile Card in Drawer -->
        <button type="button" class="sheet-user-card" @click="handleOpenRename" :aria-label="t('user.edit_nickname')">
          <div class="sheet-user-left">
            <span class="material-icons sheet-user-avatar" aria-hidden="true">account_circle</span>
            <div class="sheet-user-info">
              <span class="sheet-user-name">{{ userStore.username }}</span>
              <span class="sheet-user-role">{{ (isHost || eventStore.isHost) ? t('event.host') : t('event.client') }}</span>
            </div>
          </div>
          <span class="btn-sheet-edit-profile" aria-hidden="true">
            <span class="material-icons" style="font-size: 16px;">edit</span>
          </span>
        </button>

        <!-- Secondary Navigation Views -->
        <div class="sheet-section-title">{{ t('bottom_nav.views') || 'Views' }}</div>
        <div class="sheet-grid">
          <button
            v-for="item in moreItems"
            :key="item.key"
            type="button"
            class="sheet-item-btn"
            :class="{ 'is-active': activeTab === item.key }"
            :aria-current="activeTab === item.key ? 'page' : undefined"
            @click="handleSelectMore(item.key as EventTab)"
          >
            <span class="material-icons sheet-icon" aria-hidden="true">{{ item.icon }}</span>
            <span class="sheet-label">{{ item.label }}</span>
          </button>
        </div>

        <!-- Quick System Tools -->
        <div class="sheet-section-title" style="margin-top: 14px;">{{ t('bottom_nav.tools') || 'Tools' }}</div>
        <div class="sheet-tools-list">
          <button type="button" class="sheet-tool-row" @click="handleOpenInbox">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon" aria-hidden="true">inbox</span>
              <span>{{ t('inbox.title') }}</span>
            </div>
            <span v-if="inboxStore.unreadCount > 0" class="sheet-tool-badge">{{ inboxStore.unreadCount }}</span>
          </button>

          <button v-if="isHost || eventStore.isHost" type="button" class="sheet-tool-row" @click="handleOpenQr">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon" aria-hidden="true">qr_code_2</span>
              <span>{{ t('event.mobile_qr_btn') }}</span>
            </div>
            <span class="material-icons sheet-tool-chevron" aria-hidden="true">chevron_right</span>
          </button>

          <button v-if="showAndroidNearby" type="button" class="sheet-tool-row sheet-tool-nearby" @click="handleOpenNearField">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon" aria-hidden="true">wifi_tethering</span>
              <span>{{ t('nearby.title') }}</span>
            </div>
            <span
              v-if="nearbyToolBadge"
              class="sheet-tool-badge"
              :class="{
                'is-warning': nearbyStore.pendingPeers.length > 0,
                'is-connected': nearbyStore.connectedPeers.length > 0 && nearbyStore.pendingPeers.length === 0,
                'is-scanning': nearbyStore.isActive && nearbyStore.connectedPeers.length === 0 && nearbyStore.pendingPeers.length === 0
              }"
            >{{ nearbyToolBadge }}</span>
            <span v-else class="material-icons sheet-tool-chevron" aria-hidden="true">chevron_right</span>
          </button>

          <button v-else-if="showWebBleDropoff" type="button" class="sheet-tool-row sheet-tool-ble-dropoff" @click="handleOpenBleDropoff">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon" aria-hidden="true">bluetooth</span>
              <span>{{ t('ble_dropoff.title') }}</span>
            </div>
            <span class="material-icons sheet-tool-chevron" aria-hidden="true">chevron_right</span>
          </button>

          <button type="button" class="sheet-tool-row" @click="handleOpenOfflineSync">
            <div class="sheet-tool-left">
              <span class="material-icons sheet-tool-icon" aria-hidden="true">usb</span>
              <span>{{ t('offline_sync.open_modal') }}</span>
            </div>
            <span class="material-icons sheet-tool-chevron" aria-hidden="true">chevron_right</span>
          </button>
        </div>

        <!-- Exit Event / Back to Dashboard -->
        <div class="sheet-exit-wrap">
          <button type="button" class="btn-sheet-exit" @click="handleExit">
            <span class="material-icons" style="font-size: 18px; margin-right: 6px;" aria-hidden="true">arrow_back</span>
            <span>{{ t('event.back') }} / {{ t('dashboard.title') || 'Dashboard' }}</span>
          </button>
        </div>
        </div>
      </motion.div>
    </MotionPresence>

    <!-- Bottom Navigation Bar (Native Floating Dock Pill) -->
    <nav
      ref="navElRef"
      class="mobile-bottom-nav"
      :class="{ 'is-mobile-active': isMobile }"
      aria-label="Mobile Navigation"
    >
      <div class="mobile-bottom-nav-inner">
        <div
          class="nav-dock-pill"
          :class="{ 'is-more': showMoreSheet }"
          :style="{ '--nav-index': String(activeSlotIndex) }"
          aria-hidden="true"
        >
          <div class="nav-dock-pill-surface" />
        </div>
        <button
          v-for="(item, idx) in navItems"
          :key="item.key + '-' + idx"
          type="button"
          class="nav-item-btn"
          :class="{
            'is-active': idx === 4 ? isFifthActive : activeTab === item.key,
            'is-more-opened': idx === 4 && showMoreSheet
          }"
          :aria-current="(idx === 4 ? isFifthActive : activeTab === item.key) && !showMoreSheet ? 'page' : undefined"
          :aria-expanded="idx === 4 ? showMoreSheet : undefined"
          @click="handleSelect(item.key)"
        >
          <div class="nav-icon-wrap">
            <span class="material-icons nav-icon" aria-hidden="true">{{ item.icon }}</span>
            <span
              v-if="(idx === 4 ? isFifthActive : activeTab === item.key) && !showMoreSheet"
              class="nav-active-dot"
              aria-hidden="true"
            >
              <span class="nav-active-dot-core" />
            </span>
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
  height: calc(var(--mobile-nav-height, 60px) + var(--sab, env(safe-area-inset-bottom, 0px)));
  padding: 0 var(--sar, env(safe-area-inset-right, 0px)) var(--sab, env(safe-area-inset-bottom, 0px)) var(--sal, env(safe-area-inset-left, 0px));
  box-sizing: border-box;
  background: var(--card);
  border-top: 1px solid var(--border);
  z-index: 865;
  box-shadow: 0 -6px 24px color-mix(in srgb, var(--g-950) 65%, transparent);
  user-select: none;
}

.mobile-bottom-nav.is-mobile-active {
  display: block;
}

@media (max-width: 768px) {
  .mobile-bottom-nav {
    display: block;
  }
}

.mobile-bottom-nav-inner {
  position: relative;
  height: var(--mobile-nav-height, 60px);
  display: flex;
  align-items: center;
  justify-content: space-around;
  width: 100%;
}

.nav-dock-pill {
  position: absolute;
  top: 5px;
  bottom: 5px;
  left: 0;
  width: 20%;
  padding: 0 6px;
  box-sizing: border-box;
  transform: translate3d(calc(var(--nav-index, 0) * 100%), 0, 0);
  transition: transform 260ms var(--motion-profile-ease-flight);
  pointer-events: none;
  z-index: 0;
}

.nav-dock-pill-surface {
  width: 100%;
  height: 100%;
  border-radius: 12px;
  background: color-mix(in srgb, var(--primary) 12%, var(--surface-elevated));
  border: 1px solid color-mix(in srgb, var(--primary) 26%, transparent);
}

.nav-item-btn {
  position: relative;
  z-index: 1;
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
  padding: 4px 2px;
  min-width: 0;
  transition: color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  min-height: 48px;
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
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.nav-active-dot-core {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 999px;
  background: var(--primary);
}

.nav-item-btn.is-active {
  color: var(--primary);
  font-weight: 600;
}

.nav-item-btn .nav-icon {
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.nav-item-btn.is-active .nav-icon {
  transform: translateY(-1px);
}

.nav-item-btn:active .nav-icon {
  transform: scale(0.9);
}

.nav-item-btn.is-more-opened {
  color: var(--primary);
}

.nav-icon {
  font-size: 22px;
}

.nav-label {
  font-size: 12px;
  line-height: 1.15;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* More Sheet Backdrop */
.more-sheet-backdrop {
  position: fixed;
  inset: 0;
  background: color-mix(in srgb, var(--g-950) 76%, transparent);
  z-index: 855;
}

/* More Actions Bottom Sheet */
.more-sheet {
  position: fixed;
  bottom: calc(var(--mobile-nav-height, 60px) + var(--sab, env(safe-area-inset-bottom, 0px)));
  left: 0;
  right: 0;
  margin: 0 auto;
  max-width: 540px;
  padding: 0 var(--sar, env(safe-area-inset-right, 0px)) 0 var(--sal, env(safe-area-inset-left, 0px));
  z-index: 860;
}

.more-sheet-surface {
  background: var(--popover);
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  border: 1px solid var(--border-strong);
  border-bottom: none;
  padding: 12px 16px 20px;
  max-height: calc(100dvh - var(--sat, env(safe-area-inset-top, 0px)) - var(--mobile-nav-height, 60px) - var(--sab, env(safe-area-inset-bottom, 0px)) - 20px);
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
  box-shadow: 0 -12px 36px color-mix(in srgb, var(--g-950) 78%, transparent);
  transform-origin: bottom;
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
  min-height: 64px;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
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

/* Sheet backdrop & spring slide handled by MotionPresence + SHEET_BOTTOM */

/* User Profile Card in Drawer */
.sheet-user-card {
  width: 100%;
  min-height: 58px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  padding: 12px 14px;
  background: color-mix(in srgb, var(--g-50) 5%, transparent);
  border: 1px solid var(--border);
  border-radius: 12px;
  margin-bottom: 14px;
  color: var(--foreground);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.sheet-user-card:active {
  transform: scale(0.985);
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
  font-size: 12px;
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
  font-size: 12px;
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
  font-size: 15px;
  font-weight: 500;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
  min-height: 48px;
}

.sheet-tool-row:active {
  transform: scale(0.985);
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
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 2px 7px;
  min-width: 22px;
  text-align: center;
  border-radius: 9999px;
}

.sheet-tool-badge.is-connected {
  background: var(--status-success-bg);
  color: var(--status-success);
  border: 1px solid var(--status-success-border);
}

.sheet-tool-badge.is-warning {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border: 1px solid var(--status-warning-border);
}

.sheet-tool-badge.is-scanning {
  background: var(--status-info-bg);
  color: var(--status-info);
  border: 1px solid var(--status-info-border);
}

/* Exit Zone */
.sheet-exit-wrap {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
}

.btn-sheet-exit {
  width: 100%;
  min-height: 48px;
  height: auto;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--status-error-bg);
  border: 1px solid var(--status-error-border);
  color: var(--status-error);
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out), border-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-sheet-exit:active {
  transform: scale(0.98);
  background: color-mix(in srgb, var(--status-error) 20%, transparent);
}
</style>
