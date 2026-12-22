import {useEffect, useMemo, useRef, useState} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {TransformControls} from '@react-three/drei'
import {usePublishLabels, type Label} from './Labels'
import {Plane, Raycaster, Vector2, Vector3, type Camera, type Group, type Ray} from 'three'
import {drawRoom, drawWall, moveEntity, placeAsset, relocateObject} from '../actions'
import {assetOf} from '../assets'
import {elevationAtLevel, floorElevation, snapTo} from '../geometry'
import {useDesign, type DragInfo} from '../store'
import {smartPlace} from '../snapping'
import type {Selection} from '../types'

/** Elevation of the active level (first building that has it). */
export function activeElevation(level: number): number {
  if (level <= 0) return 0
  const {design} = useDesign.getState()
  const b = design.buildings.find(x => x.floors.some(f => f.level === level))
  return b ? elevationAtLevel(b, level) : level * 3.4
}

// Lets HTML drag-and-drop (outside the canvas) turn a screen point into a ground point.
let screenToGround: ((clientX: number, clientY: number) => {x: number; z: number} | null) | null = null
export const groundFromScreen = (x: number, y: number) => screenToGround?.(x, y) ?? null

// Screen ray + camera for handles that need more than the ground plane (height handles).
let screenRay: ((clientX: number, clientY: number) => Ray | null) | null = null
let activeCamera: Camera | null = null
let canvasEl: HTMLCanvasElement | null = null
let planEl: SVGSVGElement | null = null
export const rayFromScreen = (x: number, y: number) => screenRay?.(x, y) ?? null
export const getCamera = () => activeCamera
/** Inline cursor on the canvas; '' falls back to the tool cursor from CSS. */
export const setCanvasCursor = (c: string) => { const el = planEl ?? canvasEl; if (el) el.style.cursor = c }

/** The 2D plan answers screen -> ground while it is on screen. Returns the function that hands control back. */
export function bridgePlan(el: SVGSVGElement, toGround: (clientX: number, clientY: number) => {x: number; z: number} | null) {
  screenToGround = toGround; screenRay = null; planEl = el
  return () => { if (screenToGround === toGround) screenToGround = null; if (planEl === el) planEl = null }
}

