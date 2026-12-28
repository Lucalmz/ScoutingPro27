<script setup lang="ts">
import { ref, computed, toRef, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import { useScheduleStore } from '@/stores/schedule'
import { useRecordStore } from '@/stores/records'
import { usePitScoutStore } from '@/stores/pitScout'
import { useToastStore } from '@/stores/toast'
import MotionPresence from '@/components/common/MotionPresence.vue'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import { SPRING_SNAPPY } from '@/utils/motion'
import WhiteboardFieldCanvas from './WhiteboardFieldCanvas.vue'
import WhiteboardSidebar from './WhiteboardSidebar.vue'
import {
  useTacticalWhiteboard,
  WHITEBOARD_COLORS,
  STATION_LIST,
  type WhiteboardTool,
  type WhiteboardPhase,
  type WhiteboardInitialMatch
} from './useTacticalWhiteboard'
import type { StationType } from '@/types'
import { formatMatchBadge, getMatchCompositeKey } from '@/utils/tournament'

const props = defineProps<{
  eventId: string
  initialMatch?: WhiteboardInitialMatch | null
}>()

const { t } = useI18n()
const scheduleStore = useScheduleStore()
const recordStore = useRecordStore()
const pitStore = usePitScoutStore()
const toastStore = useToastStore()

const eventIdRef = toRef(props, 'eventId')
const initialMatchRef = toRef(props, 'initialMatch')
const schedulesRef = computed(() => scheduleStore.sortedSchedules)
const officialMatchesRef = computed(() => recordStore.officialMatches)

const wb = useTacticalWhiteboard({
  eventId: eventIdRef,
  schedules: schedulesRef,
  officialMatches: officialMatchesRef,
  initialMatch: initialMatchRef
})

const canvasCompRef = ref<InstanceType<typeof WhiteboardFieldCanvas> | null>(null)
const toolRailRef = ref<HTMLElement | null>(null)
const showCustomTeamsEditor = ref(false)
const showShortcutsHelp = ref(false)
const isSimPlaying = ref(false)
const customTeamInputs = ref({
  red1: '',
  red2: '',
  blue1: '',
  blue2: ''
})

function handleToggleSimulation() {
  canvasCompRef.value?.toggleSimulation()
}

const matchSelectOptions = computed<LiquidSelectOption<string>[]>(() => [
  ...wb.filteredMatches.value.map((m) => ({
    value: wb.getMatchPlanKey(m.matchNumber, m.tournamentLevel, m.series),
    label: formatMatchOptionLabel(m)
  })),
  { value: 'CUSTOM', label: t('whiteboard.custom_match_option') }
])

function openCustomTeamsEditor() {
  const cur = wb.currentTeams.value
  customTeamInputs.value = {
    red1: cur.red1 > 0 ? String(cur.red1) : '',
    red2: cur.red2 > 0 ? String(cur.red2) : '',
    blue1: cur.blue1 > 0 ? String(cur.blue1) : '',
    blue2: cur.blue2 > 0 ? String(cur.blue2) : ''
  }
  showCustomTeamsEditor.value = !showCustomTeamsEditor.value
}

function applyCustomTeams() {
  wb.setCustomMatchTeams({
    red1: parseInt(customTeamInputs.value.red1, 10) || 0,
    red2: parseInt(customTeamInputs.value.red2, 10) || 0,
    blue1: parseInt(customTeamInputs.value.blue1, 10) || 0,
    blue2: parseInt(customTeamInputs.value.blue2, 10) || 0
  })
  showCustomTeamsEditor.value = false
}

const toolGroups = computed<
  Array<{
    id: string
    label: string
    tools: Array<{ key: WhiteboardTool; icon: string; label: string }>
  }>
>(() => [
  {
    id: 'select-text',
    label: t('whiteboard.group_select_text'),
    tools: [
      { key: 'select', icon: 'open_with', label: t('whiteboard.tool_select') },
      { key: 'text', icon: 'title', label: t('whiteboard.tool_text') }
    ]
  },
  {
    id: 'path-routing',
    label: t('whiteboard.group_path_routing'),
    tools: [
      { key: 'pen', icon: 'gesture', label: t('whiteboard.tool_pen') },
      { key: 'arrow', icon: 'trending_flat', label: t('whiteboard.tool_arrow') },
      { key: 'dashed-arrow', icon: 'Multiple_stop', label: t('whiteboard.tool_dashed_arrow') },
      { key: 'line', icon: 'horizontal_rule', label: t('whiteboard.tool_line') }
    ]
  },
  {
    id: 'shapes-erase',
    label: t('whiteboard.group_shapes_erase'),
    tools: [
      { key: 'rect', icon: 'crop_din', label: t('whiteboard.tool_rect') },
      { key: 'circle', icon: 'radio_button_unchecked', label: t('whiteboard.tool_circle') },
      { key: 'eraser', icon: 'ink_eraser', label: t('whiteboard.tool_eraser') }
    ]
  }
])

const phasesList = computed<Array<{ key: WhiteboardPhase; label: string; count: number }>>(() => [
  {
    key: 'auto',
    label: t('whiteboard.phase_auto'),
    count: wb.currentPlan.value.phases.auto.strokes.length
  },
  {
    key: 'teleop',
    label: t('whiteboard.phase_teleop'),
    count: wb.currentPlan.value.phases.teleop.strokes.length
  },
  {
    key: 'endgame',
    label: t('whiteboard.phase_endgame'),
    count: wb.currentPlan.value.phases.endgame.strokes.length
  }
])

function formatMatchOptionLabel(m: {
  matchNumber: number
  tournamentLevel?: string
  series?: number
  description?: string | null
  red1: number
  red2: number
  blue1: number
  blue2: number
}): string {
  const badge = formatMatchBadge(m)
  const descPart = m.description ? ` (${m.description})` : ''
  return `${badge}${descPart} — R(${m.red1 || '?'}, ${m.red2 || '?'}) vs B(${m.blue1 || '?'}, ${m.blue2 || '?'})`
}

const currentMatchLabel = computed(() => {
  if (wb.selectedMatchKey.value === 'CUSTOM') {
    return 'CUSTOM'
  }
  return wb.selectedMatchKey.value
})

function handleSyncRobotsFromPrev() {
  const ok = wb.syncRobotsFromPreviousPhase()
  if (ok) {
    toastStore.showToast(t('whiteboard.robots_synced_toast'), 'info')
  }
}

function handleExportPng() {
  const url = canvasCompRef.value?.exportAsPng()
  if (url) {
    toastStore.showToast(t('whiteboard.export_success'), 'success')
  }
}

function handleStationQuickClick(st: StationType) {
  wb.selectStationForDetail(st, true)
  wb.pulseHighlightStation(st)
}

function onKeyDown(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    return
  }
  if (e.key === 'Escape') {
    if (showShortcutsHelp.value) {
      showShortcutsHelp.value = false
      return
    }
    if (wb.selectedStrokeId.value) {
      wb.selectStroke(null)
      return
    }
    if (wb.isFullscreen.value) {
      wb.isFullscreen.value = false
      return
    }
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && wb.activeTool.value === 'select' && wb.selectedStrokeId.value) {
    e.preventDefault()
    wb.deleteStrokeById(wb.selectedStrokeId.value)
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) {
      e.preventDefault()
      wb.redo()
    } else {
      e.preventDefault()
      wb.undo()
    }
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault()
    wb.redo()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return

  if (e.code === 'Space') {
    e.preventDefault()
    handleToggleSimulation()
    return
  }
  if (e.key === '?') {
    showShortcutsHelp.value = !showShortcutsHelp.value
    return
  }
  if (e.key.toLowerCase() === 'k') {
    wb.autoChainMode.value = !wb.autoChainMode.value
    return
  }
  if (e.key.toLowerCase() === 'n') {
    wb.startNewChain()
    return
  }

  const keyMap: Record<string, WhiteboardTool> = {
    '1': 'select',
    v: 'select',
    '2': 'pen',
    p: 'pen',
    '3': 'arrow',
    a: 'arrow',
    '4': 'dashed-arrow',
    d: 'dashed-arrow',
    '5': 'line',
    l: 'line',
    '6': 'rect',
    r: 'rect',
    '7': 'circle',
    c: 'circle',
    '8': 'text',
    t: 'text',
    '9': 'eraser',
    e: 'eraser'
  }
  const mapped = keyMap[e.key.toLowerCase()]
  if (mapped) {
    wb.activeTool.value = mapped
  }
}

