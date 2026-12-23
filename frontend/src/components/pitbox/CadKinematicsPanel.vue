<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MotionCollapse from '@/components/common/MotionCollapse.vue'
import LiquidSelect, { type LiquidSelectOption } from '@/components/common/LiquidSelect.vue'
import { usePitBoxStore } from '@/stores/pitBox'
import type { CadSceneNodeInfo } from '@/utils/cad/cadKinematics'
import type { CadAxis, CadAxisSpace, CadJointBinding, CadJointType, CadModelUnit, CadPosePreset } from '@/types/pitBox'

const props = defineProps<{
  pickPivotActive: boolean
  lastPickedPivotLocal: [number, number, number] | null
}>()

const emit = defineEmits<{
  (e: 'playPreset', preset: CadPosePreset): void
  (e: 'togglePickPivot'): void
}>()

const { t } = useI18n()
const pitBoxStore = usePitBoxStore()

const DEFAULT_NODE_RENDER_LIMIT = 300
const activeSubTab = ref<'tree' | 'dof' | 'explode'>('tree')
const nodeSearch = ref('')
const nodeRenderLimit = ref(DEFAULT_NODE_RENDER_LIMIT)
const expandedPaths = ref<Set<string>>(new Set())
const showJointForm = ref(false)
const showPresetForm = ref(false)
const presetNameInput = ref('')

const jointDraft = reactive({
  id: '',
  name: '',
  nodePath: '',
  type: 'hinge' as CadJointType,
  axis: 'x' as CadAxis,
  axisSpace: 'local' as CadAxisSpace,
  min: -45,
  max: 90,
  defaultValue: 0,
  pivotX: 0,
  pivotY: 0,
  pivotZ: 0
})

interface AssemblyTreeIndex {
  nodeByPath: Map<string, CadSceneNodeInfo>
  childrenByParent: Map<string | null, CadSceneNodeInfo[]>
  descendantCountByPath: Map<string, number>
}

const treeIndex = computed<AssemblyTreeIndex>(() => {
  const list = pitBoxStore.sceneNodes
  const nodeByPath = new Map<string, CadSceneNodeInfo>()
  for (let i = 0; i < list.length; i++) {
    const node = list[i]!
    nodeByPath.set(node.nodePath, node)
  }

  const childrenByParent = new Map<string | null, CadSceneNodeInfo[]>()
  for (let i = 0; i < list.length; i++) {
    const node = list[i]!
    const parentKey = node.parentPath && nodeByPath.has(node.parentPath) ? node.parentPath : null
    let bucket = childrenByParent.get(parentKey)
    if (!bucket) {
      bucket = []
      childrenByParent.set(parentKey, bucket)
    }
    bucket.push(node)
  }

  const descendantCountByPath = new Map<string, number>()
  const visiting = new Set<string>()
  const countDescendants = (nodePath: string): number => {
    const cached = descendantCountByPath.get(nodePath)
    if (cached !== undefined) return cached
    if (visiting.has(nodePath)) return 0
    visiting.add(nodePath)
    const children = childrenByParent.get(nodePath)
    let total = 0
    if (children) {
      for (let i = 0; i < children.length; i++) {
        total += 1 + countDescendants(children[i]!.nodePath)
      }
    }
    visiting.delete(nodePath)
    descendantCountByPath.set(nodePath, total)
    return total
  }

  for (let i = 0; i < list.length; i++) {
    countDescendants(list[i]!.nodePath)
  }

  return { nodeByPath, childrenByParent, descendantCountByPath }
})

function buildDefaultExpandedPaths(index: AssemblyTreeIndex): Set<string> {
  const next = new Set<string>()
  const roots = index.childrenByParent.get(null) ?? []
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]!
    const rootChildren = index.childrenByParent.get(root.nodePath)
    if (rootChildren && rootChildren.length > 0) {
      next.add(root.nodePath)
    }
  }
  // If a single root wraps a single top-level assembly (e.g. Root -> RobotAssembly -> [...]), expand it too
  if (roots.length === 1) {
    const rootChildren = index.childrenByParent.get(roots[0]!.nodePath) ?? []
    if (rootChildren.length === 1) {
      const wrapper = rootChildren[0]!
      if ((index.childrenByParent.get(wrapper.nodePath)?.length ?? 0) > 0) {
        next.add(wrapper.nodePath)
      }
    }
  }
  return next
}

watch(
  () => pitBoxStore.sceneNodes,
  () => {
    expandedPaths.value = buildDefaultExpandedPaths(treeIndex.value)
    nodeRenderLimit.value = DEFAULT_NODE_RENDER_LIMIT
  },
  { immediate: true }
)

