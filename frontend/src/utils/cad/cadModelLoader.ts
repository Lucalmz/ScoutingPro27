import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import {
  createCadAbortError,
  isCadAbortError,
  parseCadBufferInWorker,
  parseThreeMfInWorker,
  type ParsedCadGeometryData
} from '@/utils/cad/cadWorkerRunner'
import type {
  ParsedThreeMfArchiveData,
  ParsedThreeMfMeshPrimitive
} from '@/utils/cad/cadThreeMfParser'
import { pruneNonMeshCamerasAndLights, type KinematicsNodeLike } from '@/utils/cad/cadKinematics'
import type { CadFileFormat, CadModelUnit } from '@/types/pitBox'

export type CadLoadPhase =
  | 'reading'
  | 'storing'
  | 'decompressing'
  | 'parsing'
  | 'building'
  | 'finalizing'

export interface CadLoadProgress {
  phase: CadLoadPhase
  percent: number | null
  detail?: string
}

export interface CadLoadContext {
  fileName: string
  buffer: ArrayBuffer
  signal?: AbortSignal
  onProgress?: (progress: Partial<CadLoadProgress>) => void
  onTexturesLoaded?: () => void
}

export interface LoadedCadSceneResult {
  root: THREE.Object3D
  singleMesh: boolean
  detectedUnit: CadModelUnit | null
}

export interface CadModelFormatLoader {
  parse(context: CadLoadContext): Promise<LoadedCadSceneResult>
}

export type CadModelLoaderFn = (
  format: CadFileFormat,
  context: CadLoadContext
) => Promise<LoadedCadSceneResult>

export function isCadLoadAbortError(err: unknown): boolean {
  return isCadAbortError(err)
}

export async function yieldToMain(): Promise<void> {
  const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (sched && typeof sched.yield === 'function') {
    await sched.yield()
    return
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createCadAbortError()
  }
}

/**
 * Maps FBX GlobalSettings.UnitScaleFactor (defined in cm per scene unit)
 * to ScoutingPro Pit Hub `modelUnit` presets.
 */
export function resolveFbxUnitFromScaleFactor(unitScaleFactor: unknown): CadModelUnit | null {
  if (typeof unitScaleFactor !== 'number' || !Number.isFinite(unitScaleFactor) || unitScaleFactor <= 0) {
    return null
  }
  if (Math.abs(unitScaleFactor - 100) <= 0.5) return 'm'
  if (Math.abs(unitScaleFactor - 2.54) <= 0.05) return 'in'
  if (Math.abs(unitScaleFactor - 1) <= 0.05) return 'cm'
  if (Math.abs(unitScaleFactor - 0.1) <= 0.005) return 'mm'
  return null
}

/**
 * Maps a 3MF `<model unit="...">` attribute to `CadModelUnit`.
 * Per the 3MF Core Specification, omitted unit defaults to `'millimeter'` (`'mm'`).
 */
export function resolveThreeMfUnitFromXml(modelXml: string): CadModelUnit {
  const tagMatch = /<model\b([^>]*)>/i.exec(modelXml || '')
  if (!tagMatch) return 'mm'
  const unitMatch = /\bunit\s*=\s*["']([^"']+)["']/i.exec(tagMatch[1] || '')
  const raw = (unitMatch?.[1] || '').trim().toLowerCase()
  switch (raw) {
    case 'meter':
    case 'meters':
      return 'm'
    case 'centimeter':
    case 'centimeters':
      return 'cm'
    case 'inch':
    case 'inches':
    case 'foot':
    case 'feet':
      return 'in'
    case 'millimeter':
    case 'millimeters':
    case 'micron':
    case 'microns':
    default:
      return 'mm'
  }
}

export function resolveThreeMfUnitFromBuffer(buffer: ArrayBuffer): CadModelUnit {
  try {
    const zip = unzipSync(new Uint8Array(buffer), {
      filter: (file) => /^3D\/[^/]*\.model$/i.test(file.name)
    })
    const decoder = new TextDecoder()
    for (const key of Object.keys(zip)) {
      const xmlHead = decoder.decode(zip[key]!.subarray(0, 4096))
      if (/<model\b/i.test(xmlHead)) {
        return resolveThreeMfUnitFromXml(xmlHead)
      }
    }
  } catch {
    // Fallback to 3MF specification default millimeter
  }
  return 'mm'
}