watch(
  () => wb.selectedMatchKey.value,
  (key) => {
    if (key === 'CUSTOM' && Object.values(wb.currentTeams.value).every((n) => n === 0)) {
      showCustomTeamsEditor.value = true
    }
  }
)

let cleanupToolRailFallback: (() => void) | null = null

function setupToolRailRovingFallback() {
  const bar = toolRailRef.value
  if (!bar || typeof HTMLElement === 'undefined' || 'focusGroup' in HTMLElement.prototype) return
  const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button'))
  const items = getItems()
  items.forEach((b, i) => {
    b.tabIndex = i === 0 ? 0 : -1
  })
  const onFocusIn = (ev: FocusEvent) => {
    const t = ev.target as HTMLElement | null
    if (!t || t.tagName !== 'BUTTON') return
    getItems().forEach((b) => {
      b.tabIndex = b === t ? 0 : -1
    })
  }
  const onRailKeyDown = (ev: KeyboardEvent) => {
    const list = getItems()
    if (list.length === 0) return
    const curIdx = list.indexOf(document.activeElement as HTMLButtonElement)
    if (curIdx === -1) return
    const style = getComputedStyle(bar)
    const isRow = style.flexDirection === 'row'
    const rtl = style.direction === 'rtl'
    let delta = 0
    if (isRow) {
      if (ev.key === 'ArrowRight') delta = rtl ? -1 : 1
      else if (ev.key === 'ArrowLeft') delta = rtl ? 1 : -1
    } else {
      if (ev.key === 'ArrowDown') delta = 1
      else if (ev.key === 'ArrowUp') delta = -1
    }
    let nextIdx = -1
    if (delta !== 0) {
      nextIdx = (curIdx + delta + list.length) % list.length
    } else if (ev.key === 'Home') {
      nextIdx = 0
    } else if (ev.key === 'End') {
      nextIdx = list.length - 1
    }
    if (nextIdx >= 0) {
      ev.preventDefault()
      list[nextIdx]?.focus()
    }
  }
  bar.addEventListener('focusin', onFocusIn)
  bar.addEventListener('keydown', onRailKeyDown)
  cleanupToolRailFallback = () => {
    bar.removeEventListener('focusin', onFocusIn)
    bar.removeEventListener('keydown', onRailKeyDown)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  setupToolRailRovingFallback()
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  cleanupToolRailFallback?.()
})
</script>

