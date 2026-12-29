import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import MobileStatusPill from '../components/common/MobileStatusPill.vue'
import { useConnectionStore } from '../stores/connection'
import { useNearbyStore } from '../stores/nearby'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, values?: Record<string, any>) => {
        const dict: Record<string, string> = {
          'connection.connected': 'Connected',
          'connection.connecting': 'Connecting',
          'connection.offline': 'Offline',
          'connection.congested': 'Congested',
          'event.code': 'Event Code',
          'connection.status': 'Connection Status',
          'event.role': 'Role',
          'event.host': 'Host',
          'event.client': 'Scout Client',
          'event.takeover_as_host': 'Takeover as Host',
          'event.standby_banner_desc': 'Standby Host Active',
          'event.standby_role': 'Standby Host',
          'event.standby_short': 'STANDBY',
          'event.host_short': 'HOST',
          'event.mobile_qr_btn': 'Mobile QR',
          'event.connected_scouts_label': 'Connected Scouts',
          'event.connected_scouts_count': `${values?.count ?? 0} online`,
          'connection.host_online': 'Host Online',
          'connection.sas_pending_badge': `Verify SAS (${values?.count ?? 0})`,
          'connection.reconnect_now': 'Reconnect',
          'connection.transport_type': 'Connection Type',
          'connection.host_topology': 'Host Mesh Topology',
          'connection.transport_ipv6': 'IPv6 Direct',
          'connection.transport_lan': 'LAN Direct',
          'connection.transport_nat': 'IPv4 Hole-punch',
          'connection.transport_relay': 'Relay',
          'connection.transport_unknown': 'P2P'
        }
        return dict[key] || key
      }
    })
  }
})

