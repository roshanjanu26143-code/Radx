import {useEffect, useMemo, useState, type ReactNode} from 'react'
import {AlertTriangle, Armchair, ArrowLeft, ArrowRight, Box, Building2, Check, CheckCircle2, Clock3, Copy, Layers, Minus, Plus, SlidersHorizontal, Trash2, UserRound, Users, Wand2} from 'lucide-react'
import {planBenches} from '../benches'
import {allotRoom, classPlan, fillSeats, releaseRoom, sectionList, type SectionInfo} from '../classAllotment'
import {benchNumbersFor, roomFront, type StudentInfo} from '../examSync'
import {footprintPath, SHAPES} from '../footprint'
import {floorAtLevel, floorName, levelOf, nextBuildingCode, roomTypeLabel, sortedFloors} from '../geometry'
import {isSeatingBench} from '../assets'
import {useThumb} from '../scene/thumbs'
import {allotWaiting, benchesFor, benchesIn, benchOptions, pendingWork, roomsOnFloor, roomStatus, setBenches, setRoomCount, setupBuilding, setupFloor, type RoomState, type RoomStatus} from '../setup'
import {useSetup, type SetupStep} from '../setupStore'
import {useDesign} from '../store'
import type {Building, BuildingShape, Room, SchoolDesign} from '../types'
import {deleteSelection} from './commands'
import type {StandardOption} from './Inspector'

interface Props { standards: StandardOption[]; students: StudentInfo[]; onDone: () => void; onSee: (buildingId: string) => void; onAdvanced: (room: Room) => void }

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)
const classOf = (s: SectionInfo) => (s.standard + ' ' + s.section).trim()
const STEPS: {id: SetupStep; label: string; hint: string}[] = [
  {id: 'building', label: 'Building', hint: 'Choose the building you want to set up.'},
  {id: 'rooms', label: 'Rooms', hint: 'How many rooms does each floor have?'},
  {id: 'classes', label: 'Classes and benches', hint: 'Fill this in now, or leave it for later.'},
]
const TAG: Record<RoomState, string> = {ready: 'Ready', benches: 'Benches pending', short: 'More seats needed', free: 'No class yet', other: ''}

/** Guided setup: building, rooms on each floor, then classes and benches now or later. */
export default function Setup({standards, students, onDone, onSee, onAdvanced}: Props) {
  const design = useDesign(s => s.design), {step, buildingId, level, roomId, set} = useSetup()
  const sections = useMemo(() => sectionList(design, standards, students), [design, standards, students])
  const building = design.buildings.find(b => b.id === buildingId), at = building && floorAtLevel(building, level) ? level : 0
  const room = step === 'classes' ? design.rooms.find(r => r.id === roomId && r.buildingId === building?.id) : undefined
  const now = building ? step : 'building', index = STEPS.findIndex(s => s.id === now)
  const pending = useMemo(() => pendingWork(design, sections).length, [design, sections])
  const go = (s: SetupStep) => set({step: s, roomId: null})
  const hasRooms = !!building && design.rooms.some(r => r.buildingId === building.id)
  return <div className="sd-setup">
    <section className="sd-setup-side" aria-label="Easy setup">
      <ol className="sd-setup-steps">{STEPS.map((s, i) => <li key={s.id} className={i === index ? 'is-now' : i < index ? 'is-done' : ''}>
        <button type="button" disabled={i > 0 && !building || i > 1 && !hasRooms} aria-current={i === index ? 'step' : undefined} onClick={() => go(s.id)}><i>{i < index ? <Check size={13}/> : i + 1}</i><span>{s.label}</span></button></li>)}</ol>
      <div className="sd-setup-body">
        {room && building ? <RoomPanel key={room.id} design={design} room={room} sections={sections} onBack={() => set({roomId: null})} onAdvanced={onAdvanced}/> : <>
          <p className="sd-setup-hint">{now === 'classes' && !pending ? 'Every room and class is ready.' : STEPS[index].hint}</p>
          {now === 'building' ? <BuildingStep design={design} sections={sections}/> : now === 'rooms' ? <RoomsStep design={design} building={building!}/> : <ClassesStep design={design} building={building!} sections={sections}/>}
        </>}
      </div>
      {!room && now !== 'building' && <footer className="sd-setup-foot">
        <button type="button" className="sd-btn" onClick={() => go(now === 'classes' ? 'rooms' : 'building')}><ArrowLeft size={15}/> Back</button>
        {now === 'rooms' ? <button type="button" className="sd-btn is-primary" disabled={!hasRooms} onClick={() => go('classes')}>Next <ArrowRight size={15}/></button>
          : <button type="button" className="sd-btn is-primary" onClick={onDone}><Check size={15}/> {pending ? 'Save, do the rest later' : 'Save'}</button>}
      </footer>}
    </section>
    <section className="sd-setup-map" aria-label="Floor plan">
      {building ? <>
        <header><div><h3>{building.name}</h3><span>{plural(building.floors.length, 'floor')} · {plural(design.rooms.filter(r => r.buildingId === building.id).length, 'room')}</span></div>
          <div className="sd-setup-floors" role="tablist" aria-label="Floor">{sortedFloors(building).map(f => <button key={f.id} type="button" role="tab" aria-selected={f.level === at} className={f.level === at ? 'is-active' : ''} onClick={() => set({level: f.level, roomId: null})}>{f.name.replace(/ Floor$/, '')}</button>)}</div>
          <button type="button" className="sd-btn" onClick={() => onSee(building.id)}><Box size={15}/> See in 3D</button></header>
        <FloorMap design={design} building={building} level={at} sections={sections} selected={room?.id} onPick={r => set({step: 'classes', roomId: r.id})}/>
        <footer className="sd-setup-legend">{(['ready', 'benches', 'short', 'free'] as RoomState[]).map(s => <span key={s}><i className={'is-' + s}/>{TAG[s]}</span>)}</footer>
      </> : <div className="sd-setup-blank"><Building2 size={44} strokeWidth={1.3}/><b>{design.buildings.length ? 'Choose a building to see its floors' : 'Your floor plan appears here'}</b><p>Rooms are drawn for you as you enter how many there are.</p></div>}
    </section>
  </div>
}

