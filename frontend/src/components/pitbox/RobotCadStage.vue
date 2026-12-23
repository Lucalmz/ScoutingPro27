<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { useI18n } from 'vue-i18n'
import { motion } from 'motion-v'
import MotionPresence from '@/components/common/MotionPresence.vue'
import { DRAWER_RIGHT } from '@/utils/motion'
import { detectCadFormatFromName, usePitBoxStore } from '@/stores/pitBox'
import { usePitScoutStore } from '@/stores/pitScout'
import { useToastStore } from '@/stores/toast'
import { getPhotoUrl } from '@/services/photoStorage'
import { MAX_RECOMMENDED_TRIANGLES } from '@/utils/cad/cadWorkerRunner'
import {
  isCadLoadAbortError,
  loadCadModelAsset,
  yieldToMain,
  type CadLoadPhase,
  type CadModelLoaderFn
} from '@/utils/cad/cadModelLoader'
import {
  applyGhostIsolation,
  applyKinematicsAndExplode,
  buildNodePathIndex,
  captureRestPoses,
  easeInOutCubic,
  getUnitToMmFactor,
  interpolateJointValues,
  resolveAxisVector,
  type KinematicsNodeLike,
  type MeshLike,
  type NodeRestPose
} from '@/utils/cad/cadKinematics'
import {
  CAD_AUTO_ROTATE_SPEED,
  CAD_BASE_DAMPING_FACTOR,
  CAD_PAN_SPEED,
  CAD_ROTATE_SPEED,
  CAD_ZOOM_SPEED,
  buildCadBatchProxy,
  clampFrameDeltaSec,
  computeFrameDampingFactor,
  computeStaticPixelRatio,
  type CadBatchProxy
} from '@/utils/cad/cadSceneOptimizer'
import { CAD_FILE_ACCEPT_ATTR, type CadModelUnit, type CadPosePreset } from '@/types/pitBox'
import CadKinematicsPanel from './CadKinematicsPanel.vue'

const props = defineProps<{
  eventId: string
  fullscreenMode?: boolean
  targetTeamNumber?: number | null
  cadLoader?: CadModelLoaderFn
}>()

const { t } = useI18n()
const pitBoxStore = usePitBoxStore()
const pitScoutStore = usePitScoutStore()
const toastStore = useToastStore()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const webglAvailable = ref(true)
const webglContextLost = ref(false)
const autoRotate = ref(false)
const touchInteractEnabled = ref(true)
const showDrawer = ref(true)
const isSingleMeshNotice = ref(false)
const highTriangleWarning = ref(false)
const pickPivotActive = ref(false)
const lastPickedPivotLocal = ref<[number, number, number] | null>(null)
const fallbackPhotoUrls = ref<string[]>([])

const stageLoading = reactive<{
  active: boolean
  fileName: string
  byteSize: number
  phase: CadLoadPhase
  percent: number | null
  detail: string
  elapsedMs: number
}>({
  active: false,
  fileName: '',
  byteSize: 0,
  phase: 'reading',
  percent: null,
  detail: '',
  elapsedMs: 0
})

const isStageBusy = computed(() => stageLoading.active || pitBoxStore.cadLoading)
const loadingPhaseText = computed(() => {
  switch (stageLoading.phase) {
    case 'reading':
      return t('pitbox.cad_loading_reading')
    case 'storing':
      return t('pitbox.cad_loading_storing')
    case 'decompressing':
      return t('pitbox.cad_loading_decompressing')
    case 'parsing':
      return t('pitbox.cad_loading_parsing')
    case 'building':
      return t('pitbox.cad_loading_building')
    case 'finalizing':
    default:
      return t('pitbox.cad_loading_finalizing')
  }
})
const formattedFileSize = computed(() => {
  const bytes = stageLoading.byteSize
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
})
const formattedElapsed = computed(() => `${(stageLoading.elapsedMs / 1000).toFixed(1)}s`)

const activePitRecord = computed(() => {
  const num = props.targetTeamNumber ?? pitBoxStore.effectiveTargetTeamNumber
  if (!num) return null
  return pitScoutStore.records.find((r) => !r.isDeleted && r.teamNumber === num) || null
})

// Three.js mutable runtime handles (kept non-reactive for 60fps safety & clean disposal)
let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let pmremGenerator: THREE.PMREMGenerator | null = null
let envRenderTarget: THREE.WebGLRenderTarget | null = null
let modelRoot: THREE.Object3D | null = null
let gridHelper: THREE.GridHelper | null = null
let ghostMaterial: THREE.MeshStandardMaterial | null = null
let originalMaterials = new WeakMap<object, unknown>()
let pathToNode = new Map<string, KinematicsNodeLike>()
let nodeToPath = new WeakMap<KinematicsNodeLike, string>()
let restPoses = new Map<string, NodeRestPose>()
let axisHelperObj: THREE.Object3D | null = null
let selectionBoxHelper: THREE.Box3Helper | null = null
let batchProxy: CadBatchProxy | null = null
let modelRadius = 1
let modelCenter = new THREE.Vector3(0, 0.3, 0)
let lastRawModelSize: [number, number, number] | null = null
let currentTriangleCount = 0
let currentMeshCount = 0
let pointerDownAnchor: { x: number; y: number; time: number } | null = null
let rafId: number | null = null
let isInRenderTick = false
let lastRenderTickMs: number | null = null
let needsRender = false
let hasAppliedNonRestTransforms = false
let wasGhostFocusActive = false
let resizeObserver: ResizeObserver | null = null
let sceneLoadSeq = 0
let pendingSuccessFileName: string | null = null
let activeLoadAbortController: AbortController | null = null
let loadElapsedTimer: ReturnType<typeof setInterval> | null = null
let loadStartMs = 0

let animPresetState: {
  from: Record<string, number>
  to: Record<string, number>
  startMs: number
  durationMs: number
} | null = null

let cameraAnimState: {
  fromPos: THREE.Vector3
  toPos: THREE.Vector3
  fromTarget: THREE.Vector3
  toTarget: THREE.Vector3
  startMs: number
  durationMs: number
} | null = null

let carouselTimer: ReturnType<typeof setInterval> | null = null
let carouselIndex = 0

function beginStageLoad(fileName: string, byteSize: number, phase: CadLoadPhase, preserveTimer = false) {
  if (!preserveTimer || !stageLoading.active) {
    loadStartMs = performance.now()
    stageLoading.elapsedMs = 0
    if (loadElapsedTimer) {
      clearInterval(loadElapsedTimer)
    }
    loadElapsedTimer = setInterval(() => {
      if (stageLoading.active) {
        stageLoading.elapsedMs = Math.max(0, performance.now() - loadStartMs)
      }
    }, 100)
  }
  stageLoading.active = true
  stageLoading.fileName = fileName
  stageLoading.byteSize = byteSize
  stageLoading.phase = phase
  stageLoading.percent = phase === 'reading' ? 0 : null
  stageLoading.detail = ''
}

