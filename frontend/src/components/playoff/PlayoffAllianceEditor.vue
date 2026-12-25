<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import LiquidMorphPopover from '@/components/common/LiquidMorphPopover.vue'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import { useAiStore } from '@/stores/ai'
import {
  animateVtPseudo,
  canUseViewTransition,
  rectFrame,
  runLocalViewTransition
} from '@/utils/viewTransition'
import type {
  AllianceSize,
  AllianceStrength,
  PlayoffAlliance,
  TeamStrength
} from '@/types/playoff'
import { evaluateAllianceStrength } from '@/utils/analytics/playoffEngine'

interface KnownTeamOption {
  teamNumber: number
  name: string
  rank: number | null
  spNpOpr: number | null
  avgRating: number | null
}

const props = defineProps<{
  eventId: string
  alliances: PlayoffAlliance[]
  allianceSize: AllianceSize
  teamStrengthMap: Map<number, TeamStrength>
  duplicateTeams: number[]
  bannedTeams: number[]
  highlightedAlliance: number | null
}>()

const emit = defineEmits<{
  (e: 'setTeam', allianceNumber: number, slotIndex: number, teamNumber: number | null): void
  (e: 'setStarters', allianceNumber: number, starterIndices: [number, number]): void
  (e: 'toggleHighlight', allianceNumber: number): void
}>()

const { t } = useI18n()
const pitStore = usePitScoutStore()
const recordStore = useRecordStore()
const aiStore = useAiStore()

const activeSlotKey = ref<string | null>(null)
const draftInputs = ref<Record<string, string>>({})
const flyingSourceKey = ref<string | null>(null)
const flyingTargetSlot = ref<string | null>(null)
const slotInputEls = new Map<string, HTMLInputElement>()
const optionBtnEls = new Map<string, HTMLButtonElement>()

function setSlotInputRef(key: string, el: unknown) {
  if (el instanceof HTMLInputElement) slotInputEls.set(key, el)
  else slotInputEls.delete(key)
}

function setOptionBtnRef(key: string, el: unknown) {
  if (el instanceof HTMLButtonElement) optionBtnEls.set(key, el)
  else optionBtnEls.delete(key)
}

const myTeamNumber = computed<number | null>(() => {
  if (!props.eventId) return null
  return aiStore.getMyTeamNumber(props.eventId) ?? null
})

const duplicateSet = computed(() => new Set(props.duplicateTeams))
const bannedSet = computed(() => new Set(props.bannedTeams))

let blurTimer: ReturnType<typeof setTimeout> | null = null

function clearBlurTimer(): void {
  if (blurTimer !== null) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
}

onBeforeUnmount(() => {
  clearBlurTimer()
})

const knownTeams = computed<KnownTeamOption[]>(() => {
  const rankIdxMap = new Map<number, { rank: number; spNpOpr: number | null; avgRating: number | null }>()
  // Why: Prevent cross-event team leakage when recordStore is still transitioning between events.
  const isEventAligned = recordStore.currentEventId === props.eventId
  const sortedRankings = (isEventAligned ? recordStore.rankings : [])
    .slice()
    .sort((a, b) => (b.spNpOpr ?? b.avgRating ?? 0) - (a.spNpOpr ?? a.avgRating ?? 0))

  sortedRankings.forEach((row, idx) => {
    if (row.teamNumber > 0) {
      rankIdxMap.set(row.teamNumber, {
        rank: row.advancementRank ?? idx + 1,
        spNpOpr: row.spNpOpr ?? null,
        avgRating: Number.isFinite(row.avgRating) ? row.avgRating : null
      })
    }
  })

  const nameByTeam = new Map<number, string>()
  for (const item of pitStore.allRosterTeams) {
    if (item.teamNumber > 0) {
      nameByTeam.set(item.teamNumber, item.name)
    }
  }

  const allTeamNums = new Set<number>()
  for (const tNum of rankIdxMap.keys()) allTeamNums.add(tNum)
  for (const tNum of nameByTeam.keys()) allTeamNums.add(tNum)
  for (const tNum of props.teamStrengthMap.keys()) allTeamNums.add(tNum)
  if (isEventAligned) {
    for (const m of recordStore.officialMatches) {
      for (const mt of m.teams || []) {
        if (mt.teamNumber > 0) allTeamNums.add(mt.teamNumber)
      }
    }
  }

  return Array.from(allTeamNums)
    .map((teamNumber) => {
      const rInfo = rankIdxMap.get(teamNumber)
      const strength = props.teamStrengthMap.get(teamNumber)
      return {
        teamNumber,
        name: nameByTeam.get(teamNumber) || `Team #${teamNumber}`,
        rank: rInfo?.rank ?? null,
        spNpOpr: rInfo?.spNpOpr ?? strength?.spNpOpr ?? null,
        avgRating: rInfo?.avgRating ?? strength?.avgRating ?? null
      }
    })
    .sort((a, b) => {
      const aScore = a.spNpOpr ?? a.avgRating ?? -1
      const bScore = b.spNpOpr ?? b.avgRating ?? -1
      if (bScore !== aScore) return bScore - aScore
      return a.teamNumber - b.teamNumber
    })
})