// ---------- step 1 ----------

function ShapeThumb({shape}: {shape: BuildingShape}) { const src = useThumb('shape:' + shape); return <span className="sd-setup-thumb">{src ? <img src={src} alt=""/> : <Building2 size={26}/>}</span> }

function BuildingStep({design, sections}: {design: SchoolDesign; sections: SectionInfo[]}) {
  const {set} = useSetup(), [adding, setAdding] = useState(false), pending = useMemo(() => pendingWork(design, sections), [design, sections])
  const pick = (b: Building) => { const rooms = design.rooms.some(r => r.buildingId === b.id); set({buildingId: b.id, level: 0, roomId: null, step: rooms ? 'classes' : 'rooms'}) }
  return <>
    {design.buildings.length > 0 && <div className="sd-setup-buildings">{design.buildings.map(b => {
      const open = pending.filter(p => p.buildingId === b.id).length
      return <button key={b.id} type="button" className="sd-setup-building" onClick={() => pick(b)}><ShapeThumb shape={b.shape ?? 'rect'}/><span><b>{b.name}</b><small>{plural(b.floors.length, 'floor')} · {plural(design.rooms.filter(r => r.buildingId === b.id).length, 'room')}</small>{open ? <em className="is-open">{open} pending</em> : <em>Complete</em>}</span><ArrowRight size={17}/></button>
    })}</div>}
    {adding || !design.buildings.length ? <NewBuilding design={design} onCancel={design.buildings.length ? () => setAdding(false) : undefined}/>
      : <button type="button" className="sd-setup-add" onClick={() => setAdding(true)}><Plus size={16}/> New building</button>}
  </>
}

