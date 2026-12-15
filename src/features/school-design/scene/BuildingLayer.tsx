import {memo, useMemo} from 'react'
import type {ThreeEvent} from '@react-three/fiber'
import {roomCapacity} from '../examSync'
import {buildingHeight, roomCode, sortedFloors, wallPoint} from '../geometry'
import {useDesign} from '../store'
import {repeated} from '../textures'
import type {Building, Floor, Room, SchoolDesign, Side} from '../types'
import {material} from './materials'
import {pressEntity, requestMenu} from './drag'
import {usePublishLabels, type Label} from './Labels'

export interface Hole { u0: number; u1: number; v0: number; v1: number; kind: 'door' | 'window' | 'entrance' }
export interface Solid { u0: number; u1: number; v0: number; v1: number }

/** Splits a wall of length x height into solid rectangles around rectangular openings. */
export function wallSolids(length: number, height: number, holes: Hole[]): Solid[] {
  const cuts = new Set<number>([0, length])
  holes.forEach(h => { cuts.add(Math.max(0, Math.min(length, h.u0))); cuts.add(Math.max(0, Math.min(length, h.u1))) })
  const us = [...cuts].sort((a, b) => a - b)
  const out: Solid[] = []
  for (let i = 0; i < us.length - 1; i++) {
    const u0 = us[i], u1 = us[i + 1]
    if (u1 - u0 < 1e-3) continue
    const mid = (u0 + u1) / 2
    const blocking = holes.filter(h => h.u0 <= mid && h.u1 >= mid).map(h => [Math.max(0, h.v0), Math.min(height, h.v1)] as [number, number]).sort((a, b) => a[0] - b[0])
    let v = 0
    for (const [a, b] of blocking) { if (a > v + 1e-3) out.push({u0, u1, v0: v, v1: a}); v = Math.max(v, b) }
    if (height > v + 1e-3) out.push({u0, u1, v0: v, v1: height})
  }
  // merge vertically-aligned neighbours to cut the mesh count
  const merged: Solid[] = []
  for (const s of out) {
    const prev = merged.find(m => Math.abs(m.u1 - s.u0) < 1e-6 && Math.abs(m.v0 - s.v0) < 1e-6 && Math.abs(m.v1 - s.v1) < 1e-6)
    if (prev) prev.u1 = s.u1; else merged.push({...s})
  }
  return merged
}

/** Frame of one side of a rectangle: start point, direction and length. u runs left to right seen from outside. */
function sideFrame(r: {x: number; z: number; width: number; depth: number}, side: Side) {
  const a = wallPoint(r, side, 0)
  const length = side === 'north' || side === 'south' ? r.width : r.depth
  const angle = side === 'north' || side === 'south' ? 0 : -Math.PI / 2
  return {a, length, angle}
}

interface WallProps {
  rect: {x: number; z: number; width: number; depth: number}
  side: Side; height: number; thickness: number; inset: number; elevation: number; holes: Hole[]
  color: string; texture?: 'plaster' | 'brick'; opacity?: number; onClick?: (e: ThreeEvent<MouseEvent>) => void; onMenu?: (e: ThreeEvent<MouseEvent>) => void
}
function Wall({rect, side, height, thickness, inset, elevation, holes, color, texture, opacity = 1, onClick, onMenu}: WallProps) {
  const {a, length, angle} = sideFrame(rect, side)
  const solids = useMemo(() => wallSolids(length, height, holes), [length, height, holes])
  const normal = {north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0]}[side]
  const ox = a.x + normal[0] * inset, oz = a.z + normal[1] * inset
  const ghost = opacity < 1
  const map = texture && !ghost ? repeated(texture, length, height, 2) : undefined
  return <group position={[ox, elevation, oz]} rotation={[0, angle, 0]} onPointerDown={onClick} onContextMenu={onMenu}>
    {solids.map((s, i) => (
      <mesh key={i} position={[(s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2, 0]} castShadow={!ghost} receiveShadow={!ghost} raycast={ghost ? () => null : undefined}>
        <boxGeometry args={[s.u1 - s.u0, s.v1 - s.v0, thickness]}/>
        {ghost ? <primitive object={material(color, 'matte', {opacity})} attach="material"/> : <meshStandardMaterial color={color} map={map} roughness={0.88}/>}
      </mesh>
    ))}
    {!ghost && holes.map((h, i) => {
      const v1 = Math.min(h.v1, height)
      if (v1 <= h.v0) return null
      const w = h.u1 - h.u0, mid = (h.u0 + h.u1) / 2
      if (h.kind === 'window') return <group key={'h' + i}>
        <mesh position={[mid, (h.v0 + v1) / 2, 0]}><boxGeometry args={[w, v1 - h.v0, 0.03]}/><primitive object={material('#9CCFE3', 'glass')} attach="material"/></mesh>
        <mesh position={[mid, h.v0 + 0.03, 0]}><boxGeometry args={[w + 0.08, 0.06, thickness + 0.08]}/><primitive object={material('#F2F1EA')} attach="material"/></mesh>
        <mesh position={[mid, (h.v0 + v1) / 2, 0]}><boxGeometry args={[0.04, v1 - h.v0, 0.06]}/><primitive object={material('#F2F1EA')} attach="material"/></mesh>
      </group>
      if (h.kind === 'door') return <group key={'h' + i}>
        <mesh position={[h.u0 + 0.04, v1 / 2, (side === 'north' || side === 'west' ? 1 : 1) * 0.32]} rotation={[0, -1.1, 0]} castShadow>
          <boxGeometry args={[0.04, v1 - 0.02, w * 0.92]}/><primitive object={material('#8A5E3B', 'wood')} attach="material"/>
        </mesh>
        <mesh position={[mid, v1 + 0.03, 0]}><boxGeometry args={[w + 0.1, 0.06, thickness + 0.04]}/><primitive object={material('#5E4129', 'wood')} attach="material"/></mesh>
      </group>
      return null
    })}
  </group>
}

