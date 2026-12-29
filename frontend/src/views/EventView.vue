<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, watch, computed, nextTick, defineAsyncComponent } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useEventStore } from '@/stores/events'
import { useRecordStore } from '@/stores/records'
import { useConnectionStore } from '@/stores/connection'
import { useNavigationStore, VALID_EVENT_TABS, type EventTab } from '@/stores/navigation'
import { useInboxStore } from '@/stores/inbox'
import { usePitScoutStore } from '@/stores/pitScout'
import { useScheduleStore } from '@/stores/schedule'
import { usePlayoffStore } from '@/stores/playoff'
import { usePitBoxStore } from '@/stores/pitBox'
import { canActAsHost, flushOfflinePhotos } from '@/services/photoStorage'
import { useI18n } from 'vue-i18n'
import type { ScoutingRecord } from '@/types'
import ConnectionStatus from '@/components/common/ConnectionStatus.vue'
const loadScoutingForm = () => import('@/components/scouting/ScoutingForm.vue')
const loadMobilePhaseWizardForm = () => import('@/components/scouting/mobile/MobilePhaseWizardForm.vue')
const loadPitScoutView = () => import('@/components/pit/PitScoutView.vue')
const loadRankingsTable = () => import('@/components/rankings/RankingsTable.vue')
const loadHistoryList = () => import('@/components/history/HistoryList.vue')
const loadAiChatView = () => import('@/components/ai/AiChatView.vue')
const loadAiCopilotDock = () => import('@/components/ai/AiCopilotDock.vue')
const loadAiSettingsModal = () => import('@/components/ai/AiSettingsModal.vue')
const loadEventScoutsPanel = () => import('@/components/scouting/EventScoutsPanel.vue')
const loadScheduleManager = () => import('@/components/schedule/ScheduleManager.vue')
const loadTacticalWhiteboardView = () => import('@/components/whiteboard/TacticalWhiteboardView.vue')
const loadPlayoffSimulatorView = () => import('@/components/playoff/PlayoffSimulatorView.vue')
const loadPitBoxView = () => import('@/components/pitbox/PitBoxView.vue')
const loadSasVerificationModal = () => import('@/components/common/SasVerificationModal.vue')
const loadSessionConflictModal = () => import('@/components/common/SessionConflictModal.vue')
const loadTakeoverPromptModal = () => import('@/components/common/TakeoverPromptModal.vue')
const loadRenameModal = () => import('@/components/common/RenameModal.vue')
const loadOfflineSyncModal = () => import('@/components/common/OfflineSyncModal.vue')
const loadMobileQrModal = () => import('@/components/common/MobileQrModal.vue')
const loadAndroidNearFieldSheet = () => import('@/components/common/AndroidNearFieldSheet.vue')
const loadBleDropoffSheet = () => import('@/components/common/BleDropoffSheet.vue')

const ScoutingForm = defineAsyncComponent(loadScoutingForm)
const MobilePhaseWizardForm = defineAsyncComponent(loadMobilePhaseWizardForm)
const PitScoutView = defineAsyncComponent(loadPitScoutView)
const RankingsTable = defineAsyncComponent(loadRankingsTable)
const HistoryList = defineAsyncComponent(loadHistoryList)
const AiChatView = defineAsyncComponent(loadAiChatView)
const AiCopilotDock = defineAsyncComponent(loadAiCopilotDock)
const AiSettingsModal = defineAsyncComponent(loadAiSettingsModal)
import { useAiStore } from '@/stores/ai'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useNearbyStore, isLanHostActiveFromState } from '@/stores/nearby'
import { isAndroidShell } from '@/utils/androidBridge'
import { evictMobilePhotoMemoryCache } from '@/services/mobilePhotoCache'
import { evictTrustedPeersMemoryCache } from '@/utils/identityStore'
import { releaseCalibratedClock } from 'prometheus-sync/clock'
import { isPlaceholderEventId } from 'prometheus-sync/webrtc/epochStore'
const EventScoutsPanel = defineAsyncComponent(loadEventScoutsPanel)
const ScheduleManager = defineAsyncComponent(loadScheduleManager)
const TacticalWhiteboardView = defineAsyncComponent(loadTacticalWhiteboardView)
import type { WhiteboardInitialMatch } from '@/components/whiteboard/useTacticalWhiteboard'
const PlayoffSimulatorView = defineAsyncComponent(loadPlayoffSimulatorView)
const PitBoxView = defineAsyncComponent(loadPitBoxView)
const SasVerificationModal = defineAsyncComponent(loadSasVerificationModal)
const SessionConflictModal = defineAsyncComponent(loadSessionConflictModal)
const TakeoverPromptModal = defineAsyncComponent(loadTakeoverPromptModal)
const RenameModal = defineAsyncComponent(loadRenameModal)
const OfflineSyncModal = defineAsyncComponent(loadOfflineSyncModal)
const MobileQrModal = defineAsyncComponent(loadMobileQrModal)
const AndroidNearFieldSheet = defineAsyncComponent(loadAndroidNearFieldSheet)
const BleDropoffSheet = defineAsyncComponent(loadBleDropoffSheet)

const TAB_PRELOADERS: Partial<Record<EventTab, () => Promise<unknown>>> = {
  scout: () => (isMobile.value ? loadMobilePhaseWizardForm() : loadScoutingForm()),
  pit: loadPitScoutView,
  pitbox: loadPitBoxView,
  schedule: loadScheduleManager,
  whiteboard: loadTacticalWhiteboardView,
  rankings: loadRankingsTable,
  playoff: loadPlayoffSimulatorView,
  history: loadHistoryList,
  ai: loadAiChatView,
  scouts: loadEventScoutsPanel
}
const loadedTabs = new Set<EventTab>()
const preloadedTabPromises = new Map<EventTab, Promise<void>>()

