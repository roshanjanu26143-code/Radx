import {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {CanvasTexture, Matrix4, SRGBColorSpace, type InstancedMesh, type Texture} from 'three'
import {isCustomModel} from '../assets'
import {useDesign} from '../store'
import type {DesignObject} from '../types'
import {geometryOf, material} from './materials'
import {loadModel, modelFor, type LoadedModel, type ModelPart} from './models'
import type {PlacedObject} from './ObjectsLayer'

/** Signs with words or a picture, and the school's own 3D models. */

type Pick = (o: DesignObject, e: ThreeEvent<MouseEvent>) => void
const faces = new Map<string, Texture>()
const light = (hex: string) => { const n = parseInt(hex.replace('#', '').padEnd(6, '0'), 16); return ((n >> 16) * 299 + (n >> 8 & 255) * 587 + (n & 255) * 114) / 1000 > 150 }
function wordsTexture(text: string, color: string, aspect: number, done: () => void, image?: string): Texture {
  const key = [text, color, aspect.toFixed(2), image ? image.length + image.slice(-40) : ''].join('|'), hit = faces.get(key)
  if (hit) return hit
  if (faces.size > 60) { const first = faces.keys().next().value!; faces.get(first)!.dispose(); faces.delete(first) }
  const c = document.createElement('canvas'), h = aspect > 3 ? 160 : 320; c.width = Math.min(2048, Math.max(64, Math.round(h * aspect))); c.height = h
  const g = c.getContext('2d')!, tex = new CanvasTexture(c); tex.colorSpace = SRGBColorSpace; tex.anisotropy = 8
  const draw = () => {
    g.fillStyle = color; g.fillRect(0, 0, c.width, h)
    g.strokeStyle = light(color) ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.6)'; g.lineWidth = 5; g.strokeRect(8, 8, c.width - 16, h - 16)
    if (text) {
      g.fillStyle = light(color) ? '#1B232B' : '#FFFFFF'; g.textAlign = 'center'; g.textBaseline = 'middle'
      const lines = text.split('\n').slice(0, 4); let size = h * 0.62 / lines.length
      for (; size > 10; size -= 4) { g.font = '700 ' + size + 'px Inter, system-ui, sans-serif'; if (lines.every(l => g.measureText(l).width < c.width - 48)) break }
      lines.forEach((l, i) => g.fillText(l, c.width / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.2))
    }
  }
  draw()
  if (image) { const img = new Image(); img.onload = () => { draw(); const k = Math.min((c.width - 30) / img.width, (h - 30) / img.height); g.drawImage(img, (c.width - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k); tex.needsUpdate = true; done() }; img.src = image }
  faces.set(key, tex)
  return tex
}
export const isSign = (key: string) => key === 'school_name_board' || key === 'logo_board' || key === 'direction_sign' || key === 'notice_board'

const Sign = memo(function Sign({p}: {p: PlacedObject}) {
  const {o, elevation} = p, invalidate = useThree(s => s.invalidate), post = o.asset === 'direction_sign', school = useDesign(s => o.asset === 'logo_board' && !o.image && !o.text ? s.design.name : '')
  const h = post ? o.height * 0.38 : o.height, color = o.color ?? '#1F3A5F'
  // a logo board without a picture shows the first letters of the school name
  const text = o.text ?? (o.asset === 'logo_board' && !o.image ? school.split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase() : o.asset === 'school_name_board' ? 'School name' : o.asset === 'direction_sign' ? 'Office' : '')
  const map = useMemo(() => text || o.image ? wordsTexture(text, color, o.width / h, invalidate, o.image) : null, [text, color, o.width, h, o.image, invalidate])
  if (!map) return null
  return <group position={[o.x, elevation + o.y, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]}>
    {(post ? [0, Math.PI] : [0]).map(turn => <mesh key={turn} rotation={[0, turn, 0]} position={[0, post ? o.height * 0.62 + h / 2 : h / 2, turn ? -o.depth / 2 - 0.006 : o.depth / 2 + 0.006]} raycast={() => null}>
      <planeGeometry args={[o.width, h]}/><meshStandardMaterial map={map} roughness={0.6}/></mesh>)}
  </group>
})

const unit = new Matrix4(), world = new Matrix4(), scale = new Matrix4()
function ModelMesh({part, items, onPick, onMenu, interactive}: {part: ModelPart; items: PlacedObject[]; onPick: Pick; onMenu: Pick; interactive: boolean}) {
  const ref = useRef<InstancedMesh>(null), invalidate = useThree(s => s.invalidate)
  useLayoutEffect(() => {
    const m = ref.current; if (!m) return
    items.forEach(({o, elevation}, i) => { unit.makeRotationY(o.rotation * Math.PI / 180).setPosition(o.x, elevation + o.y, o.z); m.setMatrixAt(i, world.multiplyMatrices(unit, scale.makeScale(o.width, o.height, o.depth)).multiply(part.matrix)) })
    m.count = items.length; m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); invalidate()
  }, [part, items, invalidate])
  return <instancedMesh key={items.length} ref={ref} args={[part.geometry, part.material, Math.max(1, items.length)]} castShadow receiveShadow frustumCulled={false} raycast={interactive ? undefined : () => null}
    onPointerDown={interactive ? e => { if (e.instanceId !== undefined) onPick(items[e.instanceId].o, e) } : undefined}
    onContextMenu={interactive ? e => { if (e.instanceId === undefined) return; e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(items[e.instanceId].o, e) } : undefined}/>
}
function CustomGroup({items, ...rest}: {items: PlacedObject[]; onPick: Pick; onMenu: Pick; interactive: boolean}) {
  const model = useDesign(s => modelFor(s.design, items[0].o.asset)), [loaded, setLoaded] = useState<LoadedModel | null>(() => model ? loadModel(model).done ?? null : null)
  useEffect(() => { if (!model) { setLoaded(null); return } let on = true; loadModel(model).load.then(x => { if (on) setLoaded(x) }, () => {}); return () => { on = false } }, [model])
  if (loaded) return <>{loaded.parts.map((p, i) => <ModelMesh key={i} part={p} items={items} {...rest}/>)}</>
  // while it loads, or when it is missing: a plain box of the same size, still selectable
  return <>{items.map(({o, elevation}) => <mesh key={o.id} geometry={geometryOf('box')} material={material('#C9B79A')} position={[o.x, elevation + o.y + o.height / 2, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]} scale={[o.width, o.height, o.depth]} onPointerDown={rest.interactive ? e => rest.onPick(o, e) : undefined}/>)}</>
}

export function SpecialObjects({items, onPick, onMenu, interactive}: {items: PlacedObject[]; onPick: Pick; onMenu: Pick; interactive: boolean}) {
  const signs = useMemo(() => items.filter(p => isSign(p.o.asset)), [items])
  const own = useMemo(() => { const m = new Map<string, PlacedObject[]>(); items.forEach(p => { if (isCustomModel(p.o.asset)) { const l = m.get(p.o.asset); if (l) l.push(p); else m.set(p.o.asset, [p]) } }); return [...m] }, [items])
  const pick = useCallback<Pick>((o, e) => onPick(o, e), [onPick])
  return <>{signs.map(p => <Sign key={p.o.id} p={p}/>)}{own.map(([k, l]) => <CustomGroup key={k} items={l} onPick={pick} onMenu={onMenu} interactive={interactive}/>)}</>
}