<template>
  <div
    class="wb-root"
    :class="{ 'is-fullscreen': wb.isFullscreen.value }"
    data-testid="tactical-whiteboard-view"
  >
    <!-- 顶部第 1 栏：场次选择器、队号过滤、四队快览胶囊与窗口控制 -->
    <header class="wb-topbar toolbar">
      <div class="wb-match-controls">
        <button
          type="button"
          class="wb-icon-btn"
          :disabled="wb.filteredMatches.value.length === 0"
          :title="t('whiteboard.prev_match')"
          :aria-label="t('whiteboard.prev_match')"
          data-testid="wb-prev-match"
          @click="wb.stepMatch(-1)"
        >
          <span class="material-icons" aria-hidden="true">chevron_left</span>
        </button>

        <LiquidSelect
          class="wb-match-select"
          data-testid="wb-match-select"
          :aria-label="t('whiteboard.match_selector_label')"
          :model-value="wb.selectedMatchKey.value"
          :options="matchSelectOptions"
          @change="wb.selectMatch(String($event))"
        />

        <button
          type="button"
          class="wb-icon-btn"
          :disabled="wb.filteredMatches.value.length === 0"
          :title="t('whiteboard.next_match')"
          :aria-label="t('whiteboard.next_match')"
          data-testid="wb-next-match"
          @click="wb.stepMatch(1)"
        >
          <span class="material-icons" aria-hidden="true">chevron_right</span>
        </button>

        <!-- 按队号筛选场次 -->
        <div class="wb-filter-box">
          <span class="material-icons wb-filter-icon" aria-hidden="true">search</span>
          <input
            v-model="wb.filterTeamQuery.value"
            type="text"
            inputmode="numeric"
            class="wb-filter-input"
            data-testid="wb-team-filter-input"
            :placeholder="t('whiteboard.filter_team_placeholder')"
          />
          <button
            v-if="wb.filterTeamQuery.value"
            type="button"
            class="wb-clear-filter-btn"
            :aria-label="t('whiteboard.clear_filter')"
            @click="wb.filterTeamQuery.value = ''"
          >
            <span class="material-icons" aria-hidden="true" style="font-size: 14px;">close</span>
          </button>
        </div>

        <!-- 手动配置四队按钮 -->
        <button
          type="button"
          class="wb-btn-secondary"
          data-testid="wb-edit-teams-btn"
          @click="openCustomTeamsEditor"
        >
          <span class="material-icons" aria-hidden="true" style="font-size: 16px;">groups</span>
          <span>{{ t('whiteboard.edit_teams_btn') }}</span>
        </button>
      </div>

      <!-- 中部：红蓝四队一键直达胶囊条（点击即在侧边栏打开该队详情并切换画笔色） -->
      <div class="wb-four-teams-strip" data-testid="wb-four-teams-strip">
        <button
          v-for="st in STATION_LIST"
          :key="st"
          type="button"
          :data-testid="`wb-strip-${st}`"
          class="wb-strip-pill"
          :class="[st, { active: wb.selectedStation.value === st }]"
          :title="t('whiteboard.view_team_detail')"
          @click="handleStationQuickClick(st)"
        >
          <span class="strip-st">{{ st.toUpperCase().replace('RED', 'R').replace('BLUE', 'B') }}</span>
          <strong class="strip-num">
            {{ wb.currentTeams.value[st] > 0 ? `#${wb.currentTeams.value[st]}` : 'TBD' }}
          </strong>
        </button>
      </div>

      <!-- 右侧：阶段切换与窗口操作 -->
      <div class="wb-window-actions">
        <LayoutGroup id="wb-phase-tabs">
          <div class="wb-phase-tabs" role="tablist">
            <button
              v-for="ph in phasesList"
              :key="ph.key"
              type="button"
              role="tab"
              :data-testid="`wb-phase-${ph.key}`"
              :aria-selected="wb.activePhase.value === ph.key"
              class="wb-phase-btn"
              :class="{ active: wb.activePhase.value === ph.key }"
              @click="wb.activePhase.value = ph.key"
            >
              <motion.span
                v-if="wb.activePhase.value === ph.key"
                layout-id="wb-phase-active-bg"
                :transition="SPRING_SNAPPY"
                class="wb-phase-active-bg"
                aria-hidden="true"
              />
              <span class="wb-phase-label">{{ ph.label }}</span>
              <span v-if="ph.count > 0" class="wb-phase-count">{{ ph.count }}</span>
            </button>
          </div>
        </LayoutGroup>

        <button
          type="button"
          class="wb-icon-btn"
          :class="{ active: wb.showSidebar.value }"
          :title="t('whiteboard.btn_toggle_sidebar')"
          :aria-label="t('whiteboard.btn_toggle_sidebar')"
          data-testid="wb-toggle-sidebar"
          @click="wb.showSidebar.value = !wb.showSidebar.value"
        >
          <span class="material-icons" aria-hidden="true">view_sidebar</span>
        </button>

        <button
          type="button"
          class="wb-icon-btn"
          :class="{ active: wb.isFullscreen.value }"
          :title="wb.isFullscreen.value ? t('whiteboard.btn_exit_fullscreen') : t('whiteboard.btn_fullscreen')"
          :aria-label="wb.isFullscreen.value ? t('whiteboard.btn_exit_fullscreen') : t('whiteboard.btn_fullscreen')"
          data-testid="wb-toggle-fullscreen"
          @click="wb.isFullscreen.value = !wb.isFullscreen.value"
        >
          <span class="material-icons" aria-hidden="true">
            {{ wb.isFullscreen.value ? 'fullscreen_exit' : 'fullscreen' }}
          </span>
        </button>
      </div>
    </header>

    <!-- 可展开：手动配置四支队伍输入栏 -->
    <MotionCollapse :open="showCustomTeamsEditor">
      <div
        class="wb-custom-teams-bar"
        data-testid="wb-custom-teams-editor"
      >
        <span class="wb-custom-title">{{ t('whiteboard.custom_teams_title') }}:</span>
        <div class="wb-custom-inputs">
          <label class="wb-st-input red">
            <span>R1</span>
            <input
              v-model="customTeamInputs.red1"
              type="number"
              list="wb-roster-datalist"
              placeholder="Team #"
              data-testid="wb-input-red1"
            />
          </label>
          <label class="wb-st-input red">
            <span>R2</span>
            <input
              v-model="customTeamInputs.red2"
              type="number"
              list="wb-roster-datalist"
              placeholder="Team #"
              data-testid="wb-input-red2"
            />
          </label>
          <label class="wb-st-input blue">
            <span>B1</span>
            <input
              v-model="customTeamInputs.blue1"
              type="number"
              list="wb-roster-datalist"
              placeholder="Team #"
              data-testid="wb-input-blue1"
            />
          </label>
          <label class="wb-st-input blue">
            <span>B2</span>
            <input
              v-model="customTeamInputs.blue2"
              type="number"
              list="wb-roster-datalist"
              placeholder="Team #"
              data-testid="wb-input-blue2"
            />
          </label>
          <datalist id="wb-roster-datalist">
            <option v-for="rt in pitStore.allRosterTeams" :key="rt.teamNumber" :value="rt.teamNumber">
              #{{ rt.teamNumber }} {{ rt.name }}
            </option>
          </datalist>
          <button
            type="button"
            class="wb-btn-primary"
            data-testid="wb-apply-custom-teams"
            @click="applyCustomTeams"
          >
            {{ t('whiteboard.apply_teams') }}
          </button>
        </div>
      </div>
    </MotionCollapse>

    <!-- 可展开：快捷键与手势高阶指南浮层 -->
    <MotionCollapse :open="showShortcutsHelp">
      <div
        class="wb-shortcuts-panel"
        data-testid="wb-shortcuts-panel"
      >
        <div class="wb-shortcuts-hdr">
          <span class="material-icons" aria-hidden="true" style="font-size: 16px; color: var(--primary);">bolt</span>
          <strong>{{ t('whiteboard.shortcuts_title') }}</strong>
          <button type="button" class="wb-clear-filter-btn" style="position: static; margin-left: auto;" @click="showShortcutsHelp = false">
            <span class="material-icons" aria-hidden="true" style="font-size: 16px;">close</span>
          </button>
        </div>
        <div class="wb-shortcuts-grid">
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_tools') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_chain') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_direct_text') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_sim') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_undo') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_snap') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_stroke_drag') }}</div>
          <div class="wb-sc-item">{{ t('whiteboard.shortcut_rotate') }}</div>
        </div>
      </div>
    </MotionCollapse>

    <!-- 主工作区：左侧分组工具轨 + 中部紧凑画布工作室 + 右侧四队情报侧栏 -->
    <div class="wb-workspace">
      <LayoutGroup id="wb-tool-rail">
        <nav
          ref="toolRailRef"
          class="wb-tool-rail"
          role="toolbar"
          aria-orientation="vertical"
          focusgroup="toolbar wrap block"
          :aria-label="t('whiteboard.title')"
        >
          <template v-for="(grp, gIdx) in toolGroups" :key="grp.id">
            <span
              v-if="gIdx > 0"
              role="separator"
              aria-orientation="horizontal"
              class="wb-rail-sep"
            ></span>
            <div role="group" :aria-label="grp.label" class="wb-rail-group">
              <button
                v-for="tl in grp.tools"
                :key="tl.key"
                type="button"
                :data-testid="`wb-tool-${tl.key}`"
                class="wb-tool-btn"
                :class="{ active: wb.activeTool.value === tl.key }"
                :aria-pressed="wb.activeTool.value === tl.key"
                :title="tl.label"
                :aria-label="tl.label"
                @click="wb.activeTool.value = tl.key"
              >
                <motion.span
                  v-if="wb.activeTool.value === tl.key"
                  layout-id="wb-tool-active-bg"
                  :transition="SPRING_SNAPPY"
                  class="wb-tool-active-bg"
                  aria-hidden="true"
                />
                <span class="material-icons wb-tool-icon" aria-hidden="true">{{ tl.icon }}</span>
              </button>
            </div>
          </template>
        </nav>
      </LayoutGroup>

      <div class="wb-canvas-column">
        <!-- 紧凑画布控制条：颜色、线宽、多笔连接、撤销重做、推演回放与场地控制 -->
        <div class="wb-studio-bar toolbar" role="toolbar" :aria-label="t('whiteboard.studio_controls_label')">
          <div class="wb-color-group" role="group" :aria-label="t('whiteboard.color_group_label')">
            <button
              v-for="c in WHITEBOARD_COLORS"
              :key="c.id"
              type="button"
              :data-testid="`wb-color-${c.id}`"
              class="wb-color-swatch"
              :class="{ active: wb.activeColor.value === c.hex }"
              :aria-pressed="wb.activeColor.value === c.hex"
              :style="{ '--swatch-color': c.hex }"
              :title="t(c.labelKey)"
              :aria-label="t(c.labelKey)"
              @click="wb.activeColor.value = c.hex"
            ></button>
          </div>

          <LayoutGroup id="wb-width-group">
            <div class="wb-width-group" role="group" :aria-label="t('whiteboard.width_group_label')">
              <button
                v-for="w in ([{ val: 3, lbl: t('whiteboard.stroke_size_sm') }, { val: 5, lbl: t('whiteboard.stroke_size_md') }, { val: 8, lbl: t('whiteboard.stroke_size_lg') }])"
                :key="w.val"
                type="button"
                class="wb-width-btn"
                :class="{ active: wb.activeStrokeWidth.value === w.val }"
                :aria-pressed="wb.activeStrokeWidth.value === w.val"
                @click="wb.activeStrokeWidth.value = w.val"
              >
                <motion.span
                  v-if="wb.activeStrokeWidth.value === w.val"
                  layout-id="wb-width-active-bg"
                  :transition="SPRING_SNAPPY"
                  class="wb-width-active-bg"
                  aria-hidden="true"
                />
                <span class="wb-width-label">{{ w.lbl }}</span>
              </button>
            </div>
          </LayoutGroup>

          <span role="separator" aria-orientation="vertical" class="wb-divider"></span>

          <!-- 多笔连接控制组 -->
          <div class="wb-chain-group" role="group" :aria-label="t('whiteboard.chain_group_label')">
            <button
              type="button"
              class="wb-pill-toggle"
              data-testid="wb-btn-chain-mode"
              :class="{ active: wb.autoChainMode.value }"
              :aria-pressed="wb.autoChainMode.value"
              :title="t('whiteboard.btn_chain_mode_tip')"
              @click="wb.autoChainMode.value = !wb.autoChainMode.value"
            >
              <span class="material-icons" aria-hidden="true">conversion_path</span>
              <span>{{ t('whiteboard.btn_chain_mode') }}</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-new-chain"
              :disabled="!wb.activeChainId.value && wb.currentPhaseBoard.value.strokes.length === 0"
              :title="t('whiteboard.btn_new_chain')"
              :aria-label="t('whiteboard.btn_new_chain')"
              @click="wb.startNewChain()"
            >
              <span class="material-icons" aria-hidden="true">add_link</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-step-numbers"
              :class="{ active: wb.showStepNumbers.value }"
              :aria-pressed="wb.showStepNumbers.value"
              :title="t('whiteboard.btn_step_numbers')"
              :aria-label="t('whiteboard.btn_step_numbers')"
              @click="wb.showStepNumbers.value = !wb.showStepNumbers.value"
            >
              <span class="material-icons" aria-hidden="true">format_list_numbered</span>
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" class="wb-divider"></span>

          <div class="wb-action-group">
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-undo"
              :disabled="!wb.canUndo.value"
              :title="t('whiteboard.btn_undo')"
              :aria-label="t('whiteboard.btn_undo')"
              @click="wb.undo()"
            >
              <span class="material-icons" aria-hidden="true">undo</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-redo"
              :disabled="!wb.canRedo.value"
              :title="t('whiteboard.btn_redo')"
              :aria-label="t('whiteboard.btn_redo')"
              @click="wb.redo()"
            >
              <span class="material-icons" aria-hidden="true">redo</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-clear"
              :disabled="wb.currentPhaseBoard.value.strokes.length === 0"
              :title="t('whiteboard.btn_clear_phase')"
              :aria-label="t('whiteboard.btn_clear_phase')"
              @click="wb.clearCurrentPhaseStrokes()"
            >
              <span class="material-icons" aria-hidden="true">delete_sweep</span>
            </button>

            <span role="separator" aria-orientation="vertical" class="wb-divider"></span>

            <button
              v-if="wb.activePhase.value !== 'auto'"
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-sync-robots"
              :title="t('whiteboard.btn_sync_from_auto')"
              :aria-label="t('whiteboard.btn_sync_from_auto')"
              @click="handleSyncRobotsFromPrev"
            >
              <span class="material-icons" aria-hidden="true">move_down</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-reset-robots"
              :title="t('whiteboard.btn_reset_robots')"
              :aria-label="t('whiteboard.btn_reset_robots')"
              @click="wb.resetCurrentPhaseRobots()"
            >
              <span class="material-icons" aria-hidden="true">restart_alt</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-rotate-field"
              :title="t('whiteboard.btn_rotate_field')"
              :aria-label="t('whiteboard.btn_rotate_field')"
              @click="wb.rotateField()"
            >
              <span class="material-icons" aria-hidden="true">rotate_90_degrees_cw</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-flip-field"
              :class="{ active: wb.fieldFlipH.value }"
              :aria-pressed="wb.fieldFlipH.value"
              :title="t('whiteboard.btn_flip_field')"
              :aria-label="t('whiteboard.btn_flip_field')"
              @click="wb.toggleFlipField()"
            >
              <span class="material-icons" aria-hidden="true">flip</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-play-sim"
              :class="{ active: isSimPlaying }"
              :aria-pressed="isSimPlaying"
              :title="isSimPlaying ? t('whiteboard.btn_stop_sim') : t('whiteboard.btn_play_sim')"
              :aria-label="isSimPlaying ? t('whiteboard.btn_stop_sim') : t('whiteboard.btn_play_sim')"
              @click="handleToggleSimulation"
            >
              <span class="material-icons" aria-hidden="true">{{ isSimPlaying ? 'stop_circle' : 'play_circle' }}</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-snap-grid"
              :class="{ active: wb.snapToGrid.value }"
              :aria-pressed="wb.snapToGrid.value"
              :title="t('whiteboard.btn_snap_grid')"
              :aria-label="t('whiteboard.btn_snap_grid')"
              @click="wb.snapToGrid.value = !wb.snapToGrid.value"
            >
              <span class="material-icons" aria-hidden="true">grid_goldenratio</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-toggle-grid"
              :class="{ active: wb.showGridCoords.value }"
              :aria-pressed="wb.showGridCoords.value"
              :title="t('whiteboard.btn_toggle_grid')"
              :aria-label="t('whiteboard.btn_toggle_grid')"
              @click="wb.showGridCoords.value = !wb.showGridCoords.value"
            >
              <span class="material-icons" aria-hidden="true">grid_on</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-export-png"
              :title="t('whiteboard.btn_export_png')"
              :aria-label="t('whiteboard.btn_export_png')"
              @click="handleExportPng"
            >
              <span class="material-icons" aria-hidden="true">download</span>
            </button>
            <button
              type="button"
              class="wb-icon-btn"
              data-testid="wb-btn-shortcuts"
              :class="{ active: showShortcutsHelp }"
              :aria-pressed="showShortcutsHelp"
              :title="t('whiteboard.btn_shortcuts')"
              :aria-label="t('whiteboard.btn_shortcuts')"
              @click="showShortcutsHelp = !showShortcutsHelp"
            >
              <span class="material-icons" aria-hidden="true">keyboard</span>
            </button>
          </div>
        </div>

        <WhiteboardFieldCanvas
          ref="canvasCompRef"
          :phase="wb.activePhase.value"
          :tool="wb.activeTool.value"
          :color="wb.activeColor.value"
          :stroke-width="wb.activeStrokeWidth.value"
          :rotation="wb.fieldRotation.value"
          :flip-h="wb.fieldFlipH.value"
          :show-grid-coords="wb.showGridCoords.value"
          :snap-to-grid="wb.snapToGrid.value"
          :auto-chain-mode="wb.autoChainMode.value"
          :show-step-numbers="wb.showStepNumbers.value"
          :active-chain-id="wb.activeChainId.value"
          :selected-stroke-id="wb.selectedStrokeId.value"
          :strokes="wb.currentPhaseBoard.value.strokes"
          :robots="wb.currentPhaseBoard.value.robots"
          :selected-station="wb.selectedStation.value"
          :highlighted-station="wb.highlightedStation.value"
          :match-label="currentMatchLabel"
          @add-stroke="wb.addStroke"
          @update-stroke-text="(p) => wb.updateStrokeText(p.strokeId, p.text)"
          @delete-stroke="wb.deleteStrokeById"
          @select-stroke="wb.selectStroke"
          @erase-at="wb.eraseStrokesAt"
          @begin-stroke-drag="wb.beginStrokeTranslate"
          @move-stroke="(p) => wb.translateStrokeById(p.strokeId, p.dx, p.dy)"
          @begin-endpoint-drag="wb.beginStrokeEndpointDrag"
          @move-endpoint="(p) => wb.updateStrokeEndpoint(p.strokeId, p.which, p.x, p.y)"
          @reverse-stroke="wb.reverseStrokeDirection"
          @unlink-stroke="wb.unlinkStrokeFromChain"
          @reorder-stroke="(p) => wb.reorderChainStroke(p.strokeId, p.delta)"
          @start-new-chain="wb.startNewChain"
          @move-robot="(p) => wb.moveRobotToken(p.station, p.x, p.y)"
          @rotate-robot="wb.rotateRobotToken"
          @select-station="(st) => wb.selectStationForDetail(st, true)"
          @simulation-change="(v) => (isSimPlaying = v)"
        />
      </div>

      <WhiteboardSidebar
        v-if="wb.showSidebar.value"
        :event-id="eventId"
        :mode="wb.sidebarMode.value"
        :selected-station="wb.selectedStation.value"
        :robots="wb.currentPhaseBoard.value.robots"
        :tactical-notes="wb.currentPlan.value.tacticalNotes"
        @update:mode="(m) => (wb.sidebarMode.value = m)"
        @select-station="(st, openDetail) => wb.selectStationForDetail(st, openDetail)"
        @locate-station="wb.pulseHighlightStation"
        @rotate-station="wb.rotateRobotToken"
        @update-role="(p) => wb.setRobotRole(p.station, p.role)"
        @update-notes="wb.updateTacticalNotes"
        @load-match="(m) => wb.selectMatchByNumber(m.matchNumber, m.tournamentLevel, m.series || 0)"
      />
    </div>
  </div>
