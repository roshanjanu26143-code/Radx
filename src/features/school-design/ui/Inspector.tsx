import {memo, useRef, useState} from 'react'
import {AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Copy, Crosshair, DoorOpen, Armchair, Eye, EyeOff, FlipVertical2, ImagePlus, X, Lock, Unlock, Group, LayoutTemplate, Plus, RotateCw, Rows3, Trash2, Ungroup, Wand2} from 'lucide-react'
import {alignObjects, applyTemplate, arrangeRows, duplicateBuilding, duplicateObjects, duplicateRoom, moveEntity, rotateBuilding90, saveTemplate, updateTemplateFromRoom} from '../actions'
import {ASSETS, assetOf, isSeatingBench} from '../assets'
import {setBenchSeats} from '../benches'
import {addRoomDoor, addRoomWindows, customExterior, EXTERIOR_STYLES, furnishByType, generateBoundary, gateSide, reshapeBuilding, roomsOutside, setModel} from '../campus'
import {SHAPES} from '../footprint'
import {roomFacts, seatsInRoom} from '../derived'
import {MAX_BENCH_SEATS, benchCapacity, benchNumbersFor} from '../examSync'
import {floorElevation, floorName, levelOf, locate, roomCode, roomTypeCanHostExams, ROOM_TYPES, sortedFloors} from '../geometry'
import {fitBuilding, isDoor, isWindow, makeOpeningsEditable, resizeRoom, roomWall} from '../openings'
import {useDesign} from '../store'
import type {Building, BuildingShape, DesignObject, Room, RoofType, Side, WallFinish, WindowModel, WingSide} from '../types'
import {validRoomNumber} from '../validation'
import {ColorField, IconButton, NumField, Section, SelectField, TextField} from './fields'
import {addFloorTo, copyFloor, deleteSelection, removeFloorOf, walkInside} from './commands'
import {chooseStyle} from './catalogue'
import {FLOOR_OPTIONS, OutlineGrid} from './StudioDialogs'

export interface StandardOption { name: string; sections: string[] }

const SIDES: {value: Side; label: string}[] = [{value: 'north', label: 'North (board wall)'}, {value: 'south', label: 'South'}, {value: 'east', label: 'East'}, {value: 'west', label: 'West'}]
const WINGS: {value: WingSide; label: string}[] = ['North Side', 'South Side', 'East Side', 'West Side'].map(v => ({value: v as WingSide, label: v}))

function useActions() {
  const change = useDesign(s => s.change)
  const select = useDesign(s => s.select)
  const notify = useDesign(s => s.notify)
  const level = useDesign(s => s.level)
  const focusOn = useDesign(s => s.focusOn)
  const set = useDesign(s => s.set)
  return {change, select, notify, level, focusOn, set}
}

function CampusInspector() {
  const design = useDesign(s => s.design)
  const {change} = useActions()
  const totals = {buildings: design.buildings.length, floors: design.buildings.reduce((s, b) => s + b.floors.length, 0), rooms: design.rooms.length,
    classrooms: design.rooms.filter(r => r.type === 'classroom').length, seats: design.rooms.reduce((s, r) => s + seatsInRoom(design, r), 0), objects: design.objects.length}
  return <>
    <Section title="Campus">
      <TextField label="Campus name" value={design.name} onChange={v => change(d => { d.name = v.trim() || d.name; d.campus.name = d.name })}/>
      <div className="sd-grid2">
        <NumField label="Land length" unit="m" value={design.campus.width} min={40} max={1000} step={5} onChange={v => change(d => { d.campus.width = v; if (d.objects.some(o => o.role === 'boundary')) generateBoundary(d) })}/>
        <NumField label="Land width" unit="m" value={design.campus.depth} min={40} max={1000} step={5} onChange={v => change(d => { d.campus.depth = v; if (d.objects.some(o => o.role === 'boundary')) generateBoundary(d) })}/>
      </div>
      <ColorField label="Ground tint" value={design.campus.groundColor} onChange={v => change(d => { d.campus.groundColor = v })}/>
    </Section>
    <BoundarySection/>
    <Section title="Summary">
      <dl className="sd-stats">
        <div><dt>Buildings</dt><dd>{totals.buildings}</dd></div><div><dt>Floors</dt><dd>{totals.floors}</dd></div>
        <div><dt>Rooms</dt><dd>{totals.rooms}</dd></div><div><dt>Classrooms</dt><dd>{totals.classrooms}</dd></div>
        <div><dt>Exam seats</dt><dd>{totals.seats}</dd></div><div><dt>Objects</dt><dd>{totals.objects}</dd></div>
      </dl>
      <p className="sd-hint">Select anything in the canvas, the hierarchy or the room list to edit it here.</p>
    </Section>
  </>
}

const MATERIALS: {value: WallFinish; label: string}[] = [{value: 'plaster', label: 'Paint'}, {value: 'brick', label: 'Brick'}, {value: 'tiles', label: 'Exterior tiles'}, {value: 'concrete', label: 'Concrete'}, {value: 'stone', label: 'Stone'}, {value: 'wood', label: 'Wood'}, {value: 'glass', label: 'Glass'}]
const WINDOW_MODELS: {value: WindowModel; label: string}[] = [{value: 'grid', label: 'Classic with bars'}, {value: 'plain', label: 'Plain glass'}, {value: 'sliding', label: 'Sliding'}, {value: 'tall', label: 'Tall'}, {value: 'ribbon', label: 'Long band'}]

