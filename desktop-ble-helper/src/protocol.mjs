import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const BLE_GATT_INBOX_UUIDS = Object.freeze({
  serviceUuid: '27570001-2727-4e46-9b27-53503237424c',
  infoCharUuid: '27570002-2727-4e46-9b27-53503237424c',
  handshakeCharUuid: '27570003-2727-4e46-9b27-53503237424c',
  txChunkCharUuid: '27570004-2727-4e46-9b27-53503237424c',
  statusCharUuid: '27570005-2727-4e46-9b27-53503237424c',
  cccdUuid: '00002902-0000-1000-8000-00805f9b34fb'
});

export const TOPIC_HASH_SUFFIX = '-scoutingpro27';
export const HKDF_INFO = 'sp27-ble-gatt-inbox-v1';
export const AAD_PREFIX = 'SP27BLE1|';
export const CHUNK_HEADER_BYTES = 8;
export const CHUNK_FLAG_LAST = 0x0001;
export const MAX_PAYLOAD_BYTES = 512 * 1024;
export const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
export const ACK_WINDOW_CHUNKS = 8;
export const MAX_CONCURRENT_SESSIONS = 4;
export const SESSION_TTL_MS = 30_000;
export const DEDUPE_TTL_MS = 15 * 60_000;
export const DEDUPE_MAX_ENTRIES = 1024;

export function computeRoomHashPrefix(inviteCode) {
  const normalized = String(inviteCode || '').trim().toUpperCase() + TOPIC_HASH_SUFFIX;
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

export function generateEphemeralKeyPair() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    ecdh,
    publicKey65: ecdh.getPublicKey(null, 'uncompressed')
  };
}

export function keyPairFromPrivateHex(privHex) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privHex, 'hex'));
  return {
    ecdh,
    publicKey65: ecdh.getPublicKey(null, 'uncompressed')
  };
}

export function buildAad(roomHashPrefix, sidHex, pktId, payloadType) {
  // Bind sidHex into GCM AAD so ciphertext intercepted from one BLE session cannot be replayed
  // inside another session ID (even with the same pktId and ephemeral key material).
  return Buffer.from(`${AAD_PREFIX}${roomHashPrefix}|${sidHex}|${pktId}|${payloadType}`, 'utf8');
}

export function deriveSessionCrypto(localKeyPair, remotePub65, roomHashPrefix, nonceBuf) {
  const remoteBuf = Buffer.isBuffer(remotePub65) ? remotePub65 : Buffer.from(remotePub65);
  if (remoteBuf.length !== 65 || remoteBuf[0] !== 0x04) {
    throw new Error('Remote public key must be a 65-byte uncompressed P-256 point');
  }
  const roomPrefixBuf = Buffer.from(roomHashPrefix.toLowerCase(), 'hex');
  if (roomPrefixBuf.length !== 8) {
    throw new Error('roomHashPrefix must be 8 bytes (16 hex chars)');
  }
  const nonce = Buffer.isBuffer(nonceBuf) ? nonceBuf : Buffer.from(nonceBuf);
  if (nonce.length !== 16) {
    throw new Error('nonce must be 16 bytes');
  }

  const sharedSecret = localKeyPair.ecdh.computeSecret(remoteBuf);
  const salt = Buffer.concat([roomPrefixBuf, nonce]);
  const aesKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(HKDF_INFO, 'utf8'), 32)
  );

  const localPub = localKeyPair.publicKey65;
  const cmp = Buffer.compare(localPub, remoteBuf);
  const first = cmp <= 0 ? localPub : remoteBuf;
  const second = cmp <= 0 ? remoteBuf : localPub;
  const sasDigest = crypto
    .createHash('sha256')
    .update(Buffer.concat([first, second, roomPrefixBuf, nonce]))
    .digest();
  const sasDigits = String((sasDigest.readUInt32BE(0) & 0x7fffffff) % 10_000).padStart(4, '0');

  return { sharedSecret, aesKey, sasDigits };
}

export function encryptPayload(aesKey, plaintextBuf, aadBuf, ivOverride) {
  const iv = ivOverride ? Buffer.from(ivOverride) : crypto.randomBytes(12);
  if (iv.length !== 12) throw new Error('GCM IV must be 12 bytes');
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(aadBuf);
  const ct = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ct, tag]);
}