function preloadTab(tab: EventTab): Promise<void> | null {
  if (import.meta.env.MODE === 'test' || loadedTabs.has(tab)) return null
  const loader = TAB_PRELOADERS[tab]
  if (!loader) {
    loadedTabs.add(tab)
    return null
  }
  let pending = preloadedTabPromises.get(tab)
  if (!pending) {
    pending = loader()
      .then(() => {
        loadedTabs.add(tab)
      })
      .catch(() => {
        preloadedTabPromises.delete(tab)
      })
    preloadedTabPromises.set(tab, pending)
  }
  return pending
}
import MobileBottomNav from '@/components/common/MobileBottomNav.vue'
import MobileStatusPill from '@/components/common/MobileStatusPill.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import { useUserProfileTransition } from '@/composables/useUserProfileTransition'
import { hasDesktopTitleBar } from '@/utils/desktopShell'
import { transitionState } from '@/utils/transitionState'
import { useToastStore } from '@/stores/toast'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { EASE_BLOOM, INLINE_REVEAL, isReducedMotionPreferred } from '@/utils/motion'
import { useEventWebRtcBridge } from './useEventWebRtcBridge'
import { useEventTransitions } from './useEventTransitions'

const { isMobile } = useIsMobile()
const inDesktopShell = hasDesktopTitleBar()

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const eventStore = useEventStore()
const recordStore = useRecordStore()
const toastStore = useToastStore()

const activeScoutTask = ref<{ matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number } | null>(null)
const activeWhiteboardMatch = ref<WhiteboardInitialMatch | null>(null)

function handleStartScouting(task: { matchNumber: number; teamNumber: number; allianceColor: 'red' | 'blue'; tournamentLevel?: string; series?: number }) {
  activeScoutTask.value = task
  switchTab('scout')
}

function handleOpenWhiteboard(match: WhiteboardInitialMatch) {
  activeWhiteboardMatch.value = match
  switchTab('whiteboard')
}
const connStore = useConnectionStore()
const navStore = useNavigationStore()
const inboxStore = useInboxStore()
const pitStore = usePitScoutStore()
const scheduleStore = useScheduleStore()
const playoffStore = usePlayoffStore()
const pitBoxStore = usePitBoxStore()
const aiStore = useAiStore()
const nearbyStore = useNearbyStore()
const { t } = useI18n()

const showRenameModal = ref(false)
const showOfflineSyncModal = ref(false)
const showMobileQrModal = ref(false)
const showNearFieldSheet = ref(false)
const showBleDropoffSheet = ref(false)

// Why: 所有侧栏与隐藏弹窗采用首次打开锁存挂载，未打开前绝不在进页期拉取异步 chunk 或执行组件 setup，
// 首次打开后保持锁定为 true 以确保关闭退场动画完整播完。
const dockMounted = ref(aiStore.isDockOpen)
const aiSettingsMounted = ref(aiStore.settingsModalOpen)
const renameMounted = ref(showRenameModal.value)
const offlineSyncMounted = ref(showOfflineSyncModal.value)
const mobileQrMounted = ref(showMobileQrModal.value)
const nearFieldMounted = ref(showNearFieldSheet.value)
const bleDropoffMounted = ref(showBleDropoffSheet.value)
const sasMounted = ref(connStore.isSasModalOpen && Boolean(connStore.pendingSas))
const conflictMounted = ref(Boolean(connStore.sessionConflict))
const takeoverMounted = ref(Boolean(connStore.takeoverPrompt))

watch(() => aiStore.isDockOpen, (v) => { if (v) dockMounted.value = true })
watch(() => aiStore.settingsModalOpen, (v) => { if (v) aiSettingsMounted.value = true })
watch(showRenameModal, (v) => { if (v) renameMounted.value = true })
watch(showOfflineSyncModal, (v) => { if (v) offlineSyncMounted.value = true })
watch(showMobileQrModal, (v) => { if (v) mobileQrMounted.value = true })
watch(showNearFieldSheet, (v) => {
  if (v) nearFieldMounted.value = true
  nearbyStore.sheetOpen = v
})
watch(
  [() => connStore.status, () => connStore.transportInfo?.type],
  ([status, transportType]) => {
    if (isAndroidShell() && nearbyStore.isActive) {
      void nearbyStore.syncLanPolicy(isLanHostActiveFromState(status, transportType))
    }
  }
)

function openNearFieldSheet() {
  if (!isAndroidShell()) return
  nearFieldMounted.value = true
  showNearFieldSheet.value = true
}

function openBleDropoffSheet() {
  if (isAndroidShell()) {
    openNearFieldSheet()
    return
  }
  bleDropoffMounted.value = true
  showBleDropoffSheet.value = true
}

function reopenOfflineSyncFromDropoff() {
  offlineSyncMounted.value = true
  showOfflineSyncModal.value = true
}
watch(() => connStore.isSasModalOpen && Boolean(connStore.pendingSas), (v) => { if (v) sasMounted.value = true })
watch(() => Boolean(connStore.sessionConflict), (v) => { if (v) conflictMounted.value = true })
watch(() => Boolean(connStore.takeoverPrompt), (v) => { if (v) takeoverMounted.value = true })
const { openProfileModal, isProfileTransitioning } = useUserProfileTransition()
async function handleOpenRenameModal(e?: MouseEvent) {
  const triggerEl = (e?.currentTarget as HTMLElement | null) ?? null
  if (!renameMounted.value) {
    // Why: Preload and mount RenameModal (with visible=false) before startViewTransition so the
    // very first click in EventView captures .rename-modal and .input-text-morph in the VT new snapshot.
    try {
      await loadRenameModal()
    } catch {
      // Allow defineAsyncComponent to handle chunk errors cleanly
    }
    renameMounted.value = true
    await nextTick()
    await Promise.resolve()
    await nextTick()
  }
  openProfileModal((val) => {
    showRenameModal.value = val
  }, triggerEl)
}

