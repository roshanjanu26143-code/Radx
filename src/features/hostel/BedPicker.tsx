import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { fits, floorName, freeBeds, roomViews, suggestBeds, type Context, type Student } from './api'

export type Bed = { room: string; bed: number }
/** Building, floor, room and bed, with only the free beds that suit the student. The database checks the choice again when it is saved. */
export default function BedPicker({ ctx, student, value, onChange, from }: { ctx: Context; student: Student; value: Bed | null; onChange: (b: Bed | null) => void; from?: string }) {
  const rooms = roomViews(ctx).filter(r => r.free > 0 && fits(student, r.building)), chosen = rooms.find(r => r.id === value?.room), [b, setB] = useState(''), [f, setF] = useState('')
  const building = chosen?.building_id || b, floor = chosen ? String(chosen.floor) : f, buildings = ctx.buildings.filter(x => rooms.some(r => r.building_id === x.id)), floors = [...new Set(rooms.filter(r => r.building_id === building).map(r => r.floor))].sort((x, y) => x - y)
  if (!student.gender.trim()) return <p className="pg-note is-warn">The admission record of {student.name} has no gender, so the right hostel cannot be checked. Add it to the student record first.</p>
  if (!rooms.length) return <p className="pg-note is-warn">No free bed suits this student. Add rooms, or open rooms that are closed for maintenance.</p>
  const ideas = suggestBeds(rooms, student, from)
  return <>{!!ideas.length && <div className="hs-ideas"><span><Sparkles size={15}/> Suggested beds</span>{ideas.map(s => <button key={s.room.id} type="button" aria-pressed={value?.room === s.room.id && value.bed === s.bed} onClick={() => onChange({ room: s.room.id, bed: s.bed })}><b>Room {s.room.number}, bed {s.bed}</b><small>{s.room.building.name} · {s.reason}</small></button>)}</div>}
    <div className="pg-form"><label>Building<select value={building} onChange={e => { setB(e.target.value); setF(''); onChange(null) }}><option value="">Choose</option>{buildings.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Floor<select value={floor} disabled={!building} onChange={e => { setB(building); setF(e.target.value); onChange(null) }}><option value="">Choose</option>{floors.map(x => <option key={x} value={x}>{floorName(x)}</option>)}</select></label>
      <label>Room<select value={value?.room || ''} disabled={floor === ''} onChange={e => { const r = rooms.find(x => x.id === e.target.value); if (r) onChange({ room: r.id, bed: freeBeds(r)[0] }); else { setB(building); setF(floor); onChange(null) } }}><option value="">Choose</option>{rooms.filter(r => r.building_id === building && String(r.floor) === floor).map(r => <option key={r.id} value={r.id}>{r.number}, {r.type}, {r.free} free</option>)}</select></label>
      <label>Bed<select value={value?.bed || ''} disabled={!chosen} onChange={e => onChange({ room: value!.room, bed: Number(e.target.value) })}>{!chosen && <option value="">Choose</option>}{chosen && freeBeds(chosen).map(x => <option key={x} value={x}>Bed {x}</option>)}</select></label></div></>
}
