import { describe, it, expect, vi } from 'vitest'
import {
  computeNearFieldRoomHash,
  processInboundNearFieldPayload
} from '@/services/scoutingSync/androidNearField'
import { createSyncPackage } from '@/utils/offlineSync'
import { buildRecordCanonicalPayload } from '@/services/scoutingSync/recordSignature'
import {
  exportEcdsaPublicKey,
  generateEcdsaKeyPair,
  signDataEcdsa
} from 'prometheus-sync/utils/crypto'
import type { ScoutingRecord } from '@/types'

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function makeRecord(overrides: Partial<ScoutingRecord> = {}): ScoutingRecord {
  return {
    id: 'rec_1',
    eventId: 'evt-uuid-1',
    matchNumber: 3,
    teamNumber: 27570,
    scoutId: 'scout-a',
    scoutName: 'Alice',
    autoScore: 20,
    teleopScore: 50,
    endgameScore: 15,
    totalScore: 85,
    notes: 'solid',
    rawData: '{}',
    isBroken: false,
    syncStatus: 'PENDING',
    createdAt: '2026-12-27T01:00:00.000Z',
    updatedAt: '2026-12-27T01:00:00.000Z',
    version: 1,
    isDeleted: false,
    ...overrides
  }
}

describe('androidNearField', () => {
  it('derives deterministic uppercase-normalized roomHash', async () => {
    const h1 = await computeNearFieldRoomHash('abc2345')
    const h2 = await computeNearFieldRoomHash(' ABC2345 ')
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).toBe(h2)
  })

  it('accepts validly ECDSA-signed sync_package and rejects tampered records', async () => {
    const ecdsa = await generateEcdsaKeyPair()
    const pubKey = await exportEcdsaPublicKey(ecdsa.publicKey)

    const validRec = makeRecord({ id: 'rec_valid' })
    validRec.authorPubKey = pubKey
    validRec.authorSig = await signDataEcdsa(ecdsa.privateKey, buildRecordCanonicalPayload(validRec))

    const tamperedRec = makeRecord({ id: 'rec_tampered' })
    tamperedRec.authorPubKey = pubKey
    tamperedRec.authorSig = await signDataEcdsa(ecdsa.privateKey, buildRecordCanonicalPayload(tamperedRec))
    tamperedRec.autoScore = 999 // Tamper after signing

    const pkgJson = createSyncPackage({
      packetType: 'CLIENT_PUSH',
      eventId: 'evt-uuid-1',
      eventName: 'Regional',
      sender: { userId: 'scout-a', username: 'Alice', role: 'SCOUT' },
      target: { recipientType: 'HOST' },
      records: [validRec, tamperedRec]
    })

    const onAccepted = vi.fn()
    const res = await processInboundNearFieldPayload(
      {
        endpointId: 'peer1',
        payloadType: 'sync_package',
        packetId: 'pkt1',
        dataBase64: utf8ToBase64(pkgJson)
      },
      {
        currentEventId: 'evt-uuid-1',
        isHost: true,
        onSyncPackageAccepted: onAccepted
      }
    )

    expect(res.accepted).toBe(true)
    expect(res.droppedIds).toContain('rec_tampered')
    expect(onAccepted).toHaveBeenCalledTimes(1)
    expect(onAccepted.mock.calls[0]![1].map((r: ScoutingRecord) => r.id)).toEqual(['rec_valid'])
  })

  it('rejects cross-event sync_package completely', async () => {
    const pkgJson = createSyncPackage({
      packetType: 'CLIENT_PUSH',
      eventId: 'evt-OTHER',
      eventName: 'Other Event',
      sender: { userId: 'scout-a', username: 'Alice', role: 'SCOUT' },
      target: { recipientType: 'HOST' },
      records: [makeRecord({ eventId: 'evt-OTHER' })]
    })
    const onAccepted = vi.fn()
    const res = await processInboundNearFieldPayload(
      {
        endpointId: 'peer1',
        payloadType: 'sync_package',
        packetId: 'pkt2',
        dataBase64: utf8ToBase64(pkgJson)
      },
      {
        currentEventId: 'evt-uuid-1',
        isHost: true,
        onSyncPackageAccepted: onAccepted
      }
    )
    expect(res.accepted).toBe(false)
    expect(onAccepted).not.toHaveBeenCalled()
  })
})
