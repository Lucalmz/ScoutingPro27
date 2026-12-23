import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  E2EClusterManager,
  ensureE2eBuildArtifacts,
  allocateFreePort
} from './helpers/e2eBackendManager.js';
import {
  robustLogin,
  createEventViaUi,
  enterExistingEventCardViaUi,
  joinEventViaUi,
  waitForConnectedWithSas,
  switchToTab,
  navigatePageWithRetry
} from './helpers/e2eUiActions.js';
import { startMockFtcApiServer } from './helpers/e2eMockFtcServer.js';

const EVENT_NAME = `PitHubSync-${Date.now().toString(36)}`;
const FTC_YEAR = 2026;
const FTC_CODE = 'USCALA';
const TARGET_TEAM = 12345;

function buildMockFtcUpstreamSchedule(nowMs) {
  const iso = (deltaMin) => new Date(nowMs + deltaMin * 60_000).toISOString();
  const played = [1, 2, 3, 4, 5].map((num, idx) => {
    const schedOffset = -45 + idx * 7;
    const actualOffset = schedOffset + 10; // consistent +10 min event delay
    const redTeam1 = num === 2 ? TARGET_TEAM : 20000 + num * 10;
    return {
      matchNumber: num,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      description: `Qualification ${num}`,
      startTime: iso(schedOffset),
      actualStartTime: iso(actualOffset),
      scoreRedFinal: 103 + num,
      scoreRedFoul: 5,
      scoreBlueFinal: 87 + num,
      scoreBlueFoul: 5,
      teams: [
        { teamNumber: redTeam1, station: 'Red1', alliance: 'Red' },
        { teamNumber: 20100 + num, station: 'Red2', alliance: 'Red' },
        { teamNumber: 20200 + num, station: 'Blue1', alliance: 'Blue' },
        { teamNumber: 20300 + num, station: 'Blue2', alliance: 'Blue' }
      ]
    };
  });

  // Q6 scheduled 2 min ago, +10m predicted delay -> ~8 min remaining (< 20 min SWAP_WARNING window)
  const upcoming = [
    {
      matchNumber: 6,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      description: 'Qualification 6',
      startTime: iso(-2),
      actualStartTime: null,
      scoreRedFinal: null,
      scoreBlueFinal: null,
      teams: [
        { teamNumber: TARGET_TEAM, station: 'Red1', alliance: 'Red' },
        { teamNumber: 21001, station: 'Red2', alliance: 'Red' },
        { teamNumber: 21002, station: 'Blue1', alliance: 'Blue' },
        { teamNumber: 21003, station: 'Blue2', alliance: 'Blue' }
      ]
    },
    {
      matchNumber: 7,
      tournamentLevel: 'QUALIFICATION',
      series: 0,
      description: 'Qualification 7',
      startTime: iso(8),
      actualStartTime: null,
      scoreRedFinal: null,
      scoreBlueFinal: null,
      teams: [
        { teamNumber: 22001, station: 'Red1', alliance: 'Red' },
        { teamNumber: TARGET_TEAM, station: 'Blue1', alliance: 'Blue' },
        { teamNumber: 22002, station: 'Red2', alliance: 'Red' },
        { teamNumber: 22003, station: 'Blue2', alliance: 'Blue' }
      ]
    }
  ];

  return [...played, ...upcoming];
}

async function enableDownloads(page, downloadDir) {
  const client = await page.createCDPSession();
  await client.send('Page.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadDir
  });
  return client;
}

async function waitForNewFile(dirPath, ext, previousFiles, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = fs.readdirSync(dirPath).filter((f) => f.endsWith(ext) && !f.endsWith('.crdownload'));
    const added = files.find((f) => !previousFiles.has(f));
    if (added) {
      return path.join(dirPath, added);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for downloaded *${ext} file in ${dirPath}`);
}

async function confirmAnyDialog(page) {
  const confirmBtn = await page.$('.confirm-modal-card .btn-danger, .confirm-modal-card .btn-primary');
  if (confirmBtn) {
    await confirmBtn.click();
    await page.waitForFunction(() => !document.querySelector('.confirm-modal-card'), { timeout: 5000 }).catch(() => {});
  }
}

async function waitUntil(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      if (await fn()) return;
      lastErr = null;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}${lastErr ? ' | lastErr=' + lastErr.message : ''}`);
}

