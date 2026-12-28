import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Download, Megaphone, Package, Plus, Printer, QrCode, Settings2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import DetailView, { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { deliver, qrImage, save, tableDoc, type SchoolDoc } from '../documents'
import { PUBLIC_ORIGIN } from '../academic/standardQr'
import BusAnnouncements from './BusAnnouncements'
import BusPackage from './BusPackage'
import FleetMap from './FleetMap'
import { ago, at, timeOf } from './shared'
import './transport.css'

type Schedule = { id?: string; direction: 'morning' | 'evening'; start: string; end: string; weekdays: number[] }
type Stop = { key: string; name: string; arrived_at: string | null; passed: boolean; planned_at: string | null }
type Trip = { id: string; direction: 'morning' | 'evening'; status: string; route: string | null; started_at: string; ended_at: string | null; end_reason: string | null; delay_minutes: number | null; gps_lost: boolean; deviating: boolean; stops: Stop[] }
type Device = { platform: string | null; model: string | null; app_version: string | null; activated_at: string; last_sync_at: string | null; last_fix_at: string | null; battery: number | null; charging: boolean | null; queued: number; gps_state: string | null; network: string | null; background: boolean | null }
type Bus = { id: string; registration: string; number: string | null; status: string; route_id: string; route: string; driver: string | null; stops: number; placed: number; paths: string[]; tracker: { provider: string; status: string; last_seen_at: string | null } | null; device: Device | null; past: { model: string | null; status: string; activated_at: string; ended_at: string; reason: string | null }[]; code: { expires_at: string; replaces: boolean } | null; trip: Trip | null; schedules: Schedule[] }
type Settings = { moving_seconds: number; idle_seconds: number; stop_radius_m: number; deviation_m: number; delay_minutes: number; gps_lost_minutes: number; near_minutes: number; very_near_minutes: number; share_driver_phone: boolean; school_lat: number | null; school_lng: number | null }
type Event = { id: number; bus_id: string; kind: string; at: string; detail: Record<string, unknown> }
type Overview = { now: string; settings: Settings; buses: Bus[]; events: Event[] }
type Props = { schoolId: string; academicYear: string; notify: (message: string) => void }

const title = (b: Bus) => b.number ? `Bus ${b.number} (${b.registration})` : b.registration
const tripName = (d: string) => d === 'morning' ? 'Morning trip' : 'Evening trip'
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const daysText = (d: number[]) => d.length === 7 ? 'Every day' : d.join() === '1,2,3,4,5' ? 'Mon to Fri' : d.join() === '1,2,3,4,5,6' ? 'Mon to Sat' : d.map(x => DAYS[x - 1]).join(', ')
const GPS: Record<string, string> = { ok: 'Good signal', weak: 'Weak signal', searching: 'Searching', blocked: 'Location not allowed', off: 'Location switched off', none: 'No GPS', starting: 'Starting' }

/** What the office has to know about the phone in a bus, worst first. */
function health(b: Bus, now: number): { label: string; tone: 'green' | 'amber' | 'red' | 'grey' | 'blue'; issues: string[] } {
  const d = b.device, issues: string[] = []
  if (!d) return b.tracker && b.tracker.status !== 'inactive' ? { label: 'Fitted tracker', tone: 'blue', issues } : b.code ? { label: 'Waiting for activation', tone: 'amber', issues } : { label: 'No device', tone: 'grey', issues }
  const quiet = d.last_sync_at ? now - Date.parse(d.last_sync_at) : Infinity
  if (d.gps_state && !['ok', 'starting'].includes(d.gps_state)) issues.push(GPS[d.gps_state] || d.gps_state)
  if (d.battery !== null && d.battery < 20 && !d.charging) issues.push(`Battery ${d.battery}%`)
  if (d.queued > 20) issues.push(`${d.queued} positions waiting`)
  if (quiet > 5 * 60_000) return { label: d.last_sync_at ? 'Offline' : 'Activated, no signal yet', tone: b.trip ? 'red' : 'grey', issues }
  return { label: issues.length ? 'Needs attention' : 'Online', tone: issues.length ? 'amber' : 'green', issues }
}
function eventText(e: Event) {
  const d = e.detail as { stop?: string; minutes?: number; change?: string; direction?: string; metres?: number; accuracy?: number }
  switch (e.kind) {
    case 'deviation': return 'Left its usual road'
    case 'deviation_over': return 'Back on its usual road'
    case 'gps_lost': return 'Stopped sending its location during a trip'
    case 'gps_back': return 'Sends its location again'
    case 'gps_weak': return d.accuracy ? `Its location was inaccurate (about ${d.accuracy} metres), so it was not used` : 'Its location was inaccurate, so it was not used'
    case 'gps_jump': return 'One position was impossibly far away and was not used'
    case 'delayed': return d.minutes ? `About ${d.minutes} minutes late` : 'Running late'
    case 'not_started': return 'A planned trip has not started'
    default: return d.change === 'revoked' ? 'Device revoked' : d.change === 'replaced' ? 'Device replaced' : 'Device activated'
  }
}
const isAlert = (e: Event) => ['deviation', 'gps_lost', 'delayed', 'not_started'].includes(e.kind)

export default function BusDevices({ schoolId, academicYear, notify }: Props) {
  const [data, setData] = useState<Overview | null>(null), [error, setError] = useState(''), [openId, setOpen] = useState(''), [search, setSearch] = useState(''), [state, setState] = useState(''), [setup, setSetup] = useState(false), [part, setPart] = useState<'' | 'announcements' | 'package'>('')
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('transport_devices_overview', { p_school_id: schoolId }); if (e) setError(e.message); else { setData(d as Overview); setError('') } }, [schoolId])
  useEffect(() => { void load(); const t = window.setInterval(() => { if (!document.hidden) void load() }, 15_000); return () => window.clearInterval(t) }, [load])
  const run = async (fn: string, args: Record<string, unknown>, done?: string) => { const { data: d, error: e } = await supabase.rpc(fn, { p_school_id: schoolId, ...args }); if (e) { setError(e.message); return null } setError(''); if (done) notify(done); await load(); return d ?? true }
  if (!data) return <section className="workspace-panel"><PageHead title="Bus devices"/>{error ? <p className="pg-note is-error" role="alert">{error} <button type="button" className="pg-view" onClick={() => void load()}>Try again</button></p> : <div className="pg-empty">Loading…</div>}</section>
  const now = Date.parse(data.now), open = data.buses.find(b => b.id === openId)
  const back = () => { setPart(''); setError('') }
  if (part === 'announcements') return <BusAnnouncements schoolId={schoolId} run={run} error={error} onBack={back}/>
  if (part === 'package') return <BusPackage schoolId={schoolId} run={run} error={error} onBack={back}/>
  if (setup) return <Rules data={data} run={run} error={error} onBack={() => { setSetup(false); setError('') }}/>
  if (open) return <OneBus key={open.id} schoolId={schoolId} bus={open} events={data.events.filter(e => e.bus_id === open.id)} now={now} run={run} error={error} hasSchool={data.settings.school_lat !== null} onSetup={() => setSetup(true)} onBack={() => { setOpen(''); setError('') }}/>
  const rows = data.buses.filter(b => { const h = health(b, now); return (!state || h.label === state) && [b.registration, b.number || '', b.route, b.driver || '', b.device?.model || ''].some(v => v.toLowerCase().includes(search.trim().toLowerCase())) }), alerts = data.events.filter(e => isAlert(e) && now - Date.parse(e.at) < 86400_000).slice(0, 6)
  const fields: FilterField[] = [{ key: 'q', label: 'Bus, route or driver', type: 'search', value: search, onChange: setSearch, placeholder: 'Search' }, { key: 'state', label: 'Device', value: state, onChange: setState, options: [{ value: '', label: 'All' }, ...[...new Set(data.buses.map(b => health(b, now).label))].map(l => ({ value: l, label: l }))] }]
  const build = (scope: 'filtered' | 'all') => { const list = scope === 'all' ? data.buses : rows; return list.length ? tableDoc({ title: 'Bus devices', academicYear, filters: scope === 'filtered' ? describeFilters(fields) : undefined, head: ['Bus', 'Route', 'Driver', 'Phone', 'State', 'Battery', 'Last sync'], rows: list.map(b => { const h = health(b, now); return [title(b), b.route, b.driver, b.device?.model, [h.label, ...h.issues].join(', '), b.device?.battery !== null && b.device ? b.device.battery + '%' : '', b.device?.last_sync_at ? at(b.device.last_sync_at) : ''] }) }) : 'There are no buses to print.' }
  return <section className="workspace-panel"><PageHead title="Bus devices" text="A phone in each bus sends its location. Give it access with a QR code."><button type="button" className="secondary-action" onClick={() => setSetup(true)}><Settings2 size={15}/> Tracking rules</button><button type="button" className="secondary-action" onClick={() => setPart('announcements')}><Megaphone size={15}/> Announcements</button><button type="button" className="secondary-action" onClick={() => setPart('package')}><Package size={15}/> Package</button><FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'devices', label: 'Bus devices', build }]}/></PageHead>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {data.settings.school_lat === null && <p className="pg-note is-warn">Set the place of the school on the map, so that arrivals at school are noticed. <button type="button" className="pg-view" onClick={() => setSetup(true)}>Set place</button></p>}
    {alerts.length > 0 && <div className="pg-box td-alerts"><b>Alerts in the last 24 hours</b><ul>{alerts.map(e => { const b = data.buses.find(x => x.id === e.bus_id); return <li key={e.id}><span>{b ? title(b) : 'Bus'}: {eventText(e)}</span><small>{ago(e.at, now)}</small></li> })}</ul></div>}
    {!rows.length ? <div className="pg-empty"><b>No buses</b>{data.buses.length ? 'Nothing matches the filter.' : 'Add the buses under Transport, Buses first.'}</div> : <div className="pg-table"><table><thead><tr><th>Bus</th><th>Route and driver</th><th>Device</th><th>Trip</th><th>Last sync</th><th/></tr></thead><tbody>{rows.map(b => { const h = health(b, now); return <tr key={b.id}><td><b>{b.number ? 'Bus ' + b.number : b.registration}</b>{b.number && <small>{b.registration}</small>}</td><td>{b.route}<small>{b.driver || 'No driver'}</small></td><td><Badge tone={h.tone}>{h.label}</Badge><small>{h.issues.join(', ') || b.device?.model || b.tracker?.provider}</small></td><td>{b.trip ? <><Badge tone={b.trip.gps_lost ? 'red' : 'green'}>{tripName(b.trip.direction)}</Badge><small>since {timeOf(b.trip.started_at)}</small></> : '—'}</td><td>{b.device ? ago(b.device.last_sync_at, now) : '—'}</td><td className="num"><button type="button" className="pg-view" onClick={() => setOpen(b.id)}>View</button></td></tr> })}</tbody></table></div>}
  </section>
}