const SIDES: Side[] = ['north', 'south', 'east', 'west']

function exteriorHoles(b: Building, side: Side, floor: Floor, length: number): Hole[] {
  const holes: Hole[] = []
  if (floor.level === 0 && side === b.entranceSide) {
    const c = b.entranceOffset * length
    holes.push({u0: c - 1.4, u1: c + 1.4, v0: 0, v1: 2.6, kind: 'entrance'})
  }
  const bays = Math.floor(length / 3.2)
  for (let i = 0; i < bays; i++) {
    const c = (i + 0.5) * length / bays
    if (holes.some(h => h.kind === 'entrance' && c > h.u0 - 1 && c < h.u1 + 1)) continue
    holes.push({u0: c - 0.8, u1: c + 0.8, v0: 0.9, v1: Math.min(floor.height - 0.6, 2.2), kind: 'window'})
  }
  return holes
}

function roomHoles(room: Room, side: Side, length: number): Hole[] {
  const holes: Hole[] = []
  if (side === room.doorSide) { const c = Math.min(length - 0.6, Math.max(0.6, room.doorOffset * length)); holes.push({u0: c - 0.5, u1: c + 0.5, v0: 0, v1: 2.1, kind: 'door'}) }
  if (side === room.windowSide) {
    const n = Math.max(1, Math.floor(length / 2.6))
    for (let i = 0; i < n; i++) {
      const c = (i + 0.5) * length / n
      if (holes.some(h => Math.abs(c - (h.u0 + h.u1) / 2) < 1.4)) continue
      holes.push({u0: c - 0.7, u1: c + 0.7, v0: 0.9, v1: 2.1, kind: 'window'})
    }
  }
  return holes
}

interface FloorViewProps { b: Building; floor: Floor; elevation: number; mode: 'full' | 'ghost' | 'edit'; cutaway: number | null; rooms: Room[]; design: SchoolDesign; showLabels: boolean; selectedRoomIds: Set<string>; onRoom: (r: Room, e: ThreeEvent<MouseEvent>) => void; onRoomMenu: (r: Room, e: ThreeEvent<MouseEvent>) => void; onBuilding: (e: ThreeEvent<MouseEvent>) => void; onBuildingMenu: (e: ThreeEvent<MouseEvent>) => void; selected: boolean; showRooms: boolean; ceiling?: boolean }