</template>

<style scoped>
.wb-root {
  --target-size: 28px;
  container: whiteboard-workspace / inline-size;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: calc(100vh - 150px);
  color: var(--foreground);
}

@media (pointer: coarse) {
  .wb-root {
    --target-size: 40px;
  }
}

.wb-root.is-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 1500;
  background: var(--background);
  padding: 12px;
  padding-bottom: max(12px, var(--sab, env(safe-area-inset-bottom, 0px)));
  min-height: 100vh;
  overflow-y: auto;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
}

:where(.toolbar > :not(button, input, select, textarea, a, [role="button"], label)) {
  min-inline-size: 0;
}

.wb-topbar {
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 8px 10px;
}

.wb-match-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.wb-match-select {
  min-block-size: var(--target-size);
  background: var(--surface-recessed);
  color: var(--foreground);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 4px 10px;
  font-size: 13px;
  font-weight: 700;
}

.wb-filter-box {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.wb-filter-icon {
  position: absolute;
  left: 7px;
  font-size: 15px;
  color: var(--muted-foreground);
  pointer-events: none;
}

.wb-filter-input {
  min-block-size: var(--target-size);
  width: 155px;
  padding: 4px 24px 4px 26px;
  background: var(--surface-recessed);
  color: var(--foreground);
  border: 1px solid var(--border);
  border-radius: 8px;
  font-size: 12px;
}

.wb-clear-filter-btn {
  position: absolute;
  right: 4px;
  background: none;
  border: none;
  color: var(--muted-foreground);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
}

.wb-four-teams-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.wb-strip-pill {
  min-block-size: var(--target-size);
  padding: 4px 9px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--foreground);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-strip-pill.red1,
.wb-strip-pill.red2 {
  border-left: 3px solid var(--alliance-red);
}

.wb-strip-pill.blue1,
.wb-strip-pill.blue2 {
  border-left: 3px solid var(--alliance-blue);
}

.wb-strip-pill.active {
  border-color: var(--primary);
  background: var(--status-success-bg);
}

.strip-st {
  font-size: 10px;
  font-weight: 800;
  color: var(--muted-foreground);
}

.strip-num {
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.wb-window-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.wb-phase-tabs {
  display: inline-flex;
  background: var(--surface-recessed);
  padding: 3px;
  border-radius: 9px;
  gap: 3px;
}

.wb-phase-btn {
  position: relative;
  min-block-size: var(--target-size);
  padding: 4px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition:
    color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-phase-btn.active {
  background: transparent;
  color: var(--primary);
}

.wb-phase-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--surface-elevated);
  pointer-events: none;
  z-index: 0;
}

.wb-phase-label,
.wb-phase-count {
  position: relative;
  z-index: 1;
}

.wb-phase-count {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--status-success-bg);
  color: var(--primary);
}

