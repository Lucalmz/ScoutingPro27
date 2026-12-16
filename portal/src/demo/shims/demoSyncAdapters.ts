export const SCOUTING_NAMESPACE_CONFIG = {
  namespace: 'scoutingpro27',
  storageKeys: {
    authUser: 'scoutingpro-user',
  },
} as const;

export const SCOUTING_BLOCKED_SIGNALING_TYPES: readonly string[] = [];

export function createScoutingSyncHostAdapters() {
  return {};
}

export function installScoutingSyncRuntime(): void {
  // Zero sync kernel in Demo mode
}