function onTabBeforeLeave(el: Element) {
  const htmlEl = el as HTMLElement
  const scroller = contentRef.value
  const st = scroller ? scroller.scrollTop : 0
  if (scroller && st > 0) {
    const parsedPad = parseFloat(getComputedStyle(scroller).paddingTop)
    const baseTop = Number.isFinite(parsedPad) ? parsedPad : isMobile.value ? 40 : 24
    htmlEl.style.top = `${baseTop - st}px`
    scroller.scrollTop = 0
  }
}

function onTabAfterLeave(el: Element) {
  const htmlEl = el as HTMLElement
  htmlEl.style.removeProperty('top')
}

// Entrance animation and layout refs
const headerRef = ref<HTMLElement | null>(null)
const tabBarRef = ref<HTMLElement | null>(null)
const contentRef = ref<HTMLElement | null>(null)

const eventId = computed(() => (route.params.eventId as string) || '')

// Compute event synchronously from currentEvent or loaded events for smooth view-transitions
const event = computed(() => {
  if (eventStore.currentEvent?.id === eventId.value) {
    return eventStore.currentEvent
  }
  return eventStore.events.find((e) => e.id === eventId.value) || null
})

const isHost = computed(() => {
  return eventStore.isHost
})

// Track whether this session ever established a live connection to a real Host so
// verified rooms never flash the unverified-stub banner during brief disconnects.
const everConnectedToHost = ref(connStore.status === 'connected')
watch(
  () => connStore.status,
  (s) => {
    if (s === 'connected') {
      everConnectedToHost.value = true
    }
  }
)
const isUnverifiedStub = computed(() =>
  Boolean(event.value && isPlaceholderEventId(event.value.id) && !everConnectedToHost.value && connStore.status !== 'connected')
)

function hasLocalDataForStub(targetEventId: string): boolean {
  if (!targetEventId) return false
  const hasRecords = recordStore.records.some((r) => r.eventId === targetEventId)
  const hasTags = recordStore.teamTags.some((tg) => tg.eventId === targetEventId)
  const hasPit = pitStore.records.some((p) => p.eventId === targetEventId)
  return hasRecords || hasTags || hasPit
}

async function maybeCleanupEmptyStub(leavingId: string): Promise<void> {
  if (!leavingId || !isPlaceholderEventId(leavingId) || everConnectedToHost.value) return
  if (hasLocalDataForStub(leavingId)) return
  try {
    await eventStore.deleteEvent(leavingId)
  } catch {
    // Non-blocking cleanup on exit
  }
}

const state = reactive({
  loading: true,
  error: null as Error | null
})

const {
  initEventCrdt,
  disposeEventCrdtSession,
  setupWebRTC,
  cleanupWebRTC,
  handleBeforeUnload
} = useEventWebRtcBridge({
  eventId,
  event,
  router,
  t
})

const {
  activeTab,
  tabDirection,
  activeTabIndex,
  isSyncingTabQuery,
  tabs,
  switchTab,
  restorePosition,
  saveLeavePosition
} = useEventTransitions({
  route,
  router,
  eventId,
  contentRef,
  tabBarRef,
  isMobile,
  preloadTab,
  t
})

const workspaceRef = ref<HTMLElement | null>(null)
const isTeamDetailOpen = computed(() => route.name === 'team-detail')
let headerResizeObserver: ResizeObserver | null = null

const deferEntrance = !isReducedMotionPreferred() && transitionState.isSharedDashboardEnter
// Why: Dashboard -> EventView 共享标题飞行期间仅挂载轻量化页面框架（顶栏、飞行标题、Tab 栏与占位），
// 等转场结束并稳定后再加载激活 Tab chunk 刷入入场动画，最后分两级拉取数据/CRDT/WebRTC，实现四拍零重叠。
const stageReady = ref(!deferEntrance)
let isUnmounted = false
const pendingTimers = new Set<ReturnType<typeof setTimeout>>()
let idlePreloadCleanup: (() => void) | null = null
let deferredRevealAnim: Animation | null = null

function waitDeferredMs(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      pendingTimers.delete(timer)
      resolve()
    }, ms)
    pendingTimers.add(timer)
  })
}