.wb-custom-teams-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface-elevated);
  border: 1px solid var(--primary);
  border-radius: 10px;
}

.wb-custom-title {
  font-size: 12px;
  font-weight: 700;
}

.wb-custom-inputs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.wb-st-input {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 800;
}

.wb-st-input.red span {
  color: var(--red-300);
}

.wb-st-input.blue span {
  color: var(--blue-300);
}

.wb-st-input input {
  width: 86px;
  padding: 4px 7px;
  background: var(--surface-recessed);
  color: var(--foreground);
  border: 1px solid var(--border);
  border-radius: 6px;
  font-size: 12px;
  font-family: var(--font-numeric);
  font-variant-numeric: tabular-nums;
}

.wb-canvas-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-studio-bar {
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 6px 10px;
}

.wb-tool-rail {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 4px;
  padding: 6px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow-x: auto;
  scrollbar-width: none;
}

.wb-rail-group {
  display: flex;
  flex-direction: inherit;
  gap: 4px;
}

.wb-rail-sep {
  width: 1px;
  height: 22px;
  background: var(--border);
  border-left: 1px solid transparent;
  margin: 0 2px;
  flex-shrink: 0;
}

.wb-tool-btn {
  position: relative;
  min-inline-size: var(--target-size);
  min-block-size: var(--target-size);
  padding: 5px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: var(--surface-elevated);
  color: var(--g-200);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-tool-btn .material-icons {
  position: relative;
  z-index: 1;
  font-size: 18px;
}

/* Why: active indicator pill glides via layout-id; keep outer button border transparent so only the pill moves */
.wb-tool-btn.active,
.wb-tool-btn[aria-pressed='true'] {
  background: var(--surface-elevated);
  color: var(--primary);
  border-color: transparent;
  box-shadow: none;
}

.wb-tool-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  box-shadow: inset 0 0 0 1px var(--primary);
  pointer-events: none;
  z-index: 0;
}