const isSearchActive = computed(() => nodeSearch.value.trim().length > 0)

const searchMatchState = computed(() => {
  const q = nodeSearch.value.trim().toLowerCase()
  const includeSet = new Set<string>()
  const expandedSet = new Set<string>()
  if (!q) {
    return { includeSet, expandedSet }
  }

  const { nodeByPath, childrenByParent } = treeIndex.value
  const list = pitBoxStore.sceneNodes
  for (let i = 0; i < list.length; i++) {
    const node = list[i]!
    if (node.name.toLowerCase().includes(q) || node.nodePath.toLowerCase().includes(q)) {
      includeSet.add(node.nodePath)
      let parentPath = node.parentPath
      while (parentPath && nodeByPath.has(parentPath)) {
        includeSet.add(parentPath)
        if ((childrenByParent.get(parentPath)?.length ?? 0) > 0) {
          expandedSet.add(parentPath)
        }
        parentPath = nodeByPath.get(parentPath)?.parentPath ?? null
      }
    }
  }
  return { includeSet, expandedSet }
})

const filteredNodes = computed(() => {
  const { childrenByParent } = treeIndex.value
  const roots = childrenByParent.get(null) ?? []
  if (roots.length === 0) return []

  const result: CadSceneNodeInfo[] = []
  const searchActive = isSearchActive.value
  const { includeSet, expandedSet } = searchMatchState.value
  const activeExpanded = searchActive ? expandedSet : expandedPaths.value
  const visited = new Set<string>()

  const visit = (node: CadSceneNodeInfo) => {
    if (visited.has(node.nodePath)) return
    if (searchActive && !includeSet.has(node.nodePath)) return
    visited.add(node.nodePath)
    result.push(node)

    if (!activeExpanded.has(node.nodePath)) return
    const children = childrenByParent.get(node.nodePath)
    if (!children) return
    for (let i = 0; i < children.length; i++) {
      visit(children[i]!)
    }
  }

  for (let i = 0; i < roots.length; i++) {
    visit(roots[i]!)
  }
  return result
})

const visibleNodes = computed(() => filteredNodes.value.slice(0, nodeRenderLimit.value))
const remainingNodeCount = computed(() => Math.max(0, filteredNodes.value.length - visibleNodes.value.length))

function hasTreeChildren(nodePath: string): boolean {
  return (treeIndex.value.childrenByParent.get(nodePath)?.length ?? 0) > 0
}

function isNodeExpanded(nodePath: string): boolean {
  if (isSearchActive.value) {
    return searchMatchState.value.expandedSet.has(nodePath)
  }
  return expandedPaths.value.has(nodePath)
}

function toggleNodeExpand(nodePath: string) {
  const next = new Set(expandedPaths.value)
  if (next.has(nodePath)) {
    next.delete(nodePath)
  } else {
    next.add(nodePath)
  }
  expandedPaths.value = next
}

function expandAllNodes() {
  const next = new Set<string>()
  for (const [parentPath, children] of treeIndex.value.childrenByParent.entries()) {
    if (parentPath !== null && children.length > 0) {
      next.add(parentPath)
    }
  }
  expandedPaths.value = next
}

function collapseAllNodes() {
  expandedPaths.value = new Set<string>()
}

function expandAncestorsOf(nodePath: string) {
  const { nodeByPath, childrenByParent } = treeIndex.value
  let cursor = nodeByPath.get(nodePath)?.parentPath ?? null
  let changed = false
  const next = new Set(expandedPaths.value)
  while (cursor && nodeByPath.has(cursor)) {
    if ((childrenByParent.get(cursor)?.length ?? 0) > 0 && !next.has(cursor)) {
      next.add(cursor)
      changed = true
    }
    cursor = nodeByPath.get(cursor)?.parentPath ?? null
  }
  if (changed) {
    expandedPaths.value = next
  }
}

watch(nodeSearch, () => {
  nodeRenderLimit.value = DEFAULT_NODE_RENDER_LIMIT
})

watch(
  () => pitBoxStore.selectedNodePath,
  (selectedPath) => {
    if (!selectedPath) return
    expandAncestorsOf(selectedPath)
    const idx = filteredNodes.value.findIndex((n) => n.nodePath === selectedPath)
    if (idx >= nodeRenderLimit.value) {
      nodeRenderLimit.value = Math.min(filteredNodes.value.length, idx + 50)
    }
  }
)

