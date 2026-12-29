import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  ACK_WINDOW_CHUNKS,
  BleGattInboxSessionManager,
  buildAad,
  computeRoomHashPrefix,
  decodeChunk,
  decryptPayload,
  deriveSessionCrypto,
  encodeChunk,
  encryptPayload,
  generateEphemeralKeyPair,
  keyPairFromPrivateHex
} from '../src/protocol.mjs';
import { ingestBlePackage } from '../src/javalinClient.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const vectorsPath = path.resolve(__dirname, '../../shared/ble-gatt-inbox-vectors.json');
const vectors = JSON.parse(fs.readFileSync(vectorsPath, 'utf8'));

test('matches shared BLE GATT Inbox v1 golden crypto vectors byte-for-byte', () => {
  assert.equal(computeRoomHashPrefix(vectors.inviteCode), vectors.roomHashPrefix);

  const serverKp = keyPairFromPrivateHex(vectors.server.privHex);
  const clientKp = keyPairFromPrivateHex(vectors.client.privHex);
  assert.equal(serverKp.publicKey65.toString('hex'), vectors.server.pub65Hex);
  assert.equal(clientKp.publicKey65.toString('hex'), vectors.client.pub65Hex);

  const nonce = Buffer.from(vectors.nonceHex, 'hex');
  const srvDerived = deriveSessionCrypto(serverKp, clientKp.publicKey65, vectors.roomHashPrefix, nonce);
  const cliDerived = deriveSessionCrypto(clientKp, serverKp.publicKey65, vectors.roomHashPrefix, nonce);

  assert.equal(srvDerived.sharedSecret.toString('hex'), vectors.sharedSecretHex);
  assert.equal(cliDerived.sharedSecret.toString('hex'), vectors.sharedSecretHex);
  assert.equal(srvDerived.aesKey.toString('hex'), vectors.aesKeyHex);
  assert.equal(cliDerived.aesKey.toString('hex'), vectors.aesKeyHex);
  assert.equal(srvDerived.sasDigits, vectors.sasDigits);
  assert.equal(cliDerived.sasDigits, vectors.sasDigits);

  const aad = buildAad(vectors.roomHashPrefix, vectors.sidHex, vectors.pktId, vectors.payloadType);
  assert.equal(aad.toString('utf8'), vectors.aadUtf8);

  const blob = encryptPayload(
    cliDerived.aesKey,
    Buffer.from(vectors.plaintextUtf8, 'utf8'),
    aad,
    Buffer.from(vectors.ivHex, 'hex')
  );
  assert.equal(blob.toString('hex'), vectors.ciphertextBlobHex);
  assert.equal(crypto.createHash('sha256').update(blob).digest('hex'), vectors.ciphertextSha256Hex);

  const decrypted = decryptPayload(srvDerived.aesKey, blob, aad);
  assert.equal(decrypted.toString('utf8'), vectors.plaintextUtf8);

  const chunk0 = encodeChunk(vectors.sid, 0, true, blob);
  assert.equal(chunk0.toString('hex'), vectors.chunk0Hex);
  const decoded = decodeChunk(chunk0);
  assert.equal(decoded.sid, vectors.sid);
  assert.equal(decoded.chunkIndex, 0);
  assert.equal(decoded.isLast, true);
  assert.equal(decoded.data.toString('hex'), vectors.ciphertextBlobHex);
});