function createTextureNotifyManager(onTexturesLoaded?: () => void): THREE.LoadingManager {
  return new THREE.LoadingManager(() => {
    onTexturesLoaded?.()
  })
}

function ensureNormalsAndBounds(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh || !mesh.geometry) return
    const geom = mesh.geometry
    if (!geom.attributes.normal && geom.attributes.position) {
      geom.computeVertexNormals()
    }
    if (!geom.boundingBox) {
      geom.computeBoundingBox()
    }
    if (!geom.boundingSphere) {
      geom.computeBoundingSphere()
    }
  })
}

const OBJ_MATERIAL_PALETTE = [
  0xc3cbd1,
  0x94a3b8,
  0x64748b,
  0x60a5fa,
  0x34d399,
  0xfbbf24,
  0xf87171,
  0xa78bfa
]

function hashStringToPaletteColor(name: string): number {
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return OBJ_MATERIAL_PALETTE[hash % OBJ_MATERIAL_PALETTE.length]!
}

function buildGroupFromParsedMesh(
  format: 'stl' | 'obj',
  fileName: string,
  parsed: ParsedCadGeometryData
): LoadedCadSceneResult {
  const extRe = new RegExp(`\\.${format}$`, 'i')
  const fallbackBaseName = fileName.replace(extRe, '') || (format === 'stl' ? 'STLMesh' : 'OBJMesh')
  const hasVertexColors = Boolean(parsed.colors && parsed.colors.length === parsed.positions.length)

  if (parsed.groups.length <= 1) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(parsed.positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(parsed.normals, 3))
    if (hasVertexColors && parsed.colors) {
      geometry.setAttribute('color', new THREE.BufferAttribute(parsed.colors, 3))
    }
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(...parsed.boundingBox.min),
      new THREE.Vector3(...parsed.boundingBox.max)
    )
    geometry.computeBoundingSphere()

    const material = new THREE.MeshStandardMaterial({
      color: hasVertexColors ? 0xffffff : 0xc3cbd1,
      metalness: 0.42,
      roughness: 0.38,
      vertexColors: hasVertexColors
    })
    const mesh = new THREE.Mesh(geometry, material)
    const onlyGroup = parsed.groups[0]
    mesh.name =
      onlyGroup && onlyGroup.name && onlyGroup.name !== 'STLMesh' && onlyGroup.name !== 'OBJMesh'
        ? onlyGroup.name
        : fallbackBaseName
    const wrapper = new THREE.Group()
    wrapper.name = 'Root'
    wrapper.add(mesh)
    return {
      root: wrapper,
      singleMesh: true,
      detectedUnit: null
    }
  }

  // Multi-part OBJ / multi-solid STL: preserve individual assembly nodes for Ghost Focus, Explode, and DOF
  const wrapper = new THREE.Group()
  wrapper.name = 'Root'
  const matPool = new Map<string, THREE.MeshStandardMaterial>()

  for (let i = 0; i < parsed.groups.length; i++) {
    const grp = parsed.groups[i]!
    const startFloat = grp.startVertex * 3
    const endFloat = (grp.startVertex + grp.vertexCount) * 3
    if (endFloat <= startFloat || endFloat > parsed.positions.length) continue

    const posSlice = parsed.positions.slice(startFloat, endFloat)
    const normSlice = parsed.normals.slice(startFloat, endFloat)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(posSlice, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normSlice, 3))
    if (hasVertexColors && parsed.colors) {
      geometry.setAttribute('color', new THREE.BufferAttribute(parsed.colors.slice(startFloat, endFloat), 3))
    }
    if (grp.boundingBox) {
      geometry.boundingBox = new THREE.Box3(
        new THREE.Vector3(...grp.boundingBox.min),
        new THREE.Vector3(...grp.boundingBox.max)
      )
    } else {
      geometry.computeBoundingBox()
    }
    geometry.computeBoundingSphere()

    const matKey = hasVertexColors ? '__vertex_colors__' : grp.materialName || '__default__'
    let mat = matPool.get(matKey)
    if (!mat) {
      const colorHex = hasVertexColors
        ? 0xffffff
        : grp.materialName
          ? hashStringToPaletteColor(grp.materialName)
          : 0xc3cbd1
      mat = new THREE.MeshStandardMaterial({
        name: grp.materialName || 'DefaultMaterial',
        color: colorHex,
        metalness: 0.4,
        roughness: 0.4,
        vertexColors: hasVertexColors
      })
      matPool.set(matKey, mat)
    }

    const mesh = new THREE.Mesh(geometry, mat)
    mesh.name = grp.name || `${fallbackBaseName}_${i + 1}`
    wrapper.add(mesh)
  }

  return {
    root: wrapper,
    singleMesh: false,
    detectedUnit: null
  }
}

