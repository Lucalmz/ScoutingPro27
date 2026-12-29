import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AndroidBridgeClient,
  AndroidBridgeError,
  applyAndroidInsetsToRoot,
  createAndroidWebSocketShim,
  dismissTopmostMobileOverlay,
  encodeBinaryBridgeFrame,
  isAndroidShell,
  isStrictRfc1918Ipv4,
  matchAndroidLanSignalPath,
  type Sp27NativeHostPort
} from '@/utils/androidBridge'

function createFakeNativeHost() {
  const listeners = new Set<(ev: MessageEvent) => void>()
  const sent: Array<string | ArrayBuffer> = []
  const port: Sp27NativeHostPort = {
    postMessage: vi.fn((data: string | ArrayBuffer) => {
      sent.push(data)
    }),
    onmessage: null,
    addEventListener: (_type, fn) => {
      listeners.add(fn)
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn)
    }
  }
  const emitFromNative = (data: string | ArrayBuffer) => {
    const ev = { data } as MessageEvent
    for (const fn of listeners) fn(ev)
    port.onmessage?.(ev)
  }
  return { port, sent, emitFromNative }
}

describe('androidBridge', () => {
  const origFlag = window.__SP27_ANDROID_SHELL__
  const origHost = window.sp27AndroidHost

  beforeEach(() => {
    vi.useFakeTimers()
    delete window.__SP27_ANDROID_SHELL__
    delete window.sp27AndroidHost
  })

  afterEach(() => {
    vi.useRealTimers()
    if (origFlag !== undefined) window.__SP27_ANDROID_SHELL__ = origFlag
    else delete window.__SP27_ANDROID_SHELL__
    if (origHost !== undefined) window.sp27AndroidHost = origHost
    else delete window.sp27AndroidHost
  })

  it('returns isAndroidShell()=false when native flag is absent', () => {
    expect(isAndroidShell()).toBe(false)
    window.__SP27_ANDROID_SHELL__ = true
    expect(isAndroidShell()).toBe(true)
  })

  it('validates strict RFC1918 IPv4 hosts and rejects metadata/public/octal tricks', () => {
    expect(isStrictRfc1918Ipv4('192.168.1.50')).toBe(true)
    expect(isStrictRfc1918Ipv4('10.0.2.2')).toBe(true)
    expect(isStrictRfc1918Ipv4('172.16.0.1')).toBe(true)
    expect(isStrictRfc1918Ipv4('172.31.255.254')).toBe(true)

    expect(isStrictRfc1918Ipv4('172.32.0.1')).toBe(false)
    expect(isStrictRfc1918Ipv4('169.254.169.254')).toBe(false)
    expect(isStrictRfc1918Ipv4('127.0.0.1')).toBe(false)
    expect(isStrictRfc1918Ipv4('8.8.8.8')).toBe(false)
    expect(isStrictRfc1918Ipv4('010.0.0.1')).toBe(false)
    expect(isStrictRfc1918Ipv4('evil.example')).toBe(false)
  })

  it('correlates JSON-RPC requests, surfaces errors, times out, and unsubscribes events', async () => {
    const fake = createFakeNativeHost()
    window.sp27AndroidHost = fake.port
    const client = new AndroidBridgeClient()

    const promise = client.invoke<{ flavor: string }>('system.getInfo', { x: 1 }, 500)
    expect(fake.sent).toHaveLength(1)
    const sentReq = JSON.parse(fake.sent[0] as string)
    expect(sentReq.method).toBe('system.getInfo')
    fake.emitFromNative(JSON.stringify({ id: sentReq.id, ok: true, result: { flavor: 'foss' } }))
    await expect(promise).resolves.toEqual({ flavor: 'foss' })

    const errPromise = client.invoke('nfc.armWrite', {}, 500)
    const errReq = JSON.parse(fake.sent[1] as string)
    fake.emitFromNative(
      JSON.stringify({
        id: errReq.id,
        ok: false,
        error: { code: 'NOT_IMPLEMENTED_YET', message: 'M4' }
      })
    )
    await expect(errPromise).rejects.toMatchObject({
      name: 'AndroidBridgeError',
      code: 'NOT_IMPLEMENTED_YET'
    })

    const timeoutPromise = client.invoke('system.getInsets', {}, 300)
    vi.advanceTimersByTime(350)
    await expect(timeoutPromise).rejects.toBeInstanceOf(AndroidBridgeError)

    const seen: unknown[] = []
    const unsub = client.on('nearby.peerFound', (p) => seen.push(p))
    fake.emitFromNative(JSON.stringify({ event: 'nearby.peerFound', payload: { id: 'p1' } }))
    expect(seen).toEqual([{ id: 'p1' }])
    unsub()
    fake.emitFromNative(JSON.stringify({ event: 'nearby.peerFound', payload: { id: 'p2' } }))
    expect(seen).toEqual([{ id: 'p1' }])

    client.dispose()
  })

  it('sends SP2B binary ArrayBuffer frames and falls back to Base64 JSON when disabled', async () => {
    const fake = createFakeNativeHost()
    window.sp27AndroidHost = fake.port
    const client = new AndroidBridgeClient()
    const payload = new Uint8Array([1, 2, 3, 4])

    const binPromise = client.sendBinary('nearby.sendBytes', { packetId: 'p1' }, payload)
    const frame = fake.sent[0] as ArrayBuffer
    expect(frame).toBeInstanceOf(ArrayBuffer)
    const bytes = new Uint8Array(frame)
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('SP2B')
    const view = new DataView(frame)
    const hdrLen = view.getUint32(4, false)
    const hdr = JSON.parse(new TextDecoder().decode(bytes.slice(8, 8 + hdrLen)))
    expect(hdr.method).toBe('nearby.sendBytes')
    expect(Array.from(bytes.slice(8 + hdrLen))).toEqual([1, 2, 3, 4])
    fake.emitFromNative(JSON.stringify({ id: hdr.id, ok: true, result: { sent: true } }))
    await expect(binPromise).resolves.toEqual({ sent: true })

    client.setSupportsArrayBuffer(false)
    const fallbackPromise = client.sendBinary('nearby.sendBytes', { packetId: 'p2' }, payload)
    const fallbackReq = JSON.parse(fake.sent[1] as string)
    expect(fallbackReq.params.dataBase64).toBe(btoa('\u0001\u0002\u0003\u0004'))
    fake.emitFromNative(JSON.stringify({ id: fallbackReq.id, ok: true, result: { sent: true } }))
    await expect(fallbackPromise).resolves.toEqual({ sent: true })

    const standalone = encodeBinaryBridgeFrame({ a: 1 }, payload)
    expect(standalone.byteLength).toBeGreaterThan(8 + payload.byteLength)
    client.dispose()
  })

  it('intercepts ONLY LAN signaling WebSockets and passes external wss:// brokers straight through', () => {
    expect(matchAndroidLanSignalPath('wss://appassets.androidplatform.net/ws/signal/ABC1234')).toBe(
      '/ws/signal/ABC1234'
    )
    expect(matchAndroidLanSignalPath('ws://192.168.1.50:8080/ws/signal/ROOM9')).toBe('/ws/signal/ROOM9')
    expect(matchAndroidLanSignalPath('wss://broker.emqx.io:8084/mqtt')).toBeNull()
    expect(matchAndroidLanSignalPath('wss://broker.hivemq.com:8884/mqtt')).toBeNull()
    expect(matchAndroidLanSignalPath('ws://8.8.8.8:8080/ws/signal/ROOM')).toBeNull()

    const nativeCalls: string[] = []
    class FakeNativeWs {
      url: string
      constructor(url: string | URL) {
        this.url = String(url)
        nativeCalls.push(this.url)
      }
    }
    const relay = {
      open: vi.fn(),
      send: vi.fn(),
      close: vi.fn()
    }
    const shim = createAndroidWebSocketShim(FakeNativeWs as unknown as typeof WebSocket, relay)

    const mqttSock = new shim.WebSocketImpl('wss://broker.emqx.io:8084/mqtt')
    expect(nativeCalls).toEqual(['wss://broker.emqx.io:8084/mqtt'])
    expect(relay.open).not.toHaveBeenCalled()
    expect(mqttSock.url).toBe('wss://broker.emqx.io:8084/mqtt')

    const lanSock = new shim.WebSocketImpl('wss://appassets.androidplatform.net/ws/signal/ROOM7')
    expect(relay.open).toHaveBeenCalledTimes(1)
    const [socketId, path] = relay.open.mock.calls[0]!
    expect(path).toBe('/ws/signal/ROOM7')

    const received: string[] = []
    lanSock.addEventListener('message', (e: any) => received.push(e.data))
    shim.dispatch({ socketId, type: 'open' })
    expect(lanSock.readyState).toBe(1)
    lanSock.send('{"hello":1}')
    expect(relay.send).toHaveBeenCalledWith(socketId, '{"hello":1}')
    shim.dispatch({ socketId, type: 'message', data: '{"ack":1}' })
    expect(received).toEqual(['{"ack":1}'])
    lanSock.close(1000, 'bye')
    expect(relay.close).toHaveBeenCalledWith(socketId, 1000, 'bye')
  })

  it('sends system.haptic RPC and applies ceiling-rounded Android insets to root CSS vars', async () => {
    const fake = createFakeNativeHost()
    window.sp27AndroidHost = fake.port
    const client = new AndroidBridgeClient()

    const hapticPromise = client.system.haptic('medium')
    const req = JSON.parse(fake.sent[0] as string)
    expect(req.method).toBe('system.haptic')
    expect(req.params).toEqual({ style: 'medium' })
    fake.emitFromNative(JSON.stringify({ id: req.id, ok: true, result: { fired: true, style: 'medium' } }))
    await expect(hapticPromise).resolves.toEqual({ fired: true, style: 'medium' })

    applyAndroidInsetsToRoot({ top: 37.2, bottom: 24.1, left: 0, right: -5, imeBottom: 300.4 })
    const s = document.documentElement.style
    expect(s.getPropertyValue('--sat')).toBe('38px')
    expect(s.getPropertyValue('--sab')).toBe('25px')
    expect(s.getPropertyValue('--sal')).toBe('0px')
    expect(s.getPropertyValue('--sar')).toBe('0px')
    expect(s.getPropertyValue('--ime-inset-bottom')).toBe('301px')

    s.removeProperty('--sat')
    s.removeProperty('--sab')
    s.removeProperty('--sal')
    s.removeProperty('--sar')
    s.removeProperty('--ime-inset-bottom')
    client.dispose()
  })

  it('dismissTopmostMobileOverlay closes open dialog, dispatches Escape for mobile sheets/drawers/HUD, and returns false otherwise', () => {
    document.body.innerHTML = ''
    expect(dismissTopmostMobileOverlay(document, window)).toBe(false)

    const dlg = document.createElement('dialog')
    dlg.setAttribute('open', '')
    const closeSpy = vi.fn(() => dlg.removeAttribute('open'))
    dlg.close = closeSpy
    document.body.appendChild(dlg)

    expect(dismissTopmostMobileOverlay(document, window)).toBe(true)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    dlg.remove()

    const escKeys: string[] = []
    const onKey = (e: KeyboardEvent) => escKeys.push(e.key)
    window.addEventListener('keydown', onKey)
    try {
      for (const cls of ['more-sheet', 'drawer-overlay', 'hud-popover', 'liquid-modal-overlay', 'near-field-sheet']) {
        escKeys.length = 0
        const el = document.createElement('div')
        el.className = cls
        document.body.appendChild(el)
        expect(dismissTopmostMobileOverlay(document, window)).toBe(true)
        expect(escKeys).toEqual(['Escape'])
        el.remove()
      }
      expect(dismissTopmostMobileOverlay(document, window)).toBe(false)
    } finally {
      window.removeEventListener('keydown', onKey)
      document.body.innerHTML = ''
    }
  })
})
