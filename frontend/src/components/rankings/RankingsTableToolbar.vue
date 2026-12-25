<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { motion, LayoutGroup } from 'motion-v'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import { SPRING_SNAPPY } from '@/utils/motion'
import type { CustomFieldDefinition } from '@/types'
import { hapticLight, hapticSelection } from '@/utils/haptics'

const colsBtnRef = ref<HTMLButtonElement | null>(null)

defineProps<{
  availableFilterTags: string[]
  selectedTagFilter: string | null
  availableCustomFields: CustomFieldDefinition[]
  visibleCustomFields: CustomFieldDefinition[]
  selectedCustomKeys: string[]
  showCustomColsDropdown: boolean
  hasEventAdvancement?: boolean
  advancingCount?: number
  alreadyAdvancingCount?: number
  advancingConfirmed?: boolean
  advancesTo?: string | null
  advancementSlots?: number | null
  advancementSlotsSource?: string | null
  showAdvancingOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:selectedTagFilter', val: string | null): void
  (e: 'update:showCustomColsDropdown', val: boolean): void
  (e: 'update:showAdvancingOnly', val: boolean): void
  (e: 'toggleCustomCol', key: string): void
  (e: 'selectAllCustomCols'): void
  (e: 'clearAllCustomCols'): void
}>()

const { t } = useI18n()

function formatTagLabel(tagKey?: string | null): string {
  return tagKey || ''
}

function getFieldBadge(f: CustomFieldDefinition): string {
  const parts: string[] = []
  if (f.target === 'TEAM') parts.push('TEAM')
  else if (f.target === 'PIT') parts.push('PIT')
  if (f.fieldType === 'formula') parts.push('fx')
  else if (f.fieldType === 'boolean' || f.displayFormat === 'percent') parts.push('%')
  else if (f.fieldType === 'timer') parts.push(f.unit || 's')
  else if (f.unit) parts.push(f.unit)
  else parts.push(t('custom_fields.renderer.numeric_unit'))
  return parts.join(' · ')
}
</script>

