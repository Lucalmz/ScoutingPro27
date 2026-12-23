import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

const mockWebglControl = { enabled: false, setSizeCalls: 0, renderCalls: 0 }

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class MockWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace
    toneMapping = actual.NoToneMapping
    toneMappingExposure = 1
    capabilities = { isWebGL2: false, maxTextureSize: 4096 }
    domElement: HTMLCanvasElement
    constructor(opts: { canvas?: HTMLCanvasElement } = {}) {
      this.domElement = opts.canvas ?? document.createElement('canvas')
    }
    setPixelRatio() {}
    setSize() {
      mockWebglControl.setSizeCalls++
    }
    render() {
      mockWebglControl.renderCalls++
    }
    dispose() {}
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
      construct(target, args, newTarget) {
        if (mockWebglControl.enabled) {
          return new MockWebGLRenderer(args[0])
        }
        return Reflect.construct(target, args, newTarget)
      }
    }),
    PMREMGenerator: new Proxy(actual.PMREMGenerator, {
      construct(target, args, newTarget) {
        if (mockWebglControl.enabled) {
          return new MockPMREMGenerator()
        }
        return Reflect.construct(target, args, newTarget)
      }
    })
  }
})

import * as THREE from 'three'
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import RobotCadStage from '@/components/pitbox/RobotCadStage.vue'
import type { CadModelLoaderFn } from '@/utils/cad/cadModelLoader'
import PitBoxView from '@/components/pitbox/PitBoxView.vue'
import CadKinematicsPanel from '@/components/pitbox/CadKinematicsPanel.vue'
import { usePitBoxStore } from '@/stores/pitBox'
import { usePitScoutStore } from '@/stores/pitScout'
import { useRecordStore } from '@/stores/records'
import { useEventStore } from '@/stores/events'
import { useUserStore } from '@/stores/user'
import { clearCadAssetStorageForTesting } from '@/services/cadAssetStorage'
import { resetCrdtRegistryForTesting } from 'prometheus-sync/crdt'
import { resetClockRegistryForTesting } from 'prometheus-sync/clock'
import en from '@/locales/en.json'
import zh from '@/locales/zh.json'

