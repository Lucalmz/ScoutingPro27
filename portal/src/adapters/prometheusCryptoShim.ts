/**
 * Browser WebCrypto ECDSA P-256 / SHA-256 & ECDH P-256 shim matching `prometheus-sync/utils/crypto`.
 * Generates real cryptographic signatures verifiable by ScoutingPro27 Host & Backend.
 */

export function hasSubtleCrypto(): boolean {
  return (
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined' &&
    typeof crypto.subtle.sign === 'function' &&
    typeof crypto.subtle.verify === 'function'
  );
}

export function generateNonce(length = 16): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (hasSubtleCrypto()) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic non-crypto fallback only if WebCrypto unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (v + i), 0x85ebca6b) >>> 0;
  }
  return (
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    (h1 ^ h2).toString(16).padStart(8, '0') +
    ((h1 + h2) >>> 0).toString(16).padStart(8, '0')
  ).repeat(2);
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64.trim());
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits'],
  );
}

export async function exportEcdhPublicKey(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey('raw', key);
  return Array.from(new Uint8Array(raw))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function importEcdhPublicKey(hexString: string): Promise<CryptoKey> {
  const pairs = hexString.match(/.{1,2}/g) ?? [];
  const bytes = new Uint8Array(pairs.map((byte) => parseInt(byte, 16)));
  return await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    [],
  );
}

export async function computeSecurityFingerprint(
  localPubHex: string,
  remotePubHex: string,
  inviteCode: string,
): Promise<string> {
  if (!localPubHex || !remotePubHex) return '';
  const sorted = [localPubHex.toLowerCase(), remotePubHex.toLowerCase()].sort();
  const payload = `${sorted[0]}:${sorted[1]}:${inviteCode.trim().toUpperCase()}`;
  const hex = (await sha256Hex(payload)).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

export async function generateEcdsaKeyPair(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
}

export async function exportEcdsaPublicKey(key: CryptoKey): Promise<string> {
  const spki = await crypto.subtle.exportKey('spki', key);
  return uint8ArrayToBase64(new Uint8Array(spki));
}

export async function importEcdsaPublicKey(spkiBase64: string): Promise<CryptoKey> {
  const bytes = base64ToUint8Array(spkiBase64);
  return await crypto.subtle.importKey(
    'spki',
    bytes,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  );
}

export async function signDataEcdsa(privateKey: CryptoKey, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    enc.encode(payload),
  );
  return uint8ArrayToBase64(new Uint8Array(sigBuffer));
}

export async function verifyDataEcdsa(
  publicKeySpkiBase64: string,
  payload: string,
  signatureBase64: string,
): Promise<boolean> {
  if (!publicKeySpkiBase64 || !signatureBase64 || !hasSubtleCrypto()) return false;
  try {
    const pubKey = await importEcdsaPublicKey(publicKeySpkiBase64);
    const sigBytes = base64ToUint8Array(signatureBase64);
    const enc = new TextEncoder();
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes,
      enc.encode(payload),
    );
  } catch {
    return false;
  }
}

export function deriveFallbackPublicKeyHex(seed: string): string {
  let acc = 0;
  for (let i = 0; i < seed.length; i += 1) {
    acc = (acc * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `fallback-${acc.toString(16).padStart(8, '0')}`;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

// Why: synchronous pure-JS RFC 6234 SHA-256 matches `prometheus-sync/utils/crypto` so
// `computeHostKeyFingerprint` stays synchronous and bit-identical even without WebCrypto.
function pureJsSha256Hex(data: Uint8Array): string {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const len = data.length;
  const bitLen = len * 8;
  const padLen = (56 - ((len + 1) % 64) + 64) % 64;
  const totalLen = len + 1 + padLen + 8;
  const padded = new Uint8Array(totalLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  const w = new Uint32Array(64);
  for (let i = 0; i < totalLen; i += 64) {
    for (let t = 0; t < 16; t += 1) w[t] = view.getUint32(i + t * 4, false);
    for (let t = 16; t < 64; t += 1) {
      const wt15 = w[t - 15] ?? 0;
      const wt2 = w[t - 2] ?? 0;
      const wt16 = w[t - 16] ?? 0;
      const wt7 = w[t - 7] ?? 0;
      const s0 = ((wt15 >>> 7) | (wt15 << 25)) ^ ((wt15 >>> 18) | (wt15 << 14)) ^ (wt15 >>> 3);
      const s1 = ((wt2 >>> 17) | (wt2 << 15)) ^ ((wt2 >>> 19) | (wt2 << 13)) ^ (wt2 >>> 10);
      w[t] = (((wt16 + s0) | 0) + ((wt7 + s1) | 0)) | 0;
    }
    let a = state[0] ?? 0;
    let b = state[1] ?? 0;
    let c = state[2] ?? 0;
    let d = state[3] ?? 0;
    let e = state[4] ?? 0;
    let f = state[5] ?? 0;
    let g = state[6] ?? 0;
    let h = state[7] ?? 0;
    for (let t = 0; t < 64; t += 1) {
      const kt = SHA256_K[t] ?? 0;
      const wt = w[t] ?? 0;
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (((((h + S1) | 0) + ch) | 0) + ((kt + wt) | 0)) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    state[0] = ((state[0] ?? 0) + a) | 0;
    state[1] = ((state[1] ?? 0) + b) | 0;
    state[2] = ((state[2] ?? 0) + c) | 0;
    state[3] = ((state[3] ?? 0) + d) | 0;
    state[4] = ((state[4] ?? 0) + e) | 0;
    state[5] = ((state[5] ?? 0) + f) | 0;
    state[6] = ((state[6] ?? 0) + g) | 0;
    state[7] = ((state[7] ?? 0) + h) | 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let j = 0; j < 8; j += 1) outView.setUint32(j * 4, state[j] ?? 0, false);
  return Array.from(out)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const HOST_AUTHORITY_CANONICAL_KEYS = [
  'type',
  'inviteCode',
  'hostEpoch',
  'currentEpoch',
  'hostSessionId',
  'newHostSessionId',
  'activeHostSessionId',
  'oldHostSessionId',
  'hostDeviceId',
  'activeHostDeviceId',
  'deviceId',
  'hostUserId',
  'userId',
  'username',
  'authoritativeEventId',
  'eventName',
  'publishedAt',
  'ecdhPublicKey',
  'hostIpv6',
] as const;

export function computeHostKeyFingerprint(signingPubKey: string): string {
  const clean = (signingPubKey || '').trim();
  if (!clean) return '';
  return pureJsSha256Hex(new TextEncoder().encode(clean)).slice(0, 16).toLowerCase();
}

export function buildHostAuthorityCanonicalPayload(payload: Record<string, unknown>): string {
  const canonical: Record<string, unknown> = {};
  const keys = [...HOST_AUTHORITY_CANONICAL_KEYS].sort();
  for (const key of keys) {
    const val = payload[key];
    if (val !== undefined) {
      canonical[key] = val;
    }
  }
  return JSON.stringify(canonical);
}

export async function signHostAuthorityPayload(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
): Promise<string> {
  return await signDataEcdsa(privateKey, buildHostAuthorityCanonicalPayload(payload));
}

export async function verifyHostAuthorityPayload(
  signingPubKey: string,
  payload: Record<string, unknown>,
  signature: string,
): Promise<boolean> {
  if (!signingPubKey || !signature) return false;
  return await verifyDataEcdsa(signingPubKey, buildHostAuthorityCanonicalPayload(payload), signature);
}
