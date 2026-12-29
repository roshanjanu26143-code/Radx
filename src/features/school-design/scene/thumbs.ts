import {useEffect, useState} from 'react'
import {AmbientLight, BoxGeometry, BufferGeometry, DirectionalLight, Float32BufferAttribute, Group, HemisphereLight, Matrix4, Mesh, OrthographicCamera, Scene, Vector3, WebGLRenderer, type Material} from 'three'
import {assetOf, isCustomModel, type AssetDef} from '../assets'
import {footprintParts, shapeBlocks} from '../footprint'
import {useDesign} from '../store'
import {texture} from '../textures'
import type {BuildingShape, RoomType} from '../types'
import {geometryOf, material, partMatrix} from './materials'
import {loadModel, modelFor} from './models'

/**
 * Small pictures of the library's 3D objects. One hidden renderer draws each model once, when it is first shown,
 * a few per idle moment, so opening the toolbox does not hold up the workspace.
 */
const SIZE = 132
const done = new Map<string, string>(), waiting = new Map<string, Set<(url: string) => void>>()
let gl: WebGLRenderer | null = null, busy = false, scene: Scene, camera: OrthographicCamera, release = 0

function setup() {
  gl = new WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true}); gl.setSize(SIZE, SIZE, false)
  scene = new Scene(); camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100); camera.position.set(7, 5.6, 9); camera.lookAt(0, 0, 0)
  const sun = new DirectionalLight('#FFF6E6', 2.4); sun.position.set(4, 8, 6)
  scene.add(new HemisphereLight('#FFFFFF', '#9A8A70', 1.5), new AmbientLight('#FFFFFF', 0.5), sun)
}
const INSIDE: Partial<Record<RoomType, [string, number, number, number, number][]>> = {
  classroom: [['blackboard', 0, -0.47, 1.1, 0], ['bench2', -0.2, 0, 1.4, 0], ['bench2', 0.22, 0, 1.4, 0], ['bench2', -0.2, 0.3, 1.4, 0], ['bench2', 0.22, 0.3, 1.4, 0]],
  laboratory: [['lab_table', -0.1, -0.15, 1.5, 0], ['lab_table', 0.1, 0.25, 1.5, 0]], computer_lab: [['computer_desk', -0.2, -0.2, 2, 0], ['computer_desk', 0.2, -0.2, 2, 0], ['computer_desk', -0.2, 0.25, 2, 0], ['computer_desk', 0.2, 0.25, 2, 0]],
  library: [['bookshelf', -0.25, -0.4, 1.9, 0], ['bookshelf', 0.1, -0.4, 1.9, 0], ['round_table', 0.12, 0.18, 2, 0]], staff_room: [['meeting_table', 0.05, 0.05, 1.3, 0], ['cupboard', 0.35, -0.4, 1.2, 0]],
  principal_room: [['office_desk', 0, -0.05, 1.5, 0], ['chair', 0, 0.3, 1.5, 180]], office: [['office_desk', -0.1, -0.15, 1.4, 0], ['filing_cabinet', 0.35, -0.38, 1.4, 0]], exam_hall: [['desk_single', -0.25, -0.1, 2.6, 0], ['desk_single', 0.05, -0.1, 2.6, 0], ['desk_single', -0.25, 0.25, 2.6, 0], ['desk_single', 0.05, 0.25, 2.6, 0]],
  auditorium: [['stage', 0, -0.3, 1.3, 0], ['auditorium_seat', -0.2, 0.15, 3.4, 0], ['auditorium_seat', 0, 0.15, 3.4, 0], ['auditorium_seat', 0.2, 0.15, 3.4, 0]], storage: [['storage_rack', -0.1, -0.35, 1, 0], ['cupboard', 0.32, -0.3, 0.9, 0]],
  meeting_room: [['meeting_table', 0.02, 0.05, 1.4, 0]], washroom: [['toilet_stall', -0.25, -0.25, 1.2, 0], ['toilet_stall', 0.08, -0.25, 1.2, 0], ['wash_basin', 0.36, 0.2, 1.4, 270]],
}
function modelOf(a: AssetDef): Group {
  const g = new Group()
  if (a.special === 'building') { const m = new Mesh(new BoxGeometry(a.w, a.h * 2, a.d), material(a.color)); m.position.y = a.h; g.add(m); return g }
  if (a.special === 'room') {
    // floor and two walls, open to the front
    const add = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) => { const m = new Mesh(new BoxGeometry(w, h, d), material(c)); m.position.set(x, y, z); g.add(m) }
    add(a.w, 0.2, a.d, 0, -0.1, 0, '#D9C7A5'); add(a.w, 2.6, 0.2, 0, 1.3, -a.d / 2, a.color); add(0.2, 2.6, a.d, -a.w / 2, 1.3, 0, a.color)
    // a few typical things, drawn larger than life so the picture can be read when it is small
    for (const [key, x, z, scale, rot] of INSIDE[a.roomType ?? 'classroom'] ?? []) {
      const o = modelOf(assetOf(key)), h = assetOf(key); o.scale.setScalar(scale); o.rotation.y = rot * Math.PI / 180
      o.position.set(x * a.w, h.y && key !== 'blackboard' ? 0.4 : h.y ? 0.7 : 0, z * a.d); g.add(o)
    }
    return g
  }
  if (a.surface) { const m = new Mesh(new BoxGeometry(a.w, 0.1, a.d), Object.assign(material('#FFFFFF', 'matte', {map: a.surface}))); g.add(m); return g }
  for (const p of a.parts) { const m = new Mesh(geometryOf(p.shape), p.c === 'main' ? material(a.color, p.f, {map: a.texture}) : material(p.c, p.f)); m.matrixAutoUpdate = false; partMatrix(p, a.w, a.h, a.d, m.matrix); g.add(m) }
  return g
}
function shapeModel(shape: BuildingShape): Group {
  const g = new Group(), b = {x: 0, z: 0, width: 10, depth: 8, blocks: shape === 'custom' ? [{x0: 0, z0: 0.35, x1: 0.45, z1: 1}, {x0: 0.3, z0: 0, x1: 0.8, z1: 0.55}, {x0: 0.7, z0: 0.4, x1: 1, z1: 1}] : shapeBlocks(shape, 10, 8, 2.6)}
  for (const p of footprintParts(b)) { const m = new Mesh(new BoxGeometry(p.width, 2.4, p.depth), material('#E2C9A0')); m.position.set(p.x, 1.2, p.z); const r = new Mesh(new BoxGeometry(p.width, 0.2, p.depth), material('#9C6B52')); r.position.set(p.x, 2.5, p.z); g.add(m, r) }
  return g
}
function shoot(group: Group, size: Vector3, lift: number): string {
  if (!gl) setup()
  const box = new Vector3().copy(size), far = Math.max(0.001, Math.hypot(box.x, box.z) * 0.5 + 0, box.y * 0.5 + Math.hypot(box.x, box.z) * 0.25)
  group.scale.setScalar(0.84 / far); group.position.set(0, -lift * 0.84 / far, 0); group.updateMatrixWorld(true)
  scene.add(group); gl!.render(scene, camera); scene.remove(group)
  return gl!.domElement.toDataURL('image/png')
}
function roofModel(type: string): Group {
  const g = new Group(), W = 9, D = 6, H = 2.6, R = type === 'flat' ? 0.3 : 2.4, wall = new Mesh(new BoxGeometry(W, H, D), material('#EADCC2')); wall.position.y = H / 2; g.add(wall)
  if (type === 'flat') { const m = new Mesh(new BoxGeometry(W + 0.5, R, D + 0.5), material('#A8523C')); m.position.y = H + R / 2; g.add(m); return g }
  const w = W / 2 + 0.4, d = D / 2 + 0.4, x = type === 'hip' ? w - d : w, [a, b, c, e] = [[-w, H, d], [w, H, d], [w, H, -d], [-w, H, -d]]
  const [r1, r2] = type === 'shed' ? [[-w, H + R, -d], [w, H + R, -d]] : [[-x, H + R, 0], [x, H + R, 0]], tris = [a, b, r2, a, r2, r1, c, e, r1, c, r1, r2, b, c, r2, e, a, r1]
  const geo = new BufferGeometry(); geo.setAttribute('position', new Float32BufferAttribute(tris.flat(), 3)); geo.computeVertexNormals(); g.add(new Mesh(geo, material('#A8523C'))); return g
}
async function draw(key: string): Promise<string> {
  if (key.startsWith('roof:')) return shoot(roofModel(key.slice(5)), new Vector3(9.8, 5, 6.8), 2.5)
  if (key.startsWith('shape:')) return shoot(shapeModel(key.slice(6) as BuildingShape), new Vector3(10, 2.6, 8), 1.3)
  if (key.startsWith('texture:')) return (texture(key.slice(8) as Parameters<typeof texture>[0]).image as HTMLCanvasElement).toDataURL('image/jpeg', 0.7)
  if (isCustomModel(key)) {
    const m = modelFor(useDesign.getState().design, key); if (!m) return ''
    const l = await loadModel(m).load, g = new Group(), fit = new Matrix4().makeScale(m.width, m.height, m.depth)
    for (const p of l.parts) { const mesh = new Mesh(p.geometry, p.material as Material); mesh.matrixAutoUpdate = false; mesh.matrix.multiplyMatrices(fit, p.matrix); g.add(mesh) }
    return shoot(g, new Vector3(m.width, m.height, m.depth), m.height / 2)
  }
  const a = assetOf(key), h = a.special === 'building' ? a.h * 2 : a.special === 'room' ? 2.6 : a.surface ? 0.1 : a.h
  return shoot(modelOf(a), new Vector3(a.w, h, a.d), h / 2)
}
function work() {
  if (busy) return
  const key = waiting.keys().next().value as string | undefined
  if (!key) { window.clearTimeout(release); release = window.setTimeout(() => { if (!waiting.size && gl) { gl.dispose(); gl.forceContextLoss(); gl = null } }, 20000); return }
  busy = true
  const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 16))
  idle(() => { void draw(key).catch(() => '').then(url => { done.set(key, url); waiting.get(key)?.forEach(f => f(url)); waiting.delete(key); busy = false; work() }) }, {timeout: 400})
}
/** Picture of a library object as a data URL; empty until it is drawn. */
export function useThumb(key: string): string {
  const [url, setUrl] = useState(() => done.get(key) ?? '')
  useEffect(() => {
    const hit = done.get(key); if (hit !== undefined) { setUrl(hit); return }
    setUrl('')
    const list = waiting.get(key) ?? new Set<(u: string) => void>(); list.add(setUrl); waiting.set(key, list); work()
    return () => { list.delete(setUrl); if (!list.size) waiting.delete(key) }
  }, [key])
  return url
}
