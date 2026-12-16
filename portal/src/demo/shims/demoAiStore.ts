import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AiAssistantMode, AiContextConfig, AiThinkingMode, MatchScheduleItem } from '@sp27/types';

export const MIN_DOCK_WIDTH = 360;
export const MAX_DOCK_WIDTH = 680;
export const DEFAULT_DOCK_WIDTH = 420;

const KEY_DOCK_OPEN = 'sp27_ai_dock_open';
const KEY_DOCK_WIDTH = 'sp27_ai_dock_width';
const KEY_DOCK_EXPANDED = 'sp27_ai_dock_expanded';
const KEY_MY_TEAM_MAP = 'sp27_ai_my_team_by_event';

export function clampDockWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DOCK_WIDTH;
  return Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.round(width)));
}

export function createDefaultContextConfig(): AiContextConfig {
  return {
    enabled: true,
    sections: {
      rankings: true,
      schedule: true,
      pit: true,
      matches: true,
      tags: true,
      playoff: true,
    },
    focusTeams: [],
    focusMatch: null,
  };
}

export interface DemoAiContextHint {
  kind: 'team' | 'match' | 'playoff' | 'general';
  label: string;
  detail: string;
}

export type ConnectionCheckParams = Record<string, unknown>;
export interface ConnectionCheckResponse {
  success: boolean;
  models?: string[];
  error?: string;
}
export type PendingAutoSendRequest = Record<string, unknown>;

export const useAiStore = defineStore('ai', () => {
  const isDockOpen = ref<boolean>(
    typeof localStorage !== 'undefined' && localStorage.getItem(KEY_DOCK_OPEN) === '1',
  );
  const isDockExpanded = ref<boolean>(
    typeof localStorage !== 'undefined' && localStorage.getItem(KEY_DOCK_EXPANDED) === '1',
  );
  const dockWidth = ref<number>(
    clampDockWidth(
      Number(
        (typeof localStorage !== 'undefined' && localStorage.getItem(KEY_DOCK_WIDTH)) ||
          DEFAULT_DOCK_WIDTH,
      ),
    ),
  );
  const settingsModalOpen = ref(false);
  const threadSidebarOpen = ref(false);
  const aiMode = ref<AiAssistantMode>('ask');
  const thinkingMode = ref<AiThinkingMode>('off');
  const isAnyStreaming = computed(() => false);
  const demoContextHint = ref<DemoAiContextHint | null>(null);

  const initialMyTeamMap = (() => {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY_MY_TEAM_MAP) : null;
      return raw ? (JSON.parse(raw) as Record<string, number | null>) : {};
    } catch {
      return {};
    }
  })();
  const myTeamNumberByEvent = ref<Record<string, number | null>>(initialMyTeamMap);

  function setDockOpen(open: boolean) {
    isDockOpen.value = open;
    try {
      localStorage.setItem(KEY_DOCK_OPEN, open ? '1' : '0');
    } catch {}
  }

  function toggleDock() {
    setDockOpen(!isDockOpen.value);
  }

  function setDockExpanded(expanded: boolean) {
    isDockExpanded.value = expanded;
    try {
      localStorage.setItem(KEY_DOCK_EXPANDED, expanded ? '1' : '0');
    } catch {}
  }

  function toggleDockExpanded() {
    setDockExpanded(!isDockExpanded.value);
  }

  function setDockWidth(width: number) {
    const clamped = clampDockWidth(width);
    dockWidth.value = clamped;
    try {
      localStorage.setItem(KEY_DOCK_WIDTH, String(clamped));
    } catch {}
  }

  function resetDockWidth() {
    setDockWidth(DEFAULT_DOCK_WIDTH);
  }

  function openSettingsModal() {
    settingsModalOpen.value = true;
  }

  function closeSettingsModal() {
    settingsModalOpen.value = false;
  }

  function getMyTeamNumber(eventId: string): number | null {
    if (!eventId) return null;
    return myTeamNumberByEvent.value[eventId] ?? null;
  }

  function setMyTeamNumber(eventId: string, teamNumber: number | null) {
    if (!eventId) return;
    const next = { ...myTeamNumberByEvent.value, [eventId]: teamNumber };
    myTeamNumberByEvent.value = next;
    try {
      localStorage.setItem(KEY_MY_TEAM_MAP, JSON.stringify(next));
    } catch {}
  }

  async function openCopilotForTeam(
    _eventId: string,
    teamNumber: number,
    _customPrompt?: string,
    locale?: string,
  ) {
    const isZh = (locale || 'zh').toLowerCase().startsWith('zh');
    demoContextHint.value = {
      kind: 'team',
      label: `#${teamNumber}`,
      detail: isZh
        ? `已在桌面完整版上下文中锁定战队 #${teamNumber}（含 OPR、Cycle、Brag 指数与自定义字段）。`
        : `Would inject Team #${teamNumber} (OPR, Cycle, Brag Index & Custom Fields) in full desktop mode.`,
    };
    setDockOpen(true);
  }

  async function openCopilotForMatch(
    _eventId: string,
    match: MatchScheduleItem,
    _customPrompt?: string,
    locale?: string,
  ) {
    const isZh = (locale || 'zh').toLowerCase().startsWith('zh');
    demoContextHint.value = {
      kind: 'match',
      label: `M${match.matchNumber}`,
      detail: isZh
        ? `已在桌面完整版上下文中锁定场次 #${match.matchNumber}（Red ${match.red1}/${match.red2} vs Blue ${match.blue1}/${match.blue2}）。`
        : `Would inject Match #${match.matchNumber} (Red ${match.red1}/${match.red2} vs Blue ${match.blue1}/${match.blue2}) in full desktop mode.`,
    };
    setDockOpen(true);
  }

  async function openCopilotForPlayoff(
    _eventId: string,
    prompt?: string,
    _opts?: Record<string, unknown>,
  ) {
    demoContextHint.value = {
      kind: 'playoff',
      label: 'Playoff MC',
      detail: prompt
        ? prompt.slice(0, 140)
        : 'Playoff Monte Carlo bracket probabilities & Swing Match context ready for desktop AI.',
    };
    setDockOpen(true);
  }

  async function fetchProfiles() {
    return [];
  }

  async function flushPendingSaves(_eventId?: string, _keepalive?: boolean) {
    return;
  }

  function clearEventThreadDetails(_eventId: string) {
    // No-op in Demo mode
  }

  function resetUserSession() {
    demoContextHint.value = null;
    settingsModalOpen.value = false;
  }

  return {
    isDockOpen,
    isDockExpanded,
    dockWidth,
    settingsModalOpen,
    threadSidebarOpen,
    aiMode,
    thinkingMode,
    isAnyStreaming,
    demoContextHint,
    setDockOpen,
    toggleDock,
    setDockExpanded,
    toggleDockExpanded,
    setDockWidth,
    resetDockWidth,
    openSettingsModal,
    closeSettingsModal,
    getMyTeamNumber,
    setMyTeamNumber,
    openCopilotForTeam,
    openCopilotForMatch,
    openCopilotForPlayoff,
    fetchProfiles,
    flushPendingSaves,
    clearEventThreadDetails,
    resetUserSession,
  };
});