.wb-chain-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.wb-pill-toggle {
  min-block-size: var(--target-size);
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--g-200);
  font-size: 11.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-pill-toggle .material-icons {
  font-size: 16px;
}

.wb-pill-toggle.active,
.wb-pill-toggle[aria-pressed='true'] {
  background: var(--status-success-bg);
  color: var(--primary);
  border-color: var(--status-success-border);
}

.wb-color-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.wb-color-swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--swatch-color);
  border: 2px solid var(--border-strong);
  cursor: pointer;
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-color-swatch:active:not(:disabled) {
  transform: scale(0.92);
}

.wb-color-swatch.active {
  transform: scale(1.22);
  border-color: var(--g-50);
  box-shadow: 0 0 0 2px var(--swatch-color);
}

.wb-color-swatch.active:active:not(:disabled) {
  transform: scale(1.12);
}

.wb-width-group {
  display: inline-flex;
  background: var(--surface-recessed);
  padding: 2px;
  border-radius: 7px;
  gap: 2px;
}

.wb-width-btn {
  position: relative;
  min-block-size: 24px;
  padding: 2px 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    color var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-width-btn.active {
  background: transparent;
  color: var(--foreground);
}

.wb-width-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--surface-hover);
  pointer-events: none;
  z-index: 0;
}

