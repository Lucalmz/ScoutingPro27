<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ScoutingEvent } from '@/types';
import { useRecordStore } from '@/stores/records';
import { useCustomFieldsStore } from '@/stores/customFields';
import { downloadCSV } from '@/utils/csvExport';
import { getRecordTournamentLevel, sortRecordsChronologically } from '@/utils/tournament';
import { parseScoutRawData } from '@/utils/analytics/rankings';
import { calcMatchPredictCycleTime } from '@/utils/analytics/predictCycleTime';
import CustomFieldsManagerModal from '@/components/customFields/CustomFieldsManagerModal.vue';

const props = defineProps<{
  event: ScoutingEvent | null;
}>();

const { t, locale } = useI18n();
const isZh = computed(() => (locale?.value || '').startsWith('zh'));
const recordStore = useRecordStore();
const customFieldsStore = useCustomFieldsStore();
const showCustomFieldsModal = ref(false);

function exportRankingsCSV() {
  const activeCustomFields = props.event?.id
    ? customFieldsStore
        .getActiveFields(props.event.id, 'MATCH')
        .filter((f) => f.fieldType === 'number' || f.fieldType === 'level' || f.fieldType === 'boolean')
    : [];
  const customHeaders = activeCustomFields.map((f) =>
    f.fieldType === 'boolean'
      ? isZh.value
        ? `自定义: ${f.name} 发生率(%)`
        : `Custom: ${f.name} Rate (%)`
      : isZh.value
        ? `自定义: 场均${f.name}`
        : `Custom: Avg ${f.name}`,
  );
  const headers = isZh.value
    ? [
        '晋级分',
        '队伍',
        '场数',
        '抛锚场次',
        '场均Auto',
        '场均Teleop',
        '场均Endgame',
        '最高分',
        '平均评分',
        '趋势',
        'TeleOp停泊率(%)',
        '机动RP均分',
        '场均Nectars',
        '场均底层Bonus',
        '场均Pollens',
        '场均Garden',
        '拆台率(%)',
        'G410犯规率(%)',
        'Predict Cycle Time (s)',
        '合格采样本场数',
        '估算最大Cycle',
        ...customHeaders,
      ]
    : [
        'Adv. Pts',
        'Team',
        'Matches',
        'Breakdown Count',
        'Avg Auto',
        'Avg Teleop',
        'Avg Endgame',
        'Max Score',
        'Avg Rating',
        'Trend',
        'TeleOp Park (%)',
        'Avg Mobility RP Pts',
        'Avg Nectars',
        'Avg Bottom Bonus',
        'Avg Pollens',
        'Avg Garden',
        'Descore (%)',
        'G410 Foul (%)',
        'Predict Cycle Time (s)',
        'Predict Cycle Matches',
        'Est. Max Cycles',
        ...customHeaders,
      ];

  const rows = recordStore.rankings.map((r) => {
    const teamRecs = recordStore.activeRecords.filter(
      (rec) => (!props.event?.id || rec.eventId === props.event.id) && rec.teamNumber === r.teamNumber && !rec.isBroken,
    );
    const customCells = activeCustomFields.map((f) => {
      if (teamRecs.length === 0) return '-';
      if (f.fieldType === 'boolean') {
        let count = 0;
        let total = 0;
        for (const rec of teamRecs) {
          try {
            const raw = typeof rec.rawData === 'string' ? JSON.parse(rec.rawData) : rec.rawData || {};
            const val = (rec as any).customFields?.[f.fieldKey] ?? raw.customFields?.[f.fieldKey];
            if (val !== undefined && val !== null) {
              total++;
              if (val === true || val === 'true' || val === 1) count++;
            }
          } catch {}
        }
        return total > 0 ? ((count / total) * 100).toFixed(1) + '%' : '-';
      }
      let sum = 0;
      let count = 0;
      for (const rec of teamRecs) {
        try {
          const raw = typeof rec.rawData === 'string' ? JSON.parse(rec.rawData) : rec.rawData || {};
          const val = (rec as any).customFields?.[f.fieldKey] ?? raw.customFields?.[f.fieldKey];
          if (val !== undefined && val !== null && val !== '') {
            const num = Number(val);
            if (!isNaN(num)) {
              sum += num;
              count++;
            }
          }
        } catch {}
      }
      return count > 0 ? (sum / count).toFixed(1) : '-';
    });

    return [
      r.advancementPoints ?? 0,
      r.teamNumber,
      r.matchCount,
      r.brokenCount,
      r.avgAutoScore,
      r.avgTeleopScore,
      r.avgEndgameScore,
      r.maxScore,
      r.avgRating,
      r.trend,
      Math.round((r.teleopParkRate ?? 0) * 1000) / 10,
      r.avgMobilityRpPts ?? 0,
      r.avgFlowerNectars ?? 0,
      r.avgFlowerBottomBonus ?? 0,
      r.avgFlowerPollens ?? 0,
      r.avgGardenBalls ?? 0,
      Math.round((r.descoreRate ?? 0) * 1000) / 10,
      Math.round((r.g410FoulRate ?? 0) * 1000) / 10,
      r.predictCycleTime ?? '',
      r.predictCycleMatches ?? 0,
      r.estimatedMaxCycles ?? '',
      ...customCells,
    ];
  });

  const eventName = props.event?.name ? props.event.name.replace(/[^a-z0-9]/gi, '_') : 'demo_event';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadCSV(`${eventName}_rankings_${timestamp}.csv`, headers, rows);
}