<template>
  <div class="table-toolbar">
    <!-- 战术标签筛选栏 -->
    <LayoutGroup v-if="availableFilterTags.length > 0" id="rankings-tag-filters">
      <div class="tag-filter-bar">
        <span class="filter-title">{{ t('tags.filter_by_tag') }}:</span>
        <button
          class="filter-chip"
          :class="{ active: selectedTagFilter === null }"
          @click="emit('update:selectedTagFilter', null); hapticSelection()"
        >
          <motion.span
            v-if="selectedTagFilter === null"
            layout-id="rankings-tag-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ t('tags.all') }}</span>
        </button>
        <button
          v-for="tagKey in availableFilterTags"
          :key="tagKey"
          class="filter-chip"
          :class="{ active: selectedTagFilter === tagKey }"
          @click="emit('update:selectedTagFilter', selectedTagFilter === tagKey ? null : tagKey); hapticSelection()"
        >
          <motion.span
            v-if="selectedTagFilter === tagKey"
            layout-id="rankings-tag-filter-pill"
            :transition="SPRING_SNAPPY"
            class="filter-chip-active-bg"
            aria-hidden="true"
          />
          <span class="filter-chip-label">{{ formatTagLabel(tagKey) }}</span>
        </button>
      </div>
    </LayoutGroup>

    <!-- 晋级状态汇总与快捷筛选（仅在赛事存在晋级机制时展示） -->
    <div
      v-if="hasEventAdvancement && ((advancingCount ?? 0) > 0 || (alreadyAdvancingCount ?? 0) > 0)"
      class="advancement-toolbar-group"
    >
      <div
        class="advancement-summary-pill"
        data-testid="advancement-summary-pill"
        :title="
          advancementSlots
            ? (advancementSlotsSource === 'OFFICIAL'
                ? t('rankings.advancement_slots_source_official', { slots: advancementSlots })
                : advancementSlotsSource === 'SIBLING_API'
                  ? t('rankings.advancement_slots_source_sibling', { slots: advancementSlots })
                  : t('rankings.advancement_slots_source_fallback', { slots: advancementSlots }))
            : undefined
        "
      >
        <span class="material-icons adv-pill-icon" aria-hidden="true">verified</span>
        <span>
          {{
            advancingConfirmed
              ? t('rankings.advancement_summary_confirmed', { count: advancingCount ?? 0 })
              : t('rankings.advancement_summary_projected', { count: advancingCount ?? 0 })
          }}
        </span>
        <span v-if="advancementSlots && advancementSlots > 0" class="adv-pill-slots" data-testid="advancement-slots-meta">
          · {{
            advancementSlotsSource === 'SIBLING_API'
              ? t('rankings.advancement_slots_estimated', { slots: advancementSlots })
              : t('rankings.advancement_slots_meta', { slots: advancementSlots })
          }}
        </span>
        <span v-if="(alreadyAdvancingCount ?? 0) > 0" class="adv-pill-sub">
          · {{ t('rankings.advancement_summary_already', { count: alreadyAdvancingCount ?? 0 }) }}
        </span>
        <span v-if="advancesTo" class="adv-pill-target">
          → {{ advancesTo }}
        </span>
      </div>
      <button
        type="button"
        class="btn-advancing-only"
        :class="{ active: Boolean(showAdvancingOnly) }"
        :aria-pressed="Boolean(showAdvancingOnly)"
        data-testid="filter-advancing-only"
        @click="emit('update:showAdvancingOnly', !showAdvancingOnly); hapticSelection()"
      >
        <span class="material-icons" style="font-size: 14px;" aria-hidden="true">filter_alt</span>
        <span>{{ t('rankings.advancement_filter_only') }}</span>
      </button>
    </div>

    <!-- 自定义列下拉选择器 -->
    <div v-if="availableCustomFields.length > 0" class="custom-cols-picker-wrapper">
      <button
        ref="colsBtnRef"
        type="button"
        class="btn-custom-cols"
        :class="{ 'has-selected': visibleCustomFields.length > 0 }"
        @click="emit('update:showCustomColsDropdown', !showCustomColsDropdown); hapticLight()"
      >
        <span class="material-icons" style="font-size: 16px;">view_column</span>
        <span>{{ t('custom_fields.rankings_custom_cols_btn') }}</span>
        <span v-if="visibleCustomFields.length > 0" class="badge-col-count">({{ visibleCustomFields.length }})</span>
        <span class="material-icons chevron-icon" :class="{ rotated: showCustomColsDropdown }" style="font-size: 16px;">expand_more</span>
      </button>

      <LiquidMorphPopover
        :open="showCustomColsDropdown"
        anchor="top-right"
        :trigger="colsBtnRef"
        class="cols-dropdown-card"
      >
        <div class="dropdown-header">
          <span class="dropdown-title">{{ t('custom_fields.rankings_custom_cols_title') }}</span>
          <div class="header-links">
            <button type="button" class="btn-link" @click="emit('selectAllCustomCols')">{{ t('custom_fields.select_all') }}</button>
            <span class="sep">/</span>
            <button type="button" class="btn-link" @click="emit('clearAllCustomCols')">{{ t('custom_fields.clear_all') }}</button>
          </div>
        </div>
        <div class="dropdown-options">
          <label
            v-for="f in availableCustomFields"
            :key="f.fieldKey"
            class="col-option-row"
          >
            <input
              type="checkbox"
              :checked="selectedCustomKeys.includes(f.fieldKey)"
              @change="emit('toggleCustomCol', f.fieldKey)"
            />
            <span class="opt-name">{{ f.name }}</span>
            <span class="opt-tag">{{ getFieldBadge(f) }}</span>
          </label>
        </div>
      </LiquidMorphPopover>
    </div>
  </div>
</template>

<style scoped>
/* ── 表格工具栏与自定义列选择器 ── */
.table-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.table-toolbar .tag-filter-bar {
  margin-bottom: 0;
  flex: 1;
}

