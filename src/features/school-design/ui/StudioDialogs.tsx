import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {Armchair, ArrowLeft, ArrowRight, Building2, Check, DoorOpen, Info, Lightbulb, MousePointerClick, Upload, X} from 'lucide-react'
import {applyBenches, BENCH_MODELS, benchSpec, planBenches, type Arrangement, type BenchModel, type BenchOptions, type BenchPlan, type Suggestion} from '../benches'
import {isSeatingBench} from '../assets'
import {addStaircase as addStairs, createBuilding, createRoom, DEFAULT_WING, furnishByType, ROOM_SIZE} from '../campus'
import {roomFront} from '../examSync'
import {footprintArea, shapeBlocks, SHAPES} from '../footprint'
import {levelOf, nextBuildingCode, nextRoomNumber, objectFootprint, ROOM_TYPES, roomTypeLabel, sortedFloors} from '../geometry'
import {isDoor, resizeRoom, roomWall} from '../openings'
import {readModelFile} from '../scene/models'
import {useThumb} from '../scene/thumbs'
import {useDesign, type StudioDialog} from '../store'
import type {BuildingShape, FootprintBlock, Room, RoomType, Selection} from '../types'
import {AssetPreview} from './AssetPreview'
import {askForBenches, currentBuilding} from './commands'
import {ColorField, NumField, SelectField, TextField} from './fields'

const close = () => useDesign.getState().set({dialog: null})

function Shell({title, icon, children, footer, wide}: {title: string; icon: ReactNode; children: ReactNode; footer: ReactNode; wide?: boolean}) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.() }
  }, [])
  return <div className="sd-modal-backdrop sd-studio-back" onPointerDown={e => { if (e.target === e.currentTarget) close() }}>
    <div className={'sd-modal sd-studio' + (wide ? ' is-wide' : '')} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
      <header><h3>{icon} {title}</h3><button type="button" onClick={close} aria-label="Close"><X size={16}/></button></header>
      <div className="sd-studio-body">{children}</div>
      <footer className="sd-studio-foot">{footer}</footer>
    </div>
  </div>
}

export default function StudioDialogs() {
  const dialog = useDesign(s => s.dialog)
  if (!dialog) return null
  if (dialog.kind === 'building') return <BuildingDialog key={dialog.shape ?? ''} start={dialog}/>
  if (dialog.kind === 'room') return <RoomDialog key={dialog.type ?? ''} start={dialog}/>
  return <BenchDialog key={dialog.roomId} roomId={dialog.roomId} fresh={!!dialog.fresh}/>
}

// ---------- new building ----------

function ShapeCard({shape, label, on, pick}: {shape: BuildingShape; label: string; on: boolean; pick: () => void}) {
  const src = useThumb('shape:' + shape)
  return <button type="button" className={'sd-pick' + (on ? ' is-on' : '')} aria-pressed={on} onClick={pick}><span className="sd-thumb">{src && <img src={src} alt=""/>}</span>{label}</button>
}

/** Grid on which a person paints the outline of a custom building. */
export function OutlineGrid({value, onChange}: {value: FootprintBlock[]; onChange: (v: FootprintBlock[]) => void}) {
  const N = 8, on = (i: number, k: number) => value.some(b => (i + 0.5) / N > b.x0 && (i + 0.5) / N < b.x1 && (k + 0.5) / N > b.z0 && (k + 0.5) / N < b.z1), paint = useRef<boolean | null>(null)
  const set = (i: number, k: number, want: boolean) => {
    if (on(i, k) === want) return
    const cells: FootprintBlock[] = []
    for (let z = 0; z < N; z++) { let from = -1; for (let x = 0; x <= N; x++) { const full = x < N && (x === i && z === k ? want : on(x, z)); if (full && from < 0) from = x; if (!full && from >= 0) { cells.push({x0: from / N, x1: x / N, z0: z / N, z1: (z + 1) / N}); from = -1 } } }
    if (cells.length) onChange(cells)
  }
  return <div className="sd-outline" role="group" aria-label="Outline of the building" onPointerLeave={() => { paint.current = null }} onPointerUp={() => { paint.current = null }}>
    {Array.from({length: N * N}, (_, c) => { const i = c % N, k = Math.floor(c / N); return <button key={c} type="button" aria-label={'Row ' + (k + 1) + ', column ' + (i + 1)} aria-pressed={on(i, k)} className={on(i, k) ? 'is-on' : ''}
      onPointerDown={e => { e.currentTarget.releasePointerCapture?.(e.pointerId); paint.current = !on(i, k); set(i, k, paint.current) }} onPointerEnter={() => { if (paint.current !== null) set(i, k, paint.current) }} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); set(i, k, !on(i, k)) } }}/> })}
  </div>
}
const START_OUTLINE: FootprintBlock[] = [{x0: 0, z0: 0, x1: 1, z1: 0.375}, {x0: 0, z0: 0.375, x1: 0.375, z1: 1}, {x0: 0.625, z0: 0.375, x1: 1, z1: 0.75}]

