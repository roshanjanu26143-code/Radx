import {useMemo} from 'react'
import type {ThreeEvent} from '@react-three/fiber'
import {Plane, Vector3} from 'three'
import {isSeatingBench} from '../assets'
import {floorElevation, snapTo} from '../geometry'
import {useDesign, type DragInfo} from '../store'
import type {Selection} from '../types'
import {resizeRoom} from '../openings'
import {setHandleHover, type PressEvent} from './drag'
import {getCamera, groundFromScreen, rayFromScreen, setCanvasCursor} from './Interaction'
import {usePublishLabels, type Label} from './Labels'

export interface Box { kind: Selection['kind']; id: string; x: number; z: number; w: number; d: number; h: number; rot: number; base: number; min: number }

export function selectedBox(): Box | null {
  const st = useDesign.getState(), d = st.design
  if (st.selection.length !== 1) return null
  const s = st.selection[0]
  if (s.kind === 'building') { const b = d.buildings.find(x => x.id === s.id); return b ? {kind: 'building', id: b.id, x: b.x, z: b.z, w: b.width, d: b.depth, h: 0, rot: 0, base: 0, min: 4} : null }
  if (s.kind === 'room') {
    const r = d.rooms.find(x => x.id === s.id); if (!r) return null
    return {kind: 'room', id: r.id, x: r.x, z: r.z, w: r.width, d: r.depth, h: 0, rot: 0, base: floorElevation(d.buildings.find(b => b.id === r.buildingId), r.floorId), min: 2}
  }
  const o = d.objects.find(x => x.id === s.id); if (!o || o.locked) return null
  return {kind: 'object', id: o.id, x: o.x, z: o.z, w: o.width, d: o.depth, h: o.height, rot: o.rotation, base: floorElevation(d.buildings.find(b => b.id === o.buildingId), o.floorId) + o.y, min: 0.05}
}

const CURSORS: Record<string, string> = {'1,0': 'ew-resize', '-1,0': 'ew-resize', '0,1': 'ns-resize', '0,-1': 'ns-resize', '1,1': 'nwse-resize', '-1,-1': 'nwse-resize', '1,-1': 'nesw-resize', '-1,1': 'nesw-resize', top: 'ns-resize'}

const sizeText = (b: Box, w: number, d: number, h: number) => w.toFixed(2) + ' m × ' + d.toFixed(2) + ' m' + (b.kind === 'object' ? ' × ' + h.toFixed(2) + ' m' : '')

