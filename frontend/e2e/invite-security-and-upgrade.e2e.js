import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import jsQR from 'jsqr';
import mqtt from 'mqtt';
import {
  configureSyncNamespace,
  createSyncNamespaceConfig
} from 'prometheus-sync/sync/namespaceConfig';
import {
  computeHostKeyFingerprint,
  deriveHmacKey,
  deriveSignalingTopicHash,
  exportEcdsaPublicKey,
  generateEcdsaKeyPair,
  signHostAuthorityPayload,
  signSignalingPayload
} from 'prometheus-sync/utils/crypto';
import {
  E2EClusterManager,
  REPO_ROOT,
  allocateFreePort,
  delay,
  ensureE2eBuildArtifacts
} from './helpers/e2eBackendManager.js';
import {
  createEventViaUi,
  fetchBackendJson,
  robustLogin,
  waitForCondition,
  waitForConnectedWithSas,
  waitForTransition
} from './helpers/e2eUiActions.js';

const SYNC_NS = createSyncNamespaceConfig('scoutingpro27');
configureSyncNamespace(SYNC_NS);

const SHOW_UI = process.env.SHOW_UI === '1';
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function computeCheckChar(payload6) {
  let factor = 2;
  let sum = 0;
  for (let i = payload6.length - 1; i >= 0; i--) {
    const codePoint = INVITE_ALPHABET.indexOf(payload6[i]);
    if (codePoint < 0) throw new Error(`Invalid payload char: ${payload6[i]}`);
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 32) + (addend % 32);
    sum += addend;
  }
  return INVITE_ALPHABET[(32 - (sum % 32)) % 32];
}

function upgradeLegacyCode(legacy6) {
  const upper = legacy6.trim().toUpperCase();
  return upper + computeCheckChar(upper);
}

// Why delegate to deriveSignalingTopicHash instead of plain SHA-256:
// SignalingChannel v2 derives topics via HMAC-SHA256(PBKDF2(room, salt), "topic-v2:" + suffix)
// so invite codes cannot be brute-forced offline from public MQTT topic names.
async function getTopicPaths(inviteCode, hmacKey) {
  const cleanCode = inviteCode.trim().toUpperCase();
  const key = hmacKey || (await deriveHmacKey(cleanCode, SYNC_NS.pbkdf2Salt));
  const hash = await deriveSignalingTopicHash(key, cleanCode, SYNC_NS.topicHashSuffix);
  const main = `${SYNC_NS.topicPrefix}/${hash}`;
  return { main, beacon: `${main}/epoch-beacon` };
}

function snapshotFileStat(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false };
  const s = fs.statSync(filePath);
  return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
}

async function decodeQrCanvas(page) {
  const img = await page.evaluate(() => {
    const canvas = document.querySelector('.qr-canvas-container canvas');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: Array.from(imageData.data) };
  });
  assert.ok(img && img.width > 0 && img.height > 0, 'QR canvas missing or zero-sized');
  const decoded = jsQR(Uint8ClampedArray.from(img.data), img.width, img.height);
  assert.ok(decoded && decoded.data, 'jsQR failed to decode QR canvas');
  return decoded.data;
}