function createMinimalThreeMfArchive(): ArrayBuffer {
  const enc = new TextEncoder()
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <basematerials id="1">
      <base name="PLA" displaycolor="#39FF14"/>
    </basematerials>
    <object id="2" name="Chassis" type="model" pid="1" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="400" y="0" z="0"/>
          <vertex x="0" y="150" z="0"/>
          <vertex x="0" y="0" z="250"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
          <triangle v1="0" v2="1" v3="3"/>
        </triangles>
      </mesh>
    </object>
    <object id="3" name="Arm" type="model" pid="1" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="50" y="0" z="0"/>
          <vertex x="0" y="50" z="50"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
        </triangles>
      </mesh>
    </object>
    <object id="4" name="RobotAssembly" type="model">
      <components>
        <component objectid="2"/>
        <component objectid="3"/>
      </components>
    </object>
  </resources>
  <build>
    <item objectid="4"/>
  </build>
</model>`

  const zipped = zipSync({
    '_rels/.rels': enc.encode(relsXml),
    '3D/3dmodel.model': enc.encode(modelXml)
  })
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength)
}

type BinaryFbxProp =
  | { type: 'S'; value: string }
  | { type: 'I'; value: number }
  | { type: 'L'; value: number }
  | { type: 'D'; value: number }
  | { type: 'd'; value: number[] }
  | { type: 'i'; value: number[] }

interface BinaryFbxNode {
  name: string
  props?: BinaryFbxProp[]
  children?: BinaryFbxNode[]
}

function encodeBinaryFbxProp(prop: BinaryFbxProp): Uint8Array {
  const enc = new TextEncoder()
  if (prop.type === 'S') {
    const strBytes = enc.encode(prop.value)
    const out = new Uint8Array(5 + strBytes.length)
    out[0] = 'S'.charCodeAt(0)
    new DataView(out.buffer).setUint32(1, strBytes.length, true)
    out.set(strBytes, 5)
    return out
  }
  if (prop.type === 'I') {
    const out = new Uint8Array(5)
    out[0] = 'I'.charCodeAt(0)
    new DataView(out.buffer).setInt32(1, prop.value, true)
    return out
  }
  if (prop.type === 'L') {
    const out = new Uint8Array(9)
    out[0] = 'L'.charCodeAt(0)
    new DataView(out.buffer).setBigInt64(1, BigInt(prop.value), true)
    return out
  }
  if (prop.type === 'D') {
    const out = new Uint8Array(9)
    out[0] = 'D'.charCodeAt(0)
    new DataView(out.buffer).setFloat64(1, prop.value, true)
    return out
  }
  if (prop.type === 'd') {
    const out = new Uint8Array(13 + prop.value.length * 8)
    const dv = new DataView(out.buffer)
    out[0] = 'd'.charCodeAt(0)
    dv.setUint32(1, prop.value.length, true)
    dv.setUint32(5, 0, true)
    dv.setUint32(9, prop.value.length * 8, true)
    prop.value.forEach((v, idx) => dv.setFloat64(13 + idx * 8, v, true))
    return out
  }
  const out = new Uint8Array(13 + prop.value.length * 4)
  const dv = new DataView(out.buffer)
  out[0] = 'i'.charCodeAt(0)
  dv.setUint32(1, prop.value.length, true)
  dv.setUint32(5, 0, true)
  dv.setUint32(9, prop.value.length * 4, true)
  prop.value.forEach((v, idx) => dv.setInt32(13 + idx * 4, v, true))
  return out
}

function encodeBinaryFbxNode(node: BinaryFbxNode, startOffset: number): Uint8Array {
  const enc = new TextEncoder()
  const nameBytes = enc.encode(node.name)
  const propChunks = (node.props ?? []).map(encodeBinaryFbxProp)
  const propLen = propChunks.reduce((sum, c) => sum + c.length, 0)
  const headerLen = 13 + nameBytes.length

  let cursor = startOffset + headerLen + propLen
  const childChunks: Uint8Array[] = []
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      const encodedChild = encodeBinaryFbxNode(child, cursor)
      childChunks.push(encodedChild)
      cursor += encodedChild.length
    }
    const nullRecord = new Uint8Array(13)
    childChunks.push(nullRecord)
    cursor += 13
  }

  const totalLen = cursor - startOffset
  const out = new Uint8Array(totalLen)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, cursor, true)
  dv.setUint32(4, propChunks.length, true)
  dv.setUint32(8, propLen, true)
  out[12] = nameBytes.length
  out.set(nameBytes, 13)

  let pOff = 13 + nameBytes.length
  for (const chunk of propChunks) {
    out.set(chunk, pOff)
    pOff += chunk.length
  }
  for (const childChunk of childChunks) {
    out.set(childChunk, pOff)
    pOff += childChunk.length
  }
  return out
}

function createMinimalBinaryFbxAssembly(): ArrayBuffer {
  const nodes: BinaryFbxNode[] = [
    {
      name: 'FBXHeaderExtension',
      children: [{ name: 'FBXVersion', props: [{ type: 'I', value: 7400 }] }]
    },
    {
      name: 'GlobalSettings',
      children: [
        { name: 'Version', props: [{ type: 'I', value: 1000 }] },
        {
          name: 'Properties70',
          children: [
            {
              name: 'P',
              props: [
                { type: 'S', value: 'UnitScaleFactor' },
                { type: 'S', value: 'double' },
                { type: 'S', value: 'Number' },
                { type: 'S', value: '' },
                { type: 'D', value: 1.0 }
              ]
            }
          ]
        }
      ]
    },
    {
      name: 'Objects',
      children: [
        {
          name: 'Geometry',
          props: [
            { type: 'L', value: 1001 },
            { type: 'S', value: 'ChassisGeo\u0000\u0001Geometry' },
            { type: 'S', value: 'Mesh' }
          ],
          children: [
            {
              name: 'Vertices',
              props: [{ type: 'd', value: [0, 0, 0, 40, 0, 0, 0, 20, 20] }]
            },
            {
              name: 'PolygonVertexIndex',
              props: [{ type: 'i', value: [0, 1, -3] }]
            }
          ]
        },
        {
          name: 'Geometry',
          props: [
            { type: 'L', value: 1002 },
            { type: 'S', value: 'ArmGeo\u0000\u0001Geometry' },
            { type: 'S', value: 'Mesh' }
          ],
          children: [
            {
              name: 'Vertices',
              props: [{ type: 'd', value: [0, 0, 0, 10, 0, 0, 0, 10, 10] }]
            },
            {
              name: 'PolygonVertexIndex',
              props: [{ type: 'i', value: [0, 1, -3] }]
            }
          ]
        },
        {
          name: 'Model',
          props: [
            { type: 'L', value: 2001 },
            { type: 'S', value: 'Chassis\u0000\u0001Model' },
            { type: 'S', value: 'Mesh' }
          ],
          children: [{ name: 'Version', props: [{ type: 'I', value: 232 }] }]
        },
        {
          name: 'Model',
          props: [
            { type: 'L', value: 2002 },
            { type: 'S', value: 'Arm\u0000\u0001Model' },
            { type: 'S', value: 'Mesh' }
          ],
          children: [{ name: 'Version', props: [{ type: 'I', value: 232 }] }]
        },
        {
          name: 'Model',
          props: [
            { type: 'L', value: 2003 },
            { type: 'S', value: 'FusionCam\u0000\u0001Model' },
            { type: 'S', value: 'Camera' }
          ],
          children: [{ name: 'Version', props: [{ type: 'I', value: 232 }] }]
        },
        {
          name: 'NodeAttribute',
          props: [
            { type: 'L', value: 4001 },
            { type: 'S', value: 'CamAttr\u0000\u0001NodeAttribute' },
            { type: 'S', value: 'Camera' }
          ],
          children: [{ name: 'TypeFlags', props: [{ type: 'S', value: 'Camera' }] }]
        }
      ]
    },
    {
      name: 'Connections',
      children: [
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 2001 }, { type: 'L', value: 0 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 1001 }, { type: 'L', value: 2001 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 2002 }, { type: 'L', value: 2001 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 1002 }, { type: 'L', value: 2002 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 2003 }, { type: 'L', value: 0 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 4001 }, { type: 'L', value: 2003 }] }
      ]
    }
  ]

  const header = new Uint8Array(27)
  const magic = new TextEncoder().encode('Kaydara FBX Binary  \u0000')
  header.set(magic, 0)
  header[21] = 0x1a
  header[22] = 0x00
  new DataView(header.buffer).setUint32(23, 7400, true)

  let offset = header.length
  const chunks: Uint8Array[] = [header]
  for (const node of nodes) {
    const chunk = encodeBinaryFbxNode(node, offset)
    chunks.push(chunk)
    offset += chunk.length
  }
  const topNull = new Uint8Array(13)
  const footer = new Uint8Array(176)
  chunks.push(topNull, footer)

  const total = chunks.reduce((s, c) => s + c.length, 0)
  const result = new Uint8Array(total)
  let writePos = 0
  for (const c of chunks) {
    result.set(c, writePos)
    writePos += c.length
  }
  return result.buffer
}

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: { en, zh }
  })
}

describe('RobotCadStage & PitBoxView UI', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext

  beforeEach(async () => {
    mockWebglControl.setSizeCalls = 0
    mockWebglControl.renderCalls = 0
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    await clearCadAssetStorageForTesting()
    // Force WebGL unavailable in happy-dom by default for deterministic fallback testing
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(null) as any
  })

  afterEach(async () => {
    mockWebglControl.enabled = false
    HTMLCanvasElement.prototype.getContext = originalGetContext
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    await clearCadAssetStorageForTesting()
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('falls back to PitScout photos & specs when WebGL is unavailable and cleans up on unmount', async () => {
    const pitScoutStore = usePitScoutStore()
    pitScoutStore.records = [
      {
        id: 'pit-27570',
        eventId: 'evt-1',
        teamNumber: 27570,
        scoutId: 'u1',
        scoutName: 'Scout',
        robotName: 'CyberBear',
        drivetrainType: 'swerve',
        weightLbs: 34,
        chassisSize: '18x18x17 in',
        ballCompatibility: 'universal',
        launcherType: 'Flywheel',
        flowerMechanism: 'Claw',
        hasColorSensor: true,
        hasDescoreMech: false,
        hasApriltagVision: true,
        odometryType: 'three_wheel',
        claimedAutoStrategy: '',
        claimedAutoScore: 20,
        claimedTeleopCycles: 5,
        claimedTeleopScore: 30,
        claimedTeleopPark: true,
        claimedFlowerNectars: 2,
        claimedFlowerBottomBonus: 1,
        claimedFlowerPollens: 2,
        claimedGardenBalls: 1,
        claimedEndgameScore: 20,
        claimedTotalScore: 70,
        photoKeys: [],
        version: 1,
        isDeleted: false
      }
    ]

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-1')
    pitBoxStore.updateOpsState({ targetTeamNumber: 27570 })

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-1', targetTeamNumber: 27570 },
      global: { plugins: [createTestI18n()] }
    })

    await nextTick()
    expect(wrapper.find('[data-testid="cad-fallback-panel"]').exists()).toBe(true)
    const fallback = wrapper.find('[data-testid="pit-scout-fallback"]')
    expect(fallback.exists()).toBe(true)
    expect(fallback.text()).toContain('CyberBear')
    expect(fallback.text()).toContain('swerve')

    expect(() => wrapper.unmount()).not.toThrow()
  })

  it('toggles Fullscreen Pit Display mode, displays <20m swap warning & battery conflict resolution in PitBoxView', async () => {
    const userStore = useUserStore()
    userStore.user = { id: 'u1', username: 'Driver', token: 'tok' }
    const eventStore = useEventStore()
    eventStore.setCurrentEvent({ id: 'evt-1', name: 'Worlds', inviteCode: 'WRLD', hostId: 'u1' })

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-1')
    pitBoxStore.updateOpsState({ targetTeamNumber: 27570 })

    const recordStore = useRecordStore()
    const now = Date.now()
    recordStore.officialMatches = [
      {
        matchNum: 7,
        tournamentLevel: 'QUALIFICATION',
        series: 0,
        startTime: new Date(now + 12 * 60_000).toISOString(),
        scores: null,
        teams: [{ teamNumber: 27570, alliance: 'Red' }]
      }
    ]

    const b1 = pitBoxStore.addBattery({ label: 'BAT-A', status: 'IN_ROBOT', voltageV: 13.1 })!
    const b2 = pitBoxStore.addBattery({ label: 'BAT-B', status: 'IN_ROBOT', voltageV: 13.5 })!
    const b3 = pitBoxStore.addBattery({ label: 'BAT-C', status: 'READY', voltageV: 13.6 })!
    pitBoxStore.updateBattery(b1.id, { statusChangedAt: now - 5000 })
    pitBoxStore.updateBattery(b2.id, { statusChangedAt: now - 1000 })

    const wrapper = mount(PitBoxView, {
      props: { eventId: 'evt-1' },
      global: { plugins: [createTestI18n()] }
    })

    await nextTick()
    expect(wrapper.find('[data-testid="next-match-countdown-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="battery-manager-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="battery-conflict-banner"]').exists()).toBe(true)

    // Resolve dual IN_ROBOT conflict
    await wrapper.find('[data-testid="battery-conflict-banner"] button').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="battery-conflict-banner"]').exists()).toBe(false)

    // Verify recommendation swaps b3 in
    await wrapper.find('[data-testid="swap-recommended-battery-btn"]').trigger('click')
    await nextTick()
    expect(pitBoxStore.activeInRobotBattery?.id).toBe(b3.id)

    // Toggle Fullscreen Pit Display mode
    await wrapper.find('[data-testid="pitbox-fullscreen-btn"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="pitbox-fullscreen-layout"]').exists()).toBe(true)

    await wrapper.find('[data-testid="pitbox-exit-fullscreen-btn"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="pitbox-fullscreen-layout"]').exists()).toBe(false)

    // Verify false-charge verdict badges & interactive 10-ohm load test in BatteryManagerPanel
    const verdictBadges = wrapper.findAll('[data-testid="battery-verdict-badge"]')
    expect(verdictBadges.length).toBeGreaterThan(0)

    await wrapper.find('[data-testid="battery-inspector-toggle"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="battery-inspector-drawer"]').exists()).toBe(true)

    await wrapper.find('[data-testid="load-ocv-input"]').setValue(13.2)
    await wrapper.find('[data-testid="load-volt-input"]').setValue(11.8)
    await wrapper.find('[data-testid="load-resistor-input"]').setValue(10)
    await wrapper.find('[data-testid="save-load-test-btn"]').trigger('click')
    await nextTick()

    expect(wrapper.find('[data-testid="battery-inspector-drawer"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('FALSE CHARGE')

    wrapper.unmount()
  })

  it('toggles Ghost X-Ray Focus when a node is selected in CadKinematicsPanel', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-1')
    pitBoxStore.sceneNodes = [
      { nodePath: 'Root', name: 'Root', depth: 0, hasMesh: true, childCount: 1, parentPath: null },
      { nodePath: 'Root/Arm[0]', name: 'Arm', depth: 1, hasMesh: true, childCount: 0, parentPath: 'Root' }
    ]

    const wrapper = mount(CadKinematicsPanel, {
      props: { pickPivotActive: false, lastPickedPivotLocal: null },
      global: { plugins: [createTestI18n()] }
    })

    const toggleBtn = wrapper.find('[data-testid="ghost-focus-toggle"]')
    expect((toggleBtn.element as HTMLButtonElement).disabled).toBe(true)

    const icons = wrapper.findAll('.node-icon').map((el) => el.text())
    expect(icons).toEqual(['view_in_ar', 'view_in_ar'])
    expect(wrapper.html()).not.toContain('deployed_code')

    // Select Arm node -> button becomes enabled and toggles ghostFocusEnabled
    const nodeBtns = wrapper.findAll('.node-select-btn')
    await nodeBtns[1]!.trigger('click')
    expect(pitBoxStore.selectedNodePath).toBe('Root/Arm[0]')
    expect((toggleBtn.element as HTMLButtonElement).disabled).toBe(false)

    await toggleBtn.trigger('click')
    expect(pitBoxStore.ghostFocusEnabled).toBe(true)
    wrapper.unmount()
  })

  it('paginates large assembly node trees (>300 nodes) with load-more and reveals selected nodes', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-large-tree')
    pitBoxStore.sceneNodes = Array.from({ length: 420 }, (_, i) => ({
      nodePath: i === 0 ? 'Root' : `Root/Part_${i}[0]`,
      name: i === 0 ? 'Root' : `Part_${i}`,
      depth: i === 0 ? 0 : 1,
      hasMesh: i > 0,
      childCount: i === 0 ? 419 : 0,
      parentPath: i === 0 ? null : 'Root'
    }))

    const wrapper = mount(CadKinematicsPanel, {
      props: { pickPivotActive: false, lastPickedPivotLocal: null },
      global: { plugins: [createTestI18n()] }
    })

    expect(wrapper.findAll('.node-tree-item')).toHaveLength(300)
    const loadMoreBtn = wrapper.find('[data-testid="cad-load-more-nodes"]')
    expect(loadMoreBtn.exists()).toBe(true)
    expect(loadMoreBtn.text()).toContain('120')

    await loadMoreBtn.trigger('click')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item')).toHaveLength(420)
    expect(wrapper.find('[data-testid="cad-load-more-nodes"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('imports a real Binary FBX assembly via file picker, auto-detects cm unit, updates boundingBoxMm, and surfaces corrupt FBX errors', async () => {
    mockWebglControl.enabled = true
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({}) as any

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-fbx-ui')

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-fbx-ui', targetTeamNumber: 27570 },
      global: { plugins: [createTestI18n()] }
    })

    const fileInput = wrapper.find('input[type="file"]')
    expect(fileInput.exists()).toBe(true)
    expect(fileInput.attributes('accept')).toContain('.fbx')

    const binFbx = createMinimalBinaryFbxAssembly()
    const validFile = new File([binFbx], 'fusion_robot.fbx', { type: 'application/octet-stream' })
    Object.defineProperty(validFile, 'arrayBuffer', {
      value: async () => binFbx.slice(0)
    })
    Object.defineProperty(fileInput.element, 'files', {
      value: [validFile],
      configurable: true
    })

    await fileInput.trigger('change')
    await vi.waitFor(() => {
      expect(pitBoxStore.localConfig.assetMeta?.format).toBe('fbx')
      expect(pitBoxStore.sceneNodes.length).toBe(3)
    }, { timeout: 2000 })
    await nextTick()

    expect(pitBoxStore.cadError).toBeNull()
    expect(wrapper.find('[data-testid="cad-error-banner"]').exists()).toBe(false)
    expect(pitBoxStore.localConfig.modelUnit).toBe('cm')
    expect(pitBoxStore.sceneNodes.map((n) => n.name)).toEqual(['Root', 'Chassis', 'Arm'])
    expect(wrapper.text()).not.toContain('Single mesh (STL/OBJ)')

    const footer = wrapper.find('.cad-footer-bar')
    expect(footer.exists()).toBe(true)
    expect(footer.text()).toContain('fusion_robot.fbx (FBX)')
    expect(footer.text()).toContain('2 tris')
    expect(footer.text()).toContain('3 nodes')
    expect(footer.text()).toContain('400 × 200 × 200 mm')

    // Switch to Explode & Units tab, then change model unit dropdown to mm
    const drawerTabs = wrapper.findAll('.drawer-tab-btn')
    expect(drawerTabs).toHaveLength(3)
    await drawerTabs[2]!.trigger('click')
    await nextTick()

    expect(wrapper.find('#cad-kinematics-panel, [data-testid="cad-kinematics-panel"]').exists()).toBe(true)
    expect(wrapper.find('select').exists()).toBe(false)
    const unitSelect = wrapper.find('button#cad-model-unit')
    expect(unitSelect.exists()).toBe(true)
    await unitSelect.trigger('click')
    await nextTick()
    const mmOption = wrapper.find('[role="listbox"] [role="option"][data-value="mm"]')
    expect(mmOption.exists()).toBe(true)
    await mmOption.trigger('click')
    await flushPromises()
    await nextTick()
    expect(footer.text()).toContain('40 × 20 × 20 mm')

    // Corrupt .fbx triggers real FBXLoader parse error and renders error banner
    const corruptBuf = new TextEncoder().encode('not-a-valid-fbx-payload').buffer
    const corruptFile = new File([corruptBuf], 'broken.fbx', { type: 'application/octet-stream' })
    Object.defineProperty(corruptFile, 'arrayBuffer', {
      value: async () => corruptBuf.slice(0)
    })
    Object.defineProperty(fileInput.element, 'files', {
      value: [corruptFile],
      configurable: true
    })

    await fileInput.trigger('change')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="cad-error-banner"]').exists()).toBe(true)
    }, { timeout: 2000 })

    const errBanner = wrapper.find('[data-testid="cad-error-banner"]')
    expect(errBanner.text()).toContain('FBXLoader')

    wrapper.unmount()
  })

  it('imports a real zipped 3MF assembly via file picker, converts Z-Up to Y-Up, detects mm unit, and honors DIP cadLoader prop', async () => {
    mockWebglControl.enabled = true
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({}) as any

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-3mf-ui')

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-3mf-ui', targetTeamNumber: 27570 },
      global: { plugins: [createTestI18n()] }
    })

    const fileInput = wrapper.find('input[type="file"]')
    expect(fileInput.attributes('accept')).toContain('.3mf')

    const threeMfBuf = createMinimalThreeMfArchive()
    const validFile = new File([threeMfBuf], 'bambu_bot.3mf', { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' })
    Object.defineProperty(validFile, 'arrayBuffer', {
      value: async () => threeMfBuf.slice(0)
    })
    Object.defineProperty(fileInput.element, 'files', {
      value: [validFile],
      configurable: true
    })

    await fileInput.trigger('change')
    await vi.waitFor(() => {
      expect(pitBoxStore.localConfig.assetMeta?.format).toBe('3mf')
      expect(pitBoxStore.sceneNodes.length).toBe(4)
    }, { timeout: 2000 })
    await nextTick()

    expect(pitBoxStore.cadError).toBeNull()
    expect(pitBoxStore.localConfig.modelUnit).toBe('mm')
    expect(pitBoxStore.sceneNodes.map((n) => n.name)).toEqual([
      'Root',
      'RobotAssembly',
      'Chassis',
      'Arm'
    ])
    expect(wrapper.text()).not.toContain('Single mesh (STL/OBJ)')

    // Z=250 in 3MF Z-Up becomes Y=250 height (middle dimension) in Y-Up world space
    const footer = wrapper.find('.cad-footer-bar')
    expect(footer.text()).toContain('bambu_bot.3mf (3MF)')
    expect(footer.text()).toContain('3 tris')
    expect(footer.text()).toContain('4 nodes')
    expect(footer.text()).toContain('400 × 250 × 150 mm')

    // Corrupt .3mf triggers real ThreeMFLoader error banner
    const corruptBuf = new TextEncoder().encode('not-a-zip-3mf').buffer
    const corruptFile = new File([corruptBuf], 'broken.3mf', { type: 'application/octet-stream' })
    Object.defineProperty(corruptFile, 'arrayBuffer', {
      value: async () => corruptBuf.slice(0)
    })
    Object.defineProperty(fileInput.element, 'files', {
      value: [corruptFile],
      configurable: true
    })
    await fileInput.trigger('change')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="cad-error-banner"]').exists()).toBe(true)
    }, { timeout: 2000 })

    wrapper.unmount()

    // Verify DIP: RobotCadStage accepts an injected CadModelLoaderFn without touching concrete loaders
    const injectedSpy = vi.fn<CadModelLoaderFn>(async () => {
      const root = new THREE.Group()
      root.name = 'InjectedRoot'
      const box = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 4))
      box.name = 'InjectedPart'
      root.add(box)
      return { root, singleMesh: false, detectedUnit: 'in' }
    })

    await pitBoxStore.loadEventState('evt-dip-ui')
    const dipWrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-dip-ui', cadLoader: injectedSpy },
      global: { plugins: [createTestI18n()] }
    })
    await pitBoxStore.importCadFile('injected.3mf', threeMfBuf)
    await vi.waitFor(() => {
      expect(injectedSpy).toHaveBeenCalledWith(
        '3mf',
        expect.objectContaining({ fileName: 'injected.3mf' })
      )
      expect(pitBoxStore.sceneNodes.map((n) => n.name)).toEqual(['InjectedRoot', 'InjectedPart'])
    }, { timeout: 2000 })
    expect(pitBoxStore.localConfig.modelUnit).toBe('in')
    dipWrapper.unmount()
  })

  it('displays loading overlay with progress & phase updates and supports cancellation via AbortSignal', async () => {
    mockWebglControl.enabled = true
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({}) as any

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-loading-ui')

    let capturedSignal: AbortSignal | undefined
    let triggerResolve: ((val: any) => void) | null = null
    const deferredLoader: CadModelLoaderFn = (_fmt, ctx) => {
      capturedSignal = ctx.signal
      ctx.onProgress?.({ phase: 'parsing', percent: 42, detail: '420 / 1,000 tris' })
      return new Promise((resolve, reject) => {
        triggerResolve = resolve
        ctx.signal?.addEventListener('abort', () => {
          const err = new Error('CAD load cancelled')
          err.name = 'AbortError'
          reject(err)
        })
      })
    }

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-loading-ui', cadLoader: deferredLoader },
      global: { plugins: [createTestI18n()] }
    })

    const threeMfBuf = createMinimalThreeMfArchive()
    void pitBoxStore.importCadFile('slow_robot.3mf', threeMfBuf)

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="cad-loading-overlay"]').exists()).toBe(true)
    }, { timeout: 2000 })

    expect(wrapper.find('[data-testid="cad-loading-phase"]').text()).toContain('Streaming geometry')
    const progressEl = wrapper.find('[data-testid="cad-loading-progress"]').element as HTMLProgressElement
    expect(progressEl.value).toBe(42)
    expect(wrapper.find('[data-testid="cad-loading-overlay"]').text()).toContain('420 / 1,000 tris')

    // Clicking Cancel aborts the loader signal and hides the overlay without an error banner
    await wrapper.find('[data-testid="cad-cancel-load-btn"]').trigger('click')
    await flushPromises()
    await nextTick()

    expect(capturedSignal?.aborted).toBe(true)
    expect(wrapper.find('[data-testid="cad-loading-overlay"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="cad-error-banner"]').exists()).toBe(false)
    expect(triggerResolve).not.toBeNull()
    wrapper.unmount()
  })

  it('folds assembly tree below depth 1, supports expand/collapse, search ancestor expansion, and subtree selection', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-tree-fold')
    pitBoxStore.sceneNodes = [
      { nodePath: 'Root', name: 'Root', depth: 0, hasMesh: true, childCount: 2, parentPath: null },
      { nodePath: 'Root/Chassis[0]', name: 'Chassis', depth: 1, hasMesh: true, childCount: 2, parentPath: 'Root' },
      { nodePath: 'Root/Chassis[0]/LeftPod[0]', name: 'LeftPod', depth: 2, hasMesh: true, childCount: 0, parentPath: 'Root/Chassis[0]' },
      { nodePath: 'Root/Chassis[0]/RightPod[0]', name: 'RightPod', depth: 2, hasMesh: true, childCount: 1, parentPath: 'Root/Chassis[0]' },
      { nodePath: 'Root/Chassis[0]/RightPod[0]/Encoder[0]', name: 'Encoder', depth: 3, hasMesh: true, childCount: 0, parentPath: 'Root/Chassis[0]/RightPod[0]' },
      { nodePath: 'Root/Arm[0]', name: 'Arm', depth: 1, hasMesh: true, childCount: 1, parentPath: 'Root' },
      { nodePath: 'Root/Arm[0]/Claw[0]', name: 'Claw', depth: 2, hasMesh: true, childCount: 0, parentPath: 'Root/Arm[0]' }
    ]

    const wrapper = mount(CadKinematicsPanel, {
      props: { pickPivotActive: false, lastPickedPivotLocal: null },
      global: { plugins: [createTestI18n()] }
    })

    // Positive check: tree container and depth <= 1 modules are mounted by default
    const treeList = wrapper.find('.node-tree-list')
    expect(treeList.exists()).toBe(true)
    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual([
      'Root',
      'Chassis',
      'Arm'
    ])
    // Negative check after positive anchor: depth >= 2 children are folded initially
    expect(treeList.text()).not.toContain('LeftPod')
    expect(treeList.text()).not.toContain('Claw')

    // Toggles for Root (expanded), Chassis (collapsed), Arm (collapsed)
    const toggles = wrapper.findAll('[data-testid="tree-toggle-btn"]')
    expect(toggles).toHaveLength(3)
    expect(toggles[0]!.attributes('aria-expanded')).toBe('true')
    expect(toggles[1]!.attributes('aria-expanded')).toBe('false')
    expect(toggles[2]!.attributes('aria-expanded')).toBe('false')

    // Expand Chassis -> reveals LeftPod & RightPod (Encoder still collapsed at depth 3)
    await toggles[1]!.trigger('click')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual([
      'Root',
      'Chassis',
      'LeftPod',
      'RightPod',
      'Arm'
    ])
    expect(wrapper.find('.node-tree-list').text()).not.toContain('Encoder')

    // Click parent module Chassis -> selects Chassis and auto-highlights all visible children in subtree
    const chassisSelectBtn = wrapper.findAll('.node-select-btn')[1]!
    await chassisSelectBtn.trigger('click')
    await nextTick()
    expect(pitBoxStore.selectedNodePath).toBe('Root/Chassis[0]')
    expect(wrapper.find('[data-testid="selected-subtree-badge"]').text()).toContain('+3')

    const items = wrapper.findAll('.node-tree-item')
    expect(items[1]!.classes()).toContain('selected')
    expect(items[2]!.classes()).toContain('in-selected-subtree')
    expect(items[3]!.classes()).toContain('in-selected-subtree')
    expect(items[4]!.classes()).not.toContain('in-selected-subtree')

    // Hiding parent Chassis marks visible children as inheritedHidden
    await items[1]!.find('.node-vis-btn').trigger('click')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item')[2]!.classes()).toContain('inheritedHidden')

    // Search for deeply nested Encoder -> auto-expands Root -> Chassis -> RightPod -> Encoder
    const searchInput = wrapper.find('input[type="search"]')
    await searchInput.setValue('Encoder')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual([
      'Root',
      'Chassis',
      'RightPod',
      'Encoder'
    ])

    // Clearing search restores manual fold state; Expand All / Collapse All buttons work
    await searchInput.setValue('')
    await nextTick()
    await wrapper.find('[data-testid="cad-tree-expand-all"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item')).toHaveLength(7)

    await wrapper.find('[data-testid="cad-tree-collapse-all"]').trigger('click')
    await nextTick()
    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual(['Root'])

    // Programmatic selection (simulating 3D viewport click on Claw) auto-expands its ancestors
    pitBoxStore.selectedNodePath = 'Root/Arm[0]/Claw[0]'
    await nextTick()
    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual([
      'Root',
      'Chassis',
      'Arm',
      'Claw'
    ])

    wrapper.unmount()
  })

  it('auto-expands a single wrapper assembly so top-level modules are immediately visible', async () => {
    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-single-wrapper')
    pitBoxStore.sceneNodes = [
      { nodePath: 'Root', name: 'Root', depth: 0, hasMesh: true, childCount: 1, parentPath: null },
      { nodePath: 'Root/RobotAssembly[0]', name: 'RobotAssembly', depth: 1, hasMesh: true, childCount: 2, parentPath: 'Root' },
      { nodePath: 'Root/RobotAssembly[0]/Chassis[0]', name: 'Chassis', depth: 2, hasMesh: true, childCount: 1, parentPath: 'Root/RobotAssembly[0]' },
      { nodePath: 'Root/RobotAssembly[0]/Chassis[0]/Wheel[0]', name: 'Wheel', depth: 3, hasMesh: true, childCount: 0, parentPath: 'Root/RobotAssembly[0]/Chassis[0]' },
      { nodePath: 'Root/RobotAssembly[0]/Intake[0]', name: 'Intake', depth: 2, hasMesh: true, childCount: 0, parentPath: 'Root/RobotAssembly[0]' }
    ]

    const wrapper = mount(CadKinematicsPanel, {
      props: { pickPivotActive: false, lastPickedPivotLocal: null },
      global: { plugins: [createTestI18n()] }
    })

    expect(wrapper.findAll('.node-tree-item').map((el) => el.find('.node-name').text())).toEqual([
      'Root',
      'RobotAssembly',
      'Chassis',
      'Intake'
    ])
    expect(wrapper.find('.node-tree-list').text()).not.toContain('Wheel')
    wrapper.unmount()
  })

  it('schedules at most one RAF callback per frame during AutoRotate and avoids setSize rebuilds on orbit drag', async () => {
    mockWebglControl.enabled = true
    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({}) as any

    const pendingRafs = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = nextRafId++
      pendingRafs.set(id, cb)
      return id
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      pendingRafs.delete(id)
    })

    const pitBoxStore = usePitBoxStore()
    await pitBoxStore.loadEventState('evt-raf-guard')

    const largeModelLoader: CadModelLoaderFn = async () => {
      const root = new THREE.Group()
      root.name = 'Root'
      const pos = new Float32Array(9)
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      const mesh = new THREE.Mesh(geom, new THREE.MeshStandardMaterial())
      mesh.name = 'Frame'
      root.add(mesh)
      return { root, singleMesh: false, detectedUnit: 'm' }
    }

    const wrapper = mount(RobotCadStage, {
      props: { eventId: 'evt-raf-guard', cadLoader: largeModelLoader },
      global: { plugins: [createTestI18n()] }
    })

    await pitBoxStore.importCadFile('robot.glb', new ArrayBuffer(16))
    await vi.waitFor(() => {
      expect(pitBoxStore.sceneNodes.length).toBe(2)
    }, { timeout: 2000 })
    await nextTick()

    const setSizeAfterLoad = mockWebglControl.setSizeCalls

    // Enable AutoRotate via toolbar button and step 12 animation frames
    const autoRotateBtn = wrapper.findAll('.cad-tool-btn').find((b) => b.text().includes('Auto-Rotate'))
    expect(autoRotateBtn).toBeDefined()
    await autoRotateBtn!.trigger('click')
    expect(pendingRafs.size).toBeLessThanOrEqual(1)

    for (let frame = 1; frame <= 12; frame++) {
      const entries = Array.from(pendingRafs.entries())
      expect(entries.length).toBe(1)
      pendingRafs.clear()
      entries[0]![1](frame * 16.67)
      expect(pendingRafs.size).toBe(1)
    }

    // Orbit pointer drag must not rebuild renderer size
    const canvas = wrapper.find('canvas')
    expect(canvas.exists()).toBe(true)
    const canvasEl = canvas.element as HTMLCanvasElement & {
      setPointerCapture?: (id: number) => void
      releasePointerCapture?: (id: number) => void
    }
    canvasEl.setPointerCapture = () => {}
    canvasEl.releasePointerCapture = () => {}
    await canvas.trigger('pointerdown', { clientX: 100, clientY: 100, pointerId: 1 })
    await canvas.trigger('pointermove', { clientX: 160, clientY: 120, pointerId: 1 })
    await canvas.trigger('pointerup', { clientX: 160, clientY: 120, pointerId: 1 })
    expect(mockWebglControl.setSizeCalls).toBe(setSizeAfterLoad)

    wrapper.unmount()
  })
})
