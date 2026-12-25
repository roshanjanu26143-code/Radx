import { useState, type FormEvent } from 'react'
import { Building2, Plus } from 'lucide-react'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { Trend } from '../exams/Charts'
import { money } from '../fees/shared'
import { call, floorName, has, roomViews, useAct, useCall, type Building, type Overview, type PageProps } from './api'
import { attendancePoints, roomParts } from './Overview'
import { Alerts, Ask, Empty, Parts, pickField, Problem, RowBars, searchField, Timeline } from './ui'

const typeName = (b: Building) => b.type === 'boys' ? 'Boys hostel' : 'Girls hostel'
const Status = ({ b }: { b: Building }) => <Badge tone={b.status === 'active' ? 'green' : 'grey'}>{b.status === 'active' ? 'Active' : 'Maintenance'}</Badge>

export default function Buildings(p: PageProps) {
  const { schoolId, academicYear, ctx, can } = p, [q, setQ] = useState(''), [type, setType] = useState(''), [status, setStatus] = useState(''), [edit, setEdit] = useState<Building | 'new' | null>(null), [openId, setOpen] = useState('')
  const rooms = roomViews(ctx), open = ctx.buildings.find(b => b.id === openId), of = (b: Building) => { const r = rooms.filter(x => x.building_id === b.id); return { rooms: r, beds: r.reduce((n, x) => n + x.beds, 0), used: r.reduce((n, x) => n + x.people.length, 0), free: r.reduce((n, x) => n + x.free, 0) } }
  const list = ctx.buildings.filter(b => (!type || b.type === type) && (!status || b.status === status) && has(q, b.name, b.code, b.warden, b.address))
  if (edit) return <BuildingForm {...p} building={edit === 'new' ? null : edit} onClose={() => setEdit(null)}/>
  if (open) return <BuildingView {...p} b={open} onBack={() => setOpen('')} onEdit={() => setEdit(open)}/>
  const fields: FilterField[] = [searchField(q, setQ, 'Name, code or warden'), pickField('Type', type, setType, [{ value: 'boys', label: 'Boys' }, { value: 'girls', label: 'Girls' }]), pickField('Status', status, setStatus, [{ value: 'active', label: 'Active' }, { value: 'maintenance', label: 'Maintenance' }])]
  const build = (scope: 'filtered' | 'all') => { const r = scope === 'all' ? ctx.buildings : list; return r.length ? tableDoc({ title: 'Hostel buildings', academicYear, filters: scope === 'all' ? undefined : describeFilters(fields), head: ['Building', 'Code', 'Type', 'Address', 'Floors', 'Warden', 'Rooms', 'Beds', 'Occupied', 'Status'], rows: r.map(b => { const x = of(b); return [b.name, b.code, typeName(b), b.address, b.floors, b.warden, x.rooms.length, x.beds, x.used, b.status === 'active' ? 'Active' : 'Maintenance'] }) }) : 'There are no buildings for this selection.' }
  return <section className="workspace-panel"><PageHead title="Hostel buildings" text={list.length ? list.length + ' of ' + ctx.buildings.length + ' buildings' : undefined}>{can('buildings') && <button type="button" className="primary-action" onClick={() => setEdit('new')}><Plus size={15}/> Add building</button>}<FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'b', label: 'Building list', build }]}/></PageHead>
    {!list.length ? <Empty title={ctx.buildings.length ? 'No building matches' : 'No hostel buildings yet'}>{ctx.buildings.length ? 'Change the filter to see more.' : can('buildings') ? 'Add the first building to start.' : 'The school Admin adds the buildings.'}</Empty>
      : <div className="hs-cards">{list.map(b => { const x = of(b), pct = x.beds ? x.used / x.beds * 100 : 0; return <article key={b.id} className="hs-building"><header><Building2 size={20}/><div><b>{b.name}</b><small>{b.code} · {typeName(b)}</small></div><Status b={b}/></header>
        <div className="hs-meter" role="img" aria-label={x.used + ' of ' + x.beds + ' beds occupied'}><i style={{ width: Math.min(100, pct) + '%' }}/></div><p><b>{x.used}</b> of {x.beds} beds occupied, {x.free} free</p>
        <dl><div><dt>Warden</dt><dd>{b.warden || 'Not assigned'}</dd></div><div><dt>Floors</dt><dd>{b.floors}</dd></div><div><dt>Rooms</dt><dd>{x.rooms.length}</dd></div></dl>{b.address && <small>{b.address}</small>}
        <footer><button type="button" className="pg-view" onClick={() => setOpen(b.id)}>View dashboard</button>{can('buildings') && <button type="button" className="pg-view" onClick={() => setEdit(b)}>Edit</button>}</footer></article> })}</div>}
  </section>
}