function BoundarySection() {
  const design = useDesign(s => s.design), {change} = useActions(), wall = design.objects.find(o => o.role === 'boundary' && o.asset === 'boundary_wall'), gate = design.objects.find(o => o.asset === 'gate' && !o.buildingId), side = gateSide(design)
  if (!wall) return <Section title="Compound wall"><p className="sd-hint">A wall around the land with one main gate.</p><div className="sd-actions"><button type="button" onClick={() => change(d => { generateBoundary(d) })}><Plus size={13}/> Build the compound wall</button></div></Section>
  const along = side === 'north' || side === 'south', len = along ? design.campus.width : design.campus.depth, at = gate ? ((along ? gate.x : gate.z) + len / 2) / len : 0.5
  return <Section title="Compound wall">
    <div className="sd-grid2">
      <SelectField label="Main gate side" value={side} options={(['north', 'south', 'east', 'west'] as Side[]).map(v => ({value: v, label: v[0].toUpperCase() + v.slice(1)}))} onChange={v => change(d => { d.objects = d.objects.filter(o => !(o.role === 'boundary' && o.asset === 'gate')); generateBoundary(d, {side: v, offset: 0.5}) })}/>
      <NumField label="Gate position" unit="%" value={Math.round(at * 100)} min={5} max={95} step={5} onChange={v => change(d => { generateBoundary(d, {offset: v / 100}) })}/>
      <NumField label="Wall height" unit="m" value={wall.height} min={0.5} max={6} step={0.1} onChange={v => change(d => { generateBoundary(d, {height: v}) })}/>
      <SelectField label="Wall material" value={(wall.texture ?? '') as string} options={[{value: '', label: 'Paint'}, {value: 'brick', label: 'Brick'}, {value: 'concrete', label: 'Concrete'}, {value: 'paving', label: 'Stone'}, {value: 'tiles', label: 'Tiles'}]} onChange={v => change(d => { d.objects.forEach(o => { if (o.role === 'boundary' && o.asset === 'boundary_wall') o.texture = (v || undefined) as DesignObject['texture'] }) })}/>
      <ColorField label="Wall colour" value={wall.color ?? '#C9BFAE'} onChange={v => change(d => { d.objects.forEach(o => { if (o.role === 'boundary' && o.asset === 'boundary_wall') o.color = v }) })}/>
    </div></Section>
}

/** Everything about the outside of a building. */
function ExteriorSections({b, upd}: {b: Building; upd: (fn: (x: Building) => void) => void}) {
  const [side, setSide] = useState<Side>('south'), win = b.windows ?? {}, own = b.sideFinish?.[side], finish = b.wallFinish ?? 'brick'
  const setWin = (p: Partial<NonNullable<Building['windows']>>) => upd(x => { x.windows = {...x.windows, ...p} })
  return <>
    <Section title="Outside walls">
      <div className="sd-style-row" role="group" aria-label="Ready styles">{EXTERIOR_STYLES.map(s => <button key={s.id} type="button" title={s.label} onClick={() => chooseStyle(s.id)}><i style={{background: s.color, borderBottomColor: s.base?.color ?? s.color, borderTopColor: s.roofColor}}/>{s.label}</button>)}</div>
      <div className="sd-grid2">
        <SelectField label="Material" value={finish} options={MATERIALS} onChange={v => upd(x => { x.wallFinish = v })}/>
        <ColorField label="Colour" value={b.color} onChange={v => upd(x => { x.color = v })}/>
        <SelectField label="Lower part" value={b.base?.finish ?? ''} options={[{value: '' as WallFinish, label: 'Same as the wall'}, ...MATERIALS.filter(m => m.value !== 'glass')]} onChange={v => upd(x => { if (v) x.base = {finish: v, color: x.base?.color ?? '#9C8E7C', height: x.base?.height ?? 0.9}; else delete x.base })}/>
        {b.base && <><ColorField label="Lower part colour" value={b.base.color} onChange={v => upd(x => { x.base!.color = v })}/><NumField label="Lower part height" unit="m" value={b.base.height} min={0.2} max={3} step={0.1} onChange={v => upd(x => { x.base!.height = v })}/></>}
      </div>
      <div className="sd-grid2">
        <SelectField label="Different on one side" value={side} options={(['south', 'north', 'east', 'west'] as Side[]).map(v => ({value: v, label: v[0].toUpperCase() + v.slice(1) + ' side' + (b.sideFinish?.[v] ? ' ●' : '')}))} onChange={setSide}/>
        <SelectField label="Material there" value={own?.finish ?? ''} options={[{value: '' as WallFinish, label: 'Same as the others'}, ...MATERIALS]} onChange={v => upd(x => { const all = {...x.sideFinish}; if (v) all[side] = {finish: v, color: all[side]?.color ?? x.color}; else delete all[side]; if (Object.keys(all).length) x.sideFinish = all; else delete x.sideFinish })}/>
        {own && <ColorField label="Colour there" value={own.color} onChange={v => upd(x => { x.sideFinish = {...x.sideFinish, [side]: {finish: own.finish, color: v}} })}/>}
      </div>
    </Section>
    <Section title="Outside windows">
      <label className="sd-check"><input type="checkbox" checked={!b.plainWalls} onChange={e => upd(x => { x.plainWalls = !e.target.checked || undefined })}/><span>Automatic windows and entrance</span></label>
      {!b.plainWalls && <div className="sd-grid2">
        <SelectField label="Window model" value={win.model ?? 'grid'} options={WINDOW_MODELS} onChange={v => setWin({model: v})}/>
        <NumField label="Window width" unit="m" value={win.width ?? 1.6} min={0.5} max={6} step={0.1} disabled={win.model === 'ribbon'} onChange={v => setWin({width: v})}/>
        <NumField label="Window height" unit="m" value={win.height ?? 1.4} min={0.4} max={4} step={0.1} onChange={v => setWin({height: v})}/>
        <NumField label="Height above floor" unit="m" value={win.sill ?? 0.9} min={0} max={3} step={0.1} onChange={v => setWin({sill: v})}/>
        <NumField label="Distance between" unit="m" value={win.spacing ?? 3.2} min={1} max={12} step={0.2} disabled={win.model === 'ribbon'} onChange={v => setWin({spacing: v})}/>
        <ColorField label="Frame colour" value={win.frame ?? '#F2F1EA'} onChange={v => setWin({frame: v})}/>
        <ColorField label="Glass colour" value={win.glass ?? '#9CCFE3'} onChange={v => setWin({glass: v})}/>
        <Range label="Glass transparency" value={1 - (win.tint ?? 0.35)} onChange={v => setWin({tint: Math.round((1 - v) * 100) / 100})}/>
      </div>}
    </Section>
    <Section title="Roof and entrance">
      <div className="sd-grid2">
        <SelectField label="Roof" value={b.roofType ?? 'flat'} options={[{value: 'flat', label: 'Flat'}, {value: 'gable', label: 'Gable'}, {value: 'hip', label: 'Hip'}, {value: 'shed', label: 'Sloped to one side'}] as {value: RoofType; label: string}[]} onChange={v => upd(x => { x.roofType = v; if (v !== 'flat' && !x.roofFinish) x.roofFinish = 'tiles' })}/>
        <SelectField label="Roof material" value={(b.roofFinish ?? '') as string} options={[{value: '', label: 'Standard'}, {value: 'tiles', label: 'Roof tiles'}, {value: 'metal', label: 'Metal sheets'}, {value: 'concrete', label: 'Concrete'}]} onChange={v => upd(x => { x.roofFinish = (v || undefined) as Building['roofFinish'] })}/>
        <ColorField label="Roof colour" value={b.roofColor} onChange={v => upd(x => { x.roofColor = v })}/>
        {b.roofType && b.roofType !== 'flat' && <NumField label="Roof rise" unit="m" value={b.roofRise ?? Math.min(4, Math.min(b.width, b.depth) * 0.2)} min={0.4} max={12} step={0.2} onChange={v => upd(x => { x.roofRise = v })}/>}
        <SelectField label="Entrance side" value={b.entranceSide} options={SIDES.map(s => ({...s, label: s.label.split(' ')[0]}))} onChange={v => upd(x => { x.entranceSide = v })}/>
        <NumField label="Entrance position" unit="%" value={Math.round(b.entranceOffset * 100)} min={5} max={95} step={5} onChange={v => upd(x => { x.entranceOffset = v / 100 })}/>
      </div>
      <label className="sd-check"><input type="checkbox" checked={b.canopy !== false} onChange={e => upd(x => { x.canopy = e.target.checked ? undefined : false })}/><span>Canopy over the entrance</span></label>
      {!customExterior(b) && <p className="sd-hint">Drag a material from the toolbox onto the building to change its walls quickly.</p>}
    </Section>
  </>
}
function Range({label, value, onChange}: {label: string; value: number; onChange: (v: number) => void}) {
  return <label className="sd-field"><span>{label}</span><input type="range" min={0} max={1} step={0.05} value={value} onChange={e => onChange(Number(e.target.value))}/></label>
}

