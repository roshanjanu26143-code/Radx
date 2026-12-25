import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { byStandard, className, day } from '../exams/shared'
import { PersonPhoto } from '../peoples/photos'
import './hostel.css'

/** Name, class, photo and parent come from the student record on every read; the hostel stores only the room, leave and visits. */
type Person = { id: string; name: string; photo: string | null; admission_no: string; standard: string; section: string; gender: string }
type Resident = Person & { parent: { relation: string; name: string; phone: string } | null; room: string; joined_on: string; absent: boolean; leave: { from: string; to: string; reason: string } | null }
type Visit = { id: string; name: string; phone: string; relation: string; purpose: string; entry_at: string; exit_at: string | null; student: Person }
type Props = { schoolId: string; academicYear: string; page: string; notify: (message: string) => void }

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const time = (t: string) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' })
const has = (q: string, ...values: (string | null | undefined)[]) => { const t = q.trim().toLowerCase(); return !t || values.some(v => v?.toLowerCase().includes(t)) }

async function call<T = void>(schoolId: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc('hostel_' + name, { p_school_id: schoolId, ...args })
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'The server could not be reached. Check the connection and try again.' : error.message)
  return data as T
}
/** Reads a list, and reads it again when the window comes back, so changes in the student records appear. */
function useList<T>(schoolId: string, name: string, args: Record<string, unknown> = {}) {
  const [data, setData] = useState<T[] | null>(null), [error, setError] = useState(''), key = JSON.stringify(args), turn = useRef(0)
  const reload = useCallback(async () => { const mine = ++turn.current; try { const d = await call<T[]>(schoolId, name, JSON.parse(key)); if (mine === turn.current) { setData(d); setError('') } } catch (e) { if (mine === turn.current) setError((e as Error).message) } }, [schoolId, name, key])
  useEffect(() => { void reload(); const again = () => void reload(), t = turn; window.addEventListener('focus', again); return () => { window.removeEventListener('focus', again); t.current++ } }, [reload])
  return { data, error, reload }
}

const Who = ({ p, more }: { p: Person; more?: string }) => <span className="pg-row"><PersonPhoto name={p.name} path={p.photo} size={34}/><span><b>{p.name}</b><small>{[className(p.standard, p.section), more].filter(Boolean).join(' · ')}</small></span></span>
const Problem = ({ text, retry }: { text: string; retry?: () => void }) => text ? <p className="pg-note is-error" role="alert">{text} {retry && <button type="button" className="pg-view" onClick={retry}>Try again</button>}</p> : null

/** A small window with one form. It stays open and shows the reason when saving fails. */
function FormDialog({ title, save, saveLabel, danger, off, onClose, children }: { title: string; save: (f: Record<string, string>) => Promise<void>; saveLabel: string; danger?: boolean; off?: boolean; onClose: () => void; children: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), box = useRef<HTMLFormElement>(null), close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; box.current?.querySelector<HTMLElement>('.hs-body input,footer button')?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return }
      if (e.key !== 'Tab' || !box.current) return
      const all = [...box.current.querySelectorAll<HTMLElement>('input,button')].filter(x => !(x as HTMLButtonElement).disabled), last = all[all.length - 1]
      if (e.shiftKey && document.activeElement === all[0]) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); all[0]?.focus() }
    }
    document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); before?.focus?.() }
  }, [])
  const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setBusy(true); setError(''); try { await save(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>); onClose() } catch (x) { setError((x as Error).message); setBusy(false) } }
  return createPortal(<div className="hs-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><form ref={box} className="hs-dialog" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
    <header><h3>{title}</h3><button type="button" className="fp-close" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
    <div className="hs-body">{children}<Problem text={error}/></div>
    <footer className="pg-actions"><button className={danger ? 'secondary-action hs-danger' : 'primary-action'} disabled={busy || off}>{busy ? 'Saving…' : saveLabel}</button><button type="button" className="secondary-action" onClick={onClose}>Cancel</button></footer></form></div>, document.body)
}
const search = (value: string, onChange: (v: string) => void, label: string): FilterField => ({ key: 'q', label, type: 'search', value, onChange, placeholder: 'Search' })

export default function Hostel(p: Props) { return <div className="hs">{p.page === 'Hostel Visitors' ? <Visitors {...p}/> : <Students {...p}/>}</div> }

