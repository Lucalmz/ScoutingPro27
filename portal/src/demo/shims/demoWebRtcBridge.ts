import type { Ref } from 'vue';
import type { Router } from 'vue-router';
import { useConnectionStore } from '@sp27/stores/connection';
import { usePitBoxStore } from '@sp27/stores/pitBox';
import {
  CRDT_TABLES,
  writePitBatteryToCrdt,
  writePitOpsStateToCrdt,
} from '@sp27/services/scoutingSync/crdtSchema';
import type { ScoutingEvent } from '@sp27/types';
import { getOrCreateEventCrdt } from 'prometheus-sync/crdt';
import {
  DEMO_EVENT_ID,
  createDemoSeedBatteries,
  createDemoSeedPitOpsState,
} from '../providers/demoSeedData';

export interface EventWebRtcBridgeOptions {
  eventId: Ref<string>;
  event: Ref<ScoutingEvent | null>;
  router: Router;
  t: (key: string, values?: Record<string, unknown>) => string;
}

export function useScoutingSyncBindings({ eventId }: EventWebRtcBridgeOptions) {
  const connStore = useConnectionStore();
  const pitBoxStore = usePitBoxStore();

  async function initEventCrdt(): Promise<void> {
    const eid = (eventId.value || '').trim();
    if (!eid) return;
    const handle = getOrCreateEventCrdt(eid);
    if (eid === DEMO_EVENT_ID && handle.store.getRowIds(CRDT_TABLES.PIT_BATTERIES).length === 0) {
      const nowMs = Date.now();
      handle.store.transaction(() => {
        for (const bat of createDemoSeedBatteries(nowMs)) {
          writePitBatteryToCrdt(handle.store, bat);
        }
        writePitOpsStateToCrdt(handle.store, createDemoSeedPitOpsState(nowMs));
      });
    }
    pitBoxStore.syncFromCrdt(eid);
  }

  async function disposeEventCrdtSession(): Promise<void> {
    // Keep local in-memory Demo CRDT intact across route transitions
  }

  function setupWebRTC(): void {
    connStore.setRtcService(null);
    connStore.setStatus('waiting');
  }

  function cleanupWebRTC(): void {
    connStore.setRtcService(null);
    connStore.setStatus('offline');
  }

  function handleBeforeUnload(): void {
    // No-op in Demo mode
  }

  return {
    initEventCrdt,
    disposeEventCrdtSession,
    setupWebRTC,
    cleanupWebRTC,
    handleBeforeUnload,
  };
}

export { useScoutingSyncBindings as useEventWebRtcBridge };