function ShapeSection({b}: {b: Building}) {
  const {change, notify, set} = useActions()
  const apply = (shape: BuildingShape, blocks?: Building['blocks']) => {
    let out = 0
    change(d => { const x = d.buildings.find(y => y.id === b.id)!; reshapeBuilding(x, shape, {blocks}); out = roomsOutside(d, x).length })
    if (out) notify(out + ' room(s) now stand outside the new shape. Move them, or press Undo.')
  }
  return <Section title="Shape">
    <SelectField label="Building shape" value={b.shape ?? 'rect'} options={SHAPES.map(s => ({value: s.value, label: s.label}))} onChange={v => apply(v, v === 'custom' ? b.blocks ?? [{x0: 0, z0: 0, x1: 1, z1: 1}] : undefined)}/>
    {b.shape === 'custom' && b.blocks && <OutlineGrid value={b.blocks} onChange={v => apply('custom', v)}/>}
    {b.shape && b.shape !== 'rect' && <button type="button" className="sd-link" onClick={() => set({level: -1})}>See it on the campus</button>}
  </Section>
}

function BuildingInspector({b}: {b: Building}) {
  const design = useDesign(s => s.design)
  const level = useDesign(s => s.level)
  const {change, select, notify, set, focusOn} = useActions()
  const upd = (fn: (x: Building) => void) => change(d => { const t = d.buildings.find(x => x.id === b.id); if (t) fn(t) })
  const move = (x: number, z: number) => change(d => { const t = d.buildings.find(v => v.id === b.id)!; const dx = x - t.x, dz = z - t.z; t.x = x; t.z = z; d.rooms.filter(r => r.buildingId === t.id).forEach(r => { r.x += dx; r.z += dz }); d.objects.filter(o => o.buildingId === t.id).forEach(o => { o.x += dx; o.z += dz }) })
  const floors = sortedFloors(b)
  return <>
    <Section title="Building" actions={<span className="sd-badge">{b.code}</span>}>
      <TextField label="Name" value={b.name} onChange={v => upd(x => { x.name = v.trim() || x.name })}/>
      <div className="sd-grid2">
        <TextField label="Building code" mono value={b.code} title="Used in room IDs, e.g. BLK-A-GF-101" onChange={v => {
          const code = v.trim().toUpperCase()
          if (!/^[A-Z0-9-]{1,12}$/.test(code)) { notify('Building code must be 1–12 capital letters, digits or dashes.'); return }
          if (design.buildings.some(x => x.id !== b.id && x.code === code)) { notify(code + ' is already used by another building.'); return }
          upd(x => { x.code = code })
        }}/>
        <SelectField label="Wing" value={b.wing} options={WINGS} onChange={v => upd(x => { x.wing = v })}/>
      </div>
      <div className="sd-grid2">
        <NumField label="Position X" unit="m" value={b.x} step={0.5} onChange={v => move(v, b.z)}/>
        <NumField label="Position Z" unit="m" value={b.z} step={0.5} onChange={v => move(b.x, v)}/>
        <NumField label="Width" unit="m" value={b.width} min={4} max={300} step={0.5} disabled={!!b.fitRooms} onChange={v => upd(x => { x.width = v })}/>
        <NumField label="Depth" unit="m" value={b.depth} min={4} max={300} step={0.5} disabled={!!b.fitRooms} onChange={v => upd(x => { x.depth = v })}/>
        <NumField label="Outer wall thickness" unit="m" value={b.wallThickness} min={0.1} max={0.6} step={0.05} onChange={v => change(d => { const x = d.buildings.find(y => y.id === b.id); if (x) { x.wallThickness = v; fitBuilding(d, x.id) } })}/>
      </div>
      <label className="sd-check"><input type="checkbox" checked={!!b.fitRooms} onChange={e => change(d => { const x = d.buildings.find(y => y.id === b.id); if (x) { x.fitRooms = e.target.checked || undefined; fitBuilding(d, x.id) } })}/><span>Outline follows the rooms</span></label>
    </Section>
    <ShapeSection b={b}/>
    <Section title={'Floors (' + floors.length + ')'} actions={<button type="button" className="sd-link" onClick={() => addFloorTo(b.id)}><Plus size={13}/> Add floor</button>}>
      <ul className="sd-floor-list">
        {floors.map(f => <li key={f.id} className={f.level === level ? 'is-active' : ''}>
          <button type="button" onClick={() => set({level: f.level})}>{f.name}</button>
          <span>{design.rooms.filter(r => r.floorId === f.id).length} rooms · +{floorElevation(b, f.id).toFixed(1)} m</span>
          <NumField label="Height" unit="m" value={f.height} min={2.4} max={8} step={0.1} onChange={v => upd(x => { const t = x.floors.find(y => y.id === f.id); if (t) t.height = v })}/>
          <span className="sd-floor-tools"><IconButton icon={<Copy size={13}/>} label={'Duplicate ' + f.name} onClick={() => copyFloor(b.id, f.level)}/><IconButton icon={<Trash2 size={13}/>} danger disabled={floors.length < 2} label={'Remove ' + f.name} onClick={() => removeFloorOf(b.id, f.level)}/></span>
        </li>)}
      </ul>
    </Section>
    <ExteriorSections b={b} upd={upd}/>
    <div className="sd-actions sd-actions-main">
      <button type="button" onClick={() => focusOn(b.x, b.z, 0, Math.max(b.width, b.depth))}><Crosshair size={13}/> Focus</button>
      <button type="button" onClick={() => change(d => rotateBuilding90(d, b.id))}><RotateCw size={13}/> Rotate 90°</button>
      <button type="button" onClick={() => { let res: ReturnType<typeof duplicateBuilding> = ''; change(d => { res = duplicateBuilding(d, b.id) }); if (typeof res === 'string') notify(res); else select(res) }}><Copy size={13}/> Duplicate building</button>
      <button type="button" className="is-danger" onClick={() => deleteSelection([{kind: 'building', id: b.id}])}><Trash2 size={13}/> Delete</button>
    </div>
  </>
}