function Students({ schoolId, academicYear, notify }: Props) {
  const now = today(), [on, setOn] = useState(now), live = on === now, { data, error, reload } = useList<Resident>(schoolId, 'students_list', { p_on: on })
  const [q, setQ] = useState(''), [standard, setStandard] = useState(''), [state, setState] = useState(''), [win, setWin] = useState<{ t: 'add' } | { t: 'leave' | 'room' | 'remove'; s: Resident } | null>(null), [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  const all = data || [], absent = all.filter(s => s.absent).length, list = all.filter(s => (!standard || s.standard === standard) && (!state || (state === 'absent') === s.absent) && has(q, s.name, s.admission_no, s.room, s.parent?.phone))
  const fields: FilterField[] = [search(q, setQ, 'Name, admission number, room or phone'), { key: 'on', label: 'Day', type: 'date', required: true, value: on, onChange: v => { if (v && v <= now) setOn(v) } }, { key: 's', label: 'Standard', value: standard, onChange: setStandard, options: [{ value: '', label: 'All' }, ...[...new Set(all.map(s => s.standard))].filter(Boolean).sort(byStandard)] }, { key: 'a', label: 'Status', value: state, onChange: setState, options: [{ value: '', label: 'All' }, { value: 'present', label: 'Present' }, { value: 'absent', label: 'Absent' }] }]
  const away = (s: Resident) => s.leave ? 'Leave ' + day(s.leave.from) + ' to ' + day(s.leave.to) + (s.leave.reason ? ', ' + s.leave.reason : '') : ''
  const build = (scope: 'filtered' | 'all') => { const r = scope === 'all' ? all : list; return r.length ? tableDoc({ title: 'Hostel students, ' + day(on), academicYear, filters: scope === 'all' ? undefined : describeFilters(fields.filter(f => !f.required)), facts: [['Students', r.length], ['Present', r.filter(s => !s.absent).length], ['Absent', r.filter(s => s.absent).length]], head: ['Admission no.', 'Student', 'Class', 'Room', 'Parent', 'Phone', 'Status', 'Leave'], rows: r.map(s => [s.admission_no, s.name, className(s.standard, s.section), s.room, s.parent?.name, s.parent?.phone, s.absent ? 'Absent' : 'Present', away(s)]) }) : 'There are no students for this selection.' }
  const done = async (text: string) => { notify(text); await reload() }
  const back = async (s: Resident) => { setBusy(s.id); setFailed(''); try { await call(schoolId, 'mark_back', { p_student: s.id }); await done(s.absent ? s.name + ' is back and present.' : 'The leave of ' + s.name + ' is cancelled.') } catch (e) { setFailed((e as Error).message) } finally { setBusy('') } }
  return <section className="workspace-panel"><PageHead title="Hostel students" text={data ? day(on) + ': ' + (all.length - absent) + ' present, ' + absent + ' absent' : undefined}><button type="button" className="primary-action" onClick={() => setWin({ t: 'add' })}><Plus size={15}/> Add students</button><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 's', label: 'Hostel students', build }]}/></PageHead>
    <Problem text={error} retry={() => void reload()}/><Problem text={failed}/>{!live && <p className="pg-note">This is the list of a past day. <button type="button" className="pg-view" onClick={() => setOn(now)}>Go to today</button></p>}
    {!data ? !error && <div className="pg-empty" role="status">Loading students…</div> : !list.length ? <div className="pg-empty"><b>{all.length ? 'No student matches' : 'No hostel students yet'}</b>{all.length ? 'Change the filter to see more.' : live ? 'Add them from your student records.' : 'Nobody was in the hostel on this day.'}</div>
      : <div className="pg-table"><table><thead><tr><th>Student</th><th>Parent</th><th>Room</th><th>Status</th>{live && <th/>}</tr></thead><tbody>{list.map(s => <tr key={s.id}><td><Who p={s} more={s.admission_no}/></td><td>{s.parent ? <>{s.parent.name || s.parent.relation}<small><a href={'tel:' + s.parent.phone}>{s.parent.phone}</a></small></> : '—'}</td>
        <td data-label="Room">{live ? <button type="button" className="hs-room" title="Change the room" aria-label={'Room of ' + s.name + ': ' + (s.room || 'none') + '. Change'} onClick={() => setWin({ t: 'room', s })}>{s.room || 'Add'}</button> : s.room || '—'}</td><td><Badge tone={s.absent ? 'red' : 'green'}>{s.absent ? 'Absent' : 'Present'}</Badge>{s.leave && <small>{away(s)}{s.absent && live && s.leave.to < now && <b className="hs-danger"> (late)</b>}</small>}</td>
        {live && <td className="num hs-tight">{s.leave ? <button type="button" className="pg-view" disabled={busy === s.id} onClick={() => void back(s)}>{s.absent ? 'Mark back' : 'Cancel leave'}</button> : <button type="button" className="pg-view" onClick={() => setWin({ t: 'leave', s })}>Mark leave</button>} <button type="button" className="pg-view is-danger" onClick={() => setWin({ t: 'remove', s })}>Remove</button></td>}</tr>)}</tbody></table></div>}
    {win?.t === 'add' && <AddStudents schoolId={schoolId} onClose={() => setWin(null)} onDone={n => done(n === 1 ? '1 student added.' : n + ' students added.')}/>}
    {win?.t === 'leave' && <FormDialog title={'Leave for ' + win.s.name} saveLabel="Mark leave" onClose={() => setWin(null)} save={async f => { await call(schoolId, 'mark_leave', { p_student: win.s.id, p_from: f.from, p_to: f.to, p_reason: f.reason }); await done(win.s.name + ' is on leave and marked absent for those days.') }}><p className="hs-text">The student is absent from the first day until you press Mark back.</p><div className="pg-form"><label>First day<input name="from" type="date" required defaultValue={now}/></label><label>Last day<input name="to" type="date" required defaultValue={now}/></label><label className="is-wide">Reason<input name="reason" maxLength={200} placeholder="Optional"/></label></div></FormDialog>}
    {win?.t === 'room' && <FormDialog title={'Room of ' + win.s.name} saveLabel="Save" onClose={() => setWin(null)} save={async f => { await call(schoolId, 'set_room', { p_student: win.s.id, p_room: f.room }); await done('Room saved.') }}><div className="pg-form"><label>Room<input name="room" maxLength={30} defaultValue={win.s.room} placeholder="101"/></label></div></FormDialog>}
    {win?.t === 'remove' && <FormDialog title={'Remove ' + win.s.name + ' from the hostel?'} saveLabel="Remove" danger onClose={() => setWin(null)} save={async () => { await call(schoolId, 'remove_student', { p_student: win.s.id }); await done(win.s.name + ' was removed from the hostel.') }}><p className="hs-text">The student record stays. Past leave and visits stay too.</p></FormDialog>}
  </section>
}

