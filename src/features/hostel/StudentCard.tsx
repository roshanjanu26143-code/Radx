import { useState, type FormEvent } from 'react'
import DetailView, { Badge, Facts } from '../common/DetailView'
import FilterPanel from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { className, day } from '../exams/shared'
import { money } from '../fees/shared'
import { PersonPhoto } from '../peoples/photos'
import { call, capital, useAct, useCall, type Activity, type Contact, type PageProps, type Resident, type Student } from './api'
import BedPicker, { type Bed } from './BedPicker'
import { Dialog, Problem, Timeline } from './ui'

type Profile = Student & {
  contacts?: Contact[]; stays: { id: string; building: string; room: string; bed: number; joined_on: string; left_on: string | null; status: string; end_reason: string; year: string }[]; attendance: { present: number; absent: number; leave: number; permission: number }
  leaves: { leave_no: string; type: string; from_date: string; to_date: string; status: string; departed_at: string | null; returned_at: string | null }[]; food: { diet: string; allergies: string } | null; fees: { charged: number; paid: number; due: number } | null; activity: Activity[]
}
export const STAY: Record<string, string> = { active: 'Living here', transferred: 'Moved', left: 'Left' }

/** The hostel profile of one student. Name, class and parents come from the student record. */
export function StudentProfile({ id, back, onBack, onMove, onLeave, ...p }: PageProps & { id: string; back: string; onBack: () => void; onMove?: (r: Resident) => void; onLeave?: (r: Resident) => void }) {
  const { schoolId, academicYear, ctx, can, openCollect } = p, { data: s, error, reload } = useCall<Profile>(schoolId, 'student', { p_student: id }), r = ctx.residents.find(x => x.id === id), stay = s?.stays[0]
  if (!s) return <DetailView title={r?.name || 'Student'} back={back} onBack={onBack}>{error ? <Problem text={error} retry={() => void reload()}/> : <div className="pg-empty" role="status">Loading…</div>}</DetailView>
  const facts: [string, string][] = [['Admission number', s.admission_no], ['Class', className(s.standard, s.section)], ['Building', stay?.building || ''], ['Room', stay?.room || ''], ['Bed', String(stay?.bed || '')], ['Status', STAY[stay?.status || ''] || ''], ['Joined the hostel', stay ? day(s.stays[s.stays.length - 1].joined_on) : ''], ['Left', stay?.left_on ? day(stay.left_on) : ''], ['Food', s.food ? s.food.diet + (s.food.allergies ? ', allergic to ' + s.food.allergies : '') : '']]
  const doc = () => tableDoc({ title: 'Hostel profile of ' + s.name, academicYear, facts: facts.filter(f => f[1]), head: ['Building', 'Room', 'Bed', 'From', 'To', 'Status', 'Reason'], rows: s.stays.map(x => [x.building, x.room, x.bed, day(x.joined_on), x.left_on ? day(x.left_on) : '', STAY[x.status], x.end_reason]) })
  return <DetailView title={s.name} badge={<Badge tone={r ? r.out ? 'amber' : 'green' : 'grey'}>{r ? r.out ? 'On leave' : 'In the hostel' : 'Left the hostel'}</Badge>} subtitle={className(s.standard, s.section)} back={back} onBack={onBack} actions={<>{r && can('allocate') && <>{onMove && <button type="button" className="secondary-action" onClick={() => onMove(r)}>Move</button>}{onLeave && <button type="button" className="secondary-action hs-danger" onClick={() => onLeave(r)}>Record leaving</button>}</>}<FilterPanel schoolId={schoolId} documents={[{ id: 's', label: 'Hostel profile', scopes: ['filtered'], build: doc }]}/></>}>
    <div className="pf-who hs-profile"><PersonPhoto name={s.name} path={s.photo} size={92}/><Facts items={facts}/></div>
    {!!s.contacts?.length && <Facts items={s.contacts.map(c => [c.relation, <>{c.name || c.relation}<br/><a href={'tel:' + c.phone}>{c.phone}</a></>] as [string, React.ReactNode])}/>}
    <div className="pg-stats">{Object.entries(s.attendance).map(([k, n]) => <div key={k}><b>{n}</b><span>{k === 'leave' ? 'On leave' : capital(k)}, 30 days</span></div>)}{s.fees && <><div><b>{money(Number(s.fees.paid))}</b><span>Hostel fees paid</span></div><div><b>{money(Number(s.fees.due))}</b><span>Hostel fees pending</span></div></>}</div>
    {!!s.fees && Number(s.fees.due) > 0 && openCollect && <button type="button" className="secondary-action hs-auto" onClick={() => openCollect(s.id)}>Collect in Finance</button>}
    <h3 className="pg-section">Room history</h3><div className="pg-table"><table><thead><tr><th>Building</th><th>Room</th><th>Bed</th><th>Joined</th><th>Left</th><th>Status</th><th>Reason</th></tr></thead><tbody>{s.stays.map(x => <tr key={x.id}><td>{x.building}</td><td>{x.room}</td><td>{x.bed}</td><td>{day(x.joined_on)}</td><td>{x.left_on ? day(x.left_on) : '—'}</td><td>{STAY[x.status]}</td><td>{x.end_reason || '—'}</td></tr>)}</tbody></table></div>
    {!!s.leaves.length && <><h3 className="pg-section">Leave</h3><div className="pg-table"><table><thead><tr><th>Leave</th><th>Type</th><th>Days</th><th>Status</th></tr></thead><tbody>{s.leaves.map(l => <tr key={l.leave_no}><td>{l.leave_no}</td><td>{l.type}</td><td>{day(l.from_date)} to {day(l.to_date)}</td><td>{l.returned_at ? 'Returned' : l.departed_at ? 'Outside' : capital(l.status)}</td></tr>)}</tbody></table></div></>}
    <h3 className="pg-section">Activity</h3><Timeline items={s.activity}/>
  </DetailView>
}

