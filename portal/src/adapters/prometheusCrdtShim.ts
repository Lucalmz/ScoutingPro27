export const MAX_CLOCK_SKEW_MS = 300_000;

export interface HlcScanResult {
  maxIncomingPt: number;
  maxSkewMs: number;
  hasFutureSkew: boolean;
  offendingHlc?: string;
  scannedStamps: number;
}

const HLC_ALPHABET = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
const HLC_STRING_REGEX = /^[-0-9A-Z_a-z]{16}$/;

let activeDeviceId = 'portal-sandbox-device';

export function setCrdtDeviceId(deviceId: string): void {
  if (deviceId) {
    activeDeviceId = deviceId;
  }
}

export function getCrdtDeviceId(): string {
  return activeDeviceId;
}

/**
 * Decodes the logical epoch millisecond prefix of a TinyBase 16-char custom base64 HLC string.
 */
function decodeHlcLogicalTime(hlc: string): number {
  let time = 0;
  for (let i = 0; i < 8; i += 1) {
    const idx = HLC_ALPHABET.indexOf(hlc[i] ?? '');
    if (idx < 0) return 0;
    time = time * 64 + idx;
  }
  return time;
}

function inspectHlcCandidate(
  hlc: unknown,
  localNowMs: number,
  maxSkewMs: number,
  state: HlcScanResult,
): void {
  if (typeof hlc !== 'string' || !HLC_STRING_REGEX.test(hlc)) return;
  const logicalTime = decodeHlcLogicalTime(hlc);
  if (!Number.isFinite(logicalTime) || logicalTime <= 0) return;

  state.scannedStamps += 1;
  if (logicalTime > state.maxIncomingPt) {
    state.maxIncomingPt = logicalTime;
  }
  const skew = logicalTime - localNowMs;
  if (skew > state.maxSkewMs) {
    state.maxSkewMs = skew;
  }
  if (skew > maxSkewMs) {
    state.hasFutureSkew = true;
    if (!state.offendingHlc) {
      state.offendingHlc = hlc;
    }
  }
}

function scanStampNode(
  node: unknown,
  depth: number,
  localNowMs: number,
  maxSkewMs: number,
  state: HlcScanResult,
): void {
  if (!Array.isArray(node)) return;
  if (node.length >= 2) {
    inspectHlcCandidate(node[1], localNowMs, maxSkewMs, state);
  }
  if (depth <= 0) return;
  const childMap = node[0];
  if (!childMap || typeof childMap !== 'object' || Array.isArray(childMap)) return;
  for (const child of Object.values(childMap as Record<string, unknown>)) {
    scanStampNode(child, depth - 1, localNowMs, maxSkewMs, state);
  }
}

export function scanMergeableContent(
  content: unknown,
  localNowMs: number,
  maxSkewMs = MAX_CLOCK_SKEW_MS,
): HlcScanResult {
  const state: HlcScanResult = {
    maxIncomingPt: 0,
    maxSkewMs: 0,
    hasFutureSkew: false,
    scannedStamps: 0,
  };
  if (!Array.isArray(content)) return state;
  if (content.length >= 1) {
    scanStampNode(content[0], 3, localNowMs, maxSkewMs, state);
  }
  if (content.length >= 2) {
    scanStampNode(content[1], 1, localNowMs, maxSkewMs, state);
  }
  return state;
}
