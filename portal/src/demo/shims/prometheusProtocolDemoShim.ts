export interface SyncIdentityInfo {
  userId?: string;
  username?: string;
  token?: string;
}

export interface PartialSyncHostAdapters {
  [key: string]: unknown;
}

export interface SyncNamespaceConfig {
  namespace: string;
  storageKeys: {
    authUser: string;
    [key: string]: string;
  };
}

export interface WebRtcCustomHandlerContext {
  isHostMode: () => boolean;
  currentInviteCode: () => string;
  getCurrentEventId?: () => string | null;
  sendMessage: (msg: unknown, targetId?: string) => void | Promise<void>;
  [key: string]: unknown;
}

export interface WebRtcCustomMessageHandler {
  id?: string;
  canHandle: (type: string | undefined) => boolean;
  handle: (ctx: WebRtcCustomHandlerContext, msg: any, senderId?: string) => Promise<boolean> | boolean;
  clearState?: () => void;
}

export function configureSyncHostAdapters(_adapters: PartialSyncHostAdapters): void {
  // No-op in Demo mode
}

export function configureSyncNamespace(_config: SyncNamespaceConfig): void {
  // No-op in Demo mode
}

export function createSyncNamespaceConfig(namespace: string): SyncNamespaceConfig {
  return {
    namespace,
    storageKeys: {
      authUser: 'scoutingpro-user',
    },
  };
}