test('streams gzipped encrypted chunks with window ACK into local Javalin mock and rejects bad room/tamper/duplicate', async () => {
  const receivedByJavalin = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/system/ble-inbox/ingest') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const parsed = JSON.parse(body);
        receivedByJavalin.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, accepted: parsed.syncPackage.payload.records.length, dropped: 0 }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const roomPrefix = computeRoomHashPrefix('FTC2027');
    const mgr = new BleGattInboxSessionManager({
      roomHashPrefix: roomPrefix,
      eventId: 'evt-local-1',
      name: 'Pit Laptop',
      onPacketComplete: async ({ pktId, payloadType, sasCode, plaintextUtf8 }) => {
        return await ingestBlePackage(baseUrl, {
          packetId: pktId,
          payloadType,
          sasCode,
          syncPackage: JSON.parse(plaintextUtf8)
        });
      }
    });

    const info = JSON.parse(mgr.getInfoJson());
    assert.equal(info.room, roomPrefix);
    const serverPub65 = Buffer.from(info.pub, 'base64url');
    const clientKp = generateEphemeralKeyPair();
    const nonce = crypto.randomBytes(16);
    const sid = 0x00112233;
    const sidHex = sid.toString(16).padStart(8, '0');
    const pktId = 'pkt_helper_flow_1';

    const samplePkg = {
      format: 'SCOUTING_PRO_27_SYNC',
      version: 1,
      packetType: 'CLIENT_PUSH',
      eventId: 'evt-local-1',
      payload: { records: [{ id: 'r1' }, { id: 'r2' }] }
    };
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(samplePkg), 'utf8'));
    const cliCrypto = deriveSessionCrypto(clientKp, serverPub65, roomPrefix, nonce);
    const aad = buildAad(roomPrefix, sidHex, pktId, 'sync_package');
    const blob = encryptPayload(cliCrypto.aesKey, gz, aad);
    const sha256 = crypto.createHash('sha256').update(blob).digest('hex');

    // Wrong room rejected
    const badRoom = mgr.handleHandshake(
      Buffer.from(JSON.stringify({
        v: 1, sid, room: '0000000000000000', pub: clientKp.publicKey65.toString('base64url'),
        nonce: nonce.toString('base64url'), pktId, type: 'sync_package',
        enc: 'aes-256-gcm', comp: 'gzip', totalLen: blob.length, sha256
      }))
    );
    assert.equal(badRoom.state, 'rejected');
    assert.equal(badRoom.code, 'room_mismatch');

    // Valid handshake
    const ready = mgr.handleHandshake(
      Buffer.from(JSON.stringify({
        v: 1, sid, room: roomPrefix, pub: clientKp.publicKey65.toString('base64url'),
        nonce: nonce.toString('base64url'), pktId, type: 'sync_package',
        enc: 'aes-256-gcm', comp: 'gzip', totalLen: blob.length, sha256
      }))
    );
    assert.equal(ready.state, 'ready');
    assert.equal(ready.sas, cliCrypto.sasDigits);

    // Split into > ACK_WINDOW_CHUNKS pieces so window ACK fires
    const chunkSize = Math.max(1, Math.floor(blob.length / (ACK_WINDOW_CHUNKS + 2)));
    const statuses = [];
    for (let offset = 0, idx = 0; offset < blob.length; offset += chunkSize, idx++) {
      const slice = blob.subarray(offset, offset + chunkSize);
      const isLast = offset + chunkSize >= blob.length;
      const st = await mgr.handleChunk(encodeChunk(sid, idx, isLast, slice));
      if (st) statuses.push(st);
    }

    assert.ok(statuses.some((s) => s.state === 'ack' && s.nextSeq === ACK_WINDOW_CHUNKS));
    const finalStatus = statuses[statuses.length - 1];
    assert.equal(finalStatus.state, 'accepted');
    assert.equal(finalStatus.accepted, 2);
    assert.equal(receivedByJavalin.length, 1);
    assert.equal(receivedByJavalin[0].sasCode, cliCrypto.sasDigits);

    // Cross-session replay of sid1's ciphertext under sid + 1 must fail GCM auth
    // because AAD binds sidHex and dedupe runs only after decryption succeeds.
    const replaySid = sid + 1;
    mgr.handleHandshake(
      Buffer.from(JSON.stringify({
        v: 1, sid: replaySid, room: roomPrefix, pub: clientKp.publicKey65.toString('base64url'),
        nonce: nonce.toString('base64url'), pktId, type: 'sync_package',
        enc: 'aes-256-gcm', comp: 'gzip', totalLen: blob.length, sha256
      }))
    );
    const replayRes = await mgr.handleChunk(encodeChunk(replaySid, 0, true, blob));
    assert.equal(replayRes.state, 'rejected');
    assert.equal(replayRes.code, 'decrypt_failed');
    assert.equal(receivedByJavalin.length, 1);

    // Freshly encrypted duplicate packetId under sid + 2 passes GCM auth and deduplicates post-decrypt.
    const dupSid = sid + 2;
    const dupSidHex = dupSid.toString(16).padStart(8, '0');
    const dupAad = buildAad(roomPrefix, dupSidHex, pktId, 'sync_package');
    const dupBlob = encryptPayload(cliCrypto.aesKey, gz, dupAad);
    const dupSha = crypto.createHash('sha256').update(dupBlob).digest('hex');
    mgr.handleHandshake(
      Buffer.from(JSON.stringify({
        v: 1, sid: dupSid, room: roomPrefix, pub: clientKp.publicKey65.toString('base64url'),
        nonce: nonce.toString('base64url'), pktId, type: 'sync_package',
        enc: 'aes-256-gcm', comp: 'gzip', totalLen: dupBlob.length, sha256: dupSha
      }))
    );
    const dup = await mgr.handleChunk(encodeChunk(dupSid, 0, true, dupBlob));
    assert.equal(dup.state, 'accepted');
    assert.equal(dup.duplicate, true);
    assert.equal(receivedByJavalin.length, 1);

    // Tampered ciphertext rejected
    const badSid = 0x44556677;
    const tamperedBlob = Buffer.from(blob);
    tamperedBlob[tamperedBlob.length - 1] ^= 0xff;
    const badSha = crypto.createHash('sha256').update(tamperedBlob).digest('hex');
    mgr.handleHandshake(
      Buffer.from(JSON.stringify({
        v: 1, sid: badSid, room: roomPrefix, pub: clientKp.publicKey65.toString('base64url'),
        nonce: nonce.toString('base64url'), pktId: 'pkt_tampered_1', type: 'sync_package',
        enc: 'aes-256-gcm', comp: 'gzip', totalLen: tamperedBlob.length, sha256: badSha
      }))
    );
    const badRes = await mgr.handleChunk(encodeChunk(badSid, 0, true, tamperedBlob));
    assert.equal(badRes.state, 'rejected');
    assert.equal(badRes.code, 'decrypt_failed');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