export function decryptPayload(aesKey, blobBuf, aadBuf) {
  if (blobBuf.length <= 28) {
    throw new Error('Ciphertext blob too short');
  }
  const iv = blobBuf.subarray(0, 12);
  const tag = blobBuf.subarray(blobBuf.length - 16);
  const ct = blobBuf.subarray(12, blobBuf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAAD(aadBuf);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function encodeChunk(sid, chunkIndex, isLast, chunkData) {
  const data = Buffer.isBuffer(chunkData) ? chunkData : Buffer.from(chunkData);
  const hdr = Buffer.alloc(CHUNK_HEADER_BYTES);
  hdr.writeUInt32BE(sid >>> 0, 0);
  hdr.writeUInt16BE(chunkIndex & 0xffff, 4);
  hdr.writeUInt16BE(isLast ? CHUNK_FLAG_LAST : 0, 6);
  return Buffer.concat([hdr, data]);
}

export function decodeChunk(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (raw.length < CHUNK_HEADER_BYTES) return null;
  const sid = raw.readUInt32BE(0);
  const chunkIndex = raw.readUInt16BE(4);
  const flags = raw.readUInt16BE(6);
  return {
    sid,
    chunkIndex,
    isLast: (flags & CHUNK_FLAG_LAST) !== 0,
    data: raw.subarray(CHUNK_HEADER_BYTES)
  };
}

export class BleGattInboxSessionManager {
  constructor({
    roomHashPrefix,
    name = 'SP27 Desktop Host',
    eventId = '',
    role = 'desktop_host',
    maxBytes = MAX_PAYLOAD_BYTES,
    onPacketComplete = async () => ({ accepted: 0, dropped: 0 }),
    clock = () => Date.now(),
    keyPairFactory = () => generateEphemeralKeyPair()
  }) {
    this.roomHashPrefix = String(roomHashPrefix || '').toLowerCase();
    this.name = name;
    this.eventId = eventId;
    this.role = role;
    this.maxBytes = maxBytes;
    this.onPacketComplete = onPacketComplete;
    this.clock = clock;
    this.keyPair = keyPairFactory();
    this.sessions = new Map();
    this.seenPackets = new Map();
  }

  getInfoJson() {
    const info = {
      v: 1,
      role: this.role,
      room: this.roomHashPrefix,
      name: this.name,
      maxBytes: this.maxBytes,
      pub: this.keyPair.publicKey65.toString('base64url')
    };
    if (this.eventId) info.eventId = this.eventId;
    return JSON.stringify(info);
  }

  _pruneSessions() {
    const now = this.clock();
    for (const [sid, s] of this.sessions.entries()) {
      if (now - s.createdAt > SESSION_TTL_MS) {
        this.sessions.delete(sid);
      }
    }
    while (this.sessions.size >= MAX_CONCURRENT_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.sessions.delete(oldestKey);
    }
  }

  _isDuplicate(pktId) {
    const now = this.clock();
    const prev = this.seenPackets.get(pktId);
    return prev !== undefined && now - prev >= 0 && now - prev <= DEDUPE_TTL_MS;
  }

  _markSeen(pktId) {
    this.seenPackets.set(pktId, this.clock());
    while (this.seenPackets.size > DEDUPE_MAX_ENTRIES) {
      const oldestKey = this.seenPackets.keys().next().value;
      if (oldestKey === undefined) break;
      this.seenPackets.delete(oldestKey);
    }
  }

  handleHandshake(rawJsonBuf, negotiatedMtu = 247) {
    let msg;
    try {
      msg = JSON.parse(Buffer.from(rawJsonBuf).toString('utf8'));
    } catch {
      return { sid: 0, state: 'rejected', code: 'bad_json', msg: 'Invalid handshake JSON' };
    }
    const sid = Number(msg.sid) >>> 0;
    if (msg.v !== 1 || !Number.isInteger(sid) || sid === 0) {
      return { sid, state: 'rejected', code: 'bad_version', msg: 'Unsupported handshake version or sid' };
    }
    if (String(msg.room || '').toLowerCase() !== this.roomHashPrefix) {
      return { sid, state: 'rejected', code: 'room_mismatch', msg: 'Event room mismatch' };
    }
    if (msg.enc !== 'aes-256-gcm' || (msg.comp !== 'none' && msg.comp !== 'gzip')) {
      return { sid, state: 'rejected', code: 'bad_cipher', msg: 'Unsupported cipher or compression' };
    }
    const totalLen = Number(msg.totalLen);
    if (!Number.isInteger(totalLen) || totalLen <= 28 || totalLen > this.maxBytes) {
      return { sid, state: 'rejected', code: 'payload_too_large', msg: 'Payload exceeds allowed limit' };
    }
    const pktId = String(msg.pktId || '').trim();
    if (!pktId || pktId.length > 64) {
      return { sid, state: 'rejected', code: 'bad_pkt_id', msg: 'Invalid packet ID' };
    }
    const expectedSha = String(msg.sha256 || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
      return { sid, state: 'rejected', code: 'bad_sha256', msg: 'Invalid sha256 digest field' };
    }
    const payloadType = String(msg.type || 'sync_package');

    let cryptoCtx;
    try {
      const remotePub = Buffer.from(String(msg.pub || ''), 'base64url');
      const nonce = Buffer.from(String(msg.nonce || ''), 'base64url');
      cryptoCtx = deriveSessionCrypto(this.keyPair, remotePub, this.roomHashPrefix, nonce);
    } catch (err) {
      return { sid, state: 'rejected', code: 'bad_key', msg: err.message };
    }

    this._pruneSessions();
    this.sessions.set(sid, {
      sid,
      sidHex: sid.toString(16).padStart(8, '0'),
      pktId,
      payloadType,
      comp: msg.comp,
      totalLen,
      expectedSha,
      aesKey: cryptoCtx.aesKey,
      sasDigits: cryptoCtx.sasDigits,
      createdAt: this.clock(),
      nextSeq: 0,
      bytesReceived: 0,
      chunks: []
    });

    return {
      sid,
      state: 'ready',
      sas: cryptoCtx.sasDigits,
      mtu: negotiatedMtu,
      nextSeq: 0
    };
  }

  async handleChunk(rawBuf) {
    const chunk = decodeChunk(rawBuf);
    if (!chunk) {
      return { sid: 0, state: 'rejected', code: 'bad_chunk', msg: 'Malformed chunk header' };
    }
    const session = this.sessions.get(chunk.sid);
    if (!session) {
      return { sid: chunk.sid, state: 'rejected', code: 'unknown_session', msg: 'No active session' };
    }
    if (chunk.chunkIndex !== session.nextSeq) {
      return {
        sid: chunk.sid,
        state: 'rejected',
        code: 'out_of_order',
        msg: `Expected chunk ${session.nextSeq}, got ${chunk.chunkIndex}`
      };
    }
    if (session.bytesReceived + chunk.data.length > session.totalLen) {
      this.sessions.delete(chunk.sid);
      return { sid: chunk.sid, state: 'rejected', code: 'overflow', msg: 'Chunk exceeds declared totalLen' };
    }

    session.chunks.push(Buffer.from(chunk.data));
    session.bytesReceived += chunk.data.length;
    session.nextSeq += 1;

    if (!chunk.isLast) {
      if (session.nextSeq % ACK_WINDOW_CHUNKS === 0) {
        return { sid: chunk.sid, state: 'ack', nextSeq: session.nextSeq };
      }
      return null;
    }

    this.sessions.delete(chunk.sid);
    const blob = Buffer.concat(session.chunks);
    if (blob.length !== session.totalLen) {
      return { sid: chunk.sid, state: 'rejected', code: 'length_mismatch', msg: 'Declared totalLen mismatch' };
    }

    const actualSha = crypto.createHash('sha256').update(blob).digest('hex');
    if (actualSha !== session.expectedSha) {
      return { sid: chunk.sid, state: 'rejected', code: 'sha256_mismatch', msg: 'Encrypted payload checksum mismatch' };
    }

    let plaintext;
    try {
      const aad = buildAad(this.roomHashPrefix, session.sidHex, session.pktId, session.payloadType);
      plaintext = decryptPayload(session.aesKey, blob, aad);
      if (session.comp === 'gzip') {
        // Guard against zip bombs with a strict decompressed size ceiling.
        plaintext = zlib.gunzipSync(plaintext, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
      }
    } catch (err) {
      return { sid: chunk.sid, state: 'rejected', code: 'decrypt_failed', msg: err.message };
    }

    // 为什么把 pktId 去重放在解密校验通过之后（与 Kotlin 端 BleGattInboxProtocol.kt 对齐）：
    // 若在握手阶段或解密前就返回 duplicate=true，未认证攻击者既可探测某个 pktId 是否已投递，
    // 也能抢先伪造同 pktId 污染去重缓存导致真实数据包被静默丢弃；并发重复会话同样在此收敛。
    if (this._isDuplicate(session.pktId)) {
      return {
        sid: chunk.sid,
        state: 'accepted',
        sas: session.sasDigits,
        duplicate: true,
        accepted: 0,
        dropped: 0
      };
    }

    try {
      const outcome = await this.onPacketComplete({
        sid: session.sid,
        pktId: session.pktId,
        payloadType: session.payloadType,
        sasCode: session.sasDigits,
        plaintextUtf8: plaintext.toString('utf8')
      });
      this._markSeen(session.pktId);
      return {
        sid: chunk.sid,
        state: 'accepted',
        sas: session.sasDigits,
        accepted: Number(outcome?.accepted ?? 0),
        dropped: Number(outcome?.dropped ?? 0),
        ...(outcome?.duplicate ? { duplicate: true } : {})
      };
    } catch (err) {
      return { sid: chunk.sid, state: 'rejected', code: 'ingest_failed', msg: err.message };
    }
  }
}
