import {AmbientLight, BoxGeometry, DirectionalLight, Group, HemisphereLight, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3, WebGLRenderer} from 'three'
import {useEffect, useState} from 'react'
import {assetOf, tintedTexture, type AssetDef} from './assets'
import {geometryOf, material, partMatrix} from './scene/materials'

/**
 * Small item icons for the Simulation Mode inventory and hotbar, drawn from the same
 * procedural parts as the 3D scene. One shared offscreen renderer draws one icon per
 * animation frame, so opening the inventory never freezes the page.
 */
const SIZE = 96
const cache = new Map<string, string>()
const waiting = new Map<string, Set<(url: string) => void>>()
const queue: string[] = []
let renderer: WebGLRenderer | null = null
let failed = false
let scheduled = false
const scene = new Scene()
const camera = new PerspectiveCamera(32, 1, 0.01, 100)
scene.add(new HemisphereLight('#ffffff', '#8C7B5E', 1.1), new AmbientLight('#ffffff', 0.25))
const sun = new DirectionalLight('#ffffff', 2.2); sun.position.set(3, 5, 4); scene.add(sun)
const box = new BoxGeometry(1, 1, 1)

function model(a: AssetDef): Group {
  const g = new Group()
  if (a.special || !a.parts.length) {
    // buildings and rooms have no parts: a simple block with a darker roof line
    const h = a.special === 'building' ? Math.max(a.w, a.d) * 0.55 : a.special === 'room' ? Math.max(a.w, a.d) * 0.3 : Math.max(0.1, a.h)
    const body = new Mesh(box, material(a.color, 'matte', {opacity: a.special === 'room' ? 0.75 : 1}))
    body.scale.set(a.w, h, a.d); body.position.y = h / 2; g.add(body)
    if (a.special === 'building') { const roof = new Mesh(box, material('#9C5B45')); roof.scale.set(a.w * 1.04, h * 0.08, a.d * 1.04); roof.position.y = h; g.add(roof) }
    return g
  }
  const flat = a.surface ? 0.15 : 0
  for (const p of a.parts) {
    const m = new Mesh(geometryOf(p.shape), p.c === 'main' ? material(a.texture && !tintedTexture(a.texture) ? '#FFFFFF' : a.color, p.f, {map: a.texture ?? (a.surface as never)}) : material(p.c, p.f))
    m.matrixAutoUpdate = false
    m.matrix.copy(partMatrix(p, a.w, Math.max(a.h, flat * Math.max(a.w, a.d)), a.d, new Matrix4()))
    g.add(m)
  }
  return g
}

function draw(key: string): string {
  if (!renderer) {
    try {
      renderer = new WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true})
      renderer.setPixelRatio(1); renderer.setSize(SIZE, SIZE, false)
    } catch { failed = true; return '' }
  }
  const a = assetOf(key)
  const g = model(a)
  scene.add(g)
  const h = a.special === 'building' ? Math.max(a.w, a.d) * 0.55 : Math.max(a.h, 0.15 * Math.max(a.w, a.d))
  const r = Math.max(a.w, a.d, h) * 0.95
  camera.position.copy(new Vector3(1.25, 0.95, 1.45).normalize().multiplyScalar(r * 2.3).add(new Vector3(0, h / 2, 0)))
  camera.lookAt(0, h / 2, 0)
  renderer.render(scene, camera)
  scene.remove(g)
  return renderer.domElement.toDataURL('image/png')
}

function pump() {
  scheduled = false
  const key = queue.shift()
  if (!key) return
  let url = ''
  try { url = failed ? '' : draw(key) } catch { url = '' }
  cache.set(key, url)
  waiting.get(key)?.forEach(cb => cb(url))
  waiting.delete(key)
  if (queue.length) { scheduled = true; requestAnimationFrame(pump) }
}

function request(key: string, cb: (url: string) => void) {
  const hit = cache.get(key)
  if (hit !== undefined) { cb(hit); return () => {} }
  let set = waiting.get(key)
  if (!set) { set = new Set(); waiting.set(key, set); queue.push(key) }
  set.add(cb)
  if (!scheduled) { scheduled = true; requestAnimationFrame(pump) }
  return () => { set!.delete(cb) }
}

/** Data URL of the item's icon ('' while drawing or when WebGL is unavailable). */
export function useThumb(key: string): string {
  const [url, setUrl] = useState(() => cache.get(key) ?? '')
  useEffect(() => { setUrl(cache.get(key) ?? ''); return request(key, setUrl) }, [key])
  return url
}