export function GroundBridge() {
  const {camera, gl} = useThree()
  useEffect(() => {
    const ray = new Raycaster(), v = new Vector2(), hit = new Vector3()
    const cast = (cx: number, cy: number) => {
      const rect = gl.domElement.getBoundingClientRect()
      v.set((cx - rect.left) / rect.width * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(v, camera)
      return ray.ray
    }
    const toRay = (cx: number, cy: number) => cast(cx, cy).clone()
    const toGround = (cx: number, cy: number) => {
      const r = cast(cx, cy)
      const level = useDesign.getState().level
      const plane = new Plane(new Vector3(0, 1, 0), -activeElevation(level))
      return r.intersectPlane(plane, hit) ? {x: hit.x, z: hit.z} : null
    }
    screenRay = toRay
    screenToGround = toGround
    activeCamera = camera
    canvasEl = gl.domElement
    // test hook, only when localStorage['sd-debug'] is set: world -> screen projection and the store
    if (typeof localStorage !== 'undefined' && localStorage.getItem('sd-debug')) {
      (window as unknown as Record<string, unknown>).__sd = {store: useDesign, camera: () => activeCamera?.position.toArray(), gizmo: () => gizmoControls?.axis ?? null, project: (x: number, y: number, z: number) => {
        const p = new Vector3(x, y, z).project(camera), rect = gl.domElement.getBoundingClientRect()
        return {x: rect.left + (p.x + 1) / 2 * rect.width, y: rect.top + (1 - p.y) / 2 * rect.height}
      }}
    }
    return () => { if (screenToGround === toGround) screenToGround = null; if (screenRay === toRay) screenRay = null }
  }, [camera, gl])
  return null
}

// TransformControls instance, so a click on its arrows does not also start a body drag.
let gizmoControls: {axis?: string | null} | null = null
export const gizmoHovered = () => !!gizmoControls?.axis

/** Invisible work plane for drawing rooms / walls and placing assets. */
export function WorkPlane() {
  const tool = useDesign(s => s.tool)
  const placing = useDesign(s => s.placing)
  const level = useDesign(s => s.level)
  const snap = useDesign(s => s.snap)
  const grid = useDesign(s => s.grid)
  const change = useDesign(s => s.change)
  const select = useDesign(s => s.select)
  const notify = useDesign(s => s.notify)
  const setState = useDesign(s => s.set)
  const [start, setStart] = useState<{x: number; z: number} | null>(null)
  const [hover, setHover] = useState<{x: number; z: number} | null>(null)
  const elevation = activeElevation(level)
  const active = tool === 'room' || tool === 'wall' || tool === 'place'
  const measure = useMemo<Label[]>(() => {
    if (!active || !start || !hover) return []
    if (tool === 'room') return [{id: 'measure', kind: 'measure', x: (start.x + hover.x) / 2, y: elevation + 0.3, z: (start.z + hover.z) / 2, title: Math.abs(hover.x - start.x).toFixed(1) + ' m × ' + Math.abs(hover.z - start.z).toFixed(1) + ' m'}]
    if (tool === 'wall') return [{id: 'measure', kind: 'measure', x: (start.x + hover.x) / 2, y: elevation + 3.3, z: (start.z + hover.z) / 2, title: Math.hypot(hover.x - start.x, hover.z - start.z).toFixed(2) + ' m'}]
    return []
  }, [active, start, hover, tool, elevation])
  usePublishLabels('measure', measure)
  if (!active) return null
  const pt = (e: ThreeEvent<PointerEvent>) => ({x: snapTo(e.point.x, grid, snap), z: snapTo(e.point.z, grid, snap)})
  const finish = (result: Selection | string) => {
    if (typeof result === 'string') notify(result)
    else { select(result); }
  }
  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0) return
    e.stopPropagation()
    const p = pt(e)
    if (tool === 'place' && placing) {
      let res: Selection | string = ''
      change(d => { res = placeAsset(d, placing, p.x, p.z, level) })
      finish(res)
      if (!e.nativeEvent.shiftKey) setState({tool: 'select', placing: null})
      return
    }
    setStart(p)
  }
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!start) return
    e.stopPropagation()
    const p = pt(e)
    let res: Selection | string = ''
    if (tool === 'room') change(d => { res = drawRoom(d, start.x, start.z, p.x, p.z, level, useDesign.getState().roomType) })
    if (tool === 'wall') change(d => { res = drawWall(d, start.x, start.z, p.x, p.z, level, useDesign.getState().wallThickness) })
    setStart(null)
    finish(res)
  }
  const preview = placing ? assetOf(placing) : null
  return <group>
    <mesh position={[0, elevation + 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]} onPointerDown={onDown} onPointerUp={onUp}
      onPointerMove={e => setHover(pt(e))} onPointerLeave={() => setHover(null)}>
      <planeGeometry args={[2000, 2000]}/>
      <meshBasicMaterial transparent opacity={0} depthWrite={false}/>
    </mesh>
    {start && hover && tool === 'room' && <group>
      <mesh position={[(start.x + hover.x) / 2, elevation + 0.06, (start.z + hover.z) / 2]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <planeGeometry args={[Math.max(0.01, Math.abs(hover.x - start.x)), Math.max(0.01, Math.abs(hover.z - start.z))]}/>
        <meshBasicMaterial color="#F59E0B" transparent opacity={0.35}/>
      </mesh>
    </group>}
    {start && hover && tool === 'wall' && (() => {
      const len = Math.hypot(hover.x - start.x, hover.z - start.z)
      const ang = -Math.atan2(hover.z - start.z, hover.x - start.x)
      return <group>
        <mesh position={[(start.x + hover.x) / 2, elevation + 1.5, (start.z + hover.z) / 2]} rotation={[0, ang, 0]} raycast={() => null}>
          <boxGeometry args={[Math.max(0.01, len), 3, 0.2]}/><meshBasicMaterial color="#F59E0B" transparent opacity={0.45}/>
        </mesh>
      </group>
    })()}
    {hover && preview && tool === 'place' && <mesh position={[hover.x, elevation + (preview.y ?? 0) + Math.max(0.05, preview.h) / 2, hover.z]} raycast={() => null}>
      <boxGeometry args={[preview.w, Math.max(0.05, preview.h), preview.d]}/><meshBasicMaterial color="#F59E0B" transparent opacity={0.3}/>
    </mesh>}
    {hover && (tool === 'room' || tool === 'wall') && !start && <mesh position={[hover.x, elevation + 0.08, hover.z]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
      <ringGeometry args={[0.12, 0.2, 24]}/><meshBasicMaterial color="#D97706"/>
    </mesh>}
  </group>
}

/** Move (X/Y/Z arrows) and rotate ring for the primary selection. Resizing uses ResizeHandles. */
export function Gizmo() {
  const selection = useDesign(s => s.selection)
  const design = useDesign(s => s.design)
  const mode = useDesign(s => s.gizmo)
  const snap = useDesign(s => s.snap)
  const grid = useDesign(s => s.grid)
  const rotSnap = useDesign(s => s.rotSnap)
  const level = useDesign(s => s.level)
  const tool = useDesign(s => s.tool)
  const proxy = useRef<Group>(null)
  const sel = selection.length === 1 ? selection[0] : null
  const entity = useMemo(() => {
    if (!sel) return null
    if (sel.kind === 'building') { const b = design.buildings.find(x => x.id === sel.id); return b ? {x: b.x, z: b.z, y: 0, base: 0, rot: 0, locked: false} : null }
    if (sel.kind === 'room') {
      const r = design.rooms.find(x => x.id === sel.id); if (!r) return null
      const b = design.buildings.find(x => x.id === r.buildingId)
      const base = floorElevation(b, r.floorId)
      return {x: r.x, z: r.z, y: base, base, rot: 0, locked: false}
    }
    const o = design.objects.find(x => x.id === sel.id); if (!o) return null
    const b = design.buildings.find(x => x.id === o.buildingId)
    const base = floorElevation(b, o.floorId)
    return {x: o.x, z: o.z, y: base + o.y, base, rot: o.rotation, locked: !!o.locked}
  }, [sel, design])
  if (!sel || !entity || tool !== 'select' || entity.locked || mode === 'scale' || mode === 'select') return null
  if (mode === 'rotate' && sel.kind !== 'object') return null
  const isObj = sel.kind === 'object'
  const label = (text: string) => useDesign.getState().set({dragInfo: {y: entity.y, guides: [], labels: [{x: proxy.current?.position.x ?? entity.x, z: proxy.current?.position.z ?? entity.z, text}]}})
  const onChange = () => {
    const g = proxy.current; if (!g) return
    const st = useDesign.getState()
    if (mode === 'translate') {
      let x = snapTo(g.position.x, st.grid, st.snap), z = snapTo(g.position.z, st.grid, st.snap)
      const y = Math.max(0, snapTo(g.position.y - entity.base, 0.05, st.snap))
      let rot: number | undefined
      let info: DragInfo | null = null
      if (isObj) {
        const o = st.design.objects.find(v => v.id === sel.id)
        if (o) {
          const r = smartPlace(st.design, o, x, z, level, {smart: st.smartSnap, collisions: st.collisions})
          info = r.info
          if (r.blocked) { st.set({dragInfo: info}); return }
          x = r.x; z = r.z; rot = r.rotation
        }
      }
      st.change(d => {
        moveEntity(d, sel, x, z, level)
        if (isObj) { const o = d.objects.find(v => v.id === sel.id); if (o) { o.y = y; if (rot !== undefined) o.rotation = rot } }
      }, {history: false})
      const text = 'X ' + x.toFixed(2) + ' m · Z ' + z.toFixed(2) + ' m' + (isObj ? ' · Y ' + y.toFixed(2) + ' m' : '')
      if (info) { info.labels.push({x, z, text}); st.set({dragInfo: info}) } else label(text)
    } else if (mode === 'rotate' && isObj) {
      const raw = ((g.rotation.y * 180 / Math.PI) % 360 + 360) % 360
      const deg = st.rotSnap ? Math.round(raw / st.rotSnap) * st.rotSnap % 360 : Math.round(raw * 10) / 10
      st.change(d => { const o = d.objects.find(x => x.id === sel.id); if (o) { o.rotation = deg; relocateObject(d, o, level) } }, {history: false})
      label(deg.toFixed(deg % 1 ? 1 : 0) + '°' + (st.rotSnap ? ' (snap ' + st.rotSnap + '°)' : ''))
    }
  }
  return <>
    <group ref={proxy} position={[entity.x, entity.y, entity.z]} rotation={[0, entity.rot * Math.PI / 180, 0]}/>
    <TransformControls ref={(c: unknown) => { gizmoControls = c as typeof gizmoControls }} object={proxy as React.RefObject<Group>} mode={mode} size={0.85}
      showY={mode === 'rotate' || isObj} showX={mode !== 'rotate'} showZ={mode !== 'rotate'}
      translationSnap={snap ? grid : null} rotationSnap={rotSnap ? rotSnap * Math.PI / 180 : null} space="world"
      onMouseDown={() => { useDesign.getState().checkpoint(); useDesign.getState().set({dragging: true}) }}
      onMouseUp={() => useDesign.getState().set({dragging: false, dragInfo: null})}
      onObjectChange={onChange}/>
  </>
}
