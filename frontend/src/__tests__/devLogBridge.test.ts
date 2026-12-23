import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useUserStore } from '@/stores/user'
import { useConnectionStore } from '@/stores/connection'
import {
  clearDiagnosticLogs,
  diagnosticLogs,
  isDiagnosticsEnabled
} from 'prometheus-sync/utils/logger'

const { mobileState } = vi.hoisted(() => ({
  mobileState: { value: true }
}))

vi.mock('@/composables/useIsMobile', () => ({
  isMobileDevice: () => mobileState.value,
  useIsMobile: () => ({ isMobile: { value: mobileState.value } })
}))

vi.mock('@/utils/identityStore', () => ({
  getOrCreateDeviceIdentity: async () => ({
    deviceId: 'dev_mobile_pixel',
    keyPair: null,
    publicKeyHex: '00',
    createdAt: 1000
  })
}))

import {
  DEV_LOG_LEASE_KEY,
  INITIAL_UPLOAD_DELAY_MS,
  MAX_BATCH_BYTES,
  NEXT_BATCH_DELAY_MS,
  NON_DEV_HOST_REVOKE_MS,
  formatConsoleArgs,
  handleDevLogConfigFromHost,
  initDevLogClientIfLeased,
  isDevLogCaptureActive,
  isDevLogSessionAuthorized,
  notifyClientConnectedToHost,
  notifyClientDisconnected,
  pumpDevLogUpload,
  readDevLogLease,
  resetDevLogClientForTesting
} from '@/services/devLogClient'
import {
  clearDevLogHostState,
  handleHostDevLogBatch,
  isHostDevLogRuntimeAllowed,
  notifyPeerDevLogEnabled
} from '@/services/devLogHost'
import {
  isChannelDevLogMessageType,
  scoutingDevLogChannelPlugin
} from '@/services/scoutingSync/devLogChannelPlugin'