function waitAnimationFrames(count = 2): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve()
  return new Promise<void>((resolve) => {
    let remaining = count
    const tick = () => {
      if (isUnmounted || --remaining <= 0) {
        resolve()
        return
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

function playDeferredStageReveal() {
  if (!deferEntrance || isUnmounted) return
  // Why: 桌面端 ScoutingForm 自身挂载即执行三段式多组拼装，避免叠加双重入场位移。
  if (activeTab.value === 'scout' && !isMobile.value) return
  const targetEl = contentRef.value?.firstElementChild as HTMLElement | null
  if (!targetEl || typeof targetEl.animate !== 'function') return

  deferredRevealAnim?.cancel()
  targetEl.style.willChange = 'transform, opacity'
  const anim = targetEl.animate(
    [
      { opacity: 0, transform: 'translate3d(0, 18px, 0) scale(0.988)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }
    ],
    {
      duration: 420,
      easing: `cubic-bezier(${EASE_BLOOM.join(', ')})`,
      fill: 'none'
    }
  )
  deferredRevealAnim = anim
  void Promise.resolve(anim?.finished)
    .catch(() => {})
    .finally(() => {
      if (deferredRevealAnim === anim) {
        deferredRevealAnim = null
      }
      targetEl.style.removeProperty('will-change')
    })
}

function syncWorkspaceTopOffset() {
  if (typeof document === 'undefined' || !workspaceRef.value) return
  const topPx = Math.max(0, Math.round(workspaceRef.value.getBoundingClientRect().top))
  document.documentElement.style.setProperty('--ai-dock-top-offset', `${topPx}px`)
}

function handleCopilotHotkeys(e: KeyboardEvent) {
  if (isMobile.value || isTeamDetailOpen.value) return
  if (e.altKey && (e.key === 'i' || e.key === 'I')) {
    e.preventDefault()
    aiStore.toggleDock()
  }
}

function handleAiBeforeUnload() {
  void aiStore.flushPendingSaves(undefined, true)
  handleBeforeUnload()
}

onMounted(async () => {
  if (!userStore.isLoggedIn) {
    router.replace('/')
    return
  }

  // Phase 0: Resolve event synchronously from memory whenever possible so Dashboard flight skips cache/fetch overhead.
  let evt =
    eventStore.currentEvent?.id === eventId.value
      ? eventStore.currentEvent
      : eventStore.events.find((e) => e.id === eventId.value)

  if (!evt) {
    eventStore.restoreFromCache()
    evt = eventStore.events.find((e) => e.id === eventId.value)
    if (!evt && eventStore.currentEvent?.id === eventId.value) {
      evt = eventStore.currentEvent
    }
  }

  try {
    state.loading = !evt
    if (!evt) {
      await eventStore.fetchEvents(userStore.userId)
      if (isUnmounted) return
      evt = eventStore.events.find((e) => e.id === eventId.value)
    }
    if (!evt && /^(evt-|ext_)/i.test(eventId.value)) {
      const code = eventId.value.replace(/^(evt-|ext_)/i, '')
      evt = {
        id: eventId.value,
        name: `Event ${code.toUpperCase()}`,
        inviteCode: code.toUpperCase(),
        hostId: 'remote-host'
      }
      eventStore.events.push(evt)
    }

    if (evt) {
      eventStore.setCurrentEvent(evt)
    } else {
      router.replace('/dashboard')
      return
    }
  } catch (e: any) {
    state.error = e
  } finally {
    state.loading = false
  }

  window.addEventListener('beforeunload', handleAiBeforeUnload)
  window.addEventListener('keydown', handleCopilotHotkeys)
  window.addEventListener('resize', syncWorkspaceTopOffset)

  // Beat 1: Wait for Dashboard shared title flight to finish (~540ms).
  if (deferEntrance) {
    await transitionState.waitForRouteTransition(850)
    if (isUnmounted) return
    // Beat 2: Settle buffer (2 rAF + 80ms) so ::view-transition tears down cleanly and shell stabilizes with zero JS contention.
    await waitAnimationFrames(2)
    if (isUnmounted) return
    await waitDeferredMs(80)
    if (isUnmounted) return
  }

  const savedPos = navStore.getEventPosition(eventId.value)
  if (savedPos) {
    restorePosition(savedPos)
  } else if (route.query.tab) {
    const tabQuery = route.query.tab as string
    if (VALID_EVENT_TABS.includes(tabQuery as EventTab)) {
      if (tabQuery === 'ai' && !isMobile.value) {
        aiStore.setDockOpen(true)
        activeTab.value = 'rankings'
      } else {
        activeTab.value = tabQuery as EventTab
      }
    }
  }

  // Beat 3: Preload only the active Tab chunk before revealing stageReady so reveal animation hits real DOM rather than an async fallback.
  if (deferEntrance) {
    await preloadTab(activeTab.value)
    if (isUnmounted) return
    stageReady.value = true
    await nextTick()
    if (isUnmounted) return
    playDeferredStageReveal()
  }

  void nextTick(() => {
    syncWorkspaceTopOffset()
  })
  if (typeof ResizeObserver !== 'undefined' && headerRef.value) {
    headerResizeObserver = new ResizeObserver(() => {
      syncWorkspaceTopOffset()
    })
    headerResizeObserver.observe(headerRef.value)
  }
  syncWorkspaceTopOffset()

  // Beat 4: Let the 420ms reveal animation finish before fetching/parsing data (localhost 5ms JSON + OPR recalc must not preempt entrance frames).
  if (deferEntrance) {
    await waitDeferredMs(440)
    if (isUnmounted) return
  }

  const activeAtHydrate = activeTab.value
  const pitBoxLoadedInTier1 = activeAtHydrate === 'pitbox'
  const playoffLoadedInTier1 = activeAtHydrate === 'playoff'

  if (evt) {
    const tier1Tasks: Promise<unknown>[] = [
      recordStore.fetchRecords(eventId.value, evt.ftcYear, evt.ftcEventCode),
      recordStore.fetchTags(eventId.value),
      scheduleStore.loadSchedule(eventId.value),
      pitStore.fetchPitData(eventId.value)
    ]
    if (pitBoxLoadedInTier1) {
      tier1Tasks.push(pitBoxStore.loadEventState(eventId.value, { loadCadBinary: true }))
    }
    await Promise.all(tier1Tasks)
    if (isUnmounted) return
    if (playoffLoadedInTier1) {
      playoffStore.loadEventState(eventId.value)
    }
  }

  if (deferEntrance) {
    await waitDeferredMs(160)
    if (isUnmounted) return
  }

  if (evt) {
    if (!pitBoxLoadedInTier1) {
      void pitBoxStore.loadEventState(eventId.value, { loadCadBinary: false })
    }
    if (!playoffLoadedInTier1) {
      playoffStore.loadEventState(eventId.value)
    }
  }

  await initEventCrdt()
  if (isUnmounted) return

  setupWebRTC()

  if (evt) {
    pitStore.flushPendingPitRecords(evt.id)
    flushOfflinePhotos(evt.id)
  }

  void aiStore.fetchProfiles()
  if (import.meta.env.MODE !== 'test') {
    // Why: Defer non-WebGL tab chunk preloads until browser idle after all 4 entrance beats settle;
    // heavy WebGL pitbox loads lazily on tab hover/focus/click.
    const scheduleIdlePreload = () => {
      idlePreloadCleanup = null
      if (isUnmounted) return
      for (const tabKey of Object.keys(TAB_PRELOADERS) as EventTab[]) {
        if (tabKey === 'pitbox') continue
        void preloadTab(tabKey)
      }
    }
    const win =
      typeof window !== 'undefined'
        ? (window as Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
            cancelIdleCallback?: (id: number) => void
          })
        : null
    if (win && typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(scheduleIdlePreload, { timeout: 2500 })
      idlePreloadCleanup = () => win.cancelIdleCallback?.(idleId)
    } else {
      const timerId = setTimeout(scheduleIdlePreload, 2500)
      idlePreloadCleanup = () => clearTimeout(timerId)
    }
  }
})

onUnmounted(() => {
  isUnmounted = true
  for (const timer of pendingTimers) {
    clearTimeout(timer)
  }
  pendingTimers.clear()
  if (idlePreloadCleanup) {
    idlePreloadCleanup()
    idlePreloadCleanup = null
  }
  if (deferredRevealAnim) {
    deferredRevealAnim.cancel()
    deferredRevealAnim = null
  }
  const leavingEventId = eventId.value
  window.removeEventListener('beforeunload', handleAiBeforeUnload)
  window.removeEventListener('keydown', handleCopilotHotkeys)
  window.removeEventListener('resize', syncWorkspaceTopOffset)
  headerResizeObserver?.disconnect()
  headerResizeObserver = null
  document.documentElement.style.setProperty('--ai-dock-right-offset', '0px')
  void aiStore.flushPendingSaves().finally(() => {
    if (leavingEventId) {
      aiStore.clearEventThreadDetails(leavingEventId)
    }
  })
  playoffStore.resetMemoryState()
  pitBoxStore.resetMemoryState()
  void nearbyStore.stop()
  cleanupWebRTC()
  void disposeEventCrdtSession()
  recordStore.releaseEventMemory()
  useCustomFieldsStore().clearMemoryOnly()
  if (leavingEventId) {
    evictMobilePhotoMemoryCache(leavingEventId)
    evictTrustedPeersMemoryCache(leavingEventId)
    releaseCalibratedClock(leavingEventId)
  }
})

watch(
  () => route.query,
  (newQuery) => {
    if (isSyncingTabQuery.value) return
    if (newQuery.tab && VALID_EVENT_TABS.includes(newQuery.tab as EventTab)) {
      if (newQuery.tab === 'ai' && !isMobile.value) {
        aiStore.setDockOpen(true)
      } else if (newQuery.tab !== activeTab.value) {
        activeTab.value = newQuery.tab as EventTab
      }
    }
  }
)

watch(
  () => playoffStore.focusTabSignal,
  (val) => {
    if (val > 0) {
      void switchTab('playoff')
    }
  }
)

const HOT_TAB_NAMES = ['ScoutingForm', 'RankingsTable', 'ScheduleManager', 'HistoryList', 'PitScoutView']

const tabTransitionName = computed(() => {
  if (isMobile.value) {
    if (tabDirection.value === 'rise') return 'tab-mob-rise'
    return tabDirection.value === 'back' ? 'tab-mob-back' : 'tab-mob-forward'
  }
  return tabDirection.value === 'back' ? 'tab-t2-back' : 'tab-t2-forward'
})

watch(
  [() => connStore.isCongested, () => connStore.isStandbyHost, isUnverifiedStub],
  () => {
    setTimeout(syncWorkspaceTopOffset, 0)
  }
)

onBeforeRouteLeave((to) => {
  if (to.name === 'team-detail' && to.params.eventId === eventId.value) {
    saveLeavePosition(to.params.teamNumber ? Number(to.params.teamNumber) : null)
  } else {
    const leavingId = eventId.value
    void nearbyStore.stop()
    cleanupWebRTC()
    void disposeEventCrdtSession()
    if (to.name !== 'team-detail') {
      void maybeCleanupEmptyStub(leavingId)
      eventStore.setCurrentEvent(null)
      pitStore.clearLocalCache()
      scheduleStore.clearLocalCache()
      playoffStore.resetMemoryState()
      pitBoxStore.resetMemoryState()
    }
  }
})

onBeforeRouteUpdate((to, from) => {
  if (to.name === 'team-detail' && to.params.eventId === eventId.value) {
    saveLeavePosition(to.params.teamNumber ? Number(to.params.teamNumber) : null)
    return
  }
  if (to.params.eventId !== from.params.eventId) {
    const fromIdUpper = typeof from.params.eventId === 'string' ? from.params.eventId.trim().toUpperCase() : ''
    const codeUpper = eventStore.currentEvent?.inviteCode?.trim().toUpperCase() || ''
    const isPlaceholderPromotion = Boolean(
      eventStore.currentEvent &&
      eventStore.currentEvent.id === to.params.eventId &&
      fromIdUpper &&
      codeUpper &&
      (fromIdUpper === `EVT-${codeUpper}` || fromIdUpper === `EXT_${codeUpper}`)
    )
    if (isPlaceholderPromotion) {
      console.log('[EventView] Skipping WebRTC cleanup during placeholder promotion')
      return
    }
    void nearbyStore.stop()
    cleanupWebRTC()
    void disposeEventCrdtSession()
    eventStore.setCurrentEvent(null)
    pitStore.clearLocalCache()
    scheduleStore.clearLocalCache()
    playoffStore.resetMemoryState()
    pitBoxStore.resetMemoryState()
    if (typeof to.params.eventId === 'string' && to.params.eventId) {
      playoffStore.loadEventState(to.params.eventId)
      void pitBoxStore.loadEventState(to.params.eventId, { loadCadBinary: activeTab.value === 'pitbox' })
    }
  }
})

const editingRecord = ref<any | null>(null)

function handleEditRecord(record: any) {
  editingRecord.value = record
  activeTab.value = 'scout'
}

function handleDeleteRecord(record: ScoutingRecord) {
  if (editingRecord.value?.id === record.id) {
    editingRecord.value = null
  }
}

async function goBack() {
  const leavingId = eventId.value
  const wasStub = isUnverifiedStub.value
  void nearbyStore.stop()
  cleanupWebRTC()
  await disposeEventCrdtSession()
  if (wasStub) {
    await maybeCleanupEmptyStub(leavingId)
  }
  eventStore.setCurrentEvent(null)
  pitStore.clearLocalCache()
  scheduleStore.clearLocalCache()
  playoffStore.resetMemoryState()
  pitBoxStore.resetMemoryState()
  if (event.value && !wasStub) {
    transitionState.startSharedTransition(`event-card-${event.value.id}`)
  }
  router.push('/dashboard')
}

async function handleExitAndChangeCode() {
  const leavingId = eventId.value
  void nearbyStore.stop()
  cleanupWebRTC()
  await disposeEventCrdtSession()
  await maybeCleanupEmptyStub(leavingId)
  eventStore.setCurrentEvent(null)
  pitStore.clearLocalCache()
  scheduleStore.clearLocalCache()
  playoffStore.resetMemoryState()
  pitBoxStore.resetMemoryState()
  router.push({ path: '/dashboard', query: { openJoin: '1' } })
}

async function onRecordSubmitted(recordOrRecords: ScoutingRecord | ScoutingRecord[]) {
  const records = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords]

  for (const rec of records) {
    await recordStore.addRecord(rec)
  }

  editingRecord.value = null // clear edit state after submit
}

async function handleTakeoverHost() {
  if (!canActAsHost()) return
  try {
    await connStore.takeoverHost()
  } catch (e: any) {
    console.error('[EventView] Failed to takeover host:', e)
    toastStore.showError(e?.message || t('event.takeover_failed'))
  }
}
</script>

<template>
  <div
    class="event-view"
    :class="{
      'is-mobile-layout': isMobile,
      'is-ai-mobile-tab': isMobile && activeTab === 'ai'
    }"
  >
    <!-- Mobile Floating Status Pill (Zero Topbar Mode) -->
    <MobileStatusPill
      v-if="isMobile"
      :event-name="event?.name"
      :invite-code="event?.inviteCode"
      :is-host="isHost"
      @open-qr="showMobileQrModal = true"
      @open-near-field="openNearFieldSheet"
      @open-ble-dropoff="openBleDropoffSheet"
    />

    <div
      class="event-stage-shell"
      :class="{ 'is-detail-open': isTeamDetailOpen }"
      :aria-hidden="isTeamDetailOpen ? 'true' : undefined"
    >
      <!-- Header -->
      <header ref="headerRef" class="topbar" :style="{ viewTransitionName: 'event-topbar' }">
      <div class="topbar-left">
        <button class="btn-back" @click="goBack" style="display: flex; align-items: center; gap: 4px;">
          <span class="material-icons" style="font-size: 18px;">arrow_back</span>{{ t('event.back') }}
        </button>
        <img v-if="!inDesktopShell" src="/logo_60.png" srcset="/logo_30.png 1x, /logo_60.png 2x" alt="SP27" class="event-brand-logo" />
        <div class="event-title">
          <span class="event-name" :style="{ viewTransitionName: 'event-card-title' }">{{ event?.name ?? t('event.event') }}</span>
          <div class="event-meta-row" v-if="event">
            <span class="event-code">
              {{ t('event.code') }} <strong>{{ event.inviteCode }}</strong>
              <button
                type="button"
                class="btn-inline-qr"
                @click="showMobileQrModal = true"
                :title="t('event.mobile_qr_title')"
              >
                <span class="material-icons" style="font-size: 15px; vertical-align: middle;">qr_code_2</span>
              </button>
              - {{ eventStore.isHost ? t('event.host') : t('event.client') }}
            </span>
            <span v-if="event.ftcEventCode" class="badge-ftc-bound" :title="t('event.ftc_bound_desc', { count: recordStore.officialMatches.length })">
              <span class="material-icons ftc-badge-icon">verified</span>
              FTC: <strong>{{ event.ftcEventCode }}</strong> ({{ event.ftcYear || 2026 }})
            </span>
            <span v-else-if="eventStore.isHost" class="badge-ftc-unbound" :title="t('event.ftc_unbound')">
              <span class="material-icons ftc-badge-icon">link_off</span>
              FTC: {{ t('event.ftc_unbound') }}
            </span>
          </div>
        </div>
      </div>
      <div class="topbar-right" :style="{ viewTransitionName: 'event-status' }">
        <button
          class="topbar-btn inbox-topbar-btn"
          @click="inboxStore.toggleOpen()"
          :title="t('inbox.title')"
        >
          <span class="material-icons" style="font-size: 18px; margin-right: 4px;">inbox</span>
          <span class="topbar-btn-text">{{ t('inbox.title') }}</span>
          <span v-if="inboxStore.unreadCount > 0" class="topbar-unread-badge">{{ inboxStore.unreadCount }}</span>
        </button>
        <button
          v-if="isHost"
          class="topbar-btn host-qr-btn"
          @click="showMobileQrModal = true"
          :title="t('event.mobile_qr_title')"
        >
          <span class="material-icons" style="font-size: 18px; margin-right: 4px;">qr_code_2</span>
          <span class="topbar-btn-text">{{ t('event.mobile_qr_btn') }}</span>
        </button>
        <button
          class="topbar-btn offline-sync-btn"
          @click="showOfflineSyncModal = true"
          :title="t('offline_sync.title')"
        >
          <span class="material-icons" style="font-size: 18px; margin-right: 4px;">usb</span>
          <span class="topbar-btn-text">{{ t('offline_sync.open_modal') }}</span>
        </button>
        <button
          class="user-tag-btn user-profile-btn"
          @click="handleOpenRenameModal"
          :title="t('user.edit_nickname')"
          :style="{ viewTransitionName: isProfileTransitioning && !showRenameModal ? 'user-profile-box' : 'none' }"
        >
          <span class="material-icons" style="font-size: 18px; margin-right: 4px;">account_circle</span>
          <span
            class="username-text"
            :style="{ viewTransitionName: isProfileTransitioning && !showRenameModal ? 'user-profile-text' : 'none' }"
          >{{ userStore.username }}</span>
          <span class="material-icons edit-icon" style="font-size: 14px; margin-left: 4px;">edit</span>
        </button>

        <!-- JetBrains-style Copilot & Config Capsule -->
        <div class="copilot-topbar-group" :class="{ active: aiStore.isDockOpen }">
          <button
            type="button"
            class="copilot-topbar-btn"
            @pointerenter="void loadAiCopilotDock()"
            @focus="void loadAiCopilotDock()"
            @click="aiStore.toggleDock()"
            :title="`${t('ai.copilot_btn')} (Alt+I)`"
          >
            <span class="material-icons" style="font-size: 17px;">auto_awesome</span>
            <span class="topbar-btn-text">{{ t('ai.copilot_btn') }}</span>
            <span v-if="!aiStore.isDockOpen && aiStore.isAnyStreaming" class="copilot-stream-dot"></span>
          </button>
          <button
            type="button"
            class="copilot-settings-btn"
            @pointerenter="void loadAiSettingsModal()"
            @focus="void loadAiSettingsModal()"
            @click="void loadAiSettingsModal().then(() => aiStore.openSettingsModal())"
            :title="t('ai.config_title')"
          >
            <span class="material-icons" style="font-size: 16px;">settings</span>
          </button>
        </div>

        <ConnectionStatus />
      </div>
    </header>

    <!-- Network Congestion Banner -->
    <MotionPresence>
      <motion.div
        v-if="connStore.isCongested"
        :initial="INLINE_REVEAL.initial"
        :animate="INLINE_REVEAL.animate"
        :exit="INLINE_REVEAL.exit"
        :transition="INLINE_REVEAL.transition"
        class="congestion-banner"
      >
        <span class="material-icons banner-icon">warning</span>
        <span>{{ t('connection.congested_banner') }}</span>
      </motion.div>
    </MotionPresence>

    <!-- Standby Host Banner (Desktop only) -->
    <MotionPresence>
      <motion.div
        v-if="!isMobile && connStore.isStandbyHost"
        :initial="INLINE_REVEAL.initial"
        :animate="INLINE_REVEAL.animate"
        :exit="INLINE_REVEAL.exit"
        :transition="INLINE_REVEAL.transition"
        class="standby-host-banner"
      >
        <div class="standby-banner-left">
          <span class="material-icons standby-icon">sensors</span>
          <span class="standby-text">
            {{ t('event.standby_banner_desc') }}
          </span>
        </div>
        <button class="btn-takeover-host" :disabled="connStore.isTakingOver" @click="handleTakeoverHost">
          <span class="material-icons" style="font-size: 16px; margin-right: 4px;">offline_bolt</span>
          {{ connStore.isTakingOver ? t('event.taking_over') : t('event.takeover_as_host') }}
        </button>
      </motion.div>
    </MotionPresence>

    <!-- Unverified Offline Stub Banner -->
    <MotionPresence>
      <motion.div
        v-if="isUnverifiedStub"
        :initial="INLINE_REVEAL.initial"
        :animate="INLINE_REVEAL.animate"
        :exit="INLINE_REVEAL.exit"
        :transition="INLINE_REVEAL.transition"
        class="unverified-stub-banner"
        data-testid="unverified-stub-banner"
      >
        <div class="unverified-stub-left">
          <span class="material-icons unverified-stub-icon">help_outline</span>
          <span class="unverified-stub-text">
            {{ t('event.unverified_stub_banner_desc', { code: event?.inviteCode || '' }) }}
          </span>
        </div>
        <button
          type="button"
          class="btn-change-invite-code"
          data-testid="change-invite-code-btn"
          @click="handleExitAndChangeCode"
        >
          {{ t('event.change_invite_code_btn') }}
        </button>
      </motion.div>
    </MotionPresence>

    <!-- Workspace Split: Left Main Stage + Right Persistent AI Copilot Dock -->
    <div ref="workspaceRef" class="event-workspace">
      <div class="event-main-stage">
        <!-- Tab Bar (Restored full-width bottom highlight bar, single GPU transform layer) -->
        <nav ref="tabBarRef" class="tab-bar" :style="{ viewTransitionName: 'event-tabs' }">
          <div
            class="tab-indicator"
            :style="{
              '--tab-count': String(Math.max(1, tabs.length)),
              '--tab-index': String(Math.max(0, activeTabIndex))
            }"
            aria-hidden="true"
          ></div>
          <button
            v-for="tab in tabs"
            :key="tab.key"
            :data-tab="tab.key"
            class="tab-btn"
            :class="{ active: activeTab === tab.key }"
            @pointerenter="preloadTab(tab.key)"
            @focus="preloadTab(tab.key)"
            @click="switchTab(tab.key)"
          >
            {{ tab.label }}
          </button>
        </nav>

        <!-- Tab Content (Oversized horizontal workbench panning + KeepAlive cache for hot tabs) -->
        <main
          ref="contentRef"
          class="tab-content"
          :class="{ 'has-mobile-banner': isMobile && isUnverifiedStub }"
          :style="{ viewTransitionName: 'event-content' }"
        >
          <div v-if="!stageReady" class="stage-flight-placeholder" aria-busy="true"></div>
          <Transition
            v-else
            :name="tabTransitionName"
            @before-leave="onTabBeforeLeave"
            @after-leave="onTabAfterLeave"
            @leave-cancelled="onTabAfterLeave"
          >
            <KeepAlive :include="HOT_TAB_NAMES" :max="5">
              <MobilePhaseWizardForm
                v-if="activeTab === 'scout' && isMobile"
                key="scout-mobile"
                :event-id="eventId"
                :scout-id="userStore.userId"
                :scout-name="userStore.username"
                :edit-record="editingRecord"
                :assigned-task="activeScoutTask"
                @submit="onRecordSubmitted"
                @cancelEdit="editingRecord = null"
              />
              <ScoutingForm
                v-else-if="activeTab === 'scout'"
                key="scout"
                :event-id="eventId"
                :scout-id="userStore.userId"
                :scout-name="userStore.username"
                :edit-record="editingRecord"
                :assigned-task="activeScoutTask"
                @submit="onRecordSubmitted"
                @cancelEdit="editingRecord = null"
              />
              <PitScoutView
                v-else-if="activeTab === 'pit'"
                key="pit"
                :event-id="eventId"
              />
              <PitBoxView
                v-else-if="activeTab === 'pitbox'"
                key="pitbox"
                :event-id="eventId"
                @openWhiteboard="handleOpenWhiteboard"
              />
              <ScheduleManager
                v-else-if="activeTab === 'schedule'"
                key="schedule"
                :event="event"
                :is-host="isHost"
                @startScouting="handleStartScouting"
                @openWhiteboard="handleOpenWhiteboard"
              />
              <TacticalWhiteboardView
                v-else-if="activeTab === 'whiteboard'"
                key="whiteboard"
                :event-id="eventId"
                :initial-match="activeWhiteboardMatch"
              />
              <RankingsTable
                v-else-if="activeTab === 'rankings'"
                key="rankings"
                :rankings="recordStore.rankings"
                :loading="recordStore.loading"
              />
              <PlayoffSimulatorView
                v-else-if="activeTab === 'playoff'"
                key="playoff"
                :event-id="eventId"
                @openWhiteboard="handleOpenWhiteboard"
              />
              <HistoryList
                v-else-if="activeTab === 'history'"
                key="history"
                :records="eventStore.isHost ? recordStore.activeRecords : recordStore.myRecords(userStore.userId)"
                :loading="recordStore.loading"
                @editRecord="handleEditRecord"
                @deleteRecord="handleDeleteRecord"
              />
              <AiChatView
                v-else-if="activeTab === 'ai'"
                key="ai"
                :event-id="route.params.eventId as string"
              />
              <EventScoutsPanel
                v-else-if="activeTab === 'scouts'"
                key="scouts"
                :event="event"
              />
            </KeepAlive>
          </Transition>
        </main>
      </div>

      <AiCopilotDock v-if="stageReady && dockMounted && !isMobile && eventId" :event-id="eventId" />
      </div>
    </div>

    <AiSettingsModal v-if="stageReady && aiSettingsMounted && eventId" />
    <SasVerificationModal v-if="stageReady && sasMounted" />
    <SessionConflictModal v-if="stageReady && conflictMounted" />
    <TakeoverPromptModal v-if="stageReady && takeoverMounted" />
    <RenameModal v-if="stageReady && renameMounted" v-model:visible="showRenameModal" :event-id="event?.id" />
    <OfflineSyncModal
      v-if="stageReady && offlineSyncMounted"
      v-model:visible="showOfflineSyncModal"
      :event-id="event?.id"
      @open-near-field="openNearFieldSheet"
      @open-ble-dropoff="openBleDropoffSheet"
    />
    <AndroidNearFieldSheet
      v-if="isAndroidShell() && stageReady && nearFieldMounted && event"
      v-model:visible="showNearFieldSheet"
      :event-id="event.id"
      :event-name="event.name"
      :invite-code="event.inviteCode"
      :event-host-id="event.hostId"
      :is-host="isHost"
    />
    <BleDropoffSheet
      v-if="!isAndroidShell() && stageReady && bleDropoffMounted && event"
      v-model:visible="showBleDropoffSheet"
      :event-id="event.id"
      :event-name="event.name"
      :invite-code="event.inviteCode"
      :is-host="isHost"
      @open-offline-sync="reopenOfflineSyncFromDropoff"
    />
    <MobileQrModal
      v-if="stageReady && mobileQrMounted && event"
      v-model="showMobileQrModal"
      :invite-code="event.inviteCode"
    />
    <MobileBottomNav
      :active-tab="activeTab"
      :is-host="isHost"
      @update:active-tab="switchTab"
      @open-rename="handleOpenRenameModal"
      @open-qr="showMobileQrModal = true"
      @open-offline-sync="showOfflineSyncModal = true"
      @open-near-field="openNearFieldSheet"
      @open-ble-dropoff="openBleDropoffSheet"
      @exit-event="goBack"
    />

    <!-- Nested TeamDetailView sheet rendered over the live blurred EventView -->
    <router-view v-slot="{ Component }">
      <Transition name="team-detail-sheet">
        <component :is="Component" v-if="Component" />
      </Transition>
    </router-view>
  </div>
</template>

<style scoped src="./EventView.css"></style>