function BuildingDialog({start}: {start: Extract<StudioDialog, {kind: 'building'}>}) {
  const design = useDesign(s => s.design), {change, notify, select, set, focusOn} = useDesign.getState()
  const [name, setName] = useState('Block ' + nextBuildingCode(design).replace('BLK-', '')), [shape, setShape] = useState<BuildingShape>(start.shape ?? 'rect')
  const [v, setV] = useState({width: start.shape && start.shape !== 'rect' ? 50 : 40, depth: start.shape && start.shape !== 'rect' && start.shape !== 'linked' ? 40 : 24, wing: DEFAULT_WING, floors: 2, height: 3.4, wall: 0.25}), [blocks, setBlocks] = useState(START_OUTLINE), [stairs, setStairs] = useState(true)
  const up = (p: Partial<typeof v>) => setV(x => ({...x, ...p}))
  const choose = (s: BuildingShape) => { setShape(s); if (s !== 'rect' && v.depth < 36 && s !== 'linked') up({width: Math.max(v.width, 50), depth: 40}) }
  const make = () => {
    let res: Selection | string = '', note = ''
    change(d => {
      res = createBuilding(d, {name, shape, blocks: shape === 'custom' ? blocks : undefined, width: v.width, depth: v.depth, wing: v.wing, floors: v.floors, floorHeight: v.height, wallThickness: v.wall, x: start.near?.x, z: start.near?.z})
      if (typeof res !== 'string' && stairs && v.floors > 1) { const s = addStairs(d, res.id); if (typeof s === 'string') note = ' ' + s }
    })
    const made = res as Selection | string
    if (typeof made === 'string') { notify(made); return }
    const b = useDesign.getState().design.buildings.find(x => x.id === made.id)!
    set({dialog: null, level: -1}); select(made); focusOn(b.x, b.z, 0, Math.max(b.width, b.depth) * 1.3)
    notify(b.name + ' is on the campus.' + note + ' Add rooms from the toolbox, or change it on the right.')
  }
  const wings = shape !== 'rect' && shape !== 'custom' && shape !== 'linked'
  return <Shell title="New building" icon={<Building2 size={17}/>} wide footer={<><button type="button" onClick={close}>Cancel</button><button type="button" className="is-primary" onClick={make}><Check size={14}/> Create building</button></>}>
    <p className="sd-step-q">What shape is the building?</p>
    <div className="sd-picks is-shapes">{SHAPES.map(s => <ShapeCard key={s.value} shape={s.value} label={s.label} on={shape === s.value} pick={() => choose(s.value)}/>)}</div>
    {shape === 'custom' && <div className="sd-custom-shape"><OutlineGrid value={blocks} onChange={setBlocks}/><p className="sd-hint">Click or drag over the squares to draw the outline. One square is {(v.width / 8).toFixed(1)} × {(v.depth / 8).toFixed(1)} m.</p></div>}
    <div className="sd-grid3">
      <TextField label="Building name" value={name} onChange={setName}/>
      <NumField label="Length" unit="m" value={v.width} min={4} max={300} step={1} onChange={x => up({width: x})}/>
      <NumField label="Width" unit="m" value={v.depth} min={4} max={300} step={1} onChange={x => up({depth: x})}/>
      <NumField label="Number of floors" value={v.floors} min={1} max={12} step={1} onChange={x => up({floors: Math.round(x)})}/>
      <NumField label="Floor height" unit="m" value={v.height} min={2.4} max={8} step={0.1} onChange={x => up({height: x})}/>
      <NumField label="Wall thickness" unit="m" value={v.wall} min={0.1} max={0.6} step={0.05} onChange={x => up({wall: x})}/>
      {wings && <NumField label="Depth of each wing" unit="m" value={v.wing} min={4} max={60} step={1} onChange={x => up({wing: x})}/>}
    </div>
    {v.floors > 1 && <label className="sd-check"><input type="checkbox" checked={stairs} onChange={e => setStairs(e.target.checked)}/><span>Add a staircase through all floors</span></label>}
    <p className="sd-hint">{Math.round(footprintArea({x: 0, z: 0, width: v.width, depth: v.depth, blocks: shape === 'custom' ? blocks : shape === 'rect' ? undefined : shapeOf(shape, v)}))} m² on each floor, {(v.floors * v.height).toFixed(1)} m high. It is placed on free ground; drag it anywhere afterwards.</p>
  </Shell>
}
const shapeOf = (s: BuildingShape, v: {width: number; depth: number; wing: number}) => shapeBlocks(s, v.width, v.depth, v.wing)