function loadMoreNodes() {
  nodeRenderLimit.value = Math.min(filteredNodes.value.length, nodeRenderLimit.value + DEFAULT_NODE_RENDER_LIMIT)
}

const hiddenSet = computed(() => new Set(pitBoxStore.hiddenNodePaths))

function isSelectedSubtreeDescendant(nodePath: string): boolean {
  const sel = pitBoxStore.selectedNodePath
  return Boolean(sel && nodePath !== sel && nodePath.startsWith(`${sel}/`))
}

const selectedDescendantCount = computed(() => {
  const sel = pitBoxStore.selectedNodePath
  if (!sel) return 0
  return treeIndex.value.descendantCountByPath.get(sel) ?? 0
})

function isInheritedHidden(node: CadSceneNodeInfo): boolean {
  const hidden = hiddenSet.value
  const { nodeByPath } = treeIndex.value
  let cursor = node.parentPath
  while (cursor) {
    if (hidden.has(cursor)) return true
    cursor = nodeByPath.get(cursor)?.parentPath ?? null
  }
  return false
}

function openAddJointForm() {
  jointDraft.id = ''
  jointDraft.name = ''
  jointDraft.nodePath = pitBoxStore.selectedNodePath || pitBoxStore.sceneNodes[0]?.nodePath || ''
  jointDraft.type = 'hinge'
  jointDraft.axis = 'x'
  jointDraft.axisSpace = 'local'
  jointDraft.min = -45
  jointDraft.max = 90
  jointDraft.defaultValue = 0
  const pv = props.lastPickedPivotLocal
  jointDraft.pivotX = pv ? pv[0] : 0
  jointDraft.pivotY = pv ? pv[1] : 0
  jointDraft.pivotZ = pv ? pv[2] : 0
  showJointForm.value = true
}

function openEditJointForm(j: CadJointBinding) {
  jointDraft.id = j.id
  jointDraft.name = j.name
  jointDraft.nodePath = j.nodePath
  jointDraft.type = j.type
  jointDraft.axis = j.axis
  jointDraft.axisSpace = j.axisSpace ?? 'local'
  jointDraft.min = j.min
  jointDraft.max = j.max
  jointDraft.defaultValue = j.defaultValue
  jointDraft.pivotX = j.pivotOffsetLocal?.[0] ?? 0
  jointDraft.pivotY = j.pivotOffsetLocal?.[1] ?? 0
  jointDraft.pivotZ = j.pivotOffsetLocal?.[2] ?? 0
  showJointForm.value = true
}

function applyPickedPivotToDraft() {
  if (!props.lastPickedPivotLocal) return
  jointDraft.pivotX = props.lastPickedPivotLocal[0]
  jointDraft.pivotY = props.lastPickedPivotLocal[1]
  jointDraft.pivotZ = props.lastPickedPivotLocal[2]
}

function saveJointForm() {
  const nodePath = jointDraft.nodePath.trim()
  const name = jointDraft.name.trim()
  if (!nodePath || !name) return
  const minVal = Math.min(Number(jointDraft.min) || 0, Number(jointDraft.max) || 0)
  const maxVal = Math.max(Number(jointDraft.min) || 0, Number(jointDraft.max) || 0)
  const clampedDef = Math.max(minVal, Math.min(maxVal, Number(jointDraft.defaultValue) || 0))
  const binding: CadJointBinding = {
    id: jointDraft.id || `j_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    nodePath,
    type: jointDraft.type,
    axis: jointDraft.axis,
    axisSpace: jointDraft.axisSpace,
    pivotOffsetLocal: [Number(jointDraft.pivotX) || 0, Number(jointDraft.pivotY) || 0, Number(jointDraft.pivotZ) || 0],
    min: minVal,
    max: maxVal,
    defaultValue: clampedDef
  }
  pitBoxStore.upsertJoint(binding)
  showJointForm.value = false
}

function saveCurrentPoseAsPreset() {
  const name = presetNameInput.value.trim()
  if (!name || pitBoxStore.localConfig.joints.length === 0) return
  const snapshotValues: Record<string, number> = {}
  for (const j of pitBoxStore.localConfig.joints) {
    snapshotValues[j.id] = pitBoxStore.jointValues[j.id] ?? j.defaultValue
  }
  pitBoxStore.upsertPosePreset({
    id: `pose_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    jointValues: snapshotValues,
    transitionMs: 650
  })
  presetNameInput.value = ''
  showPresetForm.value = false
}

const nodePathOptions = computed<LiquidSelectOption<string>[]>(() =>
  pitBoxStore.sceneNodes.map((n) => ({
    value: n.nodePath,
    label: n.nodePath
  }))
)