async function clearAndType(page, target, value) {
  const el = typeof target === 'string'
    ? await page.waitForSelector(target, { visible: true, timeout: 6000 })
    : target;
  await el.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await el.click();
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await el.evaluate((node) => {
    node.value = '';
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  if (value !== undefined && value !== null && String(value) !== '') {
    await el.type(String(value));
  }
}

async function addBatteryViaUi(page, { label, chemistry, tagColor, voltageV, irMOhm, notes }) {
  await page.$eval('[data-testid="battery-manager-panel"] .btn-add-bat', (btn) => {
    btn.scrollIntoView({ block: 'center' });
    btn.click();
  });
  await page.waitForSelector('.add-bat-form', { visible: true, timeout: 5000 });
  const textInputs = await page.$$('.add-bat-form input[type="text"]');
  assert(textInputs.length >= 2, 'Expected label and notes text inputs in add-bat-form');
  await clearAndType(page, textInputs[0], label);
  if (notes) {
    await clearAndType(page, textInputs[1], notes);
  }
  const triggers = await page.$$('.add-bat-form button.liquid-select-trigger');
  assert(triggers.length >= 2, 'Expected LiquidSelect triggers for chemistry and tagColor');
  await triggers[0].click();
  await page.waitForSelector(`[role="listbox"] [role="option"][data-value="${chemistry}"]`, { visible: true, timeout: 4000 });
  await page.$eval(`[role="listbox"] [role="option"][data-value="${chemistry}"]`, (el) => el.click());
  await triggers[1].click();
  await page.waitForSelector(`[role="listbox"] [role="option"][data-value="${tagColor}"]`, { visible: true, timeout: 4000 });
  await page.$eval(`[role="listbox"] [role="option"][data-value="${tagColor}"]`, (el) => el.click());

  const numInputs = await page.$$('.add-bat-form input[type="number"]');
  await clearAndType(page, numInputs[0], voltageV);
  await clearAndType(page, numInputs[1], irMOhm);

  await page.$eval('.add-bat-form button[type="submit"]', (btn) => btn.click());
  await waitUntil(
    () => page.evaluate((targetLabel) => {
      return Array.from(document.querySelectorAll('.battery-item .bat-label')).some(
        (el) => el.textContent && el.textContent.trim() === targetLabel
      );
    }, label),
    6000,
    `Battery ${label} did not render in UI`
  );
}

async function run() {
  console.log('=== [E2E] Pit Hub, Delay Telemetry, Battery Conflict & Whiteboard Sync ===');
  await ensureE2eBuildArtifacts();

  const tempDownloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp27-e2e-pitbox-dl-'));
  const hostTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp27-e2e-pitbox-host-'));
  const cluster = new E2EClusterManager('pitbox-sync');
  const prevFtcBaseUrl = process.env.FTC_API_BASE_URL;
  let mockFtcServer = null;
  let eventId = '';

  try {
    const baseNowMs = Date.now();
    mockFtcServer = await startMockFtcApiServer({
      season: FTC_YEAR,
      eventCode: FTC_CODE,
      eventName: 'Mock FTC Qualifier',
      qualSchedule: buildMockFtcUpstreamSchedule(baseNowMs)
    });
    process.env.FTC_API_BASE_URL = mockFtcServer.baseUrl;

    await cluster.startLocalMqttBroker();
    const hostPort = await allocateFreePort();
    await cluster.startBackend({
      name: 'hostPit',
      port: hostPort,
      tmpDir: hostTmpDir
    });
    const staticPort = await allocateFreePort();
    const staticUrl = await cluster.startStaticClientServer(staticPort);
    const hostUrl = `http://localhost:${hostPort}`;

    const hostSession = await cluster.launchBrowser({
      name: 'hostPit',
      index: 0
    });
    const scoutSession = await cluster.launchBrowser({
      name: 'scoutPit',
      index: 1
    });

    const hostPage = hostSession.page;
    const scoutPage = scoutSession.page;
    await hostPage.setViewport({ width: 1366, height: 860 });
    await scoutPage.setViewport({ width: 1280, height: 820 });
    await enableDownloads(hostPage, tempDownloadDir);

    hostPage.on('response', async (res) => {
      if (res.status() >= 400) {
        const body = await res.text().catch(() => '');
        console.log(`[Host HTTP ${res.status()}] ${res.url()} => ${body}`);
      }
    });

    // -------------------------------------------------------------------------
    // Phase 1: Auth, Event Create, FTC Bind, Official Schedule Sync & Peer Join
    // -------------------------------------------------------------------------
    console.log('[Phase 1] Host login, event creation & FTC official sync...');
    await navigatePageWithRetry(hostPage, hostUrl);
    await robustLogin(hostPage, 'pit_host_e2e', 'Pass1234!');
    const created = await createEventViaUi(hostPage, EVENT_NAME);
    eventId = created?.eventId || await hostPage.evaluate(() => window.__sp27E2eBridge.getEventId());
    const inviteCode = created?.eventCode || created?.inviteCode;
    assert(eventId && inviteCode, 'Host must obtain valid eventId and inviteCode');

    // Bind FTC event code on Scouts settings panel
    await switchToTab(hostPage, 'scouts');
    await clearAndType(hostPage, '.settings-form input[type="number"]', FTC_YEAR);
    await clearAndType(hostPage, '.settings-form input[type="text"]', FTC_CODE);
    await hostPage.click('.settings-form .btn-primary');
    await hostPage.waitForSelector('.ftc-bound-status-card', { visible: true, timeout: 10000 });

    // Import official FTC schedule on Schedule tab
    await switchToTab(hostPage, 'schedule');
    await hostPage.waitForSelector('.btn-tool.primary, .btn-empty-import', { visible: true });
    await hostPage.click('.btn-tool.primary, .btn-empty-import');
    await hostPage.waitForSelector('.ftc-bound-card .btn-primary-action:not([disabled])', { visible: true, timeout: 8000 });
    await hostPage.click('.ftc-bound-card .btn-primary-action');

    await hostPage.waitForSelector('[data-testid="schedule-pace-banner"]', { visible: true, timeout: 10000 });
    await waitUntil(
      () => hostPage.evaluate(() => document.querySelectorAll('.schedule-table tr.match-row').length === 7),
      10000,
      'Expected 7 FTC official schedule rows on Host DOM after import'
    );
    const hostNormInfo = await hostPage.evaluate(() => {
      const st = window.__sp27E2eBridge.getNormalizedState();
      const snap = window.__sp27E2eBridge.getCrdtSnapshot();
      return {
        normKeys: Object.keys(st || {}),
        snapKeys: Object.keys(snap || {}),
        domRows: document.querySelectorAll('.schedule-table tr.match-row').length
      };
    });
    console.log('[Phase 1 bridge keys]', hostNormInfo);

    // Connect Static Client Scout via Invite Code & verify WebRTC SAS + CRDT sync
    console.log('[Phase 1b] Connecting Static Client Scout via WebRTC + CRDT...');
    await navigatePageWithRetry(scoutPage, staticUrl);
    await robustLogin(scoutPage, 'pit_scout_e2e', 'Pass1234!');
    await joinEventViaUi(scoutPage, inviteCode);
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    await switchToTab(scoutPage, 'schedule');
    await waitUntil(
      async () => (await scoutPage.evaluate(() => document.querySelectorAll('.schedule-table tr.match-row').length)) === 7,
      12000,
      '7 synced schedule entries did not propagate to Scout DOM over CRDT'
    );

    // -------------------------------------------------------------------------
    // Phase 2: Pit Hub Target Team, Pace Telemetry, Battery Fleet & Load Test
    // -------------------------------------------------------------------------
    console.log('[Phase 2] Pit Hub battery creation, Load Test (FALSE_CHARGE) & smart swap warning...');
    await switchToTab(hostPage, 'pitbox');
    await hostPage.waitForSelector('[data-testid="pitbox-view"]', { visible: true });

    await clearAndType(hostPage, '.pitbox-identity-group .team-num-input', TARGET_TEAM);
    await hostPage.$eval('.pitbox-identity-group .team-num-input', (el) => el.blur());

    await clearAndType(hostPage, '.pitbox-identity-group .robot-name-input', 'Apex Vortex E2E');
    await hostPage.$eval('.pitbox-identity-group .robot-name-input', (el) => el.blur());

    await waitUntil(
      async () => {
        const countdown = await hostPage.$eval('[data-testid="countdown-timer-text"]', (el) => el.textContent.trim());
        const paceBox = await hostPage.$('[data-testid="pace-telemetry-box"]');
        return countdown && countdown !== '--:--' && Boolean(paceBox);
      },
      8000,
      'NextMatchCountdownCard timer & pace telemetry failed to populate after binding team'
    );

    // Verify upcoming forecast toggle renders forecast rows
    await hostPage.click('[data-testid="forecast-toggle-btn"]');
    await hostPage.waitForSelector('[data-testid="upcoming-forecast-list"]', { visible: true, timeout: 5000 });

    // Create 3 batteries: healthy, suspect, and spare (spare enables deterministic dual IN_ROBOT conflict later)
    await addBatteryViaUi(hostPage, {
      label: 'BAT-REAL',
      chemistry: 'NIMH_12V',
      tagColor: 'green',
      voltageV: 13.42,
      irMOhm: 92,
      notes: 'Primary competition pack'
    });
    await addBatteryViaUi(hostPage, {
      label: 'BAT-FAKE',
      chemistry: 'NIMH_12V',
      tagColor: 'red',
      voltageV: 13.92,
      irMOhm: 0,
      notes: 'Needs load check'
    });

    // Run Load Test on BAT-FAKE -> high IR drop -> FALSE_CHARGE verdict
    const fakeIndexBefore = await hostPage.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.battery-item'));
      return items.findIndex((el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE');
    });
    assert(fakeIndexBefore >= 0, 'BAT-FAKE must exist in DOM');
    await hostPage.evaluate((idx) => {
      const btn = document.querySelectorAll('[data-testid="battery-inspector-toggle"]')[idx];
      btn.scrollIntoView({ block: 'center' });
      btn.click();
    }, fakeIndexBefore);
    await hostPage.waitForSelector('[data-testid="battery-inspector-drawer"]', { visible: true });

    await clearAndType(hostPage, '[data-testid="load-ocv-input"]', '13.95');
    await clearAndType(hostPage, '[data-testid="load-volt-input"]', '11.05');
    await clearAndType(hostPage, '[data-testid="load-resistor-input"]', '1.0');
    await hostPage.$eval('[data-testid="save-load-test-btn"]', (btn) => {
      btn.scrollIntoView({ block: 'center' });
      btn.click();
    });

    await waitUntil(
      () => hostPage.evaluate(() => {
        const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
        );
        return Boolean(fakeCard && fakeCard.querySelector('.verdict-false_charge'));
      }),
      6000,
      'BAT-FAKE did not transition to FALSE_CHARGE verdict after high-IR load test'
    );

    // Mount BAT-FAKE into robot -> Q6 (<20m) + FALSE_CHARGE triggers [data-testid="battery-swap-warning"]
    await hostPage.evaluate(() => {
      const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
        (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
      );
      const mountBtn = fakeCard.querySelector('.bat-actions-row button.accent');
      mountBtn.scrollIntoView({ block: 'center' });
      mountBtn.click();
    });
    await hostPage.waitForSelector('[data-testid="battery-swap-warning"] .btn-swap-now', {
      visible: true,
      timeout: 6000
    });

    // Click quick swap on warning -> BAT-REAL mounts IN_ROBOT, BAT-FAKE moves to COOLDOWN
    await hostPage.$eval('[data-testid="battery-swap-warning"] .btn-swap-now', (btn) => {
      btn.scrollIntoView({ block: 'center' });
      btn.click();
    });
    await waitUntil(
      () => hostPage.evaluate(() => {
        const items = Array.from(document.querySelectorAll('.battery-item'));
        const byLabel = (lbl) => items.find((el) => el.querySelector('.bat-label')?.textContent?.trim() === lbl);
        return Boolean(
          byLabel('BAT-REAL')?.classList.contains('status-in_robot') &&
          byLabel('BAT-FAKE')?.classList.contains('status-cooldown')
        );
      }),
      6000,
      'Atomic swap did not transition BAT-REAL -> IN_ROBOT and BAT-FAKE -> COOLDOWN'
    );

    // -------------------------------------------------------------------------
    // Phase 3: Cross-Peer CRDT Sync (Scout Charge Cycle + Manual Delay + Reload)
    // -------------------------------------------------------------------------
    console.log('[Phase 3] Verifying live Scout Pit Hub CRDT sync, charge flow, delay offset & H2 persistence...');
    await switchToTab(scoutPage, 'pitbox');
    await scoutPage.waitForSelector('[data-testid="pitbox-view"]', { visible: true });

    await waitUntil(
      async () => {
        const res = await scoutPage.evaluate((tTeam) => {
          const rawVal = document.querySelector('.pitbox-identity-group .team-num-input')?.value;
          const items = Array.from(document.querySelectorAll('.battery-item')).map((el) => ({
            label: el.querySelector('.bat-label')?.textContent?.trim(),
            cls: el.className
          }));
          const real = items.find((i) => i.label === 'BAT-REAL');
          const fake = items.find((i) => i.label === 'BAT-FAKE');
          const snapStr = JSON.stringify(window.__sp27E2eBridge.getCrdtSnapshot() || {});
          return {
            ok: Number(rawVal) === tTeam &&
              Boolean(real?.cls.includes('status-in_robot')) &&
              Boolean(fake?.cls.includes('status-cooldown')),
            rawVal,
            items,
            hasBatInSnap: snapStr.includes('BAT-REAL'),
            hasTeamInSnap: snapStr.includes(String(tTeam)),
            conn: window.__sp27E2eBridge.getConnectionStatus()
          };
        }, TARGET_TEAM);
        globalThis.__lastSwapDebug = res;
        return res.ok;
      },
      12000,
      'Scout did not receive PitBox batteries & opsState via live CRDT'
    );

    // Scout charges BAT-FAKE -> CHARGING -> Finish Charge -> READY
    await scoutPage.evaluate(() => {
      const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
        (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
      );
      const buttons = Array.from(fakeCard.querySelectorAll('.bat-actions-row button'));
      // On COOLDOWN: buttons[0]=mount(.accent), buttons[1]=charge
      buttons[1].scrollIntoView({ block: 'center' });
      buttons[1].click();
    });
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
        );
        return Boolean(fakeCard?.classList.contains('status-charging'));
      }),
      5000,
      'BAT-FAKE did not enter CHARGING on Scout'
    );

    await scoutPage.evaluate(() => {
      const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
        (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
      );
      // On CHARGING: accent[0]=mount, accent[1]=finish_charge
      const accentBtns = Array.from(fakeCard.querySelectorAll('.bat-actions-row button.accent'));
      const btn = accentBtns[1];
      btn.scrollIntoView({ block: 'center' });
      btn.click();
    });
    await scoutPage.waitForSelector('[data-testid="battery-inspector-drawer"] input[type="number"]', { visible: true });
    await scoutPage.evaluate(() => {
      const drawer = document.querySelector('[data-testid="battery-inspector-drawer"]');
      const inputs = drawer.querySelectorAll('input[type="number"]');
      const setNum = (el, val) => {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setNum(inputs[0], '13.55');
      setNum(inputs[1], '1800');
      setNum(inputs[2], '42');
      drawer.querySelector('button.accent').click();
    });

    // Scout adjusts manual delay offset +5m
    await scoutPage.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('.delay-btn-row .btn-offset'));
      const plusFive = btns.find((b) => b.textContent?.trim() === '+5m');
      if (!plusFive) throw new Error('Expected +5m delay offset button');
      plusFive.scrollIntoView({ block: 'center' });
      plusFive.click();
    });

    // Verify Host sees BAT-FAKE READY + CRDT includes 1800mAh + UI shows +5m
    await waitUntil(
      () => hostPage.evaluate(() => {
        const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
        );
        const snapJson = JSON.stringify(window.__sp27E2eBridge.getCrdtSnapshot() || {});
        const countdownCardText = document.querySelector('[data-testid="next-match-countdown-card"]')?.innerText || '';
        return Boolean(fakeCard?.classList.contains('status-ready')) &&
          snapJson.includes('1800') &&
          countdownCardText.includes('+5m');
      }),
      10000,
      'Scout charge completion and +5m delay offset did not sync to Host over CRDT'
    );

    // Flush Host CRDT to H2 DB & reload Host page while Scout is online to verify H2 persistence
    await hostPage.evaluate(() => window.__sp27E2eBridge.flushCrdtNow());
    await new Promise((r) => setTimeout(r, 400));
    await navigatePageWithRetry(hostPage, hostPage.url());
    await switchToTab(hostPage, 'pitbox');
    await waitUntil(
      () => hostPage.evaluate((tTeam) => {
        const teamVal = Number(document.querySelector('.pitbox-identity-group .team-num-input')?.value);
        const robotNameVal = document.querySelector('.pitbox-identity-group .robot-name-input')?.value;
        const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
        );
        const countdownCardText = document.querySelector('[data-testid="next-match-countdown-card"]')?.innerText || '';
        return teamVal === tTeam &&
          countdownCardText.includes('+5m') &&
          Boolean(fakeCard?.classList.contains('status-ready')) &&
          robotNameVal === 'Apex Vortex E2E';
      }, TARGET_TEAM),
      12000,
      'Pit Hub CRDT state and local robot name did not persist on Host after reload'
    );
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    // Add 3rd SLA spare battery & ensure READY syncs to Scout before offline conflict split
    await addBatteryViaUi(hostPage, {
      label: 'BAT-SPARE',
      chemistry: 'SLA_12V',
      tagColor: 'blue',
      voltageV: 13.05,
      irMOhm: 18,
      notes: 'Backup SLA pack'
    });
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const spareCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-SPARE'
        );
        return Boolean(spareCard?.classList.contains('status-ready'));
      }),
      8000,
      'BAT-SPARE did not sync to Scout before offline conflict test'
    );

    // -------------------------------------------------------------------------
    // Phase 4: Offline Concurrent Dual IN_ROBOT Conflict & Resolution
    // -------------------------------------------------------------------------
    console.log('[Phase 4] Testing offline dual IN_ROBOT battery conflict & deterministic resolution...');
    await scoutPage.setOfflineMode(true);
    // Navigate Host back to Dashboard via UI so Host cleanly closes its WebRTC peer & leaves the room while Scout is offline
    await hostPage.$eval('button.btn-back', (b) => b.click());
    await hostPage.waitForSelector('.event-card', { visible: true, timeout: 10000 });
    await waitUntil(
      () => scoutPage.evaluate(() => String(window.__sp27E2eBridge.getConnectionStatus() || '').toLowerCase() !== 'connected'),
      15000,
      'Scout did not transition out of connected while offline after Host left to dashboard'
    );
    await enterExistingEventCardViaUi(hostPage, inviteCode);
    await hostPage.waitForSelector('.tab-btn[data-tab="pitbox"]', { visible: true, timeout: 15000 });
    await switchToTab(hostPage, 'pitbox');

    // Host mounts BAT-FAKE (BAT-FAKE=IN_ROBOT, BAT-REAL=COOLDOWN; untouched BAT-SPARE)
    await hostPage.evaluate(() => {
      const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
        (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
      );
      fakeCard.querySelector('.bat-actions-row button.accent').click();
    });
    await waitUntil(
      () => hostPage.evaluate(() => {
        const fakeCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-FAKE'
        );
        return Boolean(fakeCard?.classList.contains('status-in_robot'));
      }),
      5000,
      'Host failed to mount BAT-FAKE'
    );

    // Offline Scout mounts BAT-SPARE (BAT-SPARE=IN_ROBOT, BAT-REAL=COOLDOWN; untouched BAT-FAKE)
    await scoutPage.evaluate(() => {
      const spareCard = Array.from(document.querySelectorAll('.battery-item')).find(
        (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-SPARE'
      );
      spareCard.querySelector('.bat-actions-row button.accent').click();
    });
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const spareCard = Array.from(document.querySelectorAll('.battery-item')).find(
          (el) => el.querySelector('.bat-label')?.textContent?.trim() === 'BAT-SPARE'
        );
        return Boolean(spareCard?.classList.contains('status-in_robot'));
      }),
      5000,
      'Offline Scout failed to mount BAT-SPARE'
    );

    // Reconnect Scout and wait for CRDT delta merge
    await scoutPage.setOfflineMode(false);
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    await waitUntil(
      async () => {
        const [hBanner, sBanner] = await Promise.all([
          hostPage.$('[data-testid="battery-conflict-banner"]'),
          scoutPage.$('[data-testid="battery-conflict-banner"]')
        ]);
        return Boolean(hBanner && sBanner);
      },
      15000,
      async () => {
        const diag = await Promise.all([hostPage, scoutPage].map((p) =>
          p.evaluate(() => ({
            status: window.__sp27E2eBridge.getConnectionStatus(),
            batteries: Array.from(document.querySelectorAll('.battery-item')).map((el) => ({
              label: el.querySelector('.bat-label')?.textContent?.trim(),
              classes: el.className
            })),
            crdtSnippet: JSON.stringify(window.__sp27E2eBridge.getCrdtSnapshot()).slice(0, 1200)
          }))
        ));
        return `Battery conflict banner missing after reconnect: ${JSON.stringify(diag)}`;
      }
    );

    // Host resolves conflict
    await hostPage.$eval('[data-testid="battery-conflict-banner"] .btn-mini-accent', (b) => b.click());
    await waitUntil(
      async () => {
        const hState = await hostPage.evaluate(() => ({
          banner: Boolean(document.querySelector('[data-testid="battery-conflict-banner"]')),
          inRobot: Array.from(document.querySelectorAll('.battery-item.status-in_robot'))
            .map((el) => el.querySelector('.bat-label')?.textContent?.trim())
        }));
        const sState = await scoutPage.evaluate(() => ({
          banner: Boolean(document.querySelector('[data-testid="battery-conflict-banner"]')),
          inRobot: Array.from(document.querySelectorAll('.battery-item.status-in_robot'))
            .map((el) => el.querySelector('.bat-label')?.textContent?.trim())
        }));
        return !hState.banner && !sState.banner &&
          hState.inRobot.length === 1 && sState.inRobot.length === 1 &&
          hState.inRobot[0] === sState.inRobot[0];
      },
      12000,
      'Dual IN_ROBOT conflict failed to resolve and converge identically across Host and Scout'
    );

    // -------------------------------------------------------------------------
    // Phase 5: PitBox -> Whiteboard Launch, Drawing, Undo/Redo & Persistence
    // -------------------------------------------------------------------------
    console.log('[Phase 5] Launching Tactical Whiteboard from PitBox & testing stroke/undo/redo/persistence...');
    await hostPage.click('.btn-link-wb');
    await hostPage.waitForSelector('[data-testid="tactical-whiteboard-view"]', { visible: true, timeout: 8000 });

    await hostPage.evaluate(() => {
      document.querySelector('[data-testid="whiteboard-canvas"]')?.scrollIntoView({ block: 'center' });
    });
    const wbCanvas = await hostPage.waitForSelector('[data-testid="whiteboard-canvas"]', { visible: true });
    let box = await wbCanvas.boundingBox();
    assert(box && box.width > 100 && box.height > 100, 'Whiteboard canvas must have non-zero layout bounds');

    // Ensure pen tool is selected and draw along field center (x=0.50, clear of all robot tokens)
    await hostPage.click('[data-testid="wb-tool-pen"]');
    await hostPage.mouse.move(box.x + box.width * 0.50, box.y + box.height * 0.12);
    await hostPage.mouse.down();
    await hostPage.mouse.move(box.x + box.width * 0.50, box.y + box.height * 0.88, { steps: 8 });
    await hostPage.mouse.up();

    // Switch to TELEOP, re-measure bounds, draw along center lane, test undo & redo + sync robots
    await hostPage.click('[data-testid="wb-phase-teleop"]');
    await hostPage.evaluate(() => {
      document.querySelector('[data-testid="whiteboard-canvas"]')?.scrollIntoView({ block: 'center' });
    });
    box = await wbCanvas.boundingBox();
    await hostPage.mouse.move(box.x + box.width * 0.50, box.y + box.height * 0.15);
    await hostPage.mouse.down();
    await hostPage.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.85, { steps: 8 });
    await hostPage.mouse.up();

    await waitUntil(
      () => hostPage.evaluate(() => !document.querySelector('[data-testid="wb-btn-undo"]')?.disabled),
      5000,
      'Undo button did not become enabled after drawing whiteboard strokes'
    );
    await hostPage.click('[data-testid="wb-btn-undo"]');
    await waitUntil(
      () => hostPage.evaluate(() => !document.querySelector('[data-testid="wb-btn-redo"]')?.disabled),
      4000,
      'Redo button did not become enabled after undo'
    );
    await hostPage.click('[data-testid="wb-btn-redo"]');
    await hostPage.click('[data-testid="wb-btn-sync-robots"]');

    const wbStorageCheck = await hostPage.evaluate((eid) => {
      const raw = localStorage.getItem(`sp27_whiteboard_v1_${eid}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        keys: Object.keys(parsed || {}),
        rawLen: raw.length
      };
    }, eventId);
    assert(wbStorageCheck && wbStorageCheck.rawLen > 40, 'Whiteboard state must persist in sp27_whiteboard_v1_<eventId>');

    // Reload and verify whiteboard state persists
    await navigatePageWithRetry(hostPage, hostPage.url());
    await switchToTab(hostPage, 'whiteboard');
    await hostPage.waitForSelector('[data-testid="tactical-whiteboard-view"]', { visible: true });
    await hostPage.click('[data-testid="wb-phase-teleop"]');
    const redoOrUndoAvailableAfterReload = await hostPage.evaluate((eid) => {
      const raw = localStorage.getItem(`sp27_whiteboard_v1_${eid}`);
      return Boolean(raw && raw.includes('teleop'));
    }, eventId);
    assert(redoOrUndoAvailableAfterReload, 'Whiteboard teleop strokes must survive page reload');

    // -------------------------------------------------------------------------
    // Phase 6: Fullscreen Mode, .pitbox.json Export/Import/Rejection & Cleanup
    // -------------------------------------------------------------------------
    console.log('[Phase 6] Testing Fullscreen display, .pitbox.json export/import/validation & cleanup...');
    await switchToTab(hostPage, 'pitbox');
    await hostPage.waitForSelector('[data-testid="pitbox-view"]', { visible: true });

    await hostPage.click('[data-testid="pitbox-fullscreen-btn"]');
    await hostPage.waitForSelector('[data-testid="pitbox-fullscreen-layout"]', { visible: true });
    await hostPage.click('[data-testid="pitbox-exit-fullscreen-btn"]');
    await hostPage.waitForSelector('[data-testid="battery-manager-panel"]', { visible: true });

    // Export .pitbox.json
    const existingPitFiles = new Set(fs.readdirSync(tempDownloadDir));
    const pitToolBtns = await hostPage.$$('.pitbox-actions-group .btn-pitbox-tool');
    await pitToolBtns[1].click(); // Export button
    const exportedPkgPath = await waitForNewFile(tempDownloadDir, '.pitbox.json', existingPitFiles, 10000);
    const pkgJson = JSON.parse(fs.readFileSync(exportedPkgPath, 'utf8'));
    assert.strictEqual(pkgJson.format, 'SCOUTING_PRO_27_PITBOX', 'Exported .pitbox.json must declare SCOUTING_PRO_27_PITBOX format');
    assert.strictEqual(pkgJson.version, 1, 'Exported .pitbox.json must declare version 1');
    assert.strictEqual(pkgJson.eventMeta?.teamNumber, 12345, 'Exported .pitbox.json must capture target teamNumber');
    assert(Array.isArray(pkgJson.joints) && Array.isArray(pkgJson.presets), 'Exported .pitbox.json must include joints and presets arrays');

    // Reject corrupt and invalid-schema .pitbox.json without wiping state
    const corruptPath = path.join(tempDownloadDir, 'corrupt.pitbox.json');
    fs.writeFileSync(corruptPath, '{not-valid-json', 'utf8');
    const pkgInput = await hostPage.$('.pitbox-actions-group input[type="file"]');
    await pkgInput.uploadFile(corruptPath);
    await new Promise((r) => setTimeout(r, 300));
    const wrongFormatPath = path.join(tempDownloadDir, 'wrong-format.pitbox.json');
    fs.writeFileSync(wrongFormatPath, JSON.stringify({ format: 'UNKNOWN', version: 99 }), 'utf8');
    await pkgInput.uploadFile(wrongFormatPath);
    await new Promise((r) => setTimeout(r, 300));
    const countAfterCorrupt = await hostPage.evaluate(
      () => document.querySelectorAll('.battery-item').length
    );
    assert(countAfterCorrupt >= 3, 'Corrupt or invalid-schema .pitbox.json import must not wipe existing batteries');

    // Mutate valid exported package & import it back
    pkgJson.robotDisplayName = 'Apex Vortex Imported';
    pkgJson.modelUnit = 'm';
    const modifiedPkgPath = path.join(tempDownloadDir, 'modified.pitbox.json');
    fs.writeFileSync(modifiedPkgPath, JSON.stringify(pkgJson, null, 2), 'utf8');
    await pkgInput.uploadFile(modifiedPkgPath);

    await waitUntil(
      () => hostPage.evaluate((eid) => {
        const val = document.querySelector('.pitbox-identity-group .robot-name-input')?.value;
        const stored = localStorage.getItem(`sp27_pitbox_local_v1_${eid}`) || '';
        return val === 'Apex Vortex Imported' && stored.includes('Apex Vortex Imported');
      }, eventId),
      8000,
      'Modified .pitbox.json import did not update PitBox robotDisplayName & storage'
    );

    // Delete event from Dashboard
    await hostPage.$eval('button.btn-back', (b) => b.click());
    await hostPage.waitForSelector('.event-card', { visible: true, timeout: 8000 });
    await hostPage.evaluate((name) => {
      const card = Array.from(document.querySelectorAll('.event-card')).find((c) => c.textContent?.includes(name));
      if (!card) throw new Error(`Dashboard event card not found for ${name}`);
      card.querySelector('.btn-card-delete').click();
    }, EVENT_NAME);
    const confirmSel = '.confirm-modal-card .confirm-actions .confirm-btn.btn-danger, .confirm-modal-card .confirm-actions .confirm-btn.btn-primary';
    await hostPage.waitForSelector(confirmSel, { visible: true, timeout: 6000 });
    await hostPage.$eval(confirmSel, (el) => el.click());
    await waitUntil(
      () => hostPage.evaluate((name, eid) => {
        const hasCard = Array.from(document.querySelectorAll('.event-card')).some((c) => c.textContent?.includes(name));
        const pitStored = localStorage.getItem(`sp27_pitbox_local_v1_${eid}`);
        return !hasCard && pitStored === null;
      }, EVENT_NAME, eventId),
      8000,
      async () => {
        const snap = await hostPage.evaluate((name, eid) => ({
          cards: Array.from(document.querySelectorAll('.event-card')).map((c) => c.textContent?.trim()),
          modalOpen: Boolean(document.querySelector('.confirm-modal-card')),
          pitStored: localStorage.getItem(`sp27_pitbox_local_v1_${eid}`)
        }), EVENT_NAME, eventId);
        return `Deleted event card/storage not cleared: ${JSON.stringify(snap)}`;
      }
    );

    cluster.assertNoUnexpectedErrors([hostPage], { allowConsolePatterns: [/WakeLock/i] });
    cluster.assertNoUnexpectedErrors([scoutPage], {
      allowConsolePatterns: [
        /WakeLock/i,
        /WebSocket connection to 'ws:\/\/127\.0\.0\.2/i,
        /Failed to load resource.*404|status of 404|ERR_INTERNET_DISCONNECTED/i
      ]
    });
    console.log('=== [E2E] Pit Hub & Whiteboard Sync suite PASSED! ===');
  } finally {
    if (prevFtcBaseUrl === undefined) {
      delete process.env.FTC_API_BASE_URL;
    } else {
      process.env.FTC_API_BASE_URL = prevFtcBaseUrl;
    }
    await cluster.cleanupAll();
    if (mockFtcServer) {
      await mockFtcServer.close().catch(() => {});
    }
    fs.rmSync(tempDownloadDir, { recursive: true, force: true });
    fs.rmSync(hostTmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  if (globalThis.__lastSwapDebug) {
    console.error('[LastSwapDebug]', JSON.stringify(globalThis.__lastSwapDebug));
  }
  console.error('[E2E FAILURE]', err);
  process.exit(1);
});
