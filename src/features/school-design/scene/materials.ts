import {BoxGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Euler, Matrix4, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3, type BufferGeometry} from 'three'
import type {Finish, Part, Shape} from '../assets'
import {texture, type TextureKind} from '../textures'

// Shared geometry and material caches: thousands of objects reuse a handful of GPU resources.
const geometries: Record<Shape, BufferGeometry> = {
  box: new BoxGeometry(1, 1, 1),
  cyl: new CylinderGeometry(0.5, 0.5, 1, 18),
  sphere: new SphereGeometry(0.5, 16, 12),
  cone: new ConeGeometry(0.5, 1, 14),
}
export const geometryOf = (s: Shape) => geometries[s]

const materials = new Map<string, MeshStandardMaterial>()
export function material(color: string, finish: Finish | 'plastic' = 'matte', opts: {opacity?: number; map?: TextureKind} = {}): MeshStandardMaterial {
  const key = color + '|' + finish + '|' + (opts.opacity ?? 1) + '|' + (opts.map ?? '')
  const hit = materials.get(key)
  if (hit) return hit
  const m = new MeshStandardMaterial({color: new Color(color)})
  switch (finish) {
    case 'wood': m.roughness = 0.68; m.metalness = 0.02; break
    case 'metal': m.roughness = 0.35; m.metalness = 0.55; break
    case 'glass': m.roughness = 0.08; m.metalness = 0.1; m.transparent = true; m.opacity = 0.42; m.depthWrite = false; break
    case 'emissive': m.emissive = new Color(color); m.emissiveIntensity = 0.75; m.roughness = 0.4; break
    case 'fabric': m.roughness = 0.95; break
    case 'plastic': m.roughness = 0.38; m.metalness = 0; break
    default: m.roughness = 0.82
  }
  if (opts.opacity !== undefined && opts.opacity < 1) { m.transparent = true; m.opacity = opts.opacity; m.depthWrite = false }
  if (finish === 'glass') m.side = DoubleSide
  // wood and fabric always get a fine grain so furniture does not look like flat plastic
  const map = opts.map ?? (finish === 'wood' ? 'woodgrain' : finish === 'fabric' ? 'weave' : undefined)
  if (map) m.map = texture(map)
  if (finish === 'metal') { m.roughness = 0.32; m.metalness = 0.7; m.envMapIntensity = 1.2 }
  if (finish === 'plastic') m.envMapIntensity = 0.8
  materials.set(key, m)
  return m
}

const tmpQ = new Quaternion(), tmpE = new Euler(), tmpM = new Matrix4(), tmpS = new Vector3(), tmpP = new Vector3()

/** Local matrix of a part inside an object of size w x h x d. Parts' p[1] is the bottom of the part. */
export function partMatrix(part: Part, w: number, h: number, d: number, out: Matrix4): Matrix4 {
  const sx = part.s[0] * w, sy = part.s[1] * h, sz = part.s[2] * d
  tmpE.set(part.r?.[0] ?? 0, part.r?.[1] ?? 0, part.r?.[2] ?? 0)
  tmpQ.setFromEuler(tmpE)
  // vertical half-extent of the rotated, scaled unit box
  tmpM.makeRotationFromQuaternion(tmpQ)
  const e = tmpM.elements
  const halfY = 0.5 * (Math.abs(e[1]) * sx + Math.abs(e[5]) * sy + Math.abs(e[9]) * sz)
  tmpP.set(part.p[0] * w, part.p[1] * h + halfY, part.p[2] * d)
  tmpS.set(Math.max(sx, 1e-4), Math.max(sy, 1e-4), Math.max(sz, 1e-4))
  return out.compose(tmpP, tmpQ, tmpS)
}