.wb-width-label {
  position: relative;
  z-index: 1;
}

.wb-action-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

.wb-divider {
  width: 1px;
  height: 20px;
  background: var(--border);
  margin: 0 2px;
}

.wb-icon-btn {
  min-inline-size: var(--target-size);
  min-block-size: var(--target-size);
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--g-200);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-icon-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.wb-icon-btn.active,
.wb-icon-btn[aria-pressed='true'] {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--status-success-bg);
}

.wb-btn-secondary {
  min-block-size: var(--target-size);
  padding: 4px 9px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: var(--surface-elevated);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

.wb-btn-primary {
  min-block-size: var(--target-size);
  padding: 4px 12px;
  border-radius: 8px;
  border: none;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
  transition:
    transform var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    color var(--motion-duration-fast) var(--motion-ease-out),
    box-shadow var(--motion-duration-fast) var(--motion-ease-out);
}

/* Why: unify press feedback on transform rather than mixing CSS scale and transform properties */
:where(.wb-root button) {
  transition:
    box-shadow var(--motion-duration-fast) var(--motion-ease-out),
    transform var(--motion-duration-fast) var(--motion-ease-out),
    border-color var(--motion-duration-fast) var(--motion-ease-out),
    background-color var(--motion-duration-fast) var(--motion-ease-out);
}

:where(.wb-root button:not(:disabled)):hover {
  box-shadow: var(--shadow-1);
}

:where(.wb-root button:not(:disabled)):active {
  transform: scale(0.96);
}

:where(.wb-root button, .wb-root input, .wb-root select):focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

.wb-shortcuts-panel {
  background: var(--card);
  border: 1px solid var(--status-success-border);
  border-radius: 10px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transform-origin: top right;
}

.wb-shortcuts-hdr {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--foreground);
}

.wb-shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 6px 14px;
}

.wb-sc-item {
  font-size: 11.5px;
  color: var(--g-200);
  padding: 4px 8px;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  border-radius: 6px;
}

.wb-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

@container whiteboard-workspace (inline-size > 56rem) {
  .wb-workspace {
    flex-direction: row;
    align-items: stretch;
  }
  .wb-tool-rail {
    flex-direction: column;
    align-self: flex-start;
    overflow-x: visible;
  }
  .wb-rail-sep {
    width: 24px;
    height: 1px;
    border-left: none;
    border-top: 1px solid transparent;
    margin: 2px 0;
  }
}

@container whiteboard-workspace (inline-size < 46rem) {
  .wb-sidebar {
    width: 100%;
  }
}
</style>