function RoomInspector({r, standards, strengths}: {r: Room; standards: StandardOption[]; strengths: Map<string, number>}) {
  const design = useDesign(s => s.design)
  const {change, select, notify, focusOn, set} = useActions()
  const [tplName, setTplName] = useState('Standard classroom')
  const upd = (fn: (x: Room) => void) => change(d => { const t = d.rooms.find(x => x.id === r.id); if (t) fn(t) })
  const b = design.buildings.find(x => x.id === r.buildingId)
  const floor = b?.floors.find(f => f.id === r.floorId)
  const code = roomCode(design, r)
  const cap = seatsInRoom(design, r)
  const benches = roomFacts(design, r.id).benches
  const students = r.standard ? strengths.get(r.standard + '|' + r.section) ?? 0 : 0
  const sectionOptions = standards.find(s => s.name === r.standard)?.sections ?? []
  const template = design.templates.find(t => t.id === r.templateId)
  const lvl = levelOf(design, r)
  const move = (x: number, z: number) => change(d => moveEntity(d, {kind: 'room', id: r.id}, x, z, lvl))
  const resize = (p: {width?: number; depth?: number}) => change(d => { const t = d.rooms.find(x => x.id === r.id); if (t) resizeRoom(d, t, {x: t.x, z: t.z, width: p.width ?? t.width, depth: p.depth ?? t.depth}) })
  const builtIn = r.doorSide !== 'none' || r.windowSide !== 'none'
  return <>
    <Section title="Room" actions={<span className="sd-badge is-mono">{code}</span>}>
      <div className="sd-room-meta"><span>{b?.name ?? '—'}</span><span>{floor?.name ?? '—'}</span><span>{r.examRoomId ? 'Linked to exam rooms' : 'Not yet synced'}</span></div>
      <div className="sd-grid2">
        <TextField label="Room number" mono value={r.number} onChange={v => {
          if (!validRoomNumber(v)) { notify('Room number may use letters, digits and dashes (max 10).'); return }
          const clash = design.rooms.some(x => x.id !== r.id && x.buildingId === r.buildingId && x.floorId === r.floorId && x.number === v.trim())
          if (clash) { notify('Room ' + v + ' already exists on this floor.'); return }
          upd(x => { x.number = v.trim() })
        }}/>
        <SelectField label="Room type" value={r.type} options={ROOM_TYPES.map(t => ({value: t.value, label: t.label}))} onChange={v => upd(x => { x.type = v; x.examAvailable = roomTypeCanHostExams(v) ? x.examAvailable : false })}/>
      </div>
      <TextField label="Room name" value={r.name} onChange={v => upd(x => { x.name = v.trim() || x.name })}/>
      <TextField label="Room ID override" mono value={r.codeOverride ?? ''} placeholder={[b?.code, floor ? ['GF', 'FF', 'SF', 'TF'][floor.level] ?? floor.level + 'F' : '', r.number].join('-')}
        title="Leave empty to use the generated ID. Imported rooms keep their old exam room name here." onChange={v => {
          const val = v.trim()
          if (val && design.rooms.some(x => x.id !== r.id && roomCode(design, x) === val)) { notify('Room ID ' + val + ' is already used.'); return }
          upd(x => { x.codeOverride = val || undefined })
        }}/>
      <div className="sd-grid2">
        <NumField label="Position X" unit="m" value={r.x} step={0.25} onChange={v => move(v, r.z)}/>
        <NumField label="Position Z" unit="m" value={r.z} step={0.25} onChange={v => move(r.x, v)}/>
        <NumField label="Width" unit="m" value={r.width} min={2} max={60} step={0.25} onChange={v => resize({width: v})}/>
        <NumField label="Length" unit="m" value={r.depth} min={2} max={60} step={0.25} onChange={v => resize({depth: v})}/>
        <NumField label="Ceiling height" unit="m" value={r.ceilingHeight ?? floor?.height ?? 3.4} min={2.1} max={floor?.height ?? 8} step={0.1} onChange={v => upd(x => { x.ceilingHeight = v >= (floor?.height ?? 8) ? undefined : v })}/>
        <SelectField label="Floor finish" value={r.floorMaterial} options={FLOOR_OPTIONS} onChange={v => upd(x => { x.floorMaterial = v })}/>
        <NumField label="Wall thickness" unit="m" value={roomWall(r)} min={0.05} max={0.6} step={0.01} onChange={v => upd(x => { x.wallThickness = v })}/>
        <ColorField label="Wall colour" value={r.wallColor} onChange={v => upd(x => { x.wallColor = v })}/>
      </div>
      <p className="sd-hint">Floor area {(r.width * r.depth).toFixed(1)} m², inside {((r.width - 2 * roomWall(r)) * (r.depth - 2 * roomWall(r))).toFixed(1)} m².</p>
      {builtIn ? <div className="sd-actions"><button type="button" onClick={() => { let n = 0; change(d => { const t = d.rooms.find(x => x.id === r.id); if (t) n = makeOpeningsEditable(d, t) }); notify(n + ' doors and windows can now be moved, resized or deleted one by one.') }}><DoorOpen size={13}/> Make doors and windows editable</button></div>
        : <p className="sd-hint">Doors and windows are separate objects. Click one on the plan to change it.</p>}
    </Section>
    <Section title="Furniture">
      {r.type === 'classroom' || benches.length > 0 ? <p className="sd-hint">{benches.length ? benches.length + ' benches, ' + cap + ' seats.' : 'No benches yet.'}</p> : null}
      <div className="sd-actions">
        <button type="button" className="is-primary" onClick={() => set({dialog: {kind: 'benches', roomId: r.id}})}><Armchair size={13}/> {benches.length ? 'Change benches' : 'Set up benches'}</button>
        <button type="button" onClick={() => { let n = 0; change(d => { n = furnishByType(d, d.rooms.find(x => x.id === r.id)!) }); notify(n ? n + ' pieces of furniture added to ' + r.name + '.' : r.name + ' already has its usual furniture.') }}><Wand2 size={13}/> Add usual furniture</button>
        <button type="button" onClick={() => { let ok = false; change(d => { ok = addRoomDoor(d, d.rooms.find(x => x.id === r.id)!) }); notify(ok ? 'Door added.' : 'There is no free wall for another door.') }}><DoorOpen size={13}/> Add a door</button>
        <button type="button" onClick={() => { let n = 0; change(d => { n = addRoomWindows(d, d.rooms.find(x => x.id === r.id)!) }); notify(n ? n + ' windows added.' : 'This room has windows on every free outside wall, or no outside wall.') }}><Plus size={13}/> Add windows</button>
        {benches.length > 0 && <button type="button" title="Number benches 1, 2, 3… from the front-left. Published exam seating keeps its saved snapshot." onClick={() => useDesign.getState().askConfirm('Renumber the benches in ' + code + ' front to back? Saved draft seat plans that use the old numbers should be generated again.', () => {
          change(d => { d.objects.forEach(o => { if (o.roomId === r.id) o.benchNumber = undefined }); const nums = benchNumbersFor(d, r.id); d.objects.forEach(o => { if (nums.has(o.id)) o.benchNumber = nums.get(o.id) }) })
          notify('Benches in ' + code + ' renumbered. Save to update Seat Allotment.')
        }, {title: 'Renumber benches?', confirmLabel: 'Renumber'})}><Rows3 size={13}/> Renumber benches</button>}
      </div>
    </Section>
    <Section title="Academic assignment">
      <div className="sd-grid2">
        <SelectField label="Standard" value={r.standard} options={[{value: '', label: 'Not assigned'}, ...standards.map(s => ({value: s.name, label: s.name}))]} onChange={v => upd(x => { x.standard = v; x.section = '' })}/>
        <SelectField label="Section" value={r.section} disabled={!r.standard} options={[{value: '', label: r.standard ? 'Choose section' : '—'}, ...sectionOptions.map(s => ({value: s, label: s}))]} onChange={v => upd(x => { x.section = v })}/>
      </div>
      <dl className="sd-stats">
        <div><dt>Capacity</dt><dd>{cap}</dd></div>
        <div><dt>Benches</dt><dd>{benches.length}</dd></div>
        <div><dt>Students in section</dt><dd className={students > cap && cap > 0 ? 'is-warn' : ''}>{r.standard ? students : '—'}</dd></div>
      </dl>
      {students > cap && cap > 0 && <p className="sd-hint is-warn">The section has {students - cap} more student(s) than seats in this room.</p>}
      {!benches.length && <NumField label="Capacity without benches" value={r.manualCapacity ?? 0} min={0} max={500} step={1} onChange={v => upd(x => { x.manualCapacity = v || undefined })}/>}
      <label className="sd-check"><input type="checkbox" checked={r.examAvailable} disabled={!roomTypeCanHostExams(r.type)} onChange={e => upd(x => { x.examAvailable = e.target.checked })}/>
        <span>Available for examinations{!roomTypeCanHostExams(r.type) ? ' (not for this room type)' : ''}</span></label>
    </Section>
    <Section title="Master template" closed>
      {template ? <p className="sd-hint">Uses <b>{template.name}</b> v{r.templateVersion ?? 1}{(r.templateVersion ?? 0) < template.version ? ' (update available)' : ''}{r.customized ? ' · customised, so template updates skip it' : ''}.</p> : <p className="sd-hint">Save this room's layout as a master template and reuse it in other classrooms.</p>}
      <div className="sd-actions">
        <TextField label="Template name" value={tplName} onChange={setTplName}/>
        <button type="button" onClick={() => { change(d => { saveTemplate(d, r.id, tplName.trim() || 'Classroom template') }); notify('Template saved from ' + code + '.') }}><LayoutTemplate size={13}/> Save as new template</button>
        {template && <button type="button" onClick={() => useDesign.getState().askConfirm('Replace template “' + template.name + '” with this room’s furniture? Linked rooms are only changed when you push the update.', () => { change(d => updateTemplateFromRoom(d, template.id, r.id)); notify(template.name + ' updated to v' + (template.version + 1) + '. Push it to other rooms from Checks in the toolbox.') }, {title: 'Update the template?', confirmLabel: 'Update'})}><LayoutTemplate size={13}/> Update template from room</button>}
      </div>
      {design.templates.length > 0 && <SelectField label="Apply template to this room" value="" options={[{value: '', label: 'Choose a template…'}, ...design.templates.map(t => ({value: t.id, label: t.name + ' (v' + t.version + ')'}))]}
        onChange={id => { if (id) useDesign.getState().askConfirm('Replace the furniture in ' + code + ' with this template? You can undo this.', () => { change(d => { applyTemplate(d, id, [r.id]) }); notify('Template applied to ' + code + '.') }, {title: 'Apply the template?', confirmLabel: 'Apply'}) }}/>}
    </Section>
    <div className="sd-actions sd-actions-main">
      <button type="button" onClick={() => { set({level: lvl}); focusOn(r.x, r.z, floorElevation(b, r.floorId), Math.max(r.width, r.depth)) }}><Crosshair size={13}/> Focus</button>
      <button type="button" onClick={() => walkInside(r)}><Eye size={13}/> Walk inside</button>
      <button type="button" onClick={() => { let res: ReturnType<typeof duplicateRoom> = ''; change(d => { res = duplicateRoom(d, r.id, lvl) }); if (typeof res === 'string') notify(res); else select(res) }}><Copy size={13}/> Duplicate</button>
      <button type="button" className="is-danger" onClick={() => deleteSelection([{kind: 'room', id: r.id}])}><Trash2 size={13}/> Delete</button>
    </div>
  </>
}

const FINISHES = [{value: 'matte', label: 'Matte paint'}, {value: 'wood', label: 'Wood'}, {value: 'metal', label: 'Metal'}, {value: 'plastic', label: 'Plastic'}, {value: 'glass', label: 'Glass'}, {value: 'fabric', label: 'Fabric'}]
const TEXTURES = [{value: 'wood', label: 'Wood grain'}, {value: 'concrete', label: 'Concrete'}, {value: 'brick', label: 'Brick'}, {value: 'tiles', label: 'Tiles'}, {value: 'plaster', label: 'Plaster'}, {value: 'paving', label: 'Paving stone'}, {value: 'grass', label: 'Grass'}, {value: 'roof', label: 'Roof tiles'}]

const SIGNS: Record<string, string> = {school_name_board: 'School name on the board', logo_board: 'Letters when there is no logo', direction_sign: 'Text on the sign', notice_board: 'Text on the board'}
const VARIANTS = [ASSETS.filter(a => isWindow(a.key) && a.key !== 'ventilator'), ASSETS.filter(a => isDoor(a.key)), ASSETS.filter(a => ['bench2', 'bench3', 'bench_wood', 'bench_modern', 'desk_single'].includes(a.key)), ASSETS.filter(a => ['tree', 'conifer', 'palm'].includes(a.key)), ASSETS.filter(a => ['ceiling_light', 'tube_light', 'pendant_light'].includes(a.key)), ASSETS.filter(a => ['street_light', 'garden_light', 'flood_light'].includes(a.key))]
/** Settings only some objects have: another model, words and pictures on signs, glass. */
function ObjectExtras({o, upd}: {o: DesignObject; upd: (fn: (x: DesignObject) => void) => void}) {
  const file = useRef<HTMLInputElement>(null), family = VARIANTS.find(v => v.some(a => a.key === o.asset)), a = assetOf(o.asset), glass = (isWindow(o.asset) || isDoor(o.asset)) && a.parts.some(p => p.f === 'glass')
  const picture = async (f: File) => {
    const url = URL.createObjectURL(f), img = new Image()
    try {
      img.src = url; await img.decode()
      const k = Math.min(1, 256 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      const data = c.toDataURL('image/png'), small = data.length > 90000 ? c.toDataURL('image/jpeg', 0.8) : data
      upd(x => { x.image = small })
    } catch { useDesign.getState().notify('This picture could not be opened. Use a PNG or JPG file.') } finally { URL.revokeObjectURL(url) }
  }
  return <>
    {family && <SelectField label="Model" value={o.asset} disabled={!!o.locked} options={[...(family.some(v => v.key === o.asset) ? [] : [{value: o.asset, label: a.label}]), ...family.map(v => ({value: v.key, label: v.label}))]} onChange={v => upd(x => { const seats = x.seats; setModel(x, v); if (seats && isSeatingBench(v) && v !== 'desk_single') setBenchSeats(x, Math.max(2, seats)) })}/>}
    {SIGNS[o.asset] && <TextField label={SIGNS[o.asset]} value={o.text ?? ''} placeholder="Type here" onChange={v => upd(x => { x.text = v.trim().slice(0, 80) || undefined })}/>}
    {o.asset === 'logo_board' && <div className="sd-actions"><button type="button" onClick={() => file.current?.click()}><ImagePlus size={13}/> {o.image ? 'Change the logo' : 'Add the school logo'}</button>{o.image && <button type="button" onClick={() => upd(x => { x.image = undefined })}><X size={13}/> Remove</button>}<input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void picture(f); e.target.value = '' }}/></div>}
    {glass && <div className="sd-grid2"><ColorField label="Glass colour" value={o.glass ?? '#9CCFE3'} onChange={v => upd(x => { x.glass = v })}/><Range label="Glass transparency" value={1 - (o.glassTint ?? 0.35)} onChange={v => upd(x => { x.glassTint = Math.round((1 - v) * 100) / 100 })}/></div>}
  </>
}