function endStageLoad() {
  stageLoading.active = false
  stageLoading.percent = null
  stageLoading.detail = ''
  if (loadElapsedTimer) {
    clearInterval(loadElapsedTimer)
    loadElapsedTimer = null
  }
}

function cancelCadLoad() {
  sceneLoadSeq++
  pendingSuccessFileName = null
  if (activeLoadAbortController) {
    activeLoadAbortController.abort()
    activeLoadAbortController = null
  }
  endStageLoad()
  toastStore.showToast(t('pitbox.cad_loading_cancelled'), 'info')
}

async function readFileWithProgress(
  file: File,
  signal: AbortSignal,
  onProgress: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  if (file.size <= 2 * 1024 * 1024 || typeof file.stream !== 'function') {
    return file.arrayBuffer()
  }
  const reader = file.stream().getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {})
        const err = new Error('CAD load cancelled')
        err.name = 'AbortError'
        throw err
      }
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        received += value.byteLength
        onProgress(received, file.size)
      }
    }
  } finally {
    reader.releaseLock()
  }

  const out = new Uint8Array(received)
  let offset = 0
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!
    out.set(c, offset)
    offset += c.byteLength
  }
  return out.buffer
}

function detectWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const testCanvas = document.createElement('canvas')
    const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl')
    if (!gl) return false
    ;(gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

function computeSafePixelRatio(width: number, height: number): number {
  return computeStaticPixelRatio(
    width,
    height,
    currentTriangleCount,
    currentMeshCount,
    window.devicePixelRatio || 1,
    renderer?.capabilities?.maxTextureSize || 4096
  )
}

function syncRendererSize() {
  if (!renderer || !camera || !containerRef.value) return
  const w = Math.max(200, containerRef.value.clientWidth || 640)
  const h = Math.max(200, containerRef.value.clientHeight || 420)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(computeSafePixelRatio(w, h))
  renderer.setSize(w, h, false)
  requestRender()
}

function requestRender() {
  needsRender = true
  // Guard against synchronous re-entrant scheduling (e.g. OrbitControls 'change' inside renderTick)
  if (isInRenderTick || rafId !== null || !renderer) return
  rafId = requestAnimationFrame(renderTick)
}

function renderTick(nowMs: number) {
  rafId = null
  if (!renderer || !scene || !camera) {
    lastRenderTickMs = null
    return
  }

  const dt = lastRenderTickMs === null ? 1 / 60 : clampFrameDeltaSec(nowMs - lastRenderTickMs)
  lastRenderTickMs = nowMs

  let continueLoop = false
  isInRenderTick = true
  try {
    if (animPresetState) {
      const elapsed = Math.max(0, nowMs - animPresetState.startMs)
      const rawT = animPresetState.durationMs > 0 ? Math.min(1, elapsed / animPresetState.durationMs) : 1
      const interpolated = interpolateJointValues(
        animPresetState.from,
        animPresetState.to,
        rawT,
        pitBoxStore.localConfig.joints
      )
      pitBoxStore.jointValues = interpolated
      if (rawT >= 1) {
        animPresetState = null
      } else {
        continueLoop = true
      }
      needsRender = true
    }

    if (cameraAnimState && controls) {
      const elapsed = Math.max(0, nowMs - cameraAnimState.startMs)
      const rawT = cameraAnimState.durationMs > 0 ? Math.min(1, elapsed / cameraAnimState.durationMs) : 1
      const eased = easeInOutCubic(rawT)
      camera.position.lerpVectors(cameraAnimState.fromPos, cameraAnimState.toPos, eased)
      controls.target.lerpVectors(cameraAnimState.fromTarget, cameraAnimState.toTarget, eased)
      if (rawT >= 1) {
        cameraAnimState = null
      } else {
        continueLoop = true
      }
      needsRender = true
    }

    if (controls) {
      controls.autoRotate = Boolean(autoRotate.value || props.fullscreenMode)
      controls.dampingFactor = computeFrameDampingFactor(dt, CAD_BASE_DAMPING_FACTOR)
      const changed = controls.update(dt)
      if (changed || controls.autoRotate) {
        continueLoop = true
        needsRender = true
      }
    }

    if (needsRender) {
      renderer.render(scene, camera)
      needsRender = false
    }
  } finally {
    isInRenderTick = false
  }

  if (continueLoop || needsRender) {
    if (rafId === null) {
      rafId = requestAnimationFrame(renderTick)
    }
  } else {
    lastRenderTickMs = null
  }
}

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'bumpMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'displacementMap',
  'specularMap',
  'envMap',
  'lightMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'transmissionMap',
  'thicknessMap',
  'specularIntensityMap',
  'specularColorMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'anisotropyMap'
] as const

function disposeMaterialAndTextures(mat: THREE.Material, disposedTextures: Set<THREE.Texture>) {
  const matRecord = mat as unknown as Record<string, unknown>
  for (const slot of TEXTURE_SLOTS) {
    const tex = matRecord[slot] as THREE.Texture | undefined
    if (tex && tex.isTexture && !disposedTextures.has(tex)) {
      disposedTextures.add(tex)
      const imgSrc = (tex.image as { src?: unknown } | undefined)?.src
      if (typeof imgSrc === 'string' && imgSrc.startsWith('blob:') && typeof URL?.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(imgSrc)
        } catch {
          // ignore revoke errors
        }
      }
      tex.dispose()
    }
  }
  mat.dispose()
}

function disposeObject3D(root: THREE.Object3D, skipMaterials?: Set<THREE.Material>) {
  const disposedGeometries = new Set<THREE.BufferGeometry>()
  const disposedMaterials = new Set<THREE.Material>()
  const disposedTextures = new Set<THREE.Texture>()
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (mesh.geometry && !disposedGeometries.has(mesh.geometry)) {
      disposedGeometries.add(mesh.geometry)
      mesh.geometry.dispose()
    }
    const mat = mesh.material
    if (Array.isArray(mat)) {
      mat.forEach((m) => {
        if (m && !skipMaterials?.has(m) && !disposedMaterials.has(m)) {
          disposedMaterials.add(m)
          disposeMaterialAndTextures(m, disposedTextures)
        }
      })
    } else if (mat && !skipMaterials?.has(mat) && !disposedMaterials.has(mat)) {
      disposedMaterials.add(mat)
      disposeMaterialAndTextures(mat, disposedTextures)
    }
  })
}

