/**
 * Pure erasable TypeScript helpers for ScoutingPro27 Tutorial Center (`#/docs`) routing.
 *
 * Why no `@/` aliases or DOM globals:
 * - Node 24 executes `node --test tests/*.test.mjs` directly against this module
 *   without Vite bundling or transpilation.
 */

import type { VisitorPlatform } from './platformDetection.ts';

export type TutorialDeviceId =
  | 'windows'
  | 'macos'
  | 'android-foss'
  | 'android-full'
  | 'ios-harmony';

export type TutorialTopicId =
  | 'onboarding'
  | 'match-scouting'
  | 'pit-scout'
  | 'pit-hub'
  | 'strategy-ai'
  | 'troubleshooting';

export const TUTORIAL_DEVICE_IDS: readonly TutorialDeviceId[] = [
  'windows',
  'macos',
  'android-foss',
  'android-full',
  'ios-harmony',
] as const;

export const TUTORIAL_TOPIC_IDS: readonly TutorialTopicId[] = [
  'onboarding',
  'match-scouting',
  'pit-scout',
  'pit-hub',
  'strategy-ai',
  'troubleshooting',
] as const;

const VALID_DEVICE_SET = new Set<string>(TUTORIAL_DEVICE_IDS);
const VALID_TOPIC_SET = new Set<string>(TUTORIAL_TOPIC_IDS);

export function resolveDefaultTutorialDevice(platform: VisitorPlatform): TutorialDeviceId {
  switch (platform) {
    case 'windows':
      return 'windows';
    case 'mac-arm64':
    case 'mac-intel':
    case 'mac-unknown':
      return 'macos';
    case 'android-foss':
      return 'android-foss';
    case 'android-full':
      return 'android-full';
    case 'harmony-next':
    case 'ios':
      return 'ios-harmony';
    case 'other':
    default:
      return 'windows';
  }
}

export function parseDocsQuery(queryString: string): {
  readonly device: TutorialDeviceId | null;
  readonly topic: TutorialTopicId | null;
} {
  const cleaned = queryString.startsWith('?') ? queryString.slice(1) : queryString;
  const params = new URLSearchParams(cleaned);
  const rawDevice = (params.get('device') ?? '').trim().toLowerCase();
  const rawTopic = (params.get('topic') ?? '').trim().toLowerCase();
  return {
    device: VALID_DEVICE_SET.has(rawDevice) ? (rawDevice as TutorialDeviceId) : null,
    topic: VALID_TOPIC_SET.has(rawTopic) ? (rawTopic as TutorialTopicId) : null,
  };
}

export function buildDocsHash(
  device?: TutorialDeviceId | null,
  topic?: TutorialTopicId | null,
): string {
  const params = new URLSearchParams();
  if (device && VALID_DEVICE_SET.has(device)) {
    params.set('device', device);
  }
  if (topic && VALID_TOPIC_SET.has(topic) && topic !== 'onboarding') {
    params.set('topic', topic);
  }
  const qs = params.toString();
  return qs ? `#/docs?${qs}` : '#/docs';
}
