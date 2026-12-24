import type { ConnectionTransportInfo, CustomTurnConfig } from '@/adapters/prometheusProtocolShim';

export interface EventEpochWitnessRecord {
  inviteCode: string;
  authoritativeEventId: string;
  eventName: string;
  hostUserId: string;
  hostKeyFingerprint?: string;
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
  expectedHostKeyFingerprint?: string;
}): Promise<{
  found: boolean;
  hasLiveHost: boolean;
  signalingReachable: boolean;
  beaconOnly: boolean;
  hostSignatureVerified: boolean;
  hostKeyFingerprint?: string;
  hostKeyMatchesPin: boolean | null;
  authoritativeEventId: string;
  eventName: string;
  hostUserId: string;
  extra?: Record<string, unknown>;
  highestSeenEpoch: number;
  activeHostSessionId: string;
  activeHostDeviceId: string;
  witnessMaxHlcPts: number[];
}> {
  return {
    found: false,
    hasLiveHost: false,
    signalingReachable: false,
    beaconOnly: false,
    hostSignatureVerified: false,
    hostKeyMatchesPin: null,
    authoritativeEventId: '',
    eventName: '',
    hostUserId: '',
    highestSeenEpoch: 0,
    activeHostSessionId: '',
    activeHostDeviceId: '',
    witnessMaxHlcPts: [],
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

export function migrateEpochWitnessCode(
  _oldInviteCode: string,
  _newInviteCode: string,
): EventEpochWitnessRecord | null {
  // No-op in Demo mode (no persisted witness records in browser sandbox)
  return null;
}

export function isPlaceholderEventId(id: string): boolean {
  const trimmed = (id || '').trim();
  // Why: Live Demo intentionally seeds 'evt-biobuzz-2026-cnshq' while demoWebRtcBridge keeps
  // connStore status at 'waiting'; exempting the seed ID prevents EventView from showing the
  // unverified-stub-banner across the interactive sandbox.
  if (trimmed === 'evt-biobuzz-2026-cnshq') {
    return false;
  }
  return /^(evt-|ext_)/i.test(trimmed);
}

export function isPlaceholderHostUserId(hostUserId?: string | null): boolean {
  if (!hostUserId || !hostUserId.trim()) return true;
  const lower = hostUserId.trim().toLowerCase();
  return lower === 'external_host' || lower === 'remote-host' || lower === 'unknown';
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