function NewBuilding({design, onCancel}: {design: SchoolDesign; onCancel?: () => void}) {
  const [shape, setShape] = useState<BuildingShape>('rect'), [name, setName] = useState('Block ' + nextBuildingCode(design).replace('BLK-', '')), [floors, setFloors] = useState(2)
  const make = () => {
    const st = useDesign.getState(); let res: ReturnType<typeof setupBuilding> = ''
    st.change(d => { res = setupBuilding(d, {name, shape, floors}) })
    const made = res as ReturnType<typeof setupBuilding>
    if (typeof made === 'string') { st.notify(made); return }
    useSetup.getState().set({buildingId: made.id, level: 0, step: 'rooms', roomId: null})
  }
  return <form className="sd-setup-new" onSubmit={e => { e.preventDefault(); make() }}>
    <h4>New building</h4>
    <div className="sd-setup-shapes" role="group" aria-label="Shape">{SHAPES.filter(s => ['rect', 'L', 'U'].includes(s.value)).map(s => <button key={s.value} type="button" aria-pressed={shape === s.value} className={shape === s.value ? 'is-on' : ''} onClick={() => setShape(s.value)}><ShapeThumb shape={s.value}/>{s.label}</button>)}</div>
    <label className="sd-setup-field"><span>Name</span><input value={name} maxLength={60} onChange={e => setName(e.target.value)}/></label>
    <div className="sd-setup-row"><span>Floors</span><Stepper label="Floors" value={floors} min={1} max={12} onChange={setFloors}/></div>
    <div className="sd-setup-actions">{onCancel && <button type="button" className="sd-btn" onClick={onCancel}>Cancel</button>}<button type="submit" className="sd-btn is-primary">Create building <ArrowRight size={15}/></button></div>
  </form>
}

/** Minus, number, plus. A typed number counts after Enter or when the field is left. */
function Stepper({label, value, min = 0, max, onChange}: {label: string; value: number; min?: number; max: number; onChange: (v: number) => void}) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => { const v = Math.min(max, Math.max(min, Math.round(Number(text)))); if (text.trim() && Number.isFinite(v) && v !== value) onChange(v); setText(String(value)) }
  return <span className="sd-stepper"><button type="button" aria-label={'Fewer: ' + label} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={16}/></button>
    <input type="number" inputMode="numeric" min={min} max={max} aria-label={label} value={text} onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } }}/>
    <button type="button" aria-label={'More: ' + label} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={16}/></button></span>
}

// ---------- step 2 ----------

function RoomsStep({design, building}: {design: SchoolDesign; building: Building}) {
  const {level, set} = useSetup(), {change, notify} = useDesign.getState(), floors = sortedFloors(building), first = roomsOnFloor(design, building, 0).length
  const count = (levels: number[], n: number) => { const said: string[] = []; change(d => { for (const l of levels) { const m = setRoomCount(d, building.id, l, n); if (m) said.push(m) } }); if (said.length) notify(said[said.length - 1]) }
  return <>
    <ul className="sd-setup-rooms">{floors.map(f => {
      const rooms = roomsOnFloor(design, building, f.level), other = rooms.filter(r => r.type !== 'classroom').length
      return <li key={f.id} className={f.level === level ? 'is-active' : ''} onFocus={() => set({level: f.level})} onPointerDown={() => set({level: f.level})}>
        <span><b>{f.name}</b><small>{!rooms.length ? 'No rooms yet' : other ? plural(rooms.length - other, 'classroom') + ', ' + other + ' other' : rooms.length > 1 ? 'Rooms ' + rooms[0].number + ' to ' + rooms[rooms.length - 1].number : 'Room ' + rooms[0].number}</small></span>
        <Stepper label={'Rooms on the ' + f.name} value={rooms.length} max={40} onChange={n => count([f.level], n)}/>
      </li>
    })}</ul>
    <div className="sd-setup-links">
      {floors.length > 1 && first > 0 && floors.some(f => roomsOnFloor(design, building, f.level).length !== first) && <button type="button" onClick={() => count(floors.slice(1).map(f => f.level), first)}><Copy size={14}/> {first} on every floor</button>}
      {floors.length < 12 && <button type="button" onClick={() => { let l = 0; change(d => { l = setupFloor(d, building.id) }); set({level: l}) }}><Layers size={14}/> Add a floor</button>}
    </div>
  </>
}

// ---------- step 3 ----------

