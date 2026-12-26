import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BatteryCharging, BatteryLow, BatteryMedium, Check, CloudUpload, Flag, MapPin, MonitorSmartphone, Phone, Play, RefreshCw, ScanLine, Settings2, Signal, SignalZero, Square } from 'lucide-react'
import { api, ApiError, isOffline, messageOf, store } from '../shared/api'
import { ago, atStop, clock, dayIn, directionName, nextStop, planTime, type Direction, type NextTrip, type School, type Trip } from '../shared/types'
import { Crest, Dialog, Install, Loading, Problem, RouteLine, serverNow, setServerNow, ThemeChoice, useNow } from '../shared/ui'
import Scanner from '../shared/Scanner'
import { started, updatesFor } from '../shared/update'
import UpdateNotice, { AppVersion } from '../shared/UpdateNotice'
import { deviceInfo, native, TOKEN, Tracker, type Gps, type Status } from './tracker'

type Person = { name: string; phone: string | null } | null
type Bus = { number: string | null; registration: string; status: string; capacity: number | null; students: number }
type State = { now: string; school: School; bus: Bus; driver: Person; cleaner: Person; route: { name: string | null; start: string | null; end: string | null; stops: { name: string; pickup: string | null; drop: string | null; placed: boolean }[] }; device: { activated_at: string }; config: { moving_seconds: number; idle_seconds: number }; trip: Trip | null; last_trip: Trip | null; next: NextTrip }
type Peek = { school: School; replaces: boolean; bus: { number: string | null; registration: string; route: string | null } }