function disposeHelperObject(obj: THREE.Object3D | null) {
  if (!obj) return
  if (scene) {
    scene.remove(obj)
  }
  disposeObject3D(obj)
}

function clearCurrentModel() {
  disposeHelperObject(axisHelperObj)
  axisHelperObj = null
  disposeHelperObject(selectionBoxHelper)
  selectionBoxHelper = null
  if (batchProxy && scene) {
    scene.remove(batchProxy.group)
    batchProxy.dispose()
    batchProxy = null
  }
  if (modelRoot && scene) {
    if (wasGhostFocusActive && ghostMaterial) {
      applyGhostIsolation(
        modelRoot as unknown as MeshLike,
        null,
        pathToNode as Map<string, MeshLike>,
        false,
        originalMaterials,
        ghostMaterial
      )
    }
    scene.remove(modelRoot)
    const skip = ghostMaterial ? new Set<THREE.Material>([ghostMaterial]) : undefined
    disposeObject3D(modelRoot, skip)
    modelRoot = null
  }
  lastRawModelSize = null
  currentTriangleCount = 0
  currentMeshCount = 0
  hasAppliedNonRestTransforms = false
  wasGhostFocusActive = false
  cameraAnimState = null
  if (gridHelper) {
    gridHelper.scale.setScalar(1)
    gridHelper.position.y = -0.002
    gridHelper.updateMatrixWorld(true)
  }
  if (camera) {
    camera.near = 0.01
    camera.far = 500
    camera.updateProjectionMatrix()
  }
  if (controls) {
    controls.minDistance = 0
    controls.maxDistance = Infinity
  }
  originalMaterials = new WeakMap<object, unknown>()
  pathToNode = new Map<string, KinematicsNodeLike>()
  nodeToPath = new WeakMap<KinematicsNodeLike, string>()
  restPoses = new Map<string, NodeRestPose>()
}

function handleWebGLContextLost(e: Event) {
  e.preventDefault()
  webglContextLost.value = true
}

function handleWebGLContextRestored() {
  webglContextLost.value = false
  syncRendererSize()
  requestRender()
}

function initWebGLStage() {
  const canvas = canvasRef.value
  const container = containerRef.value
  if (!canvas || !container) return

  if (!detectWebGLSupport()) {
    webglAvailable.value = false
    return
  }

  try {
    canvas.addEventListener('webglcontextlost', handleWebGLContextLost)
    canvas.addEventListener('webglcontextrestored', handleWebGLContextRestored)

    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false })
    const width = Math.max(240, container.clientWidth || 640)
    const height = Math.max(240, container.clientHeight || 420)
    renderer.setPixelRatio(computeSafePixelRatio(width, height))
    renderer.setSize(width, height, false)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1

    scene = new THREE.Scene()
    // Freeze static world matrices so renderer.render() skips full hierarchy traversal every orbit frame
    scene.matrixWorldAutoUpdate = false
    camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 500)
    camera.position.set(1.5, 1.1, 1.5)

    pmremGenerator = new THREE.PMREMGenerator(renderer)
    const envScene = new RoomEnvironment()
    envRenderTarget = pmremGenerator.fromScene(envScene, 0.04)
    scene.environment = envRenderTarget.texture
    envScene.dispose()

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35)
    keyLight.position.set(4, 7, 5)
    scene.add(keyLight)

    const fillLight = new THREE.AmbientLight(0xdbeafe, 0.45)
    scene.add(fillLight)

    const grid = new THREE.GridHelper(4, 16, 0x39ff14, 0x232a30)
    grid.position.y = -0.002
    scene.add(grid)
    gridHelper = grid
    scene.updateMatrixWorld(true)

    controls = new OrbitControls(camera, canvas)
    controls.enableDamping = true
    controls.dampingFactor = CAD_BASE_DAMPING_FACTOR
    controls.autoRotateSpeed = CAD_AUTO_ROTATE_SPEED
    controls.rotateSpeed = CAD_ROTATE_SPEED
    controls.zoomSpeed = CAD_ZOOM_SPEED
    controls.panSpeed = CAD_PAN_SPEED
    controls.addEventListener('change', requestRender)
    controls.addEventListener('start', () => {
      cameraAnimState = null
    })

    ghostMaterial = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      roughness: 0.5,
      metalness: 0.1
    })

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncRendererSize()
      })
      resizeObserver.observe(container)
    }

    webglAvailable.value = true
    requestRender()
  } catch {
    webglAvailable.value = false
  }
}

function fitCameraToModel(view: 'iso' | 'front' | 'side' | 'top' = 'iso', options?: { animate?: boolean }) {
  if (!camera || !controls) return
  const dist = Math.max(0.8, modelRadius * 2.4)
  const targetPos = new THREE.Vector3()
  if (view === 'front') {
    targetPos.set(modelCenter.x, modelCenter.y, modelCenter.z + dist)
  } else if (view === 'side') {
    targetPos.set(modelCenter.x + dist, modelCenter.y, modelCenter.z)
  } else if (view === 'top') {
    targetPos.set(modelCenter.x, modelCenter.y + dist, modelCenter.z + 0.001)
  } else {
    targetPos.set(modelCenter.x + dist * 0.72, modelCenter.y + dist * 0.56, modelCenter.z + dist * 0.72)
  }

  if (options?.animate) {
    cameraAnimState = {
      fromPos: camera.position.clone(),
      toPos: targetPos,
      fromTarget: controls.target.clone(),
      toTarget: modelCenter.clone(),
      startMs: performance.now(),
      durationMs: 320
    }
    requestRender()
    return
  }

  cameraAnimState = null
  camera.position.copy(targetPos)
  controls.target.copy(modelCenter)
  controls.update(1 / 60)
  requestRender()
}

function countSceneStats(root: THREE.Object3D): { triangles: number; meshes: number } {
  let triangles = 0
  let meshes = 0
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    meshes++
    const geo = mesh.geometry
    if (geo.index) {
      triangles += Math.floor(geo.index.count / 3)
    } else if (geo.attributes.position) {
      triangles += Math.floor(geo.attributes.position.count / 3)
    }
  })
  return { triangles, meshes }
}