function AddStudents({ schoolId, onClose, onDone }: { schoolId: string; onClose: () => void; onDone: (n: number) => Promise<void> }) {
  const { data, error } = useList<Person>(schoolId, 'candidates'), [q, setQ] = useState(''), [picked, setPicked] = useState<string[]>([]), list = (data || []).filter(s => has(q, s.name, s.admission_no, className(s.standard, s.section)))
  return <FormDialog title="Add students" saveLabel={picked.length ? 'Add ' + picked.length : 'Add'} off={!picked.length} onClose={onClose} save={async f => onDone(await call<number>(schoolId, 'add_students', { p_students: picked, p_room: f.room }))}>
    <div className="pg-form"><label>Find in student records<input type="search" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} placeholder="Name, admission number or class"/></label><label>Room<input name="room" maxLength={30} placeholder="Optional"/></label></div><Problem text={error}/>
    <div className="hs-found">{!data ? !error && <p>Loading students…</p> : !list.length ? <p>No student matches.</p> : list.slice(0, 60).map(s => <label key={s.id}><input type="checkbox" checked={picked.includes(s.id)} onChange={e => setPicked(v => e.target.checked ? [...v, s.id] : v.filter(x => x !== s.id))}/><Who p={s} more={s.admission_no}/></label>)}{list.length > 60 && <p>{list.length - 60} more. Search to narrow the list.</p>}</div></FormDialog>
}

