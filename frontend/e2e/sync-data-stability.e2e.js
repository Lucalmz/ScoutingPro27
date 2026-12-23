import assert from 'node:assert';
import {
  E2EClusterManager,
  allocateFreePort,
  delay,
  ensureE2eBuildArtifacts
} from './helpers/e2eBackendManager.js';
import {
  createEventViaUi,
  enterExistingEventCardViaUi,
  fetchBackendJson,
  joinEventViaUi,
  navigatePageWithRetry,
  robustLogin,
  submitMatchRecordViaUi,
  switchToTab,
  waitForCondition,
  waitForConnectedWithSas
} from './helpers/e2eUiActions.js';

async function getStoredAuth(page) {
  return await page.evaluate(() => {
    const raw = localStorage.getItem('scoutingpro-user');
    return raw ? JSON.parse(raw) : null;
  });
}

async function run() {
  console.log('=== [E2E] Networking Sync & Data Stability Regression Suite ===');
  ensureE2eBuildArtifacts();

  const cluster = new E2EClusterManager('sync-data-stability');
  const hostTmpDir = cluster.createTempDir('host-db');
  const hostProfileDir = cluster.createTempDir('host-profile');
  const scoutProfileDir = cluster.createTempDir('scout-profile');

  try {
    const brokerUrl = await cluster.startLocalMqttBroker();
    const hostPort = await allocateFreePort();
    const hostOrigin = `http://localhost:${hostPort}`;

    await cluster.startBackend({ name: 'host', port: hostPort, tmpDir: hostTmpDir });
    const staticBaseUrl = await cluster.startStaticClientServer(0, '127.0.0.2');

    const { page: hostPage } = await cluster.launchBrowser({
      name: 'host',
      index: 0,
      userDataDir: hostProfileDir,
      showUi: process.env.SHOW_UI === '1'
    });
    const { page: scoutPage } = await cluster.launchBrowser({
      name: 'scout',
      index: 1,
      userDataDir: scoutProfileDir,
      showUi: process.env.SHOW_UI === '1',
      extraSecureOrigin: staticBaseUrl
    });

    await navigatePageWithRetry(hostPage, `${hostOrigin}/`);
    await robustLogin(hostPage, 'stabhost', 'Pass123456');
    const { eventCode, eventId } = await createEventViaUi(hostPage, `Stability-${Date.now().toString(36)}`);
    console.log(`[E2E] Host created event id=${eventId}, inviteCode=${eventCode}`);

    await navigatePageWithRetry(scoutPage, `${staticBaseUrl}/`);
    await robustLogin(scoutPage, 'stabscout', 'Pass123456');
    await joinEventViaUi(scoutPage, eventCode, [hostPage, scoutPage], { waitForConnected: true });
    console.log(`[E2E] Scout joined and connected via WebRTC/MQTT (${brokerUrl})`);

    const hostAuth = await getStoredAuth(hostPage);
    assert(hostAuth?.token, 'Expected Host JWT token in localStorage');

    // Seed an anchor tag on Host CRDT so Scenario B can verify non-Host cannot delete it
    await hostPage.evaluate(() => window.__sp27E2eBridge.addTag(27570, 'host_anchor_tag', 'blue'));
    await waitForCondition(
      async () =>
        await scoutPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState()
          return Boolean(s?.teamTags?.some((t) => t.tag === 'host_anchor_tag'))
        }),
      { timeoutMs: 15000, label: 'host_anchor_tag synced to scout' }
    );

    // ------------------------------------------------------------------
    // Scenario A: >64 KiB CRDT snapshot + concurrent Pit/Battery edits + immediate shutdown flush
    // ------------------------------------------------------------------
    console.log('\n--- Scenario A: >64 KiB CRDT snapshot & immediate shutdown flush ---');
    // Seed a baseline Pit record and wait for Scout to receive it so setChangedCells only mutates
    // each peer's edited field (otherwise creating the row independently writes default '' / 0 cells).
    await hostPage.evaluate(async () => {
      await window.__sp27E2eBridge.seedLargeRecordsForTest(35);
      await window.__sp27E2eBridge.updatePitFields(27570, { robotName: 'Baseline27570' });
    });
    await waitForCondition(
      async () =>
        await scoutPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState();
          return Boolean(s?.pitRecords?.some((p) => p.teamNumber === 27570 && p.robotName === 'Baseline27570'));
        }),
      { timeoutMs: 15000, label: 'baseline Pit 27570 synced to scout' }
    );

    await hostPage.evaluate(async () => {
      await window.__sp27E2eBridge.updatePitFields(27570, { weightLbs: 32.5 });
      window.__sp27E2eBridge.addBatteryForTest('bat-host-1', 'BAT-HOST');
    });
    await scoutPage.evaluate(async () => {
      await window.__sp27E2eBridge.updatePitFields(27570, { launcherType: 'Turret' });
      window.__sp27E2eBridge.addBatteryForTest('bat-scout-1', 'BAT-SCOUT');
    });

    // Wait for Scout's concurrent edits to reach Host over WebRTC
    try {
      await waitForCondition(
        async () =>
          await hostPage.evaluate(async () => {
            const s = await window.__sp27E2eBridge.getNormalizedState();
            const pit = s?.pitRecords?.find((p) => p.teamNumber === 27570);
            return (
              pit?.weightLbs === 32.5 &&
              pit?.launcherType === 'Turret' &&
              Boolean(s?.pitBatteries?.some((b) => b.id === 'bat-host-1')) &&
              Boolean(s?.pitBatteries?.some((b) => b.id === 'bat-scout-1'))
            );
          }),
        { timeoutMs: 20000, label: 'concurrent Pit & battery edits converged on Host' }
      );
    } catch (err) {
      const hostDbg = await hostPage.evaluate(async () => await window.__sp27E2eBridge.getNormalizedState());
      const scoutDbg = await scoutPage.evaluate(async () => await window.__sp27E2eBridge.getNormalizedState());
      console.error('[E2E Debug] Host pit27570/batteries:', hostDbg?.pitRecords?.find((p) => p.teamNumber === 27570), hostDbg?.pitBatteries);
      console.error('[E2E Debug] Scout pit27570/batteries:', scoutDbg?.pitRecords?.find((p) => p.teamNumber === 27570), scoutDbg?.pitBatteries);
      throw err;
    }

    // Make one last edit right before calling __sp27FlushAndDisconnect (DO NOT wait for 1.5s debounce!)
    let markerSeen = false;
    hostPage.on('console', (msg) => {
      if (msg.text().includes('[SP27_SHUTDOWN_FLUSH_DONE]')) {
        markerSeen = true;
      }
    });
    await hostPage.evaluate(async () => {
      window.__sp27E2eBridge.addBatteryForTest('bat-final-flush', 'BAT-FINAL');
      await window.__sp27FlushAndDisconnect();
    });
    assert.strictEqual(markerSeen, true, 'Expected [SP27_SHUTDOWN_FLUSH_DONE] console marker after shutdown flush');

    // Restart backend process on the exact same H2 temp directory
    await cluster.gracefulStopBackend('host');
    await cluster.startBackend({ name: 'host', port: hostPort, tmpDir: hostTmpDir });

    // Verify H2 persistence via REST API immediately after restart
    const crdtAfterRestart = await fetchBackendJson(hostPort, `/api/events/${eventId}/crdt-state`, hostAuth.token);
    const snapshotBytes = Buffer.byteLength(JSON.stringify(crdtAfterRestart.snapshot), 'utf8');
    console.log(`[E2E] Persisted CRDT snapshot size after restart: ${snapshotBytes} bytes`);
    assert(snapshotBytes > 65536, `Expected snapshot > 64 KiB (65536 bytes), got ${snapshotBytes}`);

    const recsAfterRestart = await fetchBackendJson(hostPort, `/api/records?eventId=${eventId}`, hostAuth.token);
    assert(recsAfterRestart.length >= 35, `Expected >= 35 persisted records, got ${recsAfterRestart.length}`);

    const pitsAfterRestart = await fetchBackendJson(hostPort, `/api/events/${eventId}/pit-records`, hostAuth.token);
    const pit27570 = pitsAfterRestart.records.find((r) => r.teamNumber === 27570);
    assert.strictEqual(pit27570?.weightLbs, 32.5, 'Expected merged weightLbs=32.5 persisted in H2');
    assert.strictEqual(pit27570?.launcherType, 'Turret', 'Expected merged launcherType=Turret persisted in H2');

    // Reload Host UI and verify batteries & records appear cleanly
    await navigatePageWithRetry(hostPage, `${hostOrigin}/#/dashboard`);
    await enterExistingEventCardViaUi(hostPage, eventCode);
    await waitForCondition(
      async () =>
        await hostPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState();
          return (
            Boolean(s?.pitBatteries?.some((b) => b.id === 'bat-host-1')) &&
            Boolean(s?.pitBatteries?.some((b) => b.id === 'bat-scout-1')) &&
            Boolean(s?.pitBatteries?.some((b) => b.id === 'bat-final-flush'))
          );
        }),
      { timeoutMs: 15000, label: 'rehydrated batteries in Host UI after backend restart' }
    );
    console.log('✅ Scenario A passed: >64 KiB snapshot, concurrent merges, and shutdown flush verified.');

    // ------------------------------------------------------------------
    // Scenario B: Non-Host WebRTC table permission guard
    // ------------------------------------------------------------------
    console.log('\n--- Scenario B: Non-Host WebRTC table permission guard ---');
    await navigatePageWithRetry(scoutPage, `${staticBaseUrl}/#/dashboard`);
    await enterExistingEventCardViaUi(scoutPage, eventCode);
    await waitForConnectedWithSas(scoutPage, [hostPage, scoutPage], 45000);

    // ------------------------------------------------------------------
    // Scenario D (run while RTC is live before Scenario B disconnects):
    // Both Host & Scout submit Match #77 Team #27570 -> BOTH receive conflict Inbox alert
    // -> Scout deletes duplicate via HistoryList .btn-delete + ConfirmModal -> conflict clears on Host
    // ------------------------------------------------------------------
    console.log('\n--- Scenario D: Duplicate match+team conflict alerts (both authors) & UI delete resolution ---');
    await submitMatchRecordViaUi(hostPage, { matchNumber: 77, teamNumber: 27570 });
    await submitMatchRecordViaUi(scoutPage, { matchNumber: 77, teamNumber: 27570 });

    await waitForCondition(
      async () =>
        await hostPage.evaluate(() => {
          const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
          const msgs = JSON.parse(localStorage.getItem(`inbox-messages-${u.id}`) || '[]');
          return msgs.some((m) => m.type === 'conflict' && m.conflictMatchNumber === 77 && m.conflictTeamNumber === 27570);
        }),
      { timeoutMs: 20000, label: 'Host received conflict Inbox alert for Match #77 Team #27570' }
    );
    await waitForCondition(
      async () =>
        await scoutPage.evaluate(() => {
          const u = JSON.parse(localStorage.getItem('scoutingpro-user') || '{}');
          const msgs = JSON.parse(localStorage.getItem(`inbox-messages-${u.id}`) || '[]');
          return msgs.some((m) => m.type === 'conflict' && m.conflictMatchNumber === 77 && m.conflictTeamNumber === 27570);
        }),
      { timeoutMs: 20000, label: 'Scout (online second submitter) received conflict Inbox alert for Match #77 Team #27570' }
    );

    await switchToTab(scoutPage, 'history');
    await scoutPage.waitForSelector('.history-card.is-conflict-card .btn-delete', { visible: true, timeout: 10000 });
    await scoutPage.click('.history-card.is-conflict-card .btn-delete');
    await scoutPage.waitForSelector('.confirm-modal-card .confirm-btn.btn-danger', { visible: true, timeout: 6000 });
    await scoutPage.click('.confirm-modal-card .confirm-btn.btn-danger');

    await waitForCondition(
      async () =>
        await scoutPage.evaluate(() => document.querySelectorAll('.history-card.is-conflict-card').length === 0),
      { timeoutMs: 10000, label: 'Scout deleted duplicate card removed from History' }
    );
    await waitForCondition(
      async () =>
        await hostPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState();
          return !s?.conflicts?.some((k) => k.endsWith(':77:27570'));
        }),
      { timeoutMs: 20000, label: 'Conflict cleared on Host after Scout deleted duplicate' }
    );
    console.log('✅ Scenario D passed: both authors alerted, Scout deleted duplicate via UI, Host conflict cleared.');

    // Send unauthorized config table mutations + tag delete alongside a legitimate collaborative Pit edit
    await scoutPage.evaluate(async () => {
      await window.__sp27E2eBridge.sendUnauthorizedTableAttack(27570, 'host_anchor_tag');
      await window.__sp27E2eBridge.updatePitFields(11111, { weightLbs: 29.5 });
    });

    // Positive control: legitimate team 11111 Pit edit arrives on Host
    await waitForCondition(
      async () =>
        await hostPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState();
          const pit = s?.pitRecords?.find((p) => p.teamNumber === 11111);
          return pit?.weightLbs === 29.5;
        }),
      { timeoutMs: 20000, label: 'legitimate collaborative Pit edit (11111) reached Host' }
    );

    await delay(500);
    await hostPage.evaluate(async () => {
      await window.__sp27FlushAndDisconnect();
    });

    const hostSummaryAfterAttack = await hostPage.evaluate(async () => await window.__sp27E2eBridge.getNormalizedState());
    assert(
      hostSummaryAfterAttack.teamTags.some((t) => t.teamNumber === 27570 && t.tag === 'host_anchor_tag'),
      'Expected host_anchor_tag to survive non-Host delete attempt'
    );
    assert(
      !hostSummaryAfterAttack.schedules.some((s) => s.matchNumber === 99),
      'Expected rogue schedule match 99 to be blocked on Host'
    );

    const fieldsAfterAttack = await fetchBackendJson(hostPort, `/api/events/${eventId}/custom-fields`, hostAuth.token);
    assert(
      !fieldsAfterAttack.some((f) => f.id === 'cf-e2e-rogue'),
      'Expected rogue custom field cf-e2e-rogue blocked from H2'
    );
    const schedAfterAttack = await fetchBackendJson(hostPort, `/api/events/${eventId}/schedule`, hostAuth.token);
    assert(
      !schedAfterAttack.schedules.some((s) => s.matchNumber === 99),
      'Expected rogue schedule match 99 blocked from H2'
    );
    console.log('✅ Scenario B passed: unauthorized P2P config mutations & deletes blocked.');

    // ------------------------------------------------------------------
    // Scenario C: User rename dual-source consistency + ext_<CODE> stub reparenting + path guard
    // ------------------------------------------------------------------
    console.log('\n--- Scenario C: Rename dual-source sync, ext_<CODE> reparent & path guard ---');
    const renameRes = await fetch(`${hostOrigin}/api/user/rename`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hostAuth.token}`
      },
      body: JSON.stringify({ newUsername: 'stabhost_renamed' })
    });
    assert.strictEqual(renameRes.status, 200, `Expected rename 200, got ${renameRes.status}`);
    const renamedAuth = await renameRes.json();

    // Update localStorage user token & reload EventView -> History tab MUST show renamed username
    await hostPage.evaluate((nextAuth) => {
      localStorage.setItem('scoutingpro-user', JSON.stringify(nextAuth));
    }, renamedAuth);
    await navigatePageWithRetry(hostPage, `${hostOrigin}/#/dashboard`);
    await enterExistingEventCardViaUi(hostPage, eventCode);
    await switchToTab(hostPage, 'history');
    await waitForCondition(
      async () =>
        await hostPage.evaluate(async () => {
          const s = await window.__sp27E2eBridge.getNormalizedState();
          return Boolean(s?.scoutingRecords?.some((r) => r.id === 'e2e_large_1'));
        }),
      { timeoutMs: 15000, label: 'rehydrated records in Host after rename' }
    );
    const crdtAfterRename = await fetchBackendJson(hostPort, `/api/events/${eventId}/crdt-state`, renamedAuth.token);
    const rec1Cells = crdtAfterRename.snapshot[0][0].scouting_records[0].e2e_large_1[0];
    assert.strictEqual(rec1Cells.scoutName[0], 'stabhost_renamed', 'Expected CRDT scoutName updated after rename');

    // Path traversal guard on /api/events/join
    const badJoin = await fetch(`${hostOrigin}/api/events/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${renamedAuth.token}`
      },
      body: JSON.stringify({ inviteCode: '../evil' })
    });
    assert.strictEqual(badJoin.status, 400, `Expected 400 for invalid inviteCode, got ${badJoin.status}`);

    // Offline stub ext_REPAR7 -> authoritative evt_auth_repar7 reparenting preserves pit_batteries & eventId rewrite
    const joinStubRes = await fetch(`${hostOrigin}/api/events/join`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${renamedAuth.token}`
      },
      body: JSON.stringify({ inviteCode: 'REPAR7' })
    });
    assert.strictEqual(joinStubRes.status, 200);
    const stubEvt = await joinStubRes.json();
    assert.strictEqual(stubEvt.id, 'ext_REPAR7');

    const stubPitRes = await fetch(`${hostOrigin}/api/events/ext_REPAR7/pit-records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${renamedAuth.token}`
      },
      body: JSON.stringify({
        id: 'pit_repar_27570',
        eventId: 'ext_REPAR7',
        teamNumber: 27570,
        scoutId: renamedAuth.id,
        scoutName: renamedAuth.username,
        weightLbs: 36.0,
        version: 3
      })
    });
    assert.strictEqual(stubPitRes.status, 200);

    const stubCrdtRes = await fetch(`${hostOrigin}/api/events/ext_REPAR7/crdt-state`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${renamedAuth.token}`
      },
      body: JSON.stringify({
        hostEpoch: 1,
        snapshotRevision: 1,
        snapshot: [
          [
            {
              pit_batteries: [
                {
                  'bat-off-rep': [
                    {
                      id: ['bat-off-rep', ''],
                      eventId: ['ext_REPAR7', ''],
                      label: ['OFF-REP', '']
                    },
                    ''
                  ]
                },
                ''
              ]
            },
            ''
          ],
          [{}, '']
        ]
      })
    });
    assert.strictEqual(stubCrdtRes.status, 200);

    const extSyncRes = await fetch(`${hostOrigin}/api/events/external-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${renamedAuth.token}`
      },
      body: JSON.stringify({
        id: 'evt_auth_repar7',
        name: 'Authoritative Reparented Event',
        inviteCode: 'REPAR7',
        hostId: renamedAuth.id
      })
    });
    assert.strictEqual(extSyncRes.status, 200);

    const reparentedCrdt = await fetchBackendJson(hostPort, `/api/events/evt_auth_repar7/crdt-state`, renamedAuth.token);
    const repBat = reparentedCrdt.snapshot[0][0].pit_batteries[0]['bat-off-rep'][0];
    assert.strictEqual(repBat.eventId[0], 'evt_auth_repar7', 'Expected internal eventId rewritten after reparent');

    const reparentedPits = await fetchBackendJson(hostPort, `/api/events/evt_auth_repar7/pit-records`, renamedAuth.token);
    assert.strictEqual(reparentedPits.records.find((r) => r.teamNumber === 27570)?.weightLbs, 36.0);
    console.log('✅ Scenario C passed: rename CRDT sync, path validation, and ext_<CODE> reparent verified.');

    cluster.assertNoUnexpectedErrors([hostPage, scoutPage]);
    console.log('\n=== [E2E] ALL Sync & Data Stability Scenarios Passed! ===');
  } finally {
    await cluster.cleanupAll({ assertDeleted: true });
  }
}

run().catch((err) => {
  console.error('❌ [E2E] sync-data-stability failed:', err);
  process.exit(1);
});