function ObjectInspector({o}: {o: DesignObject}) {
  const design = useDesign(s => s.design)
  const {change, select, notify, level} = useActions()
  const a = assetOf(o.asset)
  const upd = (fn: (x: DesignObject) => void, relocate = false) => change(d => {
    const t = d.objects.find(x => x.id === o.id); if (!t) return
    fn(t)
    const room = d.rooms.find(rr => rr.id === t.roomId); if (room?.templateId) room.customized = true
    if (relocate) { const b = d.buildings.find(bb => bb.id === t.buildingId); const lvl = b?.floors.find(f => f.id === t.floorId)?.level ?? Math.max(0, level); Object.assign(t, {buildingId: undefined, floorId: undefined, roomId: undefined}, locate(d, t.x, t.z, lvl)) }
  })
  const b = design.buildings.find(x => x.id === o.buildingId)
  const floor = b?.floors.find(f => f.id === o.floorId)
  const roomsOnFloor = design.rooms.filter(r => r.floorId === o.floorId)
  const room = design.rooms.find(r => r.id === o.roomId)
  const mainFinish = a.parts.find(p => p.c === 'main')?.f ?? 'matte'
  return <>
    <Section title={a.label} actions={<span className="sd-badge">{a.category}</span>}>
      <TextField label="Object name" value={o.name} onChange={v => upd(x => { x.name = v.trim() || x.name })}/>
      <div className="sd-grid3">
        <NumField disabled={!!o.locked} label="X" unit="m" value={o.x} step={0.1} onChange={v => upd(x => { x.x = v }, true)}/>
        <NumField disabled={!!o.locked} label="Y" unit="m" value={o.y} step={0.05} min={0} max={20} title="Height above the floor" onChange={v => upd(x => { x.y = v })}/>
        <NumField disabled={!!o.locked} label="Z" unit="m" value={o.z} step={0.1} onChange={v => upd(x => { x.z = v }, true)}/>
        <NumField disabled={!!o.locked} label={o.asset === 'wall' ? 'Length' : 'Width'} unit="m" value={o.width} min={0.05} max={200} step={0.05} onChange={v => upd(x => { x.width = v })}/>
        <NumField disabled={!!o.locked} label="Height" unit="m" value={o.height} min={0.02} max={60} step={0.05} onChange={v => upd(x => { x.height = v })}/>
        <NumField disabled={!!o.locked} label={o.asset === 'wall' ? 'Thickness' : 'Depth'} unit="m" value={o.depth} min={0.02} max={200} step={0.05} onChange={v => upd(x => { x.depth = v })}/>
      </div>
      <div className="sd-grid2">
        <NumField disabled={!!o.locked} label="Rotation" unit="°" value={o.rotation} step={15} onChange={v => upd(x => { x.rotation = ((v % 360) + 360) % 360 })}/>
        <NumField disabled={!!o.locked} label="Scale" unit="×" value={1} step={0.1} min={0.1} max={10} title="Scales width, height and depth together" onChange={v => upd(x => { x.width *= v; x.height *= v; x.depth *= v })}/>
        <ColorField label="Colour" value={o.color ?? a.color} onChange={v => upd(x => { x.color = v })}/>
        <SelectField label="Material" value={(o.finish ?? '') as string} options={[{value: '', label: 'Default (' + mainFinish + ')'}, ...FINISHES]}
          onChange={v => upd(x => { x.finish = (v || undefined) as DesignObject['finish'] })}/>
        <SelectField label="Texture" value={(o.texture ?? '') as string} options={[{value: '', label: 'None'}, ...TEXTURES]}
          onChange={v => upd(x => { x.texture = (v || undefined) as DesignObject['texture'] })}/>
      </div>
      <ObjectExtras o={o} upd={upd}/>
      <div className="sd-prop-toggles">
        <button type="button" className={o.hidden ? '' : 'is-on'} onClick={() => upd(x => { x.hidden = !x.hidden || undefined })} title="Show or hide this object in the scene">{o.hidden ? <EyeOff size={13}/> : <Eye size={13}/>} {o.hidden ? 'Hidden' : 'Visible'}</button>
        <button type="button" className={o.locked ? 'is-on' : ''} onClick={() => upd(x => { x.locked = !x.locked || undefined })} title="Locked objects cannot be moved, resized or deleted">{o.locked ? <Lock size={13}/> : <Unlock size={13}/>} {o.locked ? 'Locked' : 'Unlocked'}</button>
      </div>
      {isSeatingBench(o.asset) && o.asset !== 'desk_single' && o.asset !== 'exam_chair_desk' && <SelectField label="Seats on bench" value={String(benchCapacity(o))} options={Array.from({length: MAX_BENCH_SEATS}, (_, i) => ({value: String(i + 1), label: i ? i + 1 + ' seats' : '1 seat'}))}
        onChange={v => upd(x => setBenchSeats(x, Number(v)))}/>}
      {isSeatingBench(o.asset) && <details className="sd-more"><summary>Exam seating of this bench</summary><ExamBenchFields o={o} upd={upd}/></details>}
      <SelectField label="Room assignment" value={o.roomId ?? ''} options={[{value: '', label: b ? 'Corridor / no room' : 'Campus (outside buildings)'}, ...roomsOnFloor.map(r => ({value: r.id, label: roomCode(design, r) + ' · ' + r.name}))]}
        onChange={v => upd(x => { const target = design.rooms.find(r => r.id === v); if (target) { x.x = target.x; x.z = target.z; x.roomId = target.id; x.buildingId = target.buildingId; x.floorId = target.floorId } else x.roomId = undefined })}/>
      <p className="sd-hint">{b ? b.name + ' · ' + (floor?.name ?? '') : 'Campus grounds'}{room ? ' · ' + roomCode(design, room) : ''}{o.benchNumber ? ' · Bench ' + o.benchNumber : ''}{o.groupId ? ' · grouped' : ''}</p>
    </Section>
    <div className="sd-actions sd-actions-main">
      <button type="button" disabled={!!o.locked} onClick={() => upd(x => { x.rotation = (x.rotation + 90) % 360 })}><RotateCw size={13}/> Rotate 90°</button>
      {isDoor(o.asset) && <button type="button" disabled={!!o.locked} onClick={() => upd(x => { x.rotation = (x.rotation + 180) % 360 })}><FlipVertical2 size={13}/> Open the other way</button>}
      <button type="button" onClick={() => { let sel: ReturnType<typeof duplicateObjects> = []; change(d => { sel = duplicateObjects(d, [o], 0.6, 0.6, Math.max(0, level)) }); useDesign.getState().set({selection: sel}) }}><Copy size={13}/> Duplicate</button>
      <button type="button" className="is-danger" disabled={!!o.locked} title={o.locked ? 'Unlock to delete' : 'Delete (Delete key)'} onClick={() => deleteSelection([{kind: 'object', id: o.id}])}><Trash2 size={13}/> Delete</button>
    </div>
  </>
}