const jointTypeOptions = computed<LiquidSelectOption<CadJointType>[]>(() => [
  { value: 'hinge', label: t('pitbox.joint_type_hinge') },
  { value: 'slider', label: t('pitbox.joint_type_slider') }
])

const axisOptions: LiquidSelectOption<CadAxis>[] = [
  { value: 'x', label: 'Axis X' },
  { value: 'y', label: 'Axis Y' },
  { value: 'z', label: 'Axis Z' }
]

const axisSpaceOptions = computed<LiquidSelectOption<CadAxisSpace>[]>(() => [
  { value: 'local', label: t('pitbox.axis_space_local') },
  { value: 'parent', label: t('pitbox.axis_space_parent') }
])

const modelUnitOptions = computed<LiquidSelectOption<CadModelUnit>[]>(() => [
  { value: 'm', label: t('pitbox.unit_m') },
  { value: 'mm', label: t('pitbox.unit_mm') },
  { value: 'cm', label: t('pitbox.unit_cm') },
  { value: 'in', label: t('pitbox.unit_in') }
])

function handleUnitChange(val: CadModelUnit) {
  pitBoxStore.setModelUnit(val)
}

function onSliderInput(jointId: string, event: Event) {
  const val = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(val)) {
    pitBoxStore.setJointValue(jointId, val)
  }
}
</script>

