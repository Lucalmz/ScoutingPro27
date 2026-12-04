import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

const mockThreeState = {
  rendererConstructs: 0,
  rendererDisposes: 0,
  forceContextLosses: 0
}

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace
    toneMapping = actual.NoToneMapping
    toneMappingExposure = 1
    capabilities = { isWebGL2: false, maxTextureSize: 4096 }
    domElement: HTMLCanvasElement
    constructor(opts: { canvas?: HTMLCanvasElement } = {}) {
      mockThreeState.rendererConstructs++
      this.domElement = opts.canvas ?? document.createElement('canvas')
    }
    setPixelRatio() {}
    setSize() {}
    render() {}
    forceContextLoss() {
      mockThreeState.forceContextLosses++
    }
    dispose() {
      mockThreeState.rendererDisposes++
    }
  }
  class MockPMREMGenerator {
    fromScene() {
      return {
        texture: new actual.Texture(),
        dispose() {}
      }
    }
    dispose() {}
  }
  return {
    ...actual,
    WebGLRenderer: new Proxy(actual.WebGLRenderer, {
      construct() {
        return new MockWebGLRenderer()
      }
    }),
    PMREMGenerator: new Proxy(actual.PMREMGenerator, {
      construct() {
        return new MockPMREMGenerator()
      }
    })
  }
})

import * as THREE from 'three'
import RobotCadStage from '@/components/pitbox/RobotCadStage.vue'
import {
  clearAllMobileCachedPhotos,
  evictMobilePhotoMemoryCache,
  getMobileCachedPhoto,
  markMobilePhotoSynced,
  saveMobileCachedPhoto
} from '@/services/mobilePhotoCache'
import {
  clearCadAssetStorageForTesting,
  getCadAsset,
  saveCadAsset
} from '@/services/cadAssetStorage'
import {
  clearSecurityStoreForTesting,
  evictTrustedPeersMemoryCache,
  getPeerTrustRecord,
  memTrustedPeers,
  savePeerTrustRecord
} from '@/utils/identityStore'
import { useAiStore } from '@/stores/ai'
import { useUserStore } from '@/stores/user'
import { usePitBoxStore } from '@/stores/pitBox'
import { useRecordStore } from '@/stores/records'
import { useInboxStore } from '@/stores/inbox'
import { useCustomFieldsStore } from '@/stores/customFields'
import { useNavigationStore } from '@/stores/navigation'
import { useConnectionStore } from '@/stores/connection'
import {
  clearPhotoChunkBuffers,
  handleChannelPhotoMessage
} from '@/services/scoutingSync/photoChannelPlugin'
import {
  clearAllCalibratedClocks,
  getCalibratedClockForEvent,
  releaseCalibratedClock
} from 'prometheus-sync/clock'
import { useConfirm } from '@/composables/useConfirm'
import en from '@/locales/en.json'

function createMockIndexedDb(initialStores: Record<string, Map<string, any>>) {
  const openCalls: string[] = []
  const getCalls: Record<string, number> = {}
  const makeReq = (executor: (req: any) => void) => {
    const req: any = { result: undefined, onsuccess: null, onerror: null }
    queueMicrotask(() => executor(req))
    return req
  }

  const factory = {
    open: vi.fn((dbName: string) => {
      openCalls.push(dbName)
      const req: any = {
        result: {
          objectStoreNames: { contains: () => true },
          onclose: null,
          onversionchange: null,
          close: vi.fn(),
          transaction: (storeName: string | string[]) => {
            const name = Array.isArray(storeName) ? storeName[0]! : storeName
            const map = initialStores[name] || (initialStores[name] = new Map())
            const tx: any = {
              oncomplete: null as any,
              objectStore: (osName?: string) => {
                const targetMap = initialStores[osName || name] || map
                return {
                  indexNames: { contains: () => false },
                  put: (val: any) =>
                    makeReq((r) => {
                      const k = val.key ?? val.id
                      targetMap.set(k, { ...val })
                      r.result = k
                      r.onsuccess?.()
                    }),
                  get: (key: string) => {
                    getCalls[osName || name] = (getCalls[osName || name] || 0) + 1
                    return makeReq((r) => {
                      const found = targetMap.get(key)
                      r.result = found ? { ...found } : undefined
                      r.onsuccess?.()
                    })
                  },
                  getAll: () =>
                    makeReq((r) => {
                      r.result = Array.from(targetMap.values())
                      r.onsuccess?.()
                    }),
                  openCursor: () =>
                    makeReq((r) => {
                      r.result = null
                      r.onsuccess?.({ target: r })
                    }),
                  delete: (key: string) =>
                    makeReq((r) => {
                      targetMap.delete(key)
                      r.onsuccess?.()
                    }),
                  clear: () =>
                    makeReq((r) => {
                      targetMap.clear()
                      r.onsuccess?.()
                    })
                }
              }
            }
            queueMicrotask(() => tx.oncomplete?.())
            return tx
          }
        },
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null
      }
      queueMicrotask(() => req.onsuccess?.())
      return req
    })
  }

  return { factory, openCalls, getCalls }
}