describe('MobileStatusPill.vue', () => {
  const wrappers: VueWrapper<any>[] = []
  const track = <T extends VueWrapper<any>>(w: T): T => {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
    delete window.__SP27_ANDROID_SHELL__
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('renders minimal floating pill with invite code and connection color', () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'FTC Qualifying 2026',
        inviteCode: 'ABCD12',
        isHost: false
      }
    }))

    const pill = wrapper.find('.status-pill')
    expect(pill.exists()).toBe(true)
    expect(pill.text()).toContain('ABCD12')

    const dot = wrapper.find('.status-indicator-dot')
    expect(dot.exists()).toBe(true)
  })

  it('opens HUD popover modal when pill is clicked and shows Scout Client role', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Championship Event',
        inviteCode: 'CHAMP1'
      }
    }))

    // Initially HUD is not mounted in body
    expect(document.body.querySelector('.hud-popover')).toBeNull()

    // Click pill
    await wrapper.find('.status-pill').trigger('click')

    // HUD is now visible
    const popover = document.body.querySelector('.hud-popover')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain('Championship Event')
    expect(popover!.textContent).toContain('CHAMP1')
    expect(popover!.textContent).toContain('Scout Client')

    // Close HUD
    const closeBtn = popover!.querySelector('.btn-close-hud') as HTMLButtonElement
    await closeBtn.click()
    expect(document.body.querySelector('.hud-popover')).toBeNull()
  })

  it('renders standby badge and working takeover button in HUD on mobile', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setStandbyHost(true, { hostSessionId: 'active-h1' })
    const takeoverSpy = vi.spyOn(connStore, 'takeoverHost').mockResolvedValue(undefined)
    expect(connStore.isStandbyHost).toBe(true)

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Standby Event',
        inviteCode: 'STAND1',
        isHost: true
      }
    }))

    expect(wrapper.find('.status-pill').exists()).toBe(true)
    expect(wrapper.find('.pill-standby-badge').exists()).toBe(true)
    expect(wrapper.find('.pill-standby-badge').text()).toContain('STANDBY')

    await wrapper.find('.status-pill').trigger('click')

    const popover = document.body.querySelector('.hud-popover')
    expect(popover).not.toBeNull()
    expect(popover?.textContent).toContain('Standby Event')
    expect(popover?.textContent).toContain('Standby Host Active')
    const takeoverBtn = popover?.querySelector('.btn-hud-takeover') as HTMLButtonElement | null
    expect(takeoverBtn).not.toBeNull()
    takeoverBtn!.click()
    await nextTick()
    expect(takeoverSpy).toHaveBeenCalledTimes(1)
  })

  it('renders active Host badge, peer count, Host Online status and emits openQr in HUD', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'waiting'
    connStore.setStandbyHost(false)
    connStore.addConnectedScout('s1', 'Scout A')
    connStore.addConnectedScout('s2', 'Scout B')

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Mobile Hosted Event',
        inviteCode: 'MHOST23',
        isHost: true
      }
    }))

    expect(wrapper.find('.status-indicator-dot').classes()).toContain('is-connected')
    const hostBadge = wrapper.find('.pill-host-badge')
    expect(hostBadge.exists()).toBe(true)
    expect(hostBadge.text()).toContain('HOST')
    expect(hostBadge.text()).toContain('2')

    await wrapper.find('.status-pill').trigger('click')
    const popover = document.body.querySelector('.hud-popover')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain('Host Online')
    expect(popover!.textContent).toContain('Connected Scouts')
    expect(popover!.textContent).toContain('2 online')

    const qrBtn = popover!.querySelector('.btn-hud-qr') as HTMLButtonElement | null
    expect(qrBtn).not.toBeNull()
    qrBtn!.click()
    await nextTick()
    expect(wrapper.emitted('openQr')).toHaveLength(1)
  })

  it('renders pending SAS and reconnect buttons in HUD when needed', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'offline'
    connStore.pendingSasQueue = [{ peerId: 'p1', username: 'Peer1', fingerprint: '1234' }]
    connStore.isSasModalOpen = false
    const openSasSpy = vi.spyOn(connStore, 'openSasModal')
    const reconnectSpy = vi.spyOn(connStore, 'reconnectNow').mockResolvedValue(true)

    const wrapper = track(mount(MobileStatusPill, {
      props: { eventName: 'Offline Event', inviteCode: 'OFFL123' }
    }))

    expect(wrapper.find('.pill-sas-dot').exists()).toBe(true)
    await wrapper.find('.status-pill').trigger('click')
    const popover = document.body.querySelector('.hud-popover')!
    expect(popover).not.toBeNull()

    const sasBtn = popover.querySelector('.btn-hud-sas') as HTMLButtonElement
    const reconnectBtn = popover.querySelector('.btn-hud-reconnect') as HTMLButtonElement
    expect(sasBtn).not.toBeNull()
    expect(reconnectBtn).not.toBeNull()

    reconnectBtn.click()
    await nextTick()
    expect(reconnectSpy).toHaveBeenCalledTimes(1)

    sasBtn.click()
    await nextTick()
    expect(openSasSpy).toHaveBeenCalledTimes(1)
  })

  it('displays connection type line in HUD popover for client with transport and RTT', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setTransportInfo({
      type: 'nat_p2p',
      localCandidateType: 'srflx',
      remoteCandidateType: 'srflx',
      localAddress: '216.195.192.84',
      remoteAddress: '39.157.117.55',
      protocol: 'UDP',
      rttMs: 303
    })

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Quals 26',
        inviteCode: 'BUZZ26'
      }
    }))

    await wrapper.find('.status-pill').trigger('click')

    const popover = document.body.querySelector('.hud-popover')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain('Connection Type')
    expect(popover!.textContent).toContain('IPv4 Hole-punch')
    expect(popover!.textContent).toContain('(303ms)')
  })

  it('displays LAN connection type line in HUD popover for mobile client', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setTransportInfo({
      type: 'lan_p2p',
      localCandidateType: 'host',
      remoteCandidateType: 'host',
      protocol: 'UDP',
      rttMs: 4
    })

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'LAN Event',
        inviteCode: 'LAN001'
      }
    }))

    await wrapper.find('.status-pill').trigger('click')

    const popover = document.body.querySelector('.hud-popover')
    expect(popover).not.toBeNull()
    expect(popover!.textContent).toContain('Connection Type')
    expect(popover!.textContent).toContain('LAN Direct')
  })

  it('distinguishes zero-quota ECDH Tunnel (TLS) from TURN Relay in HUD popover', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setTransportInfo({
      type: 'relay',
      localCandidateType: 'virtual-e2ee',
      remoteCandidateType: 'wss-broker:8084',
      protocol: 'wss/tls',
      label: 'ECDH Tunnel (TLS)',
      isVirtualTunnel: true,
      rttMs: 45
    })

    const vdcWrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Virtual Event',
        inviteCode: 'VIRT01'
      }
    }))
    await vdcWrapper.find('.status-pill').trigger('click')
    const vdcPopover = document.body.querySelector('.hud-popover')
    expect(vdcPopover!.textContent).toContain('connection.transport_virtual_tunnel')
    expect(vdcPopover!.textContent).not.toContain('Relay')
    vdcWrapper.unmount()

    connStore.setTransportInfo({
      type: 'relay',
      localCandidateType: 'relay',
      remoteCandidateType: 'relay',
      protocol: 'TCP',
      rttMs: 135
    })
    const turnWrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Turn Event',
        inviteCode: 'TURN01'
      }
    }))
    await turnWrapper.find('.status-pill').trigger('click')
    const turnPopover = document.body.querySelector('.hud-popover')
    expect(turnPopover!.textContent).toContain('Relay')
  })

  it('renders connection mode and RTT directly on the floating status pill surface without opening HUD', async () => {
    const connStore = useConnectionStore()
    connStore.status = 'connected'
    connStore.setTransportInfo({
      type: 'ipv6_p2p',
      localCandidateType: 'host',
      remoteCandidateType: 'host',
      localAddress: '2409:8a00::1',
      remoteAddress: '2409:8900::2',
      protocol: 'UDP',
      rttMs: 19
    })

    const wrapper = track(mount(MobileStatusPill, {
      props: {
        eventName: 'Mobile Direct Test',
        inviteCode: 'BUZZ26'
      }
    }))

    const pill = wrapper.find('.status-pill')
    expect(pill.find('.pill-transport-badge').exists()).toBe(true)
    expect(pill.text()).toContain('IPv6 Direct')
    expect(pill.text()).toContain('19ms')

    connStore.setTransportInfo({
      type: 'relay',
      localCandidateType: 'virtual',
      remoteCandidateType: 'wss-broker:8084',
      localAddress: 'virtual-e2ee',
      remoteAddress: 'wss-broker:8084',
      protocol: 'wss/tls',
      label: 'ECDH Tunnel (TLS)',
      isVirtualTunnel: true,
      rttMs: 45
    })
    await nextTick()

    expect(pill.find('.pill-transport-badge.virtual-tunnel').exists()).toBe(true)
    expect(pill.text()).toContain('connection.transport_virtual_tunnel')
    expect(pill.text()).toContain('45ms')
  })

  it('exposes aria-expanded, dismisses HUD on Escape, and removes --glow-online halo', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.resolve(__dirname, '../components/common/MobileStatusPill.vue'), 'utf-8')
    expect(src).not.toContain('var(--glow-online)')

    const wrapper = track(mount(MobileStatusPill, {
      props: { eventName: 'A11y Event', inviteCode: 'ABC123' }
    }))

    const pill = wrapper.find('.status-pill')
    expect(pill.attributes('aria-expanded')).toBe('false')
    expect(pill.attributes('aria-haspopup')).toBe('dialog')

    await pill.trigger('click')
    await nextTick()
    expect(pill.attributes('aria-expanded')).toBe('true')
    expect(document.body.querySelector('.hud-popover')).not.toBeNull()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(pill.attributes('aria-expanded')).toBe('false')
    expect(document.body.querySelector('.hud-popover')).toBeNull()
  })

  it('hides Nearby controls outside Android shell and renders pill badge + HUD trigger inside Android shell', async () => {
    // Non-Android context: assert sibling HUD controls exist before negative assertion
    delete window.__SP27_ANDROID_SHELL__
    const connStore = useConnectionStore()
    connStore.status = 'offline'
    const webWrapper = track(mount(MobileStatusPill, {
      props: { eventName: 'Web Event', inviteCode: 'WEB1234' }
    }))
    await webWrapper.find('.status-pill').trigger('click')
    const webHud = document.body.querySelector('.hud-popover')
    expect(webHud).not.toBeNull()
    expect(webHud!.querySelector('.btn-hud-reconnect')).not.toBeNull()
    expect(webHud!.querySelector('.btn-hud-nearby')).toBeNull()
    expect(webWrapper.find('.pill-nearby-badge').exists()).toBe(false)
    webWrapper.unmount()

    // Android shell context with active Nearby session and a pending SAS peer
    window.__SP27_ANDROID_SHELL__ = true
    const nearbyStore = useNearbyStore()
    nearbyStore.status = 'active'
    nearbyStore.peers = {
      ep1: {
        endpointId: 'ep1',
        endpointName: 'Alice',
        displayName: 'Alice',
        authDigits: '1234',
        engineId: 'google_nearby',
        state: 'verifying',
        discoveredAt: Date.now()
      }
    }

    const androidWrapper = track(mount(MobileStatusPill, {
      props: { eventName: 'Android Event', inviteCode: 'AND1234' }
    }))
    expect(androidWrapper.find('.pill-nearby-badge.is-warning').exists()).toBe(true)

    await androidWrapper.find('.status-pill').trigger('click')
    const androidHud = document.body.querySelector('.hud-popover')!
    const nearbyBtn = androidHud.querySelector('.btn-hud-nearby') as HTMLButtonElement | null
    expect(nearbyBtn).not.toBeNull()
    nearbyBtn!.click()
    await nextTick()
    expect(androidWrapper.emitted('openNearField')).toHaveLength(1)
  })
})