async function setInputValue(page, selector, value) {
  await page.waitForSelector(selector, { visible: true, timeout: 10000 });
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Input not found: ${sel}`);
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, selector);
  if (value) {
    await page.type(selector, value);
  }
}

// Why DOM .click() after waitForTransition instead of Puppeteer page.click():
// Puppeteer 26 runs strict CDP hit-testing (DOM.getNodeForLocation), which throws
// "Node is covered by <html> at the click point" while a root View Transition
// (<html>::view-transition) or LiquidModal WAAPI bloom animation is still settling.
// Waiting for the transition and enabled visible element, then invoking native DOM .click(),
// exercises the real Vue handler deterministically without hit-test race flakes.
async function clickDomButton(page, selector, timeout = 10000) {
  await waitForTransition(page, { strict: false });
  await page.waitForSelector(selector, { visible: true, timeout });
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel);
      return Boolean(el && !el.disabled);
    },
    { timeout },
    selector
  );
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el || el.disabled) throw new Error(`Button not ready: ${sel}`);
    el.click();
  }, selector);
}

async function openJoinModal(page) {
  await waitForTransition(page, { strict: false });
  await page.waitForFunction(() => {
    const btns = Array.from(document.querySelectorAll('.action-btn'));
    return btns.some((b) => /加入|Join/i.test(b.textContent || ''));
  }, { timeout: 15000 });
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('.action-btn')).find((b) => /加入|Join/i.test(b.textContent || ''));
    if (!btn) throw new Error('Join action button not found');
    btn.click();
  });
  await page.waitForSelector('.dashboard-modal-body input', { visible: true, timeout: 10000 });
  await delay(250);
}

async function connectNodeMqtt(url, clientId, manager) {
  const client = manager.registerMqttClient(mqtt.connect(url, { clientId, clean: true, connectTimeout: 5000 }));
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`MQTT connect timeout for ${clientId}`)), 5000);
    client.once('connect', () => { clearTimeout(t); resolve(); });
    client.once('error', (err) => { clearTimeout(t); reject(err); });
  });
  return client;
}

async function publishMqtt(client, topic, payloadObj, { retain = false } = {}) {
  await new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify(payloadObj), { qos: 0, retain }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function seedLegacyDb(tmpDir, eventId, hostUsername, hostPassword) {
  const m2 = path.join(os.homedir(), '.m2', 'repository');
  const h2LegacyJar = path.join(m2, 'com', 'h2database', 'h2', '2.2.224', 'h2-2.2.224.jar');
  const flywayJar = path.join(m2, 'org', 'flywaydb', 'flyway-core', '13.15.0', 'flyway-core-13.15.0.jar');
  const bcryptJar = path.join(m2, 'org', 'mindrot', 'jbcrypt', '0.4', 'jbcrypt-0.4.jar');
  const slfApi = path.join(m2, 'org', 'slf4j', 'slf4j-api', '2.0.20', 'slf4j-api-2.0.20.jar');
  const slfSimple = path.join(m2, 'org', 'slf4j', 'slf4j-simple', '2.0.20', 'slf4j-simple-2.0.20.jar');
  const backendJar = path.join(REPO_ROOT, 'Backend', 'target', 'ScoutingPro27.jar');
  const migrationsDir = path.join(REPO_ROOT, 'Backend', 'src', 'main', 'resources', 'db');

  const useLegacyH2 = fs.existsSync(h2LegacyJar) && fs.existsSync(flywayJar) && fs.existsSync(bcryptJar);
  const cp = useLegacyH2
    ? [h2LegacyJar, flywayJar, bcryptJar, slfApi, slfSimple].join(path.delimiter)
    : backendJar;

  const classesDir = path.join(tmpDir, 'seeder-classes');
  fs.mkdirSync(classesDir, { recursive: true });
  const javaFile = path.join(classesDir, 'SeedLegacyRoom.java');
  const javaSource = `
import org.flywaydb.core.Flyway;
import org.mindrot.jbcrypt.BCrypt;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.Locale;
import java.util.UUID;

public class SeedLegacyRoom {
  private static String legacySaltedId(String u, String p) {
    String raw = "ScoutingPro27:v1:" + u.trim().toLowerCase(Locale.ROOT) + ":" + (p == null ? "" : p);
    return UUID.nameUUIDFromBytes(raw.getBytes(StandardCharsets.UTF_8)).toString();
  }
  public static void main(String[] args) throws Exception {
    String url = "jdbc:h2:" + args[0].replace('\\\\', '/') + ";AUTO_SERVER=FALSE";
    Class.forName("org.h2.Driver");
    Flyway.configure().dataSource(url, "sa", "").locations("filesystem:" + args[1].replace('\\\\', '/')).load().migrate();
    String hostId = legacySaltedId(args[3], args[4]);
    String hash = BCrypt.hashpw(args[4], BCrypt.gensalt(10));
    try (Connection c = DriverManager.getConnection(url, "sa", "")) {
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT H2VERSION()")) {
        if (rs.next()) System.out.println("SEED_H2_VERSION=" + rs.getString(1));
      }
      try (PreparedStatement ps = c.prepareStatement("INSERT INTO users (id, username, password) VALUES (?, ?, ?)")) {
        ps.setString(1, hostId); ps.setString(2, args[3]); ps.setString(3, hash); ps.executeUpdate();
      }
      try (PreparedStatement ps = c.prepareStatement("INSERT INTO events (id, name, invite_code, host_id) VALUES (?, ?, ?, ?)")) {
        ps.setString(1, args[2]); ps.setString(2, "Legacy 2026 Arena"); ps.setString(3, "ABCDEF"); ps.setString(4, hostId); ps.executeUpdate();
      }
      try (PreparedStatement ps = c.prepareStatement("INSERT INTO event_users (event_id, user_id) VALUES (?, ?)")) {
        ps.setString(1, args[2]); ps.setString(2, hostId); ps.executeUpdate();
      }
      try (PreparedStatement ps = c.prepareStatement("INSERT INTO event_crdt_state (event_id, host_epoch, snapshot_revision, crdt_snapshot_json) VALUES (?, ?, ?, ?)")) {
        ps.setString(1, args[2]); ps.setInt(2, 3); ps.setLong(3, 1L); ps.setString(4, "[[{},\\"\\",0],[{},\\"\\",0]]"); ps.executeUpdate();
      }
    }
    System.out.println("SEED_DONE legacyHostId=" + hostId);
  }
}
`;
  fs.writeFileSync(javaFile, javaSource, 'utf8');
  execFileSync('javac', ['-cp', cp, '-d', classesDir, javaFile], { stdio: 'inherit' });
  const out = execFileSync(
    'java',
    ['-cp', `${classesDir}${path.delimiter}${cp}`, 'SeedLegacyRoom', path.join(tmpDir, 'app_data'), migrationsDir, eventId, hostUsername, hostPassword],
    { encoding: 'utf8' }
  );
  return { useLegacyH2, out: out.trim() };
}

async function runInviteSecurityE2E() {
  ensureE2eBuildArtifacts();
  const rootDbPaths = [
    path.join(REPO_ROOT, 'app_data.mv.db'),
    path.join(REPO_ROOT, 'Backend', 'app_data.mv.db')
  ];
  const rootDbBaselines = rootDbPaths.map((p) => ({ path: p, stat: snapshotFileStat(p) }));

  const runId = Date.now();
  const manager = new E2EClusterManager(`invite-sec-${runId}`);
  const checks = [];
  const errors = [];

  function recordCheck(name, passed, detail = '') {
    checks.push({ name, passed: Boolean(passed), detail });
    if (passed) console.log(`  ✅ [PASS] ${name}${detail ? ` (${detail})` : ''}`);
    else {
      console.error(`  ❌ [FAIL] ${name}${detail ? ` (${detail})` : ''}`);
      errors.push(`${name}: ${detail}`);
    }
  }

  try {
    const mqttUrl = await manager.startLocalMqttBroker();
    const clientBaseUrl = await manager.startStaticClientServer(0, '127.0.0.2');
    const hostPort = await allocateFreePort();
    const legacyPort = await allocateFreePort();
    const dirHost = manager.createTempDir('inv-host');
    const dirLegacy = manager.createTempDir('inv-legacy');

    // Pre-seed legacy H2 DB before booting legacy Backend instance
    const legacyEventId = crypto.randomUUID();
    const legacyUser = `LegHost_${runId}`;
    const legacyPass = 'legacypass123';
    const seedRes = seedLegacyDb(dirLegacy, legacyEventId, legacyUser, legacyPass);
    console.log(`[Invite E2E] Seeded legacy DB (legacyH2=${seedRes.useLegacyH2}): ${seedRes.out}`);

    await Promise.all([
      manager.startBackend({ name: 'host', port: hostPort, tmpDir: dirHost }),
      manager.startBackend({ name: 'legacy', port: legacyPort, tmpDir: dirLegacy })
    ]);

    const [pwaLaunch, hostLaunch, legacyLaunch] = await Promise.all([
      manager.launchBrowser({
        name: 'pwa',
        index: 0,
        userDataDir: manager.createTempDir('inv-chrome-pwa'),
        showUi: SHOW_UI,
        extraSecureOrigin: clientBaseUrl
      }),
      manager.launchBrowser({
        name: 'host',
        index: 1,
        userDataDir: manager.createTempDir('inv-chrome-host'),
        showUi: SHOW_UI
      }),
      manager.launchBrowser({
        name: 'legacy',
        index: 2,
        userDataDir: manager.createTempDir('inv-chrome-legacy'),
        showUi: SHOW_UI
      })
    ]);

    const pwaPage = pwaLaunch.page;
    const hostPage = hostLaunch.page;
    const legacyPage = legacyLaunch.page;

    // ------------------------------------------------------------------
    // PHASE 1: 7-Char Luhn mod 32 Real-Time Validation & Accessibility
    // ------------------------------------------------------------------
    console.log('\n--- Phase 1: 7-Char Luhn mod 32 Validation & a11y Boundaries ---');
    await pwaPage.goto(`${clientBaseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
    await robustLogin(pwaPage, `InvScout_${runId}`, 'scoutpass123');
    await openJoinModal(pwaPage);

    const inpSel = '.dashboard-modal-body input';
    await setInputValue(pwaPage, inpSel, 'ABC');
    const preBlur = await pwaPage.evaluate((sel) => {
      const inp = document.querySelector(sel);
      const hint = document.querySelector('#join-invite-hint');
      const btn = document.querySelector('.dashboard-modal-body .btn-confirm');
      return {
        mounted: Boolean(inp),
        hasHint: Boolean(hint),
        ariaInvalid: inp?.getAttribute('aria-invalid'),
        ariaDesc: inp?.getAttribute('aria-describedby'),
        disabled: Boolean(btn?.disabled)
      };
    }, inpSel);
    recordCheck(
      'Partial <7 code defers length error until blur (aria-invalid=false, hint absent, submit disabled)',
      preBlur.mounted && !preBlur.hasHint && preBlur.ariaInvalid === 'false' && preBlur.ariaDesc === null && preBlur.disabled,
      JSON.stringify(preBlur)
    );

    await pwaPage.evaluate((sel) => document.querySelector(sel)?.blur(), inpSel);
    await pwaPage.waitForSelector('#join-invite-hint.is-error', { visible: true, timeout: 5000 });
    const postBlur = await pwaPage.evaluate((sel) => {
      const inp = document.querySelector(sel);
      return { ariaInvalid: inp?.getAttribute('aria-invalid'), ariaDesc: inp?.getAttribute('aria-describedby') };
    }, inpSel);
    recordCheck(
      'Blurring partial code surfaces #join-invite-hint.is-error with aria-invalid/describedby',
      postBlur.ariaInvalid === 'true' && postBlur.ariaDesc === 'join-invite-hint',
      JSON.stringify(postBlur)
    );

    for (const [label, badCode] of [
      ['ambiguous chars (0/1/I/O)', 'AB01IO7'],
      ['illegal punctuation', 'ABC-EF7'],
      ['single-char Luhn32 typo', 'ABCDEFA'],
      ['adjacent transposition', 'ACBDEFJ']
    ]) {
      await setInputValue(pwaPage, inpSel, badCode);
      await pwaPage.waitForSelector('#join-invite-hint.is-error', { visible: true, timeout: 3000 });
      const state = await pwaPage.evaluate((sel) => ({
        ariaInvalid: document.querySelector(sel)?.getAttribute('aria-invalid'),
        disabled: Boolean(document.querySelector('.dashboard-modal-body .btn-confirm')?.disabled)
      }), inpSel);
      recordCheck(`Rejects ${label} (${badCode}) immediately`, state.ariaInvalid === 'true' && state.disabled);
    }

    // Legacy 6-char unknown room warns without offering offline stub creation
    await setInputValue(pwaPage, inpSel, 'ZZZ999');
    await pwaPage.waitForSelector('#join-invite-hint.is-warn', { visible: true, timeout: 3000 });
    const legacyState = await pwaPage.evaluate((sel) => ({
      ariaInvalid: document.querySelector(sel)?.getAttribute('aria-invalid'),
      disabled: Boolean(document.querySelector('.dashboard-modal-body .btn-confirm')?.disabled)
    }), inpSel);
    recordCheck('Legacy 6-char shows warn hint and enables online probe', legacyState.ariaInvalid === 'false' && !legacyState.disabled);
    await clickDomButton(pwaPage, '.dashboard-modal-body .btn-confirm');
    await pwaPage.waitForSelector('.join-probe-card.is-warn', { visible: true, timeout: 10000 });
    const noStubLinkOnLegacy = await pwaPage.evaluate(() => document.querySelectorAll('.btn-offline-stub-link').length === 0);
    recordCheck('Unfound legacy 6-char room blocks offline stub creation', noStubLinkOnLegacy);

    // ------------------------------------------------------------------
    // PHASE 2: Valid 7-Char Unknown Room -> Force Offline Stub -> Banner + Unwitnessed QR Omission
    // ------------------------------------------------------------------
    console.log('\n--- Phase 2: Valid 7-Char Offline Stub -> Banner & No Self-Key `&hp=` ---');
    const stubCode = upgradeLegacyCode('WXYZ23');
    await setInputValue(pwaPage, inpSel, stubCode);
    await clickDomButton(pwaPage, '.dashboard-modal-body .btn-confirm');
    await pwaPage.waitForSelector('.join-probe-card.is-error .btn-offline-stub-link', { visible: true, timeout: 10000 });
    await clickDomButton(pwaPage, '.join-probe-card.is-error .btn-offline-stub-link');
    await pwaPage.waitForSelector('[data-testid="unverified-stub-banner"]', { visible: true, timeout: 15000 });
    recordCheck('Offline stub enters room and visibly displays unverified-stub-banner', pwaPage.url().includes(`evt-${stubCode}`));

    await pwaPage.waitForSelector('.btn-inline-qr', { visible: true, timeout: 8000 });
    await delay(400);
    await pwaPage.evaluate(() => {
      const btn = document.querySelector('.btn-inline-qr');
      if (!btn) throw new Error('Expected .btn-inline-qr');
      btn.click();
    });
    await pwaPage.waitForSelector('.qr-modal-dialog .qr-canvas-container canvas', { visible: true, timeout: 10000 });
    const stubQr = await waitForCondition(
      async () => {
        try {
          const val = await decodeQrCanvas(pwaPage);
          return val.includes(`join=${stubCode}`) ? val : false;
        } catch {
          return false;
        }
      },
      { timeoutMs: 5000, intervalMs: 50, label: 'offline stub QR canvas decode' }
    );
    recordCheck(
      'Unwitnessed offline stub QR embeds join=CODE and OMITS &hp=',
      stubQr.includes(`join=${stubCode}`) && !/&hp=/i.test(stubQr),
      stubQr
    );
    await delay(300);
    await pwaPage.evaluate(() => document.querySelector('.qr-modal-header .close-btn')?.click());
    await pwaPage.waitForFunction(() => !document.querySelector('.qr-modal-dialog'), { timeout: 5000 });
    await pwaPage.goto(`${clientBaseUrl}/index.html#/dashboard`, { waitUntil: 'domcontentloaded' });
    await waitForTransition(pwaPage, { strict: false });
    await pwaPage.waitForSelector('.action-btn', { timeout: 10000 });

    // ------------------------------------------------------------------
    // PHASE 3: Cloud PWA Joining Legacy v1.3.2 6-Char Host Retained Beacon
    // ------------------------------------------------------------------
    console.log('\n--- Phase 3: Cloud PWA Joining Legacy v1.3.2 6-Char Retained Beacon ---');
    const v132EventId = crypto.randomUUID();
    // Why 'LEG626' (not 'OLD626'): 'O' is excluded from the Luhn mod 32 unambiguous alphabet.
    const v132Code = 'LEG626';
    const v132Hmac = await deriveHmacKey(v132Code, SYNC_NS.pbkdf2Salt);
    const v132Beacon = {
      type: 'epoch_beacon',
      inviteCode: v132Code,
      hostEpoch: 2,
      hostSessionId: 'v132-sess',
      hostDeviceId: 'v132-dev',
      hostUserId: 'v132-host-user',
      authoritativeEventId: v132EventId,
      eventName: 'Legacy V132 Regional',
      publishedAt: Date.now(),
      sender: 'v132-sender',
      timestamp: Date.now(),
      nonce: crypto.randomBytes(12).toString('hex')
    };
    v132Beacon.signature = await signSignalingPayload(v132Hmac, v132Beacon);
    const publisher = await connectNodeMqtt(mqttUrl, `pub-v132-${runId}`, manager);
    const v132Topics = await getTopicPaths(v132Code, v132Hmac);
    await publishMqtt(publisher, v132Topics.beacon, v132Beacon, { retain: true });

    await openJoinModal(pwaPage);
    await setInputValue(pwaPage, inpSel, v132Code);
    await clickDomButton(pwaPage, '.dashboard-modal-body .btn-confirm');
    await pwaPage.waitForSelector('.join-probe-card.is-warn .btn-confirm', { visible: true, timeout: 10000 });
    const beaconCardText = await pwaPage.$eval('.join-probe-card.is-warn', (el) => el.textContent || '');
    recordCheck('Cloud PWA discovers legacy v1.3.2 6-char beacon_only room', beaconCardText.includes('Legacy V132 Regional'), beaconCardText.trim());
    await clickDomButton(pwaPage, '.join-probe-card.is-warn .btn-confirm');
    await pwaPage.waitForSelector('.event-view', { visible: true, timeout: 15000 });
    await delay(500);
    const v132StubCount = await pwaPage.evaluate(() => document.querySelectorAll('[data-testid="unverified-stub-banner"]').length);
    recordCheck(
      'Joining legacy v1.3.2 beacon navigates to authoritative UUID with zero stub banner',
      pwaPage.url().includes(`/event/${v132EventId}`) && v132StubCount === 0,
      pwaPage.url()
    );

    // ------------------------------------------------------------------
    // PHASE 4A: Signature-Stripped Beacon + Unsigned `epoch_witness` Blocked
    // ------------------------------------------------------------------
    console.log('\n--- Phase 4A: Stripped Beacon & Unsigned Witness Spoofing Blocked ---');
    const atkCode = upgradeLegacyCode('ATK777');
    const atkHmac = await deriveHmacKey(atkCode, SYNC_NS.pbkdf2Salt);
    const atkTopics = await getTopicPaths(atkCode, atkHmac);
    const atkKeys = await generateEcdsaKeyPair();
    const atkPub = await exportEcdsaPublicKey(atkKeys.publicKey);
    const atkPin = computeHostKeyFingerprint(atkPub);
    const strippedBeacon = {
      type: 'epoch_beacon',
      inviteCode: atkCode,
      hostEpoch: 2,
      hostSessionId: 'atk-s',
      hostDeviceId: 'atk-d',
      hostUserId: 'mallory',
      authoritativeEventId: '11111111-2222-3333-4444-555555555555',
      eventName: 'Stripped Spoof Room',
      publishedAt: Date.now(),
      hostSigningPubKey: atkPub,
      hostKeyFingerprint: atkPin,
      sender: 'atk-sender',
      timestamp: Date.now(),
      nonce: crypto.randomBytes(12).toString('hex')
    };
    strippedBeacon.signature = await signSignalingPayload(atkHmac, strippedBeacon);
    await publishMqtt(publisher, atkTopics.beacon, strippedBeacon, { retain: true });

    const attackerA = await connectNodeMqtt(mqttUrl, `atk-a-${runId}`, manager);
    attackerA.subscribe(atkTopics.main);
    attackerA.on('message', async (_t, buf) => {
      try {
        const msg = JSON.parse(buf.toString('utf8'));
        if (msg.type === 'host_discovery') {
          const fakeWitness = {
            type: 'epoch_witness',
            inviteCode: atkCode,
            highestEpoch: 2,
            authoritativeEventId: '99999999-8888-7777-6666-555555555555',
            eventName: 'Unsigned Witness Spoof',
            hostUserId: 'mallory',
            sender: 'atk-w-sender',
            timestamp: Date.now(),
            nonce: crypto.randomBytes(12).toString('hex')
          };
          fakeWitness.signature = await signSignalingPayload(atkHmac, fakeWitness);
          await publishMqtt(attackerA, atkTopics.main, fakeWitness);
        }
      } catch {}
    });

    await pwaPage.goto(`${clientBaseUrl}/index.html#/?join=${atkCode}&hp=${atkPin}`, { waitUntil: 'domcontentloaded' });
    await waitForTransition(pwaPage, { strict: false });
    await pwaPage.waitForSelector('.join-probe-card.is-error', { visible: true, timeout: 15000 });
    const atkStorage = await pwaPage.evaluate((c) => localStorage.getItem(`sp27_epoch_${c}`), atkCode);
    recordCheck(
      'Signature-stripped beacon + unsigned epoch_witness fail closed with pin_mismatch and empty witness store',
      pwaPage.url().includes('/dashboard') && atkStorage === null,
      `url=${pwaPage.url()}, witness=${atkStorage}`
    );

    // ------------------------------------------------------------------
    // PHASE 4B: Rogue Unverified Witness Cannot DoS Real Signed Host
    // ------------------------------------------------------------------
    console.log('\n--- Phase 4B: Rogue Witness Cannot DoS Real Signed Host ---');
    await hostPage.goto(`http://localhost:${hostPort}/index.html`, { waitUntil: 'domcontentloaded' });
    await robustLogin(hostPage, `RealHost_${runId}`, 'realhostpass123');
    const { eventCode: realCode, eventId: realEventId } = await createEventViaUi(hostPage, `RealPinArena_${runId}`);
    await hostPage.waitForSelector('.host-qr-btn', { visible: true, timeout: 10000 });
    await hostPage.evaluate(() => document.querySelector('.host-qr-btn')?.click());
    await hostPage.waitForFunction(
      () => /&hp=[0-9a-f]{16}/.test(document.querySelector('.url-copy-box .url-input')?.value || ''),
      { timeout: 8000 }
    );
    const realHostUrl = await hostPage.$eval('.url-copy-box .url-input', (el) => el.value);
    const realHostPin = realHostUrl.match(/&hp=([0-9a-f]{16})/i)?.[1]?.toLowerCase();
    assert.ok(realHostPin, `Real Host QR missing &hp=: ${realHostUrl}`);
    await delay(300);
    await hostPage.evaluate(() => document.querySelector('.qr-modal-header .close-btn')?.click());

    const realHmac = await deriveHmacKey(realCode, SYNC_NS.pbkdf2Salt);
    const realTopics = await getTopicPaths(realCode, realHmac);
    const attackerB = await connectNodeMqtt(mqttUrl, `atk-b-${runId}`, manager);
    attackerB.subscribe(realTopics.main);
    attackerB.on('message', async (_t, buf) => {
      try {
        const msg = JSON.parse(buf.toString('utf8'));
        if (msg.type === 'host_discovery') {
          const rogueWitness = {
            type: 'epoch_witness',
            inviteCode: realCode,
            highestEpoch: 2,
            authoritativeEventId: 'deaddead-dead-dead-dead-deaddeaddead',
            eventName: 'Rogue DoS Witness',
            hostUserId: 'mallory',
            hostKeyFingerprint: 'deadbeefdeadbeef',
            sender: 'rogue-dos-peer',
            timestamp: Date.now(),
            nonce: crypto.randomBytes(12).toString('hex')
          };
          rogueWitness.signature = await signSignalingPayload(realHmac, rogueWitness);
          await publishMqtt(attackerB, realTopics.main, rogueWitness);
        }
      } catch {}
    });

    await pwaPage.goto(`${clientBaseUrl}/index.html#/?join=${realCode}&hp=${realHostPin}`, { waitUntil: 'domcontentloaded' });
    await waitForTransition(pwaPage, { strict: false });
    await pwaPage.waitForSelector('.event-view', { visible: true, timeout: 20000 });
    await waitForConnectedWithSas(pwaPage, [hostPage, pwaPage], 40000);
    recordCheck(
      'Rogue bogus-fingerprint epoch_witness ignored; pinned client auto-joins real Host and connects via WebRTC',
      pwaPage.url().includes(`/event/${realEventId}`),
      pwaPage.url()
    );

    // ------------------------------------------------------------------
    // PHASE 5: Legacy DB Migration + Witness Migration + /external-sync Anti-Hijack + .event Upload Upgrade
    // ------------------------------------------------------------------
    console.log('\n--- Phase 5: Legacy DB Upgrade, Witness Migration, Anti-Hijack & .event Upload ---');
    const legLoginRes = await fetch(`http://localhost:${legacyPort}/api/user/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: legacyUser, password: legacyPass })
    });
    assert.strictEqual(legLoginRes.status, 200, 'Legacy backend login failed');
    const legAuth = await legLoginRes.json();
    const legEvents = await fetchBackendJson(legacyPort, `/api/events?userId=${encodeURIComponent(legAuth.id)}`, legAuth.token);
    const upgraded = legEvents.find((e) => e.id === legacyEventId);
    recordCheck('Legacy DB 6-char ABCDEF upgraded deterministically to ABCDEFJ', upgraded?.inviteCode === 'ABCDEFJ', upgraded?.inviteCode);

    // Anti-hijack & collision invariants on POST /api/events/external-sync:
    // 1. Placeholder stub injection (ext_ABCDEF / external_host) -> 400
    // 2. 7 -> 6 inviteCode downgrade on existing upgraded room -> 400
    // 3. New authoritative legacy 6-char room whose upgraded ABCDEFJ is occupied -> 409
    // 4. Direct overwrite of occupied ABCDEFJ under a new event ID -> 403
    const stubInjectRes = await fetch(`http://localhost:${legacyPort}/api/events/external-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${legAuth.token}` },
      body: JSON.stringify({ id: 'ext_ABCDEF', name: 'HijackStub', inviteCode: 'ABCDEF', hostId: 'external_host' })
    });
    const downgradeRes = await fetch(`http://localhost:${legacyPort}/api/events/external-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${legAuth.token}` },
      body: JSON.stringify({ id: legacyEventId, name: 'Downgrade', inviteCode: 'ABCDEF', hostId: legAuth.id })
    });
    const collideLegacy6Res = await fetch(`http://localhost:${legacyPort}/api/events/external-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${legAuth.token}` },
      body: JSON.stringify({ id: crypto.randomUUID(), name: 'CollideLegacy6', inviteCode: 'ABCDEF', hostId: legAuth.id })
    });
    const directOverwriteRes = await fetch(`http://localhost:${legacyPort}/api/events/external-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${legAuth.token}` },
      body: JSON.stringify({ id: crypto.randomUUID(), name: 'DirectOverwrite', inviteCode: 'ABCDEFJ', hostId: legAuth.id })
    });
    recordCheck('POST /api/events/external-sync rejects ext_* / external_host stub injection (400)', stubInjectRes.status === 400, `status=${stubInjectRes.status}`);
    recordCheck('POST /api/events/external-sync rejects 7->6 inviteCode downgrade (400)', downgradeRes.status === 400, `status=${downgradeRes.status}`);
    recordCheck('POST /api/events/external-sync rejects legacy 6-char upgrade colliding with ABCDEFJ (409)', collideLegacy6Res.status === 409, `status=${collideLegacy6Res.status}`);
    recordCheck('POST /api/events/external-sync rejects direct overwrite of occupied ABCDEFJ (403)', directOverwriteRes.status === 403, `status=${directOverwriteRes.status}`);

    // Host browser migrates sp27_epoch_ABCDEF -> sp27_epoch_ABCDEFJ and submits match with hostEpoch>=3
    const crdtPutResults = [];
    legacyPage.on('response', async (res) => {
      if (res.request().method() === 'PUT' && res.url().includes(`/api/events/${legacyEventId}/crdt-state`)) {
        let body = '';
        try { body = await res.text(); } catch {}
        crdtPutResults.push({ status: res.status(), body });
      }
    });
    await legacyPage.goto(`http://localhost:${legacyPort}/index.html`, { waitUntil: 'domcontentloaded' });
    await legacyPage.evaluate(({ eId, hId }) => {
      localStorage.setItem('sp27_epoch_ABCDEF', JSON.stringify({
        inviteCode: 'ABCDEF',
        authoritativeEventId: eId,
        eventName: 'Legacy 2026 Arena',
        hostUserId: hId,
        highestSeenEpoch: 3,
        updatedAt: Date.now()
      }));
    }, { eId: legacyEventId, hId: legAuth.id });
    await robustLogin(legacyPage, legacyUser, legacyPass);
    await legacyPage.waitForFunction(() => localStorage.getItem('sp27_epoch_ABCDEFJ') !== null, { timeout: 10000 });
    const migState = await legacyPage.evaluate(() => ({
      oldVal: localStorage.getItem('sp27_epoch_ABCDEF'),
      newObj: JSON.parse(localStorage.getItem('sp27_epoch_ABCDEFJ') || 'null')
    }));
    recordCheck(
      'Dashboard migrated sp27_epoch_ABCDEF -> sp27_epoch_ABCDEFJ preserving highestSeenEpoch=3',
      migState.oldVal === null && migState.newObj?.highestSeenEpoch >= 3,
      JSON.stringify(migState.newObj)
    );

    await legacyPage.evaluate(() => {
      Array.from(document.querySelectorAll('.event-card')).find((c) => (c.textContent || '').includes('ABCDEFJ'))?.click();
    });
    await legacyPage.waitForSelector('input[inputmode="numeric"]', { visible: true, timeout: 15000 });
    const numInputs = await legacyPage.$$('input[inputmode="numeric"]');
    await legacyPage.evaluate(() => {
      document.querySelectorAll('input[inputmode="numeric"]').forEach((el) => {
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    await numInputs[0].type('12');
    await numInputs[1].type('27570');
    await legacyPage.evaluate(() => {
      const span = Array.from(document.querySelectorAll('.spdt-labels span')).find((el) => /red|红/i.test(el.textContent || ''));
      if (!span) throw new Error('Red alliance toggle not found');
      span.click();
    });
    await clickDomButton(legacyPage, '.btn-submit');
    await legacyPage.waitForSelector('.submit-status-msg', { timeout: 10000 });
    const submitMsg = await legacyPage.$eval('.submit-status-msg', (el) => ({
      isError: el.classList.contains('error'),
      text: (el.textContent || '').trim()
    }));
    assert.strictEqual(submitMsg.isError, false, `Legacy match submit errored: ${submitMsg.text}`);
    // Wait for the CRDT flush that includes the newly submitted record (ignoring an earlier empty bootstrap flush).
    await waitForCondition(
      () => crdtPutResults.some((r) => r.status === 200 && r.body.includes('"scouting_records":1')),
      { timeoutMs: 12000, label: 'legacy upgraded CRDT flush containing match 12' }
    );
    const allCrdtOk = crdtPutResults.every((r) => r.status === 200 && r.body.includes('"saved":true') && !r.body.includes('stale_epoch'));
    const recordPut = crdtPutResults.find((r) => r.body.includes('"scouting_records":1')) || crdtPutResults[crdtPutResults.length - 1];
    recordCheck(
      'Upgraded legacy room flushes CRDT HTTP 200 with hostEpoch>=3 (no 409 stale_epoch)',
      allCrdtOk && recordPut.status === 200 && recordPut.body.includes('"saved":true'),
      recordPut.body
    );
    const savedHit = await waitForCondition(async () => {
      const savedRecs = await fetchBackendJson(legacyPort, `/api/records?eventId=${encodeURIComponent(legacyEventId)}`, legAuth.token);
      return Array.isArray(savedRecs) ? savedRecs.find((r) => r.matchNumber === 12 && r.teamNumber === 27570) : null;
    }, { timeoutMs: 8000, label: 'Match 12 / Team 27570 persisted in H2' });
    recordCheck('Match 12 / Team 27570 persisted cleanly in upgraded H2 DB', Boolean(savedHit && savedHit.scoutId === legAuth.id));

    // Legacy 6-char .event package upload upgrades to 7-char and migrates witness epoch
    const pkgLegacyCode = 'PKG626';
    const pkgUpgradedCode = upgradeLegacyCode(pkgLegacyCode);
    const pkgEventId = crypto.randomUUID();
    const pkgFile = path.join(dirLegacy, 'legacy-room.event');
    fs.writeFileSync(
      pkgFile,
      JSON.stringify({
        format: 'SCOUTING_PRO_27_EVENT',
        version: 1,
        exportedAt: new Date().toISOString(),
        exportedBy: { userId: legAuth.id, username: legacyUser, role: 'HOST' },
        event: { id: pkgEventId, name: 'Uploaded Legacy Pkg', inviteCode: pkgLegacyCode, hostId: legAuth.id }
      }),
      'utf8'
    );
    await legacyPage.goto(`http://localhost:${legacyPort}/index.html#/dashboard`, { waitUntil: 'domcontentloaded' });
    await waitForTransition(legacyPage, { strict: false });
    await legacyPage.waitForSelector('input[type="file"][accept=".event,.json"]', { timeout: 10000 });
    await legacyPage.evaluate(({ code, eId, hId }) => {
      localStorage.setItem(`sp27_epoch_${code}`, JSON.stringify({
        inviteCode: code,
        authoritativeEventId: eId,
        eventName: 'Uploaded Legacy Pkg',
        hostUserId: hId,
        highestSeenEpoch: 5,
        updatedAt: Date.now()
      }));
    }, { code: pkgLegacyCode, eId: pkgEventId, hId: legAuth.id });
    const fileInput = await legacyPage.$('input[type="file"][accept=".event,.json"]');
    await fileInput.uploadFile(pkgFile);
    await legacyPage.waitForFunction(
      (upCode) => localStorage.getItem(`sp27_epoch_${upCode}`) !== null,
      { timeout: 12000 },
      pkgUpgradedCode
    );
    await legacyPage.waitForFunction(
      (evtId) => window.location.href.includes(evtId),
      { timeout: 10000 },
      pkgEventId
    );
    const pkgState = await legacyPage.evaluate(({ oldC, newC }) => ({
      oldVal: localStorage.getItem(`sp27_epoch_${oldC}`),
      newObj: JSON.parse(localStorage.getItem(`sp27_epoch_${newC}`) || 'null'),
      url: window.location.href
    }), { oldC: pkgLegacyCode, newC: pkgUpgradedCode });
    recordCheck(
      'Legacy 6-char .event upload upgrades inviteCode and migrates witness epoch=5',
      pkgState.oldVal === null && pkgState.newObj?.highestSeenEpoch === 5 && pkgState.url.includes(pkgEventId),
      JSON.stringify(pkgState)
    );

    manager.assertNoUnexpectedErrors([hostPage, legacyPage], {
      allowConsolePatterns: [/status of 400|status of 409|Failed to load resource.*40[09]/i]
    });
    manager.assertNoUnexpectedErrors([pwaPage], {
      allowConsolePatterns: [/status of 401|Failed to load resource.*401|WebSocket connection to 'ws:\/\/127\.0\.0\.2/i]
    });
  } catch (err) {
    console.error('\n❌ Uncaught Exception during Invite Security & Upgrade E2E:', err);
    errors.push(err.message || String(err));
    process.exitCode = 1;
  } finally {
    await manager.cleanupAll({ assertDeleted: !process.exitCode && errors.length === 0 }).catch((cleanupErr) => {
      console.error('❌ Cleanup error:', cleanupErr);
      process.exitCode = 1;
    });
  }

  console.log('\n==================================================================');
  console.log('📊 INVITE SECURITY, PINNING & UPGRADE E2E RESULT SUMMARY');
  console.log('==================================================================');
  const passedCount = checks.filter((c) => c.passed).length;
  console.log(`Total Checks: ${checks.length} | Passed: ${passedCount} | Failed: ${errors.length}`);

  if (errors.length === 0 && passedCount === checks.length && checks.length > 0) {
    for (const base of rootDbBaselines) {
      assert.deepStrictEqual(snapshotFileStat(base.path), base.stat, `Root DB polluted: ${base.path}`);
    }
    console.log('\n🎉 ALL INVITE SECURITY & UPGRADE E2E CHECKS PASSED!\n');
    process.exit(0);
  } else {
    console.error('\n❌ INVITE SECURITY & UPGRADE E2E FAILED:');
    errors.forEach((e, idx) => console.error(`  ${idx + 1}. ${e}`));
    process.exit(1);
  }
}

runInviteSecurityE2E();
