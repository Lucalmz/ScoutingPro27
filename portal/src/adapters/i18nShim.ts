import type { PortalLocale } from '@/types/portal';

const ZH_MESSAGES: Record<string, string> = {
  'pit_scout.brag_tiers.realistic': '真实守信',
  'pit_scout.brag_tiers.optimistic': '略偏乐观',
  'pit_scout.brag_tiers.overclaimed': '夸大其词',
  'pit_scout.brag_tiers.mythical': '吹破牛皮',
  'pit_scout.brag_pending_matches': '待实测',
  'pit_scout.brag_pending_claims': '自述待补充',
  'pit_scout.brag_label_format': '{ratio}x {tier}',
  'pit_scout.flower_verified': '花朵已证实',
  'pit_scout.flower_pending_verify': '花朵待验证',
  'pit_scout.park_verified': '停泊已证实',
  'pit_scout.park_pending': '停泊不稳定',
};

const EN_MESSAGES: Record<string, string> = {
  'pit_scout.brag_tiers.realistic': 'Realistic',
  'pit_scout.brag_tiers.optimistic': 'Optimistic',
  'pit_scout.brag_tiers.overclaimed': 'Overclaimed',
  'pit_scout.brag_tiers.mythical': 'Mythical',
  'pit_scout.brag_pending_matches': 'Pending Matches',
  'pit_scout.brag_pending_claims': 'Claims Incomplete',
  'pit_scout.brag_label_format': '{ratio}x {tier}',
  'pit_scout.flower_verified': 'Flower Verified',
  'pit_scout.flower_pending_verify': 'Flower Pending',
  'pit_scout.park_verified': 'Park Verified',
  'pit_scout.park_pending': 'Park Unstable',
};

const localeState: { value: PortalLocale } = { value: 'zh' };

export function setShimLocale(next: PortalLocale): void {
  localeState.value = next;
}

export const i18n = {
  global: {
    locale: localeState,
    t(key: string, params?: Record<string, unknown>): string {
      const dict = localeState.value === 'zh' ? ZH_MESSAGES : EN_MESSAGES;
      let text = dict[key] ?? EN_MESSAGES[key] ?? key;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, String(v));
        }
      }
      return text;
    },
  },
};