<template>
  <aside class="kinematics-drawer" data-testid="cad-kinematics-panel">
    <div class="drawer-tabs" role="tablist">
      <button
        type="button"
        class="drawer-tab-btn"
        :class="{ active: activeSubTab === 'tree' }"
        @click="activeSubTab = 'tree'"
      >
        <span class="material-icons">account_tree</span>
        <span>{{ t('pitbox.tab_assemblies') }}</span>
      </button>
      <button
        type="button"
        class="drawer-tab-btn"
        :class="{ active: activeSubTab === 'dof' }"
        @click="activeSubTab = 'dof'"
      >
        <span class="material-icons">tune</span>
        <span>{{ t('pitbox.tab_kinematics') }}</span>
      </button>
      <button
        type="button"
        class="drawer-tab-btn"
        :class="{ active: activeSubTab === 'explode' }"
        @click="activeSubTab = 'explode'"
      >
        <span class="material-icons">open_in_full</span>
        <span>{{ t('pitbox.tab_explode') }}</span>
      </button>
    </div>

    <!-- Tab 1: Assembly Hierarchy + Ghost X-Ray Focus -->
    <div v-if="activeSubTab === 'tree'" class="drawer-body">
      <div class="tree-controls">
        <input
          v-model="nodeSearch"
          type="search"
          class="pitbox-input"
          :placeholder="t('pitbox.search_nodes_placeholder')"
        />
        <div class="tree-action-row">
          <button
            type="button"
            class="btn-mini tree-action-btn"
            data-testid="cad-tree-expand-all"
            :disabled="pitBoxStore.sceneNodes.length === 0 || isSearchActive"
            @click="expandAllNodes"
          >
            {{ t('pitbox.expand_all_nodes') }}
          </button>
          <button
            type="button"
            class="btn-mini tree-action-btn"
            data-testid="cad-tree-collapse-all"
            :disabled="pitBoxStore.sceneNodes.length === 0 || isSearchActive"
            @click="collapseAllNodes"
          >
            {{ t('pitbox.collapse_all_nodes') }}
          </button>
        </div>
        <button
          type="button"
          class="btn-ghost-toggle"
          data-testid="ghost-focus-toggle"
          :class="{ active: pitBoxStore.ghostFocusEnabled }"
          :disabled="!pitBoxStore.selectedNodePath"
          @click="pitBoxStore.ghostFocusEnabled = !pitBoxStore.ghostFocusEnabled"
        >
          <span class="material-icons" aria-hidden="true">visibility</span>
          <span>{{ t('pitbox.ghost_focus_btn') }}</span>
        </button>
      </div>

      <div v-if="pitBoxStore.selectedNodePath" class="selected-node-banner">
        <div class="selected-banner-info">
          <span class="selected-path-text" :title="pitBoxStore.selectedNodePath">
            {{ pitBoxStore.selectedNodePath }}
          </span>
          <span
            v-if="selectedDescendantCount > 0"
            class="selected-subtree-badge"
            data-testid="selected-subtree-badge"
          >
            {{ t('pitbox.subtree_parts_selected', { count: selectedDescendantCount }) }}
          </span>
        </div>
        <button
          type="button"
          class="btn-mini"
          @click="pitBoxStore.selectedNodePath = null; pitBoxStore.ghostFocusEnabled = false"
        >
          {{ t('pitbox.clear_selection') }}
        </button>
      </div>

      <div v-if="filteredNodes.length === 0" class="drawer-empty">
        {{ t('pitbox.no_nodes_found') }}
      </div>
      <ul v-else class="node-tree-list">
        <li
          v-for="node in visibleNodes"
          :key="node.nodePath"
          class="node-tree-item"
          :class="{
            selected: pitBoxStore.selectedNodePath === node.nodePath,
            'in-selected-subtree': isSelectedSubtreeDescendant(node.nodePath),
            hiddenNode: hiddenSet.has(node.nodePath),
            inheritedHidden: !hiddenSet.has(node.nodePath) && isInheritedHidden(node)
          }"
          :style="{ paddingInlineStart: `${6 + Math.min(node.depth, 6) * 10}px` }"
        >
          <button
            v-if="hasTreeChildren(node.nodePath)"
            type="button"
            class="node-expand-btn"
            data-testid="tree-toggle-btn"
            :aria-expanded="isNodeExpanded(node.nodePath)"
            :aria-label="
              isNodeExpanded(node.nodePath)
                ? t('pitbox.collapse_node', { name: node.name })
                : t('pitbox.expand_node', { name: node.name })
            "
            @click.stop="toggleNodeExpand(node.nodePath)"
          >
            <span
              class="material-icons tree-chevron-icon"
              :class="{ 'is-expanded': isNodeExpanded(node.nodePath) }"
              aria-hidden="true"
            >
              chevron_right
            </span>
          </button>
          <span v-else class="node-expand-spacer" aria-hidden="true"></span>

          <button
            type="button"
            class="node-select-btn"
            :aria-pressed="pitBoxStore.selectedNodePath === node.nodePath"
            :title="`${node.name} — ${node.nodePath}`"
            @click="pitBoxStore.selectedNodePath = node.nodePath"
          >
            <span class="material-icons node-icon" aria-hidden="true">{{ node.hasMesh ? 'view_in_ar' : 'folder_open' }}</span>
            <span class="node-name">{{ node.name }}</span>
            <span
              v-if="hasTreeChildren(node.nodePath)"
              class="node-child-count"
              :title="t('pitbox.node_children_count', { count: treeIndex.descendantCountByPath.get(node.nodePath) ?? 0 })"
            >
              {{ treeIndex.descendantCountByPath.get(node.nodePath) ?? 0 }}
            </span>
          </button>
          <button
            type="button"
            class="node-vis-btn"
            :aria-label="`${hiddenSet.has(node.nodePath) ? t('pitbox.show_node') : t('pitbox.hide_node')}: ${node.name}`"
            :title="hiddenSet.has(node.nodePath) ? t('pitbox.show_node') : t('pitbox.hide_node')"
            @click.stop="pitBoxStore.toggleNodeVisibility(node.nodePath)"
          >
            <span class="material-icons" aria-hidden="true">{{ hiddenSet.has(node.nodePath) ? 'visibility_off' : 'visibility' }}</span>
          </button>
        </li>
        <li v-if="remainingNodeCount > 0" class="node-load-more-row">
          <button
            type="button"
            class="btn-mini node-load-more-btn"
            data-testid="cad-load-more-nodes"
            @click="loadMoreNodes"
          >
            {{ t('pitbox.cad_load_more_nodes', { count: remainingNodeCount }) }}
          </button>
        </li>
      </ul>
    </div>

    <!-- Tab 2: DOF Kinematics + Pose Presets -->
    <div v-else-if="activeSubTab === 'dof'" class="drawer-body">
      <div class="section-header-row">
        <span class="section-label">{{ t('pitbox.pose_presets') }}</span>
        <div class="section-actions">
          <button type="button" class="btn-mini" @click="pitBoxStore.resetAllJoints()">
            {{ t('pitbox.reset_pose') }}
          </button>
          <button
            type="button"
            class="btn-mini accent"
            :disabled="pitBoxStore.localConfig.joints.length === 0"
            @click="showPresetForm = !showPresetForm"
          >
            + {{ t('pitbox.save_preset') }}
          </button>
        </div>
      </div>

      <MotionCollapse :open="showPresetForm">
        <div class="inline-form-card">
          <input
            v-model="presetNameInput"
            type="text"
            class="pitbox-input"
            :placeholder="t('pitbox.preset_name_placeholder')"
            maxlength="32"
          />
          <div class="inline-form-actions">
            <button type="button" class="btn-mini accent" @click="saveCurrentPoseAsPreset">
              {{ t('common.save') }}
            </button>
            <button type="button" class="btn-mini" @click="showPresetForm = false">
              {{ t('common.cancel') }}
            </button>
          </div>
        </div>
      </MotionCollapse>

      <div v-if="pitBoxStore.localConfig.presets.length > 0" class="preset-chip-grid">
        <div
          v-for="preset in pitBoxStore.localConfig.presets"
          :key="preset.id"
          class="preset-chip-wrap"
        >
          <button
            type="button"
            class="preset-chip-btn"
            :class="{ active: pitBoxStore.activePresetId === preset.id }"
            @click="emit('playPreset', preset)"
          >
            <span class="material-icons">play_arrow</span>
            <span>{{ preset.name }}</span>
          </button>
          <button
            type="button"
            class="preset-del-btn"
            :title="t('pitbox.delete_preset')"
            @click="pitBoxStore.removePosePreset(preset.id)"
          >
            <span class="material-icons">close</span>
          </button>
        </div>
      </div>

      <div class="section-header-row" style="margin-top: 10px;">
        <span class="section-label">{{ t('pitbox.dof_joints') }}</span>
        <button type="button" class="btn-mini accent" @click="openAddJointForm">
          + {{ t('pitbox.add_joint') }}
        </button>
      </div>

      <MotionCollapse :open="showJointForm" :allow-overflow-when-open="true">
        <div class="inline-form-card">
          <input
            v-model="jointDraft.name"
          type="text"
          class="pitbox-input"
          :placeholder="t('pitbox.joint_name_placeholder')"
          maxlength="32"
        />
        <LiquidSelect
          v-model="jointDraft.nodePath"
          :options="nodePathOptions"
          block
          class="pitbox-input"
        />
        <div class="form-row-2col">
          <LiquidSelect
            v-model="jointDraft.type"
            :options="jointTypeOptions"
            block
            class="pitbox-input"
          />
          <LiquidSelect
            v-model="jointDraft.axis"
            :options="axisOptions"
            block
            class="pitbox-input"
          />
        </div>
        <div class="form-row-2col">
          <LiquidSelect
            v-model="jointDraft.axisSpace"
            :options="axisSpaceOptions"
            block
            class="pitbox-input"
          />
          <button
            v-if="jointDraft.type === 'hinge'"
            type="button"
            class="btn-mini"
            :class="{ accent: props.pickPivotActive }"
            @click="emit('togglePickPivot')"
          >
            {{ props.pickPivotActive ? t('pitbox.picking_pivot') : t('pitbox.pick_pivot_btn') }}
          </button>
        </div>
        <div v-if="jointDraft.type === 'hinge'" class="form-row-3col">
          <input v-model.number="jointDraft.pivotX" type="number" step="any" class="pitbox-input" title="Pivot X" />
          <input v-model.number="jointDraft.pivotY" type="number" step="any" class="pitbox-input" title="Pivot Y" />
          <input v-model.number="jointDraft.pivotZ" type="number" step="any" class="pitbox-input" title="Pivot Z" />
        </div>
        <button
          v-if="jointDraft.type === 'hinge' && props.lastPickedPivotLocal"
          type="button"
          class="btn-mini"
          @click="applyPickedPivotToDraft"
        >
          {{ t('pitbox.use_picked_pivot') }}
        </button>
        <div class="form-row-3col">
          <label class="mini-field">
            <span>{{ t('pitbox.min_val') }}</span>
            <input v-model.number="jointDraft.min" type="number" class="pitbox-input" />
          </label>
          <label class="mini-field">
            <span>{{ t('pitbox.max_val') }}</span>
            <input v-model.number="jointDraft.max" type="number" class="pitbox-input" />
          </label>
          <label class="mini-field">
            <span>{{ t('pitbox.default_val') }}</span>
            <input v-model.number="jointDraft.defaultValue" type="number" class="pitbox-input" />
          </label>
        </div>
        <div class="inline-form-actions">
          <button type="button" class="btn-mini accent" @click="saveJointForm">
            {{ t('common.save') }}
          </button>
            <button type="button" class="btn-mini" @click="showJointForm = false">
              {{ t('common.cancel') }}
            </button>
          </div>
        </div>
      </MotionCollapse>

      <div v-if="pitBoxStore.localConfig.joints.length === 0" class="drawer-empty">
        {{ t('pitbox.no_joints_hint') }}
      </div>
      <div v-else class="joint-sliders-list">
        <div v-for="joint in pitBoxStore.localConfig.joints" :key="joint.id" class="joint-slider-card">
          <div class="joint-card-head">
            <div>
              <div class="joint-title">{{ joint.name }}</div>
              <div class="joint-meta">
                {{ joint.type === 'hinge' ? 'Hinge' : 'Slider' }} · {{ joint.axis.toUpperCase() }} ({{ joint.axisSpace || 'local' }})
              </div>
            </div>
            <div class="joint-head-right">
              <span class="joint-val-badge">
                {{ Math.round(pitBoxStore.jointValues[joint.id] ?? joint.defaultValue) }}{{ joint.type === 'hinge' ? '°' : 'mm' }}
              </span>
              <button type="button" class="icon-btn-sm" @click="openEditJointForm(joint)">
                <span class="material-icons">edit</span>
              </button>
              <button type="button" class="icon-btn-sm danger" @click="pitBoxStore.removeJoint(joint.id)">
                <span class="material-icons">delete</span>
              </button>
            </div>
          </div>
          <input
            type="range"
            class="pitbox-range-slider"
            :min="Math.min(joint.min, joint.max)"
            :max="Math.max(joint.min, joint.max)"
            :step="joint.type === 'hinge' ? 1 : 2"
            :value="pitBoxStore.jointValues[joint.id] ?? joint.defaultValue"
            @input="onSliderInput(joint.id, $event)"
          />
        </div>
      </div>
    </div>

    <!-- Tab 3: Explode & Units -->
    <div v-else class="drawer-body">
      <div class="explode-block">
        <div class="section-header-row">
          <span class="section-label">{{ t('pitbox.explode_view') }}</span>
          <span class="joint-val-badge">{{ Math.round(pitBoxStore.explodeAmount * 100) }}%</span>
        </div>
        <input
          v-model.number="pitBoxStore.explodeAmount"
          type="range"
          class="pitbox-range-slider"
          min="0"
          max="1"
          step="0.02"
        />
        <button
          type="button"
          class="btn-mini"
          :disabled="pitBoxStore.explodeAmount === 0"
          @click="pitBoxStore.explodeAmount = 0"
        >
          {{ t('pitbox.collapse_explode') }}
        </button>
      </div>

      <div class="explode-block" style="margin-top: 14px;">
        <label class="section-label" for="cad-model-unit">{{ t('pitbox.model_unit') }}</label>
        <LiquidSelect
          id="cad-model-unit"
          class="pitbox-input"
          block
          :model-value="pitBoxStore.localConfig.modelUnit"
          :options="modelUnitOptions"
          @change="handleUnitChange"
        />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.kinematics-drawer {
  display: flex;
  flex-direction: column;
  background: var(--g-900);
  border-inline-start: 1px solid var(--border);
  min-inline-size: 0;
  min-block-size: 0;
  inline-size: 276px;
  block-size: 100%;
  max-block-size: 100%;
  overflow: hidden;
}