function exportRecordsCSV() {
  const activeCustomFields = props.event?.id ? customFieldsStore.getActiveFields(props.event.id, 'MATCH') : [];
  const customHeaders = activeCustomFields.map((f) =>
    f.unit
      ? isZh.value
        ? `自定义: ${f.name} (${f.unit})`
        : `Custom: ${f.name} (${f.unit})`
      : isZh.value
        ? `自定义: ${f.name}`
        : `Custom: ${f.name}`,
  );
  const headers = isZh.value
    ? [
        '赛事阶段',
        '场次',
        '队伍',
        '联盟',
        '记录员',
        '抛锚',
        'Auto分',
        'Teleop分',
        'Endgame分',
        '总分',
        'TeleOp轮次',
        'Predict Cycle Time(s)',
        'Nectars',
        '占底Bonus',
        'Pollens',
        'Garden',
        '备注',
        ...customHeaders,
      ]
    : [
        'Level',
        'Match',
        'Team',
        'Alliance',
        'Scout',
        'Broken',
        'Auto Score',
        'Teleop Score',
        'Endgame Score',
        'Total Score',
        'TeleOp Cycles',
        'Predict Cycle Time (s)',
        'Nectars',
        'Bottom Bonus',
        'Pollens',
        'Garden',
        'Notes',
        ...customHeaders,
      ];

  const sorted = sortRecordsChronologically(recordStore.activeRecords);
  const rows = sorted.map((r) => {
    const parsed = parseScoutRawData(r);
    const cycleTime = calcMatchPredictCycleTime(parsed.teleopCycles, parsed.teleopCycleTimestamps);
    let rawCustom: Record<string, any> = {};
    try {
      const rawObj = typeof r.rawData === 'string' ? JSON.parse(r.rawData) : r.rawData || {};
      rawCustom = (r as any).customFields ?? rawObj.customFields ?? {};
    } catch {}
    const customCells = activeCustomFields.map((f) => {
      const v = rawCustom[f.fieldKey];
      return v === undefined || v === null ? '' : String(v);
    });
    return [
      getRecordTournamentLevel(r),
      r.matchNumber,
      r.teamNumber,
      parsed.allianceColor,
      r.scoutName,
      r.isBroken ? 'YES' : 'NO',
      r.autoScore,
      r.teleopScore,
      r.endgameScore,
      r.totalScore,
      parsed.teleopCycles.length,
      cycleTime ?? '',
      parsed.flowerNectars,
      parsed.flowerBottomBonusCount,
      parsed.flowerPollens,
      parsed.gardenBalls,
      r.notes || '',
      ...customCells,
    ];
  });

  const eventName = props.event?.name ? props.event.name.replace(/[^a-z0-9]/gi, '_') : 'demo_event';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  downloadCSV(`${eventName}_records_${timestamp}.csv`, headers, rows);
}
</script>

