import { describe, it, expect } from 'vitest'
import {
  INVITE_CODE_ALPHABET,
  computeInviteCodeCheckChar,
  upgradeLegacyInviteCode,
  validateInviteCode,
  isValidInviteCodeV2,
  isLegacyInviteCode6
} from '@/utils/inviteCode'

describe('inviteCode (7-char Luhn mod 32, byte-identical to Backend InviteCodeUtil)', () => {
  it('matches fixed cross-language vectors with Backend InviteCodeUtilTest', () => {
    expect(computeInviteCodeCheckChar('ABCDEF')).toBe('J')
    expect(upgradeLegacyInviteCode('abcdef')).toBe('ABCDEFJ')
    expect(computeInviteCodeCheckChar('AAAAAA')).toBe('A')

    const payloads = ['ABCDEF', '234567', 'AAAAAA', '999999', 'SPWNSH', 'EXTNET']
    for (const p of payloads) {
      expect(isLegacyInviteCode6(p)).toBe(true)
      const upgraded = upgradeLegacyInviteCode(p)
      expect(upgraded).toHaveLength(7)
      expect(isValidInviteCodeV2(upgraded)).toBe(true)
      expect(validateInviteCode(upgraded).status).toBe('VALID_V2')
    }
  })

  it('catches 100% of single-character typos and 99.8% of adjacent transpositions', () => {
    const base = upgradeLegacyInviteCode('H7K3M9')
    expect(isValidInviteCodeV2(base)).toBe(true)

    let singleChecked = 0
    let singleCaught = 0
    for (let pos = 0; pos < base.length; pos++) {
      for (const candidate of INVITE_CODE_ALPHABET) {
        if (candidate === base[pos]) continue
        singleChecked++
        const mutated = base.slice(0, pos) + candidate + base.slice(pos + 1)
        if (!isValidInviteCodeV2(mutated)) singleCaught++
      }
    }
    expect(singleCaught).toBe(singleChecked)

    let pairChecked = 0
    let pairEscaped = 0
    for (let i = 0; i < INVITE_CODE_ALPHABET.length; i++) {
      for (let j = 0; j < INVITE_CODE_ALPHABET.length; j++) {
        if (i === j) continue
        pairChecked++
        const c1 = INVITE_CODE_ALPHABET[i]!
        const c2 = INVITE_CODE_ALPHABET[j]!
        if (computeInviteCodeCheckChar(`BBBB${c1}${c2}`) === computeInviteCodeCheckChar(`BBBB${c2}${c1}`)) {
          pairEscaped++
        }
      }
    }
    expect(pairChecked).toBe(32 * 31)
    expect(pairEscaped).toBe(2)
  })

  it('classifies ambiguous chars, invalid chars, lengths, legacy6, checksum mismatch, and valid v2', () => {
    expect(validateInviteCode('   ').status).toBe('EMPTY')

    const ambig = validateInviteCode('AB01IO')
    expect(ambig.status).toBe('AMBIGUOUS_CHAR')
    expect(ambig.ambiguousChars).toEqual(['0', '1', 'I', 'O'])

    expect(validateInviteCode('AB-CDE').status).toBe('INVALID_CHAR')
    expect(validateInviteCode('ABCDE').status).toBe('INVALID_LENGTH')
    expect(validateInviteCode('ABCDEFJK').status).toBe('INVALID_LENGTH')
    expect(validateInviteCode('ABCDEF').status).toBe('LEGACY_6')
    expect(validateInviteCode('ABCDEFK').status).toBe('CHECKSUM_MISMATCH')
    expect(validateInviteCode('  abcdefj  ').status).toBe('VALID_V2')
  })
})