function ClassesStep({design, building, sections}: {design: SchoolDesign; building: Building; sections: SectionInfo[]}) {
  const {set, level} = useSetup(), {change, notify} = useDesign.getState(), [bulk, setBulk] = useState(false)
  const rooms = design.rooms.filter(r => r.buildingId === building.id), status = new Map(rooms.map(r => [r.id, roomStatus(design, r, sections)]))
  const waiting = sections.filter(s => !s.room && s.students.length).length, free = rooms.filter(r => r.type === 'classroom' && !r.standard).length, bare = rooms.filter(r => status.get(r.id)!.state === 'benches')
  const here = roomsOnFloor(design, building, floorAtLevel(building, level) ? level : 0)
  return <>
    {waiting > 0 && free > 0 && <button type="button" className="sd-setup-auto" onClick={() => { let res = {done: 0, left: 0}; change(d => { res = allotWaiting(d, sectionsOf(d, sections), building.id) }); notify(plural(res.done, 'class', 'classes') + ' got a room.' + (res.left ? ' ' + res.left + ' still wait for one.' : '')) }}><Wand2 size={18}/><span><b>Give classes a room</b><small>{plural(waiting, 'class', 'classes')} waiting, {plural(free, 'free room')} here</small></span></button>}
    {bare.length > 0 && (bulk ? <BulkBenches rooms={bare} sections={sections} onClose={() => setBulk(false)}/> : <button type="button" className="sd-setup-auto" onClick={() => setBulk(true)}><Armchair size={18}/><span><b>Add benches to {bare.length === 1 ? 'the last room' : 'all ' + bare.length + ' rooms'}</b><small>Students are seated as soon as benches are in</small></span></button>)}
    <h4>{floorName(floorAtLevel(building, level) ? level : 0)}</h4>
    {!here.length && <p className="sd-setup-none">No rooms on this floor yet.</p>}
    <ul className="sd-setup-list">{here.map(r => { const s = status.get(r.id)!; return <li key={r.id}><button type="button" onClick={() => set({roomId: r.id})}><i className={'is-' + s.state}/><span><b>{r.name}</b><small>{line(r, s)}</small></span><ArrowRight size={15}/></button></li> })}</ul>
  </>
}
/** The sections as they are in a design that is being changed. */
const sectionsOf = (d: SchoolDesign, list: SectionInfo[]) => list.map(s => ({...s, room: d.rooms.find(r => r.standard === s.standard && r.section === s.section)}))
function line(r: Room, s: RoomStatus): string {
  if (s.state === 'other') return roomTypeLabel(r.type) + (s.benches ? ', ' + s.capacity + ' seats' : '')
  const who = s.section ? classOf(s.section) : 'No class yet'
  return who + ' · ' + (!s.benches ? 'benches pending' : s.section ? s.seated + ' of ' + s.section.students.length + ' seated' : s.capacity + ' seats')
}

function BulkBenches({rooms, sections, onClose}: {rooms: Room[]; sections: SectionInfo[]; onClose: () => void}) {
  const [seats, setSeats] = useState(2), {change, notify} = useDesign.getState()
  const run = () => {
    let left = 0, seated = 0
    change(d => { for (const {id} of rooms) {
      const r = d.rooms.find(x => x.id === id)!, students = r.standard ? sections.find(s => s.room?.id === id)?.students ?? [] : []
      setBenches(d, r, benchesFor(students.length, seats), seats)
      if (students.length) { const l = fillSeats(d, r, students); left += l; seated += students.length - l }
    } })
    notify('Benches are in ' + plural(rooms.length, 'room') + '. ' + plural(seated, 'student') + ' seated.' + (left ? ' ' + left + ' need a bigger room or more students on each bench.' : '')); onClose()
  }
  return <div className="sd-setup-card"><b>Benches for {plural(rooms.length, 'room')}</b><p>Each room gets enough for its class. Rooms without a class get enough for 40 students.</p>
    <PerBench value={seats} onChange={setSeats}/><div className="sd-setup-actions"><button type="button" className="sd-btn" onClick={onClose}>Cancel</button><button type="button" className="sd-btn is-primary" onClick={run}>Add benches</button></div></div>
}
function PerBench({value, onChange}: {value: number; onChange: (v: number) => void}) {
  return <div className="sd-setup-row"><span>Students on each bench</span><span className="sd-setup-per" role="group" aria-label="Students on each bench">{[1, 2, 3, 4].map(n => <button key={n} type="button" aria-pressed={n === value} className={n === value ? 'is-on' : ''} onClick={() => onChange(n)}>{n}</button>)}</span></div>
}

