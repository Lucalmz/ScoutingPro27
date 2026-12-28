/**
 * 7-character Luhn mod 32 invite code utility (6 random payload chars + 1 check char).
 * Byte-identical to Backend `com.bear27570.app.util.InviteCodeUtil`.
 *
 * Why 6+1 Luhn mod 32 instead of 5+1 or bare 6-char codes:
 * preserves full 32^6 entropy (~1.07B rooms), enables deterministic one-way upgrade
 * of legacy 6-char authoritative rooms (`legacy6 -> legacy6 + check`), and catches
 * 100% of single-character typos and 99.8% of adjacent transpositions offline.
 *
 * Security invariant: never auto-append a check digit to unknown user input.
 */

export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const INVITE_CODE_RADIX = 32
export const INVITE_CODE_PAYLOAD_LENGTH = 6
export const INVITE_CODE_LENGTH = 7

const AMBIGUOUS_CHAR_SET = new Set(['0', '1', 'I', 'O'])

export type InviteCodeValidationStatus =
  | 'EMPTY'
  | 'AMBIGUOUS_CHAR'
  | 'INVALID_CHAR'
  | 'LEGACY_6'
  | 'INVALID_LENGTH'
  | 'CHECKSUM_MISMATCH'
  | 'VALID_V2'

export interface InviteCodeValidationResult {
  status: InviteCodeValidationStatus
  normalizedCode: string
  ambiguousChars: string[]
}

export function normalizeInviteCode(raw?: string | null): string {
  return (raw || '').trim().toUpperCase()
}

export function extractAmbiguousChars(raw?: string | null): string[] {
  const normalized = normalizeInviteCode(raw)
  const found: string[] = []
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!
    if (AMBIGUOUS_CHAR_SET.has(ch) && !found.includes(ch)) {
      found.push(ch)
    }
  }
  return found
}

export function computeInviteCodeCheckChar(payload6: string): string {
  const upper = normalizeInviteCode(payload6)
  if (upper.length !== INVITE_CODE_PAYLOAD_LENGTH) {
    throw new Error(`Payload must be exactly ${INVITE_CODE_PAYLOAD_LENGTH} characters`)
  }
  let factor = 2
  let sum = 0
  for (let i = upper.length - 1; i >= 0; i--) {
    const codePoint = INVITE_CODE_ALPHABET.indexOf(upper[i]!)
    if (codePoint < 0) {
      throw new Error(`Invalid invite code character: ${upper[i]}`)
    }
    let addend = factor * codePoint
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / INVITE_CODE_RADIX) + (addend % INVITE_CODE_RADIX)
    sum += addend
  }
  const remainder = sum % INVITE_CODE_RADIX
  const checkCodePoint = (INVITE_CODE_RADIX - remainder) % INVITE_CODE_RADIX
  return INVITE_CODE_ALPHABET[checkCodePoint]!
}

export function upgradeLegacyInviteCode(legacy6: string): string {
  const res = validateInviteCode(legacy6)
  if (res.status !== 'LEGACY_6') {
    throw new Error(`Code is not a valid legacy 6-character invite code: ${legacy6}`)
  }
  return res.normalizedCode + computeInviteCodeCheckChar(res.normalizedCode)
}

export function validateInviteCode(raw?: string | null): InviteCodeValidationResult {
  const normalizedCode = normalizeInviteCode(raw)
  if (!normalizedCode) {
    return { status: 'EMPTY', normalizedCode, ambiguousChars: [] }
  }

  const ambiguousChars: string[] = []
  let hasInvalid = false
  for (let i = 0; i < normalizedCode.length; i++) {
    const ch = normalizedCode[i]!
    if (AMBIGUOUS_CHAR_SET.has(ch)) {
      if (!ambiguousChars.includes(ch)) ambiguousChars.push(ch)
    } else if (INVITE_CODE_ALPHABET.indexOf(ch) < 0) {
      hasInvalid = true
    }
  }

  if (ambiguousChars.length > 0) {
    return { status: 'AMBIGUOUS_CHAR', normalizedCode, ambiguousChars }
  }
  if (hasInvalid) {
    return { status: 'INVALID_CHAR', normalizedCode, ambiguousChars: [] }
  }
  if (normalizedCode.length === INVITE_CODE_PAYLOAD_LENGTH) {
    return { status: 'LEGACY_6', normalizedCode, ambiguousChars: [] }
  }
  if (normalizedCode.length !== INVITE_CODE_LENGTH) {
    return { status: 'INVALID_LENGTH', normalizedCode, ambiguousChars: [] }
  }
  const expected = computeInviteCodeCheckChar(normalizedCode.slice(0, INVITE_CODE_PAYLOAD_LENGTH))
  if (normalizedCode[INVITE_CODE_PAYLOAD_LENGTH] !== expected) {
    return { status: 'CHECKSUM_MISMATCH', normalizedCode, ambiguousChars: [] }
  }
  return { status: 'VALID_V2', normalizedCode, ambiguousChars: [] }
}

export function isValidInviteCodeV2(raw?: string | null): boolean {
  return validateInviteCode(raw).status === 'VALID_V2'
}

export function isLegacyInviteCode6(raw?: string | null): boolean {
  return validateInviteCode(raw).status === 'LEGACY_6'
}

export function generateInviteCodeV2(): string {
  const bytes = new Uint8Array(INVITE_CODE_PAYLOAD_LENGTH)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < INVITE_CODE_PAYLOAD_LENGTH; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let payload6 = ''
  for (let i = 0; i < INVITE_CODE_PAYLOAD_LENGTH; i++) {
    // INVITE_CODE_ALPHABET length is 32 (power of 2), so & 31 has zero modulo bias.
    payload6 += INVITE_CODE_ALPHABET[bytes[i]! & 31]!
  }
  return payload6 + computeInviteCodeCheckChar(payload6)
}
