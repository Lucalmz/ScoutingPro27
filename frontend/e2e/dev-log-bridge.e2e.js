import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { E2EClusterManager, REPO_ROOT, allocateFreePort, delay, ensureE2eBuildArtifacts } from './helpers/e2eBackendManager.js';
import {
  confirmAnySasModals,
  createEventViaUi,
  joinEventViaUi,
  robustLogin,
  waitForCondition,
  waitForConnectedWithSas,
  waitForTransition
} from './helpers/e2eUiActions.js';

const SHOW_UI = process.env.SHOW_UI === '1';

function snapshotFileStat(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false };
  const s = fs.statSync(filePath);
  return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
}

function readAllDiskLogs(dataDir) {
  const logDir = path.join(dataDir, 'log');
  if (!fs.existsSync(logDir)) {
    return { files: [], content: '' };
  }
  const files = fs
    .readdirSync(logDir)
    .filter((f) => f.startsWith('scoutingpro_') && f.endsWith('.log'))
    .sort()
    .map((f) => path.join(logDir, f));
  const content = files.map((f) => fs.readFileSync(f, 'utf-8')).join('\n');
  return { files, content };
}

async function inspectMobileDevLogState(page) {
  return await page.evaluate(async () => {
    const leaseRaw = localStorage.getItem('sp27_dev_log_lease');
    let lease = null;
    try {
      lease = leaseRaw ? JSON.parse(leaseRaw) : null;
    } catch {
      lease = null;
    }

    let dbExists = false;
    let idbEntries = [];
    if (typeof indexedDB !== 'undefined') {
      if (typeof indexedDB.databases === 'function') {
        const dbs = await indexedDB.databases();
        dbExists = dbs.some((d) => d.name === 'ScoutingPro_DevLogs');
      }
      if (dbExists) {
        idbEntries = await new Promise((resolve) => {
          const req = indexedDB.open('ScoutingPro_DevLogs', 1);
          req.onsuccess = () => {
            const db = req.result;
            try {
              if (!db.objectStoreNames.contains('log_entries')) {
                db.close();
                resolve([]);
                return;
              }
              const tx = db.transaction('log_entries', 'readonly');
              const getAllReq = tx.objectStore('log_entries').getAll();
              getAllReq.onsuccess = () => {
                db.close();
                resolve(Array.isArray(getAllReq.result) ? getAllReq.result : []);
              };
              getAllReq.onerror = () => {
                db.close();
                resolve([]);
              };
            } catch {
              try { db.close(); } catch {}
              resolve([]);
            }
          };
          req.onerror = () => resolve([]);
        });
      }
    }

    return { leaseRaw, lease, dbExists, idbEntries };
  });
}