// ---------- new room ----------

const FLOORS = [{value: 'tiles', label: 'Floor tiles'}, {value: 'marble', label: 'Marble'}, {value: 'wood', label: 'Wood'}, {value: 'concrete', label: 'Concrete'}, {value: 'carpet', label: 'Carpet'}] as {value: Room['floorMaterial']; label: string}[]
export const FLOOR_OPTIONS = FLOORS

function RoomDialog({start}: {start: Extract<StudioDialog, {kind: 'room'}>}) {
  const design = useDesign(s => s.design), st = useDesign.getState()
  const first = design.buildings.find(b => b.id === start.buildingId) ?? currentBuilding(design, st.selection)
  const [type, setType] = useState<RoomType>(start.type ?? 'classroom'), [buildingId, setBuilding] = useState(first?.id ?? ''), [level, setLevel] = useState(Math.min(Math.max(0, start.level ?? st.level), Math.max(0, (first?.floors.length ?? 1) - 1)))
  const b = design.buildings.find(x => x.id === buildingId), floor = b?.floors.find(f => f.level === level) ?? b?.floors[0]
  const auto = (t: RoomType) => roomTypeLabel(t) + ' ' + (b ? nextRoomNumber(design, b.id, floor?.level ?? 0) : '101')
  const [name, setName] = useState(''), [size, setSize] = useState(ROOM_SIZE[type]), [ceiling, setCeiling] = useState(0), [mat, setMat] = useState<Room['floorMaterial']>(type === 'library' || type === 'principal_room' ? 'wood' : 'tiles')
  const [color, setColor] = useState(''), [furnish, setFurnish] = useState(true)
  const wall = color || ROOM_TYPES.find(t => t.value === type)!.color
  const pick = (t: RoomType) => { setType(t); setSize(ROOM_SIZE[t]); setMat(t === 'library' || t === 'principal_room' ? 'wood' : 'tiles') }
  const make = () => {
    if (!b || !floor) return
    let res: Selection | string = ''
    st.change(d => {
      res = createRoom(d, {buildingId: b.id, level: floor.level, type, name: name || auto(type), width: size[0], depth: size[1], ceilingHeight: ceiling || undefined, floorMaterial: mat, wallColor: wall, near: start.near})
      if (typeof res !== 'string' && furnish) furnishByType(d, d.rooms.find(r => r.id === (res as Selection).id)!)
    })
    const made = res as Selection | string
    if (typeof made === 'string') { st.notify(made); return }
    const now = useDesign.getState(), r = now.design.rooms.find(x => x.id === made.id)!
    now.set({dialog: null, level: floor.level}); now.select(made); now.focusOn(r.x, r.z, 0, Math.max(r.width, r.depth) * 1.6)
    if (type === 'classroom') askForBenches(r.id); else now.notify(r.name + ' is ready in ' + b.name + ', ' + floor.name + '.')
  }
  if (!b || !floor) return <Shell title="New room" icon={<DoorOpen size={17}/>} footer={<><button type="button" onClick={close}>Cancel</button><button type="button" className="is-primary" onClick={() => st.set({dialog: {kind: 'building'}})}>Create a building</button></>}><p>A room stands inside a building. Create a building first, then add its rooms.</p></Shell>
  return <Shell title="New room" icon={<DoorOpen size={17}/>} footer={<><button type="button" onClick={close}>Cancel</button><button type="button" className="is-primary" onClick={make}><Check size={14}/> {type === 'classroom' ? 'Create and choose benches' : 'Create room'}</button></>}>
    <div className="sd-grid2">
      <SelectField label="Room type" value={type} options={ROOM_TYPES.map(t => ({value: t.value, label: t.label}))} onChange={pick}/>
      <label className="sd-field"><span>Room name</span><input value={name} placeholder={auto(type)} maxLength={60} onChange={e => setName(e.target.value)}/></label>
      <SelectField label="Building" value={b.id} options={design.buildings.map(x => ({value: x.id, label: x.name}))} onChange={v => { setBuilding(v); setLevel(0) }}/>
      <SelectField label="Floor" value={String(floor.level)} options={sortedFloors(b).map(f => ({value: String(f.level), label: f.name}))} onChange={v => setLevel(Number(v))}/>
      <NumField label="Length" unit="m" value={size[0]} min={2} max={60} step={0.5} onChange={v => setSize([v, size[1]])}/>
      <NumField label="Width" unit="m" value={size[1]} min={2} max={60} step={0.5} onChange={v => setSize([size[0], v])}/>
      <NumField label="Ceiling height" unit="m" value={ceiling || floor.height} min={2.1} max={floor.height} step={0.1} onChange={v => setCeiling(v >= floor.height ? 0 : v)}/>
      <SelectField label="Floor material" value={mat} options={FLOORS} onChange={setMat}/>
      <ColorField label="Wall colour" value={wall} onChange={setColor}/>
    </div>
    <label className="sd-check"><input type="checkbox" checked={furnish} onChange={e => setFurnish(e.target.checked)}/><span>{type === 'classroom' ? 'Add board, teacher table, lights and fans' : 'Add the usual furniture'}</span></label>
    <p className="sd-hint">The room is built on free floor in {b.name}, with a door to the corridor and windows in the outside wall.</p>
  </Shell>
}