const strengthByAlliance = computed<Map<number, AllianceStrength>>(() => {
  const map = new Map<number, AllianceStrength>()
  for (const alliance of props.alliances) {
    map.set(alliance.number, evaluateAllianceStrength(alliance, props.teamStrengthMap))
  }
  return map
})

function slotKey(allianceNum: number, slotIdx: number): string {
  return `${allianceNum}-${slotIdx}`
}

function getSlotDisplayValue(alliance: PlayoffAlliance, slotIdx: number): string {
  const key = slotKey(alliance.number, slotIdx)
  if (activeSlotKey.value === key && draftInputs.value[key] !== undefined) {
    return draftInputs.value[key] ?? ''
  }
  const val = alliance.teams[slotIdx]
  return typeof val === 'number' && val > 0 ? String(val) : ''
}

function getSlotLabel(slotIdx: number): string {
  if (slotIdx === 0) return t('playoff.captain_slot')
  if (slotIdx === 1) return t('playoff.round1_slot')
  return t('playoff.round2_slot')
}

function getAutocompleteOptions(allianceNum: number, slotIdx: number): KnownTeamOption[] {
  const key = slotKey(allianceNum, slotIdx)
  const query = (draftInputs.value[key] ?? '').trim().toLowerCase()
  const filtered = query
    ? knownTeams.value.filter(
        (opt) =>
          String(opt.teamNumber).includes(query) || opt.name.toLowerCase().includes(query)
      )
    : knownTeams.value
  return filtered.slice(0, 8)
}

function onFocusSlot(alliance: PlayoffAlliance, slotIdx: number): void {
  clearBlurTimer()
  const key = slotKey(alliance.number, slotIdx)
  const current = alliance.teams[slotIdx]
  draftInputs.value[key] = typeof current === 'number' && current > 0 ? String(current) : ''
  activeSlotKey.value = key
}

function onInputSlot(allianceNum: number, slotIdx: number, event: Event): void {
  const target = event.target as HTMLInputElement
  const raw = target.value
  const key = slotKey(allianceNum, slotIdx)
  // Why: Buffer edits locally and commit only on Enter/change/blur so typing multi-digit
  // team numbers (e.g. 2 -> 27 -> 27570) does not churn localStorage or prune overrides mid-edit.
  draftInputs.value[key] = raw
  activeSlotKey.value = key
}

function commitDraftSlot(alliance: PlayoffAlliance, slotIdx: number): void {
  const key = slotKey(alliance.number, slotIdx)
  const current = alliance.teams[slotIdx] ?? null
  const raw = draftInputs.value[key]
  if (raw === undefined) return
  const trimmed = raw.trim()
  let nextVal: number | null
  if (!trimmed) {
    nextVal = null
  } else {
    const parsed = Number(trimmed)
    if (Number.isInteger(parsed) && parsed > 0) {
      nextVal = parsed
    } else {
      draftInputs.value[key] = current !== null ? String(current) : ''
      return
    }
  }
  draftInputs.value[key] = nextVal !== null ? String(nextVal) : ''
  if (nextVal !== current) {
    emit('setTeam', alliance.number, slotIdx, nextVal)
  }
}

function onBlurSlot(alliance: PlayoffAlliance, slotIdx: number): void {
  const key = slotKey(alliance.number, slotIdx)
  commitDraftSlot(alliance, slotIdx)
  clearBlurTimer()
  blurTimer = setTimeout(() => {
    blurTimer = null
    if (activeSlotKey.value === key) {
      activeSlotKey.value = null
    }
  }, 120)
}