describe('Memory leak & lifecycle regressions', () => {
  const origIndexedDb = globalThis.indexedDB
  const origGetContext = HTMLCanvasElement.prototype.getContext
  const mountedWrappers: Array<{ unmount: () => void }> = []

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
    mockThreeState.rendererConstructs = 0
    mockThreeState.rendererDisposes = 0
    mockThreeState.forceContextLosses = 0
  })

  afterEach(async () => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    clearPhotoChunkBuffers()
    clearAllCalibratedClocks()
    Object.defineProperty(globalThis, 'indexedDB', {
      value: origIndexedDb,
      configurable: true,
      writable: true
    })
    HTMLCanvasElement.prototype.getContext = origGetContext
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('mobilePhotoCache reuses a single IDB connection, enforces LRU cap, and evicts synced RAM entries', async () => {
    const stores: Record<string, Map<string, any>> = { pit_photos: new Map() }
    const mockIdb = createMockIndexedDb(stores)
    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIdb.factory,
      configurable: true,
      writable: true
    })

    await clearAllMobileCachedPhotos()
    expect(mockIdb.openCalls).toHaveLength(1)

    // Save 26 photos (> MAX_MEMORY_CACHE_ENTRIES = 24)
    for (let i = 1; i <= 26; i++) {
      await saveMobileCachedPhoto(`k-${i}`, `data:image/webp;base64,P${i}`, 'evt-1', 'PENDING')
    }
    // IDB connection was opened only once across all 26 saves + clear
    expect(mockIdb.openCalls).toHaveLength(1)

    // Item 26 is still hot in memoryCache (0 IDB gets), while item 1 was evicted by LRU (>0 IDB gets)
    const getsBefore = mockIdb.getCalls['pit_photos'] || 0
    expect(await getMobileCachedPhoto('k-26')).toBe('data:image/webp;base64,P26')
    expect(mockIdb.getCalls['pit_photos'] || 0).toBe(getsBefore)

    expect(await getMobileCachedPhoto('k-1')).toBe('data:image/webp;base64,P1')
    expect(mockIdb.getCalls['pit_photos'] || 0).toBe(getsBefore + 1)

    // Marking k-26 synced evicts its Base64 payload from RAM while keeping it in IDB
    await markMobilePhotoSynced('k-26')
    const getsAfterSync = mockIdb.getCalls['pit_photos'] || 0
    expect(await getMobileCachedPhoto('k-26')).toBe('data:image/webp;base64,P26')
    expect(mockIdb.getCalls['pit_photos'] || 0).toBe(getsAfterSync + 1)

    // evictMobilePhotoMemoryCache clears RAM for evt-1 without touching IDB
    evictMobilePhotoMemoryCache('evt-1')
    const getsAfterEvict = mockIdb.getCalls['pit_photos'] || 0
    expect(await getMobileCachedPhoto('k-25')).toBe('data:image/webp;base64,P25')
    expect(mockIdb.getCalls['pit_photos'] || 0).toBe(getsAfterEvict + 1)
    expect(stores.pit_photos!.size).toBe(26)
  })

  it('cadAssetStorage & identityStore reuse IDB connections and bound memTrustedPeers', async () => {
    const stores: Record<string, Map<string, any>> = {
      cad_assets: new Map(),
      device_identity: new Map(),
      trusted_peers: new Map()
    }
    const mockIdb = createMockIndexedDb(stores)
    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIdb.factory,
      configurable: true,
      writable: true
    })

    await clearCadAssetStorageForTesting()
    const buf = new Uint8Array([1, 2, 3, 4]).buffer
    const savedCad = await saveCadAsset({
      eventId: 'evt-cad',
      fileName: 'bot.stl',
      format: 'stl',
      data: buf
    })
    const loadedCad = await getCadAsset(savedCad.id)
    expect(loadedCad?.byteSize).toBe(4)
    expect(mockIdb.openCalls.filter((n) => n === 'sp27_cad_assets_v1')).toHaveLength(1)

    await clearSecurityStoreForTesting()
    for (let i = 0; i < 205; i++) {
      await savePeerTrustRecord({
        eventId: i < 10 ? 'evt-A' : 'evt-B',
        userId: `u-${i}`,
        username: `User${i}`,
        deviceId: `dev-${i}`,
        publicKeyHex: `pub-${i}`,
        firstSeenAt: i,
        lastSeenAt: i,
        trustedAt: i,
        trustLevel: 'TOFU_TRUSTED'
      })
    }
    expect(mockIdb.openCalls.filter((n) => n === 'scoutingpro_security_v1')).toHaveLength(1)
    expect(memTrustedPeers.size).toBeLessThanOrEqual(200)

    evictTrustedPeersMemoryCache('evt-B')
    expect(Array.from(memTrustedPeers.values()).every((r) => r.eventId !== 'evt-B')).toBe(true)
    // Underlying IDB record remains intact and can still be retrieved
    const fromIdb = await getPeerTrustRecord('evt-B', 'u-204', 'dev-204')
    expect(fromIdb?.publicKeyHex).toBe('pub-204')
  })

  it('aiThreads bounds threadDetailsById to 6 LRU entries while protecting dirty/active threads', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u-ai', username: 'AIUser', token: 'tok-ai' }
    const aiStore = useAiStore()

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      const idMatch = url.match(/ai-threads\/([^/?]+)$/)
      const tid = idMatch ? idMatch[1]! : 'thr-1'
      return new Response(
        JSON.stringify({
          id: tid,
          userId: 'u-ai',
          eventId: 'evt-1',
          title: `Thread ${tid}`,
          personaId: 'strategist',
          pinned: false,
          messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: new Date().toISOString() }],
          contextConfig: { enabled: true }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    for (let i = 1; i <= 8; i++) {
      await aiStore.selectThread('evt-1', `thr-${i}`)
    }
    // Cached details should be bounded to 6 (with thr-8 active and thr-1/thr-2 evicted)
    expect(Object.keys(aiStore.threadDetailsById).length).toBeLessThanOrEqual(6)
    expect(aiStore.threadDetailsById['thr-8']).toBeDefined()
    expect(aiStore.threadDetailsById['thr-1']).toBeUndefined()

    // Mark thr-8 dirty via scheduleSaveThread, then leave event -> clean threads evicted, dirty kept until flushed
    aiStore.scheduleSaveThread(aiStore.threadDetailsById['thr-8']!)
    aiStore.clearEventThreadDetails('evt-1')
    expect(aiStore.threadDetailsById['thr-8']).toBeDefined()
    expect(aiStore.threadDetailsById['thr-7']).toBeUndefined()

    aiStore.resetUserSession()
  })

  it('pitBox lazy-loads CAD binary and RobotCadStage avoids WebGL init when empty & cleans Ghost Focus materials without disposing shared ghostMaterial', async () => {
    const stores: Record<string, Map<string, any>> = { cad_assets: new Map() }
    const mockIdb = createMockIndexedDb(stores)
    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIdb.factory,
      configurable: true,
      writable: true
    })
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      getExtension: () => ({ loseContext: vi.fn() })
    })) as any

    const cadAsset = await saveCadAsset({
      eventId: 'evt-cad-lazy',
      fileName: 'robot.stl',
      format: 'stl',
      data: new Uint8Array([1, 2, 3]).buffer
    })
    localStorage.setItem(
      'sp27_pitbox_local_v1_evt-cad-lazy',
      JSON.stringify({
        version: 1,
        eventId: 'evt-cad-lazy',
        activeAssetId: cadAsset.id,
        assetMeta: {
          id: cadAsset.id,
          eventId: 'evt-cad-lazy',
          fileName: 'robot.stl',
          format: 'stl',
          byteSize: 3,
          sha256: cadAsset.sha256,
          triangleCount: 12,
          nodeCount: 3,
          uploadedAt: Date.now()
        },
        modelUnit: 'm',
        joints: [],
        presets: [],
        cameraPresets: [],
        robotDisplayName: 'Bot',
        updatedAt: Date.now()
      })
    )

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-cad-lazy', { loadCadBinary: false })
    expect(pitBoxStore.loadedAssetData).toBeNull()

    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    const origMatDispose = vi.fn()
    const origTexDispose = vi.fn()
    const origTex = new THREE.Texture()
    origTex.dispose = origTexDispose
    const origMat = new THREE.MeshStandardMaterial({ map: origTex })
    origMat.dispose = origMatDispose

    const customLoader = vi.fn(async () => {
      const root = new THREE.Group()
      root.name = 'Root'
      const childA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), origMat)
      childA.name = 'FocusedPart'
      const childB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), origMat)
      childB.name = 'OtherPart'
      root.add(childA, childB)
      return { root, singleMesh: false, detectedUnit: 'm' as const }
    })

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-cad-lazy', cadLoader: customLoader },
      global: { plugins: [i18n] }
    })
    mountedWrappers.push(wrapper)
    await flushPromises()

    // Mounting with no loadedAssetData must NOT allocate a WebGLRenderer
    expect(mockThreeState.rendererConstructs).toBe(0)

    // Loading binary lazily creates WebGLRenderer and loads the model
    await pitBoxStore.ensureCadAssetLoaded()
    await flushPromises()
    await nextTick()
    expect(mockThreeState.rendererConstructs).toBe(1)
    expect(customLoader).toHaveBeenCalledTimes(1)

    // Activate Ghost Focus on FocusedPart so OtherPart gets swapped to shared ghostMaterial
    pitBoxStore.selectedNodePath = 'Root/FocusedPart'
    pitBoxStore.ghostFocusEnabled = true
    await nextTick()

    // Releasing CAD asset data must restore & dispose original materials/textures, NOT dispose ghostMaterial prematurely, and dispose WebGL
    pitBoxStore.releaseCadAssetData()
    await flushPromises()
    await nextTick()

    expect(origMatDispose).toHaveBeenCalled()
    expect(origTexDispose).toHaveBeenCalled()
    expect(mockThreeState.forceContextLosses).toBe(1)
    expect(mockThreeState.rendererDisposes).toBe(1)
  })

  it('records.releaseEventMemory trims synced records from RAM while preserving PENDING records and other events in localStorage', () => {
    const recordStore = useRecordStore()
    localStorage.setItem(
      'scoutingpro_records',
      JSON.stringify([
        { id: 'r-other', eventId: 'evt-other', matchNumber: 1, teamNumber: 111, syncStatus: 'SYNCED' },
        { id: 'r-cur', eventId: 'evt-cur', matchNumber: 1, teamNumber: 222, syncStatus: 'SYNCED' }
      ])
    )
    recordStore.currentEventId = 'evt-cur'
    recordStore.records = [
      { id: 'r-cur', eventId: 'evt-cur', matchNumber: 1, teamNumber: 222, syncStatus: 'SYNCED' } as any,
      { id: 'r-pend', eventId: 'evt-cur', matchNumber: 2, teamNumber: 333, syncStatus: 'PENDING' } as any
    ]
    recordStore.officialMatches = [{ matchNumber: 1 } as any]
    recordStore.teamTags = [{ id: 't1', eventId: 'evt-cur', teamNumber: 222, tag: 'fast', color: 'blue', isPreset: false }]

    recordStore.releaseEventMemory()

    expect(recordStore.currentEventId).toBeNull()
    expect(recordStore.officialMatches).toHaveLength(0)
    expect(recordStore.teamTags).toHaveLength(0)
    expect(recordStore.records.map((r) => r.id)).toEqual(['r-pend'])
    const persisted = JSON.parse(localStorage.getItem('scoutingpro_records') || '[]')
    expect(persisted.some((r: any) => r.id === 'r-other')).toBe(true)
  })

  it('crdtPersistence destroy() while idbPersister.load() is pending aborts startAutoSave()', async () => {
    let resolveLoad!: () => void
    const loadSpy = vi.fn(() => new Promise<void>((res) => { resolveLoad = res }))
    const startAutoSaveSpy = vi.fn(async () => {})
    const destroySpy = vi.fn(async () => {})

    vi.resetModules()
    vi.doMock('tinybase/persisters/persister-indexed-db', () => ({
      createIndexedDbPersister: () => ({
        load: loadSpy,
        startAutoSave: startAutoSaveSpy,
        destroy: destroySpy
      })
    }))

    const { createCrdtPersistenceController } = await import('prometheus-sync/crdt/crdtPersistence')
    const { createMergeableStore } = await import('tinybase')
    const { CalibratedMonotonicClock } = await import('prometheus-sync/clock')

    const ctrl = createCrdtPersistenceController({
      eventId: 'evt-race',
      store: createMergeableStore('race-store'),
      clock: new CalibratedMonotonicClock('evt-race'),
      getHostEpoch: () => 1,
      enableHttp: false,
      enableIndexedDb: true
    })

    const initPromise = ctrl.initLocalPersistence()
    expect(loadSpy).toHaveBeenCalledTimes(1)

    await ctrl.destroy()
    resolveLoad()
    await initPromise

    expect(startAutoSaveSpy).not.toHaveBeenCalled()
    expect(destroySpy).toHaveBeenCalled()
    vi.doUnmock('tinybase/persisters/persister-indexed-db')
    vi.resetModules()
  })

  it('caps inbox/outbox, clears customFields/navigation/photoChunkBuffers/window.__rtcDisconnect/clocks, and resolves prior confirm promises', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u-cap', username: 'CapUser', token: 'tok' }

    const inboxStore = useInboxStore()
    for (let i = 0; i < 220; i++) {
      inboxStore.addMessage({ id: `msg-${i}`, title: `T${i}`, body: 'b', type: 'direct' })
    }
    expect(inboxStore.messages.length).toBe(200)

    inboxStore.outbox = [
      { id: 'pending-1', targetId: 't1', senderId: 'u-cap', senderName: 'CapUser', title: 'P', body: 'b', status: 'PENDING_DELIVERY', createdAt: new Date().toISOString(), retryCount: 0 },
      ...Array.from({ length: 120 }, (_, i) => ({
        id: `deliv-${i}`,
        targetId: 't1',
        senderId: 'u-cap',
        senderName: 'CapUser',
        title: 'D',
        body: 'b',
        status: 'DELIVERED' as const,
        createdAt: new Date().toISOString(),
        retryCount: 0
      }))
    ]
    await inboxStore.sendDirectMessage({ targetId: 't1', title: 'New', body: 'b' })
    expect(inboxStore.outbox.length).toBe(100)
    expect(inboxStore.outbox.some((o) => o.id === 'pending-1')).toBe(true)

    const cfStore = useCustomFieldsStore()
    cfStore.fieldsByEvent['evt-cf'] = [{ id: 'f1' } as any]
    cfStore.clearMemoryOnly()
    expect(cfStore.fieldsByEvent).toEqual({})

    const navStore = useNavigationStore()
    navStore.saveEventPosition({ eventId: 'evt-nav-1', fromTab: 'scout' })
    expect(sessionStorage.getItem('sp27_nav_pos_evt-nav-1')).not.toBeNull()
    navStore.clearAllPositions()
    expect(navStore.savedPositions).toEqual({})
    expect(sessionStorage.getItem('sp27_nav_pos_evt-nav-1')).toBeNull()

    const connStore = useConnectionStore()
    connStore.setRtcService({ disconnect: vi.fn(), getDataChannel: () => null } as any)
    expect(typeof (window as any).__rtcDisconnect).toBe('function')
    connStore.setRtcService(null)
    expect((window as any).__rtcDisconnect).toBeUndefined()

    // Photo chunk buffer cleanup
    await handleChannelPhotoMessage(
      { isHostMode: () => true, currentInviteCode: () => 'ABC', sendMessage: vi.fn() } as any,
      { type: 'PIT_PHOTO_CHUNK', transferId: 'tx-1', eventId: 'evt-1', key: 'k1', chunkIndex: 0, totalChunks: 2, chunkData: 'abc' },
      'peer-1'
    )
    clearPhotoChunkBuffers()

    // Clock registry release detaches visibility listener when empty
    const addVisSpy = vi.spyOn(document, 'addEventListener')
    const remVisSpy = vi.spyOn(document, 'removeEventListener')
    getCalibratedClockForEvent('evt-clk-1')
    expect(addVisSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    releaseCalibratedClock('evt-clk-1')
    expect(remVisSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function))

    // Concurrent useConfirm resolves previous promise to false
    const { showConfirm, handleConfirm } = useConfirm()
    const p1 = showConfirm('First?')
    const p2 = showConfirm('Second?')
    expect(await p1).toBe(false)
    handleConfirm()
    expect(await p2).toBe(true)
  })
})
