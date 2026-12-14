import {useEffect, useMemo, useRef, useState} from 'react'
import {useThree, type ThreeEvent} from '@react-three/fiber'
import {TransformControls} from '@react-three/drei'
import {usePublishLabels, type Label} from './Labels'
import {Plane, Raycaster, Vector2, Vector3, type Group} from 'three'
import {drawRoom, drawWall, moveEntity, placeAsset, relocateObject} from '../actions'
import {assetOf} from '../assets'
import {elevationAtLevel, floorElevation, snapTo} from '../geometry'
import {useDesign} from '../store'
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

export function GroundBridge() {
  const {camera, gl} = useThree()
  useEffect(() => {
    const ray = new Raycaster(), v = new Vector2(), hit = new Vector3()
    screenToGround = (cx, cy) => {
      const rect = gl.domElement.getBoundingClientRect()
      v.set((cx - rect.left) / rect.width * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1)
      ray.setFromCamera(v, camera)
      const level = useDesign.getState().level
      const plane = new Plane(new Vector3(0, 1, 0), -activeElevation(level))
      return ray.ray.intersectPlane(plane, hit) ? {x: hit.x, z: hit.z} : null
    }
    return () => { screenToGround = null }
  }, [camera, gl])
  return null
}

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
  const active = tool !== 'select'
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
    if (tool === 'room') change(d => { res = drawRoom(d, start.x, start.z, p.x, p.z, level) })
    if (tool === 'wall') change(d => { res = drawWall(d, start.x, start.z, p.x, p.z, level) })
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

/** Move / rotate / resize gizmo for the primary selection. */
export function Gizmo() {
  const selection = useDesign(s => s.selection)
  const design = useDesign(s => s.design)
  const mode = useDesign(s => s.gizmo)
  const snap = useDesign(s => s.snap)
  const grid = useDesign(s => s.grid)
  const level = useDesign(s => s.level)
  const tool = useDesign(s => s.tool)
  const proxy = useRef<Group>(null)
  const sel = selection.length === 1 ? selection[0] : null
  const entity = useMemo(() => {
    if (!sel) return null
    if (sel.kind === 'building') { const b = design.buildings.find(x => x.id === sel.id); return b ? {x: b.x, z: b.z, y: 0, rot: 0, w: b.width, d: b.depth, h: 1} : null }
    if (sel.kind === 'room') {
      const r = design.rooms.find(x => x.id === sel.id); if (!r) return null
      const b = design.buildings.find(x => x.id === r.buildingId)
      return {x: r.x, z: r.z, y: floorElevation(b, r.floorId), rot: 0, w: r.width, d: r.depth, h: 1}
    }
    const o = design.objects.find(x => x.id === sel.id); if (!o) return null
    const b = design.buildings.find(x => x.id === o.buildingId)
    return {x: o.x, z: o.z, y: floorElevation(b, o.floorId) + o.y, rot: o.rotation, w: o.width, d: o.depth, h: o.height}
  }, [sel, design])
  if (!sel || !entity || tool !== 'select') return null
  const effectiveMode = sel.kind !== 'object' && mode === 'rotate' ? 'translate' : mode
  const onChange = () => {
    const g = proxy.current; if (!g) return
    const st = useDesign.getState()
    if (effectiveMode === 'translate') {
      const x = snapTo(g.position.x, st.grid, st.snap), z = snapTo(g.position.z, st.grid, st.snap)
      st.change(d => moveEntity(d, sel, x, z, level), {history: false})
    } else if (effectiveMode === 'rotate' && sel.kind === 'object') {
      const deg = snapTo(g.rotation.y * 180 / Math.PI, st.snap ? 15 : 0.1, true)
      st.change(d => { const o = d.objects.find(x => x.id === sel.id); if (o) { o.rotation = deg; relocateObject(d, o, level) } }, {history: false})
    }
  }
  const onScaleEnd = () => {
    const g = proxy.current; if (!g) return
    const sx = g.scale.x, sy = g.scale.y, sz = g.scale.z
    g.scale.set(1, 1, 1)
    if (Math.abs(sx - 1) < 1e-3 && Math.abs(sy - 1) < 1e-3 && Math.abs(sz - 1) < 1e-3) return
    const st = useDesign.getState()
    st.change(d => {
      const s = (v: number) => Math.max(0.1, snapTo(v, st.snap ? 0.1 : 0, st.snap))
      if (sel.kind === 'building') { const b = d.buildings.find(x => x.id === sel.id); if (b) { b.width = Math.max(4, s(b.width * sx)); b.depth = Math.max(4, s(b.depth * sz)) } }
      if (sel.kind === 'room') { const r = d.rooms.find(x => x.id === sel.id); if (r) { r.width = Math.max(2, s(r.width * sx)); r.depth = Math.max(2, s(r.depth * sz)); const rr = d.rooms.find(x => x.id === sel.id); if (rr?.templateId) rr.customized = true } }
      if (sel.kind === 'object') { const o = d.objects.find(x => x.id === sel.id); if (o) { o.width = s(o.width * sx); o.depth = s(o.depth * sz); o.height = s(o.height * sy) } }
    })
  }
  return <>
    <group ref={proxy} position={[entity.x, entity.y, entity.z]} rotation={[0, entity.rot * Math.PI / 180, 0]}/>
    <TransformControls object={proxy as React.RefObject<Group>} mode={effectiveMode} size={0.8}
      showY={effectiveMode === 'scale' ? sel.kind === 'object' : effectiveMode === 'rotate'} showX={effectiveMode !== 'rotate'} showZ={effectiveMode !== 'rotate'}
      translationSnap={snap ? grid : null} rotationSnap={snap ? Math.PI / 12 : null} space={effectiveMode === 'scale' ? 'local' : 'world'}
      onMouseDown={() => { useDesign.getState().checkpoint(); useDesign.getState().set({dragging: true}) }}
      onMouseUp={() => { useDesign.getState().set({dragging: false}); if (effectiveMode === 'scale') onScaleEnd() }}
      onObjectChange={() => { if (effectiveMode !== 'scale') onChange() }}/>
  </>
}