function createWorkerMeshFormatLoader(format: 'stl' | 'obj'): CadModelFormatLoader {
  return {
    async parse(context) {
      throwIfAborted(context.signal)
      const parsed = await parseCadBufferInWorker(format, context.buffer, {
        signal: context.signal,
        onProgress: (info) => context.onProgress?.(info)
      })
      throwIfAborted(context.signal)
      context.onProgress?.({ phase: 'building', percent: 99 })
      return buildGroupFromParsedMesh(format, context.fileName, parsed)
    }
  }
}

function getDracoDecoderPath(): string {
  const baseUrl = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || './'
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${normalizedBase}decoders/draco/`
}

const gltfFormatLoader: CadModelFormatLoader = {
  async parse(context) {
    throwIfAborted(context.signal)
    const lowerName = context.fileName.toLowerCase()
    if (lowerName.endsWith('.glb')) {
      if (context.buffer.byteLength < 12) {
        throw new Error('Invalid GLB file: payload too small')
      }
      const magic = new DataView(context.buffer).getUint32(0, true)
      if (magic !== 0x46546c67) {
        throw new Error('Invalid GLB file: missing glTF binary header')
      }
    }

    let externalDependencyError: string | null = null
    if (lowerName.endsWith('.gltf')) {
      try {
        const jsonText = new TextDecoder('utf-8').decode(new Uint8Array(context.buffer))
        const parsedJson = JSON.parse(jsonText) as {
          buffers?: Array<{ uri?: string }>
          images?: Array<{ uri?: string }>
        }
        const refs = [...(parsedJson.buffers ?? []), ...(parsedJson.images ?? [])]
        for (const item of refs) {
          const uri = (item?.uri || '').trim()
          if (
            uri &&
            !uri.startsWith('data:') &&
            !uri.startsWith('blob:') &&
            !/^https?:\/\//i.test(uri)
          ) {
            throw new Error(
              `External resource "${uri}" referenced by .gltf cannot be loaded from a single local file. Export as self-contained .glb or embedded .gltf.`
            )
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('External resource')) {
          throw err
        }
      }
    }

    context.onProgress?.({ phase: 'parsing', percent: null })
    await yieldToMain()
    throwIfAborted(context.signal)

    const manager = new THREE.LoadingManager(() => {
      context.onTexturesLoaded?.()
    })
    manager.setURLModifier((url) => {
      const clean = (url || '').trim()
      if (
        lowerName.endsWith('.gltf') &&
        clean &&
        !clean.startsWith('data:') &&
        !clean.startsWith('blob:') &&
        !clean.includes('decoders/draco') &&
        !/^https?:\/\//i.test(clean)
      ) {
        externalDependencyError = `External resource "${clean}" referenced by .gltf cannot be loaded from a single local file. Export as self-contained .glb or embedded .gltf.`
      }
      return url
    })

    const loader = new GLTFLoader(manager)
    const dracoLoader = new DRACOLoader()
    dracoLoader.setDecoderPath(getDracoDecoderPath())
    loader.setDRACOLoader(dracoLoader)

    try {
      const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js')
      loader.setMeshoptDecoder(MeshoptDecoder)
    } catch {
      // Optional meshopt decoder unavailable in restricted environment
    }

    try {
      const gltf = await new Promise<{ scene?: THREE.Group }>((resolve, reject) => {
        loader.parse(
          context.buffer.slice(0),
          '',
          resolve,
          (err) => {
            if (externalDependencyError) {
              reject(new Error(externalDependencyError))
            } else {
              reject(err instanceof Error ? err : new Error(String(err)))
            }
          }
        )
      })
      throwIfAborted(context.signal)
      if (!gltf?.scene) {
        throw new Error('Invalid glTF asset: missing scene root')
      }
      gltf.scene.name = gltf.scene.name || 'Root'
      pruneNonMeshCamerasAndLights(gltf.scene as unknown as KinematicsNodeLike)
      ensureNormalsAndBounds(gltf.scene)
      return {
        root: gltf.scene,
        singleMesh: false,
        detectedUnit: 'm'
      }
    } finally {
      dracoLoader.dispose()
    }
  }
}

function upgradeLegacyMaterialToPbr(mat: THREE.Material): THREE.Material {
  if (
    !(mat instanceof THREE.MeshPhongMaterial) &&
    !(mat instanceof THREE.MeshLambertMaterial)
  ) {
    return mat
  }

  const pbr = new THREE.MeshStandardMaterial({
    name: mat.name,
    color: mat.color.clone(),
    map: mat.map ?? null,
    normalMap: 'normalMap' in mat ? mat.normalMap ?? null : null,
    bumpMap: 'bumpMap' in mat ? mat.bumpMap ?? null : null,
    alphaMap: mat.alphaMap ?? null,
    emissive: mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: mat.emissiveMap ?? null,
    emissiveIntensity: mat.emissiveIntensity ?? 1,
    transparent: mat.transparent,
    opacity: mat.opacity,
    side: mat.side,
    vertexColors: mat.vertexColors,
    roughness: 0.45,
    metalness: 0.25
  })
  mat.dispose()
  return pbr
}

const fbxFormatLoader: CadModelFormatLoader = {
  async parse(context) {
    throwIfAborted(context.signal)
    context.onProgress?.({ phase: 'parsing', percent: null })
    await yieldToMain()
    throwIfAborted(context.signal)

    const manager = createTextureNotifyManager(context.onTexturesLoaded)
    const loader = new FBXLoader(manager)
    const fbxGroup = loader.parse(context.buffer.slice(0), '')
    throwIfAborted(context.signal)
    fbxGroup.name = fbxGroup.name || 'Root'
    pruneNonMeshCamerasAndLights(fbxGroup as unknown as KinematicsNodeLike)

    fbxGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (!mesh.isMesh) return
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(upgradeLegacyMaterialToPbr)
      } else if (mesh.material) {
        mesh.material = upgradeLegacyMaterialToPbr(mesh.material)
      }
    })
    ensureNormalsAndBounds(fbxGroup)

    const rawScale = fbxGroup.userData?.unitScaleFactor
    let detectedUnit = resolveFbxUnitFromScaleFactor(rawScale)
    if (!detectedUnit && typeof rawScale === 'number' && Number.isFinite(rawScale)) {
      if (Math.abs(rawScale - 30.48) <= 0.15) {
        fbxGroup.scale.multiplyScalar(12)
        detectedUnit = 'in'
      } else if (Math.abs(rawScale - 0.01) <= 0.002) {
        fbxGroup.scale.multiplyScalar(0.1)
        detectedUnit = 'mm'
      }
    }

    return {
      root: fbxGroup,
      singleMesh: false,
      detectedUnit
    }
  }
}

function createBufferGeometryFromPrimitive(prim: ParsedThreeMfMeshPrimitive): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(prim.positions, 3))
  if (prim.indices) {
    geom.setIndex(new THREE.BufferAttribute(prim.indices, 1))
  }
  if (prim.colors && prim.vertexColors) {
    geom.setAttribute('color', new THREE.BufferAttribute(prim.colors, 3))
  }
  if (prim.normals) {
    geom.setAttribute('normal', new THREE.BufferAttribute(prim.normals, 3))
  }
  geom.boundingBox = new THREE.Box3(
    new THREE.Vector3(...prim.boundingBox.min),
    new THREE.Vector3(...prim.boundingBox.max)
  )
  geom.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(...prim.boundingSphere.center),
    prim.boundingSphere.radius
  )
  return geom
}

function applyThreeMfMatrix4(
  obj: THREE.Object3D,
  t:
    | [number, number, number, number, number, number, number, number, number, number, number, number]
    | undefined
): void {
  if (!t) return
  const matrix = new THREE.Matrix4().set(
    t[0],
    t[3],
    t[6],
    t[9],
    t[1],
    t[4],
    t[7],
    t[10],
    t[2],
    t[5],
    t[8],
    t[11],
    0,
    0,
    0,
    1
  )
  obj.applyMatrix4(matrix)
}

async function buildThreeMfScene(
  archive: ParsedThreeMfArchiveData,
  context: CadLoadContext
): Promise<LoadedCadSceneResult> {
  const materialPool = new Map<string, THREE.MeshStandardMaterial>()
  const geometryPool = new Map<string, THREE.BufferGeometry[]>()

  const getOrCreateMaterial = (prim: ParsedThreeMfMeshPrimitive): THREE.MeshStandardMaterial => {
    const key = `${prim.colorHex}_${prim.opacity.toFixed(3)}_${prim.roughness.toFixed(3)}_${prim.metalness.toFixed(3)}_${prim.vertexColors ? 1 : 0}_${prim.flatShading ? 1 : 0}`
    let mat = materialPool.get(key)
    if (!mat) {
      const color = new THREE.Color().setHex(prim.colorHex, THREE.SRGBColorSpace)
      mat = new THREE.MeshStandardMaterial({
        color,
        roughness: prim.roughness,
        metalness: prim.metalness,
        transparent: prim.opacity < 0.999,
        opacity: prim.opacity,
        vertexColors: prim.vertexColors,
        flatShading: prim.flatShading
      })
      materialPool.set(key, mat)
    }
    return mat
  }

  const getOrCreateGeometries = (
    modelKey: string,
    objectId: string,
    primitives: ParsedThreeMfMeshPrimitive[]
  ): THREE.BufferGeometry[] => {
    const cacheKey = `${modelKey}::${objectId}`
    let list = geometryPool.get(cacheKey)
    if (!list) {
      list = primitives.map(createBufferGeometryFromPrimitive)
      geometryPool.set(cacheKey, list)
    }
    return list
  }

  const disposeBuiltPools = () => {
    for (const geoms of geometryPool.values()) {
      for (const g of geoms) g.dispose()
    }
    geometryPool.clear()
    for (const mat of materialPool.values()) {
      mat.dispose()
    }
    materialPool.clear()
  }

  const rootPart = archive.models[archive.rootModelKey]
  const totalBuildItems = rootPart?.build.length ?? 0
  let builtCount = 0
  let lastYieldMs = typeof performance !== 'undefined' ? performance.now() : Date.now()

  const maybeYield = async () => {
    builtCount++
    if (builtCount % 150 !== 0) return
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (now - lastYieldMs < 16) return
    if (context.signal?.aborted) {
      disposeBuiltPools()
      throw createCadAbortError()
    }
    const pct =
      totalBuildItems > 0
        ? Math.min(98, Math.round((builtCount / Math.max(1, totalBuildItems)) * 98))
        : null
    context.onProgress?.({
      phase: 'building',
      percent: pct,
      detail: `${builtCount.toLocaleString()} / ${Math.max(builtCount, totalBuildItems).toLocaleString()} parts`
    })
    await yieldToMain()
    if (context.signal?.aborted) {
      disposeBuiltPools()
      throw createCadAbortError()
    }
    lastYieldMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  }

  const buildNodeForObject = async (
    modelKey: string,
    objectId: string,
    partNumberOverride?: string,
    visiting = new Set<string>()
  ): Promise<THREE.Object3D | null> => {
    const visitKey = `${modelKey}::${objectId}`
    if (visiting.has(visitKey)) return null

    const modelPart = archive.models[modelKey]
    const objRes = modelPart?.objects[objectId]
    if (!objRes) return null

    await maybeYield()

    const displayName = partNumberOverride || objRes.name || `Part_${objectId}`

    if (objRes.components.length === 0 && objRes.primitives.length === 1) {
      const prim = objRes.primitives[0]!
      const geoms = getOrCreateGeometries(modelKey, objectId, objRes.primitives)
      const mesh = new THREE.Mesh(geoms[0]!, getOrCreateMaterial(prim))
      mesh.name = displayName
      return mesh
    }

    const group = new THREE.Group()
    group.name = displayName

    if (objRes.primitives.length > 0) {
      const geoms = getOrCreateGeometries(modelKey, objectId, objRes.primitives)
      for (let i = 0; i < objRes.primitives.length; i++) {
        const prim = objRes.primitives[i]!
        const mesh = new THREE.Mesh(geoms[i]!, getOrCreateMaterial(prim))
        mesh.name = objRes.primitives.length === 1 ? displayName : prim.name
        group.add(mesh)
      }
    }

    if (objRes.components.length > 0) {
      const nextVisiting = new Set(visiting)
      nextVisiting.add(visitKey)
      for (let i = 0; i < objRes.components.length; i++) {
        const comp = objRes.components[i]!
        const targetModelKey = comp.modelPath || modelKey
        const childObj = await buildNodeForObject(targetModelKey, comp.objectId, undefined, nextVisiting)
        if (!childObj) continue
        applyThreeMfMatrix4(childObj, comp.transform)
        group.add(childObj)
      }
    }

    return group
  }

  const root = new THREE.Group()
  root.name = 'Root'

  try {
    if (rootPart) {
      for (let i = 0; i < rootPart.build.length; i++) {
        const item = rootPart.build[i]!
        const targetModelKey = item.modelPath || archive.rootModelKey
        const node = await buildNodeForObject(targetModelKey, item.objectId, item.partNumber)
        if (!node) continue
        applyThreeMfMatrix4(node, item.transform)
        root.add(node)
      }
    }
  } catch (err) {
    disposeBuiltPools()
    throw err
  }

  throwIfAborted(context.signal)
  // 3MF Core Specification defines Z-Up; rotate -90 deg around X to align with Y-Up stage
  root.rotation.set(-Math.PI / 2, 0, 0)
  context.onProgress?.({ phase: 'building', percent: 100 })

  return {
    root,
    singleMesh: false,
    detectedUnit: archive.detectedUnit
  }
}

const threeMfFormatLoader: CadModelFormatLoader = {
  async parse(context) {
    throwIfAborted(context.signal)
    const archive = await parseThreeMfInWorker(context.buffer, {
      signal: context.signal,
      onProgress: (info) => context.onProgress?.(info)
    })
    throwIfAborted(context.signal)
    return buildThreeMfScene(archive, context)
  }
}

export function createDefaultCadLoaderRegistry(
  overrides?: Partial<Record<CadFileFormat, CadModelFormatLoader>>
): Record<CadFileFormat, CadModelFormatLoader> {
  return {
    glb: gltfFormatLoader,
    gltf: gltfFormatLoader,
    fbx: fbxFormatLoader,
    '3mf': threeMfFormatLoader,
    stl: createWorkerMeshFormatLoader('stl'),
    obj: createWorkerMeshFormatLoader('obj'),
    ...overrides
  }
}

const defaultCadLoaderRegistry = createDefaultCadLoaderRegistry()

export async function loadCadModelAsset(
  format: CadFileFormat,
  context: CadLoadContext,
  registry: Record<CadFileFormat, CadModelFormatLoader> = defaultCadLoaderRegistry
): Promise<LoadedCadSceneResult> {
  const loader = registry[format]
  if (!loader) {
    throw new Error(`No CAD loader registered for format: ${format}`)
  }
  return loader.parse(context)
}