// ---------- benches ----------

function ModelCard({asset, label, note, on, pick}: {asset: string; label: string; note: string; on: boolean; pick: () => void}) {
  const src = useThumb(asset)
  return <button type="button" className={'sd-pick is-model' + (on ? ' is-on' : '')} aria-pressed={on} onClick={pick}><span className="sd-thumb">{src && <img src={src} alt=""/>}</span><b>{label}</b><small>{note}</small></button>
}

/** Top view of the room with the calculated benches. */
export function PlanPreview({room, plan}: {room: Room; plan: BenchPlan}) {
  const objects = useDesign(s => s.design.objects), rest = objects.filter(o => o.roomId === room.id && !isSeatingBench(o.asset) && o.y < 1.8 && o.asset !== 'teacher_table' && o.asset !== 'teacher_chair'), t = roomWall(room), turned = room.depth > room.width * 1.6
  const rect = (o: {x: number; z: number; rotation: number}, w: number, d: number, cls: string, key: string | number) => <rect key={key} className={cls} x={-w / 2} y={-d / 2} width={w} height={d} rx={0.05} transform={`translate(${o.x} ${o.z}) rotate(${-o.rotation})`}/>
  return <svg className="sd-bench-plan" viewBox={[room.x - room.width / 2 - 0.2, room.z - room.depth / 2 - 0.2, room.width + 0.4, room.depth + 0.4].join(' ')} style={turned ? {maxHeight: 320} : undefined} role="img" aria-label={plan.places.length + ' benches in ' + room.name}>
    <rect className="is-floor" x={room.x - room.width / 2 + t / 2} y={room.z - room.depth / 2 + t / 2} width={room.width - t} height={room.depth - t} strokeWidth={t}/>
    {rest.map(o => { const f = objectFootprint(o); return <rect key={o.id} className={isDoor(o.asset) ? 'is-door' : 'is-other'} x={f.x - f.width / 2} y={f.z - f.depth / 2} width={f.width} height={f.depth}/> })}
    {plan.teacher && rect(plan.teacher, 1.4, 0.75, 'is-teacher', 'teacher')}
    {plan.places.map((p, i) => <g key={i} transform={`translate(${p.x} ${p.z}) rotate(${-p.rotation})`}><rect className="is-bench" x={-plan.spec.width / 2} y={-plan.spec.depth / 2} width={plan.spec.width} height={plan.spec.depth * 0.5} rx={0.05}/>
      {Array.from({length: plan.spec.seats}, (_, s) => <circle key={s} className="is-seat" cx={((s + 0.5) / plan.spec.seats - 0.5) * plan.spec.width} cy={plan.spec.depth * 0.25} r={0.15}/>)}</g>)}
  </svg>
}
const m = (v: number) => v.toFixed(2).replace(/0$/, '') + ' m'

