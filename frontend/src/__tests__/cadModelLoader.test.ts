import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import {
  createDefaultCadLoaderRegistry,
  loadCadModelAsset,
  resolveFbxUnitFromScaleFactor,
  resolveThreeMfUnitFromXml
} from '@/utils/cad/cadModelLoader'
import {
  applyGhostIsolation,
  applyKinematicsAndExplode,
  buildNodePathIndex,
  captureRestPoses,
  type KinematicsNodeLike,
  type MeshLike
} from '@/utils/cad/cadKinematics'
import type { CadJointBinding } from '@/types/pitBox'

function createMinimalAsciiFbxAssembly(): ArrayBuffer {
  const fbxAscii = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UnitScaleFactor", "double", "Number", "",1.0
	}
}
Objects:  {
	Geometry: 1001, "Geometry::ChassisGeo", "Mesh" {
		Vertices: *9 {
			a: 0,0,0, 40,0,0, 0,20,0
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
		GeometryVersion: 124
	}
	Geometry: 1002, "Geometry::ArmGeo", "Mesh" {
		Vertices: *9 {
			a: 0,0,0, 10,0,0, 0,10,20
		}
		PolygonVertexIndex: *3 {
			a: 0,1,-3
		}
		GeometryVersion: 124
	}
	Model: 2001, "Model::Chassis", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
		}
	}
	Model: 2002, "Model::Arm", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,15,0
		}
	}
	Model: 2003, "Model::DefaultCam", "Camera" {
		Version: 232
	}
	NodeAttribute: 4001, "NodeAttribute::CamAttr", "Camera" {
		TypeFlags: "Camera"
	}
	Material: 3001, "Material::Aluminum", "" {
		Version: 102
		ShadingModel: "phong"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0.75,0.78,0.82
		}
	}
}
Connections:  {
	C: "OO",2001,0
	C: "OO",1001,2001
	C: "OO",3001,2001
	C: "OO",2002,2001
	C: "OO",1002,2002
	C: "OO",3001,2002
	C: "OO",2003,0
	C: "OO",4001,2003
}
`
  return new TextEncoder().encode(fbxAscii).buffer
}

function createMinimalThreeMfArchive(unitAttr = 'centimeter'): ArrayBuffer {
  const enc = new TextEncoder()
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unitAttr}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <basematerials id="1">
      <base name="Aluminum" displaycolor="#C0C8D0"/>
    </basematerials>
    <object id="2" name="Chassis" type="model" pid="1" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="40" y="0" z="0"/>
          <vertex x="0" y="15" z="0"/>
          <vertex x="0" y="0" z="25"/>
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
          <vertex x="5" y="0" z="0"/>
          <vertex x="0" y="5" z="5"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2"/>
        </triangles>
      </mesh>
    </object>
    <object id="4" name="RobotAssembly" type="model">
      <components>
        <component objectid="2"/>
        <component objectid="3" transform="1 0 0 0 1 0 0 0 1 1 2 10"/>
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

describe('cadModelLoader (DIP registry & format adapters)', () => {
  it('resolves FBX UnitScaleFactor and 3MF <model unit> presets accurately', () => {
    expect(resolveFbxUnitFromScaleFactor(1)).toBe('cm')
    expect(resolveFbxUnitFromScaleFactor(0.1)).toBe('mm')
    expect(resolveFbxUnitFromScaleFactor(2.54)).toBe('in')
    expect(resolveFbxUnitFromScaleFactor(100)).toBe('m')
    expect(resolveFbxUnitFromScaleFactor(0)).toBeNull()
    expect(resolveFbxUnitFromScaleFactor(-1)).toBeNull()
    expect(resolveFbxUnitFromScaleFactor(Number.NaN)).toBeNull()
    expect(resolveFbxUnitFromScaleFactor(undefined)).toBeNull()

    expect(resolveThreeMfUnitFromXml('<model unit="millimeter">')).toBe('mm')
    expect(resolveThreeMfUnitFromXml('<model unit="centimeter">')).toBe('cm')
    expect(resolveThreeMfUnitFromXml('<model unit="inch">')).toBe('in')
    expect(resolveThreeMfUnitFromXml('<model unit="meter">')).toBe('m')
    expect(resolveThreeMfUnitFromXml('<model xmlns="x">')).toBe('mm')
  })

  it('loads ASCII FBX via default loader registry and integrates with kinematics & Ghost X-Ray', async () => {
    const fbxBuf = createMinimalAsciiFbxAssembly()
    const loaded = await loadCadModelAsset('fbx', { fileName: 'fusion_bot.fbx', buffer: fbxBuf })

    expect(loaded.singleMesh).toBe(false)
    expect(loaded.detectedUnit).toBe('cm')

    const { pathToNode, nodes } = buildNodePathIndex(loaded.root as unknown as KinematicsNodeLike)
    expect(nodes.map((n) => n.nodePath)).toEqual([
      'Root',
      'Root/Chassis[0]',
      'Root/Chassis[0]/Arm[0]'
    ])

    const restPoses = captureRestPoses(loaded.root as unknown as KinematicsNodeLike, pathToNode)
    const armNode = pathToNode.get('Root/Chassis[0]/Arm[0]')!
    expect(armNode.position.y).toBeCloseTo(15, 5)

    const origMaterials = new WeakMap<object, unknown>()
    const ghostMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.14 })
    const iso = applyGhostIsolation(
      loaded.root as unknown as MeshLike,
      'Root/Chassis[0]/Arm[0]',
      pathToNode as Map<string, MeshLike>,
      true,
      origMaterials,
      ghostMat
    )
    expect(iso.focusedMeshCount).toBe(1)
    expect(iso.ghostedMeshCount).toBe(1)

    const slider: CadJointBinding = {
      id: 'lift',
      name: 'Arm Lift',
      nodePath: 'Root/Chassis[0]/Arm[0]',
      type: 'slider',
      axis: 'y',
      axisSpace: 'local',
      min: 0,
      max: 200,
      defaultValue: 0
    }
    applyKinematicsAndExplode(
      pathToNode,
      restPoses,
      [slider],
      { lift: 100 },
      { modelUnit: 'cm', explodeAmount: 0, explodeScale: 10 }
    )
    expect(armNode.position.y).toBeCloseTo(25, 4)
  })

  it('loads zipped 3MF assembly via ThreeMFLoader, rotates Z-Up to Y-Up, and detects unit', async () => {
    const threeMfBuf = createMinimalThreeMfArchive('centimeter')
    const loaded = await loadCadModelAsset('3mf', { fileName: 'bambu_bot.3mf', buffer: threeMfBuf })

    expect(loaded.singleMesh).toBe(false)
    expect(loaded.detectedUnit).toBe('cm')

    const box = new THREE.Box3().setFromObject(loaded.root)
    const size = new THREE.Vector3()
    box.getSize(size)
    // Z=25 in 3MF Z-Up becomes Y=25 height in Y-Up world space
    expect(size.x).toBeCloseTo(40, 3)
    expect(size.y).toBeCloseTo(25, 3)
    expect(size.z).toBeCloseTo(15, 3)

    const { nodes } = buildNodePathIndex(loaded.root as unknown as KinematicsNodeLike)
    expect(nodes.map((n) => n.name)).toEqual(['Root', 'RobotAssembly', 'Chassis', 'Arm'])
  })

  it('supports 3MF <m:colorgroup> indexed fast path, multi-color p1 split, Production p:path, and micron/foot units', async () => {
    const enc = new TextEncoder()
    const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`
    const subModelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="micron" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
  <resources>
    <m:colorgroup id="7">
      <m:color color="#FF0000FF"/>
      <m:color color="#00FF0080"/>
    </m:colorgroup>
    <object id="10" name="SubIntake" type="model" pid="7" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="1000" y="0" z="0"/>
          <vertex x="0" y="1000" z="0"/>
          <vertex x="0" y="0" z="1000"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2" p1="0"/>
          <triangle v1="0" v2="1" v3="3" p1="1"/>
        </triangles>
      </mesh>
    </object>
  </resources>
  <build/>