function RoomPanel({design, room, sections, onBack, onAdvanced}: {design: SchoolDesign; room: Room; sections: SectionInfo[]; onBack: () => void; onAdvanced: (r: Room) => void}) {
  const {change, notify, askConfirm} = useDesign.getState(), status = roomStatus(design, room, sections), section = status.section, students = section?.students ?? [], have = benchesIn(design, room.id)
  const [seats, setSeats] = useState(have.count ? have.seats : 2), [typed, setTyped] = useState<number | null>(have.count || null)
  const count = typed ?? benchesFor(students.length, seats), plan = useMemo(() => count ? planBenches(design, room, benchOptions(design, room, count, seats)) : null, [design, room, count, seats])
  const same = have.count === count && have.seats === seats, capacity = plan?.capacity ?? 0, extra = students.length - capacity
  const allot = (key: string) => {
    const to = sections.find(s => s.key === key), run = () => change(d => { const r = d.rooms.find(x => x.id === room.id)!; if (to) allotRoom(d, r.id, to.standard, to.section, to.students); else releaseRoom(d, r.id) })
    if (to?.room && to.room.id !== room.id) askConfirm(classOf(to) + ' is in ' + to.room.name + ' now. It moves here with new seats.', run, {title: 'Move ' + classOf(to) + ' to ' + room.name + '?', confirmLabel: 'Move class'}); else run()
  }
  const place = () => {
    let left = 0, placed = 0
    change(d => { const r = d.rooms.find(x => x.id === room.id)!; placed = setBenches(d, r, count, seats)?.places.length ?? 0; if (students.length) left = fillSeats(d, r, students) })
    setTyped(placed || null)
    notify(!placed ? 'Benches removed from ' + room.name + '.' : plural(placed, 'bench', 'benches') + ' placed' + (students.length ? ', ' + plural(students.length - left, 'student') + ' seated.' + (left ? ' ' + left + ' still need a seat.' : '') : '.'))
  }
  const seatPlan = useMemo(() => new Map(section ? classPlan(design, room, section.students).map(p => [p.studentId, p]) : []), [design, room, section]), numbers = useMemo(() => benchNumbersFor(design, room.id), [design, room])
  const tips = plan && !plan.fits ? plan.suggestions.filter(t => !t.room && t.patch.seats) : []
  return <div className="sd-setup-room">
    <button type="button" className="sd-setup-back" onClick={onBack}><ArrowLeft size={15}/> All rooms</button>
    <h3>{room.name}{TAG[status.state] && <em className={'is-' + status.state}>{TAG[status.state]}</em>}</h3>
    <label className="sd-setup-field"><span>Class in this room</span><select value={section?.key ?? ''} onChange={e => allot(e.target.value)}><option value="">No class</option>{sections.map(s => <option key={s.key} value={s.key}>{classOf(s)} ({plural(s.students.length, 'student')}){s.room && s.room.id !== room.id ? ', in ' + s.room.name : ''}</option>)}</select></label>
    <div className="sd-setup-card">
      <div className="sd-setup-row"><span>Benches</span><Stepper label="Benches" value={count} max={120} onChange={setTyped}/></div>
      <PerBench value={seats} onChange={n => { setSeats(n); if (students.length) setTyped(null) }}/>
      {plan && !plan.fits ? <p className="is-warn"><AlertTriangle size={14}/> Only {plural(plan.max, 'bench', 'benches')} fit here, {plural(capacity, 'seat')}{students.length ? ' for ' + plural(students.length, 'student') : ''}.</p>
        : plan && <p className={students.length && extra > 0 ? 'is-warn' : ''}><Users size={14}/> {plural(capacity, 'seat')}{students.length ? extra > 0 ? ', ' + extra + ' too few for ' + classOf(section!) : ' for ' + plural(students.length, 'student') : ''}</p>}
      {tips.map(t => <button key={t.label} type="button" className="sd-setup-tip" onClick={() => { setSeats(t.patch.seats!); setTyped(t.patch.count!) }}><Wand2 size={14}/> {t.label}</button>)}
      <div className="sd-setup-actions">{!have.count && <button type="button" className="sd-btn" onClick={onBack}><Clock3 size={15}/> Later</button>}
        <button type="button" className="sd-btn is-primary" disabled={same && status.state !== 'short' || !count && !have.count} onClick={place}><Armchair size={15}/> {have.count ? 'Update benches' : students.length ? 'Add and seat students' : 'Add benches'}</button></div>
    </div>
    {section && have.count > 0 && <>
      <h4>{status.seated === students.length ? <><CheckCircle2 size={15}/> All {students.length} students seated</> : <><AlertTriangle size={15}/> {status.seated} of {students.length} students seated</>}</h4>
      <ul className="sd-setup-students">{students.map(s => { const p = seatPlan.get(s.person_id); return <li key={s.person_id}><UserRound size={14}/><span>{s.full_name}</span><em className={p ? '' : 'is-warn'}>{p ? 'Bench ' + (design.objects.find(o => o.id === p.benchId)?.benchLabel || numbers.get(p.benchId)) + ', seat ' + p.seat : 'No seat'}</em></li> })}</ul>
    </>}
    <div className="sd-setup-links"><button type="button" onClick={() => onAdvanced(room)}><SlidersHorizontal size={14}/> More bench models</button><button type="button" className="is-danger" onClick={() => deleteSelection([{kind: 'room', id: room.id}])}><Trash2 size={14}/> Remove room</button></div>
  </div>
}

