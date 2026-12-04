import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { E2EClusterManager, allocateFreePort, ensureE2eBuildArtifacts } from './helpers/e2eBackendManager.js';
import {
  createEventViaUi,
  enterExistingEventCardViaUi,
  fetchBackendJson,
  joinEventViaUi,
  logoutViaUi,
  navigatePageWithRetry,
  robustLogin,
  submitMatchRecordViaUi,
  switchToTab,
  waitForConnectedWithSas
} from './helpers/e2eUiActions.js';
import { startMockFtcApiServer } from './helpers/e2eMockFtcServer.js';

const EVENT_NAME = `WorkflowSync-${Date.now().toString(36)}`;
const FTC_YEAR = 2026;
const FTC_CODE = 'USNYLI';

function buildMockQualMatches() {
  const now = Date.now();
  const iso = (deltaMin) => new Date(now + deltaMin * 60_000).toISOString();
  const baseRows = [
    { num: 1, r1: 12345, r2: 27570, b1: 5432, b2: 11111, red: 90, blue: 70 },
    { num: 2, r1: 12345, r2: 11111, b1: 27570, b2: 33333, red: 80, blue: 60 },
    { num: 3, r1: 27570, r2: 33333, b1: 5432, b2: 11111, red: 75, blue: 65 },
    { num: 4, r1: 12345, r2: 5432, b1: 27570, b2: 11111, red: 88, blue: 82 },
    { num: 5, r1: 12345, r2: 33333, b1: 27570, b2: 5432, red: null, blue: null }
  ];
  return baseRows.map((row) => ({
    matchNumber: row.num,
    tournamentLevel: 'QUALIFICATION',
    description: `Qualification ${row.num}`,
    scheduledStartTime: iso(row.num * 12),
    actualStartTime: row.red !== null ? iso(row.num * 12 - 120) : null,
    postResultTime: row.red !== null ? iso(row.num * 12 - 115) : null,
    scoreRedFinal: row.red,
    scoreRedFoul: 0,
    scoreRedAuto: row.red !== null ? 25 : null,
    scoreBlueFinal: row.blue,
    scoreBlueFoul: 0,
    scoreBlueAuto: row.blue !== null ? 20 : null,
    teams: [
      { teamNumber: row.r1, station: 'Red1', onField: true },
      { teamNumber: row.r2, station: 'Red2', onField: true },
      { teamNumber: row.b1, station: 'Blue1', onField: true },
      { teamNumber: row.b2, station: 'Blue2', onField: true }
    ]
  }));
}

function buildMockPlayoffMatches() {
  const now = Date.now();
  return [
    {
      matchNumber: 1,
      series: 1,
      tournamentLevel: 'PLAYOFF',
      description: 'Semifinal 1 Match 1',
      scheduledStartTime: new Date(now + 90 * 60_000).toISOString(),
      actualStartTime: null,
      postResultTime: null,
      scoreRedFinal: 105,
      scoreRedFoul: 0,
      scoreRedAuto: 30,
      scoreBlueFinal: 88,
      scoreBlueFoul: 0,
      scoreBlueAuto: 22,
      teams: [
        { teamNumber: 12345, station: 'Red1', onField: true },
        { teamNumber: 27570, station: 'Red2', onField: true },
        { teamNumber: 5432, station: 'Blue1', onField: true },
        { teamNumber: 11111, station: 'Blue2', onField: true }
      ]
    }
  ];
}

async function startMockOpenAiServer() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = req.url || '/';
      const rawBody = Buffer.concat(chunks).toString('utf8');
      if (url.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-gpt-4o-mini', object: 'model' }] }));
        return;
      }
      if (url.includes('/chat/completions')) {
        requests.push({ url, body: rawBody ? JSON.parse(rawBody) : null });
        const content = [
          'Added fast-cycle tag for #12345.',
          '',
          '```sp27-action',
          '{"actions":[{"type":"add_tag","teamNumber":12345,"tag":"ai-fast-cycle","color":"green"}]}',
          '```'
        ].join('\n');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        const chunkPayload = {
          id: 'chatcmpl-mock-1',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 35, total_tokens: 155 }
        };
        res.write(`data: ${JSON.stringify(chunkPayload)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Unhandled mock OpenAI path: ${url}` }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function waitUntil(fn, timeoutMs = 10000, messageOrFactory = 'Timed out') {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const ok = await fn();
      if (ok) return ok;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const msg = typeof messageOrFactory === 'function' ? await messageOrFactory() : messageOrFactory;
  if (lastErr) throw new Error(`${msg}: ${lastErr.message}`);
  throw new Error(`Timed out after ${timeoutMs}ms: ${msg}`);
}

async function setInputValue(page, selector, val, index = 0) {
  await page.waitForSelector(selector, { visible: true, timeout: 10000 });
  const els = await page.$$(selector);
  const el = els[index];
  assert(el, `Expected element at index ${index} for selector "${selector}", found ${els.length}`);
  await page.evaluate((node) => {
    node.scrollIntoView({ block: 'center' });
    node.focus();
  }, el);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await page.evaluate((node) => {
    node.value = '';
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, el);
  if (val !== '') {
    await el.type(String(val));
  }
}

async function waitForNewFile(dirPath, suffix, previousSet, timeoutMs = 10000) {
  let matched = null;
  await waitUntil(
    () => {
      const files = fs.readdirSync(dirPath).filter((f) => f.endsWith(suffix) && !previousSet.has(f) && !f.endsWith('.crdownload'));
      if (files.length > 0) {
        matched = path.join(dirPath, files[0]);
        return fs.statSync(matched).size > 0;
      }
      return false;
    },
    timeoutMs,
    `Expected downloaded file ending in "${suffix}" in ${dirPath}`
  );
  return matched;
}

async function confirmDialog(page) {
  const confirmSel = '.confirm-modal-card .confirm-actions .confirm-btn.btn-danger, .confirm-modal-card .confirm-actions .confirm-btn.btn-primary';
  await page.waitForSelector(confirmSel, { visible: true, timeout: 6000 });
  await page.$eval(confirmSel, (btn) => btn.click());
  await waitUntil(
    () => page.evaluate(() => !document.querySelector('.confirm-modal-card')),
    5000,
    'ConfirmModal did not close after confirm click'
  );
}

async function setupDownloadDir(page, dirPath) {
  const client = await page.createCDPSession();
  await client.send('Page.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: dirPath
  });
}