</model>`
    const rootModelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">
  <resources>
    <m:colorgroup id="2">
      <m:color color="#39FF14FF"/>
    </m:colorgroup>
    <object id="1" name="Frame" type="model" pid="2" pindex="0">
      <mesh>
        <vertices>
          <vertex x="0" y="0" z="0"/>
          <vertex x="10" y="0" z="0"/>
          <vertex x="0" y="10" z="0"/>
        </vertices>
        <triangles>
          <triangle v1="0" v2="1" v3="2" p1="0"/>
        </triangles>
      </mesh>
    </object>
    <object id="2" name="Assembly" type="model">
      <components>
        <component objectid="1"/>
        <component objectid="10" p:path="/3D/Objects/sub.model"/>
      </components>
    </object>
  </resources>
  <build>
    <item objectid="2"/>
  </build>
</model>`
    const zipped = zipSync({
      '_rels/.rels': enc.encode(relsXml),
      '3D/Objects/sub.model': enc.encode(subModelXml),
      '3D/3dmodel.model': enc.encode(rootModelXml),
      'Metadata/plate_1.gcode': enc.encode('; should be skipped by filter')
    })
    const buf = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength)

    const progressEvents: Array<{ phase?: string; percent?: number | null }> = []
    const loaded = await loadCadModelAsset('3mf', {
      fileName: 'prod.3mf',
      buffer: buf,
      onProgress: (p) => progressEvents.push(p)
    })

    expect(loaded.detectedUnit).toBe('mm')
    expect(progressEvents.length).toBeGreaterThan(0)
    const { nodes, pathToNode } = buildNodePathIndex(loaded.root as unknown as KinematicsNodeLike)
    expect(nodes.map((n) => n.name)).toEqual([
      'Root',
      'Assembly',
      'Frame',
      'SubIntake',
      'SubIntake',
      'SubIntake_1'
    ])
    const frameMesh = pathToNode.get('Root/Assembly[0]/Frame[0]') as unknown as THREE.Mesh
    expect(frameMesh.geometry.index).not.toBeNull()
    expect(frameMesh.material).toBeInstanceOf(THREE.MeshStandardMaterial)
    expect(resolveThreeMfUnitFromXml('<model unit="foot">')).toBe('in')
    expect(resolveThreeMfUnitFromXml('<model unit="micron">')).toBe('mm')
  })

  it('loads multi-part OBJ as separate assembly nodes with Ghost Isolation and converts FBX Phong to PBR', async () => {
    const multiObj = `
o Chassis
usemtl Aluminum
v 0 0 0
v 10 0 0
v 0 10 0
f 1 2 3
o Arm
usemtl Polycarb
v 0 0 5
v 5 0 5
v 0 5 5
f 4 5 6
`
    const objBuf = new TextEncoder().encode(multiObj).buffer
    const objLoaded = await loadCadModelAsset('obj', { fileName: 'multi.obj', buffer: objBuf })
    expect(objLoaded.singleMesh).toBe(false)
    const { nodes, pathToNode } = buildNodePathIndex(objLoaded.root as unknown as KinematicsNodeLike)
    expect(nodes.map((n) => n.name)).toEqual(['Root', 'Chassis', 'Arm'])

    const origMaterials = new WeakMap<object, unknown>()
    const ghostMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.14 })
    const iso = applyGhostIsolation(
      objLoaded.root as unknown as MeshLike,
      'Root/Arm[0]',
      pathToNode as Map<string, MeshLike>,
      true,
      origMaterials,
      ghostMat
    )
    expect(iso.focusedMeshCount).toBe(1)
    expect(iso.ghostedMeshCount).toBe(1)

    // FBX Phong material should be upgraded to MeshStandardMaterial for RoomEnvironment PBR reflections
    const fbxLoaded = await loadCadModelAsset('fbx', {
      fileName: 'pbr_test.fbx',
      buffer: createMinimalAsciiFbxAssembly()
    })
    let foundStandard = 0
    fbxLoaded.root.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) {
        expect(m.material).toBeInstanceOf(THREE.MeshStandardMaterial)
        foundStandard++
      }
    })
    expect(foundStandard).toBe(2)

    // External .bin .gltf should fail with clear actionable error
    const externalGltf = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: 12, uri: 'external_robot.bin' }]
    })
    await expect(
      loadCadModelAsset('gltf', {
        fileName: 'external.gltf',
        buffer: new TextEncoder().encode(externalGltf).buffer
      })
    ).rejects.toThrow(/external_robot\.bin/)

    // Aborted signal cancels cleanly
    const ac = new AbortController()
    ac.abort()
    await expect(
      loadCadModelAsset('obj', { fileName: 'aborted.obj', buffer: objBuf, signal: ac.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('supports dependency-inverted custom registry overrides without modifying callers', async () => {
    const customGroup = new THREE.Group()
    customGroup.name = 'InjectedRoot'
    const registry = createDefaultCadLoaderRegistry({
      '3mf': {
        async parse() {
          return {
            root: customGroup,
            singleMesh: false,
            detectedUnit: 'in'
          }
        }
      }
    })

    const res = await loadCadModelAsset(
      '3mf',
      { fileName: 'mock.3mf', buffer: new ArrayBuffer(4) },
      registry
    )
    expect(res.root).toBe(customGroup)
    expect(res.detectedUnit).toBe('in')
  })
})
