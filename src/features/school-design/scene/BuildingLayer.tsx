import {memo, useCallback, useEffect, useMemo} from 'react'
import {BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute} from 'three'
import type {ThreeEvent} from '@react-three/fiber'
import {seatsInRoom, useSameItems} from '../derived'
import {sameItems} from '../share'
import {buildingHeight, cutRect, roomCode, sortedFloors, type Rect} from '../geometry'
import {buildingBlocks, buildingEdges, entranceOf, footprintParts, innerCorners} from '../footprint'
import {SIDES, cutsWall, facades, openingsOnFloor, roomSideHoles, roomWall, sideAxes, wallObjectHoles, type Hole} from '../openings'
import {showsAll, useDesign} from '../store'
import {repeated, texture, type TextureKind} from '../textures'
import type {Building, DesignObject, Floor, RoofType, Room, SchoolDesign, Side, WallFinish, WindowStyle} from '../types'
import {material} from './materials'
import {wallSolids, type Solid} from '../wallSolids'
import {stairWells} from '../walk'
import {pressEntity, requestMenu} from './drag'
import {usePublishLabels, type Label} from './Labels'

/** How each wall material looks: texture, tile size in metres, roughness, metalness. */
const FINISH: Record<WallFinish, {map?: TextureKind; tile: number; rough: number; metal?: number}> = {
  brick: {map: 'brick', tile: 2, rough: 0.88}, plaster: {map: 'plaster', tile: 3, rough: 0.9}, tiles: {map: 'cladding', tile: 1.6, rough: 0.4},
  concrete: {map: 'concrete', tile: 3, rough: 0.92}, stone: {map: 'stone', tile: 2.4, rough: 0.9}, wood: {map: 'wood', tile: 2.4, rough: 0.7}, glass: {tile: 1, rough: 0.08, metal: 0.25},
}
const FLOOR_LOOK: Record<Room['floorMaterial'], {map: TextureKind; tile: number; rough: number; color: string}> = {
  tiles: {map: 'tiles', tile: 1.2, rough: 0.75, color: '#ffffff'}, wood: {map: 'wood', tile: 2, rough: 0.7, color: '#ffffff'}, concrete: {map: 'concrete', tile: 1.2, rough: 0.85, color: '#ffffff'},
  marble: {map: 'marble', tile: 2, rough: 0.22, color: '#ffffff'}, carpet: {map: 'weave', tile: 0.6, rough: 1, color: '#7F93A8'},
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
  edge: {side: Side; start: {x: number; z: number}; length: number}
  height: number; thickness: number; elevation: number; holes: Hole[]
  color: string; finish?: WallFinish; opacity?: number; win?: WindowStyle; band?: Building['base']; onClick?: (e: ThreeEvent<MouseEvent>) => void; onMenu?: (e: ThreeEvent<MouseEvent>) => void
}
function Wall({edge, height, thickness, elevation, holes, color, finish, opacity = 1, win, band, onClick, onMenu}: WallProps) {
  const {side, start: a, length} = edge, angle = side === 'north' || side === 'south' ? 0 : -Math.PI / 2
  const solids = useMemo(() => wallSolids(length, height, holes), [length, height, holes])
  const normal = {north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0]}[side]
  const ox = a.x + normal[0] * thickness / 2, oz = a.z + normal[1] * thickness / 2
  const ghost = opacity < 1, look = finish && FINISH[finish], glass = finish === 'glass'
  const map = look?.map && !ghost ? repeated(look.map, length, height, look.tile) : undefined
  // the band only covers the outside, so it stands a little in front of the wall
  const bandH = band && !ghost ? Math.min(band.height, height) : 0, out = (side === 'north' || side === 'east' ? -1 : 1) * thickness / 2
  const bands = useMemo(() => bandH ? wallSolids(length, bandH, holes) : [], [length, bandH, holes])
  return <group position={[ox, elevation, oz]} rotation={[0, angle, 0]} onPointerDown={onClick} onContextMenu={onMenu}>
    {solids.map((s, i) => (
      <mesh key={i} position={[(s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2, 0]} castShadow={!ghost && !glass} receiveShadow={!ghost} raycast={ghost ? () => null : undefined}>
        <WallBox s={s} length={length} height={height} thickness={glass ? thickness * 0.4 : thickness}/>
        {ghost ? <primitive object={material(color, 'matte', {opacity})} attach="material"/> : glass ? <primitive object={material(color, 'glass', {opacity: 0.55})} attach="material"/>
          : <meshStandardMaterial key={finish ?? ''} color={color} map={map} roughness={look?.rough ?? 0.88}/>}
      </mesh>
    ))}
    {glass && !ghost && solids.flatMap((s, i) => { const n = Math.max(1, Math.round((s.u1 - s.u0) / 1.5)), h = s.v1 - s.v0; return Array.from({length: n + 1}, (_, k) =>
      <mesh key={'m' + i + '-' + k} position={[s.u0 + 0.03 + k * (s.u1 - s.u0 - 0.06) / n, (s.v0 + s.v1) / 2, 0]} raycast={() => null}><boxGeometry args={[0.06, h, thickness * 0.6]}/><primitive object={material(win?.frame ?? '#3A4148', 'metal')} attach="material"/></mesh>) })}
    {bands.map((s, i) => <mesh key={'b' + i} position={[(s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2, out]} receiveShadow><WallBox s={s} length={length} height={bandH} thickness={0.05}/>
      <meshStandardMaterial key={band!.finish} color={band!.color} map={FINISH[band!.finish].map ? repeated(FINISH[band!.finish].map!, length, bandH, FINISH[band!.finish].tile) : undefined} roughness={FINISH[band!.finish].rough}/></mesh>)}
    {!ghost && holes.map((h, i) => {
      const v1 = Math.min(h.v1, height)
      if (v1 <= h.v0) return null
      const w = h.u1 - h.u0, mid = (h.u0 + h.u1) / 2
      if (h.kind === 'window') return <WindowPane key={'h' + i} w={w} mid={mid} v0={h.v0} v1={v1} t={thickness} style={win}/>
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

/** Glass and frame of an automatic window. */
function WindowPane({w, mid, v0, v1, t, style = {}}: {w: number; mid: number; v0: number; v1: number; t: number; style?: WindowStyle}) {
  const h = v1 - v0, y = (v0 + v1) / 2, model = style.model ?? 'grid', frame = material(style.frame ?? '#F2F1EA', model === 'grid' && !style.frame ? 'matte' : 'plastic')
  const bar = (key: string, x: number, yy: number, bw: number, bh: number, d = 0.07, z = 0) => <mesh key={key} position={[x, yy, z]} castShadow><boxGeometry args={[bw, bh, d]}/><primitive object={frame} attach="material"/></mesh>
  const uprights = model === 'plain' || model === 'tall' ? [] : model === 'ribbon' ? Array.from({length: Math.max(0, Math.round(w / 1.4) - 1)}, (_, i, n = Math.round(w / 1.4)) => mid - w / 2 + (i + 1) * w / n) : [mid]
  return <group>
    <mesh position={[mid, y, 0]}><boxGeometry args={[w, h, 0.03]}/><primitive object={material(style.glass ?? '#9CCFE3', 'glass', style.tint === undefined ? {} : {opacity: Math.min(0.98, Math.max(0.12, style.tint))})} attach="material"/></mesh>
    {bar('sill', mid, v0 + 0.03, w + 0.08, 0.06, t + 0.08)}
    {(style.model || style.frame) && <>{bar('top', mid, v1 - 0.03, w, 0.06)}{bar('l', mid - w / 2 + 0.03, y, 0.06, h)}{bar('r', mid + w / 2 - 0.03, y, 0.06, h)}</>}
    {uprights.map((x, i) => bar('u' + i, x, y, model === 'sliding' ? 0.07 : 0.04, h, 0.06))}
    {model === 'tall' && bar('mid', mid, v0 + h * 0.7, w, 0.05)}
  </group>
}

interface FloorViewProps { b: Building; floor: Floor; elevation: number; mode: 'full' | 'ghost' | 'edit'; cutaway: number | null; rooms: Room[]; /** doors and windows on this floor */ openings: DesignObject[]; /** only while inside, for the stair openings */ design: SchoolDesign | null; selectedRoomIds: Set<string>; onRoom: (r: Room, e: ThreeEvent<MouseEvent>) => void; onRoomMenu: (r: Room, e: ThreeEvent<MouseEvent>) => void; onPickBuilding: (b: Building, e: ThreeEvent<MouseEvent>) => void; onMenuBuilding: (b: Building, e: ThreeEvent<MouseEvent>) => void; selected: boolean; showRooms: boolean; inside: boolean }

const FloorView = memo(function FloorView({b, floor, elevation, mode, cutaway, rooms, openings: latest, design, selectedRoomIds, onRoom, onRoomMenu, onPickBuilding, onMenuBuilding, selected, showRooms, inside}: FloorViewProps) {
  const ghost = mode === 'ghost'
  const wallH = cutaway ?? floor.height
  const openings = useSameItems(latest)
  const onBuilding = (e: ThreeEvent<MouseEvent>) => onPickBuilding(b, e), onBuildingMenu = (e: ThreeEvent<MouseEvent>) => onMenuBuilding(b, e)
  const exterior = useMemo(() => facades(b, floor, openings), [b, floor, openings]), corners = useMemo(() => innerCorners(b), [b])
  // seen from inside, the floor is open where the stairs come up
  const wells = useMemo(() => design ? stairWells(design, b, elevation) : [], [design, b, elevation])
  const slabs = useMemo<Rect[]>(() => footprintParts(b).flatMap(p => cutRect(p, wells)), [b, wells])
  return <group>
    {slabs.map((p, i) => <mesh key={i} position={[p.x, elevation - 0.1, p.z]} receiveShadow={!ghost} castShadow={!ghost} onPointerDown={ghost ? undefined : onBuilding} onContextMenu={ghost ? undefined : onBuildingMenu} raycast={ghost ? () => null : undefined}>
      <boxGeometry args={[p.width, 0.2, p.depth]}/>
      {ghost ? <primitive object={material(b.color, 'matte', {opacity: 0.12})} attach="material"/> : <meshStandardMaterial map={repeated('concrete', p.width, p.depth, 3)} color={selected ? '#F6D9A8' : '#E4E0D6'} roughness={0.9}/>}
    </mesh>)}
    {inside && elevation > 0 && slabs.map((p, i) => <Ceiling key={'c' + i} r={p} y={elevation - 0.205}/>)}
    {exterior.map((e, i) => { const own = b.sideFinish?.[e.side], paint = own?.color ?? b.color; return <Wall key={i} edge={e} height={wallH} thickness={b.wallThickness} elevation={elevation} holes={e.holes} win={b.windows} band={floor.level === 0 ? b.base : undefined}
      color={ghost ? b.color : selected ? '#F3C784' : paint} finish={own?.finish ?? b.wallFinish ?? 'brick'} opacity={ghost ? 0.12 : 1} onClick={ghost ? undefined : onBuilding} onMenu={ghost ? undefined : onBuildingMenu}/> })}
    {!ghost && corners.map((c, i) => <mesh key={'k' + i} position={[c.x + c.sx * b.wallThickness / 2, elevation + wallH / 2, c.z + c.sz * b.wallThickness / 2]} castShadow><boxGeometry args={[b.wallThickness, wallH, b.wallThickness]}/><primitive object={material(b.color)} attach="material"/></mesh>)}
    {showRooms && !ghost && rooms.map(r => {
      const sel = selectedRoomIds.has(r.id)
      const clear = Math.min(r.ceilingHeight ?? Infinity, floor.height - 0.02), roomH = inside ? clear : Math.min(wallH, clear, floor.height - 0.25), t = roomWall(r), look = FLOOR_LOOK[r.floorMaterial] ?? FLOOR_LOOK.tiles
      return <group key={r.id}>
        {cutRect(r, wells).map((p, i) => <mesh key={i} position={[p.x, elevation + 0.012, p.z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow onPointerDown={e => onRoom(r, e)} onContextMenu={e => onRoomMenu(r, e)}>
          <planeGeometry args={[p.width - 0.02, p.depth - 0.02]}/>
          <meshStandardMaterial map={repeated(look.map, p.width, p.depth, look.tile)} color={sel ? '#FCD9A0' : look.color} roughness={look.rough}/>
        </mesh>)}
        {inside && r.ceilingHeight && clear < floor.height - 0.05 && <Ceiling r={r} y={elevation + clear}/>}
        {SIDES.map(side => <Wall key={side} edge={{side, ...sideAxes(r, side)}} height={roomH} thickness={t} elevation={elevation} holes={roomSideHoles(r, side, openings)} color={sel ? '#F7C77E' : r.wallColor} onClick={e => onRoom(r, e)} onMenu={e => onRoomMenu(r, e)}/>)}
      </group>
    })}
    {mode === 'full' && floor.level === 0 && b.canopy !== false && (() => {
      const p = entranceOf(b)
      const v = {north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0]}[b.entranceSide]
      const along = b.entranceSide === 'north' || b.entranceSide === 'south'
      return <mesh position={[p.x + v[0] * 1.2, elevation + 2.9, p.z + v[1] * 1.2]} castShadow>
        <boxGeometry args={[along ? 4 : 2.4, 0.16, along ? 2.4 : 4]}/><primitive object={material('#B7AFA2')} attach="material"/>
      </mesh>
    })()}
  </group>
}, (a, b) => (Object.keys(b) as (keyof FloorViewProps)[]).every(k => k === 'rooms' || k === 'openings' ? sameItems<unknown>(a[k], b[k]) : k === 'selectedRoomIds' ? a[k] === b[k] || b.rooms.every(r => a[k].has(r.id) === b[k].has(r.id)) : a[k] === b[k]))


/** Sloped roof over a rectangle, centred on its eaves: the slopes, and the wall triangles under them. */
function slopedRoof(type: RoofType, width: number, depth: number, rise: number): {slopes: BufferGeometry; ends: BufferGeometry | null} {
  const over = 0.45, turn = depth > width && type !== 'shed', w = (turn ? depth : width) / 2, d = (turn ? width : depth) / 2, W = w + over, D = d + over
  type P = [number, number, number]
  const build = (faces: P[][]) => {
    const pos: number[] = [], uv: number[] = []
    for (const f of faces) for (let i = 1; i < f.length - 1; i++) for (const p of [f[0], f[i], f[i + 1]]) {
      const q: P = turn ? [p[2], p[1], -p[0]] : p
      pos.push(...q)
      // the pattern runs up the slope
      const slopeX = Math.abs(f[0][2] - f[1][2]) > 0.01 && Math.abs(f[0][0] - f[1][0]) < 0.01
      uv.push((slopeX ? p[2] : p[0]) / 2, Math.hypot(slopeX ? p[0] : p[2], p[1]) / 2)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new Float32BufferAttribute(uv, 2)); g.computeVertexNormals()
    return g
  }
  const drop = -rise * over / d, y = rise
  if (type === 'shed') {
    const s = rise / (depth), lo = -s * over, hi = rise + s * over
    return {slopes: build([[[-W, lo, D], [W, lo, D], [W, hi, -D], [-W, hi, -D]], [[-W, lo - 0.12, D], [-W, hi - 0.12, -D], [W, hi - 0.12, -D], [W, lo - 0.12, D]]]),
      ends: build([[[-w, 0, d], [-w, rise, -d], [-w, 0, -d]], [[w, 0, d], [w, 0, -d], [w, rise, -d]], [[-w, 0, -d], [-w, rise, -d], [w, rise, -d], [w, 0, -d]]])}
  }
  if (type === 'hip') { const r = Math.max(0, w - d); return {slopes: build([[[-W, drop, D], [W, drop, D], [r, y, 0], [-r, y, 0]], [[W, drop, -D], [-W, drop, -D], [-r, y, 0], [r, y, 0]], [[W, drop, D], [W, drop, -D], [r, y, 0]], [[-W, drop, -D], [-W, drop, D], [-r, y, 0]], [[-W, drop, -D], [W, drop, -D], [W, drop, D], [-W, drop, D]]]), ends: null} }
  return {slopes: build([[[-W, drop, D], [W, drop, D], [W, y, 0], [-W, y, 0]], [[W, drop, -D], [-W, drop, -D], [-W, y, 0], [W, y, 0]]]), ends: build([[[w, 0, d], [w, 0, -d], [w, y, 0]], [[-w, 0, -d], [-w, 0, d], [-w, y, 0]]])}
}
function SlopedPart({r, b, elevation, color}: {r: Rect; b: Building; elevation: number; color: string}) {
  const type = b.roofType ?? 'gable', rise = b.roofRise ?? Math.min(4, Math.max(1.2, Math.min(r.width, r.depth) * 0.22))
  const g = useMemo(() => slopedRoof(type, r.width, r.depth, rise), [type, r.width, r.depth, rise])
  useEffect(() => () => { g.slopes.dispose(); g.ends?.dispose() }, [g])
  return <group position={[r.x, elevation, r.z]}>
    <mesh geometry={g.slopes} castShadow receiveShadow><RoofMaterial b={b} color={color} double/></mesh>
    {g.ends && <mesh geometry={g.ends} castShadow><meshStandardMaterial color={b.color} side={DoubleSide} roughness={0.9}/></mesh>}
  </group>
}
function RoofMaterial({b, color, size, double}: {b: Building; color: string; size?: [number, number]; double?: boolean}) {
  const f = b.roofFinish ?? 'roof', kind: TextureKind | undefined = f === 'metal' ? undefined : f === 'tiles' ? 'brick' : f
  return <meshStandardMaterial key={f} map={kind ? size ? repeated(kind, ...size, 4) : texture(kind) : undefined} color={color} roughness={f === 'metal' ? 0.35 : 0.95} metalness={f === 'metal' ? 0.6 : 0} side={double ? DoubleSide : undefined}/>
}

function Roof({b, elevation, onClick, onMenu, selected}: {b: Building; elevation: number; onClick: (e: ThreeEvent<MouseEvent>) => void; onMenu: (e: ThreeEvent<MouseEvent>) => void; selected: boolean}) {
  const color = selected ? '#F3C784' : b.roofColor, shaped = !!b.blocks?.length
  if (b.roofType && b.roofType !== 'flat') return <group onPointerDown={onClick} onContextMenu={onMenu}>{buildingBlocks(b).map((r, i) => <SlopedPart key={i} r={r} b={b} elevation={elevation} color={color}/>)}</group>
  const over = shaped ? 0 : 0.3
  return <group onPointerDown={onClick} onContextMenu={onMenu}>
    {footprintParts(b).map((p, i) => <mesh key={i} position={[p.x, elevation + 0.1, p.z]} castShadow receiveShadow><boxGeometry args={[p.width + over, 0.2, p.depth + over]}/><RoofMaterial b={b} color={color} size={[p.width, p.depth]}/></mesh>)}
    {buildingEdges(b).map((e, i) => {
      const along = e.dx === 1, x = e.start.x + e.dx * e.length / 2, z = e.start.z + e.dz * e.length / 2
      return <mesh key={'p' + i} position={[x, elevation + 0.6, z]} castShadow><boxGeometry args={[along ? e.length + 0.2 : 0.2, 0.8, along ? 0.2 : e.length + 0.2]}/><primitive object={material('#D9CDB6')} attach="material"/></mesh>
    })}
    {!shaped && <mesh position={[b.x, elevation + 0.25, b.z]}><boxGeometry args={[b.width - 0.6, 0.1, b.depth - 0.6]}/><RoofMaterial b={b} color={b.roofColor} size={[b.width, b.depth]}/></mesh>}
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
  const inside = useDesign(showsAll)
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
      {inside && footprintParts(b).map((p, i) => <Ceiling key={i} r={p} y={buildingHeight(b) - 0.005}/>)}
      {showRoof && <Roof b={b} elevation={buildingHeight(b)} onClick={e => onPickBuilding(b, e)} onMenu={e => onMenuBuilding(b, e)} selected={selectedBuildings.has(b.id)}/>}
    </group>
  })}</group>
}
