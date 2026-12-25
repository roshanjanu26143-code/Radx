import { useEffect } from 'react'
import { BedDouble, Building2, DoorOpen, IndianRupee, LogOut, UsersRound, Wrench } from 'lucide-react'
import { PageHead } from '../common/DetailView'
import FilterPanel from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { Trend } from '../exams/Charts'
import { money } from '../fees/shared'
import { plural, roomViews, stamp, useCall, type Overview as Data, type PageProps, type RoomView } from './api'
import { Alerts, Columns, Empty, Parts, Person, Problem, RowBars, Timeline } from './ui'

const used = (r: RoomView[]) => r.reduce((n, x) => n + x.people.length, 0), beds = (r: RoomView[]) => r.reduce((n, x) => n + x.beds, 0)
const share = (r: RoomView[]) => beds(r) ? Math.round(used(r) / beds(r) * 100) + '%' : '—'
export const attendancePoints = (d: Data) => d.attendance.map(a => ({ label: new Date(a.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), value: a.present + a.absent ? a.present / (a.present + a.absent) * 100 : 0, detail: a.absent + ' absent, ' + a.away + ' on leave or permission' }))
export const roomParts = (rooms: RoomView[]) => ([['Full', 'full', ['full', 'over']], ['Some beds free', 'partly', ['partly']], ['Empty', 'empty', ['empty']], ['Maintenance', 'closed', ['maintenance']]] as const).map(([label, tone, states]) => ({ label, tone, value: rooms.filter(r => (states as readonly string[]).includes(r.state)).length }))

export default function Overview({ schoolId, academicYear, ctx, reload, pages, onPage, can }: PageProps) {
  const { data, error, reload: again } = useCall<Data>(schoolId, 'overview'), rooms = roomViews(ctx)
  useEffect(() => { const t = window.setInterval(() => { if (!document.hidden) { void again(); void reload() } }, 60_000); return () => window.clearInterval(t) }, [again, reload])
  if (!ctx.buildings.length) return <section className="workspace-panel"><PageHead title="Hostel overview"/><Empty title="Set up your hostel">{can('buildings') && pages.includes('Hostel Buildings') ? <>Add the first building, then its rooms. Students are chosen from the records you already have.<button type="button" className="primary-action hs-auto" onClick={() => onPage('Hostel Buildings')}>Add a building</button></> : 'The school Admin has not added a hostel building yet.'}</Empty></section>
  const session = new Map(ctx.settings.sessions.map(s => [s.key, s.name])), building = new Map(ctx.buildings.map(b => [b.id, b.name]))
  const free = rooms.reduce((n, r) => n + r.free, 0), closed = rooms.filter(r => r.state === 'maintenance').reduce((n, r) => n + r.beds, 0), of = (t: string) => rooms.filter(r => r.building.type === t), wait = data ? '' : '…'
  const tiles: { icon: typeof BedDouble; value: string | number; label: string; more?: string; page: string }[] = [
    { icon: Building2, value: ctx.buildings.length, label: 'Hostel buildings', page: 'Hostel Buildings' }, { icon: DoorOpen, value: rooms.length, label: 'Rooms', page: 'Rooms & Beds' },
    { icon: BedDouble, value: beds(rooms), label: 'Bed capacity', page: 'Rooms & Beds' }, { icon: BedDouble, value: used(rooms), label: 'Occupied beds', more: share(rooms), page: 'Rooms & Beds' },
    { icon: BedDouble, value: free, label: 'Available beds', more: closed ? closed + ' closed for maintenance' : undefined, page: 'Rooms & Beds' }, { icon: UsersRound, value: ctx.residents.length, label: 'Hostel students', page: 'Hostel Allocation' },
    { icon: UsersRound, value: share(of('boys')), label: 'Boys hostel occupancy', more: used(of('boys')) + ' of ' + beds(of('boys')), page: 'Rooms & Beds' }, { icon: UsersRound, value: share(of('girls')), label: 'Girls hostel occupancy', more: used(of('girls')) + ' of ' + beds(of('girls')), page: 'Rooms & Beds' },
    { icon: LogOut, value: data?.on_leave ?? wait, label: 'Students on leave', more: data?.leave_waiting ? plural(data.leave_waiting, 'request') + ' waiting' : undefined, page: 'Hostel Leave' },
    { icon: Wrench, value: data?.complaints.open ?? wait, label: 'Pending complaints', more: data?.complaints.overdue ? data.complaints.overdue + ' overdue' : undefined, page: 'Hostel Complaints' },
    ...(data?.fees ? [{ icon: IndianRupee, value: money(data.fees.due), label: 'Pending hostel fees', more: data.fees.students ? plural(data.fees.students, 'student') : undefined, page: 'Hostel Fees' }] : []),
  ]
  const build = () => tableDoc({ title: 'Hostel overview', academicYear, facts: tiles.map(t => [t.label, String(t.value)] as [string, string]), head: ['Building', 'Type', 'Rooms', 'Beds', 'Occupied', 'Available', 'Occupancy'], rows: ctx.buildings.map(b => { const r = rooms.filter(x => x.building_id === b.id); return [b.name, b.type === 'boys' ? 'Boys' : 'Girls', r.length, beds(r), used(r), r.reduce((n, x) => n + x.free, 0), share(r)] }) })
  return <section className="workspace-panel"><PageHead title="Hostel overview" text={'As of ' + stamp(new Date().toISOString())}><FilterPanel schoolId={schoolId} documents={[{ id: 'overview', label: 'Hostel overview', scopes: ['filtered'], build }]}/></PageHead>
    <Problem text={error} retry={() => void again()}/>
    <div className="hs-tiles">{tiles.map(t => { const inside = <><t.icon size={18}/><b>{t.value}</b><span>{t.label}</span>{t.more && <small>{t.more}</small>}</>; return pages.includes(t.page) ? <button key={t.label} type="button" onClick={() => onPage(t.page)}>{inside}</button> : <div key={t.label}>{inside}</div> })}</div>
    {data && <>
      <div className="hs-two"><div className="hs-card"><h3>Needs attention</h3><Alerts items={data.alerts} pages={pages} onPage={onPage}/></div>
        <div className="hs-card"><h3>Absent today {!!data.absent.length && <em className="hs-count">{data.absent.length}</em>}</h3>{data.absent.length ? <ul className="hs-list">{data.absent.slice(0, 12).map(a => <li key={a.student_id + a.session}><Person name={a.student} photo={a.photo} standard={a.standard} section={a.section} more={'Room ' + a.room}/><small>{session.get(a.session) || a.session}<br/>{building.get(a.building_id)}</small></li>)}{data.absent.length > 12 && <li><small>and {data.absent.length - 12} more</small></li>}</ul> : <div className="hs-calm">Nobody has been marked absent today.</div>}</div></div>
      <div className="hs-charts"><Parts title="Room occupancy" items={roomParts(rooms)}/>
        <RowBars title="Students by building" note="of all beds" items={ctx.buildings.map(b => { const r = rooms.filter(x => x.building_id === b.id); return { label: b.name, value: used(r), of: beds(r), text: used(r) + ' of ' + beds(r) } })}/>
        {data.collection && <Columns title="Hostel fees collected" items={data.collection.map(c => ({ label: new Date(c.month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' }), value: Number(c.amount), text: money(Number(c.amount)) }))}/>}
        <div className="hs-trend"><Trend title="Attendance, last 14 days" items={attendancePoints(data)}/></div></div>
      <div className="hs-card"><h3>Recent activity</h3><Timeline items={data.activity}/></div></>}
    {!data && !error && <div className="pg-empty" role="status">Loading today…</div>}
  </section>
}
