import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import BleDropoffSheet from '@/components/common/BleDropoffSheet.vue'
import { useUserStore } from '@/stores/user'
import { useRecordStore } from '@/stores/records'
import * as webBt from '@/services/scoutingSync/webBluetoothInbox'

describe('BleDropoffSheet.vue', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    delete window.__SP27_ANDROID_SHELL__
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('shows honest iOS WebKit fallback card and emits openOfflineSync', async () => {
    const wrapper = track(
      mount(BleDropoffSheet, {
        props: {
          visible: true,
          eventId: 'evt-ios',
          inviteCode: 'ABC2345',
          uaOverride: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
          isSecureContextOverride: true
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    const fallback = document.body.querySelector('.bd-fallback-card')
    expect(fallback).not.toBeNull()
    expect(fallback!.textContent).toContain('Web Bluetooth')

    const fallbackBtn = fallback!.querySelector('.bd-btn-secondary') as HTMLButtonElement
    fallbackBtn.click()
    await flushPromises()
    expect(wrapper.emitted('openOfflineSync')).toHaveLength(1)
    expect(wrapper.emitted('update:visible')).toEqual([[false]])
  })

  it('drives Web Bluetooth drop-off flow, renders 4-digit SAS code, and shows receipt', async () => {
    const sendSpy = vi.spyOn(webBt, 'sendPackageViaWebBluetooth').mockImplementation(async (params) => {
      params.onStage?.('handshaking')
      params.onSasCode?.('4829', 'Pit Laptop')
      params.onProgress?.(100, 100)
      params.onStage?.('accepted')
      return {
        receiverName: 'Pit Laptop',
        sasDigits: '4829',
        accepted: 3,
        dropped: 0,
        totalBytes: 100
      }
    })

    const userStore = useUserStore()
    const recordStore = useRecordStore()
    userStore.user = { id: 'scout-1', username: 'Alice', token: 'jwt' }
    recordStore.records = [
      {
        id: 'r1',
        eventId: 'evt-web',
        matchNumber: 1,
        teamNumber: 27570,
        scoutId: 'scout-1',
        scoutName: 'Alice',
        autoScore: 10,
        teleopScore: 20,
        endgameScore: 5,
        totalScore: 35,
        notes: '',
        rawData: '{}',
        isBroken: false,
        syncStatus: 'PENDING',
        createdAt: '2026-12-29T10:00:00.000Z',
        updatedAt: '2026-12-29T10:00:00.000Z',
        version: 1
      }
    ]

    track(
      mount(BleDropoffSheet, {
        props: {
          visible: true,
          eventId: 'evt-web',
          eventName: 'Quals',
          inviteCode: 'ABC2345',
          bluetoothOverride: { requestDevice: vi.fn() },
          uaOverride: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
          isSecureContextOverride: true
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    const startBtn = document.body.querySelector('.bd-btn-primary') as HTMLButtonElement
    expect(startBtn).not.toBeNull()
    startBtn.click()
    await flushPromises()

    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('.bd-sas-digits')?.textContent?.replace(/\s+/g, '')).toBe('4829')
    expect(document.body.querySelector('.bd-receipt-banner')?.textContent).toContain('Pit Laptop')
  })

  it('shows actionable Chrome and Android Settings guidance when Web Bluetooth permission is denied', async () => {
    const deniedErr = new Error('User denied Bluetooth permission')
    deniedErr.name = 'NotAllowedError'
    vi.spyOn(webBt, 'sendPackageViaWebBluetooth').mockRejectedValue(deniedErr)

    const userStore = useUserStore()
    userStore.user = { id: 'scout-1', username: 'Alice', token: 'jwt' }

    track(
      mount(BleDropoffSheet, {
        props: {
          visible: true,
          eventId: 'evt-web',
          inviteCode: 'ABC2345',
          bluetoothOverride: { requestDevice: vi.fn() },
          uaOverride: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
          isSecureContextOverride: true
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    ;(document.body.querySelector('.bd-btn-primary') as HTMLButtonElement).click()
    await flushPromises()

    const errText = document.body.querySelector('.bd-error-banner')?.textContent || ''
    expect(errText).toContain('Chrome/Edge')
    expect(errText).toContain('Nearby devices')
  })

  it('explains HTTPS requirement explicitly when Android Chrome opens over insecure HTTP', async () => {
    const wrapper = track(
      mount(BleDropoffSheet, {
        props: {
          visible: true,
          eventId: 'evt-http',
          inviteCode: 'ABC2345',
          bluetoothOverride: { requestDevice: vi.fn() },
          uaOverride: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36',
          isSecureContextOverride: false
        },
        global: { plugins: [i18n] }
      })
    )
    await flushPromises()

    const fallback = document.body.querySelector('.bd-fallback-card')
    expect(fallback).not.toBeNull()
    expect(fallback!.textContent).toContain('HTTPS')
    ;(fallback!.querySelector('.bd-btn-secondary') as HTMLButtonElement).click()
    await flushPromises()
    expect(wrapper.emitted('openOfflineSync')).toHaveLength(1)
  })
})