function Visitors({ schoolId, academicYear, notify }: Props) {
  const now = today(), [from, setFrom] = useState(now), [to, setTo] = useState(now), { data, error, reload } = useList<Visit>(schoolId, 'visitors_list', { p_from: from, p_to: to }), residents = useList<Resident>(schoolId, 'students_list')
  const [q, setQ] = useState(''), [adding, setAdding] = useState(false), [student, setStudent] = useState(''), [find, setFind] = useState(''), [busy, setBusy] = useState(''), [failed, setFailed] = useState('')
  const all = data || [], inside = all.filter(v => !v.exit_at).length, list = all.filter(v => has(q, v.name, v.phone, v.student.name, v.student.admission_no)), chosen = residents.data?.find(s => s.id === student), found = (residents.data || []).filter(s => has(find, s.name, s.admission_no, s.room)).slice(0, 8)
  const date = (key: string, label: string, value: string, set: (v: string) => void): FilterField => ({ key, label, type: 'date', required: true, value, onChange: v => { if (v) set(v) } })
  const fields = [search(q, setQ, 'Visitor, phone or student'), date('f', 'From', from, v => { setFrom(v); if (v > to) setTo(v) }), date('t', 'To', to, v => { setTo(v); if (v < from) setFrom(v) })]
  const build = (scope: 'filtered' | 'all') => { const r = scope === 'all' ? all : list; return r.length ? tableDoc({ title: 'Hostel visitors, ' + (from === to ? day(from) : day(from) + ' to ' + day(to)), academicYear, filters: scope === 'all' ? undefined : describeFilters(fields.filter(f => !f.required)), head: ['Visitor', 'Phone', 'Relation', 'Student', 'Class', 'Purpose', 'Entry', 'Exit'], rows: r.map(v => [v.name, v.phone, v.relation, v.student.name, className(v.student.standard, v.student.section), v.purpose, time(v.entry_at), v.exit_at ? time(v.exit_at) : 'Inside']) }) : 'There are no visitors for this selection.' }
  const open = () => { setStudent(''); setFind(''); setAdding(true) }
  const exit = async (v: Visit) => { setBusy(v.id); setFailed(''); try { await call(schoolId, 'visitor_exit', { p_id: v.id }); notify(v.name + ' has left.'); await reload() } catch (e) { setFailed((e as Error).message) } finally { setBusy('') } }
  return <section className="workspace-panel"><PageHead title="Hostel visitors" text={data ? (from === to ? day(from) : day(from) + ' to ' + day(to)) + ': ' + (inside ? inside + ' inside now' : 'nobody inside now') : undefined}><button type="button" className="primary-action" onClick={open}><Plus size={15}/> New entry</button><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'v', label: 'Visitor list', build }]}/></PageHead><Problem text={error} retry={() => void reload()}/><Problem text={failed}/>
    {!data ? !error && <div className="pg-empty" role="status">Loading visitors…</div> : !list.length ? <div className="pg-empty"><b>{all.length ? 'No visitor matches' : 'No visitors'}</b>{all.length ? 'Change the filter to see more.' : 'Choose other days with the filter button, or add a new entry.'}</div>
      : <div className="pg-table"><table><thead><tr><th>Visitor</th><th>Student</th><th>Purpose</th><th>Entry</th><th>Exit</th></tr></thead><tbody>{list.map(v => <tr key={v.id}><td><b>{v.name}</b><small>{[v.relation, v.phone].filter(Boolean).join(' · ')}</small></td><td><Who p={v.student}/></td><td data-label="Purpose">{v.purpose || '—'}</td><td className="hs-tight" data-label="Entry">{time(v.entry_at)}</td><td className="hs-tight" data-label={v.exit_at ? 'Exit' : undefined}>{v.exit_at ? time(v.exit_at) : <button type="button" className="pg-view" disabled={busy === v.id} onClick={() => void exit(v)}>Mark exit</button>}</td></tr>)}</tbody></table></div>}
    {adding && <FormDialog title="Visitor entry" saveLabel="Save entry" off={!chosen} onClose={() => setAdding(false)} save={async f => { await call(schoolId, 'visitor_entry', { p_student: student, p_name: f.name, p_phone: f.phone, p_relation: f.relation, p_purpose: f.purpose }); notify(f.name + ' is inside.'); await reload() }}>
      {chosen ? <div className="hs-chosen"><Who p={chosen} more={chosen.room && 'Room ' + chosen.room}/><button type="button" className="pg-view" onClick={() => setStudent('')}>Change</button></div> : <><label className="pg-field">Student to visit<input className="pg-input" type="search" value={find} onChange={e => setFind(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} placeholder="Name, admission number or room"/></label><Problem text={residents.error}/><div className="hs-found">{!residents.data ? !residents.error && <p>Loading students…</p> : found.length ? found.map(s => <button key={s.id} type="button" onClick={() => setStudent(s.id)}><Who p={s} more={s.absent ? 'absent, on leave' : s.room && 'Room ' + s.room}/></button>) : <p>{residents.data.length ? 'No hostel student matches.' : 'Add hostel students first.'}</p>}</div></>}
      <div className="pg-form"><label>Visitor name<input name="name" required minLength={2} maxLength={100}/></label><label>Mobile number<input name="phone" type="tel" inputMode="tel" required maxLength={16}/></label><label>Relation<input name="relation" maxLength={40} placeholder="Father"/></label><label>Purpose<input name="purpose" maxLength={200} placeholder="Optional"/></label></div><p className="hs-text">The entry time is saved automatically.</p></FormDialog>}
  </section>
}