/** Drag one handle: the opposite edge stays put, Shift keeps proportions. */
export function startResize(e: PressEvent, sx: number, sz: number, top: boolean) {
  if (e.nativeEvent.button !== 0) return
  e.stopPropagation()
  const b0 = selectedBox(); if (!b0) return
  const st = useDesign.getState()
  st.checkpoint()
  st.set({dragging: true})
  const t = b0.rot * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t)
  const cam = getCamera()
  const startY = top ? heightAt(e.nativeEvent.clientX, e.nativeEvent.clientY, b0, cam) : 0
  const move = (ev: PointerEvent) => {
    const cur = useDesign.getState()
    const step = b0.kind === 'object' ? 0.05 : cur.grid
    let w = b0.w, d = b0.d, h = b0.h, cx = b0.x, cz = b0.z
    if (top) {
      const y = heightAt(ev.clientX, ev.clientY, b0, cam)
      if (y === null || startY === null) return
      h = Math.max(0.02, snapTo(b0.h + (y - startY), step, cur.snap))
      if (ev.shiftKey) { const f = h / b0.h; w = b0.w * f; d = b0.d * f }
    } else {
      const p = groundFromScreen(ev.clientX, ev.clientY); if (!p) return
      const dx = p.x - b0.x, dz = p.z - b0.z
      const lx = dx * cos - dz * sin, lz = dx * sin + dz * cos
      if (sx) w = Math.max(b0.min, snapTo(sx * lx + b0.w / 2, step, cur.snap))
      if (sz) d = Math.max(b0.min, snapTo(sz * lz + b0.d / 2, step, cur.snap))
      if (ev.shiftKey) {
        const f = sx && sz ? Math.max(w / b0.w, d / b0.d) : sx ? w / b0.w : d / b0.d
        w = Math.max(b0.min, b0.w * f); d = Math.max(b0.min, b0.d * f); if (b0.kind === 'object') h = b0.h * f
      }
      // move the centre so the opposite edge stays where it was
      const shx = sx ? sx * (w - b0.w) / 2 : 0
      const shz = sz ? sz * (d - b0.d) / 2 : 0
      cx = b0.x + shx * cos + shz * sin
      cz = b0.z - shx * sin + shz * cos
    }
    cur.change(dd => {
      if (b0.kind === 'building') { const b = dd.buildings.find(x => x.id === b0.id); if (b) { b.width = w; b.depth = d; b.x = cx; b.z = cz } }
      else if (b0.kind === 'room') { const r = dd.rooms.find(x => x.id === b0.id); if (r) resizeRoom(dd, r, {x: cx, z: cz, width: w, depth: d}) }
      else { const o = dd.objects.find(x => x.id === b0.id); if (o) { o.width = w; o.depth = d; o.height = h; o.x = cx; o.z = cz } }
    }, {history: false})
    const info: DragInfo = {y: b0.base, guides: [], labels: [{x: cx, z: cz, text: sizeText(b0, w, d, h) + (ev.shiftKey ? ' · proportional' : '')}]}
    cur.set({dragInfo: info})
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    useDesign.getState().set({dragging: false, dragInfo: null})
    setCanvasCursor('')
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/** Drag the rotation knob: the object turns to face the cursor, snapped unless Shift is held. */
export function startRotate(e: PressEvent) {
  if (e.nativeEvent.button !== 0) return
  e.stopPropagation()
  const b0 = selectedBox(); if (!b0 || b0.kind !== 'object') return
  const st = useDesign.getState()
  st.checkpoint()
  st.set({dragging: true})
  setCanvasCursor('grabbing')
  const move = (ev: PointerEvent) => {
    const p = groundFromScreen(ev.clientX, ev.clientY); if (!p) return
    const cur = useDesign.getState()
    const raw = Math.atan2(-(p.x - b0.x), -(p.z - b0.z)) * 180 / Math.PI
    const step = ev.shiftKey ? 0 : cur.rotSnap
    let deg = step ? Math.round(raw / step) * step : Math.round(raw * 10) / 10
    deg = ((deg % 360) + 360) % 360
    cur.change(d => { const o = d.objects.find(x => x.id === b0.id); if (o) o.rotation = deg }, {history: false})
    cur.set({dragInfo: {y: b0.base, guides: [{x1: b0.x, z1: b0.z, x2: p.x, z2: p.z, kind: 'align'}], labels: [{x: p.x, z: p.z, text: deg.toFixed(deg % 1 ? 1 : 0) + '°' + (step ? ' · snap ' + step + '°' : ' · free')}]}})
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    useDesign.getState().set({dragging: false, dragInfo: null})
    setCanvasCursor('')
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/** Height under the cursor on a vertical plane through the object, facing the camera. */
function heightAt(cx: number, cy: number, b: Box, cam: ReturnType<typeof getCamera>): number | null {
  const ray = rayFromScreen(cx, cy); if (!ray || !cam) return null
  const n = new Vector3(cam.position.x - b.x, 0, cam.position.z - b.z)
  if (n.lengthSq() < 1e-6) return null
  n.normalize()
  const plane = new Plane().setFromNormalAndCoplanarPoint(n, new Vector3(b.x, 0, b.z))
  const hit = new Vector3()
  return ray.intersectPlane(plane, hit) ? hit.y : null
}

export function ResizeHandles() {
  const selection = useDesign(s => s.selection)
  const design = useDesign(s => s.design)
  const tool = useDesign(s => s.tool)
  const gizmo = useDesign(s => s.gizmo)
  const mode = useDesign(s => s.mode)
  const benchEdit = useDesign(s => s.benchEdit)
  const view = useDesign(s => s.view)
  const box = useMemo(() => selectedBox(), [selection, design]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!box || tool !== 'select' || (mode !== 'design' && !(benchEdit && box.kind === 'object' && isSeatingBench(design.objects.find(o => o.id === selection[0]?.id)?.asset ?? ''))) || (gizmo !== 'scale' && gizmo !== 'select')) return null
  const size = Math.min(0.9, Math.max(0.16, Math.max(box.w, box.d) * 0.035))
  const pad = size * 0.8
  const t = box.rot * Math.PI / 180, cos = Math.cos(t), sin = Math.sin(t)
  const at = (lx: number, lz: number) => [box.x + lx * cos + lz * sin, box.z - lx * sin + lz * cos] as const
  const y = box.base + (box.kind === 'object' ? 0.02 : 0.1)
  const handles: {sx: number; sz: number}[] = []
  for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1]) if (sx || sz) handles.push({sx, sz})
  const hover = (key: string) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHandleHover(true); setCanvasCursor(CURSORS[key] ?? 'pointer') },
    onPointerOut: () => { setHandleHover(false); if (!useDesign.getState().dragging) setCanvasCursor('') },
  })
  return <group>
    {/* footprint outline */}
    <mesh position={[box.x, y - 0.005, box.z]} rotation={[-Math.PI / 2, 0, t]} raycast={() => null} renderOrder={9}>
      <planeGeometry args={[box.w, box.d]}/>
      <meshBasicMaterial color="#F59E0B" transparent opacity={0.1} depthTest={false}/>
    </mesh>
    {handles.map(({sx, sz}) => {
      const [hx, hz] = at(sx * (box.w / 2 + (sx ? pad : 0)), sz * (box.d / 2 + (sz ? pad : 0)))
      const corner = sx && sz
      return <mesh key={sx + ',' + sz} position={[hx, y + size / 2, hz]} rotation={[0, t, 0]} renderOrder={10}
        onPointerDown={e => startResize(e, sx, sz, false)} {...hover(sx + ',' + sz)}>
        <boxGeometry args={corner ? [size, size, size] : [sx ? size * 0.7 : size * 1.6, size, sz ? size * 0.7 : size * 1.6]}/>
        <meshBasicMaterial color={corner ? '#FFFFFF' : '#F59E0B'} depthTest={false} transparent opacity={0.95}/>
      </mesh>
    })}
    {box.kind === 'object' && (() => {
      const [kx, kz] = at(0, -(box.d / 2 + pad + size * 2.2))
      const [sx0, sz0] = at(0, -(box.d / 2))
      const len = Math.hypot(kx - sx0, kz - sz0)
      return <group>
        <mesh position={[(kx + sx0) / 2, y + size / 2, (kz + sz0) / 2]} rotation={[0, t, 0]} raycast={() => null} renderOrder={10}>
          <boxGeometry args={[0.03, 0.03, len]}/><meshBasicMaterial color="#2563EB" depthTest={false} transparent/>
        </mesh>
        <mesh position={[kx, y + size / 2, kz]} renderOrder={10} onPointerDown={startRotate}
          onPointerOver={e => { e.stopPropagation(); setHandleHover(true); setCanvasCursor('grab') }} onPointerOut={() => { setHandleHover(false); if (!useDesign.getState().dragging) setCanvasCursor('') }}>
          <sphereGeometry args={[size * 0.62, 16, 12]}/>
          <meshBasicMaterial color="#2563EB" depthTest={false} transparent opacity={0.95}/>
        </mesh>
      </group>
    })()}
    {box.kind === 'object' && view === '3d' && <mesh position={[box.x, box.base + box.h + size * 1.2, box.z]} renderOrder={10}
      onPointerDown={e => startResize(e, 0, 0, true)} {...hover('top')}>
      <coneGeometry args={[size * 0.6, size * 1.4, 4]}/>
      <meshBasicMaterial color="#2563EB" depthTest={false} transparent opacity={0.95}/>
    </mesh>}
  </group>
}