// ---------- plan ----------

const short = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s
/** Simple drawing of one floor: every room with its class, benches and what is missing. */
function FloorMap({design, building: b, level, sections, selected, onPick}: {design: SchoolDesign; building: Building; level: number; sections: SectionInfo[]; selected?: string; onPick: (r: Room) => void}) {
  const rooms = roomsOnFloor(design, b, level), ids = new Set(rooms.map(r => r.id)), floor = floorAtLevel(b, level), benches = design.objects.filter(o => o.roomId && ids.has(o.roomId) && isSeatingBench(o.asset)), stairs = design.objects.filter(o => o.asset === 'stairs' && o.buildingId === b.id && (o.floorId === floor?.id || levelOf(design, o) === level - 1))
  return <div className="sd-setup-plan"><svg viewBox={[b.x - b.width / 2 - 1, b.z - b.depth / 2 - 1, b.width + 2, b.depth + 2].join(' ')} role="group" aria-label={floorName(level) + ' of ' + b.name}>
    <path className="sd-map-floor" d={footprintPath(b)}/>
    {stairs.map(o => <g key={o.id} transform={`translate(${o.x} ${o.z}) rotate(${-o.rotation})`} className="sd-map-stairs"><rect x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth}/>{Array.from({length: 8}, (_, i) => <line key={i} x1={-o.width / 2} x2={o.width / 2} y1={-o.depth / 2 + (i + 1) * o.depth / 9} y2={-o.depth / 2 + (i + 1) * o.depth / 9}/>)}<title>Stairs</title></g>)}
    {rooms.map(r => { const s = roomStatus(design, r, sections), label = s.section ? classOf(s.section) : r.type === 'classroom' ? '' : roomTypeLabel(r.type), fit = Math.floor(r.width / 0.62)
      // with benches the words go to the free floor in front of the board, so the seats stay in sight
      const front = s.benches ? roomFront(design, r) : '', band = front === 'north' ? r.z - r.depth / 2 + 1.35 : front === 'south' ? r.z + r.depth / 2 - 0.75 : null
      return <g key={r.id} className={'sd-map-room is-' + s.state + (r.id === selected ? ' is-selected' : '')} role="button" tabIndex={0} aria-label={r.name + ', ' + line(r, s)} onClick={() => onPick(r)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r) } }}>
        <title>{r.name + ', ' + line(r, s)}</title>
        <rect className="sd-map-box" x={r.x - r.width / 2 + 0.1} y={r.z - r.depth / 2 + 0.1} width={r.width - 0.2} height={r.depth - 0.2} rx={0.35}/>
        {benches.filter(o => o.roomId === r.id).map(o => <rect key={o.id} className="sd-map-bench" x={-o.width / 2} y={-o.depth / 2} width={o.width} height={o.depth * 0.6} rx={0.1} transform={`translate(${o.x} ${o.z}) rotate(${-o.rotation})`}/>)}
        {band !== null ? <text className="sd-map-class" x={r.x} y={band}><tspan fontWeight={700}>{short(r.number, 8)}</tspan>{label && '  ' + short(label, Math.min(fit - 4, 13))}</text> : <>
        <rect className="sd-map-plate" x={r.x - Math.min(r.width - 1, 6.4) / 2} y={r.z - 1.5} width={Math.min(r.width - 1, 6.4)} height={label ? 3 : 2.2} rx={0.4}/>
        <text className="sd-map-number" x={r.x} y={r.z + (label ? -0.25 : 0.05)}>{short(r.number, 8)}</text>{label && <text className="sd-map-class" x={r.x} y={r.z + 1}>{short(label, Math.min(fit, 13))}</text>}</>}
      </g> })}
    {!rooms.length && <text className="sd-map-empty" x={b.x} y={b.z}>No rooms on this floor yet</text>}
  </svg></div>
}