<template>
  <div class="event-scouts-panel">
    <div class="settings-panel">
      <h2>{{ t('event.tab_scouts') }}</h2>
      <div v-if="event?.ftcEventCode" class="ftc-bound-status-card">
        <span class="material-icons status-icon">check_circle</span>
        <div class="status-content">
          <div class="status-title">
            {{ t('event.ftc_bound_title', { code: event.ftcEventCode, year: event.ftcYear || 2026 }) }}
          </div>
          <div class="status-subtitle">
            {{ t('event.ftc_bound_desc', { count: recordStore.officialMatches.length }) }}
          </div>
        </div>
      </div>
    </div>

    <div class="settings-panel">
      <h2>{{ t('custom_fields.panel_title') }}</h2>
      <div class="settings-actions">
        <button type="button" class="btn-action-green" @click="showCustomFieldsModal = true">
          <span class="material-icons">tune</span>
          <span>{{ t('custom_fields.btn_manage') }}</span>
        </button>
      </div>
    </div>

    <div class="settings-panel">
      <h2>{{ t('event.export_section') }}</h2>
      <div class="settings-actions">
        <button type="button" class="btn-action-primary" @click="exportRankingsCSV">
          <span class="material-icons">download</span>
          <span>{{ t('event.export_rankings') }}</span>
        </button>
        <button type="button" class="btn-action-muted" @click="exportRecordsCSV">
          <span class="material-icons">download</span>
          <span>{{ t('event.export_records') }}</span>
        </button>
      </div>
    </div>

    <div class="settings-panel">
      <h2>{{ isZh ? '多机同步与网络内核说明' : 'Sync Kernel & Networking Overview' }}</h2>
      <p class="demo-sync-note">
        {{
          isZh
            ? '当前在线 Demo 仅替换底层数据供体，未装载 WebRTC P2P / TinyBase CRDT 同步内核及 Custom TURN 配置。在完整桌面端中，主机可在此查看实时成员连接拓扑（LAN / IPv6 P2P / NAT 打洞 / ECDH 隧道 / RTT）、定向发送指令以及移除成员。'
            : 'This online Demo swaps in a local in-memory data provider and omits the WebRTC P2P / TinyBase CRDT sync kernel and Custom TURN settings. In the full desktop host, this panel displays live peer transports (LAN / IPv6 / NAT / ECDH), direct messaging, and member management.'
        }}
      </p>
    </div>

    <CustomFieldsManagerModal v-model:visible="showCustomFieldsModal" :event-id="event?.id || ''" />
  </div>
</template>

<style scoped>
.event-scouts-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-panel {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px;
}

.settings-panel h2 {
  margin: 0 0 14px;
  font-size: 16px;
  font-weight: 700;
  color: var(--foreground);
}

.ftc-bound-status-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
}

.status-icon {
  color: var(--primary);
  font-size: 22px;
}

.status-title {
  font-weight: 700;
  font-size: 13.5px;
  color: var(--foreground);
}

.status-subtitle {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-muted);
}

.settings-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.btn-action-primary,
.btn-action-green,
.btn-action-muted {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 16px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 220ms ease, border-color 220ms ease;
}

.btn-action-primary {
  border: none;
  background: var(--primary);
  color: var(--primary-foreground);
}

.btn-action-green {
  background: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--primary);
}

.btn-action-muted {
  background: var(--surface);
  border: 1px solid var(--border-strong);
  color: var(--foreground);
}

.btn-action-primary:hover,
.btn-action-green:hover,
.btn-action-muted:hover {
  opacity: 0.9;
}

.btn-action-primary .material-icons,
.btn-action-green .material-icons,
.btn-action-muted .material-icons {
  font-size: 18px;
}

.demo-sync-note {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-muted);
}
</style>