.drawer-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid var(--border);
  background: var(--g-950);
}

.drawer-tab-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-block-size: 44px;
  padding: 6px 4px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.drawer-tab-btn .material-icons {
  font-size: 16px;
}

.drawer-tab-btn.active {
  color: var(--primary);
  border-bottom-color: var(--primary);
  background: var(--g-850);
}

.drawer-body {
  flex: 1 1 0;
  min-block-size: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tree-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pitbox-input {
  inline-size: 100%;
  box-sizing: border-box;
  min-block-size: 36px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--input);
  color: var(--foreground);
  font-size: 12px;
}

.btn-ghost-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-block-size: 40px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-ghost-toggle.active {
  border-color: var(--primary);
  background: var(--s-900);
  color: var(--primary);
}

.btn-ghost-toggle:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.selected-node-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--g-850);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
}

.selected-banner-info {
  flex: 1 1 auto;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.selected-path-text {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--s-300);
  font-family: monospace;
}

.selected-subtree-badge {
  font-size: 10px;
  font-weight: 600;
  color: var(--primary);
}

.tree-action-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.tree-action-btn {
  inline-size: 100%;
}

.node-tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.node-tree-item {
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: 6px;
  padding-inline-end: 4px;
  border-inline-start: 2px solid transparent;
  content-visibility: auto;
  contain-intrinsic-block-size: auto 36px;
}

