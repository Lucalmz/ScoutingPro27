import { describe, it, expect, vi } from 'vitest'
import vectors from '../../../shared/ble-gatt-inbox-vectors.json'
import {
  BLE_GATT_INBOX_UUIDS,
  base64UrlDecode,
  base64UrlEncode,
  buildBleAad,
  bytesToHex,
  computeBleRoomHashPrefix,
  decodeBleChunk,
  decryptBleInboxPayload,
  deriveBleInboxSession,
  encodeBleChunk,
  encryptBleInboxPayload,
  hexToBytes,
  importBleKeyPairFromPkcs8AndPub65,
  sha256Hex
} from '@/services/scoutingSync/bleGattInboxProtocol'
import {
  detectBleDropoffCapability,
  sendPackageViaWebBluetooth,
  type MinimalBluetoothApi,
  type MinimalBluetoothRemoteCharacteristic
} from '@/services/scoutingSync/webBluetoothInbox'

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
}

describe('BLE GATT Inbox v1 protocol conformance', () => {
  it('matches shared/ble-gatt-inbox-vectors.json byte-for-byte via WebCrypto', async () => {
    expect(await computeBleRoomHashPrefix(vectors.inviteCode)).toBe(vectors.roomHashPrefix)

    const srvPub65 = hexToBytes(vectors.server.pub65Hex)
    const cliPub65 = hexToBytes(vectors.client.pub65Hex)
    const srvKp = await importBleKeyPairFromPkcs8AndPub65(vectors.server.pkcs8Base64, srvPub65)
    const cliKp = await importBleKeyPairFromPkcs8AndPub65(vectors.client.pkcs8Base64, cliPub65)
    const nonce = hexToBytes(vectors.nonceHex)

    const srvDerived = await deriveBleInboxSession(srvKp, cliPub65, vectors.roomHashPrefix, nonce)
    const cliDerived = await deriveBleInboxSession(cliKp, srvPub65, vectors.roomHashPrefix, nonce)

    expect(bytesToHex(srvDerived.sharedSecret)).toBe(vectors.sharedSecretHex)
    expect(bytesToHex(cliDerived.sharedSecret)).toBe(vectors.sharedSecretHex)
    expect(bytesToHex(srvDerived.aesKeyBytes)).toBe(vectors.aesKeyHex)
    expect(bytesToHex(cliDerived.aesKeyBytes)).toBe(vectors.aesKeyHex)
    expect(srvDerived.sasDigits).toBe(vectors.sasDigits)
    expect(cliDerived.sasDigits).toBe(vectors.sasDigits)

    const aad = buildBleAad(vectors.roomHashPrefix, vectors.sidHex, vectors.pktId, vectors.payloadType)
    expect(new TextDecoder().decode(aad)).toBe(vectors.aadUtf8)

    const plain = new TextEncoder().encode(vectors.plaintextUtf8)
    const blob = await encryptBleInboxPayload(cliDerived.aesKey, plain, aad, hexToBytes(vectors.ivHex))
    expect(bytesToHex(blob)).toBe(vectors.ciphertextBlobHex)
    expect(await sha256Hex(blob)).toBe(vectors.ciphertextSha256Hex)

    const decrypted = await decryptBleInboxPayload(srvDerived.aesKey, blob, aad)
    expect(new TextDecoder().decode(decrypted)).toBe(vectors.plaintextUtf8)

    const chunk0 = encodeBleChunk(vectors.sid, 0, true, blob)
    expect(bytesToHex(chunk0)).toBe(vectors.chunk0Hex)
    const decoded = decodeBleChunk(chunk0)
    expect(decoded?.sid).toBe(vectors.sid)
    expect(decoded?.chunkIndex).toBe(0)
    expect(decoded?.isLast).toBe(true)
  })

  it('detects platform BLE drop-off capabilities accurately', () => {
    const fakeBt = { requestDevice: vi.fn() }
    expect(
      detectBleDropoffCapability({
        ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
        isSecureContext: true,
        bluetooth: fakeBt
      })
    ).toBe('web_bluetooth')

    expect(
      detectBleDropoffCapability({
        ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        isSecureContext: true,
        bluetooth: fakeBt
      })
    ).toBe('unsupported_ios')

    expect(
      detectBleDropoffCapability({
        ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
        isSecureContext: false,
        bluetooth: fakeBt
      })
    ).toBe('unsupported_insecure_context')

    expect(
      detectBleDropoffCapability({
        ua: 'Mozilla/5.0 (Linux; Android 14) Firefox/131.0 Mobile',
        isSecureContext: true,
        bluetooth: undefined
      })
    ).toBe('unsupported_browser')
  })

  it('completes unbonded Web Bluetooth drop-off with ACK pacing and rejects room mismatch', async () => {
    const roomPrefix = await computeBleRoomHashPrefix('ABC2345')
    const srvPub65 = hexToBytes(vectors.server.pub65Hex)
    const srvKp = await importBleKeyPairFromPkcs8AndPub65(vectors.server.pkcs8Base64, srvPub65)

    const createFakeBluetooth = (advertisedRoom: string): MinimalBluetoothApi => {
      let statusListener: ((ev: Event) => void) | null = null
      let activeSession: {
        sid: number
        sidHex: string
        pktId: string
        type: string
        aesKey: CryptoKey
        sas: string
        chunks: Uint8Array[]
      } | null = null

      const emitStatus = (obj: Record<string, unknown>) => {
        const bytes = new TextEncoder().encode(JSON.stringify(obj))
        const fakeTarget = { value: new DataView(toArrayBuffer(bytes)) }
        queueMicrotask(() => {
          statusListener?.({ target: fakeTarget } as unknown as Event)
        })
      }

      const infoChar: MinimalBluetoothRemoteCharacteristic = {
        readValue: async () => {
          const bytes = new TextEncoder().encode(
            JSON.stringify({
              v: 1,
              role: 'desktop_host',
              room: advertisedRoom,
              name: 'Pit Laptop',
              maxBytes: 512 * 1024,
              pub: base64UrlEncode(srvPub65)
            })
          )
          return new DataView(toArrayBuffer(bytes))
        },
        startNotifications: async () => infoChar,
        addEventListener: () => {},
        removeEventListener: () => {}
      }

      const statusChar: MinimalBluetoothRemoteCharacteristic = {
        readValue: async () => new DataView(new ArrayBuffer(0)),
        startNotifications: async () => statusChar,
        stopNotifications: async () => statusChar,
        addEventListener: (_t, fn) => {
          statusListener = fn
        },
        removeEventListener: () => {
          statusListener = null
        }
      }

      const handshakeChar: MinimalBluetoothRemoteCharacteristic = {
        readValue: async () => new DataView(new ArrayBuffer(0)),
        writeValueWithResponse: async (buf) => {
          const hs = JSON.parse(new TextDecoder().decode(buf as ArrayBuffer))
          const cliPub = base64UrlDecode(hs.pub)
          const nonce = base64UrlDecode(hs.nonce)
          const derived = await deriveBleInboxSession(srvKp, cliPub, advertisedRoom, nonce)
          activeSession = {
            sid: hs.sid,
            sidHex: (hs.sid >>> 0).toString(16).padStart(8, '0'),
            pktId: hs.pktId,
            type: hs.type,
            aesKey: derived.aesKey,
            sas: derived.sasDigits,
            chunks: []
          }
          emitStatus({ sid: hs.sid, state: 'ready', sas: derived.sasDigits, mtu: 100, nextSeq: 0 })
        },
        startNotifications: async () => handshakeChar,
        addEventListener: () => {},
        removeEventListener: () => {}
      }

      const txChunkChar: MinimalBluetoothRemoteCharacteristic = {
        readValue: async () => new DataView(new ArrayBuffer(0)),
        writeValueWithoutResponse: async (buf) => {
          const frame = decodeBleChunk(new Uint8Array(buf as ArrayBuffer))!
          activeSession!.chunks.push(frame.data)
          if (activeSession!.chunks.length % 8 === 0 && !frame.isLast) {
            emitStatus({ sid: frame.sid, state: 'ack', nextSeq: activeSession!.chunks.length })
          }
        },
        writeValueWithResponse: async (buf) => {
          const frame = decodeBleChunk(new Uint8Array(buf as ArrayBuffer))!
          activeSession!.chunks.push(frame.data)
          if (!frame.isLast) {
            emitStatus({ sid: frame.sid, state: 'ack', nextSeq: activeSession!.chunks.length })
            return
          }
          const total = activeSession!.chunks.reduce((acc, c) => acc + c.byteLength, 0)
          const merged = new Uint8Array(total)
          let off = 0
          for (const c of activeSession!.chunks) {
            merged.set(c, off)
            off += c.byteLength
          }
          const aad = buildBleAad(
            advertisedRoom,
            activeSession!.sidHex,
            activeSession!.pktId,
            activeSession!.type
          )
          const plain = await decryptBleInboxPayload(activeSession!.aesKey, merged, aad)
          const parsed = JSON.parse(new TextDecoder().decode(plain))
          emitStatus({
            sid: frame.sid,
            state: 'accepted',
            sas: activeSession!.sas,
            accepted: parsed.payload.records.length,
            dropped: 0
          })
        },
        startNotifications: async () => txChunkChar,
        addEventListener: () => {},
        removeEventListener: () => {}
      }

      return {
        requestDevice: async () => ({
          name: 'Pit Laptop',
          gatt: {
            connected: true,
            connect: async () => ({
              getPrimaryService: async (uuid: string) => {
                expect(uuid).toBe(BLE_GATT_INBOX_UUIDS.serviceUuid)
                return {
                  getCharacteristic: async (charUuid: string) => {
                    if (charUuid === BLE_GATT_INBOX_UUIDS.infoCharUuid) return infoChar
                    if (charUuid === BLE_GATT_INBOX_UUIDS.handshakeCharUuid) return handshakeChar
                    if (charUuid === BLE_GATT_INBOX_UUIDS.txChunkCharUuid) return txChunkChar
                    if (charUuid === BLE_GATT_INBOX_UUIDS.statusCharUuid) return statusChar
                    throw new Error(`Unexpected char ${charUuid}`)
                  }
                }
              }
            }),
            disconnect: vi.fn()
          }
        })
      }
    }

    // Room mismatch must reject immediately
    await expect(
      sendPackageViaWebBluetooth({
        inviteCode: 'ABC2345',
        pkgJson: JSON.stringify({ payload: { records: [] } }),
        bluetooth: createFakeBluetooth('ffffffffffffffff')
      })
    ).rejects.toThrow(/mismatch/i)

    // Matching room streams encrypted chunks and receives verified receipt
    let seenSas = ''
    const stages: string[] = []
    const res = await sendPackageViaWebBluetooth({
      inviteCode: 'ABC2345',
      pkgJson: JSON.stringify({
        format: 'SCOUTING_PRO_27_SYNC',
        version: 1,
        payload: { records: [{ id: 'r1' }, { id: 'r2' }] }
      }),
      bluetooth: createFakeBluetooth(roomPrefix),
      onSasCode: (sas) => {
        seenSas = sas
      },
      onStage: (s) => stages.push(s)
    })

    expect(seenSas).toMatch(/^\d{4}$/)
    expect(res.sasDigits).toBe(seenSas)
    expect(res.accepted).toBe(2)
    expect(res.dropped).toBe(0)
    expect(stages).toContain('accepted')
  })
})