async function selectAutocompleteTeam(allianceNum: number, slotIdx: number, teamNumber: number): Promise<void> {
  const sKey = slotKey(allianceNum, slotIdx)
  const optKey = `${sKey}-${teamNumber}`

  const commitSelection = () => {
    draftInputs.value[sKey] = String(teamNumber)
    emit('setTeam', allianceNum, slotIdx, teamNumber)
    activeSlotKey.value = null
  }

  if (!canUseViewTransition()) {
    commitSelection()
    return
  }

  flyingTargetSlot.value = null
  flyingSourceKey.value = optKey
  await nextTick()

  const oldEl = optionBtnEls.get(optKey)
  const oldRect = oldEl ? oldEl.getBoundingClientRect() : null
  if (!oldRect || oldRect.width === 0) {
    flyingSourceKey.value = null
    commitSelection()
    return
  }

  await runLocalViewTransition({
    type: 'liquid-merge',
    update: () => {
      flyingSourceKey.value = null
      flyingTargetSlot.value = sKey
      commitSelection()
    },
    onReady: () => {
      const newEl = slotInputEls.get(sKey)
      const newRect = newEl ? newEl.getBoundingClientRect() : null
      if (newRect && newRect.width > 0) {
        const ballSize = Math.max(16, Math.min(26, Math.round(Math.min(oldRect.height, newRect.height) * 0.78)))
        const midCx = (oldRect.left + oldRect.width * 0.5 + newRect.left + newRect.width * 0.5) * 0.5
        const midCy = (oldRect.top + oldRect.height * 0.5 + newRect.top + newRect.height * 0.5) * 0.5
        const ballRect = {
          left: Math.round((midCx - ballSize * 0.5) * 100) / 100,
          top: Math.round((midCy - ballSize * 0.5) * 100) / 100,
          width: ballSize,
          height: ballSize
        } as DOMRect
        animateVtPseudo(
          '::view-transition-group(alliance-pick-flight)',
          [
            { offset: 0, ...rectFrame(oldRect, { borderRadius: '8px' }) },
            { offset: 0.45, ...rectFrame(ballRect, { borderRadius: '999px' }) },
            { offset: 1, ...rectFrame(newRect, { borderRadius: '8px' }) }
          ],
          { duration: 380, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
        )
        animateVtPseudo(
          '::view-transition-new(alliance-pick-flight)',
          [
            { opacity: 0, transform: 'scale(0.96)' },
            { offset: 0.7, opacity: 1, transform: 'scale(1.04)' },
            { opacity: 1, transform: 'scale(1)' }
          ],
          { duration: 380, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
        )
        animateVtPseudo(
          '::view-transition-old(alliance-pick-flight)',
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
        )
      }
    },
    onFinish: () => {
      flyingSourceKey.value = null
      flyingTargetSlot.value = null
    }
  })
}

function isStarterSlot(alliance: PlayoffAlliance, slotIdx: number): boolean {
  const starters = alliance.starterIndices ?? [0, 1]
  return starters[0] === slotIdx || starters[1] === slotIdx
}

function toggleStarterSlot(alliance: PlayoffAlliance, slotIdx: number): void {
  if (props.allianceSize !== 3) return
  const current = alliance.starterIndices ?? [0, 1]
  if (current[0] === slotIdx || current[1] === slotIdx) {
    const otherStarter = current[0] === slotIdx ? current[1] : current[0]
    const benchIdx = [0, 1, 2].find((i) => i !== current[0] && i !== current[1]) ?? 2
    const nextPair: [number, number] =
      otherStarter < benchIdx ? [otherStarter, benchIdx] : [benchIdx, otherStarter]
    emit('setStarters', alliance.number, nextPair)
  } else {
    const kept = current[0]
    const nextPair: [number, number] = kept < slotIdx ? [kept, slotIdx] : [slotIdx, kept]
    emit('setStarters', alliance.number, nextPair)
  }
}

interface AteSegmentTransforms {
  auto: string
  tele: string
  end: string
}

function getAteSegmentTransforms(strength: AllianceStrength | undefined): AteSegmentTransforms {
  if (!strength) {
    return {
      auto: 'translateX(0%) scaleX(0)',
      tele: 'translateX(0%) scaleX(0)',
      end: 'translateX(0%) scaleX(0)'
    }
  }
  const total = strength.autoMean + strength.teleopMean + strength.endgameMean
  if (total <= 0) {
    return {
      auto: 'translateX(0%) scaleX(0)',
      tele: 'translateX(0%) scaleX(0)',
      end: 'translateX(0%) scaleX(0)'
    }
  }
  const autoPct = Math.min(100, Math.max(0, Math.round((strength.autoMean / total) * 100)))
  const telePct = Math.min(100 - autoPct, Math.max(0, Math.round((strength.teleopMean / total) * 100)))
  const endPct = Math.max(0, 100 - autoPct - telePct)
  const autoScale = Number((autoPct / 100).toFixed(4))
  const teleScale = Number((telePct / 100).toFixed(4))
  const endScale = Number((endPct / 100).toFixed(4))
  return {
    auto: `translateX(0%) scaleX(${autoScale})`,
    tele: `translateX(${autoPct}%) scaleX(${teleScale})`,
    end: `translateX(${autoPct + telePct}%) scaleX(${endScale})`
  }
}

const ateTransformsByAlliance = computed<Map<number, AteSegmentTransforms>>(() => {
  const map = new Map<number, AteSegmentTransforms>()
  for (const alliance of props.alliances) {
    map.set(alliance.number, getAteSegmentTransforms(strengthByAlliance.value.get(alliance.number)))
  }
  return map
})
</script>

<template>
  <div class="po-editor" data-testid="playoff-alliance-editor">
    <div class="po-editor-header">
      <h2 class="po-section-title">
        <span class="material-icons" aria-hidden="true">edit_note</span>
        <span>{{ t('playoff.editor_title') }}</span>
      </h2>
      <p class="po-hint-text">{{ t('playoff.editor_manual_only_hint') }}</p>
    </div>

    <div
      v-if="duplicateTeams.length > 0"
      class="po-alert-banner po-alert-error"
      role="alert"
      data-testid="duplicate-team-warning"
    >
      <span class="material-icons" aria-hidden="true">error</span>
      <span>{{ t('playoff.duplicate_warning', { teams: duplicateTeams.map((n) => `#${n}`).join(', ') }) }}</span>
    </div>

    <div
      v-if="bannedTeams.length > 0"
      class="po-alert-banner po-alert-warning"
      role="status"
      data-testid="banned-team-warning"
    >
      <span class="material-icons" aria-hidden="true">block</span>
      <span>{{ t('playoff.banned_warning', { teams: bannedTeams.map((n) => `#${n}`).join(', ') }) }}</span>
    </div>

    <div class="po-alliance-list">
      <section
        v-for="alliance in alliances"
        :key="alliance.number"
        class="po-alliance-card"
        :class="{ 'is-highlighted': highlightedAlliance === alliance.number }"
        :data-testid="`alliance-card-${alliance.number}`"
      >
        <div class="po-alliance-card-head">
          <button
            type="button"
            class="po-alliance-badge-btn"
            :class="{ 'is-highlighted': highlightedAlliance === alliance.number }"
            :data-testid="`alliance-highlight-btn-${alliance.number}`"
            @click="emit('toggleHighlight', alliance.number)"
          >
            {{ t('playoff.alliance_label', { num: alliance.number }) }}
          </button>

          <div class="po-alliance-metrics">
            <span class="po-exp-pill">
              {{ t('playoff.expected_pts', { pts: strengthByAlliance.get(alliance.number)?.meanScore ?? 0 }) }}
            </span>
            <span
              class="po-swarm-pill"
              :class="{ 'is-met': strengthByAlliance.get(alliance.number)?.hasSwarmRp }"
            >
              {{
                strengthByAlliance.get(alliance.number)?.hasSwarmRp
                  ? t('playoff.swarm_rp_yes')
                  : t('playoff.swarm_rp_no', { pts: strengthByAlliance.get(alliance.number)?.mobilityRpPts ?? 0 })
              }}
            </span>
          </div>
        </div>

        <div
          class="po-ate-bar"
          :title="`A: ${strengthByAlliance.get(alliance.number)?.autoMean ?? 0} / T: ${strengthByAlliance.get(alliance.number)?.teleopMean ?? 0} / E: ${strengthByAlliance.get(alliance.number)?.endgameMean ?? 0}`"
        >
          <div
            class="po-ate-auto"
            :style="{ transform: ateTransformsByAlliance.get(alliance.number)?.auto ?? 'translateX(0%) scaleX(0)' }"
          />
          <div
            class="po-ate-tele"
            :style="{ transform: ateTransformsByAlliance.get(alliance.number)?.tele ?? 'translateX(0%) scaleX(0)' }"
          />
          <div
            class="po-ate-end"
            :style="{ transform: ateTransformsByAlliance.get(alliance.number)?.end ?? 'translateX(0%) scaleX(0)' }"
          />
        </div>

        <div class="po-slots-grid">
          <div
            v-for="slotIdx in allianceSize"
            :key="slotIdx - 1"
            class="po-slot-row"
          >
            <label
              class="po-slot-label"
              :for="`po-a${alliance.number}-s${slotIdx - 1}`"
            >
              {{ getSlotLabel(slotIdx - 1) }}
            </label>

            <div class="po-slot-input-wrap">
              <input
                :id="`po-a${alliance.number}-s${slotIdx - 1}`"
                :ref="(el) => setSlotInputRef(slotKey(alliance.number, slotIdx - 1), el)"
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                autocomplete="off"
                class="po-slot-input"
                :style="{
                  viewTransitionName:
                    flyingTargetSlot === slotKey(alliance.number, slotIdx - 1)
                      ? 'alliance-pick-flight'
                      : 'none'
                }"
                :class="{
                  'is-my-team':
                    myTeamNumber !== null && alliance.teams[slotIdx - 1] === myTeamNumber,
                  'is-duplicate':
                    typeof alliance.teams[slotIdx - 1] === 'number' &&
                    duplicateSet.has(alliance.teams[slotIdx - 1] as number),
                  'is-banned':
                    typeof alliance.teams[slotIdx - 1] === 'number' &&
                    bannedSet.has(alliance.teams[slotIdx - 1] as number)
                }"
                :placeholder="t('playoff.team_placeholder')"
                :value="getSlotDisplayValue(alliance, slotIdx - 1)"
                :data-testid="`alliance-${alliance.number}-slot-${slotIdx - 1}-input`"
                @focus="onFocusSlot(alliance, slotIdx - 1)"
                @input="onInputSlot(alliance.number, slotIdx - 1, $event)"
                @change="commitDraftSlot(alliance, slotIdx - 1)"
                @keydown.enter.prevent="commitDraftSlot(alliance, slotIdx - 1); activeSlotKey = null"
                @blur="onBlurSlot(alliance, slotIdx - 1)"
              />

              <LiquidMorphPopover
                :open="
                  activeSlotKey === slotKey(alliance.number, slotIdx - 1) &&
                  knownTeams.length > 0
                "
                anchor="top-center"
                :trigger="slotInputEls.get(slotKey(alliance.number, slotIdx - 1)) ?? null"
                :seed-width="56"
                :seed-height="30"
                :seed-radius="8"
                :content-delay-ms="80"
                class="po-autocomplete-menu"
                role="listbox"
              >
                <button
                  v-for="opt in getAutocompleteOptions(alliance.number, slotIdx - 1)"
                  :key="opt.teamNumber"
                  :ref="(el) => setOptionBtnRef(`${slotKey(alliance.number, slotIdx - 1)}-${opt.teamNumber}`, el)"
                  type="button"
                  class="po-autocomplete-item"
                  :style="{
                    viewTransitionName:
                      flyingSourceKey === `${slotKey(alliance.number, slotIdx - 1)}-${opt.teamNumber}`
                        ? 'alliance-pick-flight'
                        : 'none'
                  }"
                  @mousedown.prevent="selectAutocompleteTeam(alliance.number, slotIdx - 1, opt.teamNumber)"
                >
                  <span class="po-ac-team">#{{ opt.teamNumber }}</span>
                  <span class="po-ac-meta">
                    <template v-if="opt.rank !== null">{{ t('playoff.autocomplete_rank', { rank: opt.rank }) }}</template>
                    <template v-if="opt.spNpOpr !== null"> · {{ t('playoff.autocomplete_opr', { val: opt.spNpOpr.toFixed(1) }) }}</template>
                  </span>
                </button>
                <div
                  v-if="getAutocompleteOptions(alliance.number, slotIdx - 1).length === 0"
                  class="po-hint-text"
                  style="padding: 6px 8px;"
                >
                  {{ t('playoff.autocomplete_no_match') }}
                </div>
              </LiquidMorphPopover>
            </div>

            <div class="po-slot-badges">
              <span
                v-if="myTeamNumber !== null && alliance.teams[slotIdx - 1] === myTeamNumber"
                class="po-mini-badge is-my"
              >
                {{ t('playoff.my_team_badge') }}
              </span>
              <span
                v-if="
                  typeof alliance.teams[slotIdx - 1] === 'number' &&
                  duplicateSet.has(alliance.teams[slotIdx - 1] as number)
                "
                class="po-mini-badge is-dup"
              >
                !
              </span>
              <span
                v-if="
                  typeof alliance.teams[slotIdx - 1] === 'number' &&
                  bannedSet.has(alliance.teams[slotIdx - 1] as number)
                "
                class="po-mini-badge is-ban"
              >
                BAN
              </span>
              <button
                v-if="allianceSize === 3"
                type="button"
                class="po-starter-btn"
                :class="{ 'is-starter': isStarterSlot(alliance, slotIdx - 1) }"
                :title="t('playoff.starter_toggle_hint')"
                :data-testid="`alliance-${alliance.number}-starter-${slotIdx - 1}`"
                @click="toggleStarterSlot(alliance, slotIdx - 1)"
              >
                {{
                  isStarterSlot(alliance, slotIdx - 1)
                    ? t('playoff.starter_badge')
                    : t('playoff.bench_badge')
                }}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
