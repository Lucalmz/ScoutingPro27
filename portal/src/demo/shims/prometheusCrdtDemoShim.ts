import {
  MAX_CLOCK_SKEW_MS,
  getCrdtDeviceId,
  scanMergeableContent,
  setCrdtDeviceId,
  type HlcScanResult,
} from '@/adapters/prometheusCrdtShim';
import { createMergeableStore, type MergeableStore } from '@/adapters/tinybaseShim';

export {
  MAX_CLOCK_SKEW_MS,
  getCrdtDeviceId,
  scanMergeableContent,
  setCrdtDeviceId,
  type HlcScanResult,
};

export interface CreateEventCrdtOptions {
  deviceId?: string;
  [key: string]: unknown;
}

export interface EventCrdtHandle {
  eventId: string;
  store: MergeableStore;
  clock: {
    now: () => number;
    isCalibrated: () => boolean;
    offsetMs: () => number;
  };
  flushNow: () => Promise<void>;
  persistence: {
    applyMergeableSnapshot: (snapshot: unknown, replace?: boolean) => void;
  };
}

const DEMO_CRDT_GLOBAL_KEY = '__sp27_demo_crdt_handles__';
const demoCrdtHandles: Map<string, EventCrdtHandle> = (() => {
  const g = globalThis as Record<string, unknown>;
  if (!(g[DEMO_CRDT_GLOBAL_KEY] instanceof Map)) {
    g[DEMO_CRDT_GLOBAL_KEY] = new Map<string, EventCrdtHandle>();
  }
  return g[DEMO_CRDT_GLOBAL_KEY] as Map<string, EventCrdtHandle>;
})();

function createDemoHandle(eventId: string): EventCrdtHandle {
  const store = createMergeableStore();
  return {
    eventId,
    store,
    clock: {
      now: () => Date.now(),
      isCalibrated: () => true,
      offsetMs: () => 0,
    },
    flushNow: async () => {},
    persistence: {
      applyMergeableSnapshot: (snapshot: unknown) => {
        store.applyMergeableChanges(snapshot);
      },
    },
  };
}

export function getExistingEventCrdt(eventId: string): EventCrdtHandle | undefined {
  const cleanId = (eventId || '').trim();
  if (!cleanId) return undefined;
  return demoCrdtHandles.get(cleanId);
}

export function getOrCreateEventCrdt(
  eventId: string,
  _options?: CreateEventCrdtOptions,
): EventCrdtHandle {
  const cleanId = (eventId || '').trim() || 'demo-event';
  let handle = demoCrdtHandles.get(cleanId);
  if (!handle) {
    handle = createDemoHandle(cleanId);
    demoCrdtHandles.set(cleanId, handle);
  }
  return handle;
}

export function disposeEventCrdt(_eventId: string): void {
  // Keep in-memory Demo CRDT handle alive across TeamDetailView / Dashboard transitions
}

export function migrateEventCrdtId(oldId: string, newId: string): void {
  const cleanOld = (oldId || '').trim();
  const cleanNew = (newId || '').trim();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;
  const existing = demoCrdtHandles.get(cleanOld);
  if (existing) {
    existing.eventId = cleanNew;
    demoCrdtHandles.set(cleanNew, existing);
    demoCrdtHandles.delete(cleanOld);
  }
}

export function isCrdtTransportActive(_eventId: string): boolean {
  return false;
}

export function extractMaxHlcPtFromSnapshot(_snapshot: unknown): number {
  return Date.now();
}

export function resetAllDemoCrdtStores(): void {
  demoCrdtHandles.clear();
}
