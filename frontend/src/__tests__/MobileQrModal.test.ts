import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import MobileQrModal from '@/components/common/MobileQrModal.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key
  }),
  createI18n: () => ({
    global: {
      t: (key: string) => key
    }
  })
}))

vi.mock('qrcode', () => ({
  default: {
    toCanvas: vi.fn().mockResolvedValue(true)
  }
}))

vi.mock('@/services/api', () => ({
  getNetworkInfo: vi.fn().mockResolvedValue(null)
}))

describe('MobileQrModal.vue', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const wrappers: VueWrapper[] = []
  const track = (w: VueWrapper) => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    document.body.innerHTML = ''
    localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()

    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined)
      },
      writable: true,
      configurable: true
    })
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()!.unmount()
    }
    document.body.innerHTML = ''
    localStorage.clear()
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
    } else {
      delete (navigator as any).clipboard
    }
    vi.restoreAllMocks()
  })

  it('renders streamlined modal with invite code and QR canvas, without LAN/firewall cards', async () => {
    track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'TEST12'
      },
      attachTo: document.body
    }))

    await flushPromises()

    const dialog = document.body.querySelector('.qr-modal-dialog')
    expect(dialog).toBeTruthy()

    const codeValue = document.body.querySelector('.code-value')
    expect(codeValue?.textContent).toBe('TEST12')

    const canvasContainer = document.body.querySelector('.qr-canvas-container')
    expect(canvasContainer).not.toBeNull()
    expect(canvasContainer?.querySelector('canvas')).not.toBeNull()

    const urlInput = document.body.querySelector('.url-input') as HTMLInputElement
    expect(urlInput).toBeTruthy()
    expect(urlInput.value).toContain('https://lucalmz.github.io/ScoutingPro27/#/?join=TEST12')

    expect(document.body.querySelector('.mode-tab-btn')).toBeNull()
    expect(document.body.querySelector('.firewall-helper-card')).toBeNull()
    expect(document.body.querySelector('.troubleshoot-502-card')).toBeNull()
    expect(document.body.querySelector('.macos-troubleshoot-card')).toBeNull()
  })

  it('copies invite code when clicking the code badge bar', async () => {
    track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'JOIN99'
      },
      attachTo: document.body
    }))

    await flushPromises()

    const codeBadge = document.body.querySelector('.code-badge-bar') as HTMLElement
    expect(codeBadge).toBeTruthy()
    codeBadge.click()

    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('JOIN99')
  })

  it('copies join URL when clicking the copy link button', async () => {
    track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'URL456'
      },
      attachTo: document.body
    }))

    await flushPromises()

    const copyBtn = document.body.querySelector('.btn-copy') as HTMLButtonElement
    expect(copyBtn).toBeTruthy()
    copyBtn.click()

    await flushPromises()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining('https://lucalmz.github.io/ScoutingPro27/#/?join=URL456')
    )
  })

  it('allows customizing cloud PWA domain', async () => {
    track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'CUST77'
      },
      attachTo: document.body
    }))

    await flushPromises()

    const editBtn = document.body.querySelector('.btn-edit-cloud-url') as HTMLButtonElement
    expect(editBtn).toBeTruthy()
    editBtn.click()

    await flushPromises()
    const cloudInput = document.body.querySelector('.cloud-url-input') as HTMLInputElement
    expect(cloudInput).toBeTruthy()
    cloudInput.value = 'https://custom-team.pages.dev'
    cloudInput.dispatchEvent(new Event('input'))

    const saveBtn = document.body.querySelector('.btn-save-cloud-url') as HTMLButtonElement
    saveBtn.click()

    await flushPromises()
    const urlInput = document.body.querySelector('.url-input') as HTMLInputElement
    expect(urlInput.value).toContain('https://custom-team.pages.dev/#/?join=CUST77')
  })

  it('emits update:modelValue false when closing', async () => {
    const wrapper = track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'TEST12'
      },
      attachTo: document.body
    }))

    await flushPromises()
    const closeBtn = document.body.querySelector('.close-btn') as HTMLButtonElement
    expect(closeBtn).toBeTruthy()
    closeBtn.click()

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([false])
  })

  it('renders channel pill bar and switches to LAN hotspot mode when networkInfo is available', async () => {
    const { useUserStore } = await import('@/stores/user')
    const { useEventStore } = await import('@/stores/events')
    const photoStorage = await import('@/services/photoStorage')
    const isMobileMod = await import('@/composables/useIsMobile')
    vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(true)
    vi.spyOn(isMobileMod, 'isMobileDevice').mockReturnValue(false)
    const userStore = useUserStore()
    userStore.user = { id: 'host-u1', username: 'HostAlice', token: 'tok' }
    const eventStore = useEventStore()
    eventStore.events = [{ id: 'uuid-lan-999', name: 'LAN Event', inviteCode: 'LAN999', hostId: 'host-u1' }]

    const { getNetworkInfo } = await import('@/services/api')
    vi.mocked(getNetworkInfo).mockResolvedValueOnce({
      primaryIp: '192.168.137.1',
      allIps: ['192.168.137.1'],
      port: 8080,
      joinBaseUrl: 'http://192.168.137.1:8080'
    })

    track(mount(MobileQrModal, {
      props: {
        modelValue: true,
        inviteCode: 'LAN999'
      },
      attachTo: document.body
    }))

    await flushPromises()

    const pillBar = document.body.querySelector('.channel-pill-bar')
    expect(pillBar).toBeTruthy()

    const pills = document.body.querySelectorAll('.channel-pill-item')
    expect(pills.length).toBe(2)

    ;(pills[1] as HTMLElement).click()
    await flushPromises()

    const urlInput = document.body.querySelector('.url-input') as HTMLInputElement
    expect(urlInput.value).toMatch(/^http:\/\/192\.168\.137\.1:8080\/#\/\?join=LAN999&b=lan&hp=[0-9a-f]{16}$/)
  })

  it('never embeds a mobile Scout device key in QR &hp=; forwards learned Host witness fingerprint or omits &hp=', async () => {
    const identityMod = await import('@/utils/identityStore')
    const photoStorage = await import('@/services/photoStorage')
    const isMobileMod = await import('@/composables/useIsMobile')
    const { computeHostKeyFingerprint } = await import('prometheus-sync/utils/crypto')
    vi.spyOn(photoStorage, 'isDesktopHost').mockReturnValue(false)
    vi.spyOn(isMobileMod, 'isMobileDevice').mockReturnValue(true)

    const scoutFakePubKey = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEscoutFakeKeyValue0000000000000000000000000000000000=='
    const scoutFp = computeHostKeyFingerprint(scoutFakePubKey)
    vi.spyOn(identityMod, 'getOrCreateDeviceIdentity').mockResolvedValue({
      deviceId: 'dev-scout-phone',
      keyPair: null,
      publicKeyHex: '',
      signingKeyPair: null,
      signingPubKey: scoutFakePubKey,
      createdAt: Date.now()
    })

    // 1. Without witness record -> &hp= MUST be omitted (never scout's own fingerprint)
    const w1 = track(mount(MobileQrModal, {
      props: { modelValue: true, inviteCode: 'SCTNOHP' },
      attachTo: document.body
    }))
    await flushPromises()
    const urlNoWitness = (document.body.querySelector('.url-input') as HTMLInputElement).value
    expect(urlNoWitness).toBe('https://lucalmz.github.io/ScoutingPro27/#/?join=SCTNOHP&b=emqx')
    expect(urlNoWitness).not.toContain(scoutFp)
    w1.unmount()

    // 2. With learned active Host witness fingerprint -> forwards the Host fingerprint, NOT the Scout's
    const hostFp = 'fedcba9876543210'
    localStorage.setItem(
      'sp27_epoch_SCTWITH',
      JSON.stringify({
        inviteCode: 'SCTWITH',
        authoritativeEventId: 'uuid-real-host',
        eventName: 'Arena',
        hostUserId: 'host-u1',
        hostKeyFingerprint: hostFp,
        highestSeenEpoch: 2,
        updatedAt: Date.now()
      })
    )
    track(mount(MobileQrModal, {
      props: { modelValue: true, inviteCode: 'SCTWITH' },
      attachTo: document.body
    }))
    await flushPromises()
    const urlWithWitness = (document.body.querySelector('.url-input') as HTMLInputElement).value
    expect(urlWithWitness).toBe(`https://lucalmz.github.io/ScoutingPro27/#/?join=SCTWITH&b=emqx&hp=${hostFp}`)
    expect(urlWithWitness).not.toContain(scoutFp)
  })

  it('uses large liquid bloom and reveals qr-matte-frame via 340ms circle aperture after 140ms delay', async () => {
    const animateCalls: Array<{ el: Element; keyframes: Keyframe[]; options: any }> = []
    const origAnimate = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = function (keyframes: any, options?: any) {
      animateCalls.push({ el: this, keyframes, options })
      return { cancel: vi.fn() } as unknown as Animation
    }

    try {
      track(mount(MobileQrModal, {
        props: {
          modelValue: true,
          inviteCode: 'BLOOM1'
        },
        attachTo: document.body
      }))

      await flushPromises()

      const dialogCall = animateCalls.find((c) => c.el.classList.contains('qr-modal-dialog'))
      expect(dialogCall?.options?.duration).toBe(700)
      expect(document.body.querySelectorAll('[data-bloom-item]').length).toBeGreaterThanOrEqual(4)

      const frameCall = animateCalls.find((c) => c.el.classList.contains('qr-matte-frame'))
      expect(frameCall).toBeDefined()
      expect(frameCall!.options?.duration).toBe(340)
      expect(frameCall!.options?.delay).toBe(140)
      expect(frameCall!.keyframes).toEqual([
        { clipPath: 'circle(0% at 50% 50%)' },
        { clipPath: 'circle(75% at 50% 50%)' }
      ])
    } finally {
      HTMLElement.prototype.animate = origAnimate
    }
  })
})
