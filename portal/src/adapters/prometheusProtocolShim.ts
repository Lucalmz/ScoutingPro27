export type ConnectionStatus =
  | 'offline'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'unstable'
  | 'degraded'
  | 'long_offline';

export type TransportType = 'ipv6_p2p' | 'lan_p2p' | 'nat_p2p' | 'relay' | 'unknown';

export interface ConnectionTransportInfo {
  type: TransportType;
  label?: string;
  isVirtualTunnel?: boolean;
  localCandidateType: string;
  remoteCandidateType: string;
  localAddress: string;
  remoteAddress: string;
  protocol: string;
  rttMs: number | null;
  securityFingerprint?: string;
  selectedCandidatePair?: string;
}

export interface CustomTurnConfig {
  urls: string[];
  username: string;
  credential?: string;
}

export interface SyncRoomMetadata {
  id: string;
  name: string;
  inviteCode: string;
  hostId: string;
  customTurnConfig?: CustomTurnConfig | null;
  hasCustomTurn?: boolean;
}

export interface SyncRecordPayload {
  id: string;
  eventId?: string;
  scoutId?: string;
}

export const ALLOWED_SIGNAL_TYPES = [
  'offer',
  'answer',
  'candidate',
  'host_hello',
  'client_hello',
  'host_probe',
  'host_heartbeat',
  'host_takeover',
  'HOST_LEAVING',
  'key_exchange',
  'sas_challenge',
  'sas_verified',
  'sas_rejected',
  'sas_retry',
  'host_discovery',
  'epoch_witness',
  'epoch_superseded',
] as const;

export type SignalingMessageType = (typeof ALLOWED_SIGNAL_TYPES)[number] | 'epoch_beacon';

export interface SignedSignalEnvelope {
  type?: SignalingMessageType;
  sender: string;
  target?: string;
  timestamp?: number;
  nonce?: string;
  signature?: string;
  [key: string]: unknown;
}

export interface EpochBeaconPayload {
  type: 'epoch_beacon';
  inviteCode: string;
  hostEpoch: number;
  hostSessionId: string;
  hostDeviceId: string;
  hostUserId: string;
  authoritativeEventId: string;
  eventName: string;
  extra?: Record<string, unknown>;
  publishedAt: number;
  sender: string;
  signature?: string;
}

export interface WebRtcCrdtSyncMsg {
  type: 'CRDT_SYNC_MSG';
  eventId: string;
  fromClientId: string;
  toClientId?: string;
  requestId?: string | null;
  message: number;
  body: unknown;
  authCode?: string;
}

export interface WebRtcCrdtSyncChunk {
  type: 'CRDT_SYNC_CHUNK';
  eventId: string;
  transferId: string;
  chunkIndex: number;
  totalChunks: number;
  chunkData: string;
  authCode?: string;
}

export interface WebRtcClockSyncReq {
  type: 'CLOCK_SYNC_REQ';
  reqId: string;
  clientMonoM1: number;
  authCode?: string;
}

export interface WebRtcClockSyncRes {
  type: 'CLOCK_SYNC_RES';
  reqId: string;
  clientMonoM1: number;
  hostNow: number;
  hostEpoch: number;
  authCode?: string;
}

export interface WebRtcForceClockResync {
  type: 'FORCE_CLOCK_RESYNC';
  reason?: string;
  hostNow?: number;
  hostEpoch?: number;
  authCode?: string;
}

export interface WebRtcPing {
  type: 'PING';
  timestamp: number;
  authCode?: string;
}

export interface WebRtcPong {
  type: 'PONG';
  timestamp: number;
  authCode?: string;
}

export interface WebRtcEventMetadata<TMeta extends SyncRoomMetadata = SyncRoomMetadata> {
  type: 'EVENT_METADATA';
  event: TMeta;
  authCode?: string;
  hostSessionId?: string;
}

export interface WebRtcIdentityMigration {
  type: 'IDENTITY_MIGRATION';
  eventId: string;
  oldScoutId: string;
  newScoutId: string;
  newScoutName: string;
  authCode?: string;
}

export interface WebRtcAckMigration {
  type: 'ACK_MIGRATION';
  eventId: string;
  newScoutId: string;
  authCode?: string;
}

