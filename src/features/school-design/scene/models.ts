import {Box3, Matrix4, Mesh, Vector3, type BufferGeometry, type Material, type Object3D} from 'three'
import {customModelId} from '../assets'
import {uid} from '../geometry'
import type {CustomModel, SchoolDesign} from '../types'

/** 3D models the school added itself (.glb). They are kept inside the design, so they are limited in size. */
export const MODEL_LIMIT = 600_000, MODELS_TOTAL = 2_000_000
export interface ModelPart { geometry: BufferGeometry; material: Material | Material[]; matrix: Matrix4 }
export interface LoadedModel { parts: ModelPart[]; size: Vector3 }

const cache = new Map<string, {data: string; load: Promise<LoadedModel>; done?: LoadedModel}>()
const bytes = (b64: string) => { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out.buffer }

async function parse(buffer: ArrayBuffer): Promise<LoadedModel> {
  const {GLTFLoader} = await import('three/examples/jsm/loaders/GLTFLoader.js')
  // no address is given, so a file that points to other files on the internet does not load them
  const gltf = await new GLTFLoader().parseAsync(buffer, '')
  gltf.scene.updateMatrixWorld(true)
  const box = new Box3().setFromObject(gltf.scene), size = box.getSize(new Vector3()), mid = box.getCenter(new Vector3())
  if (!(size.x > 0) || !(size.y > 0) || !(size.z > 0)) throw new Error('This model is empty.')
  // brought to a 1 × 1 × 1 box standing on the floor, like the built-in objects
  const unit = new Matrix4().makeScale(1 / size.x, 1 / size.y, 1 / size.z).multiply(new Matrix4().makeTranslation(-mid.x, -box.min.y, -mid.z)), parts: ModelPart[] = []
  gltf.scene.traverse((o: Object3D) => { if (o instanceof Mesh) parts.push({geometry: o.geometry, material: o.material, matrix: unit.clone().multiply(o.matrixWorld)}) })
  if (!parts.length) throw new Error('This model has nothing to show.')
  return {parts, size}
}
export function loadModel(m: CustomModel) {
  const hit = cache.get(m.id)
  if (hit?.data === m.data) return hit
  const entry: {data: string; load: Promise<LoadedModel>; done?: LoadedModel} = {data: m.data, load: parse(bytes(m.data))}
  entry.load.then(x => { entry.done = x }, () => {})
  cache.set(m.id, entry)
  return entry
}
export const modelFor = (d: SchoolDesign, asset: string) => d.models?.find(m => m.id === customModelId(asset))

/** Checks a chosen file and turns it into a model for the design. */
export async function readModelFile(file: File, d: SchoolDesign, seats?: number): Promise<CustomModel> {
  if (!/\.glb$/i.test(file.name)) throw new Error('Choose a 3D model in .glb format. Other formats can be converted to .glb with free tools such as Blender.')
  if (file.size > MODEL_LIMIT) throw new Error('This model is ' + (file.size / 1e6).toFixed(1) + ' MB. The limit is ' + MODEL_LIMIT / 1e6 + ' MB, so the design stays quick to open and save.')
  const used = (d.models ?? []).reduce((s, m) => s + m.data.length * 0.75, 0)
  if (used + file.size > MODELS_TOTAL) throw new Error('Your own models already use ' + (used / 1e6).toFixed(1) + ' MB of ' + MODELS_TOTAL / 1e6 + ' MB. Remove one you do not use first.')
  const buffer = await file.arrayBuffer(), head = new Uint8Array(buffer, 0, 4)
  if (String.fromCharCode(...head) !== 'glTF') throw new Error('This file is not a valid .glb model.')
  const size = new DataView(buffer).getUint32(12, true), json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size))) as {buffers?: {uri?: string}[]; images?: {uri?: string}[]}
  if ([...(json.buffers ?? []), ...(json.images ?? [])].some(x => x.uri && !x.uri.startsWith('data:'))) throw new Error('This model needs other files. Export it again as one .glb file with everything inside.')
  const model = await parse(buffer.slice(0))
  // models made in centimetres or millimetres are brought to a likely size
  const biggest = Math.max(model.size.x, model.size.y, model.size.z), k = biggest > 60 ? biggest > 600 ? 0.001 : 0.01 : 1, r = (v: number) => Math.max(0.05, Math.round(v * k * 100) / 100)
  let s = ''; const u = new Uint8Array(buffer); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return {id: uid('mdl'), name: file.name.replace(/\.glb$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 40) || 'My model', data: btoa(s), width: r(model.size.x), height: r(model.size.y), depth: r(model.size.z), ...(seats ? {seats} : {})}
}
