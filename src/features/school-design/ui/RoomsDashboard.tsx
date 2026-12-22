import {useMemo, useState} from 'react'
import {Eye, PencilRuler, Search} from 'lucide-react'
import {classCapacity, sectionKey} from '../classAllotment'
import {roomCapacity, type StudentInfo} from '../examSync'
import {floorName, levelOf, roomCode, roomTypeCanHostExams, roomTypeLabel, ROOM_TYPES} from '../geometry'
import {useSeating} from '../seating'
import {useDesign} from '../store'
import type {Room} from '../types'
import {showRoom, walkInside} from './commands'

const NONE = '–'

/** Every room of the school with its size, capacity, class and exam use. */
export default function RoomsDashboard({students, onOpen}: {students: StudentInfo[]; onOpen: (mode: 'design' | 'class') => void}) {
  const design = useDesign(s => s.design)
  const data = useSeating(s => s.data)
  const {change, notify} = useDesign.getState()
  const [q, setQ] = useState(''), [floor, setFloor] = useState(''), [type, setType] = useState(''), [use, setUse] = useState('')
  const today = new Date().toISOString().slice(0, 10)
  const rows = useMemo(() => {
    const strength = new Map<string, number>()
    students.forEach(s => { const k = sectionKey(s.standard, s.section); strength.set(k, (strength.get(k) ?? 0) + 1) })
    // upcoming exam sessions per linked exam room
    const booked = new Map<string, Set<string>>()
    data?.seats.forEach(s => { if (s.exam_date >= today) booked.set(s.room_id, (booked.get(s.room_id) ?? new Set()).add(s.exam_date + (s.start_time ?? ''))) })
    return design.rooms.map(r => {
      const b = design.buildings.find(x => x.id === r.buildingId)
      const capacity = r.examAvailable || r.standard ? Math.max(classCapacity(design, r), roomCapacity(design, r)) : roomCapacity(design, r)
      return {r, code: roomCode(design, r), building: b?.name ?? '', level: levelOf(design, r), floorId: r.floorId, area: r.width * r.depth, capacity, occupied: r.standard ? strength.get(sectionKey(r.standard, r.section)) ?? 0 : 0,
        sessions: r.examRoomId ? booked.get(r.examRoomId)?.size ?? 0 : 0}
    }).sort((a, b) => a.building.localeCompare(b.building) || a.level - b.level || a.code.localeCompare(b.code, undefined, {numeric: true}))
  }, [design, students, data, today])
  const shown = rows.filter(x => (!floor || x.floorId === floor) && (!type || x.r.type === type)
    && (!use || (use === 'free' ? x.r.type === 'classroom' && !x.r.standard : use === 'allotted' ? !!x.r.standard : use === 'exam' ? x.r.examAvailable && x.capacity > 0 : x.occupied > x.capacity))
    && (!q.trim() || (x.code + ' ' + x.r.name + ' ' + x.r.standard + ' ' + x.r.section).toLowerCase().includes(q.trim().toLowerCase())))
  const sum = (f: (x: typeof rows[number]) => number) => rows.reduce((n, x) => n + f(x), 0)
  const capacity = sum(x => x.capacity), occupied = sum(x => Math.min(x.occupied, x.capacity)), classrooms = rows.filter(x => x.r.type === 'classroom')
  const examReady = rows.filter(x => x.r.examAvailable && x.capacity > 0)
  const kinds = ROOM_TYPES.map(t => ({...t, n: rows.filter(x => x.r.type === t.value).length})).filter(t => t.n)
  const update = (id: string, fn: (r: Room) => void) => change(d => { const r = d.rooms.find(x => x.id === id); if (r) fn(r) })
  const tiles: [string, string | number, string][] = [
    ['Floors', design.buildings.reduce((n, b) => n + b.floors.length, 0), design.buildings.length + ' building' + (design.buildings.length === 1 ? '' : 's')],
    ['Rooms', rows.length, sum(x => x.area).toFixed(0) + ' m² floor area'],
    ['Total seats', capacity, 'from the furniture in the plan'],
    ['Occupied', occupied, 'by allotted classes'],
    ['Available', Math.max(0, capacity - occupied), 'seats free every day'],
    ['Classrooms allotted', classrooms.filter(x => x.r.standard).length + ' / ' + classrooms.length, rows.filter(x => x.occupied > x.capacity).length + ' over capacity'],
    ['Exam rooms ready', examReady.length, examReady.reduce((n, x) => n + roomCapacity(design, x.r), 0) + ' exam seats'],
  ]
  return <div className="sd-dash">
    <div className="sd-tiles">{tiles.map(([label, value, note]) => <div key={label}><span>{label}</span><b>{value}</b><small>{note}</small></div>)}</div>
    {!rows.length ? <div className="sd-dash-empty"><p>No rooms in the plan yet. Draw the first one and it will show up here with its size and seats.</p><button type="button" className="sd-tb-btn is-primary" onClick={() => onOpen('design')}><PencilRuler size={14}/> Open the floor plan</button></div> : <>
      <div className="sd-dash-floors">{design.buildings.map(b => <section key={b.id}><h4>{b.name}</h4><div>{[...b.floors].sort((p, s) => p.level - s.level).map(f => {
        const list = rows.filter(x => x.floorId === f.id), cap = list.reduce((n, x) => n + x.capacity, 0), occ = list.reduce((n, x) => n + Math.min(x.occupied, x.capacity), 0)
        return <button key={f.id} type="button" className={floor === f.id ? 'is-active' : ''} aria-pressed={floor === f.id} onClick={() => setFloor(floor === f.id ? '' : f.id)}><b>{f.name}</b><span>{list.length} room{list.length === 1 ? '' : 's'} · {occ} of {cap} seats used</span><i className="sd-meter"><i style={{width: (cap ? occ / cap * 100 : 0) + '%'}}/></i></button>
      })}</div></section>)}
        <section><h4>Room categories</h4><div className="sd-kinds">{kinds.map(t => <button key={t.value} type="button" className={type === t.value ? 'is-active' : ''} aria-pressed={type === t.value} onClick={() => setType(type === t.value ? '' : t.value)}><i style={{background: t.color}}/>{t.label}<b>{t.n}</b></button>)}</div></section>
      </div>
      <div className="sd-filters">
        <label className="sd-search is-flush"><Search size={14}/><input aria-label="Search rooms" placeholder="Search room, name or class" value={q} onChange={e => setQ(e.target.value)}/></label>
        <select aria-label="Use" value={use} onChange={e => setUse(e.target.value)}><option value="">All uses</option><option value="allotted">Allotted to a class</option><option value="free">Free classrooms</option><option value="exam">Ready for exams</option><option value="over">Over capacity</option></select>
        <span className="sd-count">{shown.length} of {rows.length} rooms</span>
      </div>
      <div className="sd-table-wrap"><table className="sd-table"><thead><tr><th>Room ID</th><th>Name</th><th>Category</th><th>Building and floor</th><th className="num">Size</th><th className="num">Area</th><th className="num">Seats</th><th className="num">Occupied</th><th className="num">Available</th><th>Class</th><th>Exams</th><th/></tr></thead>
        <tbody>{shown.map(x => <tr key={x.r.id}>
          <td><code>{x.code}</code></td>
          <td><input className="sd-cell" aria-label={'Name of ' + x.code} defaultValue={x.r.name} key={x.r.name} onBlur={e => { const v = e.target.value.trim(); if (v && v !== x.r.name) { update(x.r.id, r => { r.name = v }); notify(x.code + ' renamed to ' + v + '.') } else e.target.value = x.r.name }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}/></td>
          <td>{roomTypeLabel(x.r.type)}</td><td>{x.building}, {floorName(x.level)}</td><td className="num">{x.r.width.toFixed(1)} × {x.r.depth.toFixed(1)} m</td><td className="num">{x.area.toFixed(1)} m²</td>
          <td className="num">{x.capacity || NONE}</td><td className={'num' + (x.occupied > x.capacity ? ' is-warn' : '')}>{x.r.standard ? x.occupied : NONE}</td><td className="num">{x.capacity ? Math.max(0, x.capacity - x.occupied) : NONE}</td>
          <td>{x.r.standard ? <span className={'sd-tag ' + (x.occupied > x.capacity ? 'is-warn' : 'is-ok')}>{x.r.standard} {x.r.section}</span> : x.r.type === 'classroom' ? <button type="button" className="sd-link" onClick={() => { onOpen('class'); showRoom(x.r) }}>Allot</button> : NONE}</td>
          <td>{roomTypeCanHostExams(x.r.type) ? <label className="sd-check"><input type="checkbox" checked={x.r.examAvailable} onChange={e => { const on = e.target.checked; update(x.r.id, r => { r.examAvailable = on }) }}/><span>{!x.r.examAvailable ? 'Off' : x.sessions ? x.sessions + ' session' + (x.sessions === 1 ? '' : 's') : x.capacity ? 'Available' : 'No seats'}</span></label> : NONE}</td>
          <td><div className="sd-row-actions"><button type="button" title="Edit on the floor plan" aria-label={'Edit ' + x.code} onClick={() => { onOpen('design'); showRoom(x.r); useDesign.getState().select({kind: 'room', id: x.r.id}) }}><PencilRuler size={13}/></button><button type="button" title="Walk inside in 3D" aria-label={'Walk inside ' + x.code} onClick={() => { onOpen('design'); walkInside(x.r) }}><Eye size={13}/></button></div></td>
        </tr>)}</tbody></table>{!shown.length && <p className="sd-empty">No rooms match. Clear a filter to see more.</p>}</div>
    </>}
  </div>
}