const codeIn = (text: string) => { const m = /#activate=([\w-]{20,100})/.exec(text); return m ? m[1] : /^[\w-]{20,100}$/.test(text.trim()) ? text.trim() : null }
const takeCode = () => { const c = codeIn(location.hash); if (location.hash) history.replaceState(null, '', location.pathname); return c }

export default function DeviceApp() {
  const [token, setToken] = useState(() => store.get<string>(TOKEN)), [fresh, setFresh] = useState(false), [ended, setEnded] = useState(''), [code, setCode] = useState(takeCode)
  // a phone that is already registered can be moved to another bus by scanning that bus's code
  useEffect(started, [])
  useEffect(() => { const f = () => { const c = takeCode(); if (c) setCode(c) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  if (code || !token) return <Activate code={code} setCode={setCode} ended={ended} back={token ? () => setCode(null) : undefined} done={t => { store.set(TOKEN, t); store.set('transport-device-state', null); setToken(t); setCode(null); setEnded(''); setFresh(true) }}/>
  return <Dashboard key={token} token={token} fresh={fresh} onSeen={() => setFresh(false)} onEnded={r => { setEnded(r); setToken(null) }}/>
}

function Activate({ code, setCode, ended, done, back }: { code: string | null; setCode: (c: string | null) => void; ended: string; done: (token: string) => void; back?: () => void }) {
  const [scan, setScan] = useState(false), [peek, setPeek] = useState<Peek | null>(null), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!code) return
    let live = true; setProblem(''); setPeek(null)
    api<Peek>('device_peek', { code }).then(p => { if (live) setPeek(p) }, e => { if (live) { setProblem(messageOf(e)); if (!isOffline(e)) setCode(null) } })
    return () => { live = false }
  }, [code, setCode])
  const activate = async () => {
    setBusy(true); setProblem('')
    try { done((await api<{ token: string }>('device_activate', { code, info: deviceInfo() })).token) } catch (e) { setProblem(messageOf(e)); setBusy(false) }
  }
  if (code && !peek) return problem ? <main className="center"><Problem>{problem}</Problem><button className="btn" onClick={() => { const c = code; setCode(null); setTimeout(() => setCode(c)) }}><RefreshCw size={20} aria-hidden/>Try again</button></main> : <Loading label="Checking the activation code"/>
  if (code && peek) return <>
    <header className="field"><div className="wrap stack enter"><Crest school={peek.school} sub={peek.school.city}/>
      <div className="stack-s"><p>This phone will be the device of</p><h1>{peek.bus.number ? 'Bus ' + peek.bus.number : 'the school bus'}</h1><span className="row wrapline"><span className="plate">{peek.bus.registration}</span>{peek.bus.route && <b>{peek.bus.route}</b>}</span></div></div></header>
    <main className="main enter">
      {peek.replaces && <div className="note"><MonitorSmartphone size={21} aria-hidden/><div>The phone used on this bus until now will stop sending its location.</div></div>}
      <p>Check that this is the right bus. The phone then sends the location of the bus to the school. No daily sign-in is needed.</p>
      <Problem>{problem}</Problem>
      <div className="stack-s"><button className="btn big wide" disabled={busy} onClick={() => void activate()}>{busy ? <span className="spin"/> : <Check size={24} aria-hidden/>}Activate this phone</button>
        <button className="text-btn" style={{ textAlign: 'center' }} disabled={busy} onClick={() => { setCode(null); back?.() }}>This is not my bus</button></div>
    </main></>
  return <>
    <header className="field start"><div className="wrap stack"><b>RADX Bus Device</b><BusSide/><div className="stack-s"><h1>Connect this phone to a bus</h1><p>The school office shows an activation code under Transport, Bus Devices. Scan it with this phone.</p></div></div></header>
    <main className="main">
      {ended && <Problem>{ended} This phone no longer sends its location.</Problem>}
      <Problem>{problem}</Problem>
      {scan ? <><Scanner onRead={text => { const c = codeIn(text); if (!c) return 'This is not a bus activation code.'; setScan(false); setCode(c) }}/><button className="btn quiet" onClick={() => setScan(false)}>Cancel</button></>
        : <button className="btn big wide" onClick={() => { setProblem(''); setScan(true) }}><ScanLine size={24} aria-hidden/>Scan activation code</button>}
      {!native() && <Install name="Bus Device"/>}
    </main></>
}
/** The side of a school bus, drawn once for the start screen. */
export const BusSide = () => <svg className="bus-side" viewBox="0 0 640 250" role="img" aria-label="School bus"><path d="M0 222h640" stroke="#5a3a17" strokeWidth="6"/><path d="M40 60q0-26 26-26h420q30 0 44 26l30 58 34 12q16 6 16 24v52H40z" fill="#FF9505"/><path d="M40 60q0-26 26-26h420q30 0 44 26H40z" fill="#fff1dd"/><path d="M40 150h570v18H40z" fill="#26150a"/><path d="M66 74h66v58H66zM146 74h66v58h-66zM226 74h66v58h-66zM306 74h66v58h-66zM386 74h50v58h-50z" fill="#26150a"/><path d="M78 74h22l-26 58H66v-30zM158 74h22l-26 58h-8v-30zM238 74h22l-26 58h-8v-30zM318 74h22l-26 58h-8v-30z" fill="#6b4a2c"/><path d="M452 74h84l24 50v82H452z" fill="#26150a"/><path d="M462 84h34v112h-34zM506 84h24l18 40v72h-42z" fill="#6b4a2c"/><path d="M592 176h22v14h-22z" fill="#fff1dd"/><path d="M604 200h16v12h-16z" fill="#26150a"/><circle cx="150" cy="206" r="36" fill="#26150a"/><circle cx="150" cy="206" r="15" fill="#fff1dd"/><circle cx="410" cy="206" r="36" fill="#26150a"/><circle cx="410" cy="206" r="15" fill="#fff1dd"/></svg>

const GPS: Record<Gps, { label: string; good: boolean; help?: string }> = {
  starting: { label: 'Starting', good: true }, ok: { label: 'Good signal', good: true }, weak: { label: 'Weak signal', good: false, help: 'Place the phone near the windscreen.' }, searching: { label: 'Searching', good: false, help: 'Place the phone near the windscreen, with a view of the sky.' },
  blocked: { label: 'Not allowed', good: false, help: 'Allow location for this app in the phone settings.' }, off: { label: 'Switched off', good: false, help: 'Turn on Location in the phone settings.' }, none: { label: 'No GPS', good: false, help: 'This device has no GPS. Use another phone.' },
}

function Dashboard({ token, fresh, onSeen, onEnded }: { token: string; fresh: boolean; onSeen: () => void; onEnded: (reason: string) => void }) {
  const [state, setState] = useState(() => store.get<State>('transport-device-state')), [s, setStatus] = useState<Status | null>(null), [problem, setProblem] = useState(''), [setup, setSetup] = useState(false), tracker = useRef<Tracker | null>(null)
  const load = useCallback(async () => {
    try { const r = await api<State>('device_state', {}, token); setServerNow(r.now); setState(r); store.set('transport-device-state', r); tracker.current?.configure(r.config); setProblem('') }
    catch (e) { if (e instanceof ApiError && e.status === 401) tracker.current?.end(e.message); else if (!isOffline(e)) setProblem(messageOf(e)) }
  }, [token])
  useEffect(() => {
    const t = new Tracker(token, x => { setStatus(x); if (x.ended) onEnded(x.ended) }); tracker.current = t; setStatus(t.status); t.start(); void load()
    const every = setInterval(load, 5 * 60_000), seen = () => { if (!document.hidden) void load() }; document.addEventListener('visibilitychange', seen); addEventListener('online', seen)
    return () => { clearInterval(every); document.removeEventListener('visibilitychange', seen); removeEventListener('online', seen); t.stop() }
  }, [token, load]) // eslint-disable-line react-hooks/exhaustive-deps
  // An update never meets a bus on its way: not during a trip, nor while the bus moves or the phone is offline. Positions that still wait are kept on the phone.
  useEffect(() => updatesFor(token), [token])
  const quiet = () => { const x = tracker.current?.status; return !!x && !!state && !x.trip && !state.trip && x.online && (!x.fix || Date.now() - x.fix.at > 60_000 || (x.fix.speed ?? 0) < 5) && !setup && !fresh }
  const tripId = s?.trip?.id; useEffect(() => { if (s?.lastSync) void load() }, [tripId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!state || !s) return problem ? <main className="center"><Problem>{problem}</Problem><button className="btn" onClick={() => void load()}>Try again</button></main> : <Loading label={s && !s.online ? 'Waiting for an internet connection' : 'Opening your bus'}/>
  const { bus, route } = state, trip = s.lastSync ? s.trip : state.trip, gps = GPS[s.gps], late = !s.lastSync || Date.now() - s.lastSync > 3 * 60_000
  const headline = !gps.good && s.gps !== 'weak' ? 'No location' : !s.online ? 'Saving offline' : late && s.queued ? 'Catching up' : s.fix ? 'Sending location' : 'Finding location'
  const live = headline === 'Sending location'
  return <>
    <header className="field"><div className="wrap stack">
      <div className="row"><div className="grow"><Crest school={state.school}/></div><button className="icon-btn" style={{ background: '#26150a', color: '#fff1dd' }} aria-label="Settings" onClick={() => setSetup(true)}><Settings2 size={22}/></button></div>
      <div className="bus-name">{bus.number ? <h1><span>Bus</span> {bus.number}</h1> : <h1>{route.name || 'School bus'}</h1>}<span className="plate">{bus.registration}</span></div>
      <p className="live" role="status"><span className={'dot' + (live ? ' live' : '')}/>{headline}{!s.online && s.queued > 0 && <span className="soft num" style={{ fontWeight: 600 }}>{s.queued} waiting</span>}</p>
    </div></header>
    <main className="main">
      {fresh && <div className="note good enter"><Check size={22} aria-hidden/><div className="grow" style={{ flex: 1 }}><b>This phone is activated.</b><br/>Keep it charging near the windscreen, with this app open.<br/><button className="text-btn" style={{ color: 'inherit', paddingBottom: 0 }} onClick={onSeen}>Got it</button></div></div>}
      <Problem>{problem || s.error}</Problem>
      {!gps.good && gps.help && <div className="note bad" role="alert"><MapPin size={21} aria-hidden/><div style={{ flex: 1 }}><b>{gps.label}.</b> {gps.help}{(s.gps === 'blocked' || s.gps === 'off') && <><br/><button className="text-btn" style={{ color: 'inherit', paddingBottom: 0, textDecoration: 'underline' }} onClick={() => tracker.current?.fixPermissions()}>Check again</button></>}</div></div>}
      <TripPanel key={trip?.id || 'none'} token={token} trip={trip} state={state} reload={async () => { await tracker.current?.sync(true); await load() }}/>
      <section className="stack"><h2>Device health</h2><dl className="health">
        <Health icon={<MapPin/>} name="GPS" value={gps.label} good={gps.good} sub={s.fix?.accuracy ? `Within ${s.fix.accuracy} m` : ''}/>
        <Health icon={s.online ? <Signal/> : <SignalZero/>} name="Internet" value={s.online ? 'Connected' : 'Offline'} good={s.online} sub={s.online ? '' : 'Nothing is lost'}/>
        <Health icon={<CloudUpload/>} name="Last sync" value={s.lastSync ? ago(new Date(s.lastSync).toISOString(), Date.now()) : 'Not yet'} good={!late} sub={s.queued ? `${s.queued} waiting` : 'All sent'}/>
        <Health icon={s.charging ? <BatteryCharging/> : (s.battery ?? 100) < 25 ? <BatteryLow/> : <BatteryMedium/>} name="Battery" value={s.battery === null ? 'Not known' : s.battery + '%'} good={s.battery === null || s.battery >= 25 || !!s.charging} sub={s.charging ? 'Charging' : s.battery === null ? '' : 'Not charging'}/>
      </dl>
        <p className="coords num">{s.fix ? <><b>{s.fix.lat.toFixed(5)}, {s.fix.lng.toFixed(5)}</b><span className="soft">{s.fix.speed === null ? '' : Math.round(s.fix.speed) + ' km/h, '}{ago(new Date(s.fix.at).toISOString(), Date.now())}</span></> : <span className="soft">No coordinates yet</span>}</p>
        {!s.native && <p className="soft small">{s.awake ? 'The screen stays on while this app is open.' : 'Keep the screen on.'} Location is sent only while this app is open. The RADX Bus Android app also sends with the screen off.</p>}
        {s.native && !s.background && <div className="note bad"><MonitorSmartphone size={21} aria-hidden/><div>Location is not allowed all the time, so tracking stops when the screen is off.<br/><button className="text-btn" style={{ color: 'inherit', textDecoration: 'underline', paddingBottom: 0 }} onClick={() => tracker.current?.fixPermissions()}>Allow it</button></div></div>}
      </section>
      <section className="stack"><h2>Crew</h2>{[['Driver', state.driver], ['Attendant', state.cleaner]].map(([role, p]) => { const x = p as Person; return <div className="row" key={role as string}><div className="grow"><span className="soft small">{role as string}</span><br/><b>{x?.name || 'Not assigned'}</b></div>{x?.phone && <a className="icon-btn call" href={'tel:' + x.phone.replace(/[^\d+]/g, '')} aria-label={`Call ${x.name}`}><Phone size={20}/></a>}</div> })}</section>
      {!trip && <section className="stack"><div><h2>{route.name || 'No route assigned'}</h2>{route.start && <p className="soft">{route.start} to {route.end}</p>}</div>
        {route.stops.length > 0 ? <ol className="line">{route.stops.map((x, i) => <li key={i}><span className="pin"/><b>{x.name}</b><span className="soft num small" style={{ textAlign: 'end' }}>{planTime(x.pickup)}{x.pickup && x.drop && <br/>}{planTime(x.drop)}</span></li>)}</ol> : <p className="soft">The school office adds stops under Transport, Routes.</p>}
        {route.stops.some(x => !x.placed) && <p className="soft small">Some stops have no place on the map yet, so arrivals there are not noticed.</p>}</section>}
    </main>
    <Dialog open={setup} onClose={() => setSetup(false)} label="Settings"><div className="stack"><h2>Settings</h2><ThemeChoice/><Install name="Bus Device"/>{!trip && <AppVersion/>}
      <button className="btn quiet wide" onClick={() => { void tracker.current?.sync(true); void load(); setSetup(false) }}><RefreshCw size={20} aria-hidden/>Sync now</button>
      <p className="soft small">Activated {dayIn(state.device.activated_at, serverNow())}. {deviceInfo().model}, {deviceInfo().version}. Only the school office can remove or replace this device.</p>
      <button className="btn wide" onClick={() => setSetup(false)}>Close</button></div></Dialog>
    <UpdateNotice auto quiet={quiet}/>
  </>
}
const Health = ({ icon, name, value, sub, good }: { icon: ReactNode; name: string; value: string; sub?: string; good: boolean }) => <div className={good ? '' : 'is-bad'}><dt>{icon}{name}</dt><dd><b className="num">{value}</b>{sub && <span className="soft small">{sub}</span>}</dd></div>

function TripPanel({ token, trip, state, reload }: { token: string; trip: Trip | null; state: State; reload: () => Promise<void> }) {
  const [direction, setDirection] = useState<Direction>(state.next?.direction || (new Date(serverNow()).getHours() < 12 ? 'morning' : 'evening')), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), [problem, setProblem] = useState('')
  const go = async (what: 'start' | 'end') => { setBusy(true); setProblem(''); setAsk(false); try { await api('device_trip', { do: what, direction }, token); await reload() } catch (e) { setProblem(messageOf(e)) } finally { setBusy(false) } }
  if (trip) {
    const at = atStop(trip), next = nextStop(trip), reached = trip.stops.filter(x => x.arrived_at || x.passed).length
    return <section className="stack trip on-panel"><div className="row"><div className="grow"><span className="soft small">{directionName(trip.direction)}, started {clock(trip.started_at)}</span><h2 style={{ fontSize: 26 }}>{at ? 'At ' + at.name : next ? 'Next: ' + next.name : trip.stops.length ? 'All stops reached' : 'Trip is running'}</h2></div>{trip.stops.length > 0 && <span className="tag num"><Flag size={16} aria-hidden/>{reached} of {trip.stops.length}</span>}</div>
      {(trip.delay_minutes || 0) > 0 && <p><span className="tag bad num">About {trip.delay_minutes} min late</span></p>}
      <Problem>{problem}</Problem>
      {trip.stops.length > 0 && <RouteLine trip={trip}/>}
      <button className="btn stop big wide" disabled={busy} onClick={() => setAsk(true)}>{busy ? <span className="spin"/> : <Square size={20} fill="currentColor" aria-hidden/>}End trip</button>
      <Dialog open={ask} onClose={() => setAsk(false)} label="End this trip"><div className="stack"><h2>End this trip?</h2><p>Parents can then no longer see the bus on the map.</p><button className="btn wide" onClick={() => void go('end')}>End trip</button><button className="btn quiet wide" onClick={() => setAsk(false)}>Keep driving</button></div></Dialog></section>
  }
  return <section className="stack trip"><div><h2 style={{ fontSize: 26 }}>No trip is running</h2><p className="soft">{state.next ? `Next: ${directionName(state.next.direction).toLowerCase()}, ${dayIn(state.next.at, serverNow())} at ${clock(state.next.at)}. It starts by itself when the bus drives off.` : 'The school has not planned trips yet. Start one here.'}</p></div>
    <Problem>{problem}</Problem>
    {state.bus.status !== 'active' ? <p className="note">This bus is not in service at the moment. The school office can change that.</p> : <>
      <div className="seg" role="radiogroup" aria-label="Which trip">{(['morning', 'evening'] as const).map(d => <button key={d} role="radio" aria-checked={direction === d} onClick={() => setDirection(d)}>{d === 'morning' ? 'Morning' : 'Evening'}</button>)}</div>
      <button className="btn big wide" disabled={busy} onClick={() => void go('start')}>{busy ? <span className="spin"/> : <Play size={22} fill="currentColor" aria-hidden/>}Start {direction} trip</button></>}
    {state.last_trip && <p className="soft small">Last: {directionName(state.last_trip.direction).toLowerCase()}, {dayIn(state.last_trip.started_at, serverNow())}, {clock(state.last_trip.started_at)} to {clock(state.last_trip.ended_at)}</p>}</section>
}