export interface WebRtcSessionConflict {
  type: 'SESSION_CONFLICT';
  conflictingUsername: string;
  conflictingUserId: string;
  conflictType?: 'SAME_USER' | 'DUPLICATE_NAME';
  suggestedName?: string;
  rejected?: boolean;
  authCode?: string;
}

export interface WebRtcTakeoverRequest {
  type: 'TAKEOVER_REQUEST';
  username: string;
  userId?: string;
  authCode?: string;
}

export interface WebRtcTakeoverPrompt {
  type: 'TAKEOVER_PROMPT';
  requesterUsername: string;
  timeoutSeconds: number;
  authCode?: string;
}

export interface WebRtcTakeoverDecision {
  type: 'TAKEOVER_DECISION';
  username: string;
  permit: boolean;
  authCode?: string;
}

export interface WebRtcSessionKicked {
  type: 'SESSION_KICKED';
  reason: string;
  authCode?: string;
}

export interface WebRtcTakeoverSuccess {
  type: 'TAKEOVER_SUCCESS';
  authCode?: string;
  message?: string;
}

export interface WebRtcMergeAccountRequest {
  type: 'MERGE_ACCOUNT_REQUEST';
  requestId: string;
  targetUsername: string;
  targetPassword: string;
  sourceUserId: string;
  sourceUsername: string;
  authCode?: string;
}

export interface WebRtcMergeAccountResponse {
  type: 'MERGE_ACCOUNT_RESPONSE';
  requestId: string;
  success: boolean;
  newId?: string;
  newUsername?: string;
  token?: string;
  error?: string;
  authCode?: string;
}

export interface WebRtcDirectMessage {
  type: 'DIRECT_MESSAGE';
  id?: string;
  messageId?: string;
  targetId: string;
  targetName?: string;
  senderId?: string;
  senderName?: string;
  title: string;
  body: string;
  authCode?: string;
}

export type SyncDirectMessage = WebRtcDirectMessage;

export interface SyncRequestSyncMessage {
  type: 'REQUEST_SYNC';
  lastSyncTime: string;
  sinceVersion?: number;
  authCode?: string;
  senderUserId?: string;
  senderUserName?: string;
  token?: string;
  hostSessionId?: string;
}

export interface SyncDataMessage<TRecord extends SyncRecordPayload = SyncRecordPayload> {
  type: 'SYNC_DATA';
  records: TRecord[];
  authCode?: string;
  senderUserId?: string;
  senderUserName?: string;
  token?: string;
  hostSessionId?: string;
}

export interface SyncAckMessage<TRecord extends SyncRecordPayload = SyncRecordPayload> {
  type: 'ACK_SYNC';
  recordIds: string[];
  stampedRecords?: TRecord[];
  rejectedRecordIds?: string[];
  authCode?: string;
  hostSessionId?: string;
}

export type SyncControlMessage =
  | WebRtcCrdtSyncMsg
  | WebRtcCrdtSyncChunk
  | WebRtcClockSyncReq
  | WebRtcClockSyncRes
  | WebRtcForceClockResync
  | WebRtcPing
  | WebRtcPong;

export type SyncSessionControlMessage =
  | WebRtcIdentityMigration
  | WebRtcAckMigration
  | WebRtcSessionConflict
  | WebRtcTakeoverRequest
  | WebRtcTakeoverPrompt
  | WebRtcTakeoverDecision
  | WebRtcSessionKicked
  | WebRtcTakeoverSuccess
  | WebRtcMergeAccountRequest
  | WebRtcMergeAccountResponse;

export type SyncRoomMetadataMessage<TMeta extends SyncRoomMetadata = SyncRoomMetadata> =
  WebRtcEventMetadata<TMeta>;

export type SyncProtocolMessage<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
> =
  | SyncControlMessage
  | SyncSessionControlMessage
  | WebRtcDirectMessage
  | WebRtcEventMetadata<TMeta>
  | SyncRequestSyncMessage
  | SyncDataMessage<TRecord>
  | SyncAckMessage<TRecord>;

export interface SyncCustomMessage {
  type: string;
  authCode?: string;
}

export type SyncWireMessage<
  TCustom extends SyncCustomMessage = SyncCustomMessage,
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
> = SyncProtocolMessage<TMeta, TRecord> | TCustom;

export interface CrdtPullContext {
  bindings: Map<string, Set<string>>;
  knownHostKeys: Set<string>;
  [key: string]: unknown;
}
