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
