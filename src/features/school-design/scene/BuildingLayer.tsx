import {memo, useCallback, useEffect, useMemo} from 'react'
import {BoxGeometry} from 'three'
import type {ThreeEvent} from '@react-three/fiber'
import {seatsInRoom, useSameItems} from '../derived'
import {sameItems} from '../share'
import {buildingHeight, cutRect, roomCode, sortedFloors, wallPoint, type Rect} from '../geometry'
import {SIDES, cutsWall, facadeHoles, openingsOnFloor, roomSideHoles, roomWall, wallObjectHoles, type Hole} from '../openings'
import {isInside, useDesign} from '../store'
import {repeated} from '../textures'
import type {Building, DesignObject, Floor, Room, SchoolDesign, Side} from '../types'
import {material} from './materials'
import {wallSolids, type Solid} from '../wallSolids'
import {stairWells} from '../walk'
import {pressEntity, requestMenu} from './drag'
import {usePublishLabels, type Label} from './Labels'

/** Frame of one side of a rectangle: start point, direction and length. u runs left to right seen from outside. */
function sideFrame(r: {x: number; z: number; width: number; depth: number}, side: Side) {
  const a = wallPoint(r, side, 0)
  const length = side === 'north' || side === 'south' ? r.width : r.depth
  const angle = side === 'north' || side === 'south' ? 0 : -Math.PI / 2
  return {a, length, angle}
}

/** Box for one solid piece of a wall. Its texture continues over the pieces, so bricks keep their size around openings. */
function WallBox({s, length, height, thickness}: {s: Solid; length: number; height: number; thickness: number}) {
  const {u0, u1, v0, v1} = s
  const geometry = useMemo(() => {
    const g = new BoxGeometry(u1 - u0, v1 - v0, thickness), p = g.attributes.position, uv = g.attributes.uv, mid = (u0 + u1) / 2, up = (v0 + v1) / 2
    // vertices 0-7: ends of the wall, 8-15: top and bottom, 16-23: the two faces
    for (let i = 0; i < 24; i++) uv.setXY(i, (i < 8 ? p.getZ(i) : mid + p.getX(i)) / length, (i >= 8 && i < 16 ? p.getZ(i) : up + p.getY(i)) / height)
    return g
  }, [u0, u1, v0, v1, length, height, thickness])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <primitive object={geometry} attach="geometry"/>
}

/** White ceiling under a slab, only seen from inside. */
const Ceiling = ({r, y}: {r: Rect; y: number}) => <mesh position={[r.x, y, r.z]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
  <planeGeometry args={[r.width, r.depth]}/><meshStandardMaterial color="#F4F2EC" emissive="#F4F2EC" emissiveIntensity={0.32} roughness={0.95}/></mesh>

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
        <WallBox s={s} length={length} height={height} thickness={thickness}/>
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
        {/* leaf standing open into the room, hinged at the left jamb */}
        <mesh position={[h.u0 + 0.03 + w * 0.12, v1 / 2, (side === 'north' || side === 'east' ? 1 : -1) * w * 0.44]} rotation={[0, side === 'north' || side === 'east' ? 0.27 : -0.27, 0]} castShadow>
          <boxGeometry args={[0.04, v1 - 0.02, w * 0.92]}/><primitive object={material('#8A5E3B', 'wood')} attach="material"/>
        </mesh>
        <mesh position={[mid, v1 + 0.03, 0]}><boxGeometry args={[w + 0.1, 0.06, thickness + 0.04]}/><primitive object={material('#5E4129', 'wood')} attach="material"/></mesh>
      </group>
      return null
    })}
  </group>
}

interface FloorViewProps { b: Building; floor: Floor; elevation: number; mode: 'full' | 'ghost' | 'edit'; cutaway: number | null; rooms: Room[]; /** doors and windows on this floor */ openings: DesignObject[]; /** only while inside, for the stair openings */ design: SchoolDesign | null; selectedRoomIds: Set<string>; onRoom: (r: Room, e: ThreeEvent<MouseEvent>) => void; onRoomMenu: (r: Room, e: ThreeEvent<MouseEvent>) => void; onPickBuilding: (b: Building, e: ThreeEvent<MouseEvent>) => void; onMenuBuilding: (b: Building, e: ThreeEvent<MouseEvent>) => void; selected: boolean; showRooms: boolean; inside: boolean }

