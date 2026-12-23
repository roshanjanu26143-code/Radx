import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Phone, Wifi, WifiOff } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Badge, Facts, PageHead } from '../common/DetailView'
import FilterPanel, { describeFilters, type FilterField } from '../common/FilterPanel'
import { tableDoc } from '../documents'
import { clock, isoDate } from '../exams/shared'
import FleetMap, { type Marker } from './FleetMap'
import { demoFleet, demoTrack } from './demo'
import { ago, at, distance, errorOf, loadFleet, loadTrack, metres, progressOf, stateOf, STATES, timeOf, trackLength, type Fleet, type Point, type State } from './shared'
import './transport.css'

type Link = 'connecting' | 'live' | 'polling' | 'offline'
const POLL = 20_000
const speed = (v: number | null | undefined) => v === null || v === undefined ? '—' : Math.round(Number(v)) + ' km/h'

export default function LiveTracking({ schoolId, academicYear, openSetup }: { schoolId: string; academicYear: string; openSetup?: () => void }) {
  const [real, setReal] = useState<Fleet | null>(null), [error, setError] = useState(''), [link, setLink] = useState<Link>('connecting'), [now, setNow] = useState(Date.now), [demo, setDemo] = useState(false)
  const [selected, setSelected] = useState(''), [search, setSearch] = useState(''), [show, setShow] = useState(''), [route, setRoute] = useState(''), [tab, setTab] = useState<'Now' | 'Route' | 'History'>('Now')
  const [recent, setRecent] = useState<Point[]>([]), [date, setDate] = useState(() => isoDate(new Date())), [history, setHistory] = useState<Point[] | null>(null), [historyError, setHistoryError] = useState(''), realtime = useRef(false), waiting = useRef(0), skew = useRef(0)

  // Ages are measured with the server's clock, so a wrong clock on this device cannot make an old position look live.
  const load = useCallback(async () => { try { const f = await loadFleet(schoolId); skew.current = f.now ? Date.parse(f.now) - Date.now() : 0; setReal(f); setError(''); setLink(realtime.current ? 'live' : 'polling') } catch (e) { setError((e as Error).message); setLink(navigator.onLine ? 'connecting' : 'offline') } setNow(Date.now() + skew.current) }, [schoolId])
  useEffect(() => {
    void load()
    const poll = window.setInterval(() => { if (!document.hidden) void load() }, POLL), clockTick = window.setInterval(() => setNow(Date.now() + skew.current), 5000)
    // Many trackers can report in the same second, so their messages share one refresh.
    const soon = () => { if (!waiting.current) waiting.current = window.setTimeout(() => { waiting.current = 0; void load() }, 700) }
    const channel = supabase.channel('fleet-' + schoolId).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'school_bus_gps_positions', filter: 'school_id=eq.' + schoolId }, soon)
      .subscribe(state => { realtime.current = state === 'SUBSCRIBED'; setLink(l => l === 'offline' ? l : state === 'SUBSCRIBED' ? 'live' : l === 'live' ? 'polling' : l) })
    const off = () => setLink('offline'), on = () => { setLink('connecting'); void load() }, seen = () => { if (!document.hidden) void load() }
    window.addEventListener('offline', off); window.addEventListener('online', on); document.addEventListener('visibilitychange', seen)
    return () => { window.clearInterval(poll); window.clearInterval(clockTick); window.clearTimeout(waiting.current); waiting.current = 0; void supabase.removeChannel(channel); window.removeEventListener('offline', off); window.removeEventListener('online', on); document.removeEventListener('visibilitychange', seen) }
  }, [schoolId, load])

  const fleet = useMemo(() => demo ? demoFleet(now) : real, [demo, real, now]), buses = fleet?.buses || [], routes = fleet?.routes || []
  const bus = buses.find(b => b.id === selected), state = bus && stateOf(bus, now), busRoute = routes.find(r => r.id === bus?.route_id), routeName = (id: string | null) => routes.find(r => r.id === id)?.name || 'No route'
  const lastAt = bus?.position?.at
  // The last three hours decide which stops were reached on this trip.
  useEffect(() => {
    if (!selected || tab !== 'Route') return
    if (demo) { setRecent(demoTrack(selected, Date.now())); return }
    let stale = false
    loadTrack(schoolId, selected, new Date(Date.now() - 3 * 3600_000), new Date(Date.now() + 60_000)).then(p => { if (!stale) setRecent(p) }, e => { if (!stale) setError((e as Error).message) })
    return () => { stale = true }
  }, [schoolId, selected, tab, lastAt, demo])
  useEffect(() => {
    setHistory(null); setHistoryError('')
    if (!selected || tab !== 'History' || !date) return
    if (demo) { setHistory(demoTrack(selected, Date.now())); return }
    let stale = false; const from = new Date(date + 'T00:00:00')
    loadTrack(schoolId, selected, from, new Date(from.getTime() + 86_400_000)).then(p => { if (!stale) setHistory(p) }, e => { if (!stale) setHistoryError((e as Error).message) })
    return () => { stale = true }
  }, [schoolId, selected, tab, date, demo])
  useEffect(() => { setRecent([]) }, [selected])

  const group = (s: State) => s === 'moving' || s === 'stopped' ? 'Live' : s === 'offline' ? 'Offline' : 'No signal yet'
  const rows = buses.filter(b => (!show || (show === 'With an error' ? !!errorOf(b) : group(stateOf(b, now)) === show)) && (!route || b.route_id === route) && [b.number, routeName(b.route_id), b.driver?.name || ''].some(v => v.toLowerCase().includes(search.trim().toLowerCase())))
  const markers: Marker[] = useMemo(() => rows.filter(b => b.position).map(b => { const s = stateOf(b, now); return { id: b.id, label: b.number, lat: Number(b.position!.lat), lng: Number(b.position!.lng), colour: STATES[s].colour, note: STATES[s].label + ', ' + ago(b.position!.at, now), faded: group(s) !== 'Live', heading: s === 'moving' ? b.position!.heading : null } }), [fleet, now, show, route, search])
  const count = (g: string) => buses.filter(b => group(stateOf(b, now)) === g).length, errors = buses.filter(errorOf).length, never = !!real && !real.buses.some(b => b.position)
  const progress = progressOf(busRoute, recent), placed = progress.filter(p => p.stop.lat !== null), reached = placed.filter(p => p.reached), near = bus?.position && placed.map(p => ({ p, m: metres(Number(bus.position!.lat), Number(bus.position!.lng), p.stop.lat!, p.stop.lng!) })).sort((a, b) => a.m - b.m)[0]

  const fields: FilterField[] = [{ key: 'q', label: 'Bus, route or driver', type: 'search', value: search, onChange: setSearch, placeholder: 'Search' }, { key: 'show', label: 'Tracking', value: show, onChange: setShow, options: [{ value: '', label: 'All' }, 'Live', 'Offline', 'No signal yet', 'With an error'] }, { key: 'route', label: 'Route', value: route, onChange: setRoute, options: [{ value: '', label: 'All' }, ...routes.map(r => ({ value: r.id, label: r.name }))] }]
  const statusDoc = (scope: 'filtered' | 'all') => { const list = scope === 'all' ? buses : rows; return list.length ? tableDoc({ title: 'Bus tracking status', academicYear, filters: [scope === 'all' ? '' : describeFilters(fields), 'As of ' + at(new Date(now).toISOString())].filter(Boolean).join(' · '), head: ['Bus', 'Route', 'Driver', 'Cleaner', 'Status', 'Last GPS update', 'Speed', 'Last known position'], rows: list.map(b => { const s = stateOf(b, now); return [b.number, routeName(b.route_id), b.driver ? b.driver.name + '\n' + b.driver.phone : '', b.cleaner?.name, STATES[s].label + (errorOf(b) ? '\nError: ' + errorOf(b) : ''), b.position ? at(b.position.at) : 'Never', group(s) === 'Live' ? speed(b.position!.speed) : '', b.position ? Number(b.position.lat).toFixed(5) + ', ' + Number(b.position.lng).toFixed(5) : ''] }) }) : 'There are no buses for this selection.' }
  const historyDoc = async () => {
    if (!bus) return 'Choose a bus first.'
    const from = new Date(date + 'T00:00:00'), points = history || await loadTrack(schoolId, bus.id, from, new Date(from.getTime() + 86_400_000))
    if (!points.length) return bus.number + ' sent no positions on this date.'
    const every: Point[] = []; for (const p of points) if (!every.length || Date.parse(p[3]) - Date.parse(every[every.length - 1][3]) >= 5 * 60_000 || p === points[points.length - 1]) every.push(p)
    return tableDoc({ title: 'Bus movement history', academicYear, filters: from.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), fileName: 'Movement ' + bus.number + ' ' + date, facts: [['Bus', bus.number], ['Route', routeName(bus.route_id)], ['Driver', bus.driver?.name || ''], ['First signal', timeOf(points[0][3])], ['Last signal', timeOf(points[points.length - 1][3])], ['Distance', distance(trackLength(points))], ['Positions received', points.length]], head: ['Time', 'Latitude', 'Longitude', 'Speed'], rows: every.map(p => [timeOf(p[3]), Number(p[0]).toFixed(5), Number(p[1]).toFixed(5), speed(p[2])]) })
  }
  const status = demo ? null : { live: ['Live updates on', 'green'], polling: ['Updating every ' + POLL / 1000 + ' seconds', 'green'], connecting: ['Connecting…', 'amber'], offline: ['No internet on this device', 'red'] }[link] as [string, 'green' | 'amber' | 'red']

  return <section className="workspace-panel tm">
    <PageHead title="Live tracking" text="Positions come only from the GPS trackers in the buses.">{status && <span role="status"><Badge tone={status[1]}>{link === 'offline' ? <WifiOff size={13}/> : <Wifi size={13}/>} {status[0]}</Badge></span>}{!demo && buses.length > 0 && <FilterPanel schoolId={schoolId} fields={fields} documents={[{ id: 'status', label: 'Tracking status', build: statusDoc }, { id: 'history', label: 'Movement history' + (bus ? ' of ' + bus.number : ''), scopes: ['filtered'], build: historyDoc }]}/>}</PageHead>
    {demo && <div className="pg-note tm-demo" role="alert"><b>Demo mode.</b> These buses, drivers and positions are invented. Nothing here is live tracking. <button type="button" className="pg-view" onClick={() => { setDemo(false); setSelected('') }}>Leave demo</button></div>}
    {error && !demo && <p className="pg-note is-error" role="alert">{link === 'offline' ? 'This device has no internet. The map shows the last positions it received.' : error}{real && link !== 'offline' && ' The map shows the last positions it received.'} <button type="button" className="pg-view" onClick={() => void load()}>Try again</button></p>}
    {!fleet ? !error && <div className="pg-empty">Loading buses…</div> : <>
      {never && !demo && <div className="pg-note is-warn">{!buses.length ? 'No buses are registered yet. Add them under Buses.' : buses.some(b => b.device) ? 'The trackers have not sent a position yet, so no bus is on the map.' : 'No bus has a GPS tracker yet, so there is nothing live to show.'}<div className="pg-actions">{openSetup && <button type="button" className="secondary-action" onClick={openSetup}>Set up GPS trackers</button>}<button type="button" className="secondary-action" onClick={() => { setDemo(true); setSelected('') }}>See a demo</button></div></div>}
      {buses.length > 0 && <>
        <div className="pg-stats">{[['Live', count('Live')], ['Offline', count('Offline')], ['No signal yet', count('No signal yet')], ['With an error', errors]].map(([l, n]) => <div key={l}><b>{n}</b><span>{l}</span></div>)}</div>
        <div className="tm-split">
          <div className="tm-list" role="list" aria-label="Buses">{rows.map(b => { const s = stateOf(b, now); return <button key={b.id} type="button" role="listitem" aria-pressed={b.id === selected} onClick={() => setSelected(b.id === selected ? '' : b.id)}><span><b>{b.number}</b><small>{routeName(b.route_id)}</small><small>{b.driver?.name || 'No driver'}</small></span><span><Badge tone={STATES[s].tone}>{STATES[s].label}</Badge><small>{b.position ? ago(b.position.at, now) : ''}</small>{errorOf(b) && <small className="tm-error">GPS error</small>}</span></button> })}{!rows.length && <p className="pg-hint">No bus matches the filter.</p>}</div>
          <FleetMap markers={markers} selected={selected} onSelect={setSelected} route={busRoute} track={tab === 'History' && bus ? history || [] : undefined} watermark={demo ? 'DEMO' : undefined}/>
        </div>
        {bus && state && <div className="tm-detail">
          <header><h3>{bus.number} <Badge tone={STATES[state].tone}>{STATES[state].label}</Badge></h3>{bus.driver?.phone && !demo && <a className="secondary-action" href={'tel:' + bus.driver.phone}><Phone size={14}/> Call driver</a>}</header>
          <div className="pg-tabs" role="tablist">{(['Now', 'Route', 'History'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'Route' ? 'Route progress' : t === 'History' ? 'Movement history' : t}</button>)}</div>
          {errorOf(bus) && <p className="pg-note is-error" role="alert">The tracker reached RADX, but its last message was refused: {errorOf(bus)} ({ago(bus.device!.last_error_at, now)})</p>}
          {tab === 'Now' && <Facts items={[['Last GPS update', bus.position ? at(bus.position.at) + ' (' + ago(bus.position.at, now) + ')' : 'Never'], [group(state) === 'Live' ? 'Speed' : 'Speed at the last update', speed(bus.position?.speed)], [group(state) === 'Live' ? 'Position' : 'Last known position', bus.position ? Number(bus.position.lat).toFixed(5) + ', ' + Number(bus.position.lng).toFixed(5) : ''], ['Route', routeName(bus.route_id)], ['Driver', bus.driver && bus.driver.name + (bus.driver.phone ? ', ' + bus.driver.phone : '')], ['Cleaner', bus.cleaner && bus.cleaner.name + (bus.cleaner.phone ? ', ' + bus.cleaner.phone : '')], ['Students', bus.students + ' of ' + bus.capacity + ' seats'], ['Tracker', bus.device ? [bus.device.provider, bus.device.model].filter(Boolean).join(' ') : 'None']]}/>}
          {tab === 'Route' && (!busRoute ? <div className="pg-empty">This bus has no route.</div> : !busRoute.stops.length ? <div className="pg-empty">{busRoute.name} has no stops yet.</div> : <>
            {placed.length < busRoute.stops.length && <p className="pg-note is-warn">{busRoute.stops.length - placed.length} of {busRoute.stops.length} stops have no place on the map, so the bus cannot be matched to them. Set them under Routes.</p>}
            {placed.length > 0 && <p className="tm-progress"><b>{reached.length} of {placed.length}</b> stops reached in the last 3 hours{near && group(state) === 'Live' && <>. Closest now: <b>{near.p.stop.name}</b>, {distance(near.m)} away</>}</p>}
            <ol className="tm-stops">{progress.map(p => <li key={p.stop.id} className={p.reached ? 'is-reached' : ''}><span><b>{p.stop.name}</b><small>{[p.stop.pickup && 'Pickup ' + clock(p.stop.pickup), p.stop.drop && 'Drop ' + clock(p.stop.drop)].filter(Boolean).join(' · ')}</small></span><em>{p.reached ? 'Reached ' + timeOf(p.reached) : p.stop.lat === null ? 'Not on the map' : 'Not reached'}</em></li>)}</ol></>)}
          {tab === 'History' && <><label className="pg-field tm-date">Date<input className="pg-input" type="date" value={date} max={isoDate(new Date())} disabled={demo} onChange={e => setDate(e.target.value)}/></label>
            {historyError ? <p className="pg-note is-error" role="alert">{historyError}</p> : !history ? <p className="pg-hint">Loading…</p> : !history.length ? <div className="pg-empty">No positions were received on this date.</div> : <Facts items={[['First signal', timeOf(history[0][3])], ['Last signal', timeOf(history[history.length - 1][3])], ['Distance', distance(trackLength(history))], ['Highest speed', speed(Math.max(...history.map(p => Number(p[2] || 0))))], ['Positions received', history.length]]}/>}</>}
        </div>}
      </>}
    </>}
  </section>
}
