import {useEffect} from 'react'
import {useThree} from '@react-three/fiber'
import {Color, Group, InstancedMesh, Matrix4, Mesh, type Material, type MeshStandardMaterial, type Object3D, type Scene} from 'three'
import {useDesign} from '../store'

/** Saves the campus as a 3D file other programs can open: GLB with colours and textures, OBJ or STL with shapes only. */
export type ModelFormat = 'glb' | 'obj' | 'stl'
export const MODEL_FORMATS: {id: ModelFormat; label: string}[] = [{id: 'glb', label: '3D model with materials (.glb)'}, {id: 'obj', label: '3D shapes (.obj)'}, {id: 'stl', label: '3D printing (.stl)'}]
export const MODEL_GROUP = 'campus-model'

let scene: Scene | null = null
export function ExportBridge() { const s = useThree(t => t.scene); useEffect(() => { scene = s; return () => { scene = null } }, [s]); return null }

/** Plain meshes of everything drawn below `root`: repeated objects are written out one by one, which every 3D program understands. */
export function flatten(root: Object3D): Group {
  const out = new Group(), m = new Matrix4(), color = new Color(), tinted = new Map<string, Material>()
  out.name = 'Campus'; root.updateWorldMatrix(true, true)
  const seen = (o: Object3D): boolean => o.visible && (!o.parent || o === root || seen(o.parent))
  const add = (g: Mesh['geometry'], mat: Mesh['material'], matrix: Matrix4, name: string) => { const x = new Mesh(g, mat); x.matrixAutoUpdate = false; x.matrix.copy(matrix); matrix.decompose(x.position, x.quaternion, x.scale); x.name = name; out.add(x) }
  root.traverse(o => {
    if (!(o as Mesh).isMesh || !seen(o)) return
    const mesh = o as Mesh
    if ((o as InstancedMesh).isInstancedMesh) {
      const inst = o as InstancedMesh, base = inst.material as MeshStandardMaterial
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, m); m.premultiply(inst.matrixWorld)
        let mat: Material = base
        if (inst.instanceColor && base.color) {
          inst.getColorAt(i, color); const key = base.uuid + color.getHexString()
          const hit = tinted.get(key); if (hit) mat = hit; else { const c = base.clone(); c.color.multiply(color); tinted.set(key, c); mat = c }
        }
        add(inst.geometry, mat, m, inst.name || 'Object')
      }
    } else if (!(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).every(x => (x as {isLineMaterial?: boolean}).isLineMaterial)) add(mesh.geometry, mesh.material, mesh.matrixWorld, mesh.name || 'Part')
  })
  return out
}

const frames = (n: number) => new Promise<void>(done => { const next = () => { if (n-- <= 0) done(); else requestAnimationFrame(next) }; next() })

export async function exportModel(format: ModelFormat): Promise<Blob> {
  const st = useDesign.getState(), before = {view: st.view, level: st.level, selection: st.selection, preset: st.preset}
  st.set({view: '3d', exporting: true, selection: []})
  try {
    // wait until every floor, roof and piece of furniture is drawn
    for (let i = 0; i < 90 && !scene?.getObjectByName(MODEL_GROUP); i++) await frames(1)
    await frames(8)
    const root = scene?.getObjectByName(MODEL_GROUP); if (!root) throw new Error('The 3D view is not ready yet. Try again in a moment.')
    const model = flatten(root)
    if (!model.children.length) throw new Error('There is nothing to export yet.')
    if (format === 'glb') { const {GLTFExporter} = await import('three/examples/jsm/exporters/GLTFExporter.js'); return new Blob([await new GLTFExporter().parseAsync(model, {binary: true}) as ArrayBuffer], {type: 'model/gltf-binary'}) }
    model.updateMatrixWorld(true)
    if (format === 'obj') { const {OBJExporter} = await import('three/examples/jsm/exporters/OBJExporter.js'); return new Blob([new OBJExporter().parse(model)], {type: 'model/obj'}) }
    // printing programs expect the vertical axis to be Z
    model.rotation.x = Math.PI / 2; model.updateMatrixWorld(true)
    const {STLExporter} = await import('three/examples/jsm/exporters/STLExporter.js')
    return new Blob([new STLExporter().parse(model, {binary: true}) as unknown as ArrayBuffer], {type: 'model/stl'})
  } finally { useDesign.getState().set({...before, exporting: false}) }
}