.custom-cols-picker-wrapper {
  position: relative;
  display: inline-block;
}

.btn-custom-cols {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--card);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              background-color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.chevron-icon {
  transition: transform var(--motion-duration-fast) var(--motion-ease-out);
}

.chevron-icon.rotated {
  transform: rotate(180deg);
}

.btn-custom-cols:hover {
  border-color: var(--primary);
  color: var(--foreground);
}

.btn-custom-cols.has-selected {
  border-color: var(--status-success-border);
  color: var(--primary);
}

.badge-col-count {
  font-weight: 700;
  color: var(--primary);
  font-variant-numeric: tabular-nums;
}

.cols-dropdown-card {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 100;
  width: 260px;
  background: var(--popover);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  box-shadow: var(--shadow-2);
  display: flex;
  flex-direction: column;
  gap: 8px;
  transform-origin: top right;
}

.dropdown-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
}

.dropdown-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground);
  text-transform: uppercase;
}

.header-links {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
}

.header-links .sep {
  color: var(--muted-foreground);
}

.btn-link {
  background: none;
  border: none;
  color: var(--primary);
  padding: 0;
  font-size: 11px;
  cursor: pointer;
  transition: color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-link:hover {
  text-decoration: underline;
}

.dropdown-options {
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.col-option-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out);
}

.col-option-row:hover {
  background: var(--surface-hover);
}

.col-option-row input[type="checkbox"] {
  accent-color: var(--primary);
}

.col-option-row .opt-name {
  flex: 1;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-option-row .opt-tag {
  font-size: 10px;
  color: var(--muted-foreground);
  background: var(--surface-recessed);
  padding: 1px 4px;
  border-radius: 3px;
}

/* ── 战术标签筛选栏 ── */
.tag-filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 10px 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 8px;
  margin-bottom: 12px;
}

.filter-title {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--muted-foreground);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-right: 4px;
}

.filter-chip {
  position: relative;
  padding: 3px 9px;
  border-radius: 12px;
  font-size: 0.75rem;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  cursor: pointer;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out),
              transform var(--motion-duration-fast) var(--motion-ease-out);
}

.filter-chip:hover {
  border-color: var(--primary);
  color: var(--foreground);
}

.filter-chip.active {
  /* Why: Transparent when active so the layout-id .filter-chip-active-bg glides cleanly behind .filter-chip-label */
  background: transparent;
  color: var(--primary-foreground);
  border-color: var(--primary);
  font-weight: 600;
}

.filter-chip-active-bg {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--primary);
  pointer-events: none;
  z-index: 0;
}

.filter-chip-label {
  position: relative;
  z-index: 1;
}

.advancement-toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.advancement-summary-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success);
  white-space: nowrap;
}

.adv-pill-icon {
  font-size: 14px;
}

.adv-pill-sub {
  color: var(--status-info);
  font-weight: 600;
}

.adv-pill-slots {
  color: var(--foreground);
  opacity: 0.9;
  font-weight: 600;
}

.adv-pill-target {
  color: var(--foreground);
  opacity: 0.85;
  font-weight: 600;
}

.btn-advancing-only {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--surface-elevated);
  border: 1px solid var(--border);
  color: var(--muted-foreground);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--motion-duration-fast) var(--motion-ease-out),
              border-color var(--motion-duration-fast) var(--motion-ease-out),
              color var(--motion-duration-fast) var(--motion-ease-out);
}

.btn-advancing-only:hover {
  border-color: var(--status-success-border);
  color: var(--foreground);
}

.btn-advancing-only.active {
  background: var(--status-success-bg);
  border-color: var(--status-success);
  color: var(--status-success);
}

@media (max-width: 680px) {
  .tag-filter-bar {
    padding: 8px 10px;
    gap: 4px;
  }
  .filter-chip {
    padding: 4px 8px;
    font-size: 0.7rem;
  }
}
</style>