const FloorView = memo(function FloorView({b, floor, elevation, mode, cutaway, rooms, design, showLabels, selectedRoomIds, onRoom, onRoomMenu, onBuilding, onBuildingMenu, selected, showRooms, ceiling = false}: FloorViewProps) {
  const ghost = mode === 'ghost'
  const wallH = cutaway ?? floor.height
  const exterior = useMemo(() => SIDES.map(side => {
    const {length} = sideFrame(b, side)
    return {side, holes: exteriorHoles(b, side, floor, length)}
  }), [b, floor])
  const slabMap = ghost ? undefined : repeated('concrete', b.width, b.depth, 3)
  return <group>
    {/* first person: a painted ceiling under the slab above (no light leaks, no bare concrete) */}
    {ceiling && <mesh position={[b.x, elevation + floor.height - 0.21, b.z]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
      <planeGeometry args={[b.width - 0.05, b.depth - 0.05]}/>
      <meshStandardMaterial color="#F6F3EC" roughness={0.95} emissive="#3B3833" emissiveIntensity={0.35}/>
    </mesh>}
    <mesh position={[b.x, elevation - 0.1, b.z]} receiveShadow={!ghost} castShadow={!ghost} onPointerDown={ghost ? undefined : onBuilding} onContextMenu={ghost ? undefined : onBuildingMenu} raycast={ghost ? () => null : undefined}>
      <boxGeometry args={[b.width, 0.2, b.depth]}/>
      {ghost ? <primitive object={material(b.color, 'matte', {opacity: 0.12})} attach="material"/> : <meshStandardMaterial map={slabMap} color={selected ? '#F6D9A8' : '#E4E0D6'} roughness={0.9}/>}
    </mesh>
    {exterior.map(({side, holes}) => <Wall key={side} rect={b} side={side} height={wallH} thickness={b.wallThickness} inset={b.wallThickness / 2} elevation={elevation} holes={holes}
      color={ghost ? b.color : selected ? '#F3C784' : b.color} texture="brick" opacity={ghost ? 0.12 : 1} onClick={ghost ? undefined : onBuilding} onMenu={ghost ? undefined : onBuildingMenu}/>)}
    {showRooms && !ghost && rooms.map(r => {
      const sel = selectedRoomIds.has(r.id)
      const roomWall = Math.min(wallH, floor.height - 0.25)
      return <group key={r.id}>
        <mesh position={[r.x, elevation + 0.012, r.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow onPointerDown={e => onRoom(r, e)} onContextMenu={e => onRoomMenu(r, e)}>
          <planeGeometry args={[r.width - 0.02, r.depth - 0.02]}/>
          <meshStandardMaterial map={repeated(r.floorMaterial === 'wood' ? 'wood' : r.floorMaterial === 'concrete' ? 'concrete' : 'tiles', r.width, r.depth, r.floorMaterial === 'wood' ? 2 : 1.2)} color={sel ? '#FCD9A0' : '#ffffff'} roughness={0.75}/>
        </mesh>
        {SIDES.map(side => { const {length} = sideFrame(r, side); return <Wall key={side} rect={r} side={side} height={roomWall} thickness={0.14} inset={0.07} elevation={elevation} holes={roomHoles(r, side, length)} color={sel ? '#F7C77E' : r.wallColor} onClick={e => onRoom(r, e)} onMenu={e => onRoomMenu(r, e)}/> })}
      </group>
    })}
    {mode === 'full' && floor.level === 0 && (() => {
      const p = wallPoint(b, b.entranceSide, b.entranceOffset)
      const v = {north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0]}[b.entranceSide]
      const along = b.entranceSide === 'north' || b.entranceSide === 'south'
      return <mesh position={[p.x + v[0] * 1.2, elevation + 2.9, p.z + v[1] * 1.2]} castShadow>
        <boxGeometry args={[along ? 4 : 2.4, 0.16, along ? 2.4 : 4]}/><primitive object={material('#B7AFA2')} attach="material"/>
      </mesh>
    })()}
  </group>
})

function Roof({b, elevation, onClick, onMenu, selected}: {b: Building; elevation: number; onClick: (e: ThreeEvent<MouseEvent>) => void; onMenu: (e: ThreeEvent<MouseEvent>) => void; selected: boolean}) {
  return <group onPointerDown={onClick} onContextMenu={onMenu}>
    <mesh position={[b.x, elevation + 0.1, b.z]} castShadow receiveShadow><boxGeometry args={[b.width + 0.3, 0.2, b.depth + 0.3]}/>
      <meshStandardMaterial map={repeated('roof', b.width, b.depth, 4)} color={selected ? '#F3C784' : b.roofColor} roughness={0.95}/></mesh>
    {SIDES.map(side => {
      const along = side === 'north' || side === 'south'
      const p = wallPoint(b, side, 0.5)
      return <mesh key={side} position={[p.x, elevation + 0.6, p.z]} castShadow><boxGeometry args={[along ? b.width + 0.3 : 0.2, 0.8, along ? 0.2 : b.depth + 0.3]}/><primitive object={material('#D9CDB6')} attach="material"/></mesh>
    })}
    <mesh position={[b.x, elevation + 0.25, b.z]}><boxGeometry args={[b.width - 0.6, 0.1, b.depth - 0.6]}/><primitive object={material(b.roofColor)} attach="material"/></mesh>
  </group>
}

/**
 * Draws every building for the active level:
 * level -1 = whole campus with roofs; level n = that floor editable, others ghosted or hidden.
 */
export function BuildingLayer({walk}: {walk: boolean}) {
  const design = useDesign(s => s.design)
  const level = useDesign(s => s.level)
  const ghostOn = useDesign(s => s.ghost)
  const cutawayOn = useDesign(s => s.cutaway)
  const labels = useDesign(s => s.labels)
  const view = useDesign(s => s.view)
  const selection = useDesign(s => s.selection)
  const select = useDesign(s => s.select)
  const tool = useDesign(s => s.tool)
  const setState = useDesign(s => s.set)
  const mode = useDesign(s => s.mode)
  const selectedRoomIds = useMemo(() => new Set(selection.filter(s => s.kind === 'room').map(s => s.id)), [selection])
  const selectedBuildings = useMemo(() => new Set(selection.filter(s => s.kind === 'building').map(s => s.id)), [selection])
  const pickable = tool === 'select'
  const labelList = useMemo<Label[]>(() => {
    if (!labels || walk) return []
    if (level < 0) return mode === 'simulation' ? [] : design.buildings.map(b => ({id: 'b-' + b.id, kind: 'building' as const, x: b.x, y: buildingHeight(b) + 1.2, z: b.z, title: b.name, sub: b.code + ' · ' + b.floors.length + ' floor' + (b.floors.length > 1 ? 's' : '')}))
    if (mode === 'simulation') return []
    const out: Label[] = []
    for (const b of design.buildings) {
      const f = b.floors.find(x => x.level === level); if (!f) continue
      let elevation = 0
      for (const x of sortedFloors(b)) { if (x.level >= level) break; elevation += x.height }
      for (const r of design.rooms.filter(x => x.floorId === f.id)) {
        const cap = roomCapacity(design, r)
        out.push({id: 'r-' + r.id, kind: 'room', x: r.x, y: elevation + 1.7, z: r.z, title: roomCode(design, r), sub: r.name,
          note: [r.standard ? r.standard + (r.section ? ' · ' + r.section : '') : '', cap ? cap + ' seats' : ''].filter(Boolean).join(' · ') || undefined, active: selectedRoomIds.has(r.id)})
      }
    }
    return out
  }, [design, level, labels, walk, mode, selectedRoomIds])
  usePublishLabels('buildings', labelList)
  return <group>{design.buildings.map(b => {
    const floors = sortedFloors(b)
    const onBuilding = (e: ThreeEvent<MouseEvent>) => { if (!pickable) return; pressEntity({kind: 'building', id: b.id}, e) }
    const onBuildingMenu = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); e.nativeEvent.preventDefault(); const x = e.nativeEvent.clientX, y = e.nativeEvent.clientY; requestMenu(() => { select({kind: 'building', id: b.id}); setState({menu: {x, y, target: {kind: 'building', id: b.id}}}) }) }
    const onRoom = (r: Room, e: ThreeEvent<MouseEvent>) => { if (!pickable) return; pressEntity({kind: 'room', id: r.id}, e) }
    const onRoomMenu = (r: Room, e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); e.nativeEvent.preventDefault(); const x = e.nativeEvent.clientX, y = e.nativeEvent.clientY; requestMenu(() => { select({kind: 'room', id: r.id}); setState({menu: {x, y, target: {kind: 'room', id: r.id}}}) }) }
    let y = 0
    const hasLevel = floors.some(f => f.level === level)
    const parts = floors.map(f => {
      const elevation = y
      y += f.height
      let fmode: 'full' | 'ghost' | 'edit' | 'hidden'
      if (level < 0 || walk) fmode = 'full'
      else if (!hasLevel) fmode = ghostOn ? 'ghost' : f.level === 0 ? 'full' : 'hidden'
      else if (f.level === level) fmode = 'edit'
      else if (f.level < level) fmode = ghostOn ? 'ghost' : 'hidden'
      else fmode = 'hidden'
      if (fmode === 'hidden') return null
      const showRooms = fmode === 'edit' || walk || mode === 'simulation'
      const cut = fmode === 'edit' && cutawayOn && !walk && view === '3d' ? 1.3 : fmode === 'edit' && view === '2d' ? 1.3 : null
      return <FloorView key={f.id} b={b} floor={f} elevation={elevation} mode={fmode === 'edit' ? 'edit' : fmode} cutaway={cut} design={design}
        rooms={design.rooms.filter(r => r.floorId === f.id)} showLabels={labels && fmode === 'edit' && !walk} selectedRoomIds={selectedRoomIds}
        onRoom={onRoom} onRoomMenu={onRoomMenu} onBuilding={onBuilding} onBuildingMenu={onBuildingMenu} selected={selectedBuildings.has(b.id)} showRooms={showRooms} ceiling={walk}/>
    })
    const showRoof = (level < 0 || walk) && mode !== 'simulation'
    return <group key={b.id}>
      {parts}
      {showRoof && <Roof b={b} elevation={buildingHeight(b)} onClick={onBuilding} onMenu={onBuildingMenu} selected={selectedBuildings.has(b.id)}/>}
    </group>
  })}</group>
}