/** Exam identity and availability of a seating bench: what Seat Allotment, charts and slips read. */
function ExamBenchFields({o, upd}: {o: DesignObject; upd: (fn: (x: DesignObject) => void) => void}) {
  const seats = benchCapacity(o)
  const off = new Set(o.unavailableSeats ?? []), held = new Set(o.reservedSeats ?? [])
  const flip = (list: 'unavailableSeats' | 'reservedSeats', n: number) => upd(x => { const set = new Set(x[list] ?? []); if (set.has(n)) set.delete(n); else set.add(n); x[list] = set.size ? [...set].sort((a, b) => a - b) : undefined })
  return <div className="sd-exam-bench">
    <div className="sd-grid2">
      <TextField label="Bench ID (exam charts)" value={o.benchLabel ?? ''} placeholder={o.benchNumber ? String(o.benchNumber) : 'Set on save'} title="Shown as BENCH <ID> on invigilator charts and student slips. Empty = bench number."
        onChange={v => upd(x => { x.benchLabel = v.trim().slice(0, 12) || undefined })}/>
      <label className="sd-check"><input type="checkbox" checked={!o.unavailable} onChange={e => upd(x => { x.unavailable = !e.target.checked || undefined })}/><span>Available for exams</span></label>
    </div>
    {!o.unavailable && seats > 1 && <div className="sd-seat-toggles" role="group" aria-label="Seats usable for exams">
      <span>Usable seats</span>
      {Array.from({length: seats}, (_, i) => i + 1).map(n => <button key={n} type="button" className={off.has(n) ? '' : 'is-on'} title={'Seat ' + n + ' of ' + seats + (off.has(n) ? ' · not used for exams' : ' · used for exams')}
        onClick={() => flip('unavailableSeats', n)}>Seat {n}</button>)}
    </div>}
    {!o.unavailable && <div className="sd-seat-toggles is-reserve" role="group" aria-label="Reserved seats">
      <span>Reserved</span>
      {Array.from({length: seats}, (_, i) => i + 1).filter(n => !off.has(n)).map(n => <button key={n} type="button" aria-pressed={held.has(n)} className={held.has(n) ? 'is-on' : ''} title="Automatic seating leaves reserved seats free" onClick={() => flip('reservedSeats', n)}>Seat {n}</button>)}
    </div>}
  </div>
}