.node-load-more-row {
  padding-block: 6px 2px;
}

.node-load-more-btn {
  inline-size: 100%;
}

.node-tree-item.selected {
  background: var(--s-900);
  outline: 1px solid var(--s-700);
  border-inline-start-color: var(--primary);
}

.node-tree-item.in-selected-subtree {
  background: color-mix(in srgb, var(--s-900) 65%, transparent);
  border-inline-start-color: var(--primary);
}

.node-tree-item.hiddenNode {
  opacity: 0.5;
}

.node-tree-item.inheritedHidden {
  opacity: 0.45;
}

.node-expand-btn {
  min-inline-size: 24px;
  min-block-size: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: var(--muted-foreground);
  cursor: pointer;
  flex-shrink: 0;
}

.node-expand-btn:hover {
  color: var(--foreground);
  background: var(--g-800);
}

.node-expand-btn:focus-visible,
.node-select-btn:focus-visible,
.node-vis-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}

.node-expand-btn {
  transition: color var(--motion-duration-fast) var(--motion-ease-out), background-color var(--motion-duration-fast) var(--motion-ease-out), transform var(--motion-duration-fast) var(--motion-ease-out);
}

.tree-chevron-icon {
  font-size: 16px;
  line-height: 1;
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.tree-chevron-icon.is-expanded {
  transform: rotate(90deg);
}

.node-expand-spacer {
  inline-size: 24px;
  block-size: 24px;
  flex-shrink: 0;
}

.node-select-btn {
  flex: 1 1 auto;
  min-inline-size: 0;
  min-block-size: 36px;
  display: flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: var(--foreground);
  font-size: 12px;
  text-align: start;
  cursor: pointer;
  padding: 4px 2px;
}

.node-icon {
  inline-size: 16px;
  block-size: 16px;
  line-height: 16px;
  font-size: 15px;
  text-align: center;
  overflow: hidden;
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.node-name {
  flex: 1 1 auto;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-child-count {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--g-800);
  color: var(--muted-foreground);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.node-vis-btn,
.icon-btn-sm {
  min-inline-size: 32px;
  min-block-size: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--muted-foreground);
  border-radius: 4px;
  cursor: pointer;
}

.icon-btn-sm.danger:hover {
  color: var(--status-error);
}

.node-vis-btn .material-icons,
.icon-btn-sm .material-icons {
  font-size: 16px;
}

.section-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.section-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted-foreground);
}

