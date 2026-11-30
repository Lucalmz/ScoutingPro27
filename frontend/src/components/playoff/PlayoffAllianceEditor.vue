<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import { useAiStore } from '@/stores/ai'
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

const myTeamNumber = computed<number | null>(() => {
  if (!props.eventId) return null
  return aiStore.getMyTeamNumber(props.eventId) ?? null
})

const duplicateSet = computed(() => new Set(props.duplicateTeams))
const bannedSet = computed(() => new Set(props.bannedTeams))

const knownTeams = computed<KnownTeamOption[]>(() => {
  const rankIdxMap = new Map<number, { rank: number; spNpOpr: number | null; avgRating: number | null }>()
  const sortedRankings = recordStore.rankings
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
  for (const m of recordStore.officialMatches) {
    for (const mt of m.teams || []) {
      if (mt.teamNumber > 0) allTeamNums.add(mt.teamNumber)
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
  const key = slotKey(alliance.number, slotIdx)
  const current = alliance.teams[slotIdx]
  draftInputs.value[key] = typeof current === 'number' && current > 0 ? String(current) : ''
  activeSlotKey.value = key
}

function onInputSlot(allianceNum: number, slotIdx: number, event: Event): void {
  const target = event.target as HTMLInputElement
  const raw = target.value
  const key = slotKey(allianceNum, slotIdx)
  draftInputs.value[key] = raw
  activeSlotKey.value = key

  const trimmed = raw.trim()
  if (!trimmed) {
    emit('setTeam', allianceNum, slotIdx, null)
    return
  }
  const parsed = Number(trimmed)
  if (Number.isInteger(parsed) && parsed > 0) {
    emit('setTeam', allianceNum, slotIdx, parsed)
  }
}

function onBlurSlot(alliance: PlayoffAlliance, slotIdx: number): void {
  const key = slotKey(alliance.number, slotIdx)
  const val = alliance.teams[slotIdx]
  draftInputs.value[key] = typeof val === 'number' && val > 0 ? String(val) : ''
  setTimeout(() => {
    if (activeSlotKey.value === key) {
      activeSlotKey.value = null
    }
  }, 120)
}

function selectAutocompleteTeam(allianceNum: number, slotIdx: number, teamNumber: number): void {
  const key = slotKey(allianceNum, slotIdx)
  draftInputs.value[key] = String(teamNumber)
  emit('setTeam', allianceNum, slotIdx, teamNumber)
  activeSlotKey.value = null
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

function getAtePercentages(strength: AllianceStrength | undefined): {
  autoPct: number
  telePct: number
  endPct: number
} {
  if (!strength) return { autoPct: 0, telePct: 0, endPct: 0 }
  const total = strength.autoMean + strength.teleopMean + strength.endgameMean
  if (total <= 0) return { autoPct: 0, telePct: 0, endPct: 0 }
  const autoPct = Math.round((strength.autoMean / total) * 100)
  const telePct = Math.round((strength.teleopMean / total) * 100)
  const endPct = Math.max(0, 100 - autoPct - telePct)
  return { autoPct, telePct, endPct }
}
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
            :style="{ width: `${getAtePercentages(strengthByAlliance.get(alliance.number)).autoPct}%` }"
          />
          <div
            class="po-ate-tele"
            :style="{ width: `${getAtePercentages(strengthByAlliance.get(alliance.number)).telePct}%` }"
          />
          <div
            class="po-ate-end"
            :style="{ width: `${getAtePercentages(strengthByAlliance.get(alliance.number)).endPct}%` }"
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
                type="number"
                min="1"
                step="1"
                inputmode="numeric"
                autocomplete="off"
                class="po-slot-input"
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
                @blur="onBlurSlot(alliance, slotIdx - 1)"
              />

              <div
                v-if="
                  activeSlotKey === slotKey(alliance.number, slotIdx - 1) &&
                  knownTeams.length > 0
                "
                class="po-autocomplete-menu"
                role="listbox"
              >
                <button
                  v-for="opt in getAutocompleteOptions(alliance.number, slotIdx - 1)"
                  :key="opt.teamNumber"
                  type="button"
                  class="po-autocomplete-item"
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
              </div>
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