type Run = (fn: string, args: Record<string, unknown>, done?: string) => Promise<unknown>
function OneBus({ schoolId, bus, events, now, run, error, hasSchool, onSetup, onBack }: { schoolId: string; bus: Bus; events: Event[]; now: number; run: Run; error: string; hasSchool: boolean; onSetup: () => void; onBack: () => void }) {
  const [qr, setQr] = useState<{ image: string; until: string; before: string | null; replaces: boolean } | null>(null), [ask, setAsk] = useState<'' | 'revoke' | 'replace'>(''), [busy, setBusy] = useState(false), [reason, setReason] = useState(''), [trips, setTrips] = useState<Trip[] | null>(null)
  const d = bus.device, h = health(bus, now)
  useEffect(() => { let live = true; void supabase.rpc('transport_bus_trips', { p_school_id: schoolId, p_bus_id: bus.id }).then(({ data }) => { if (live) setTrips((data as Trip[]) || []) }); return () => { live = false } }, [schoolId, bus.id, bus.trip?.id])
  const done = !!qr && !!d && d.activated_at !== qr.before
  const make = async (replaces: boolean) => { setBusy(true); const r = await run('transport_create_device_code', { p_bus_id: bus.id, p_replace: replaces }) as { code: string; expires_at: string } | null; if (r) setQr({ image: await qrImage(`${PUBLIC_ORIGIN}/bus-device#activate=${r.code}`, 900), until: r.expires_at, before: d?.activated_at || null, replaces }); setAsk(''); setBusy(false) }
  const sheet = (): SchoolDoc => ({ title: 'Bus device activation', fileName: 'Activation ' + bus.registration, paper: 'a5', orientation: 'portrait', sections: [{ name: 'Activation', blocks: [{ kind: 'banner', text: bus.number ? 'Bus ' + bus.number : bus.registration, sub: [bus.number ? bus.registration : '', bus.route].filter(Boolean).join(', ') }, { kind: 'image', image: qr!.image, width: 85, height: 85, caption: `Works once, until ${at(qr!.until)}` }, { kind: 'text', tone: 'body', text: 'Scan this code with the Android phone that stays in the bus. Check the bus on the screen and choose Activate this phone. Then allow location and keep the phone charging near the windscreen.' }] }] })
  return <DetailView title={title(bus)} subtitle={[bus.route, bus.driver].filter(Boolean).join(', ')} badge={<Badge tone={h.tone}>{h.label}</Badge>} back="Bus devices" onBack={onBack}>
    {error && <p className="pg-note is-error" role="alert">{error}</p>}
    {bus.status !== 'active' && <p className="pg-note is-warn">This bus is set to {bus.status}. Trips start only when it is active. Change that under Transport, Buses.</p>}
    {!bus.stops ? <p className="pg-note is-warn">The route has no stops yet. Add them under Transport, Routes.</p> : bus.placed < bus.stops && <p className="pg-note is-warn">{bus.stops - bus.placed} of {bus.stops} stops have no place on the map. Arrivals and arrival times work only for placed stops. Set them under Transport, Routes.</p>}
    {!hasSchool && <p className="pg-note is-warn">The place of the school is not set. <button type="button" className="pg-view" onClick={onSetup}>Set place</button></p>}
    {done ? <div className="pg-note"><b>The phone is activated.</b> {d!.model} now belongs to this bus.<div className="pg-actions"><button type="button" className="primary-action" onClick={() => setQr(null)}>Done</button></div></div>
      : qr && <div className="pg-box td-qr"><img src={qr.image} alt="Activation QR code"/><div><h3>{qr.replaces ? 'Scan with the new phone' : 'Scan with the phone of this bus'}</h3><ol><li>Point the camera of the Android phone at this code and open the link.</li><li>Check the bus and choose Activate this phone.</li><li>Allow location. Keep the phone charging near the windscreen.</li></ol><p className="pg-hint">It works once, until {at(qr.until)}. Anyone who scans it can act as this bus, so do not share it. This page notices when it is used.</p>
        <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => void deliver(sheet(), 'print', schoolId)}><Printer size={14}/> Print</button><button type="button" className="secondary-action" onClick={() => void fetch(qr.image).then(r => r.blob()).then(b => save(b, `Activation ${bus.registration}.png`))}><Download size={14}/> Download</button><button type="button" className="secondary-action" onClick={() => setQr(null)}>Close</button></div></div></div>}
    {d ? <Facts items={[['Phone', [d.model, d.platform].filter(Boolean).join(', ')], ['Last sync', d.last_sync_at ? `${at(d.last_sync_at)} (${ago(d.last_sync_at, now)})` : 'Never'], ['Last location', d.last_fix_at ? ago(d.last_fix_at, now) : 'None yet'], ['GPS', d.gps_state ? GPS[d.gps_state] || d.gps_state : ''], ['Battery', d.battery === null ? 'Not reported' : `${d.battery}%${d.charging ? ', charging' : ''}`], ['Waiting to send', d.queued], ['With the screen off', d.background ? 'Keeps tracking' : 'Stops. Install the RADX Bus Android app for this.'], ['Activated', at(d.activated_at)], ['App version', d.app_version]]}/>
      : bus.tracker && bus.tracker.status !== 'inactive' ? <p className="pg-note">This bus has a fitted GPS tracker ({bus.tracker.provider}). Its trips are followed in the same way. To use a phone instead, switch the tracker off under Settings, Connectors.</p> : !qr && <p className="pg-hint">{bus.code ? `A code was made and is valid until ${at(bus.code.expires_at)}. It is shown only once; make a new one if it is lost.` : 'No phone belongs to this bus yet.'}</p>}
    {!qr && !ask && (d ? <div className="pg-actions"><button type="button" className="secondary-action" onClick={() => setAsk('replace')}><QrCode size={14}/> Replace device</button><button type="button" className="pg-view is-danger" onClick={() => setAsk('revoke')}>Revoke device</button></div> : (!bus.tracker || bus.tracker.status === 'inactive') && <div className="pg-actions"><button type="button" className="primary-action" disabled={busy} onClick={() => void make(false)}><QrCode size={15}/> Show activation QR</button></div>)}
    {ask === 'replace' && <div className="pg-note is-warn">The present phone keeps working until the new one scans the code. Then it is signed out by itself. The movement history stays.<div className="pg-actions"><button type="button" className="primary-action" disabled={busy} onClick={() => void make(true)}>Show QR for the new phone</button><button type="button" className="secondary-action" onClick={() => setAsk('')}>Cancel</button></div></div>}
    {ask === 'revoke' && <div className="pg-note is-warn">The phone is signed out and this bus stops sending its location at once.<div className="pg-form" style={{ marginTop: 8 }}><label>Reason<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="Phone lost"/></label></div><div className="pg-actions"><button type="button" className="pg-view is-danger" disabled={busy} onClick={async () => { setBusy(true); if (await run('transport_revoke_device', { p_bus_id: bus.id, p_reason: reason }, 'Device revoked.')) { setAsk(''); setReason('') } setBusy(false) }}>Revoke device</button><button type="button" className="secondary-action" onClick={() => setAsk('')}>Cancel</button></div></div>}
    <Timetable bus={bus} run={run}/>
    {bus.trip && <><h3 className="td-h">{tripName(bus.trip.direction)}, started {timeOf(bus.trip.started_at)}</h3><TripFlags t={bus.trip}/><StopList t={bus.trip}/></>}
    <h3 className="td-h">Trips</h3>
    {!trips ? <div className="pg-empty">Loading…</div> : !trips.some(t => t.status === 'completed') ? <p className="pg-hint">Finished trips appear here.</p> : <div className="pg-table"><table><thead><tr><th>Date</th><th>Trip</th><th>Start and end</th><th className="num">Stops reached</th><th className="num">Delay</th><th>Ended</th></tr></thead><tbody>{trips.filter(t => t.status === 'completed').map(t => <tr key={t.id}><td>{new Date(t.started_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td><td>{tripName(t.direction)}</td><td>{timeOf(t.started_at)} to {t.ended_at ? timeOf(t.ended_at) : '—'}</td><td className="num">{t.stops.filter(s => s.arrived_at).length} of {t.stops.length}</td><td className="num">{t.delay_minutes ? t.delay_minutes + ' min' : '—'}</td><td>{t.end_reason === 'driver' ? 'By the driver' : t.end_reason === 'arrived' ? 'At the last stop' : t.end_reason === 'timeout' ? 'By itself, too long' : t.end_reason || '—'}</td></tr>)}</tbody></table></div>}
    {bus.paths.length > 0 && <div className="pg-actions"><span>The usual road is known for the {bus.paths.join(' and ')} trip, so detours are noticed.</span><button type="button" className="pg-view" onClick={() => void run('transport_forget_path', { p_route_id: bus.route_id }, 'The next complete trip teaches the road again.')}>Learn it again</button></div>}
    {events.length > 0 && <><h3 className="td-h">Events in the last 7 days</h3><ul className="td-events">{events.slice(0, 20).map(e => <li key={e.id}><span>{eventText(e)}</span><small>{at(e.at)}</small></li>)}</ul></>}
    {bus.past.length > 0 && <><h3 className="td-h">Earlier phones</h3><ul className="td-events">{bus.past.map((p, i) => <li key={i}><span>{p.model || 'Phone'}, {p.status === 'replaced' ? 'replaced' : 'revoked'}{p.reason && p.status !== 'replaced' ? ': ' + p.reason : ''}</span><small>{at(p.activated_at)} to {at(p.ended_at)}</small></li>)}</ul></>}
  </DetailView>
}
const TripFlags = ({ t }: { t: Trip }) => <div className="pg-row">{t.gps_lost && <Badge tone="red">No signal</Badge>}{t.deviating && <Badge tone="amber">Off its usual road</Badge>}{(t.delay_minutes || 0) > 0 && <Badge tone="amber">About {t.delay_minutes} min late</Badge>}</div>
const StopList = ({ t }: { t: Trip }) => t.stops.length ? <ol className="tm-stops">{t.stops.map(s => <li key={s.key} className={s.arrived_at || s.passed ? 'is-reached' : ''}><span>{s.name}</span><em>{s.arrived_at ? timeOf(s.arrived_at) : s.passed ? 'Not recorded' : s.planned_at ? 'Planned ' + timeOf(s.planned_at) : 'To come'}</em></li>)}</ol> : <p className="pg-hint">No stop of this route is on the map.</p>

function Timetable({ bus, run }: { bus: Bus; run: Run }) {
  const [rows, setRows] = useState<Schedule[] | null>(null), [busy, setBusy] = useState(false)
  const change = (i: number, v: Partial<Schedule>) => setRows(r => r!.map((x, k) => k === i ? { ...x, ...v } : x))
  const add = () => setRows(r => [...(r || bus.schedules), (r || bus.schedules).some(x => x.direction === 'morning') ? { direction: 'evening', start: '16:00', end: '17:30', weekdays: [1, 2, 3, 4, 5, 6] } : { direction: 'morning', start: '07:30', end: '09:00', weekdays: [1, 2, 3, 4, 5, 6] }])
  return <><h3 className="td-h">Planned trips</h3>
    {!rows ? <>{bus.schedules.length ? <ul className="td-events">{bus.schedules.map(s => <li key={s.id}><span><b>{tripName(s.direction)}</b>, {s.start} to {s.end}</span><small>{daysText(s.weekdays)}</small></li>)}</ul> : <p className="pg-hint">None yet. With planned trips, a trip starts by itself when the bus drives off, and parents see the next one.</p>}<div className="pg-actions"><button type="button" className="secondary-action" onClick={() => bus.schedules.length ? setRows(bus.schedules) : add()}>{bus.schedules.length ? 'Change' : 'Plan trips'}</button></div></>
      : <form className="pg-box" onSubmit={async e => { e.preventDefault(); setBusy(true); if (await run('transport_save_schedules', { p_bus_id: bus.id, p_rows: rows }, 'Planned trips saved.')) setRows(null); setBusy(false) }}>
        {rows.map((r, i) => <fieldset key={i} className="td-plan"><legend className="sr-only">Trip {i + 1}</legend><div className="pg-form"><label>Trip<select value={r.direction} onChange={e => change(i, { direction: e.target.value as Schedule['direction'] })}><option value="morning">Morning, to school</option><option value="evening">Evening, from school</option></select></label><label>Leaves at<input type="time" required value={r.start} onChange={e => change(i, { start: e.target.value })}/></label><label>Ends by<input type="time" required value={r.end} onChange={e => change(i, { end: e.target.value })}/></label></div>
          <div className="td-days" role="group" aria-label="Days">{DAYS.map((d, k) => <button type="button" key={d} aria-pressed={r.weekdays.includes(k + 1)} onClick={() => change(i, { weekdays: (r.weekdays.includes(k + 1) ? r.weekdays.filter(x => x !== k + 1) : [...r.weekdays, k + 1]).sort() })}>{d}</button>)}<button type="button" className="pg-view is-danger" onClick={() => setRows(rows.filter((_, k) => k !== i))}><X size={13}/> Remove</button></div></fieldset>)}
        <div className="pg-actions"><button className="primary-action" disabled={busy}>Save planned trips</button><button type="button" className="secondary-action" disabled={rows.length >= 10} onClick={add}><Plus size={14}/> Add trip</button><button type="button" className="secondary-action" onClick={() => setRows(null)}>Cancel</button></div></form>}</>
}

const RULES: [keyof Settings, string, string, number, number][] = [
  ['moving_seconds', 'Send while driving every', 'seconds', 5, 120], ['idle_seconds', 'Send while standing every', 'seconds', 15, 600], ['stop_radius_m', 'A stop counts as reached within', 'metres', 50, 500],
  ['deviation_m', 'Detour alert beyond', 'metres from the usual road', 150, 3000], ['delay_minutes', 'Late from', 'minutes behind plan', 3, 60], ['gps_lost_minutes', 'Signal lost after', 'minutes without a location', 2, 30], ['near_minutes', 'Tell parents', 'minutes before the bus arrives', 2, 30], ['very_near_minutes', 'And again', 'minutes before the bus arrives', 1, 5],
]
function Rules({ data, run, error, onBack }: { data: Overview; run: Run; error: string; onBack: () => void }) {
  const s = data.settings, [place, setPlace] = useState<[number, number] | null>(s.school_lat === null ? null : [Number(s.school_lat), Number(s.school_lng)]), [placing, setPlacing] = useState(s.school_lat === null), [busy, setBusy] = useState(false)
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget), moved = place && (place[0] !== Number(s.school_lat) || place[1] !== Number(s.school_lng) || s.school_lat === null); setBusy(true)
    if (await run('transport_save_settings', { p: { ...Object.fromEntries(RULES.map(r => [r[0], Number(f.get(r[0]))])), share_driver_phone: f.get('share') === 'on', ...(moved ? { school_lat: place[0], school_lng: place[1] } : {}) } }, 'Tracking rules saved.')) onBack()
    setBusy(false)
  }
  return <DetailView title="Tracking rules" subtitle="For every bus of this school" back="Bus devices" onBack={onBack}>{error && <p className="pg-note is-error" role="alert">{error}</p>}
    <form onSubmit={save}><h3 className="td-h">Place of the school</h3><p className="pg-hint">{placing ? 'Click the school gate on the map, or type the coordinates.' : 'Morning trips end here and evening trips begin here.'}</p>
      <div className="tm-place"><FleetMap markers={place ? [{ id: 'school', label: 'School', lat: place[0], lng: place[1], colour: '#CC5803', note: 'place of the school', faded: false, heading: null }] : []} onPlace={placing ? (lat, lng) => { setPlace([lat, lng]); setPlacing(false) } : undefined}/></div>
      <div className="pg-actions"><button type="button" className="secondary-action" aria-pressed={placing} onClick={() => setPlacing(!placing)}>{placing ? 'Stop placing' : place ? 'Move the school' : 'Place on the map'}</button><input className="pg-input" style={{ width: 230 }} aria-label="Coordinates of the school" placeholder="12.78010, 78.71650" key={String(place)} defaultValue={place ? place.join(', ') : ''} onBlur={e => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(e.target.value); if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) { setPlace([+m[1], +m[2]]); setPlacing(false) } }}/></div>
      <h3 className="td-h">Rules</h3><div className="pg-form">{RULES.map(([k, l, unit, min, max]) => <label key={k}>{l}<input name={k} type="number" min={min} max={max} required defaultValue={Number(s[k])}/><small className="pg-hint">{unit}</small></label>)}</div>
      <label className="td-check"><input type="checkbox" name="share" defaultChecked={s.share_driver_phone}/> <span>Parents see the numbers of the driver and the cleaner and can call them</span></label>
      <div className="pg-actions"><button className="primary-action" disabled={busy}>Save</button><button type="button" className="secondary-action" onClick={onBack}>Cancel</button></div></form></DetailView>
}
