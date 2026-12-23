import { ref, computed, watch, type Ref } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import { useEventStore } from '@/stores/events'
import { useAiStore } from '@/stores/ai'
import {
  useNavigationStore,
  VALID_EVENT_TABS,
  type EventTab,
  type EventNavigationState
} from '@/stores/navigation'

export type TabTransitionDirection = 'forward' | 'back' | 'rise'

export interface EventTransitionsOptions {
  route: RouteLocationNormalizedLoaded
  router: Router
  eventId: Ref<string>
  contentRef: Ref<HTMLElement | null>
  tabBarRef?: Ref<HTMLElement | null>
  isMobile?: Ref<boolean>
  preloadTab?: (tab: EventTab) => Promise<void> | null
  t: (key: string, values?: Record<string, any>) => string
}

const MOBILE_PRIMARY_SLOT_INDEX: Partial<Record<EventTab, number>> = {
  scout: 0,
  pit: 1,
  schedule: 2,
  rankings: 3
}

function getMobileDockSlot(tab: EventTab): number {
  return MOBILE_PRIMARY_SLOT_INDEX[tab] ?? 4
}

export function useEventTransitions({
  route,
  router,
  eventId,
  contentRef,
  isMobile,
  preloadTab,
  t
}: EventTransitionsOptions) {
  const eventStore = useEventStore()
  const aiStore = useAiStore()
  const navStore = useNavigationStore()
  const isSyncingTabQuery = ref(false)
  const tabDirection = ref<TabTransitionDirection>('forward')

  function getInitialTab(): EventTab {
    const id = (route.params.eventId as string) || ''
    const saved = id ? navStore.getEventPosition(id) : null
    if (saved?.fromTab) {
      if (saved.fromTab === 'ai' && !(isMobile?.value)) {
        aiStore.setDockOpen(true)
        return 'rankings'
      }
      return saved.fromTab
    }
    const tabQuery = route.query.tab as string
    if (tabQuery && VALID_EVENT_TABS.includes(tabQuery as EventTab)) {
      if (tabQuery === 'ai' && !(isMobile?.value)) {
        aiStore.setDockOpen(true)
        return 'rankings'
      }
      return tabQuery as EventTab
    }
    return 'scout'
  }

  const activeTab = ref<EventTab>(getInitialTab())

  const tabs = computed(() => {
    const baseTabs: Array<{ key: EventTab; label: string }> = [
      { key: 'scout' as const, label: t('event.tab_scout') },
      { key: 'pit' as const, label: t('event.tab_pit') },
      { key: 'pitbox' as const, label: t('event.tab_pitbox') },
      { key: 'schedule' as const, label: t('event.tab_schedule') },
      { key: 'whiteboard' as const, label: t('event.tab_whiteboard') },
      { key: 'rankings' as const, label: t('event.tab_rankings') },
      { key: 'playoff' as const, label: t('event.tab_playoff') },
      { key: 'history' as const, label: t('event.tab_history') }
    ]
    if (isMobile?.value) {
      baseTabs.push({ key: 'ai' as const, label: t('event.tab_ai') })
    }
    if (eventStore.isHost) {
      baseTabs.push({ key: 'scouts' as const, label: t('event.tab_scouts') })
    }
    return baseTabs
  })

  const activeTabIndex = computed(() => {
    const idx = tabs.value.findIndex((tb) => tb.key === activeTab.value)
    return idx >= 0 ? idx : 0
  })

  function computeTabDirection(prevTab: EventTab, nextTab: EventTab): TabTransitionDirection {
    if (isMobile?.value) {
      const prevSlot = getMobileDockSlot(prevTab)
      const nextSlot = getMobileDockSlot(nextTab)
      if (prevSlot === 4 && nextSlot === 4) {
        return 'rise'
      }
      return nextSlot >= prevSlot ? 'forward' : 'back'
    }
    const prevIdx = tabs.value.findIndex((tb) => tb.key === prevTab)
    const nextIdx = tabs.value.findIndex((tb) => tb.key === nextTab)
    if (prevIdx !== -1 && nextIdx !== -1) {
      return nextIdx >= prevIdx ? 'forward' : 'back'
    }
    return 'forward'
  }

  watch(activeTab, (nextTab, prevTab) => {
    if (!prevTab || nextTab === prevTab) return
    tabDirection.value = computeTabDirection(prevTab, nextTab)
  })

  function syncTabRouteQuery(newTabKey: EventTab) {
    isSyncingTabQuery.value = true
    Promise.resolve(
      router.replace({
        query: {
          ...route.query,
          tab: newTabKey
        }
      })
    )
      .catch(() => {})
      .finally(() => {
        isSyncingTabQuery.value = false
      })
  }

  async function switchTab(newTabKey: EventTab) {
    // Desktop: 'ai' toggles/opens docked Copilot sidebar instead of swapping left main view
    if (newTabKey === 'ai' && !(isMobile?.value)) {
      aiStore.setDockOpen(true)
      return
    }
    if (activeTab.value === newTabKey) return

    tabDirection.value = computeTabDirection(activeTab.value, newTabKey)

    if (eventId.value) {
      const tabContent = contentRef.value
      const chatMessages = document.querySelector('.messages-scroll, .chat-messages') as HTMLElement | null
      const tableWrapper = document.querySelector('.table-wrapper') as HTMLElement | null
      navStore.saveEventPosition({
        eventId: eventId.value,
        fromTab: newTabKey,
        contentScrollTop: tabContent ? tabContent.scrollTop : window.scrollY,
        contentScrollLeft: tabContent ? tabContent.scrollLeft : window.scrollX,
        tableScrollLeft: tableWrapper ? tableWrapper.scrollLeft : 0,
        aiChatScrollTop: chatMessages ? chatMessages.scrollTop : null,
        teamNumber: null
      })
    }

    if (preloadTab) {
      void preloadTab(newTabKey)
    }

    activeTab.value = newTabKey
    syncTabRouteQuery(newTabKey)
  }

  function restorePosition(savedPos: EventNavigationState) {
    if (savedPos.fromTab === 'ai' && !(isMobile?.value)) {
      aiStore.setDockOpen(true)
      activeTab.value = 'rankings'
    } else {
      activeTab.value = savedPos.fromTab
    }
    setTimeout(() => {
      if (contentRef.value && savedPos.contentScrollTop) {
        contentRef.value.scrollTop = savedPos.contentScrollTop
      }
      if (activeTab.value === 'rankings') {
        const tableWrapper = document.querySelector('.table-wrapper') as HTMLElement | null
        if (tableWrapper && savedPos.tableScrollLeft) {
          tableWrapper.scrollLeft = savedPos.tableScrollLeft
        }
        if (savedPos.teamNumber) {
          const targetRow = document.querySelector(`[data-team-row="${savedPos.teamNumber}"]`) as HTMLElement | null
          if (targetRow && !savedPos.contentScrollTop) {
            targetRow.scrollIntoView({ block: 'center' })
          }
        }
      }
    }, 20)
  }

  function saveLeavePosition(toTeamNumber?: number | null) {
    const tabContent = contentRef.value
    const chatMessages = document.querySelector('.messages-scroll, .chat-messages') as HTMLElement | null
    const tableWrapper = document.querySelector('.table-wrapper') as HTMLElement | null
    navStore.saveEventPosition({
      eventId: eventId.value,
      fromTab: activeTab.value,
      contentScrollTop: tabContent ? tabContent.scrollTop : window.scrollY,
      contentScrollLeft: tabContent ? tabContent.scrollLeft : window.scrollX,
      tableScrollLeft: tableWrapper ? tableWrapper.scrollLeft : 0,
      aiChatScrollTop: chatMessages ? chatMessages.scrollTop : null,
      teamNumber: toTeamNumber ? Number(toTeamNumber) : null
    })
  }

  return {
    activeTab,
    tabDirection,
    activeTabIndex,
    isSyncingTabQuery,
    tabs,
    switchTab,
    restorePosition,
    saveLeavePosition
  }
}