function BuildingView(p: PageProps & { b: Building; onBack: () => void; onEdit: () => void }) {
  const { schoolId, academicYear, ctx, b, can, pages, onPage, onBack, onEdit, reload, notify } = p, [asking, setAsking] = useState(false)
  const { data, error, reload: again } = useCall<Overview>(schoolId, 'overview', { p_building: b.id }), rooms = roomViews(ctx).filter(r => r.building_id === b.id), beds = rooms.reduce((n, r) => n + r.beds, 0), used = rooms.reduce((n, r) => n + r.people.length, 0)
  const floors = Array.from({ length: b.floors }, (_, i) => i).filter(f => rooms.some(r => r.floor === f)), stats: [string, string | number][] = [['Rooms', rooms.length], ['Beds', beds], ['Occupied', used], ['Free', rooms.reduce((n, r) => n + r.free, 0)], ['Occupancy', beds ? Math.round(used / beds * 100) + '%' : '—'], ['On leave', data?.on_leave ?? '…'], ['Open complaints', data?.complaints.open ?? '…'], ...(data?.fees ? [['Pending fees', money(data.fees.due)] as [string, string]] : [])]
  const doc = () => rooms.length ? tableDoc({ title: b.name, academicYear, facts: stats, head: ['Room', 'Floor', 'Category', 'Beds', 'Occupied', 'Students'], rows: rooms.map(r => [r.number, floorName(r.floor), r.type, r.beds, r.people.length, r.people.map(x => x.name + ' (bed ' + x.bed + ')').join(', ')]) }) : 'This building has no rooms yet.'
  return <DetailView title={b.name} badge={<Status b={b}/>} subtitle={b.code + ' · ' + typeName(b)} back="Hostel buildings" onBack={onBack} actions={<>{can('buildings') && <><button type="button" className="secondary-action" onClick={onEdit}>Edit</button>{!rooms.length && <button type="button" className="secondary-action hs-danger" onClick={() => setAsking(true)}>Delete</button>}</>}<FilterPanel schoolId={schoolId} documents={[{ id: 'b', label: b.name, scopes: ['filtered'], build: doc }]}/></>}>
    <Facts items={[['Warden', b.warden || 'Not assigned'], ['Floors', b.floors], ['Address', b.address]]}/>
    <div className="pg-stats">{stats.map(([l, v]) => <div key={l}><b>{v}</b><span>{l}</span></div>)}</div><Problem text={error} retry={() => void again()}/>
    {rooms.length ? <div className="hs-charts"><Parts title="Rooms" items={roomParts(rooms)}/><RowBars title="Students by floor" note="of all beds" items={floors.map(f => { const r = rooms.filter(x => x.floor === f), n = r.reduce((s, x) => s + x.people.length, 0), of = r.reduce((s, x) => s + x.beds, 0); return { label: floorName(f), value: n, of, text: n + ' of ' + of } })}/>{!!data?.attendance.length && <div className="hs-trend"><Trend title="Attendance, last 14 days" items={attendancePoints(data)}/></div>}</div>
      : <Empty title="No rooms yet">{can('buildings') && pages.includes('Rooms & Beds') && <button type="button" className="primary-action hs-auto" onClick={() => onPage('Rooms & Beds')}>Add rooms</button>}</Empty>}
    {data && <div className="hs-two"><div className="hs-card"><h3>Needs attention</h3><Alerts items={data.alerts} pages={pages} onPage={onPage}/></div><div className="hs-card"><h3>Recent activity</h3><Timeline items={data.activity}/></div></div>}
    {asking && <Ask title={'Delete ' + b.name + '?'} text="The building has no rooms. Its past log entries stay." confirm="Delete building" danger onClose={() => setAsking(false)} onConfirm={async () => { await call(schoolId, 'delete_building', { p_id: b.id }); notify(b.name + ' was deleted.'); await reload(); onBack() }}/>}
  </DetailView>
}

function BuildingForm({ schoolId, ctx, building: b, onClose, reload, notify }: PageProps & { building: Building | null; onClose: () => void }) {
  const { busy, error, act } = useAct(), { data: staff } = useCall<{ staff: { id: string; name: string; active: boolean; role: string }[]; employees: { id: string; name: string; type: string }[] | null }>(schoolId, 'staff_list', {}, ctx.me.admin)
  const save = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); if (await act(() => call(schoolId, 'save_building', { p: { ...f, id: b?.id, warden_id: ctx.me.admin ? f.warden_id : b?.warden_id } }))) { notify(b ? 'Building saved.' : 'Building added.'); await reload(); onClose() } }
  return <DetailView title={b ? 'Edit ' + b.name : 'Add building'} back="Hostel buildings" onBack={onClose}><form onSubmit={save}><div className="pg-form">
    <label>Building name<input name="name" required minLength={2} maxLength={80} defaultValue={b?.name} placeholder="Nilgiri House"/></label><label>Building code<input name="code" required maxLength={12} pattern="[A-Za-z0-9\-]+" title="Letters, numbers and dashes" defaultValue={b?.code} placeholder="NIL"/></label>
    <label>Hostel type<select name="type" defaultValue={b?.type || 'boys'}><option value="boys">Boys</option><option value="girls">Girls</option></select></label><label>Number of floors<input name="floors" type="number" min={1} max={50} required defaultValue={b?.floors || 1}/><small>The ground floor counts as one.</small></label>
    <label>Status<select name="status" defaultValue={b?.status || 'active'}><option value="active">Active</option><option value="maintenance">Maintenance</option></select><small>During maintenance no student can be given a bed here.</small></label>
    {ctx.me.admin && staff && <label>Warden<select name="warden_id" defaultValue={b?.warden_id || ''}><option value="">Not assigned</option>{staff.staff.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}, {s.role}</option>)}{(staff.employees || []).filter(s => s.type !== 'Driver & Cleaner').map(s => <option key={s.id} value={s.id}>{s.name}, {s.type}</option>)}</select><small>Someone new here gets the Warden role for this building. Link the login under Staff management.</small></label>}
    <label className="is-wide">Address<input name="address" maxLength={300} defaultValue={b?.address}/></label></div>
    <Problem text={error}/><div className="pg-actions"><button className="primary-action" disabled={busy || ctx.me.admin && !staff}>{busy ? 'Saving…' : 'Save building'}</button><button type="button" className="secondary-action" onClick={onClose}>Cancel</button></div></form></DetailView>
}