function finalizeLoadedObject(root: THREE.Object3D, singleMesh: boolean, detectedUnit: CadModelUnit | null = null) {
  if (!scene) return
  clearCurrentModel()
  modelRoot = root

  // Normalize bottom Y to rest on y = 0 floor
  const box = new THREE.Box3().setFromObject(root)
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  if (Number.isFinite(box.min.y)) {
    root.position.y -= box.min.y
    root.position.x -= center.x
    root.position.z -= center.z
  }

  scene.add(root)
  root.updateMatrixWorld(true)

  const postBox = new THREE.Box3().setFromObject(root)
  const sphere = new THREE.Sphere()
  postBox.getBoundingSphere(sphere)
  modelRadius = Math.max(0.25, sphere.radius)
  modelCenter.copy(sphere.center)

  if (camera) {
    camera.near = Math.max(0.01, modelRadius * 0.005)
    camera.far = Math.max(500, modelRadius * 20)
    camera.updateProjectionMatrix()
  }
  if (controls) {
    controls.minDistance = Math.max(0.05, modelRadius * 0.15)
    controls.maxDistance = Math.max(25, modelRadius * 12)
  }
  if (gridHelper) {
    const gridScale = Math.max(1, modelRadius * 1.4)
    gridHelper.scale.setScalar(gridScale)
    gridHelper.position.y = -0.002 * gridScale
    gridHelper.updateMatrixWorld(true)
  }

  const index = buildNodePathIndex(root as unknown as KinematicsNodeLike)
  pathToNode = index.pathToNode
  nodeToPath = index.nodeToPath
  restPoses = captureRestPoses(root as unknown as KinematicsNodeLike, pathToNode)

  const stats = countSceneStats(root)
  const triangleCount = stats.triangles
  currentTriangleCount = triangleCount
  currentMeshCount = stats.meshes
  isSingleMeshNotice.value = singleMesh
  highTriangleWarning.value = triangleCount > MAX_RECOMMENDED_TRIANGLES

  if (renderer?.capabilities?.isWebGL2 === true) {
    batchProxy = buildCadBatchProxy(root, nodeToPath)
    if (batchProxy) {
      scene.add(batchProxy.group)
      batchProxy.group.updateMatrixWorld(true)
    }
  }

  pitBoxStore.applyDetectedModelUnitIfPending(detectedUnit)

  const rawSize: [number, number, number] = [
    Number.isFinite(size.x) ? size.x : 0,
    Number.isFinite(size.y) ? size.y : 0,
    Number.isFinite(size.z) ? size.z : 0
  ]
  lastRawModelSize = rawSize
  const unitMm = getUnitToMmFactor(pitBoxStore.localConfig.modelUnit)
  const dimsMm: [number, number, number] = [
    Math.round(rawSize[0] * unitMm),
    Math.round(rawSize[1] * unitMm),
    Math.round(rawSize[2] * unitMm)
  ]

  pitBoxStore.updateAssetSceneStats({
    triangleCount,
    nodeCount: index.nodes.length,
    boundingBoxMm: dimsMm,
    nodes: index.nodes
  })

  applyCurrentTransformsAndGhost()
  fitCameraToModel('iso')
  syncRendererSize()
  scene.updateMatrixWorld(true)
  if (renderer && scene && camera) {
    renderer.render(scene, camera)
    needsRender = false
  }
}

async function loadAssetIntoScene(buffer: ArrayBuffer | null) {
  const seq = ++sceneLoadSeq
  if (activeLoadAbortController) {
    activeLoadAbortController.abort()
    activeLoadAbortController = null
  }

  if (!buffer || buffer.byteLength === 0 || !scene) {
    clearCurrentModel()
    pitBoxStore.sceneNodes = []
    endStageLoad()
    requestRender()
    return
  }
  const meta = pitBoxStore.localConfig.assetMeta
  if (!meta) {
    endStageLoad()
    return
  }

  pitBoxStore.cadError = null
  const controller = new AbortController()
  activeLoadAbortController = controller

  beginStageLoad(meta.fileName, meta.byteSize || buffer.byteLength, 'parsing', stageLoading.active)

  const loaderFn = props.cadLoader ?? loadCadModelAsset
  const loaded = await loaderFn(meta.format, {
    fileName: meta.fileName,
    buffer,
    signal: controller.signal,
    onProgress: (patch) => {
      if (seq !== sceneLoadSeq) return
      if (patch.phase) stageLoading.phase = patch.phase
      if (patch.percent !== undefined) stageLoading.percent = patch.percent
      if (patch.detail !== undefined) stageLoading.detail = patch.detail
    },
    onTexturesLoaded: () => {
      if (seq === sceneLoadSeq) {
        requestRender()
      }
    }
  })

  if (seq !== sceneLoadSeq || !scene || controller.signal.aborted) {
    disposeObject3D(loaded.root)
    return
  }

  stageLoading.phase = 'finalizing'
  stageLoading.percent = 100
  if (buffer.byteLength > 2 * 1024 * 1024) {
    await yieldToMain()
  }
  if (seq !== sceneLoadSeq || !scene || controller.signal.aborted) {
    disposeObject3D(loaded.root)
    return
  }

  if (activeLoadAbortController === controller) {
    activeLoadAbortController = null
  }
  finalizeLoadedObject(loaded.root, loaded.singleMesh, loaded.detectedUnit)
  endStageLoad()
}

function updateSelectionHelpers() {
  if (!scene) return
  disposeHelperObject(axisHelperObj)
  axisHelperObj = null
  disposeHelperObject(selectionBoxHelper)
  selectionBoxHelper = null

  if (!pitBoxStore.selectedNodePath) return
  const node = pathToNode.get(pitBoxStore.selectedNodePath) as unknown as THREE.Object3D | undefined
  if (!node) return

  const matchingJoint = pitBoxStore.localConfig.joints.find((j) => j.nodePath === pitBoxStore.selectedNodePath)
  const helper = new THREE.Group()
  const worldPos = new THREE.Vector3()
  node.getWorldPosition(worldPos)
  helper.position.copy(worldPos)
  if (matchingJoint) {
    const dir = resolveAxisVector(matchingJoint.axis, matchingJoint.customAxis)
    const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(0, 0, 0), Math.max(0.2, modelRadius * 0.45), 0x39ff14)
    helper.add(arrow)
  } else {
    helper.add(new THREE.AxesHelper(Math.max(0.18, modelRadius * 0.35)))
  }
  scene.add(helper)
  helper.updateMatrixWorld(true)
  axisHelperObj = helper

  const box = new THREE.Box3()
  box.expandByObject(node, true)
  if (!box.isEmpty()) {
    const boxHelper = new THREE.Box3Helper(box, 0x39ff14)
    scene.add(boxHelper)
    boxHelper.updateMatrixWorld(true)
    selectionBoxHelper = boxHelper
  }
}

function syncTransforms() {
  if (!modelRoot) return
  const hasDynamicTransform = pitBoxStore.localConfig.joints.length > 0 || pitBoxStore.explodeAmount > 0
  if (hasDynamicTransform || hasAppliedNonRestTransforms) {
    applyKinematicsAndExplode(
      pathToNode,
      restPoses,
      pitBoxStore.localConfig.joints,
      pitBoxStore.jointValues,
      {
        modelUnit: pitBoxStore.localConfig.modelUnit,
        explodeAmount: pitBoxStore.explodeAmount,
        explodeScale: modelRadius * 0.9
      }
    )
    hasAppliedNonRestTransforms = hasDynamicTransform
    modelRoot.updateMatrixWorld(true)
    batchProxy?.syncMatrices()
  }
}