describe('dev-only mobile PWA log bridge', () => {
  const originalFetch = globalThis.fetch
  const originalConsoleLog = console.log
  const originalConsoleInfo = console.info
  const originalConsoleWarn = console.warn
  const originalConsoleError = console.error

  beforeEach(async () => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    mobileState.value = true
    clearDiagnosticLogs()
    clearDevLogHostState()
    await resetDevLogClientForTesting()
  })

  afterEach(async () => {
    await resetDevLogClientForTesting()
    clearDevLogHostState()
    clearDiagnosticLogs()
    globalThis.fetch = originalFetch
    console.log = originalConsoleLog
    console.info = originalConsoleInfo
    console.warn = originalConsoleWarn
    console.error = originalConsoleError
    vi.useRealTimers()
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('remains completely dormant without a lease or host enable signal', () => {
    const infoBefore = console.info
    initDevLogClientIfLeased()

    expect(isDevLogCaptureActive()).toBe(false)
    expect(isDevLogSessionAuthorized()).toBe(false)
    expect(isDiagnosticsEnabled()).toBe(false)
    expect(readDevLogLease()).toBeNull()
    expect(localStorage.getItem(DEV_LOG_LEASE_KEY)).toBeNull()
    expect(console.info).toBe(infoBefore)
    expect(diagnosticLogs.value).toHaveLength(0)
  })

  it('ignores DEV_LOG_CONFIG enable commands when running on a desktop host browser', async () => {
    mobileState.value = false
    const sendMessage = vi.fn().mockResolvedValue(undefined)

    await handleDevLogConfigFromHost(
      {
        type: 'DEV_LOG_CONFIG',
        enabled: true,
        hostSessionId: 'host-pc',
        leaseTtlMs: 900_000,
        authCode: 'AB12'
      },
      {
        sendMessage,
        getStatus: () => 'connected',
        inviteCode: 'AB12',
        deviceId: 'desktop-1'
      }
    )

    expect(isDevLogCaptureActive()).toBe(false)
    expect(isDevLogSessionAuthorized()).toBe(false)
    expect(localStorage.getItem(DEV_LOG_LEASE_KEY)).toBeNull()
    await vi.advanceTimersByTimeAsync(INITIAL_UPLOAD_DELAY_MS + 500)
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('strips %c styles and extracts tags when formatting console arguments', () => {
    const parsed = formatConsoleArgs([
      '%c14:15:16.789 [P2P-HB] %cPONG received %s',
      'color: #22c55e; font-weight: bold',
      'color: inherit',
      { rtt: 42 }
    ])
    expect(parsed.msg).not.toContain('font-weight')
    expect(parsed.msg).not.toContain('%c')
    expect(parsed.msg).toContain('PONG received')
    expect(parsed.msg).toContain('"rtt":42')

    const tagged = formatConsoleArgs([
      '%c[12:34:56.789] [HeartBeat] PONG late',
      'color: orange',
      { missed: 1 }
    ])
    expect(tagged.tag).toBe('HeartBeat')
    expect(tagged.msg).toBe('PONG late {"missed":1}')
  })

  it('activates on DEV_LOG_CONFIG, buffers bounded stop-and-wait batches, and purges after DEV_LOG_ACK', async () => {
    const userStore = useUserStore()
    userStore.$patch({ user: { id: 'u-alice', username: 'ScoutAlice' } })
    const connStore = useConnectionStore()
    connStore.setStatus('connected')

    const sentFrames: any[] = []
    const sendMessage = vi.fn(async (msg: any) => {
      sentFrames.push(msg)
    })

    expect(isChannelDevLogMessageType('DEV_LOG_CONFIG')).toBe(true)
    expect(isChannelDevLogMessageType('PING')).toBe(false)

    const handled = await scoutingDevLogChannelPlugin.handle(
      {
        sendMessage,
        callbacks: {} as any,
        isHostMode: () => false,
        currentInviteCode: () => 'room99',
        currentAuthToken: () => undefined
      },
      {
        type: 'DEV_LOG_CONFIG',
        enabled: true,
        hostSessionId: 'host-dev-xyz',
        leaseTtlMs: 900_000,
        authCode: 'room99'
      }
    )

    expect(handled).toBe(true)
    expect(isDevLogCaptureActive()).toBe(true)
    expect(isDevLogSessionAuthorized()).toBe(true)
    expect(isDiagnosticsEnabled()).toBe(true)

    const lease = readDevLogLease()
    expect(lease).not.toBeNull()
    expect(lease!.inviteCode).toBe('ROOM99')
    expect(lease!.hostSessionId).toBe('host-dev-xyz')

    // Emit enough large logs to force multiple bounded <= 4096B stop-and-wait batches
    for (let i = 0; i < 12; i++) {
      console.warn(`[SyncProbe] chunk-${i} ` + 'x'.repeat(550))
    }

    // Flush delay + initial upload delay triggers Batch 1 only (stop-and-wait blocks Batch 2 until ACK)
    await vi.advanceTimersByTimeAsync(INITIAL_UPLOAD_DELAY_MS + 100)
    expect(sentFrames.length).toBe(1)

    const batch1 = sentFrames[0]
    expect(batch1.type).toBe('DEV_LOG_BATCH')
    expect(batch1.deviceId).toBe('dev_mobile_pixel')
    expect(batch1.scoutName).toBe('ScoutAlice')
    expect(batch1.authCode).toBe('ROOM99')
    expect(batch1.entries.length).toBeGreaterThan(0)
    expect(batch1.entries.length).toBeLessThan(12)
    expect(new TextEncoder().encode(JSON.stringify(batch1)).byteLength).toBeLessThanOrEqual(MAX_BATCH_BYTES)

    // Waiting longer without ACK should NOT flood a second concurrent batch before timeout
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sentFrames.length).toBe(1)

    // Deliver Host ACK for Batch 1
    const ackHandled = await scoutingDevLogChannelPlugin.handle(
      {
        sendMessage,
        callbacks: {} as any,
        isHostMode: () => false,
        currentInviteCode: () => 'ROOM99',
        currentAuthToken: () => undefined
      },
      {
        type: 'DEV_LOG_ACK',
        batchId: batch1.batchId,
        ackedUpToSeq: batch1.entries[batch1.entries.length - 1].seq,
        success: true
      }
    )
    expect(ackHandled).toBe(true)

    // Drain remaining batches via ACKs
    for (let safety = 0; safety < 10; safety++) {
      const prevCount = sentFrames.length
      await vi.advanceTimersByTimeAsync(NEXT_BATCH_DELAY_MS + 50)
      if (sentFrames.length === prevCount) break
      const nextBatch = sentFrames[sentFrames.length - 1]
      expect(new TextEncoder().encode(JSON.stringify(nextBatch)).byteLength).toBeLessThanOrEqual(MAX_BATCH_BYTES)
      await scoutingDevLogChannelPlugin.handle(
        {
          sendMessage,
          callbacks: {} as any,
          isHostMode: () => false,
          currentInviteCode: () => 'ROOM99',
          currentAuthToken: () => undefined
        },
        {
          type: 'DEV_LOG_ACK',
          batchId: nextBatch.batchId,
          ackedUpToSeq: nextBatch.entries[nextBatch.entries.length - 1].seq,
          success: true
        }
      )
    }

    const totalUploadedEntries = sentFrames.reduce((sum, frame) => sum + frame.entries.length, 0)
    expect(totalUploadedEntries).toBeGreaterThanOrEqual(13) // 1 initial activation + 12 probe warnings

    // Explicit disable command immediately stops capture, removes lease, and restores console
    await handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: false },
      { sendMessage, getStatus: () => 'connected', inviteCode: 'ROOM99' }
    )
    expect(isDevLogCaptureActive()).toBe(false)
    expect(isDevLogSessionAuthorized()).toBe(false)
    expect(isDiagnosticsEnabled()).toBe(false)
    expect(readDevLogLease()).toBeNull()
  })

  it('auto-revokes and purges lease after connecting to a non-dev host for 8 seconds', async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined)
    await handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: true, hostSessionId: 'dev-host-1', authCode: 'FTC27' },
      { sendMessage, getStatus: () => 'connected', inviteCode: 'FTC27' }
    )
    expect(isDevLogCaptureActive()).toBe(true)
    expect(readDevLogLease()?.inviteCode).toBe('FTC27')

    // Simulate reload or disconnect followed by joining a packaged PROD host that never sends DEV_LOG_CONFIG
    notifyClientDisconnected()
    expect(isDevLogSessionAuthorized()).toBe(false)
    expect(isDevLogCaptureActive()).toBe(true)

    notifyClientConnectedToHost('FTC27')
    await vi.advanceTimersByTimeAsync(NON_DEV_HOST_REVOKE_MS - 500)
    expect(isDevLogCaptureActive()).toBe(true)
    expect(readDevLogLease()).not.toBeNull()

    await vi.advanceTimersByTimeAsync(600)
    expect(isDevLogCaptureActive()).toBe(false)
    expect(isDevLogSessionAuthorized()).toBe(false)
    expect(readDevLogLease()).toBeNull()
  })

  it('immediately revokes lease if client connects to a different room inviteCode', async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined)
    await handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: true, hostSessionId: 'dev-host-1', authCode: 'ROOMA' },
      { sendMessage, getStatus: () => 'connected', inviteCode: 'ROOMA' }
    )
    notifyClientDisconnected()
    notifyClientConnectedToHost('ROOMB')

    await Promise.resolve()
    expect(isDevLogCaptureActive()).toBe(false)
    expect(readDevLogLease()).toBeNull()
  })

  it('falls back to LAN HTTP /api/system/log-batch when WebRTC send throws on non-static http host', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true, written: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    globalThis.fetch = fetchMock as any

    const failingSend = vi.fn().mockRejectedValue(new Error('BackpressureTimeoutError'))
    await handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: true, authCode: 'LAN1' },
      {
        sendMessage: failingSend,
        getStatus: () => 'connected',
        inviteCode: 'LAN1',
        deviceId: 'phone-lan',
        scoutName: 'Bob'
      }
    )

    console.log('[Probe] trying http fallback')
    await vi.advanceTimersByTimeAsync(INITIAL_UPLOAD_DELAY_MS + 100)

    expect(failingSend).toHaveBeenCalledTimes(1)
    const batchCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/system/log-batch'))
    expect(batchCall).toBeDefined()
    const payload = JSON.parse(String(batchCall![1].body))
    expect(payload.source).toContain('Bob')
    expect(payload.entries.some((line: string) => line.includes('trying http fallback'))).toBe(true)
  })

  it('host forwards DEV_LOG_BATCH to backend when devLogEnabled=true, deduplicates seq, and rejects when devLogEnabled=false', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const urlStr = String(url)
      if (urlStr.includes('/system/network-info')) {
        return new Response(JSON.stringify({
          primaryIp: '127.0.0.1',
          allIps: ['127.0.0.1'],
          port: 8080,
          joinBaseUrl: 'http://127.0.0.1:8080',
          devLogEnabled: true
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (urlStr.includes('/system/log-batch')) {
        return new Response(JSON.stringify({ success: true, written: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })
    globalThis.fetch = fetchMock as any

    const hostSend = vi.fn().mockResolvedValue(undefined)
    expect(await isHostDevLogRuntimeAllowed()).toBe(true)

    const sentEnable = await notifyPeerDevLogEnabled(hostSend, 'peer-1', 'ROOM1', 'host-sess-1')
    expect(sentEnable).toBe(true)
    expect(hostSend).toHaveBeenCalledWith(
      {
        type: 'DEV_LOG_CONFIG',
        enabled: true,
        hostSessionId: 'host-sess-1',
        leaseTtlMs: 15 * 60 * 1000,
        authCode: 'ROOM1'
      },
      'peer-1'
    )

    hostSend.mockClear()
    const batchMsg = {
      type: 'DEV_LOG_BATCH' as const,
      batchId: 'b1',
      deviceId: 'mobile-1',
      scoutName: 'Carol',
      entries: [
        { seq: 1, ts: '2026-12-06T12:00:00.000Z', level: 'info' as const, tag: 'HB', msg: 'line 1' },
        { seq: 2, ts: '2026-12-06T12:00:01.000Z', level: 'warn' as const, msg: 'line 2' }
      ]
    }
    await handleHostDevLogBatch(hostSend, batchMsg, 'peer-1', 'ROOM1')

    const uploadCallsAfterFirst = fetchMock.mock.calls.filter(([u]) => String(u).includes('/system/log-batch'))
    expect(uploadCallsAfterFirst).toHaveLength(1)
    const sentBody = JSON.parse(String((uploadCallsAfterFirst[0]![1] as any).body))
    expect(sentBody.source).toBe('Carol_mobile-1')
    expect(sentBody.entries).toEqual([
      '[2026-12-06T12:00:00.000Z] [INFO] [HB] line 1',
      '[2026-12-06T12:00:01.000Z] [WARN] line 2'
    ])
    expect(hostSend).toHaveBeenCalledWith(
      {
        type: 'DEV_LOG_ACK',
        batchId: 'b1',
        ackedUpToSeq: 2,
        success: true,
        authCode: 'ROOM1'
      },
      'peer-1'
    )

    // Duplicate retry for already written seq <= 2 must deduplicate upload while still re-ACKing
    hostSend.mockClear()
    await handleHostDevLogBatch(hostSend, batchMsg, 'peer-1', 'ROOM1')
    const uploadCallsAfterRetry = fetchMock.mock.calls.filter(([u]) => String(u).includes('/system/log-batch'))
    expect(uploadCallsAfterRetry).toHaveLength(1)
    expect(hostSend).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'DEV_LOG_ACK', batchId: 'b1', ackedUpToSeq: 2, success: true }),
      'peer-1'
    )

    // Reset cached state and verify PROD host (devLogEnabled=false) refuses and pushes kill-switch
    clearDevLogHostState()
    fetchMock.mockClear()
    fetchMock.mockImplementation(async (url: string | URL | Request) => {
      if (String(url).includes('/system/network-info')) {
        return new Response(JSON.stringify({
          primaryIp: '127.0.0.1',
          allIps: ['127.0.0.1'],
          port: 8080,
          joinBaseUrl: 'http://127.0.0.1:8080',
          devLogEnabled: false
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    })

    hostSend.mockClear()
    expect(await isHostDevLogRuntimeAllowed()).toBe(false)
    expect(await notifyPeerDevLogEnabled(hostSend, 'peer-2', 'ROOM1', 'host-sess-prod')).toBe(false)
    expect(hostSend).not.toHaveBeenCalled()

    await handleHostDevLogBatch(hostSend, batchMsg, 'peer-2', 'ROOM1')
    expect(hostSend).toHaveBeenCalledWith(
      { type: 'DEV_LOG_CONFIG', enabled: false, authCode: 'ROOM1' },
      'peer-2'
    )
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/system/log-batch'))).toBe(false)
  })

  it('advances monotonic bootCount across reloads so Host never drops resumed/post-reload logs as duplicates', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      if (String(url).includes('/system/network-info')) {
        return new Response(JSON.stringify({
          primaryIp: '127.0.0.1',
          allIps: ['127.0.0.1'],
          port: 8080,
          joinBaseUrl: 'http://127.0.0.1:8080',
          devLogEnabled: true
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (String(url).includes('/system/log-batch')) {
        return new Response(JSON.stringify({ success: true, written: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })
    globalThis.fetch = fetchMock as any

    const hostSend = vi.fn().mockResolvedValue(undefined)
    await handleHostDevLogBatch(
      hostSend,
      {
        type: 'DEV_LOG_BATCH',
        batchId: 'b-boot1',
        deviceId: 'same-phone-dev',
        entries: [{ seq: 1_000_010, ts: '2026-12-06T12:00:00.000Z', level: 'info', msg: 'boot1 line' }]
      },
      'peer-conn-1',
      'RELOAD1'
    )

    // Boot 1 writes initial lease
    const mobSend = vi.fn().mockResolvedValue(undefined)
    await handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: true, authCode: 'RELOAD1' },
      { sendMessage: mobSend, getStatus: () => 'connected', inviteCode: 'RELOAD1', deviceId: 'same-phone-dev' }
    )
    expect(readDevLogLease()?.bootCount).toBe(1)

    // Reset console before simulating page reload with preserved localStorage
    await resetDevLogClientForTesting()
    localStorage.setItem(DEV_LOG_LEASE_KEY, JSON.stringify({
      inviteCode: 'RELOAD1',
      hostSessionId: 'h1',
      expiresAt: Date.now() + 600_000,
      bootCount: 1
    }))

    vi.resetModules()
    const freshClient = await import('@/services/devLogClient')
    freshClient.initDevLogClientIfLeased()
    expect(freshClient.readDevLogLease()?.bootCount).toBe(2)

    const boot2Frames: any[] = []
    await freshClient.handleDevLogConfigFromHost(
      { type: 'DEV_LOG_CONFIG', enabled: true, authCode: 'RELOAD1' },
      {
        sendMessage: async (m) => { boot2Frames.push(m) },
        getStatus: () => 'connected',
        inviteCode: 'RELOAD1',
        deviceId: 'same-phone-dev'
      }
    )
    expect(freshClient.readDevLogLease()?.bootCount).toBe(2)

    console.warn('[AfterReloadProbe] survived reload seq barrier')
    await vi.advanceTimersByTimeAsync(INITIAL_UPLOAD_DELAY_MS + 100)
    expect(boot2Frames).toHaveLength(1)
    expect(boot2Frames[0].entries.every((e: any) => e.seq >= 2_000_001)).toBe(true)
    expect(boot2Frames[0].entries.some((e: any) => String(e.msg).includes('Resumed leased dev capture'))).toBe(true)

    // Clean up fresh module console capture before afterEach restores console
    await freshClient.resetDevLogClientForTesting()

    // Even with same peer connection ID, seq >= 2_000_001 beats boot1 seq 1_000_010;
    // and a new peer connection ID has its own fresh dedup watermark.
    fetchMock.mockClear()
    await handleHostDevLogBatch(hostSend, boot2Frames[0], 'peer-conn-1', 'RELOAD1')
    const forwardedCall = fetchMock.mock.calls.find(([u]) => String(u).includes('/system/log-batch'))
    expect(forwardedCall).toBeDefined()
    const forwardedBody = JSON.parse(String((forwardedCall![1] as any).body))
    expect(forwardedBody.entries.some((line: string) => line.includes('Resumed leased dev capture'))).toBe(true)
    expect(forwardedBody.entries.some((line: string) => line.includes('AfterReloadProbe'))).toBe(true)
  })

  it('api.uploadDevLogBatch rejects static 404 HTML hosts instead of faking success', async () => {
    vi.resetModules()
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<!DOCTYPE html><html><body>404</body></html>', {
        status: 404,
        headers: { 'Content-Type': 'text/html' }
      })
    ) as any

    const api = await import('@/services/api')
    await expect(api.uploadDevLogBatch('mobile-1', ['line 1'])).rejects.toThrow(/log upload/i)
  })

  it('breaks the 250ms self-amplification loop by filtering Sending/Received DEV_LOG_BATCH/ACK transport chatter', async () => {
    const connStore = useConnectionStore()
    connStore.setStatus('connected')

    const sentBatches: any[] = []
    const sendMessage = vi.fn(async (msg: any) => {
      sentBatches.push(msg)
      // Simulate messageDispatcher + channelMessageHandler console chatter during send
      console.log(`[WebRTC] Sending message ${msg.type} to all`)
    })

    await handleDevLogConfigFromHost(
      {
        type: 'DEV_LOG_CONFIG',
        enabled: true,
        hostSessionId: 'host-loop-guard',
        authCode: 'LOOP1'
      },
      {
        sendMessage,
        getStatus: () => 'connected',
        inviteCode: 'LOOP1',
        deviceId: 'dev_mobile_loop'
      }
    )

    // Positive precondition: one real log plus simulated self-transport chatter
    console.warn('[RealProbe] meaningful diagnostic entry')
    console.log('[WebRTC] Sending message DEV_LOG_BATCH to all')
    console.info('[WebRTC:Data] Received message DEV_LOG_ACK from unknown')
    console.warn('[api] POST /system/log-batch transient noise')

    await vi.advanceTimersByTimeAsync(INITIAL_UPLOAD_DELAY_MS + 100)
    expect(sentBatches).toHaveLength(1)
    const uploadedMsgs = sentBatches[0].entries.map((e: any) => e.msg)
    expect(uploadedMsgs.some((m: string) => m.includes('meaningful diagnostic entry'))).toBe(true)
    expect(uploadedMsgs.some((m: string) => m.includes('DEV_LOG_BATCH'))).toBe(false)
    expect(uploadedMsgs.some((m: string) => m.includes('DEV_LOG_ACK'))).toBe(false)
    expect(uploadedMsgs.some((m: string) => m.includes('/system/log-batch'))).toBe(false)

    // Acknowledge batch 1 and emit Received DEV_LOG_ACK noise -> must NOT schedule any extra upload cycles
    await scoutingDevLogChannelPlugin.handle(
      {
        sendMessage,
        callbacks: {} as any,
        isHostMode: () => false,
        currentInviteCode: () => 'LOOP1',
        currentAuthToken: () => undefined
      },
      {
        type: 'DEV_LOG_ACK',
        batchId: sentBatches[0].batchId,
        ackedUpToSeq: sentBatches[0].entries[sentBatches[0].entries.length - 1].seq,
        success: true
      }
    )
    console.info('[WebRTC:Data] Received message DEV_LOG_ACK from unknown')

    await vi.advanceTimersByTimeAsync(NEXT_BATCH_DELAY_MS * 10)
    expect(sentBatches).toHaveLength(1)
  })
})