function MultiInspector() {
  const selection = useDesign(s => s.selection)
  const design = useDesign(s => s.design)
  const {change, notify, select} = useActions()
  const [perRow, setPerRow] = useState(5)
  const ids = selection.filter(s => s.kind === 'object').map(s => s.id)
  const grouped = design.objects.filter(o => ids.includes(o.id) && o.groupId)
  const al = (how: Parameters<typeof alignObjects>[2]) => change(d => alignObjects(d, ids, how))
  return <>
    <Section title={selection.length + ' items selected'}>
      <p className="sd-hint">{ids.length} object(s){selection.length > ids.length ? ' and ' + (selection.length - ids.length) + ' room/building(s)' : ''}. Shift-click adds or removes items.</p>
      {ids.length > 1 && <>
        <div className="sd-toolrow" role="group" aria-label="Align">
          <IconButton icon={<AlignStartVertical size={15}/>} label="Align left" onClick={() => al('left')}/>
          <IconButton icon={<AlignCenterVertical size={15}/>} label="Align centres (X)" onClick={() => al('centerX')}/>
          <IconButton icon={<AlignEndVertical size={15}/>} label="Align right" onClick={() => al('right')}/>
          <IconButton icon={<AlignStartHorizontal size={15}/>} label="Align front" onClick={() => al('top')}/>
          <IconButton icon={<AlignCenterHorizontal size={15}/>} label="Align centres (Z)" onClick={() => al('centerZ')}/>
          <IconButton icon={<AlignEndHorizontal size={15}/>} label="Align back" onClick={() => al('bottom')}/>
        </div>
        <div className="sd-actions">
          <button type="button" onClick={() => al('distributeX')}>Distribute across</button>
          <button type="button" onClick={() => al('distributeZ')}>Distribute along</button>
        </div>
        <div className="sd-grid2">
          <NumField label="Per row" value={perRow} min={1} max={20} step={1} onChange={setPerRow}/>
          <button type="button" className="sd-inline-btn" onClick={() => change(d => arrangeRows(d, ids, perRow, 0.6, 0.45))}><Rows3 size={13}/> Arrange in rows</button>
        </div>
      </>}
    </Section>
    <div className="sd-actions sd-actions-main">
      {ids.length > 1 && <button type="button" onClick={() => { change(d => { const g = 'grp-' + Date.now().toString(36); d.objects.forEach(o => { if (ids.includes(o.id)) o.groupId = g }) }); notify(ids.length + ' objects grouped.') }}><Group size={13}/> Group</button>}
      {grouped.length > 0 && <button type="button" onClick={() => { change(d => { d.objects.forEach(o => { if (ids.includes(o.id)) o.groupId = undefined }) }); notify('Ungrouped.') }}><Ungroup size={13}/> Ungroup</button>}
      <button type="button" onClick={() => { const objs = design.objects.filter(o => ids.includes(o.id)); let sel: ReturnType<typeof duplicateObjects> = []; change(d => { sel = duplicateObjects(d, objs, 1, 1, Math.max(0, useDesign.getState().level)) }); useDesign.getState().set({selection: sel}) }}><Copy size={13}/> Duplicate</button>
      <button type="button" className="is-danger" onClick={() => deleteSelection()}><Trash2 size={13}/> Delete</button>
    </div>
  </>
}

export default memo(function Inspector({standards, strengths}: {standards: StandardOption[]; strengths: Map<string, number>}) {
  const selection = useDesign(s => s.selection)
  const design = useDesign(s => s.design)
  let body = <CampusInspector/>
  if (selection.length > 1) body = <MultiInspector/>
  else if (selection.length === 1) {
    const s = selection[0]
    if (s.kind === 'building') { const b = design.buildings.find(x => x.id === s.id); if (b) body = <BuildingInspector key={b.id} b={b}/> }
    if (s.kind === 'room') { const r = design.rooms.find(x => x.id === s.id); if (r) body = <RoomInspector key={r.id} r={r} standards={standards} strengths={strengths}/> }
    if (s.kind === 'object') { const o = design.objects.find(x => x.id === s.id); if (o) body = <ObjectInspector key={o.id} o={o}/> }
  }
  return <aside className="sd-inspector" aria-label="Property inspector"><div className="sd-panel-head"><h3>{selection.length ? 'Properties' : 'Campus settings'}</h3><button type="button" className="sd-link" aria-label="Close the properties" title="Close (Esc)" onClick={() => useDesign.getState().set({selection: [], campusPanel: false})}><X size={15}/></button></div><div className="sd-inspector-scroll">{body}</div></aside>
})