/** Move to another bed, or leave the hostel. */
export function StayDialog({ kind, resident: r, onClose, onDone, schoolId, ctx, notify, reload }: PageProps & { kind: 'move' | 'leave'; resident: Resident; onClose: () => void; onDone?: () => void }) {
  const [bed, setBed] = useState<Bed | null>(null), { busy, error, act } = useAct(), room = ctx.rooms.find(x => x.id === r.room_id)
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget), on = String(f.get('on')), reason = String(f.get('reason'))
    if (await act(() => kind === 'move' ? call(schoolId, 'transfer', { p_allocation: r.allocation_id, p_room: bed!.room, p_bed: bed!.bed, p_on: on, p_reason: reason }) : call(schoolId, 'vacate', { p_allocation: r.allocation_id, p_on: on, p_reason: reason }))) { notify(kind === 'move' ? r.name + ' has moved.' : r.name + ' has left the hostel. The bed is free.'); await reload(); onDone?.(); onClose() }
  }
  return <Dialog wide={kind === 'move'} title={kind === 'move' ? 'Move ' + r.name : r.name + ' leaves the hostel'} onClose={onClose}><form onSubmit={save}><p className="hs-text">Now in room {room?.number}, bed {r.bed}.{kind === 'leave' && ' The bed becomes free. The history and the fees stay.'}</p>
    {kind === 'move' && <BedPicker ctx={ctx} student={r} value={bed} onChange={setBed} from={r.room_id}/>}
    <div className="pg-form hs-gap"><label>{kind === 'move' ? 'Date of the move' : 'Leaving date'}<input name="on" type="date" required defaultValue={ctx.today} min={r.joined_on} max={ctx.today}/></label><label className="is-wide">Reason<input name="reason" required minLength={3} maxLength={300}/></label></div>
    <Problem text={error}/><div className="pg-actions"><button className={kind === 'move' ? 'primary-action' : 'secondary-action hs-danger'} disabled={busy || kind === 'move' && !bed}>{busy ? 'Saving…' : kind === 'move' ? 'Move student' : 'Record leaving'}</button><button type="button" className="secondary-action" onClick={onClose}>Cancel</button></div></form></Dialog>
}
