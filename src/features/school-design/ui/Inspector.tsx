import {memo, useState} from 'react'
import {AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Copy, Crosshair, DoorOpen, Eye, EyeOff, FlipVertical2, Lock, Unlock, Group, LayoutTemplate, Plus, RotateCw, Rows3, Trash2, Ungroup, Wand2} from 'lucide-react'
import {addFloor, alignObjects, applyTemplate, arrangeRows, autoBenches, deleteEntities, duplicateBuilding, duplicateFloor, duplicateObjects, duplicateRoom, furnishRoom, removeTopFloor, moveEntity, rotateBuilding90, saveTemplate, updateTemplateFromRoom} from '../actions'
import {assetOf, isSeatingBench} from '../assets'
import {roomFacts, seatsInRoom} from '../derived'
import {MAX_BENCH_SEATS, benchCapacity, benchNumbersFor} from '../examSync'
import {floorElevation, floorName, levelOf, locate, roomCode, roomTypeCanHostExams, ROOM_TYPES, sortedFloors} from '../geometry'
import {fitBuilding, isDoor, makeOpeningsEditable, resizeRoom, roomWall} from '../openings'
import {useDesign} from '../store'
import type {Building, DesignObject, Room, Side, WingSide} from '../types'
import {validRoomNumber} from '../validation'
import {ColorField, IconButton, NumField, Section, SelectField, TextField} from './fields'
import {deleteSelection, walkInside} from './commands'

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
        <NumField label="Ground width" unit="m" value={design.campus.width} min={40} max={1000} step={5} onChange={v => change(d => { d.campus.width = v })}/>
        <NumField label="Ground depth" unit="m" value={design.campus.depth} min={40} max={1000} step={5} onChange={v => change(d => { d.campus.depth = v })}/>
      </div>
      <ColorField label="Ground tint" value={design.campus.groundColor} onChange={v => change(d => { d.campus.groundColor = v })}/>
    </Section>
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
        <SelectField label="Entrance side" value={b.entranceSide} options={SIDES} onChange={v => upd(x => { x.entranceSide = v })}/>
      </div>
      <label className="sd-check"><input type="checkbox" checked={!!b.fitRooms} onChange={e => change(d => { const x = d.buildings.find(y => y.id === b.id); if (x) { x.fitRooms = e.target.checked || undefined; fitBuilding(d, x.id) } })}/><span>Outline follows the rooms</span></label>
      <label className="sd-check"><input type="checkbox" checked={!b.plainWalls} onChange={e => upd(x => { x.plainWalls = !e.target.checked || undefined })}/><span>Automatic entrance and outside windows</span></label>
      <NumField label="Entrance position (0–1 along side)" value={b.entranceOffset} min={0.05} max={0.95} step={0.05} onChange={v => upd(x => { x.entranceOffset = v })}/>
      <div className="sd-grid2">
        <ColorField label="Wall colour" value={b.color} onChange={v => upd(x => { x.color = v })}/>
        <ColorField label="Roof colour" value={b.roofColor} onChange={v => upd(x => { x.roofColor = v })}/>
      </div>
    </Section>
    <Section title={'Floors (' + floors.length + ')'} actions={<button type="button" className="sd-link" onClick={() => { let l = 0; change(d => { l = addFloor(d, b.id) }); set({level: l}); notify(floorName(l) + ' added to ' + b.name + '.') }}><Plus size={13}/> Add floor</button>}>
      <ul className="sd-floor-list">
        {floors.map(f => <li key={f.id} className={f.level === level ? 'is-active' : ''}>
          <button type="button" onClick={() => set({level: f.level})}>{f.name}</button>
          <span>{design.rooms.filter(r => r.floorId === f.id).length} rooms · +{floorElevation(b, f.id).toFixed(1)} m</span>
          <NumField label="Height" unit="m" value={f.height} min={2.4} max={8} step={0.1} onChange={v => upd(x => { const t = x.floors.find(y => y.id === f.id); if (t) t.height = v })}/>
        </li>)}
      </ul>
      <div className="sd-actions">
        <button type="button" onClick={() => { const src = level >= 0 ? level : 0; let res: number | string = 0; change(d => { res = duplicateFloor(d, b.id, src) }); if (typeof res === 'string') notify(res); else { set({level: res}); notify(floorName(src) + ' copied to ' + floorName(res) + '. Assign standards on the new rooms.') } }}><Copy size={13}/> Duplicate {floorName(Math.max(0, level))}</button>
        <button type="button" disabled={floors.length <= 1} onClick={() => { if (!window.confirm('Remove the top floor of ' + b.name + ' and everything on it from the design?')) return; let msg = ''; change(d => { msg = removeTopFloor(d, b.id) }); set({level: Math.min(level, b.floors.length - 2)}); notify(msg) }}><Trash2 size={13}/> Remove top floor</button>
      </div>
    </Section>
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
  const [bench, setBench] = useState<'bench2' | 'bench3' | 'desk_single'>('bench2')
  const [rows, setRows] = useState(0), [cols, setCols] = useState(0)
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
        <NumField label="Height" unit="m" value={floor?.height ?? 3.4} disabled title="Set by the floor-to-floor height" onChange={() => {}}/>
        <SelectField label="Floor finish" value={r.floorMaterial} options={[{value: 'tiles', label: 'Floor tiles'}, {value: 'wood', label: 'Wooden'}, {value: 'concrete', label: 'Concrete'}]} onChange={v => upd(x => { x.floorMaterial = v })}/>
        <NumField label="Wall thickness" unit="m" value={roomWall(r)} min={0.05} max={0.6} step={0.01} onChange={v => upd(x => { x.wallThickness = v })}/>
        <ColorField label="Wall colour" value={r.wallColor} onChange={v => upd(x => { x.wallColor = v })}/>
      </div>
      <p className="sd-hint">Floor area {(r.width * r.depth).toFixed(1)} m², inside {((r.width - 2 * roomWall(r)) * (r.depth - 2 * roomWall(r))).toFixed(1)} m².</p>
      {builtIn ? <div className="sd-actions"><button type="button" onClick={() => { let n = 0; change(d => { const t = d.rooms.find(x => x.id === r.id); if (t) n = makeOpeningsEditable(d, t) }); notify(n + ' doors and windows can now be moved, resized or deleted one by one.') }}><DoorOpen size={13}/> Make doors and windows editable</button></div>
        : <p className="sd-hint">Doors and windows are separate objects. Click one on the plan to change it.</p>}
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
    <Section title="Furniture">
      <div className="sd-grid2">
        <SelectField label="Bench type" value={bench} options={[{value: 'bench2', label: 'Two-seat bench'}, {value: 'bench3', label: 'Three-seat bench'}, {value: 'desk_single', label: 'Single desk'}]} onChange={setBench}/>
        <div className="sd-grid2 sd-tight">
          <NumField label="Rows" value={rows} min={0} max={20} step={1} title="0 = as many as fit" onChange={setRows}/>
          <NumField label="Columns" value={cols} min={0} max={10} step={1} title="0 = as many as fit" onChange={setCols}/>
        </div>
      </div>
      <div className="sd-actions">
        <button type="button" onClick={() => { let n = 0; change(d => { n = autoBenches(d, r.id, bench, rows || undefined, cols || undefined) }); notify(n + ' benches arranged in ' + code + '.') }}><Rows3 size={13}/> Arrange benches</button>
        <button type="button" onClick={() => { if (design.objects.some(o => o.roomId === r.id) && !window.confirm('Replace the furniture in ' + code + ' with a full classroom set?')) return; change(d => furnishRoom(d, r.id, bench)); notify(code + ' furnished.') }}><Wand2 size={13}/> Furnish classroom</button>
        {benches.length > 0 && <button type="button" title="Number benches 1, 2, 3… from the front-left. Published exam seating keeps its saved snapshot." onClick={() => {
          if (!window.confirm('Renumber the benches in ' + code + ' front to back? Saved draft seat plans that use the old numbers should be generated again.')) return
          change(d => { d.objects.forEach(o => { if (o.roomId === r.id) o.benchNumber = undefined }); const nums = benchNumbersFor(d, r.id); d.objects.forEach(o => { if (nums.has(o.id)) o.benchNumber = nums.get(o.id) }) })
          notify('Benches in ' + code + ' renumbered. Save to update Seat Allotment.')
        }}><Rows3 size={13}/> Renumber benches</button>}
      </div>
    </Section>
    <Section title="Master template">
      {template ? <p className="sd-hint">Uses <b>{template.name}</b> v{r.templateVersion ?? 1}{(r.templateVersion ?? 0) < template.version ? ' (update available)' : ''}{r.customized ? ' · customised, so template updates skip it' : ''}.</p> : <p className="sd-hint">Save this room's layout as a master template and reuse it in other classrooms.</p>}
      <div className="sd-actions">
        <TextField label="Template name" value={tplName} onChange={setTplName}/>
        <button type="button" onClick={() => { change(d => { saveTemplate(d, r.id, tplName.trim() || 'Classroom template') }); notify('Template saved from ' + code + '.') }}><LayoutTemplate size={13}/> Save as new template</button>
        {template && <button type="button" onClick={() => { if (!window.confirm('Replace template "' + template.name + '" with this room\'s furniture? Linked rooms are only changed when you push the update.')) return; change(d => updateTemplateFromRoom(d, template.id, r.id)); notify(template.name + ' updated to v' + (template.version + 1) + '. Push it to other rooms from the Templates tab.') }}><LayoutTemplate size={13}/> Update template from room</button>}
      </div>
      {design.templates.length > 0 && <SelectField label="Apply template to this room" value="" options={[{value: '', label: 'Choose a template…'}, ...design.templates.map(t => ({value: t.id, label: t.name + ' (v' + t.version + ')'}))]}
        onChange={id => { if (!id) return; if (!window.confirm('Replace the furniture in ' + code + ' with this template?')) return; change(d => { applyTemplate(d, id, [r.id]) }); notify('Template applied to ' + code + '.') }}/>}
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
      <div className="sd-prop-toggles">
        <button type="button" className={o.hidden ? '' : 'is-on'} onClick={() => upd(x => { x.hidden = !x.hidden || undefined })} title="Show or hide this object in the scene">{o.hidden ? <EyeOff size={13}/> : <Eye size={13}/>} {o.hidden ? 'Hidden' : 'Visible'}</button>
        <button type="button" className={o.locked ? 'is-on' : ''} onClick={() => upd(x => { x.locked = !x.locked || undefined })} title="Locked objects cannot be moved, resized or deleted">{o.locked ? <Lock size={13}/> : <Unlock size={13}/>} {o.locked ? 'Locked' : 'Unlocked'}</button>
      </div>
      {isSeatingBench(o.asset) && o.asset !== 'desk_single' && o.asset !== 'exam_chair_desk' && <SelectField label="Seats on bench" value={String(benchCapacity(o))} options={Array.from({length: MAX_BENCH_SEATS}, (_, i) => ({value: String(i + 1), label: i ? i + 1 + ' seats' : '1 seat'}))}
        onChange={v => upd(x => { const n = Number(v); x.seats = n; x.asset = n >= 3 ? 'bench3' : 'bench2'; x.width = Math.round(Math.max(0.7, n * 0.55 + 0.1) * 100) / 100; x.unavailableSeats = x.unavailableSeats?.filter(s => s <= n); x.reservedSeats = x.reservedSeats?.filter(s => s <= n) })}/>}
      {isSeatingBench(o.asset) && <ExamBenchFields o={o} upd={upd}/>}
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
  return <aside className="sd-inspector" aria-label="Property inspector"><div className="sd-panel-head"><h3>Properties</h3></div><div className="sd-inspector-scroll">{body}</div></aside>
})