function syncVisibilityAndGhost() {
  if (!modelRoot) return
  const hidden = new Set(pitBoxStore.hiddenNodePaths)
  const ghostActive = Boolean(pitBoxStore.ghostFocusEnabled && pitBoxStore.selectedNodePath)

  if (batchProxy) {
    if (ghostActive) {
      batchProxy.setActive(false, hidden)
      for (const [nodePath, node] of pathToNode.entries()) {
        node.visible = !hidden.has(nodePath)
      }
      if (ghostMaterial) {
        applyGhostIsolation(
          modelRoot as unknown as MeshLike,
          pitBoxStore.selectedNodePath,
          pathToNode as Map<string, MeshLike>,
          true,
          originalMaterials,
          ghostMaterial
        )
      }
      wasGhostFocusActive = true
    } else {
      if (wasGhostFocusActive && ghostMaterial) {
        applyGhostIsolation(
          modelRoot as unknown as MeshLike,
          pitBoxStore.selectedNodePath,
          pathToNode as Map<string, MeshLike>,
          false,
          originalMaterials,
          ghostMaterial
        )
        wasGhostFocusActive = false
      }
      for (const [nodePath, node] of pathToNode.entries()) {
        node.visible = !hidden.has(nodePath)
      }
      batchProxy.setActive(true, hidden)
    }
    return
  }

  for (const [nodePath, node] of pathToNode.entries()) {
    node.visible = !hidden.has(nodePath)
  }

  if (ghostMaterial && (ghostActive || wasGhostFocusActive)) {
    applyGhostIsolation(
      modelRoot as unknown as MeshLike,
      pitBoxStore.selectedNodePath,
      pathToNode as Map<string, MeshLike>,
      ghostActive,
      originalMaterials,
      ghostMaterial
    )
    wasGhostFocusActive = ghostActive
  }
}

function applyCurrentTransformsAndGhost() {
  if (!modelRoot) return
  syncTransforms()
  syncVisibilityAndGhost()
  updateSelectionHelpers()
  requestRender()
}

function playPosePreset(preset: CadPosePreset) {
  if (pitBoxStore.explodeAmount > 0) {
    pitBoxStore.explodeAmount = 0
  }
  pitBoxStore.activePresetId = preset.id
  animPresetState = {
    from: { ...pitBoxStore.jointValues },
    to: { ...preset.jointValues },
    startMs: performance.now(),
    durationMs: Math.max(150, preset.transitionMs || 650)
  }
  requestRender()
}

function handleCanvasPointerDown(event: PointerEvent) {
  pointerDownAnchor = {
    x: event.clientX,
    y: event.clientY,
    time: performance.now()
  }
}

function handleCanvasPointerUp(event: PointerEvent) {
  const anchor = pointerDownAnchor
  pointerDownAnchor = null
  if (!canvasRef.value || !camera || !modelRoot) return
  if (anchor) {
    const dist = Math.hypot(event.clientX - anchor.x, event.clientY - anchor.y)
    const elapsed = performance.now() - anchor.time
    if (dist > 6 || elapsed > 450) {
      return
    }
  }
  const rect = canvasRef.value.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const ndc = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  )
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(ndc, camera)
  const hits =
    batchProxy && batchProxy.active
      ? raycaster.intersectObjects(batchProxy.getRaycastTargets(), true)
      : raycaster.intersectObject(modelRoot, true)
  const hit = hits.find((h) => h.object.visible)
  if (!hit) return

  const resolvedObject: THREE.Object3D =
    batchProxy && batchProxy.active
      ? batchProxy.resolveHitMesh(hit.object, hit.batchId) ?? hit.object
      : hit.object

  let cursor: THREE.Object3D | null = resolvedObject
  let resolvedPath: string | null = null
  while (cursor) {
    const candidate = nodeToPath.get(cursor as unknown as KinematicsNodeLike)
    if (candidate) {
      resolvedPath = candidate
      break
    }
    cursor = cursor.parent
  }

  if (resolvedPath) {
    pitBoxStore.selectedNodePath = resolvedPath
    if (pickPivotActive.value) {
      const localPt = resolvedObject.worldToLocal(hit.point.clone())
      lastPickedPivotLocal.value = [
        Math.round(localPt.x * 1000) / 1000,
        Math.round(localPt.y * 1000) / 1000,
        Math.round(localPt.z * 1000) / 1000
      ]
      pickPivotActive.value = false
    }
  }
}

async function handleFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  if (!detectCadFormatFromName(file.name)) {
    toastStore.showError(
      new Error(`Unsupported CAD format: ${file.name}`),
      t('pitbox.cad_import_failed')
    )
    return
  }

  if (activeLoadAbortController) {
    activeLoadAbortController.abort()
    activeLoadAbortController = null
  }

  const uploadController = new AbortController()
  activeLoadAbortController = uploadController
  beginStageLoad(file.name, file.size, 'reading')

  try {
    await nextTick()
    await yieldToMain()
    if (uploadController.signal.aborted) return

    const buf = await readFileWithProgress(file, uploadController.signal, (loaded, total) => {
      if (uploadController.signal.aborted) return
      stageLoading.phase = 'reading'
      stageLoading.percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null
    })
    if (uploadController.signal.aborted) return

    stageLoading.phase = 'storing'
    stageLoading.percent = null
    await yieldToMain()
    if (uploadController.signal.aborted) return

    pendingSuccessFileName = detectWebGLSupport() ? file.name : null
    await pitBoxStore.importCadFile(file.name, buf)
    if (!webglAvailable.value) {
      pendingSuccessFileName = null
      endStageLoad()
      toastStore.showToast(t('pitbox.cad_import_success', { name: file.name }), 'success')
    }
  } catch (err: any) {
    pendingSuccessFileName = null
    if (isCadLoadAbortError(err) || uploadController.signal.aborted) {
      endStageLoad()
      return
    }
    endStageLoad()
    toastStore.showError(err, t('pitbox.cad_import_failed'))
  }
}

async function runLoadAsset(buf: ArrayBuffer | null) {
  try {
    await loadAssetIntoScene(buf)
    if (pendingSuccessFileName && buf && buf.byteLength > 0 && scene) {
      const name = pendingSuccessFileName
      pendingSuccessFileName = null
      toastStore.showToast(t('pitbox.cad_import_success', { name }), 'success')
    }
  } catch (err) {
    if (isCadLoadAbortError(err)) {
      pendingSuccessFileName = null
      endStageLoad()
      return
    }
    clearCurrentModel()
    pitBoxStore.sceneNodes = []
    pitBoxStore.cadError = err instanceof Error ? err.message : String(err)
    endStageLoad()
    requestRender()
    if (pendingSuccessFileName) {
      pendingSuccessFileName = null
      toastStore.showError(err, t('pitbox.cad_import_failed'))
    }
  }
}