async function runDevLogBridgeE2ETest() {
  ensureE2eBuildArtifacts();
  const rootDbPaths = [
    path.join(REPO_ROOT, 'app_data.mv.db'),
    path.join(REPO_ROOT, 'Backend', 'app_data.mv.db')
  ];
  const rootDbBaselines = rootDbPaths.map((p) => ({ path: p, stat: snapshotFileStat(p) }));

  const runId = Date.now();
  const manager = new E2EClusterManager(runId);

  const signalHandler = async (sig) => {
    console.warn(`\n[DevLog E2E] Caught ${sig}; running cleanup...`);
    await manager.cleanupAll({ assertDeleted: false }).catch(() => {});
    process.exit(1);
  };
  process.on('SIGINT', signalHandler);
  process.on('SIGTERM', signalHandler);

  const dirDevHost = manager.createTempDir('devlog-host-dev');
  const dirProdHost = manager.createTempDir('devlog-host-prod');
  const chromeDevHostDir = manager.createTempDir('devlog-chrome-devhost');
  const chromeProdHostDir = manager.createTempDir('devlog-chrome-prodhost');
  const chromeMobDir = manager.createTempDir('devlog-chrome-mobile');

  const checks = [];
  const errors = [];

  function recordCheck(name, passed, detail = '') {
    checks.push({ name, passed: Boolean(passed), detail });
    if (passed) {
      console.log(`  [PASS] ${name}${detail ? ` (${detail})` : ''}`);
    } else {
      console.error(`  [FAIL] ${name}${detail ? ` (${detail})` : ''}`);
      errors.push(`${name}: ${detail}`);
    }
  }

  try {
    const PORT_DEV_HOST = await allocateFreePort();
    const PORT_PROD_HOST = await allocateFreePort();
    const URL_DEV_HOST = `http://localhost:${PORT_DEV_HOST}/index.html`;
    const URL_PROD_HOST = `http://localhost:${PORT_PROD_HOST}/index.html`;

    await manager.startLocalMqttBroker();
    const clientBaseUrl = await manager.startStaticClientServer(0, '127.0.0.2');

    // Start one backend in explicit DEV mode and one in explicit PROD mode
    await manager.startBackend({
      name: 'dev-host',
      port: PORT_DEV_HOST,
      tmpDir: dirDevHost,
      env: { SCOUTING_ENV: 'dev' }
    });
    await manager.startBackend({
      name: 'prod-host',
      port: PORT_PROD_HOST,
      tmpDir: dirProdHost,
      env: { SCOUTING_ENV: 'prod' }
    });

    // ------------------------------------------------------------------
    // PHASE 1: Backend DEV/PROD Gate & Mobile PWA Default Dormancy
    // ------------------------------------------------------------------
    console.log('\n--- Phase 1: Backend DEV/PROD Gate & Mobile PWA Default Dormancy ---');
    const devNetRes = await fetch(`http://localhost:${PORT_DEV_HOST}/api/system/network-info`);
    const devNetJson = await devNetRes.json();
    recordCheck('DEV backend /api/system/network-info exposes devLogEnabled=true', devNetRes.ok && devNetJson.devLogEnabled === true);

    const prodNetRes = await fetch(`http://localhost:${PORT_PROD_HOST}/api/system/network-info`);
    const prodNetJson = await prodNetRes.json();
    recordCheck('PROD backend /api/system/network-info exposes devLogEnabled=false', prodNetRes.ok && prodNetJson.devLogEnabled === false);

    const prodSingleLogRes = await fetch(`http://localhost:${PORT_PROD_HOST}/api/system/log`, {
      method: 'POST',
      body: 'should be blocked in prod'
    });
    const prodBatchLogRes = await fetch(`http://localhost:${PORT_PROD_HOST}/api/system/log-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'e2e', entries: ['blocked'] })
    });
    recordCheck(
      'PROD backend rejects POST /api/system/log and /api/system/log-batch with 404',
      prodSingleLogRes.status === 404 && prodBatchLogRes.status === 404,
      `log=${prodSingleLogRes.status}, log-batch=${prodBatchLogRes.status}`
    );

    const [devHostLaunch, prodHostLaunch, mobLaunch] = await Promise.all([
      manager.launchBrowser({ name: 'devHost', index: 0, userDataDir: chromeDevHostDir, showUi: SHOW_UI }),
      manager.launchBrowser({ name: 'prodHost', index: 1, userDataDir: chromeProdHostDir, showUi: SHOW_UI }),
      manager.launchBrowser({
        name: 'mobilePwa',
        index: 2,
        userDataDir: chromeMobDir,
        showUi: SHOW_UI,
        extraSecureOrigin: clientBaseUrl
      })
    ]);

    const devHostPage = devHostLaunch.page;
    const prodHostPage = prodHostLaunch.page;
    const mobilePage = mobLaunch.page;

    await devHostPage.setViewport({ width: 1200, height: 850 });
    await prodHostPage.setViewport({ width: 1200, height: 850 });
    await mobilePage.setViewport({
      width: 390,
      height: 844,
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3
    });
    await mobilePage.setUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    );

    // Visit static PWA before joining any Dev Host: must remain 100% dormant with zero UI
    await mobilePage.goto(`${clientBaseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
    await mobilePage.waitForSelector('#username', { visible: true, timeout: 15000 });
    await mobilePage.evaluate(() => {
      console.warn('[E2E-DormantProbe] must never be persisted without dev host');
    });
    await delay(1400);
    const dormantState = await inspectMobileDevLogState(mobilePage);
    recordCheck(
      'Mobile PWA stays completely dormant before connecting to a Dev Host (no lease, no IDB writes)',
      dormantState.leaseRaw === null && (!dormantState.dbExists || dormantState.idbEntries.length === 0)
    );

    // ------------------------------------------------------------------
    // PHASE 2: Dev Host Enable -> %c Strip -> DataChannel -> Disk Log
    // ------------------------------------------------------------------
    console.log('\n--- Phase 2: Full Return Chain (Dev Host -> WebRTC -> Mobile Capture -> Disk Log) ---');
    const devHostUser = `DevHost_${runId}`;
    const mobileUser = `MobScout_${runId}`;
    const pass = 'e2epass123';

    await devHostPage.goto(URL_DEV_HOST, { waitUntil: 'domcontentloaded' });
    await robustLogin(devHostPage, devHostUser, pass);
    const { eventCode: devCode } = await createEventViaUi(devHostPage, `DEVLOG_${runId}`);

    // Verify ZERO user-facing UI controls exist on Host EventView
    const hostUiClean = await devHostPage.evaluate(() => {
      const text = (document.body.innerText || '').toLowerCase();
      return !text.includes('dev log') && !text.includes('导出手机日志') && !document.querySelector('[data-testid*="dev-log"]');
    });
    recordCheck('Zero user-facing dev-log UI entry on Desktop Host', hostUiClean);

    await mobilePage.goto(`${clientBaseUrl}/index.html#/?join=${devCode}`, { waitUntil: 'domcontentloaded' });
    await robustLogin(mobilePage, mobileUser, pass);
    await mobilePage.waitForSelector('.event-view', { visible: true, timeout: 15000 });
    await waitForTransition(mobilePage, { strict: true });

    await waitForConnectedWithSas(mobilePage, [devHostPage, mobilePage], 45000);
    await waitForConnectedWithSas(devHostPage, [devHostPage, mobilePage], 45000);

    const mobileUiClean = await mobilePage.evaluate(() => {
      const text = (document.body.innerText || '').toLowerCase();
      return !text.includes('dev log') && !text.includes('导出日志') && !document.querySelector('[data-testid*="dev-log"]');
    });
    recordCheck('Zero user-facing dev-log UI entry on Mobile PWA', mobileUiClean);

    // Dev Host must automatically authorize Mobile PWA via DEV_LOG_CONFIG
    const activeStateAfterConnect = await waitForCondition(
      async () => {
        const s = await inspectMobileDevLogState(mobilePage);
        return s.lease && s.lease.inviteCode === devCode ? s : false;
      },
      { timeoutMs: 15000, intervalMs: 250, label: 'Mobile PWA sp27_dev_log_lease populated by Dev Host' }
    );
    recordCheck(
      'Dev Host automatically granted mobile dev-log lease over WebRTC',
      activeStateAfterConnect.lease.inviteCode === devCode,
      `expiresAt=${activeStateAfterConnect.lease.expiresAt}`
    );

    // Emit styled %c warning and error from Mobile PWA runtime
    await mobilePage.evaluate((mobName) => {
      console.warn('%c[E2E-Probe] %cheartbeat delayed 420ms', 'color: #f59e0b; font-weight: bold', 'color: inherit', { rtt: 420, mob: mobName });
      console.error('[E2E-ErrProbe] synthetic mobile disconnect error');
    }, mobileUser);

    const diskAfterPhase2 = await waitForCondition(
      () => {
        const logs = readAllDiskLogs(dirDevHost);
        const hasWarn = logs.content.includes('[E2E-Probe]') && logs.content.includes('heartbeat delayed 420ms') && logs.content.includes('"rtt":420');
        const hasErr = logs.content.includes('[E2E-ErrProbe] synthetic mobile disconnect error');
        const hasPrefix = logs.content.includes(`[MobilePWA-${mobileUser}`);
        return hasWarn && hasErr && hasPrefix ? logs : false;
      },
      { timeoutMs: 20000, intervalMs: 300, label: 'Mobile logs written into Dev Host disk log file' }
    );
    const phase2StrippedCss = !diskAfterPhase2.content.includes('font-weight: bold') && !diskAfterPhase2.content.includes('%c');
    const phase2IgnoredDormant = !diskAfterPhase2.content.includes('E2E-DormantProbe');
    recordCheck(
      'Dev Host disk log received [MobilePWA-*] logs with %c CSS stripped and dormant logs excluded',
      phase2StrippedCss && phase2IgnoredDormant,
      `files=${diskAfterPhase2.files.map((f) => path.basename(f)).join(',')}`
    );

    // Wait for DEV_LOG_ACK cleanup to drain IndexedDB
    await waitForCondition(
      async () => {
        const s = await inspectMobileDevLogState(mobilePage);
        return s.idbEntries.length === 0;
      },
      { timeoutMs: 15000, intervalMs: 250, label: 'Mobile IndexedDB drained after DEV_LOG_ACK' }
    );
    recordCheck('Mobile ScoutingPro_DevLogs IndexedDB drained after DEV_LOG_ACK', true);

    // ------------------------------------------------------------------
    // PHASE 3: Disconnected IDB Persistence Across Reload -> Reconnect Upload
    // ------------------------------------------------------------------
    console.log('\n--- Phase 3: Offline Log Persistence Across Full Mobile Reload & Reconnect Upload ---');
    await mobilePage.evaluate(() => {
      window.__rtcDisconnect?.();
    });
    await mobilePage.waitForFunction(
      () => {
        const pill = document.querySelector('.status-pill');
        return Boolean(pill && !pill.querySelector('.status-indicator-dot.is-connected'));
      },
      { timeout: 10000 }
    ).catch(() => {});

    await mobilePage.evaluate(() => {
      console.warn('[E2E-OfflinePreReload] pwa socket dropped before reload');
    });

    await waitForCondition(
      async () => {
        const s = await inspectMobileDevLogState(mobilePage);
        return s.idbEntries.some((e) => String(e.msg || '').includes('pwa socket dropped before reload'));
      },
      { timeoutMs: 10000, intervalMs: 250, label: 'Offline pre-reload log flushed into ScoutingPro_DevLogs IndexedDB' }
    );
    recordCheck('Disconnected mobile persisted pending log into IndexedDB before reload', true);

    await mobilePage.reload({ waitUntil: 'domcontentloaded' });
    await mobilePage.waitForSelector('.event-view', { visible: true, timeout: 15000 });
    await waitForTransition(mobilePage, { strict: true });

    await mobilePage.evaluate(() => {
      console.warn('[E2E-PostReload] resumed right after mobile page reload');
    });

    await waitForConnectedWithSas(mobilePage, [devHostPage, mobilePage], 45000);
    await waitForConnectedWithSas(devHostPage, [devHostPage, mobilePage], 45000);

    const diskAfterPhase3 = await waitForCondition(
      () => {
        const logs = readAllDiskLogs(dirDevHost);
        const hasPre = logs.content.includes('[E2E-OfflinePreReload] pwa socket dropped before reload');
        const hasPost = logs.content.includes('[E2E-PostReload] resumed right after mobile page reload');
        const hasResume = logs.content.includes(`Resumed leased dev capture for room ${devCode}`);
        return hasPre && hasPost && hasResume ? logs : false;
      },
      { timeoutMs: 25000, intervalMs: 300, label: 'Pre-reload and post-reload logs uploaded after reconnect' }
    );
    recordCheck(
      'Full reload resumed capture from IndexedDB/lease and uploaded pre-reload + post-reload logs',
      diskAfterPhase3.content.includes('[E2E-OfflinePreReload]') && diskAfterPhase3.content.includes('[E2E-PostReload]')
    );

    // ------------------------------------------------------------------
    // PHASE 4: Switching to Packaged PROD Host Revokes Lease & Never Uploads
    // ------------------------------------------------------------------
    console.log('\n--- Phase 4: Packaged PROD Host Revokes Dev Lease & Blocks Any Log Return ---');
    const prodHostUser = `ProdHost_${runId}`;
    await prodHostPage.goto(URL_PROD_HOST, { waitUntil: 'domcontentloaded' });
    await robustLogin(prodHostPage, prodHostUser, pass);
    const { eventCode: prodCode } = await createEventViaUi(prodHostPage, `PROD_${runId}`);

    // Close Dev Host browser cleanly so only PROD Host is live for mobile
    await manager.closeBrowser('devHost');

    await mobilePage.goto(`${clientBaseUrl}/index.html#/dashboard`, { waitUntil: 'domcontentloaded' });
    await joinEventViaUi(mobilePage, prodCode, [prodHostPage, mobilePage]);
    await waitForConnectedWithSas(prodHostPage, [prodHostPage, mobilePage], 45000);

    await waitForCondition(
      async () => {
        const s = await inspectMobileDevLogState(mobilePage);
        return s.leaseRaw === null && s.idbEntries.length === 0;
      },
      { timeoutMs: 12000, intervalMs: 250, label: 'Mobile PWA lease & IDB revoked on PROD Host room' }
    );

    await mobilePage.evaluate(() => {
      console.warn('[E2E-ProdHostShouldIgnore] must never be captured or uploaded to prod');
    });
    await delay(2200);

    const postRevokeState = await inspectMobileDevLogState(mobilePage);
    const prodDiskLogs = readAllDiskLogs(dirProdHost);
    const prodClean =
      postRevokeState.leaseRaw === null &&
      postRevokeState.idbEntries.length === 0 &&
      !prodDiskLogs.content.includes('[MobilePWA-') &&
      !prodDiskLogs.content.includes('E2E-ProdHostShouldIgnore');
    recordCheck(
      'Connecting to PROD Host revoked lease, stopped capture, and wrote 0 mobile logs to PROD disk',
      prodClean
    );

    manager.assertNoUnexpectedErrors([prodHostPage], {
      allowConsolePatterns: [/status of 401|Failed to load resource.*401/i]
    });
    manager.assertNoUnexpectedErrors([mobilePage], {
      allowConsolePatterns: [
        /E2E-ErrProbe/i,
        /status of 401|Failed to load resource.*401|WakeLock|WebSocket connection to 'ws:\/\/127\.0\.0\.2/i
      ]
    });
  } catch (err) {
    console.error('\nUncaught Exception during DevLog Bridge E2E Test:', err);
    errors.push(err.message || String(err));
    process.exitCode = 1;
  } finally {
    await manager.cleanupAll({ assertDeleted: !process.exitCode && errors.length === 0 }).catch((cleanupErr) => {
      console.error('Cleanup error:', cleanupErr);
      process.exitCode = 1;
    });
    process.removeListener('SIGINT', signalHandler);
    process.removeListener('SIGTERM', signalHandler);
  }

  console.log('\n==================================================================');
  console.log('DEV-ONLY MOBILE PWA LOG BRIDGE E2E RESULT SUMMARY');
  console.log('==================================================================');
  const passedCount = checks.filter((c) => c.passed).length;
  console.log(`Total Checks: ${checks.length} | Passed: ${passedCount} | Failed: ${errors.length}`);

  if (errors.length === 0 && passedCount === checks.length && checks.length > 0) {
    for (const base of rootDbBaselines) {
      assert.deepStrictEqual(snapshotFileStat(base.path), base.stat, `Root DB polluted: ${base.path}`);
    }
    console.log('\nALL DEV-ONLY MOBILE LOG BRIDGE E2E CHECKS PASSED!\n');
    process.exit(0);
  } else {
    console.error('\nDEV-ONLY MOBILE LOG BRIDGE E2E TEST FAILED:');
    errors.forEach((e, idx) => console.error(`  ${idx + 1}. ${e}`));
    process.exit(1);
  }
}

runDevLogBridgeE2ETest();