.section-actions {
  display: flex;
  gap: 6px;
}

.btn-mini {
  min-block-size: 30px;
  padding: 4px 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--g-800);
  color: var(--foreground);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.btn-mini.accent {
  border-color: var(--s-700);
  background: var(--s-900);
  color: var(--primary);
}

.btn-mini:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.preset-chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.preset-chip-wrap {
  display: inline-flex;
  align-items: center;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--g-800);
  overflow: hidden;
}

.preset-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-block-size: 38px;
  padding: 4px 8px;
  background: transparent;
  border: none;
  color: var(--foreground);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.preset-chip-btn.active {
  background: var(--s-900);
  color: var(--primary);
}

.preset-chip-btn .material-icons {
  font-size: 15px;
}

.preset-del-btn {
  min-inline-size: 26px;
  min-block-size: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-inline-start: 1px solid var(--border);
  color: var(--muted-foreground);
  cursor: pointer;
}

.preset-del-btn .material-icons {
  font-size: 14px;
}

.inline-form-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  background: var(--g-850);
  border: 1px solid var(--border);
}

.inline-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.form-row-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.form-row-3col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.mini-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 10px;
  color: var(--muted-foreground);
}

.joint-sliders-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.joint-slider-card {
  padding: 8px;
  border-radius: 8px;
  background: var(--g-850);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.joint-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.joint-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--foreground);
}

.joint-meta {
  font-size: 10px;
  color: var(--muted-foreground);
}

.joint-head-right {
  display: flex;
  align-items: center;
  gap: 2px;
}

.joint-val-badge {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--g-950);
  border: 1px solid var(--border);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  font-weight: 700;
}

.pitbox-range-slider {
  inline-size: 100%;
  min-block-size: 36px;
  accent-color: var(--primary);
  cursor: pointer;
}

.explode-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.drawer-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground);
}

@media (max-width: 960px) {
  .kinematics-drawer {
    inline-size: 100%;
    border-inline-start: none;
    border-top: 1px solid var(--border);
    max-block-size: 340px;
  }

  .pitbox-range-slider {
    min-block-size: 44px;
  }
}

@media (pointer: coarse) {
  .node-expand-btn {
    min-inline-size: 32px;
    min-block-size: 32px;
  }
}
</style>