async function loadFallbackPhotos() {
  const rec = activePitRecord.value
  if (!rec || !rec.photoKeys?.length) {
    fallbackPhotoUrls.value = []
    return
  }
  const urls: string[] = []
  for (const key of rec.photoKeys.slice(0, 6)) {
    const url = await getPhotoUrl(key, props.eventId)
    if (url) urls.push(url)
  }
  fallbackPhotoUrls.value = urls
}

watch(
  () => pitBoxStore.cadLoading,
  (loading) => {
    if (loading && !stageLoading.active) {
      beginStageLoad(
        pitBoxStore.localConfig.assetMeta?.fileName || 'Robot.cad',
        pitBoxStore.localConfig.assetMeta?.byteSize || 0,
        'storing'
      )
    } else if (!loading && stageLoading.active && !pitBoxStore.loadedAssetData) {
      endStageLoad()
    }
  }
)

watch(
  () => pitBoxStore.loadedAssetData,
  (buf) => {
    if (buf && buf.byteLength > 0) {
      if (!renderer) {
        initWebGLStage()
      }
      if (!renderer) {
        if (pendingSuccessFileName) {
          const name = pendingSuccessFileName
          pendingSuccessFileName = null
          toastStore.showToast(t('pitbox.cad_import_success', { name }), 'success')
        }
        endStageLoad()
        return
      }
      void runLoadAsset(buf)
    } else {
      disposeWebGLStage()
      pitBoxStore.sceneNodes = []
      endStageLoad()
    }
  }
)

watch(
  [
    () => pitBoxStore.jointValues,
    () => pitBoxStore.explodeAmount,
    () => pitBoxStore.localConfig.joints,
    () => pitBoxStore.localConfig.modelUnit
  ],
  () => {
    if (lastRawModelSize && pitBoxStore.localConfig.assetMeta) {
      const unitMm = getUnitToMmFactor(pitBoxStore.localConfig.modelUnit)
      const nextDims: [number, number, number] = [
        Math.round(lastRawModelSize[0] * unitMm),
        Math.round(lastRawModelSize[1] * unitMm),
        Math.round(lastRawModelSize[2] * unitMm)
      ]
      const prevDims = pitBoxStore.localConfig.assetMeta.boundingBoxMm
      if (
        !prevDims ||
        prevDims[0] !== nextDims[0] ||
        prevDims[1] !== nextDims[1] ||
        prevDims[2] !== nextDims[2]
      ) {
        pitBoxStore.updateAssetSceneStats({
          triangleCount: pitBoxStore.localConfig.assetMeta.triangleCount,
          nodeCount: pitBoxStore.localConfig.assetMeta.nodeCount,
          boundingBoxMm: nextDims
        })
      }
    }
    syncTransforms()
    updateSelectionHelpers()
    requestRender()
  },
  { deep: true }
)

watch(
  [
    () => pitBoxStore.selectedNodePath,
    () => pitBoxStore.ghostFocusEnabled,
    () => pitBoxStore.hiddenNodePaths
  ],
  () => {
    syncVisibilityAndGhost()
    updateSelectionHelpers()
    requestRender()
  },
  { deep: true }
)

watch(
  () => touchInteractEnabled.value,
  (enabled) => {
    if (controls) {
      controls.enabled = enabled
    }
  }
)

watch(
  () => props.fullscreenMode,
  (fs) => {
    if (carouselTimer) {
      clearInterval(carouselTimer)
      carouselTimer = null
    }
    if (fs && pitBoxStore.localConfig.presets.length > 0) {
      carouselIndex = 0
      carouselTimer = setInterval(() => {
        const list = pitBoxStore.localConfig.presets
        if (list.length === 0) return
        carouselIndex = (carouselIndex + 1) % list.length
        playPosePreset(list[carouselIndex]!)
      }, 8000)
    }
    requestRender()
  },
  { immediate: true }
)

watch(
  () => activePitRecord.value,
  () => {
    void loadFallbackPhotos()
  },
  { immediate: true }
)

