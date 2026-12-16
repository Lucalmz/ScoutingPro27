import { deleteCadAssetsByEvent, saveCadAsset } from '@sp27/services/cadAssetStorage';
import {
  CRDT_TABLES,
  writePitBatteryToCrdt,
  writePitOpsStateToCrdt,
} from '@sp27/services/scoutingSync/crdtSchema';
import { resetDemoDatabase } from './providers/demoApiProvider';
import { clearDemoPhotos } from './providers/demoPhotoStorage';
import { buildDemoRobotCadAsset } from './providers/demoProceduralCad';
import {
  DEMO_EVENT_ID,
  DEMO_HOST_USER,
  DEMO_OFFICIAL_ALLIANCES,
  DEMO_PLAYOFF_ALLIANCES,
  createDemoSeedBatteries,
  createDemoSeedBatteryLogs,
  createDemoSeedEvent,
  createDemoSeedPitOpsState,
} from './providers/demoSeedData';
import { getOrCreateEventCrdt, resetAllDemoCrdtStores } from 'prometheus-sync/crdt';

const DEMO_SEED_VERSION_KEY = 'sp27_demo_seed_ver';
const DEMO_SEED_VERSION = 'v2-full-vue-demo';

function clearDemoAppStorageKeys(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (
        k === 'scoutingpro-user' ||
        k.startsWith('scoutingpro_') ||
        k.startsWith('scoutingpro27_') ||
        k.startsWith('sp27_records') ||
        k.startsWith('sp27_pit_') ||
        k.startsWith('sp27_pitbox_') ||
        k.startsWith('sp27_playoff_') ||
        k.startsWith('sp27_custom_fields_') ||
        k.startsWith('sp27_official_matches_') ||
        k.startsWith('sp27_advancement_') ||
        k.startsWith('sp27_banned_teams_') ||
        k.startsWith('sp27_team_tags_') ||
        k.startsWith('sp27_known_scouts_') ||
        k.startsWith('sp27_ai_') ||
        k.startsWith('sp_inbox_') ||
        k.startsWith('sp_outbox_') ||
        k.startsWith('inbox-messages-') ||
        k.startsWith('inbox-outbox-')
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}

function seedPitBoxCrdt(eventId: string, baseNowMs: number): void {
  const handle = getOrCreateEventCrdt(eventId);
  if (handle.store.getRowIds(CRDT_TABLES.PIT_BATTERIES).length > 0) return;
  handle.store.transaction(() => {
    for (const bat of createDemoSeedBatteries(baseNowMs)) {
      writePitBatteryToCrdt(handle.store, bat);
    }
    writePitOpsStateToCrdt(handle.store, createDemoSeedPitOpsState(baseNowMs));
  });
}

export async function ensureDemoSeeded(options?: { forceReset?: boolean }): Promise<void> {
  const forceReset = Boolean(options?.forceReset);
  const currentVer =
    typeof localStorage !== 'undefined' ? localStorage.getItem(DEMO_SEED_VERSION_KEY) : null;
  const hasUser =
    typeof localStorage !== 'undefined' ? Boolean(localStorage.getItem('scoutingpro-user')) : false;

  const baseNowMs = Date.now();

  if (!forceReset && currentVer === DEMO_SEED_VERSION && hasUser) {
    // Ensure in-memory CRDT store has PitBox batteries & ops state after page reload
    seedPitBoxCrdt(DEMO_EVENT_ID, baseNowMs);
    return;
  }

  resetDemoDatabase();
  clearDemoPhotos();
  resetAllDemoCrdtStores();
  clearDemoAppStorageKeys();

  const seedEvent = createDemoSeedEvent();

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem('scoutingpro-user', JSON.stringify(DEMO_HOST_USER));
      localStorage.setItem('scoutingpro_events', JSON.stringify([seedEvent]));
      localStorage.setItem('scoutingpro_current_event', JSON.stringify(seedEvent));
      localStorage.setItem('sp27_ai_my_team_by_event', JSON.stringify({ [DEMO_EVENT_ID]: 27570 }));
      localStorage.setItem(
        `sp27_pitbox_bat_logs_v1_${DEMO_EVENT_ID}`,
        JSON.stringify(createDemoSeedBatteryLogs(baseNowMs)),
      );
      localStorage.setItem(
        `sp27_playoff_v1_${DEMO_EVENT_ID}`,
        JSON.stringify({
          bracketSize: 4,
          allianceSize: 2,
          alliances: DEMO_PLAYOFF_ALLIANCES,
          overrides: {},
          scenarios: [],
          lastOfficialSnapshot: [],
          lastOfficialAlliances: DEMO_OFFICIAL_ALLIANCES,
          lastOfficialTeamCount: 8,
          lastOfficialSyncAt: new Date(baseNowMs).toISOString(),
          cachedOfficialSnapshot: [],
          cachedOfficialAlliances: [],
          cachedOfficialTeamCount: null,
          cachedOfficialSyncAt: null,
          hasCachedUpdate: false,
          wasOfflineOrFailed: false,
          viewMode: 'bracket',
          highlightedAlliance: 1,
        }),
      );
    } catch {
      // Ignore storage quota restrictions
    }
  }

  seedPitBoxCrdt(DEMO_EVENT_ID, baseNowMs);

  try {
    await deleteCadAssetsByEvent(DEMO_EVENT_ID);
    const cadBundle = await buildDemoRobotCadAsset(DEMO_EVENT_ID);
    await saveCadAsset({
      eventId: DEMO_EVENT_ID,
      fileName: cadBundle.localConfig.assetMeta?.fileName ?? 'HiveRunner_v3_27570.glb',
      format: 'glb',
      data: cadBundle.buffer,
      preferredId: cadBundle.assetId,
    });
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        `sp27_pitbox_local_v1_${DEMO_EVENT_ID}`,
        JSON.stringify(cadBundle.localConfig),
      );
    }
  } catch (err) {
    console.warn('[DemoBootstrap] Procedural CAD asset seed skipped:', err);
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(DEMO_SEED_VERSION_KEY, DEMO_SEED_VERSION);
    } catch {}
  }
}