async function run() {
  console.log('=== [E2E] Core User Workflows, Permissions, Custom Fields, Conflicts & AI H2 Persistence ===');
  ensureE2eBuildArtifacts();
  const cluster = new E2EClusterManager('workflows-and-sync');
  const prevFtcBaseUrl = process.env.FTC_API_BASE_URL;
  const hostTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp27-e2e-wf-host-'));
  const tempDownloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp27-e2e-wf-dl-'));
  let mockFtcServer = null;
  let mockOpenAiServer = null;

  try {
    mockFtcServer = await startMockFtcApiServer({
      season: FTC_YEAR,
      eventCode: FTC_CODE,
      eventName: 'Long Island Qualifier',
      qualSchedule: buildMockQualMatches(),
      playoffSchedule: buildMockPlayoffMatches(),
      teams: [
        { teamNumber: 12345, nameShort: 'Vortex Prime', city: 'Stony Brook', stateProv: 'NY' },
        { teamNumber: 27570, nameShort: 'BearBots', city: 'New York', stateProv: 'NY' },
        { teamNumber: 5432, nameShort: 'Iron Lions', city: 'Albany', stateProv: 'NY' },
        { teamNumber: 11111, nameShort: 'Quantum', city: 'Buffalo', stateProv: 'NY' },
        { teamNumber: 33333, nameShort: 'Nova', city: 'Rochester', stateProv: 'NY' }
      ],
      rankings: [
        { rank: 1, teamNumber: 12345, teamName: 'Vortex Prime', sortOrder1: 2.0, matchesPlayed: 3 },
        { rank: 2, teamNumber: 27570, teamName: 'BearBots', sortOrder1: 1.5, matchesPlayed: 3 },
        { rank: 3, teamNumber: 5432, teamName: 'Iron Lions', sortOrder1: 1.0, matchesPlayed: 3 }
      ]
    });
    process.env.FTC_API_BASE_URL = mockFtcServer.baseUrl;
    mockOpenAiServer = await startMockOpenAiServer();

    await cluster.startLocalMqttBroker();
    const hostPort = await allocateFreePort();
    const staticPort = await allocateFreePort();

    await cluster.startBackend({ name: 'hostWf', port: hostPort, tmpDir: hostTmpDir });
    const staticUrl = await cluster.startStaticClientServer(staticPort);
    const hostUrl = `http://localhost:${hostPort}`;

    const hostLaunch = await cluster.launchBrowser({ name: 'hostWf', index: 0 });
    const scoutLaunch = await cluster.launchBrowser({ name: 'scoutWf', index: 1 });
    const hostPage = hostLaunch.page;
    const scoutPage = scoutLaunch.page;
    await hostPage.setViewport({ width: 1400, height: 900 });
    await scoutPage.setViewport({ width: 1400, height: 900 });
    await setupDownloadDir(hostPage, tempDownloadDir);

    // -------------------------------------------------------------------------
    // Phase 1: Auth Rejection & Re-Login + .event Package & Delete/Import Isolation
    // -------------------------------------------------------------------------
    console.log('[Phase 1] Testing Auth rejection/re-login, .event package export & delete/import isolation...');
    await navigatePageWithRetry(hostPage, hostUrl);
    await setInputValue(hostPage, '#password', '');
    await robustLogin(hostPage, 'wf_host_e2e', 'Pass1234!');

    // Logout, verify wrong password is rejected, then re-login as existing user
    await logoutViaUi(hostPage);
    await setInputValue(hostPage, '#username', 'wf_host_e2e');
    await setInputValue(hostPage, '#password', 'WrongPass999!');
    await hostPage.click('button[type="submit"]');
    await waitUntil(
      () => hostPage.evaluate(() => {
        const hasErrToast = Boolean(document.querySelector('.toast-pill.toast-error, .error-msg'));
        const notOnDashboard = !window.location.hash.includes('/dashboard');
        const storedUser = JSON.parse(localStorage.getItem('scoutingpro-user') || 'null');
        return hasErrToast && notOnDashboard && !storedUser?.token;
      }),
      8000,
      'Wrong password login did not show .toast-pill.toast-error on LoginView'
    );
    cluster.clearPageErrors([hostPage]); // Expected 401 console error from bad password

    await setInputValue(hostPage, '#password', '');
    await robustLogin(hostPage, 'wf_host_e2e', 'Pass1234!');

    const created = await createEventViaUi(hostPage, EVENT_NAME);
    const eventId = created?.eventId || await hostPage.evaluate(() => window.__sp27E2eBridge.getEventId());
    const inviteCode = created?.eventCode || created?.inviteCode;
    assert(eventId && inviteCode, 'Host must obtain valid eventId and inviteCode');

    // Export .event package from Host OfflineSyncModal
    const existingFiles = new Set(fs.readdirSync(tempDownloadDir));
    await hostPage.click('.offline-sync-btn');
    await hostPage.waitForSelector('.offline-sync-modal', { visible: true, timeout: 8000 });
    await hostPage.click('.offline-sync-modal .btn-action.secondary');
    const eventPkgPath = await waitForNewFile(tempDownloadDir, '.event', existingFiles, 10000);
    const eventPkg = JSON.parse(fs.readFileSync(eventPkgPath, 'utf8'));
    assert.strictEqual(eventPkg.event?.inviteCode, inviteCode, 'Exported .event package must match inviteCode');
    await hostPage.click('.offline-sync-modal .btn-close');
    await waitUntil(() => hostPage.evaluate(() => !document.querySelector('.offline-sync-modal')), 5000);

    // Join Scout on static client
    await navigatePageWithRetry(scoutPage, staticUrl);
    await robustLogin(scoutPage, 'wf_scout_e2e', 'ScoutPass!');
    await joinEventViaUi(scoutPage, inviteCode, [hostPage, scoutPage]);
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    // Delete card on Scout Dashboard -> verify Host H2 unaffected -> re-import .event on Scout Dashboard
    await scoutPage.$eval('button.btn-back', (b) => b.click());
    await scoutPage.waitForSelector('.event-card', { visible: true, timeout: 8000 });
    await scoutPage.evaluate((name) => {
      const card = Array.from(document.querySelectorAll('.event-card')).find((c) => c.textContent?.includes(name));
      card.querySelector('.btn-card-delete').click();
    }, EVENT_NAME);
    await confirmDialog(scoutPage);
    await waitUntil(
      () => scoutPage.evaluate((name) => !Array.from(document.querySelectorAll('.event-card')).some((c) => c.textContent?.includes(name)), EVENT_NAME),
      8000,
      'Deleted card did not disappear from Scout Dashboard'
    );

    const hostToken = await hostPage.evaluate(() => JSON.parse(localStorage.getItem('scoutingpro-user') || '{}').token);
    const hostEvents = await fetchBackendJson(hostPort, '/api/events', hostToken);
    assert(Array.isArray(hostEvents) && hostEvents.some((e) => e.id === eventId), 'Host backend H2 event must remain intact after Scout local delete');

    const dashImportInput = await scoutPage.$('input[type="file"][accept*=".event"]');
    await dashImportInput.uploadFile(eventPkgPath);
    // DashboardView.onEventFileSelected imports pkg and immediately calls enterEvent(targetEvent)
    await scoutPage.waitForSelector('.event-code strong, .connection-status, .status-pill', { timeout: 15000 });
    await waitUntil(
      () => scoutPage.evaluate((name) => (document.body.textContent || '').includes(name), EVENT_NAME),
      8000,
      'Imported .event file did not enter EventView with matching event name'
    );
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    // -------------------------------------------------------------------------
    // Phase 2: Official FTC Schedule Sync (incl PLAYOFF), Batch Assign/Unassign & Audit Discrepancy
    // -------------------------------------------------------------------------
    console.log('[Phase 2] Testing Official FTC sync (Qual + Playoff), batch assign/unassign, Audit modal & clear...');
    await switchToTab(hostPage, 'scouts');
    await setInputValue(hostPage, '.settings-form input[type="number"]', FTC_YEAR);
    await setInputValue(hostPage, '.settings-form input[type="text"]', FTC_CODE);
    await hostPage.click('.settings-form .btn-primary');
    await hostPage.waitForSelector('.ftc-bound-status-card', { visible: true, timeout: 10000 });

    await switchToTab(hostPage, 'schedule');
    await hostPage.waitForSelector('.btn-tool.primary, .btn-empty-import', { visible: true, timeout: 8000 });
    await hostPage.waitForSelector('.btn-tool.primary, .btn-empty-import', { visible: true, timeout: 8000 });
    await hostPage.click('.btn-tool.primary, .btn-empty-import');
    await hostPage.waitForSelector('.ftc-bound-card .btn-primary-action:not([disabled])', { visible: true, timeout: 8000 });
    await hostPage.click('.ftc-bound-card .btn-primary-action');

    await waitUntil(
      () => hostPage.evaluate(() => {
        const badges = Array.from(document.querySelectorAll('tr.match-row .match-badge')).map((b) => b.textContent?.trim());
        return badges.length === 6 && badges.some((b) => b?.startsWith('P1'));
      }),
      10000,
      'Host schedule must display 5 Qual + 1 Playoff match after FTC sync'
    );

    // Verify CRDT syncs Qual + Playoff schedule to Scout
    await switchToTab(scoutPage, 'schedule');
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const badges = Array.from(document.querySelectorAll('tr.match-row .match-badge')).map((b) => b.textContent?.trim());
        return badges.length === 6 && badges.some((b) => b?.startsWith('P1'));
      }),
      12000,
      'Scout schedule did not receive 6 Official Qual+Playoff rows via CRDT'
    );

    // Host batch selects Q1 + Q2 and batch assigns wf_scout_e2e
    await hostPage.evaluate(() => {
      const rows = document.querySelectorAll('tr.match-row');
      rows[0].click();
      rows[1].click();
    });
    await hostPage.waitForSelector('.bulk-action-bar .scout-assign-chip:not(.unassign-chip)', { visible: true, timeout: 5000 });
    await hostPage.evaluate(() => {
      const chip = Array.from(document.querySelectorAll('.bulk-action-bar .scout-assign-chip:not(.unassign-chip)'))
        .find((c) => c.textContent?.includes('wf_scout_e2e'));
      if (!chip) throw new Error('Scout chip not found in bulk-action-bar');
      chip.click();
    });

    // Scout sees Go Scout on Q1 -> launches Q1 into ScoutingForm & submits 0-pt divergent score
    await waitUntil(
      () => scoutPage.evaluate(() => Boolean(document.querySelector('tr.match-row .btn-go-scout'))),
      10000,
      'Scout did not receive batch match assignment via CRDT'
    );
    await scoutPage.$eval('tr.match-row .btn-go-scout', (b) => b.click());
    await scoutPage.waitForSelector('.btn-submit', { visible: true, timeout: 8000 });
    await scoutPage.click('.btn-submit');
    await scoutPage.waitForSelector('.submit-status-msg:not(.error)', { visible: true, timeout: 8000 });

    // Host sees Q1 discrepancy & opens ScheduleAuditModal + clicks Locate
    await switchToTab(hostPage, 'schedule');
    await waitUntil(
      () => hostPage.evaluate(() => Boolean(document.querySelector('.discrepancy-pill'))),
      10000,
      'ScheduleManager did not surface FTC discrepancy pill for divergent Q1 score'
    );
    await hostPage.click('.btn-tool.audit-btn');
    await hostPage.waitForSelector('.audit-modal .discrepancy-card', { visible: true, timeout: 6000 });
    await hostPage.$eval('.audit-modal .discrepancy-card .btn-locate', (b) => b.click());
    await waitUntil(() => hostPage.evaluate(() => !document.querySelector('.audit-modal')), 5000);

    // Host batch-unassigns Q1 & clears schedule -> verify clear syncs to Scout -> re-import FTC schedule
    await hostPage.$eval('tr.match-row', (r) => r.click());
    await hostPage.waitForSelector('.bulk-action-bar .unassign-chip', { visible: true, timeout: 5000 });
    await hostPage.$eval('.bulk-action-bar .unassign-chip', (c) => c.click());
    await hostPage.click('.schedule-toolbar .btn-tool.danger');
    await confirmDialog(hostPage);
    await waitUntil(
      async () => {
        const hLen = await hostPage.evaluate(() => document.querySelectorAll('tr.match-row').length);
        const sLen = await scoutPage.evaluate(() => document.querySelectorAll('tr.match-row').length);
        return hLen === 0 && sLen === 0;
      },
      10000,
      'Schedule clear did not sync across Host and Scout'
    );
    await hostPage.waitForSelector('.btn-tool.primary, .btn-empty-import', { visible: true, timeout: 8000 });
    await hostPage.click('.btn-tool.primary, .btn-empty-import');
    await hostPage.waitForSelector('.ftc-bound-card .btn-primary-action:not([disabled])', { visible: true, timeout: 8000 });
    await hostPage.click('.ftc-bound-card .btn-primary-action');
    await waitUntil(
      () => hostPage.evaluate(() => document.querySelectorAll('tr.match-row').length === 6),
      10000,
      'Official FTC schedule did not re-import cleanly'
    );

    // -------------------------------------------------------------------------
    // Phase 3: Custom Fields & TEAM Formula Validation (UI + Backend 400) + CRDT Sync
    // -------------------------------------------------------------------------
    console.log('[Phase 3] Testing Custom Fields, TEAM formula validation, Rankings custom columns & deletion sync...');
    await switchToTab(hostPage, 'scouts');
    await hostPage.waitForSelector('.settings-panel', { visible: true, timeout: 8000 });
    await hostPage.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('.settings-panel button')).find((b) => b.textContent?.includes('tune'));
      if (!btn) throw new Error('Custom Fields manage button not found');
      btn.click();
    });
    await hostPage.waitForSelector('.cf-tabs .cf-tab-btn', { visible: true, timeout: 6000 });

    // 3a: Validate invalid formula rejection in UI & HTTP 400 on backend
    await hostPage.evaluate(() => document.querySelectorAll('.cf-tabs .cf-tab-btn')[2].click());
    await hostPage.click('.cf-modal-card .btn-create-field');
    await hostPage.waitForSelector('.cf-modal-card .formula-textarea', { visible: true, timeout: 5000 });
    const badFormulaInputs = await hostPage.$$('.cf-modal-card .form-group input[type="text"]');
    await badFormulaInputs[0].type('Bad Formula');
    await setInputValue(hostPage, '.cf-modal-card .formula-textarea', 'cf.missing_metric + *');
    await hostPage.waitForSelector('.cf-modal-card .formula-status-badge.is-error', { visible: true, timeout: 5000 });
    await hostPage.click('.cf-modal-card .btn-save');
    assert(await hostPage.$('.cf-modal-card .formula-textarea'), 'Invalid formula save must stay in builder instead of saving');

    const badCycleResp = await hostPage.evaluate(async (eid, tok) => {
      const res = await fetch(`/api/events/${eid}/custom-fields`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          target: 'TEAM',
          phase: 'overall',
          name: 'Bad Self Cycle',
          fieldKey: 'bad_cycle',
          fieldType: 'formula',
          formulaExpr: 'formula.bad_cycle + 1'
        })
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    }, eventId, hostToken);
    assert.strictEqual(badCycleResp.status, 400, `Backend must reject self-referential TEAM formula with 400, got ${badCycleResp.status}`);
    assert.strictEqual(badCycleResp.body?.errorCode, 'CIRCULAR_DEPENDENCY', 'Expected CIRCULAR_DEPENDENCY errorCode');
    cluster.clearPageErrors([hostPage]); // Clear expected 400 console error from intentionally invalid API request

    // Back out to list and create MATCH field "Penalty Saves" + scratch field "Temp Metric" + TEAM formula "Save Impact"
    await hostPage.evaluate(() => {
      const cancelBtn = document.querySelector('.cf-modal-card .cf-drawer-actions .btn-cancel, .cf-modal-card .builder-header .btn-back');
      if (cancelBtn) cancelBtn.click();
    });
    await waitUntil(() => hostPage.evaluate(() => !document.querySelector('.cf-modal-card .formula-textarea')), 5000);
    await hostPage.evaluate(() => document.querySelectorAll('.cf-tabs .cf-tab-btn')[0].click());

    // Create MATCH number field: penalty_saves
    await hostPage.click('.cf-modal-card .btn-create-field');
    await hostPage.waitForSelector('.cf-modal-card .type-choice-btn', { visible: true, timeout: 5000 });
    let inputs = await hostPage.$$('.cf-modal-card .form-group input[type="text"]');
    await inputs[0].type('Penalty Saves');
    await inputs[2].type('penalty_saves');
    await hostPage.evaluate(() => document.querySelectorAll('.cf-modal-card .type-choice-btn')[1].click()); // number
    await hostPage.click('.cf-modal-card .btn-save');
    await waitUntil(
      () => hostPage.evaluate(() => Array.from(document.querySelectorAll('.cf-card')).some((c) => c.textContent?.includes('penalty_saves'))),
      6000,
      'Created penalty_saves field did not appear'
    );

    // Create scratch MATCH field: temp_metric (for deletion sync test)
    await hostPage.click('.cf-modal-card .btn-create-field');
    await hostPage.waitForSelector('.cf-modal-card .type-choice-btn', { visible: true, timeout: 5000 });
    inputs = await hostPage.$$('.cf-modal-card .form-group input[type="text"]');
    await inputs[0].type('Temp Metric');
    await inputs[2].type('temp_metric');
    await hostPage.click('.cf-modal-card .btn-save');
    await waitUntil(
      () => hostPage.evaluate(() => Array.from(document.querySelectorAll('.cf-card')).some((c) => c.textContent?.includes('temp_metric'))),
      6000,
      'Created temp_metric field did not appear'
    );

    // Create TEAM formula: save_impact = cf.penalty_saves * 2
    await hostPage.evaluate(() => document.querySelectorAll('.cf-tabs .cf-tab-btn')[2].click());
    await hostPage.click('.cf-modal-card .btn-create-field');
    await hostPage.waitForSelector('.cf-modal-card .formula-textarea', { visible: true, timeout: 5000 });
    inputs = await hostPage.$$('.cf-modal-card .form-group input[type="text"]');
    await inputs[0].type('Save Impact');
    await inputs[2].type('save_impact');
    await setInputValue(hostPage, '.cf-modal-card .formula-textarea', 'cf.penalty_saves * 2');
    await hostPage.waitForSelector('.cf-modal-card .formula-status-badge.is-valid', { visible: true, timeout: 5000 });
    await hostPage.click('.cf-modal-card .btn-save');
    await waitUntil(
      () => hostPage.evaluate(() => Array.from(document.querySelectorAll('.cf-card')).some((c) => c.textContent?.includes('save_impact'))),
      6000,
      'Created save_impact formula did not appear'
    );

    // Edit penalty_saves name -> Net Saves before closing
    await hostPage.evaluate(() => document.querySelectorAll('.cf-tabs .cf-tab-btn')[0].click());
    await hostPage.waitForSelector('.cf-card .edit-btn', { visible: true, timeout: 5000 });
    await hostPage.evaluate(() => {
      const card = Array.from(document.querySelectorAll('.cf-card')).find((c) => c.textContent?.includes('penalty_saves'));
      if (!card) throw new Error('penalty_saves card not found for edit');
      card.querySelector('.edit-btn').click();
    });
    await hostPage.waitForSelector('.cf-modal-card .btn-save', { visible: true, timeout: 5000 });
    await setInputValue(hostPage, '.cf-modal-card .form-group input[type="text"]', 'Net Saves');
    await hostPage.click('.cf-modal-card .btn-save');
    await waitUntil(
      () => hostPage.evaluate(() => Array.from(document.querySelectorAll('.cf-card')).some((c) => c.textContent?.includes('Net Saves'))),
      6000,
      'Edited Net Saves custom field did not update'
    );

    // Delete temp_metric while leaving Net Saves & Save Impact
    await hostPage.evaluate(() => {
      const card = Array.from(document.querySelectorAll('.cf-card')).find((c) => c.textContent?.includes('temp_metric'));
      card.querySelector('.del-btn').click();
    });
    await confirmDialog(hostPage);
    await waitUntil(
      () => hostPage.evaluate(() => !Array.from(document.querySelectorAll('.cf-card')).some((c) => c.textContent?.includes('temp_metric'))),
      6000,
      'Deleted temp_metric field remained in modal'
    );
    await hostPage.click('.cf-modal-header .btn-close');

    // Verify Scout ScoutingForm receives Net Saves (and NOT deleted temp_metric) via CRDT
    await switchToTab(scoutPage, 'scout');
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const text = document.body.textContent || '';
        return text.includes('Net Saves') && !text.includes('Temp Metric');
      }),
      10000,
      'Scout ScoutingForm did not reflect live CRDT custom field creation + deletion'
    );

    // Scout submits valid (non-broken) Q2 for Team 12345 with Net Saves = 3, plus broken Q5 for Team 12345
    await scoutPage.waitForSelector('input[placeholder="1-999"]', { visible: true, timeout: 8000 });
    await setInputValue(scoutPage, 'input[inputmode="numeric"]', 2, 0);
    await setInputValue(scoutPage, 'input[inputmode="numeric"]', 12345, 1);
    await scoutPage.evaluate(() => {
      const span = Array.from(document.querySelectorAll('.spdt-labels span')).find((el) => {
        const txt = (el.textContent || '').trim().toLowerCase();
        return txt.includes('red') || txt.includes('红');
      });
      if (!span) throw new Error('Red alliance toggle span not found on ScoutingForm');
      span.click();

      const cfContainers = document.querySelectorAll('.custom-fields-section .number-stepper-container');
      const targetContainer = cfContainers[cfContainers.length - 1];
      const incBtn = targetContainer?.querySelector('.btn-inc');
      if (incBtn) {
        incBtn.click();
        incBtn.click();
        incBtn.click();
      } else {
        const numInputs = document.querySelectorAll('.number-stepper-container .stepper-input');
        if (numInputs.length === 0) throw new Error('Expected custom number stepper input on ScoutingForm');
        const target = numInputs[numInputs.length - 1];
        target.value = '3';
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const brokenCheckbox = document.querySelector('.is-broken-card input[type="checkbox"]');
      if (brokenCheckbox?.checked) brokenCheckbox.click();
    });
    await scoutPage.click('.btn-submit');
    await scoutPage.waitForSelector('.submit-status-msg', { visible: true, timeout: 8000 });
    let scoutSubmitStatus = await scoutPage.$eval('.submit-status-msg', (el) => ({
      isError: el.classList.contains('error'),
      text: (el.textContent || '').trim()
    }));
    assert.strictEqual(scoutSubmitStatus.isError, false, `Scout Q2 submit failed: ${scoutSubmitStatus.text}`);

    // Now submit Q5 with isBroken = true for Team 12345 (tests breakdown badge + broken-match exclusion in formula agg)
    await setInputValue(scoutPage, 'input[inputmode="numeric"]', 5, 0);
    await setInputValue(scoutPage, 'input[inputmode="numeric"]', 12345, 1);
    await scoutPage.evaluate(() => {
      const span = Array.from(document.querySelectorAll('.spdt-labels span')).find((el) => {
        const txt = (el.textContent || '').trim().toLowerCase();
        return txt.includes('red') || txt.includes('红');
      });
      span?.click();
      const brokenCheckbox = document.querySelector('.is-broken-card input[type="checkbox"]');
      if (!brokenCheckbox) throw new Error('Expected .is-broken-card checkbox');
      if (!brokenCheckbox.checked) brokenCheckbox.click();
    });
    await scoutPage.click('.btn-submit');
    await scoutPage.waitForSelector('.submit-status-msg', { visible: true, timeout: 8000 });
    scoutSubmitStatus = await scoutPage.$eval('.submit-status-msg', (el) => ({
      isError: el.classList.contains('error'),
      text: (el.textContent || '').trim()
    }));
    assert.strictEqual(scoutSubmitStatus.isError, false, `Scout Q5 broken submit failed: ${scoutSubmitStatus.text}`);

    // Host toggles custom columns on RankingsTable & verifies Save Impact = 6 in Rankings + TeamDetailView
    await switchToTab(hostPage, 'rankings');
    await waitUntil(
      () => hostPage.evaluate(() => Boolean(document.querySelector('.btn-custom-cols')) && Boolean(document.querySelector('[data-team-row="12345"]'))),
      10000,
      'Host RankingsTable did not render Team 12345 or custom columns picker'
    );
    await hostPage.click('.btn-custom-cols');
    await hostPage.waitForSelector('.cols-dropdown-card input[type="checkbox"]', { visible: true, timeout: 5000 });
    await hostPage.click('.cols-dropdown-card .btn-link'); // Select all custom cols
    await waitUntil(
      () => hostPage.evaluate(() => {
        const tableText = document.querySelector('.rankings-panel table thead')?.textContent || '';
        const row = document.querySelector('[data-team-row="12345"]');
        return tableText.includes('Save Impact') && tableText.includes('Net Saves') &&
          Boolean(row && row.textContent?.includes('6') && row.textContent?.includes('3'));
      }),
      6000,
      'RankingsTable custom columns did not display Net Saves (3) and Save Impact (6)'
    );

    await hostPage.click('[data-team-row="12345"] .details-btn');
    await hostPage.waitForSelector('.custom-metrics-card .metric-box', { visible: true, timeout: 8000 });
    const teamDetailCheck = await hostPage.evaluate(() => ({
      boxes: Array.from(document.querySelectorAll('.custom-metrics-card .metric-box')).map((b) => b.textContent?.trim()),
      hasBroken: Boolean(document.querySelector('.broken-badge'))
    }));
    assert(
      teamDetailCheck.boxes.some((txt) => txt?.includes('Save Impact') && txt?.includes('6')),
      `TeamDetailView must display formula metric Save Impact=6, got boxes=${JSON.stringify(teamDetailCheck.boxes)}`
    );
    assert(teamDetailCheck.hasBroken, 'TeamDetailView must render .broken-badge for broken Q5 record');

    // -------------------------------------------------------------------------
    // Phase 4: Permissions, Inline Comment Edit Sync, Match Conflict Resolution & >=3 Match Ban/Unban
    // -------------------------------------------------------------------------
    console.log('[Phase 4] Testing Host/Scout permissions, inline comment sync, match conflict & team ban/unban...');
    // Host edits Scout's Q2 note inline on TeamDetailView (testing Host edit permission + persistence + CRDT)
    await hostPage.$eval('.btn-icon', (b) => b.click());
    await hostPage.waitForSelector('.edit-comment-area .edit-textarea', { visible: true, timeout: 5000 });
    await setInputValue(hostPage, '.edit-comment-area .edit-textarea', 'Host inline note: strong recovery');
    await hostPage.click('.edit-comment-area .btn-save');
    await waitUntil(
      () => hostPage.evaluate(() => !document.querySelector('.edit-comment-area') && (document.body.textContent || '').includes('Host inline note: strong recovery')),
      8000,
      'Inline comment save did not update TeamDetailView'
    );
    await navigatePageWithRetry(hostPage, hostPage.url());
    await hostPage.waitForSelector('.custom-metrics-card', { visible: true, timeout: 10000 });
    assert(
      await hostPage.evaluate(() => (document.body.textContent || '').includes('Host inline note: strong recovery')),
      'Inline comment edit must persist across reload'
    );
    await hostPage.click('button.btn-back');
    await hostPage.waitForSelector('.tab-btn[data-tab="rankings"]', { visible: true, timeout: 8000 });
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    // Verify Scout sees the inline comment note via CRDT on TeamDetailView (HistoryList doesn't render raw notes)
    await switchToTab(scoutPage, 'rankings');
    await scoutPage.waitForSelector('[data-team-row="12345"] .details-btn', { visible: true, timeout: 10000 });
    await scoutPage.click('[data-team-row="12345"] .details-btn');
    await waitUntil(
      () => scoutPage.evaluate(() => (document.body.textContent || '').includes('Host inline note: strong recovery')),
      10000,
      'Scout did not receive Host inline comment edit via CRDT on TeamDetailView'
    );
    await scoutPage.click('button.btn-back');
    await scoutPage.waitForSelector('.tab-btn[data-tab="rankings"]', { visible: true, timeout: 8000 });
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);

    // Host submits Q3 for Team 12345 (so 12345 has Q1, Q2, Q3 = 3 matches >= ban threshold) AND Q4 for Team 5432;
    // Scout also submits Q4 for Team 5432 -> creates 2-scout Match Conflict on Q4 Team 5432!
    await submitMatchRecordViaUi(hostPage, { matchNumber: 3, teamNumber: 12345, alliance: 'Red' });
    await submitMatchRecordViaUi(hostPage, { matchNumber: 4, teamNumber: 5432, alliance: 'Red' });
    await submitMatchRecordViaUi(scoutPage, { matchNumber: 4, teamNumber: 5432, alliance: 'Blue' });

    // Permission check on HistoryList + TeamDetailView:
    // HistoryList: Host sees all records (Host+Scout) all editable; Scout sees only own records (myRecords scoping) all editable.
    await switchToTab(scoutPage, 'history');
    await switchToTab(hostPage, 'history');
    await waitUntil(
      async () => {
        const sPerm = await scoutPage.evaluate(() => {
          const cards = Array.from(document.querySelectorAll('.history-card'));
          const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
          return cards.length >= 4 && cards.every((c) => c.getAttribute('data-scout-id') === u.id && Boolean(c.querySelector('.btn-edit')));
        });
        const hPerm = await hostPage.evaluate(() => {
          const cards = Array.from(document.querySelectorAll('.history-card'));
          const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
          const hasHost = cards.some((c) => c.getAttribute('data-scout-id') === u.id);
          const hasScout = cards.some((c) => c.getAttribute('data-scout-id') !== u.id);
          return cards.length >= 6 && hasHost && hasScout && cards.every((c) => Boolean(c.querySelector('.btn-edit')));
        });
        return sPerm && hPerm;
      },
      12000,
      async () => {
        const dump = await Promise.all([scoutPage, hostPage].map((p) => p.evaluate(() => {
          const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
          return {
            userId: u.id,
            conn: window.__sp27E2eBridge?.getConnectionStatus?.(),
            cards: Array.from(document.querySelectorAll('.history-card')).map((c) => ({
              scoutId: c.getAttribute('data-scout-id'),
              text: (c.querySelector('.card-teams')?.textContent || '').trim(),
              hasEdit: Boolean(c.querySelector('.btn-edit'))
            }))
          };
        })));
        return `HistoryList permission boundary failed: ${JSON.stringify(dump)}`;
      }
    );

    // Also verify TeamDetailView permission: Scout sees Host Q3 card (no .btn-icon) AND own Q2 card (with .btn-icon)
    await switchToTab(scoutPage, 'rankings');
    await scoutPage.waitForSelector('[data-team-row="12345"] .details-btn', { visible: true, timeout: 10000 });
    await scoutPage.click('[data-team-row="12345"] .details-btn');
    await scoutPage.waitForSelector('.match-card', { visible: true, timeout: 8000 });
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const matchCards = Array.from(document.querySelectorAll('.match-card'));
        const ownEditable = matchCards.some((c) => c.querySelector('h3')?.textContent?.includes('#Q2') && Boolean(c.querySelector('.btn-icon')));
        const hostReadOnly = matchCards.some((c) => c.querySelector('h3')?.textContent?.includes('#Q3') && !c.querySelector('.btn-icon'));
        return ownEditable && hostReadOnly;
      }),
      10000,
      'TeamDetailView permission failed (Scout must edit #Q2 .match-card, not Host #Q3 .match-card)'
    );
    await scoutPage.click('button.btn-back');
    await scoutPage.waitForSelector('.tab-btn[data-tab="history"]', { visible: true, timeout: 8000 });
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);
    await switchToTab(scoutPage, 'history');

    // Match conflict check + Host resolution via HistoryList edit (moving Host Q4 5432 -> Team 33333)
    await waitUntil(
      async () => {
        const hConf = await hostPage.evaluate(() => document.querySelectorAll('.history-card.is-conflict-card .conflict-badge').length);
        const sConf = await scoutPage.evaluate(() => document.querySelectorAll('.history-card.is-conflict-card .conflict-badge').length);
        return hConf >= 2 && sConf >= 1;
      },
      10000,
      'Expected Q4 Team 5432 two-scout conflict badges on both Host and Scout'
    );
    await hostPage.evaluate(() => {
      const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
      const card = Array.from(document.querySelectorAll('.history-card.is-conflict-card'))
        .find((c) => c.getAttribute('data-scout-id') === u.id);
      if (!card) throw new Error('Host own conflict card not found');
      card.querySelector('.btn-edit').click();
    });
    await hostPage.waitForSelector('input[placeholder="1-999"]', { visible: true, timeout: 8000 });
    await setInputValue(hostPage, 'input[inputmode="numeric"]', 33333, 1);
    await hostPage.click('.btn-submit');
    await hostPage.waitForSelector('.submit-status-msg:not(.error)', { visible: true, timeout: 8000 });
    await switchToTab(hostPage, 'history');
    await waitUntil(
      async () => {
        const hConf = await hostPage.evaluate(() => document.querySelectorAll('.history-card.is-conflict-card').length);
        const sConf = await scoutPage.evaluate(() => document.querySelectorAll('.history-card.is-conflict-card').length);
        return hConf === 0 && sConf === 0;
      },
      10000,
      'Resolving conflict via HistoryList edit did not clear conflict flags on both peers'
    );

    // Ban Team 12345 (>= 3 matches: Q1, Q2, Q3) -> persist across reload -> ScoutingForm warning -> Unban
    await switchToTab(hostPage, 'rankings');
    await waitUntil(
      () => hostPage.evaluate(() => Boolean(document.querySelector('[data-team-row="12345"] .ban-btn'))),
      8000,
      'Expected .ban-btn on Team 12345 once >= 3 matches recorded'
    );
    await hostPage.click('[data-team-row="12345"] .ban-btn');
    await confirmDialog(hostPage);
    await hostPage.waitForSelector('[data-team-row="12345"] .banned-badge', { visible: true, timeout: 6000 });
    await navigatePageWithRetry(hostPage, hostPage.url());
    await hostPage.waitForSelector('.tab-btn[data-tab="rankings"]', { visible: true, timeout: 10000 });
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage]);
    await switchToTab(hostPage, 'rankings');
    await hostPage.waitForSelector('[data-team-row="12345"] .banned-badge', { visible: true, timeout: 10000 });

    await switchToTab(hostPage, 'scout');
    await hostPage.waitForSelector('input[placeholder="1-999"]', { visible: true, timeout: 8000 });
    await setInputValue(hostPage, 'input[inputmode="numeric"]', 12345, 1);
    await hostPage.waitForSelector('.banned-warning', { visible: true, timeout: 6000 });

    await switchToTab(hostPage, 'rankings');
    await hostPage.waitForSelector('[data-team-row="12345"] .unban-btn', { visible: true, timeout: 8000 });
    await hostPage.click('[data-team-row="12345"] .unban-btn');
    await confirmDialog(hostPage);
    await waitUntil(
      () => hostPage.evaluate(() => !document.querySelector('[data-team-row="12345"] .banned-badge')),
      6000,
      'Unban did not clear .banned-badge'
    );
    await switchToTab(hostPage, 'scout');
    await hostPage.waitForSelector('input[placeholder="1-999"]', { visible: true, timeout: 8000 });
    await setInputValue(hostPage, 'input[inputmode="numeric"]', 12345, 1);
    await waitUntil(() => hostPage.evaluate(() => !document.querySelector('.banned-warning')), 5000);

    // -------------------------------------------------------------------------
    // Phase 5: RenameModal (IDENTITY_MIGRATION), DUPLICATE_NAME Rename Branch, Custom TURN, CSV, Mock AI + H2 Thread & Member Removal
    // -------------------------------------------------------------------------
    console.log('[Phase 5] Testing RenameModal, DUPLICATE_NAME Rename conflict, Custom TURN, CSV, AI Turbo & Member Removal...');

    // 5a: Live RenameModal on Scout -> IDENTITY_MIGRATION -> Host sees new username
    await scoutPage.click('.user-profile-btn');
    await scoutPage.waitForSelector('.rename-modal .username-input:not(.text-transparent)', { visible: true, timeout: 6000 });
    await setInputValue(scoutPage, '.rename-modal .username-input', 'wf_scout_renamed');
    await scoutPage.$eval('.rename-modal .btn-primary', (b) => b.click());
    await waitUntil(
      () => scoutPage.evaluate(() => !document.querySelector('.rename-modal')),
      8000,
      async () => {
        const errInfo = await scoutPage.evaluate(() => ({
          exists: Boolean(document.querySelector('.rename-modal')),
          err: document.querySelector('.rename-modal .alert-banner')?.textContent?.trim(),
          val: document.querySelector('.rename-modal .username-input')?.value,
          btnDisabled: document.querySelector('.rename-modal .btn-primary')?.disabled
        }));
        return `RenameModal did not close cleanly: ${JSON.stringify(errInfo)}`;
      }
    );

    await switchToTab(hostPage, 'scouts');
    await hostPage.waitForSelector('.btn-refresh-scouts', { visible: true, timeout: 8000 });
    await hostPage.click('.btn-refresh-scouts');
    await waitUntil(
      () => hostPage.evaluate(() => Array.from(document.querySelectorAll('.scout-item')).some((el) => el.textContent?.includes('wf_scout_renamed'))),
      10000,
      'Host Scouts panel did not reflect live IDENTITY_MIGRATION rename'
    );

    // 5b: DUPLICATE_NAME Rename Conflict Branch (Peer 2 joins with Host's exact username)
    const peer2Launch = await cluster.launchBrowser({ name: 'peer2Dup', index: 2 });
    const peer2Page = peer2Launch.page;
    await peer2Page.setViewport({ width: 1280, height: 800 });
    await navigatePageWithRetry(peer2Page, staticUrl);
    await robustLogin(peer2Page, 'wf_host_e2e', 'Pass1234!');
    await joinEventViaUi(peer2Page, inviteCode, [hostPage, scoutPage, peer2Page], { waitForConnected: false });

    await peer2Page.waitForSelector('.modal-overlay .modal-card .option-block .input-row input', { visible: true, timeout: 15000 });
    await setInputValue(peer2Page, '.modal-overlay .modal-card .option-block .input-row input', 'wf_peer2_ok');
    await peer2Page.$eval('.modal-overlay .modal-card .btn-primary', (b) => b.click());
    await waitUntil(
      () => peer2Page.evaluate(() => !document.querySelector('.modal-overlay .modal-card .option-block')),
      8000,
      async () => {
        const p2Diag = await peer2Page.evaluate(() => ({
          user: JSON.parse(localStorage.getItem('scoutingpro-user') || 'null'),
          modalText: document.querySelector('.modal-overlay .modal-card')?.textContent?.trim(),
          inputVal: document.querySelector('.modal-overlay .modal-card .option-block .input-row input')?.value,
          btnDisabled: document.querySelector('.modal-overlay .modal-card .btn-primary')?.disabled
        }));
        return `SessionConflictModal did not close after Rename click: ${JSON.stringify(p2Diag)}`;
      }
    );
    await waitForConnectedWithSas(peer2Page, [hostPage, scoutPage, peer2Page]);
    await switchToTab(hostPage, 'scouts');
    await hostPage.waitForSelector('.btn-refresh-scouts', { visible: true, timeout: 8000 });
    await waitUntil(
      async () => {
        await hostPage.$eval('.btn-refresh-scouts', (b) => b.click());
        return hostPage.evaluate(() => Array.from(document.querySelectorAll('.scout-item')).some((el) => el.textContent?.includes('wf_peer2_ok')));
      },
      12000,
      async () => {
        const items = await hostPage.evaluate(() => Array.from(document.querySelectorAll('.scout-item')).map((el) => el.textContent?.trim()));
        const p2User = await peer2Page.evaluate(() => ({
          user: JSON.parse(localStorage.getItem('scoutingpro-user') || 'null'),
          eid: window.__sp27E2eBridge?.getEventId?.(),
          conn: window.__sp27E2eBridge?.getConnectionStatus?.()
        }));
        return `Peer 2 did not join room under renamed wf_peer2_ok identity. Host scouts=${JSON.stringify(items)}, Peer2=${JSON.stringify(p2User)}`;
      }
    );

    // 5c: Custom TURN config save -> H2 encrypted storage (ciphertext stripped) + Scout EVENT_METADATA sync -> reset
    await setInputValue(hostPage, '[data-testid="turn-urls-input"]', 'turn:mock.turn.local:3478');
    await setInputValue(hostPage, '[data-testid="turn-username-input"]', 'turnUser27');
    await setInputValue(hostPage, '[data-testid="turn-credential-input"]', 'super-secret-turn-pw');
    await hostPage.$eval('[data-testid="turn-save-btn"]', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await hostPage.waitForSelector('[data-testid="turn-reset-btn"]:not([disabled])', { visible: true, timeout: 8000 });

    const eventsAfterTurn = await fetchBackendJson(hostPort, '/api/events', hostToken);
    const curEvtJson = eventsAfterTurn.find((e) => e.id === eventId);
    assert(curEvtJson?.hasCustomTurn === true, 'Backend /api/events must persist hasCustomTurn=true');
    assert.strictEqual(curEvtJson?.turnConfigEncrypted ?? null, null, 'Encrypted ciphertext turnConfigEncrypted must be stripped from /api/events');
    assert.deepStrictEqual(curEvtJson?.customTurnConfig?.urls, ['turn:mock.turn.local:3478'], 'Saved custom TURN URLs must match');
    assert.strictEqual(curEvtJson?.customTurnConfig?.username, 'turnUser27', 'Saved custom TURN username must match');
    assert.strictEqual(curEvtJson?.customTurnConfig?.credential, 'super-secret-turn-pw', 'Authorized event member must receive hydrated TURN credential for ICE setup');

    await waitUntil(
      () => scoutPage.evaluate(() => {
        const cur = JSON.parse(localStorage.getItem('scoutingpro_current_event') || 'null');
        return Boolean(cur?.hasCustomTurn && cur?.customTurnConfig?.urls?.includes('turn:mock.turn.local:3478'));
      }),
      8000,
      'Custom TURN metadata did not sync to Scout via WebRTC EVENT_METADATA'
    );

    await hostPage.$eval('[data-testid="turn-reset-btn"]', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await waitUntil(
      () => hostPage.evaluate(() => Boolean(document.querySelector('[data-testid="turn-reset-btn"][disabled]'))),
      8000,
      'Custom TURN reset did not disable reset button'
    );
    const eventsAfterReset = await fetchBackendJson(hostPort, '/api/events', hostToken);
    const curEvtReset = eventsAfterReset.find((e) => e.id === eventId);
    assert.strictEqual(curEvtReset?.hasCustomTurn, false, 'Backend /api/events must clear hasCustomTurn after reset');
    assert.strictEqual(curEvtReset?.customTurnConfig ?? null, null, 'Backend /api/events must clear customTurnConfig after reset');
    await waitUntil(
      () => scoutPage.evaluate(() => {
        const cur = JSON.parse(localStorage.getItem('scoutingpro_current_event') || 'null');
        return cur?.hasCustomTurn === false && !cur?.customTurnConfig;
      }),
      8000,
      'Custom TURN reset metadata did not sync to Scout via WebRTC EVENT_METADATA'
    );

    // 5d: CSV Exports (Rankings & Records)
    const beforeCsvSet = new Set(fs.readdirSync(tempDownloadDir));
    const downloadBtns = await hostPage.$$('.settings-panel .settings-form button');
    let clickedCsvCount = 0;
    for (const btn of downloadBtns) {
      const txt = await hostPage.evaluate((el) => el.textContent || '', btn);
      if (txt.includes('download')) {
        await hostPage.evaluate((el) => el.scrollIntoView({ block: 'center' }), btn);
        await btn.click();
        clickedCsvCount++;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    assert(clickedCsvCount >= 2, `Expected at least 2 CSV export buttons in settings panel, clicked ${clickedCsvCount}`);
    const firstCsv = await waitForNewFile(tempDownloadDir, '.csv', beforeCsvSet, 8000);
    assert(fs.readFileSync(firstCsv, 'utf8').trim().length > 10, 'Downloaded CSV must contain header and rows');

    // 5e: AI Settings + Mock OpenAI Turbo add_tag + Thread Persistence
    await hostPage.$eval('.copilot-settings-btn', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await hostPage.waitForSelector('dialog.ai-settings-dialog[open]', { visible: true, timeout: 6000 });
    await hostPage.evaluate(() => document.querySelectorAll('.proto-tab-btn')[0].click()); // OPENAI
    await setInputValue(hostPage, '#ai-profile-name', 'Mock Local AI');
    await setInputValue(hostPage, '#ai-base-url', mockOpenAiServer.baseUrl);
    await setInputValue(hostPage, '#ai-api-key', '');
    await hostPage.waitForSelector('.local-bypass-badge', { visible: true, timeout: 5000 });
    await setInputValue(hostPage, '#ai-model-name', 'mock-gpt-4o-mini');
    await hostPage.$eval('dialog.ai-settings-dialog .btn-primary-save', (b) => {
      b.scrollIntoView({ block: 'center' });
      b.click();
    });
    await waitUntil(() => hostPage.evaluate(() => !document.querySelector('dialog.ai-settings-dialog[open]')), 6000);

    await hostPage.$eval('.copilot-topbar-btn', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await hostPage.waitForSelector('.ai-copilot-dock .mode-seg-btn.turbo', { visible: true, timeout: 6000 });
    await new Promise((r) => setTimeout(r, 250));
    await hostPage.$eval('.ai-copilot-dock .mode-seg-btn.turbo', (b) => b.click());
    await hostPage.waitForSelector('.ai-copilot-dock .mode-seg-btn.turbo.active', { visible: true, timeout: 4000 });
    await hostPage.evaluate(() => {
      window.__e2eUnhandled = [];
      window.addEventListener('unhandledrejection', (e) => {
        window.__e2eUnhandled.push(String(e.reason?.stack || e.reason));
      });
    });
    await setInputValue(hostPage, '.ai-copilot-dock .composer-box textarea', 'Tag team 12345 as ai-fast-cycle');
    await hostPage.waitForSelector('.ai-copilot-dock .btn-send-stop:not([disabled])', { visible: true, timeout: 5000 });
    await hostPage.$eval('.ai-copilot-dock .btn-send-stop', (b) => b.click());

    await waitUntil(
      () => hostPage.evaluate(() => Boolean(document.querySelector('.ai-copilot-dock .turbo-receipt-item.is-success'))),
      15000,
      async () => {
        const [dockInfo, h2Tags, h2Threads] = await Promise.all([
          hostPage.evaluate(() => ({
            bubblesHtml: Array.from(document.querySelectorAll('.ai-copilot-dock .msg-bubble')).map((e) => e.innerHTML),
            unhandled: window.__e2eUnhandled || [],
            composerDisabled: document.querySelector('.ai-copilot-dock .btn-send-stop')?.hasAttribute('disabled')
          })),
          fetchBackendJson(hostPort, `/api/events/${eventId}/tags`, hostToken).catch((e) => ({ err: String(e) })),
          fetchBackendJson(hostPort, `/api/events/${eventId}/ai-threads`, hostToken).catch((e) => ({ err: String(e) }))
        ]);
        return `Turbo receipt item did not reach .is-success. mockOpenAiReqs=${mockOpenAiServer.requests.length}, dockInfo=${JSON.stringify(dockInfo)}, h2Tags=${JSON.stringify(h2Tags)}, h2Threads=${JSON.stringify(h2Threads)}`;
      }
    );
    assert(mockOpenAiServer.requests.length >= 1, 'Host Java backend must hit local mock OpenAI /v1/chat/completions');

    // Tag ai-fast-cycle must sync to Scout via CRDT
    await switchToTab(scoutPage, 'rankings');
    await waitUntil(
      () => scoutPage.evaluate(() => (document.body.textContent || '').includes('ai-fast-cycle')),
      12000,
      'Turbo AI add_tag did not sync to Scout RankingsTable via CRDT'
    );

    // Wait for aiThreads 650ms debounce save to persist in H2, then reload Host & verify thread persists
    await waitUntil(
      async () => {
        const thrData = await fetchBackendJson(hostPort, `/api/events/${eventId}/ai-threads`, hostToken);
        return JSON.stringify(thrData || []).includes('Added fast-cycle tag for #12345');
      },
      10000,
      'AI thread did not flush/save to H2 /api/events/{id}/ai-threads'
    );
    await navigatePageWithRetry(hostPage, hostPage.url());
    await hostPage.waitForSelector('.copilot-topbar-btn', { visible: true, timeout: 10000 });
    await hostPage.$eval('.copilot-topbar-btn', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await waitUntil(
      () => hostPage.evaluate(() => (document.querySelector('.ai-copilot-dock')?.textContent || '').includes('Added fast-cycle tag for #12345')),
      10000,
      'AI Copilot thread history did not persist in H2 across page reload'
    );
    await hostPage.$eval('.copilot-topbar-btn', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); }); // Close dock so Scouts panel has full width

    // 5f: Peer 2 exits event cleanly -> Host removes offline peer2 member from H2 & Scouts list
    await peer2Page.waitForSelector('.btn-back', { visible: true, timeout: 8000 });
    await peer2Page.click('.btn-back');
    await peer2Page.waitForSelector('.action-btn.primary', { visible: true, timeout: 10000 });

    await switchToTab(hostPage, 'scouts');
    await hostPage.waitForSelector('.btn-refresh-scouts', { visible: true, timeout: 8000 });
    let lastRefreshAt = 0;
    await waitUntil(
      async () => {
        if (Date.now() - lastRefreshAt > 1500) {
          lastRefreshAt = Date.now();
          await hostPage.$eval('.btn-refresh-scouts', (b) => b.click()).catch(() => {});
        }
        return hostPage.evaluate(() => {
          const item = Array.from(document.querySelectorAll('.scout-item')).find((li) => li.textContent?.includes('wf_peer2_ok'));
          return Boolean(item && item.querySelector('.status-dot.dot-offline'));
        });
      },
      16000,
      async () => {
        const rows = await hostPage.evaluate(() =>
          Array.from(document.querySelectorAll('.scout-item')).map((li) => li.textContent?.replace(/\s+/g, ' ').trim() + ' | classes=' + (li.querySelector('.status-dot')?.className || 'none'))
        );
        return `Peer 2 did not go offline on Host Scouts panel after exiting event. rows=${JSON.stringify(rows)}`;
      }
    );
    await new Promise((r) => setTimeout(r, 250));
    await hostPage.evaluate(() => {
      const item = Array.from(document.querySelectorAll('.scout-item')).find(
        (li) => li.textContent?.includes('wf_peer2_ok') && li.querySelector('.btn-remove-scout')
      );
      if (!item) throw new Error('Removable member row for wf_peer2_ok not found');
      item.querySelector('.btn-remove-scout').click();
    });
    await confirmDialog(hostPage);
    await waitUntil(
      () => hostPage.evaluate(() => !Array.from(document.querySelectorAll('.scout-item')).some((li) => li.textContent?.includes('wf_peer2_ok'))),
      8000,
      'Removed member wf_peer2_ok remained in Host Scouts list'
    );
    const membersAfterRemove = await fetchBackendJson(hostPort, `/api/events/${eventId}/members`, hostToken);
    assert(
      !membersAfterRemove.some((m) => m.username === 'wf_peer2_ok'),
      `Removed member wf_peer2_ok remained in Backend /api/events/{id}/members: ${JSON.stringify(membersAfterRemove)}`
    );

    cluster.assertNoUnexpectedErrors([hostPage], {
      allowConsolePatterns: [/WakeLock/i]
    });
    cluster.assertNoUnexpectedErrors([scoutPage, peer2Page], {
      allowConsolePatterns: [
        /WakeLock/i,
        /WebSocket connection to 'ws:\/\/127\.0\.0\.2/i,
        /Failed to load resource.*404|status of 404/i,
        /Duplicate display name/i
      ]
    });

    console.log('=== [E2E] Core User Workflows & Multi-Peer Sync suite PASSED! ===');
  } finally {
    if (prevFtcBaseUrl === undefined) {
      delete process.env.FTC_API_BASE_URL;
    } else {
      process.env.FTC_API_BASE_URL = prevFtcBaseUrl;
    }
    await cluster.cleanupAll();
    if (mockFtcServer) await mockFtcServer.close().catch(() => {});
    if (mockOpenAiServer) await mockOpenAiServer.close().catch(() => {});
    fs.rmSync(tempDownloadDir, { recursive: true, force: true });
    fs.rmSync(hostTmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[E2E FAILURE]', err);
  process.exitCode = 1;
});