const FloorView = memo(function FloorView({b, floor, elevation, mode, cutaway, rooms, openings: latest, design, selectedRoomIds, onRoom, onRoomMenu, onPickBuilding, onMenuBuilding, selected, showRooms, inside}: FloorViewProps) {
  const ghost = mode === 'ghost'
  const wallH = cutaway ?? floor.height
  const openings = useSameItems(latest)
  const onBuilding = (e: ThreeEvent<MouseEvent>) => onPickBuilding(b, e), onBuildingMenu = (e: ThreeEvent<MouseEvent>) => onMenuBuilding(b, e)
  const exterior = useMemo(() => SIDES.map(side => ({side, holes: facadeHoles(b, side, floor, openings)})), [b, floor, openings])
  // seen from inside, the floor is open where the stairs come up
  const wells = useMemo(() => design ? stairWells(design, b, elevation) : [], [design, b, elevation])
  const slabs = useMemo<Rect[]>(() => cutRect(b, wells), [b, wells])
  return <group>
    {slabs.map((p, i) => <mesh key={i} position={[p.x, elevation - 0.1, p.z]} receiveShadow={!ghost} castShadow={!ghost} onPointerDown={ghost ? undefined : onBuilding} onContextMenu={ghost ? undefined : onBuildingMenu} raycast={ghost ? () => null : undefined}>
      <boxGeometry args={[p.width, 0.2, p.depth]}/>
      {ghost ? <primitive object={material(b.color, 'matte', {opacity: 0.12})} attach="material"/> : <meshStandardMaterial map={repeated('concrete', p.width, p.depth, 3)} color={selected ? '#F6D9A8' : '#E4E0D6'} roughness={0.9}/>}
    </mesh>)}
    {inside && elevation > 0 && slabs.map((p, i) => <Ceiling key={'c' + i} r={p} y={elevation - 0.205}/>)}
    {exterior.map(({side, holes}) => <Wall key={side} rect={b} side={side} height={wallH} thickness={b.wallThickness} inset={b.wallThickness / 2} elevation={elevation} holes={holes}
      color={ghost ? b.color : selected ? '#F3C784' : b.color} texture="brick" opacity={ghost ? 0.12 : 1} onClick={ghost ? undefined : onBuilding} onMenu={ghost ? undefined : onBuildingMenu}/>)}
    {showRooms && !ghost && rooms.map(r => {
      const sel = selectedRoomIds.has(r.id)
      const roomH = inside ? floor.height - 0.02 : Math.min(wallH, floor.height - 0.25), t = roomWall(r)
      return <group key={r.id}>
        {cutRect(r, wells).map((p, i) => <mesh key={i} position={[p.x, elevation + 0.012, p.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow onPointerDown={e => onRoom(r, e)} onContextMenu={e => onRoomMenu(r, e)}>
          <planeGeometry args={[p.width - 0.02, p.depth - 0.02]}/>
          <meshStandardMaterial map={repeated(r.floorMaterial === 'wood' ? 'wood' : r.floorMaterial === 'concrete' ? 'concrete' : 'tiles', p.width, p.depth, r.floorMaterial === 'wood' ? 2 : 1.2)} color={sel ? '#FCD9A0' : '#ffffff'} roughness={0.75}/>
        </mesh>)}
        {SIDES.map(side => <Wall key={side} rect={r} side={side} height={roomH} thickness={t} inset={t / 2} elevation={elevation} holes={roomSideHoles(r, side, openings)} color={sel ? '#F7C77E' : r.wallColor} onClick={e => onRoom(r, e)} onMenu={e => onRoomMenu(r, e)}/>)}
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
}, (a, b) => (Object.keys(b) as (keyof FloorViewProps)[]).every(k => k === 'rooms' || k === 'openings' ? sameItems<unknown>(a[k], b[k]) : k === 'selectedRoomIds' ? a[k] === b[k] || b.rooms.every(r => a[k].has(r.id) === b[k].has(r.id)) : a[k] === b[k]))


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

/** Free-standing walls, with their door and window openings cut out. */
export function WallObjects({items, cut, onPick, onMenu}: {items: {o: DesignObject; elevation: number}[]; cut: number | null; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void}) {
  const objects = useDesign(s => s.design.objects)
  const openings = useSameItems(useMemo(() => objects.filter(o => o.floorId && cutsWall(o.asset)), [objects]))
  return <>{items.map(p => <WallObject key={p.o.id} o={p.o} elevation={p.elevation} cut={cut} openings={openings} onPick={onPick} onMenu={onMenu}/>)}</>
}
const WallObject = memo(function WallObject({o, elevation, cut, openings, onPick, onMenu}: {o: DesignObject; elevation: number; cut: number | null; openings: DesignObject[]; onPick: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void; onMenu: (o: DesignObject, e: ThreeEvent<MouseEvent>) => void}) {
    const h = Math.min(o.height, cut ?? Infinity)
    const holes = wallObjectHoles(o, openings.filter(x => x.floorId === o.floorId))
    return <group position={[o.x, elevation + o.y, o.z]} rotation={[0, o.rotation * Math.PI / 180, 0]} onPointerDown={e => onPick(o, e)} onContextMenu={e => { e.stopPropagation(); e.nativeEvent.preventDefault(); onMenu(o, e) }}>
      {wallSolids(o.width, h, holes).map((s, i) => <mesh key={i} position={[(s.u0 + s.u1) / 2 - o.width / 2, (s.v0 + s.v1) / 2, 0]} castShadow receiveShadow>
        <WallBox s={s} length={o.width} height={h} thickness={o.depth}/><meshStandardMaterial color={o.color ?? '#EFE7D8'} map={o.texture ? repeated(o.texture, o.width, o.height, 2) : undefined} roughness={0.88}/>
      </mesh>)}
    </group>
})

/**
 * Draws every building for the active level:
 * level -1 = whole campus with roofs; level n = that floor editable, others ghosted or hidden.
 */
export function BuildingLayer() {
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
  const inspect = useDesign(s => s.inspect)
  const inside = useDesign(isInside)
  const selectedRoomIds = useMemo(() => new Set(selection.filter(s => s.kind === 'room').map(s => s.id)), [selection])
  const selectedBuildings = useMemo(() => new Set(selection.filter(s => s.kind === 'building').map(s => s.id)), [selection])
  const pickable = tool === 'select' && !inside
  const labelList = useMemo<Label[]>(() => {
    if (!labels || inside) return []
    if (level < 0) return mode !== 'design' ? [] : design.buildings.map(b => ({id: 'b-' + b.id, kind: 'building' as const, x: b.x, y: buildingHeight(b) + 1.2, z: b.z, title: b.name, sub: b.code + ' · ' + b.floors.length + ' floor' + (b.floors.length > 1 ? 's' : '')}))
    if (mode !== 'design' || inspect) return []
    const out: Label[] = []
    for (const b of design.buildings) {
      const f = b.floors.find(x => x.level === level); if (!f) continue
      let elevation = 0
      for (const x of sortedFloors(b)) { if (x.level >= level) break; elevation += x.height }
      for (const r of design.rooms.filter(x => x.floorId === f.id)) {
        const cap = seatsInRoom(design, r)
        out.push({id: 'r-' + r.id, kind: 'room', x: r.x, y: elevation + 1.7, z: r.z, title: roomCode(design, r), sub: r.name,
          note: [r.standard ? r.standard + (r.section ? ' · ' + r.section : '') : '', cap ? cap + ' seats' : ''].filter(Boolean).join(' · ') || undefined, active: selectedRoomIds.has(r.id)})
      }
    }
    return out
  }, [design, level, labels, mode, inspect, inside, selectedRoomIds])
  usePublishLabels('buildings', labelList)
  const onPickBuilding = useCallback((b: Building, e: ThreeEvent<MouseEvent>) => { if (pickable) pressEntity({kind: 'building', id: b.id}, e) }, [pickable])
  const onMenuBuilding = useCallback((b: Building, e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); e.nativeEvent.preventDefault(); const x = e.nativeEvent.clientX, y = e.nativeEvent.clientY; requestMenu(() => { select({kind: 'building', id: b.id}); setState({menu: {x, y, target: {kind: 'building', id: b.id}}}) }) }, [select, setState])
  const onRoom = useCallback((r: Room, e: ThreeEvent<MouseEvent>) => { if (pickable) pressEntity({kind: 'room', id: r.id}, e) }, [pickable])
  const onRoomMenu = useCallback((r: Room, e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); e.nativeEvent.preventDefault(); const x = e.nativeEvent.clientX, y = e.nativeEvent.clientY; requestMenu(() => { select({kind: 'room', id: r.id}); setState({menu: {x, y, target: {kind: 'room', id: r.id}}}) }) }, [select, setState])
  return <group>{design.buildings.map(b => {
    const floors = sortedFloors(b)
    let y = 0
    const hasLevel = floors.some(f => f.level === level)
    const parts = floors.map(f => {
      const elevation = y
      y += f.height
      let fmode: 'full' | 'ghost' | 'edit' | 'hidden'
      if (level < 0 || inside) fmode = 'full'
      else if (!hasLevel) fmode = ghostOn ? 'ghost' : f.level === 0 ? 'full' : 'hidden'
      else if (f.level === level) fmode = 'edit'
      else if (f.level < level) fmode = ghostOn ? 'ghost' : 'hidden'
      else fmode = 'hidden'
      if (fmode === 'hidden') return null
      const showRooms = fmode === 'edit' || mode !== 'design' || inside
      const cut = inspect ? null : fmode === 'edit' && cutawayOn && view === '3d' ? 1.3 : fmode === 'edit' && view === '2d' ? 1.3 : null
      return <FloorView key={f.id} b={b} floor={f} elevation={elevation} mode={fmode === 'edit' ? 'edit' : fmode} cutaway={cut} openings={openingsOnFloor(design, f.id)} design={inside ? design : null}
        rooms={design.rooms.filter(r => r.floorId === f.id)} selectedRoomIds={selectedRoomIds}
        onRoom={onRoom} onRoomMenu={onRoomMenu} onPickBuilding={onPickBuilding} onMenuBuilding={onMenuBuilding} selected={selectedBuildings.has(b.id)} showRooms={showRooms} inside={inside}/>
    })
    const showRoof = inside || level < 0 && mode === 'design'
    return <group key={b.id}>
      {parts}
      {inside && <Ceiling r={b} y={buildingHeight(b) - 0.005}/>}
      {showRoof && <Roof b={b} elevation={buildingHeight(b)} onClick={e => onPickBuilding(b, e)} onMenu={e => onMenuBuilding(b, e)} selected={selectedBuildings.has(b.id)}/>}
    </group>
  })}</group>
}