function disposeWebGLStage() {
  sceneLoadSeq++
  if (activeLoadAbortController) {
    activeLoadAbortController.abort()
    activeLoadAbortController = null
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  isInRenderTick = false
  lastRenderTickMs = null
  if (carouselTimer) {
    clearInterval(carouselTimer)
    carouselTimer = null
  }
  if (canvasRef.value) {
    canvasRef.value.removeEventListener('webglcontextlost', handleWebGLContextLost)
    canvasRef.value.removeEventListener('webglcontextrestored', handleWebGLContextRestored)
  }
  resizeObserver?.disconnect()
  resizeObserver = null
  clearCurrentModel()
  gridHelper?.dispose()
  gridHelper = null
  ghostMaterial?.dispose()
  ghostMaterial = null
  envRenderTarget?.dispose()
  envRenderTarget = null
  pmremGenerator?.dispose()
  pmremGenerator = null
  controls?.dispose()
  controls = null
  if (renderer) {
    try {
      renderer.forceContextLoss?.()
    } catch {
      // ignore context loss errors in non-DOM/mocked renderers
    }
    renderer.dispose()
    renderer = null
  }
  scene = null
  camera = null
}

onMounted(() => {
  if (pitBoxStore.loadedAssetData && pitBoxStore.loadedAssetData.byteLength > 0) {
    initWebGLStage()
    if (renderer) {
      void runLoadAsset(pitBoxStore.loadedAssetData)
    }
  }
})

onBeforeUnmount(() => {
  pendingSuccessFileName = null
  endStageLoad()
  disposeWebGLStage()
})

defineExpose({
  fitCameraToModel,
  playPosePreset,
  webglAvailable
})
</script>

<template>
  <section
    class="cad-stage-shell"
    :class="{ 'fullscreen-mode': fullscreenMode }"
    data-testid="robot-cad-stage"
  >
    <div v-if="!fullscreenMode" class="cad-toolbar">
      <div class="cad-toolbar-group">
        <button type="button" class="cad-tool-btn" @click="fitCameraToModel('iso', { animate: true })">{{ t('pitbox.view_iso') }}</button>
        <button type="button" class="cad-tool-btn" @click="fitCameraToModel('front', { animate: true })">{{ t('pitbox.view_front') }}</button>
        <button type="button" class="cad-tool-btn" @click="fitCameraToModel('side', { animate: true })">{{ t('pitbox.view_side') }}</button>
        <button type="button" class="cad-tool-btn" @click="fitCameraToModel('top', { animate: true })">{{ t('pitbox.view_top') }}</button>
        <button
          type="button"
          class="cad-tool-btn"
          :class="{ active: autoRotate }"
          @click="autoRotate = !autoRotate; requestRender()"
        >
          <span class="material-icons">360</span>
          <span>{{ t('pitbox.auto_rotate') }}</span>
        </button>
        <button
          type="button"
          class="cad-tool-btn"
          :class="{ active: !touchInteractEnabled }"
          @click="touchInteractEnabled = !touchInteractEnabled"
        >
          <span class="material-icons">{{ touchInteractEnabled ? 'lock_open' : 'lock' }}</span>
          <span>{{ touchInteractEnabled ? t('pitbox.touch_unlocked') : t('pitbox.touch_locked') }}</span>
        </button>
      </div>

      <div class="cad-toolbar-group">
        <input
          ref="fileInputRef"
          type="file"
          :accept="CAD_FILE_ACCEPT_ATTR"
          hidden
          @change="handleFileSelected"
        />
        <button type="button" class="cad-tool-btn" @click="fileInputRef?.click()">
          <span class="material-icons">upload_file</span>
          <span>{{ t('pitbox.import_cad') }}</span>
        </button>
        <button
          v-if="pitBoxStore.localConfig.assetMeta"
          type="button"
          class="cad-tool-btn danger"
          @click="pitBoxStore.removeCadAsset()"
        >
          <span class="material-icons">delete_outline</span>
        </button>
        <button
          type="button"
          class="cad-tool-btn"
          :class="{ active: showDrawer }"
          @click="showDrawer = !showDrawer"
        >
          <span class="material-icons">tune</span>
          <span>{{ t('pitbox.controls_drawer') }}</span>
        </button>
      </div>
    </div>

    <div class="cad-stage-main">
      <div ref="containerRef" class="cad-canvas-container">
        <canvas
          v-show="webglAvailable && pitBoxStore.loadedAssetData"
          ref="canvasRef"
          class="cad-webgl-canvas"
          :class="{ 'touch-locked': !touchInteractEnabled }"
          @pointerdown="handleCanvasPointerDown"
          @pointerup="handleCanvasPointerUp"
        />

        <div v-if="webglContextLost" class="cad-banner-alert is-error">
          <span>{{ t('pitbox.cad_webgl_context_lost') }}</span>
        </div>
        <div v-else-if="pitBoxStore.cadError" class="cad-banner-alert is-error" data-testid="cad-error-banner">
          <span>{{ pitBoxStore.cadError }}</span>
        </div>
        <div v-else-if="isSingleMeshNotice || highTriangleWarning" class="cad-banner-alert">
          <span v-if="highTriangleWarning">{{ t('pitbox.high_triangle_warning') }}</span>
          <span v-else>{{ t('pitbox.single_mesh_notice') }}</span>
        </div>

        <!-- Streaming Progress & Activity Loading Overlay -->
        <div
          v-if="isStageBusy"
          class="cad-loading-overlay"
          role="status"
          aria-live="polite"
          data-testid="cad-loading-overlay"
        >
          <div class="cad-loading-card">
            <div class="cad-loading-head">
              <progress :aria-label="t('pitbox.cad_loading_title')" class="cad-loading-spinner"></progress>
              <div class="cad-loading-title-wrap">
                <div class="cad-loading-title">{{ t('pitbox.cad_loading_title') }}</div>
                <div class="cad-loading-file" :title="stageLoading.fileName">
                  {{ stageLoading.fileName || pitBoxStore.localConfig.assetMeta?.fileName || 'CAD' }}
                </div>
              </div>
              <span class="cad-loading-timer" data-testid="cad-loading-timer">{{ formattedElapsed }}</span>
            </div>

            <div class="cad-loading-meta-row">
              <span class="cad-loading-phase" data-testid="cad-loading-phase">{{ loadingPhaseText }}</span>
              <span v-if="formattedFileSize || stageLoading.percent !== null">
                <template v-if="formattedFileSize">{{ formattedFileSize }}</template>
                <template v-if="formattedFileSize && stageLoading.percent !== null"> · </template>
                <template v-if="stageLoading.percent !== null">{{ stageLoading.percent }}%</template>
              </span>
            </div>

            <progress
              class="cad-loading-bar"
              max="100"
              :value="stageLoading.percent ?? undefined"
              :aria-label="loadingPhaseText"
              data-testid="cad-loading-progress"
            ></progress>

            <div class="cad-loading-actions">
              <span class="cad-loading-detail">{{ stageLoading.detail }}</span>
              <button
                type="button"
                class="cad-tool-btn"
                data-testid="cad-cancel-load-btn"
                @click="cancelCadLoad"
              >
                {{ t('pitbox.cad_loading_cancel') }}
              </button>
            </div>
          </div>
        </div>

        <!-- Fallback when WebGL unavailable OR no CAD asset imported -->
        <div
          v-if="!isStageBusy && (!webglAvailable || !pitBoxStore.loadedAssetData)"
          class="cad-overlay-empty"
          data-testid="cad-fallback-panel"
        >
          <div class="cad-drop-card">
            <span class="material-icons cad-drop-icon">view_in_ar</span>
            <h3>{{ !webglAvailable ? t('pitbox.webgl_unavailable_title') : t('pitbox.no_cad_title') }}</h3>
            <p style="margin: 0; font-size: 13px; color: var(--muted-foreground);">
              {{ !webglAvailable ? t('pitbox.webgl_unavailable_desc') : t('pitbox.no_cad_desc') }}
            </p>
            <button
              v-if="webglAvailable && !fullscreenMode"
              type="button"
              class="cad-upload-btn"
              @click="fileInputRef?.click()"
            >
              <span class="material-icons">add_circle</span>
              <span>{{ t('pitbox.select_cad_file') }}</span>
            </button>
          </div>

          <div v-if="activePitRecord" class="pit-fallback-section" data-testid="pit-scout-fallback">
            <div style="font-weight: 700; font-size: 13px;">
              {{ activePitRecord.robotName || `Team ${activePitRecord.teamNumber}` }} · {{ activePitRecord.drivetrainType }}
            </div>
            <div style="font-size: 12px; color: var(--muted-foreground); margin-top: 2px;">
              {{ activePitRecord.chassisSize || '--' }} · {{ activePitRecord.weightLbs || 0 }} lbs · {{ activePitRecord.odometryType }}
            </div>
            <div v-if="fallbackPhotoUrls.length > 0" class="pit-fallback-photos">
              <img
                v-for="(url, idx) in fallbackPhotoUrls"
                :key="idx"
                :src="url"
                alt="Robot Pit Photo"
                class="pit-fallback-photo"
              />
            </div>
          </div>
        </div>
      </div>

      <MotionPresence>
        <motion.div
          v-if="showDrawer && !fullscreenMode && webglAvailable && pitBoxStore.loadedAssetData"
          key="cad-kinematics-drawer"
          class="cad-drawer-shell"
          v-bind="DRAWER_RIGHT"
        >
          <CadKinematicsPanel
            :pick-pivot-active="pickPivotActive"
            :last-picked-pivot-local="lastPickedPivotLocal"
            @play-preset="playPosePreset"
            @toggle-pick-pivot="pickPivotActive = !pickPivotActive"
          />
        </motion.div>
      </MotionPresence>
    </div>

    <div v-if="pitBoxStore.localConfig.assetMeta && !fullscreenMode" class="cad-footer-bar">
      <span>
        {{ pitBoxStore.localConfig.assetMeta.fileName }} ({{ pitBoxStore.localConfig.assetMeta.format.toUpperCase() }})
      </span>
      <div class="cad-stat-pills">
        <span>{{ pitBoxStore.localConfig.assetMeta.triangleCount.toLocaleString() }} tris</span>
        <span>{{ pitBoxStore.localConfig.assetMeta.nodeCount }} nodes</span>
        <span v-if="pitBoxStore.localConfig.assetMeta.boundingBoxMm">
          {{ pitBoxStore.localConfig.assetMeta.boundingBoxMm.join(' × ') }} mm
        </span>
      </div>
    </div>
  </section>
</template>

<style scoped src="./RobotCadStage.css"></style>

<style>
@property --cad-arc-start {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@property --cad-arc-end {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@property --cad-progress-dash-animation {
  syntax: '*';
  inherits: false;
  initial-value: , cad-progress-dash 3s ease-in-out infinite;
}

@keyframes cad-progress-spin {
  to {
    rotate: 1turn;
  }
}

@keyframes cad-progress-dash {
  from {
    --cad-arc-start: 0deg;
    --cad-arc-end: 3deg;
  }
  50% {
    --cad-arc-start: 100deg;
    --cad-arc-end: 358deg;
  }
  to {
    --cad-arc-start: 360deg;
    --cad-arc-end: 363deg;
  }
}

@keyframes cad-progress-bar-indeterminate {
  from,
  to {
    inline-size: var(--progress-bar-indeterminate-size);
    margin-right: auto;
  }
  from {
    translate: -100%;
  }
  to {
    translate: 100cqi;
  }
}

progress.cad-loading-spinner:indeterminate::-webkit-progress-bar {
  display: none;
  background: none;
}

progress.cad-loading-spinner:indeterminate::-webkit-progress-value {
  display: none;
  background: none;
}

progress.cad-loading-spinner:indeterminate::-moz-progress-bar {
  display: none;
  background: none;
}

progress.cad-loading-spinner:indeterminate::slider-fill {
  display: none;
  background: none;
}

progress.cad-loading-spinner:indeterminate {
  --_from: calc(90deg + var(--cad-arc-start, 0deg));
  --_to: calc(90deg + var(--cad-arc-end, 158deg));
  --size: 38px;
  --thickness: 3px;
  --spinner-color: var(--primary, #39ff14);
  --track-color: color-mix(in srgb, var(--border-strong, #3b4650) 55%, transparent);
  --spinner-duration: 1.4s;
  --_used-spinner-duration: var(--spinner-duration);

  position: relative;
  flex-shrink: 0;
  inline-size: var(--size);
  block-size: var(--size);
  border-radius: 50%;
  appearance: none;
  background: conic-gradient(
      from var(--_from),
      var(--spinner-color) calc(var(--_to) - var(--_from)),
      transparent 0
    )
    var(--track-color);
  animation:
    cad-progress-spin var(--_used-spinner-duration) linear infinite
    var(--cad-progress-dash-animation, );
}

@supports (background-clip: border-area) {
  progress.cad-loading-spinner:indeterminate {
    background-clip: border-area;
    border: var(--thickness) solid transparent;
    background-origin: border-box;
  }
}

@supports not (background-clip: border-area) {
  progress.cad-loading-spinner:indeterminate {
    --clip-boundary: calc(100% - var(--thickness));
    mask-image: radial-gradient(
      farthest-side,
      transparent var(--clip-boundary),
      black var(--clip-boundary)
    );
    border: 0;
  }
}

@media (forced-colors: active) {
  progress.cad-loading-spinner:indeterminate {
    forced-color-adjust: none;
    --spinner-color: CanvasText;
    --track-color: Canvas;
  }
}

@media (prefers-reduced-motion: reduce) {
  progress.cad-loading-spinner:indeterminate {
    --_used-spinner-duration: 6s;
    --cad-progress-dash-animation: ;
    --cad-arc-end: 158deg;
  }
}

progress.cad-loading-bar {
  --progress-bar-radius: 1e5px;
  --progress-bar-track: var(--g-800, #1b2126);
  --progress-bar-fill: var(--primary, #39ff14);
  --progress-bar-indeterminate-size: 32%;
  --progress-bar-indeterminate-animation-duration: 1.4s;

  appearance: none;
  border: 0 solid;
  overflow: clip;
  container-type: inline-size;
  inline-size: 100%;
  block-size: 6px;
  border-radius: var(--progress-bar-radius);
  background: var(--progress-bar-track);
  box-shadow: inset 0 1px 2px rgb(0 0 0 / 0.25);
}

progress.cad-loading-bar::-webkit-progress-bar {
  background: transparent;
}

progress.cad-loading-bar::-webkit-progress-value {
  background: var(--progress-bar-fill);
  border-radius: var(--progress-bar-radius);
  transition: inline-size 0.2s ease-out;
  animation: var(--progress-bar-animation, revert-rule);
}

progress.cad-loading-bar::-moz-progress-bar {
  background: var(--progress-bar-fill);
  border-radius: var(--progress-bar-radius);
  transition: inline-size 0.2s ease-out;
  animation: var(--progress-bar-animation, revert-rule);
}

progress.cad-loading-bar:indeterminate {
  --progress-bar-animation: var(
    --progress-bar-indeterminate-animation,
    cad-progress-bar-indeterminate var(--progress-bar-indeterminate-animation-duration) infinite linear
  );
}

progress.cad-loading-bar:dir(rtl) {
  --progress-bar-indeterminate-animation: cad-progress-bar-indeterminate
    var(--progress-bar-indeterminate-animation-duration) infinite linear reverse;
}

@media (prefers-reduced-motion: reduce) {
  progress.cad-loading-bar {
    --progress-bar-indeterminate-animation-duration: 10s;
  }
}
</style>