/** Guide lines, distance labels and collision warning while dragging. */
export function DragGuides() {
  const info = useDesign(s => s.dragInfo)
  const labels = useMemo<Label[]>(() => {
    if (!info) return []
    const list: Label[] = info.labels.map((l, i) => ({id: 'drag-' + i, kind: 'measure', x: l.x, y: info.y + 0.4, z: l.z, title: l.text}))
    if (info.collision && info.labels[0]) list.push({id: 'drag-hit', kind: 'measure', x: info.labels[info.labels.length - 1].x, y: info.y + 1.2, z: info.labels[info.labels.length - 1].z, title: '⚠ ' + info.collision})
    return list
  }, [info])
  usePublishLabels('drag', labels)
  if (!info) return null
  return <group>{info.guides.map((g, i) => {
    const len = Math.hypot(g.x2 - g.x1, g.z2 - g.z1)
    if (len < 0.01) return null
    const ang = -Math.atan2(g.z2 - g.z1, g.x2 - g.x1)
    return <mesh key={i} position={[(g.x1 + g.x2) / 2, info.y + 0.05, (g.z1 + g.z2) / 2]} rotation={[0, ang, 0]} renderOrder={11} raycast={() => null}>
      <boxGeometry args={[len, 0.02, g.kind === 'align' ? 0.03 : 0.04]}/>
      <meshBasicMaterial color={g.kind === 'align' ? '#EC4899' : '#2563EB'} depthTest={false} transparent opacity={0.9}/>
    </mesh>
  })}</group>
}