function BenchDialog({roomId, fresh}: {roomId: string; fresh: boolean}) {
  const design = useDesign(s => s.design), room = design.rooms.find(r => r.id === roomId), {change, notify, set, select} = useDesign.getState()
  const [step, setStep] = useState(0), [count, setCount] = useState('20'), [seats, setSeats] = useState(2), [model, setModel] = useState<BenchModel>('wood'), [custom, setCustom] = useState(design.models?.find(x => x.seats)?.id ?? '')
  const [how, setHow] = useState<Arrangement | 'manual'>('rows'), [layout, setLayout] = useState({columns: 0, aisle: 0.6, rowGap: 0.45}), [look, setLook] = useState<BenchModel | null>(null), file = useRef<HTMLInputElement>(null)
  const have = design.objects.filter(o => o.roomId === roomId && isSeatingBench(o.asset)).length, [replace, setReplace] = useState(true)
  const n = Math.round(Number(count)), valid = Number.isFinite(n) && n >= 1 && n <= 200
  const opts: BenchOptions = {model, customId: custom, seats, count: valid ? n : 1, arrangement: how === 'manual' ? 'rows' : how, replace, ...(how === 'custom' ? {columns: layout.columns || undefined, aisle: layout.aisle, rowGap: layout.rowGap} : {})}
  const key = JSON.stringify(opts), plan = useMemo(() => room && step === 3 ? planBenches(design, room, opts) : null, [design, room, key, step]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!room) return null
  const own = design.models?.filter(x => x.seats) ?? [], needCustom = model === 'custom' && !own.some(x => x.id === custom), spec = benchSpec(model, seats, custom)
  const importModel = async (f: File) => {
    try { const x = await readModelFile(f, useDesign.getState().design, seats); change(d => { d.models = [...(d.models ?? []), x] }); setCustom(x.id); setModel('custom'); notify(x.name + ' added, ' + x.width + ' × ' + x.depth + ' × ' + x.height + ' m.') }
    catch (e) { notify(e instanceof Error ? e.message : 'This model could not be opened.') }
  }
  const take = (s: Suggestion) => {
    if (s.room) change(d => { const r = d.rooms.find(x => x.id === roomId); if (r) resizeRoom(d, r, s.room!) })
    if (s.patch.count !== undefined) setCount(String(s.patch.count)); if (s.patch.seats) setSeats(s.patch.seats)
    if (s.patch.arrangement) setHow(s.patch.arrangement)
  }
  const finish = () => {
    if (how === 'manual') {
      const front = roomFront(design, room), rotation = {north: 0, south: 180, west: 90, east: 270}[front]
      if (replace && have) change(d => { d.objects = d.objects.filter(o => !(o.roomId === roomId && isSeatingBench(o.asset))) })
      set({dialog: null, level: levelOf(design, room), tool: 'place', placing: spec.asset, selection: [], placeWith: {patch: {rotation, seats: spec.seats, width: spec.width, depth: spec.depth, height: spec.height}, left: n, total: n}})
      notify('Click in the room to place each bench. ' + n + ' to place. Esc stops.'); return
    }
    if (!plan) return
    let made = 0
    change(d => { const r = d.rooms.find(x => x.id === roomId); if (r) made = applyBenches(d, r, planBenches(d, r, opts), replace).length })
    set({dialog: null, level: levelOf(design, room)}); select({kind: 'room', id: roomId})
    notify(made + ' benches placed in ' + room.name + ', ' + made * spec.seats + ' students can sit. Click a bench to move, turn, copy or remove it.')
  }
  const titles = ['How many benches do you want to add to this classroom?', 'How many students should sit on each bench?', 'Which bench do you want?', 'How should the benches stand?']
  const ready = step === 0 ? valid : step === 2 ? !needCustom : step === 3 ? how === 'manual' || !!plan?.places.length : true
  const next = () => { if (!ready) return; if (step < 3) setStep(step + 1); else finish() }
  const shown = look ?? model, shownAsset = benchSpec(shown, shown === 'single' ? 1 : seats, custom).asset
  return <Shell title={'Benches for ' + room.name} icon={<Armchair size={17}/>} wide={step >= 2} footer={<>
    <button type="button" onClick={close}>{fresh ? 'Skip for now' : 'Cancel'}</button><span className="sd-spacer"/>
    {step > 0 && <button type="button" onClick={() => setStep(step - 1)}><ArrowLeft size={14}/> Back</button>}
    <button type="button" className="is-primary" disabled={!ready} onClick={next}>{step < 3 ? <>Next <ArrowRight size={14}/></> : how === 'manual' ? <><MousePointerClick size={14}/> Start placing</> : <><Check size={14}/> Place {plan?.places.length ?? 0} benches</>}</button></>}>
    <ol className="sd-steps" aria-label="Steps">{['Number', 'Students', 'Model', 'Arrangement'].map((l, i) => <li key={l} className={i === step ? 'is-now' : i < step ? 'is-done' : ''}><button type="button" disabled={i > step} onClick={() => setStep(i)}>{i < step ? <Check size={11}/> : i + 1} {l}</button></li>)}</ol>
    <p className="sd-step-q">{titles[step]}</p>
    {step === 0 && <form onSubmit={e => { e.preventDefault(); next() }}>
      <input className="sd-big-number" type="number" min={1} max={200} value={count} autoFocus aria-label="Number of benches" onChange={e => setCount(e.target.value)}/>
      <div className="sd-quick">{[10, 15, 20, 25, 30].map(v => <button key={v} type="button" className={n === v ? 'is-on' : ''} onClick={() => setCount(String(v))}>{v}</button>)}</div>
      {!valid && <p className="sd-hint is-warn">Enter a number from 1 to 200.</p>}
      {have > 0 && <div className="sd-choice"><label className="sd-check"><input type="radio" checked={replace} onChange={() => setReplace(true)}/><span>Replace the {have} benches that are in the room now</span></label><label className="sd-check"><input type="radio" checked={!replace} onChange={() => setReplace(false)}/><span>Keep them and add more</span></label></div>}
    </form>}
    {step === 1 && <div className="sd-picks is-seats">{[2, 3, 4].map(v => <button key={v} type="button" className={'sd-pick' + (seats === v ? ' is-on' : '')} aria-pressed={seats === v} onClick={() => setSeats(v)}><span className="sd-heads">{Array.from({length: v}, (_, i) => <i key={i}/>)}</span><b>{v} students</b><small>{valid ? n * v + ' in the room' : ''}</small></button>)}</div>}
    {step === 2 && <div className="sd-models"><div className="sd-picks is-models" onPointerLeave={() => setLook(null)}>
      {BENCH_MODELS.filter(x => x.id !== 'custom').map(x => <div key={x.id} onPointerEnter={() => setLook(x.id)}><ModelCard asset={benchSpec(x.id, seats).asset} label={x.label} note={x.id === 'single' && seats > 1 ? 'One student per desk' : x.note} on={model === x.id} pick={() => setModel(x.id)}/></div>)}
      {own.map(x => <div key={x.id} onPointerEnter={() => setLook(null)}><ModelCard asset={'mbench:' + x.id} label={x.name} note={'Your model, ' + x.seats + ' students'} on={model === 'custom' && custom === x.id} pick={() => { setModel('custom'); setCustom(x.id) }}/></div>)}
      <button type="button" className="sd-pick is-model is-import" onClick={() => file.current?.click()}><span className="sd-thumb"><Upload size={26}/></span><b>Custom furniture model</b><small>Add your own .glb file, up to 0.6 MB</small></button>
      <input ref={file} type="file" accept=".glb,model/gltf-binary" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importModel(f); e.target.value = '' }}/></div>
      {!(shown === 'custom' && needCustom) && <AssetPreview assetKey={shownAsset}/>}</div>}
    {step === 3 && <div className="sd-arrange">
      <div className="sd-arrange-side">
        <div className="sd-seg-col" role="radiogroup" aria-label="Arrangement">{([['rows', 'Straight rows'], ['u', 'U shape'], ['custom', 'My own spacing'], ['manual', 'Place by hand']] as const).map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={how === v} className={how === v ? 'is-on' : ''} onClick={() => setHow(v)}>{l}</button>)}</div>
        {how === 'custom' && <div className="sd-grid3"><NumField label="Columns" value={layout.columns} min={0} max={20} step={1} title="0 = as many as fit" onChange={v => setLayout({...layout, columns: Math.round(v)})}/><NumField label="Walkway" unit="m" value={layout.aisle} min={0.3} max={3} step={0.1} onChange={v => setLayout({...layout, aisle: v})}/><NumField label="Row gap" unit="m" value={layout.rowGap} min={0.2} max={3} step={0.05} onChange={v => setLayout({...layout, rowGap: v})}/></div>}
        {how === 'manual' ? <p className="sd-hint">You click the plan or the 3D view for each of the {n} benches. A bench is only placed where it is clear of walls and furniture.</p> : plan && <>
          {!plan.fits && <div className="sd-nofit" role="alert"><b><Info size={14}/> {plan.max ? 'Only ' + plan.max + ' of ' + n + ' benches fit in this room.' : 'No bench of this kind fits in this room.'}</b>
            {plan.suggestions.map(s => <button key={s.label} type="button" onClick={() => take(s)}><Lightbulb size={13}/> {s.label}</button>)}</div>}
          <dl className="sd-kv"><div><dt>Benches</dt><dd>{plan.places.length}</dd></div><div><dt>Seating capacity</dt><dd>{plan.places.length} × {plan.spec.seats} = {plan.capacity} students</dd></div><div><dt>Space needed</dt><dd>{plan.area} of {plan.roomArea.toFixed(1)} m²</dd></div>
            <div><dt>Walkway between columns</dt><dd>{m(plan.spacing.aisle)}</dd></div><div><dt>Between rows</dt><dd>{m(plan.spacing.rowGap)}</dd></div><div><dt>From the walls</dt><dd>{m(plan.spacing.side)}</dd></div><div><dt>Teacher table</dt><dd>{plan.teacher ? 'Beside the board, away from the door' : 'No free place at the front'}</dd></div></dl></>}
      </div>
      {plan && how !== 'manual' && <PlanPreview room={room} plan={plan}/>}
    </div>}
  </Shell>
}
