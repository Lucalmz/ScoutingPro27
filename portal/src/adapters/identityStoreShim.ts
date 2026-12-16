import {
  exportEcdhPublicKey,
  exportEcdsaPublicKey,
  generateEcdhKeyPair,
  generateEcdsaKeyPair,
  generateNonce,
  hasSubtleCrypto,
} from './prometheusCryptoShim';

export interface DeviceIdentity {
  deviceId: string;
  keyPair: CryptoKeyPair | null;
  publicKeyHex: string;
  signingKeyPair?: CryptoKeyPair | null;
  signingPubKey?: string;
  createdAt: number;
}

const personaIdentities = new Map<string, DeviceIdentity>();
let activePersonaKey = 'scout_alice_27570';

export function setActiveSandboxPersonaId(personaId: string): void {
  if (personaId) {
    activePersonaKey = personaId;
  }
}

export async function getIdentityForPersona(personaId: string): Promise<DeviceIdentity> {
  const existing = personaIdentities.get(personaId);
  if (existing) return existing;

  let keyPair: CryptoKeyPair | null = null;
  let publicKeyHex = `fallback-${personaId}`;
  let signingKeyPair: CryptoKeyPair | null = null;
  let signingPubKey: string | undefined;

  if (hasSubtleCrypto()) {
    try {
      keyPair = await generateEcdhKeyPair();
      publicKeyHex = await exportEcdhPublicKey(keyPair.publicKey);
      signingKeyPair = await generateEcdsaKeyPair();
      signingPubKey = await exportEcdsaPublicKey(signingKeyPair.publicKey);
    } catch {
      // fallback if blocked
    }
  }

  const created: DeviceIdentity = {
    deviceId: `sp27-${personaId}-${generateNonce(4)}`,
    keyPair,
    publicKeyHex,
    signingKeyPair,
    signingPubKey,
    createdAt: Date.now(),
  };
  personaIdentities.set(personaId, created);
  return created;
}

export async function getOrCreateDeviceIdentity(): Promise<DeviceIdentity> {
  return await getIdentityForPersona(activePersonaKey);
}

export function resetSandboxIdentityCache(): void {
  personaIdentities.clear();
  activePersonaKey = 'scout_alice_27570';
}

export function evictTrustedPeersMemoryCache(_eventId?: string): void {
  // No-op in Demo mode
}

export async function evaluatePeerKeyTrust(_params: Record<string, unknown>): Promise<{ status: 'trusted' }> {
  return { status: 'trusted' };
}

export async function savePeerTrustRecord(_record: unknown): Promise<void> {
  // No-op in Demo mode
}
