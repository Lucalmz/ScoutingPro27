import type { ConnectionTransportInfo, CustomTurnConfig } from '@/adapters/prometheusProtocolShim';

export interface EventEpochWitnessRecord {
  inviteCode: string;
  authoritativeEventId: string;
  eventName: string;
  hostUserId: string;
  extra?: Record<string, unknown>;
  highestSeenEpoch: number;
  activeHostSessionId: string;
  activeHostDeviceId: string;
  updatedAt: number;
}

export interface WebRtcCallbacks {
  [key: string]: unknown;
}

export interface WebRtcService<_TMeta = unknown, _TRec = unknown, _TMsg = unknown> {
  isHostMode: () => boolean;
  getHostEpoch: () => number;
  getDataChannel: () => RTCDataChannel | null;
  getScoutTransportInfo: (peerId: string) => ConnectionTransportInfo | null;
  disconnect: () => void;
  reconnectNow: () => Promise<boolean>;
  takeoverHost: () => Promise<void>;
  requestTakeover: (username: string, userId: string) => void;
  sendTakeoverDecision: (username: string, permit: boolean) => void;
  pushRecords: (records: _TRec[], targetId?: string) => Promise<void>;
  requestSync: (
    sinceVersion: number,
    authCode?: string,
    senderUserId?: string,
    senderUserName?: string,
    token?: string,
  ) => void;
  broadcastTagUpdate: (tag: unknown, action: 'ADD' | 'REMOVE') => void;
  confirmSas: (peerId: string) => void;
  rejectSas: (peerId: string, reason?: string) => void;
  retrySas?: (peerId: string) => Promise<void>;
  requestAccountMerge: (
    targetUsername: string,
    targetPassword: string,
    oldId: string,
    currentUsername: string,
  ) => Promise<{ success: boolean; newId?: string; newUsername?: string; token?: string; error?: string }>;
  sendIdentityMigration: (eventId: string, oldId: string, newId: string, newName: string) => void;
  sendMessage: (msg: _TMsg, targetId?: string) => void;
}

export async function probePublicConnectivity(): Promise<{ reachable: boolean; mode: string }> {
  return { reachable: false, mode: 'demo' };
}

export async function discoverRoomWitness(_params: {
  inviteCode: string;
  userId: string;
  username: string;
}): Promise<{
  authoritativeEventId: string;
  eventName: string;
  hostUserId: string;
  extra?: Record<string, unknown>;
  highestSeenEpoch: number;
  activeHostSessionId: string;
  activeHostDeviceId: string;
}> {
  return {
    authoritativeEventId: '',
    eventName: '',
    hostUserId: '',
    highestSeenEpoch: 0,
    activeHostSessionId: '',
    activeHostDeviceId: '',
  };
}

export function setCustomTurnConfig(_cfg: CustomTurnConfig | null): void {
  // No-op in Demo mode
}

export function getEpochWitnessRecord(_inviteCode: string): EventEpochWitnessRecord | null {
  return null;
}

export function saveEpochWitnessRecord(_record: EventEpochWitnessRecord): void {
  // No-op in Demo mode
}

export function isPlaceholderEventId(id: string): boolean {
  return /^(evt-|ext_)/i.test((id || '').trim());
}

export function extractRoomExtraMetadata(_evt: unknown): Record<string, unknown> {
  return {};
}

export function useSyncRoomRuntime(_opts?: unknown) {
  return {
    getActiveCrdtRoomId: () => '',
    start: async () => {},
    stop: async () => {},
  };
}
