import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BatteryCharging, BatteryLow, BatteryMedium, BusFront, Check, CloudUpload, LocateFixed, Map as MapIcon, MapPin, MonitorSmartphone, Navigation, Phone, Play, RefreshCw, Route, ScanLine, Signal, SignalZero, Smartphone, Square, Sunrise, Sunset, TriangleAlert, UsersRound, WifiOff, X } from 'lucide-react'
import { api, ApiError, isOffline, messageOf, store } from '../shared/api'
import { ago, atStop, clock, dayIn, directionName, nextStop, planTime, type Direction, type NextTrip, type School, type Trip, type TripStop } from '../shared/types'
import { Crest, Dialog, Install, Loading, Problem, RouteLine, serverNow, setServerNow, ThemeChoice } from '../shared/ui'
import Scanner from '../shared/Scanner'
import { started, updatesFor } from '../shared/update'
import UpdateNotice, { AppVersion } from '../shared/UpdateNotice'
import { ahead, mapsLink, MOST } from './maps'
import { deviceInfo, native, TOKEN, Tracker, type Config, type Gps, type Status } from './tracker'

const BusMap = lazy(() => import('../shared/BusMap'))

type Person = { name: string; phone: string | null } | null
type Bus = { number: string | null; registration: string; status: string; capacity: number | null; students: number }
type State = { now: string; school: School; bus: Bus; driver: Person; cleaner: Person; route: { name: string | null; start: string | null; end: string | null; stops: { name: string; pickup: string | null; drop: string | null; placed: boolean; lat?: number | null; lng?: number | null }[] }; place?: { lat: number; lng: number } | null; device: { activated_at: string }; config: Config; trip: Trip | null; last_trip: Trip | null; next: NextTrip }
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
    <header className="field start"><div className="wrap stack"><b className="app-name">RADX Bus Device</b><BusSide/><div className="stack-s"><h1>Connect this phone to a bus</h1><p>The school office shows an activation code under Transport, Bus Devices. Scan it with this phone.</p></div></div></header>
    <main className="main">
      {ended && <Problem>{ended} This phone no longer sends its location.</Problem>}
      <Problem>{problem}</Problem>
      {scan ? <><Scanner onRead={text => { const c = codeIn(text); if (!c) return 'This is not a bus activation code.'; setScan(false); setCode(c) }}/><button className="btn quiet" onClick={() => setScan(false)}>Cancel</button></>
        : <button className="btn big wide" onClick={() => { setProblem(''); setScan(true) }}><ScanLine size={24} aria-hidden/>Scan activation code</button>}
      {!native() && <Install name="Bus Device"/>}
    </main></>
}
/** The side of a school bus, drawn once for the start screen. */
export const BusSide = () => <svg className="bus-side" viewBox="0 0 640 250" role="img" aria-label="School bus"><path d="M0 222h640" stroke="#3d4248" strokeWidth="6"/><path d="M40 60q0-26 26-26h420q30 0 44 26l30 58 34 12q16 6 16 24v52H40z" fill="#F59E0B"/><path d="M40 60q0-26 26-26h420q30 0 44 26H40z" fill="#fff"/><path d="M40 150h570v18H40z" fill="#181b1f"/><path d="M66 74h66v58H66zM146 74h66v58h-66zM226 74h66v58h-66zM306 74h66v58h-66zM386 74h50v58h-50z" fill="#181b1f"/><path d="M78 74h22l-26 58H66v-30zM158 74h22l-26 58h-8v-30zM238 74h22l-26 58h-8v-30zM318 74h22l-26 58h-8v-30z" fill="#5a626a"/><path d="M452 74h84l24 50v82H452z" fill="#181b1f"/><path d="M462 84h34v112h-34zM506 84h24l18 40v72h-42z" fill="#5a626a"/><path d="M592 176h22v14h-22z" fill="#fff"/><path d="M604 200h16v12h-16z" fill="#181b1f"/><circle cx="150" cy="206" r="36" fill="#181b1f"/><circle cx="150" cy="206" r="15" fill="#fff"/><circle cx="410" cy="206" r="36" fill="#181b1f"/><circle cx="410" cy="206" r="15" fill="#fff"/></svg>

const GPS: Record<Gps, { label: string; good: boolean; help?: string }> = {
  starting: { label: 'Starting', good: true }, ok: { label: 'Good signal', good: true }, weak: { label: 'Weak signal', good: false, help: 'Place the phone near the windscreen.' }, searching: { label: 'Searching', good: false, help: 'Place the phone near the windscreen, with a view of the sky.' },
  blocked: { label: 'Not allowed', good: false, help: 'Allow location for this app in the phone settings.' }, off: { label: 'Switched off', good: false, help: 'Turn on Location in the phone settings.' }, none: { label: 'No GPS', good: false, help: 'This device has no GPS. Use another phone.' },
}

type Tab = 'trip' | 'map' | 'stops' | 'crew' | 'phone'
const TABS: [Tab, string, typeof Route][] = [['trip', 'Trip', BusFront], ['map', 'Map', MapIcon], ['stops', 'Stops', Route], ['crew', 'Crew', UsersRound], ['phone', 'Phone', Smartphone]]

/**
 * One screen for a driver who has a second to look. The field at the top says whether the bus can be seen: yellow is fine, grey waits
 * for something, red needs a hand. The dark board names the next stop. The one button that matters stays at the foot of the screen.
 */
function Dashboard({ token, fresh, onSeen, onEnded }: { token: string; fresh: boolean; onSeen: () => void; onEnded: (reason: string) => void }) {
  const [state, setState] = useState(() => store.get<State>('transport-device-state')), [s, setStatus] = useState<Status | null>(null), [problem, setProblem] = useState(''), [tab, setTab] = useState<Tab>('trip'), tracker = useRef<Tracker | null>(null), main = useRef<HTMLElement>(null)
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
  const quiet = () => { const x = tracker.current?.status; return !!x && !!state && !x.trip && !state.trip && x.online && (!x.fix || Date.now() - x.fix.at > 60_000 || (x.fix.speed ?? 0) < 5) && !fresh }
  const tripId = s?.trip?.id; useEffect(() => { if (s?.lastSync) void load() }, [tripId]) // eslint-disable-line react-hooks/exhaustive-deps
  // a trip that starts or ends by itself is shown at once, whatever was open
  useEffect(() => { setTab('trip') }, [tripId])
  useEffect(() => { main.current?.scrollTo(0, 0) }, [tab])
  if (!state || !s) return problem ? <main className="center"><Problem>{problem}</Problem><button className="btn" onClick={() => void load()}>Try again</button></main> : <Loading label={s && !s.online ? 'Waiting for an internet connection' : 'Opening your bus'}/>
  const { bus, route } = state, trip = s.lastSync ? s.trip : state.trip, gps = GPS[s.gps], late = !s.lastSync || Date.now() - s.lastSync > 3 * 60_000, lowBattery = s.battery !== null && s.battery < 25 && !s.charging
  const synced = s.lastSync ? ago(new Date(s.lastSync).toISOString(), Date.now()) : '', waiting = s.queued ? `${s.queued} waiting` : ''
  const asking = s.asking && !s.fix, fixable = asking || s.gps === 'blocked' || s.gps === 'off'
  const [tone, headline, say]: ['good' | 'wait' | 'bad', string, string] = asking ? ['bad', 'Allow location', 'Tap “Allow” when this phone asks for its location.'] : !gps.good && s.gps !== 'weak' ? [s.gps === 'searching' ? 'wait' : 'bad', 'No location', `${gps.label}. ${gps.help}`]
    : !s.online ? ['wait', 'Saving offline', `No internet${waiting && ', ' + waiting}. Nothing is lost.`]
    : late && s.queued ? ['wait', 'Catching up', `${waiting}, being sent now.`]
    : s.fix && !s.tracking ? ['good', 'Ready for the next trip', 'The location is sent only during a trip.']
    : s.fix ? ['good', 'Sending location', s.gps === 'weak' ? `Weak signal. ${gps.help}` : s.queued ? waiting : `All sent, ${synced || 'just now'}`] : ['wait', 'Finding location', 'This takes a moment under the open sky.']
  const Icon = tone === 'good' ? Check : tone === 'bad' ? TriangleAlert : s.online ? LocateFixed : WifiOff
  const alarm = tone === 'bad' || lowBattery || (s.native && !s.background)
  return <div className={'drive ' + tone + (tab === 'map' ? ' on-map' : '')}>
    {tab !== 'map' && <header className="field"><div className="field-top"><Crest school={state.school}/><span className="plate">{bus.registration}</span></div>
      {bus.number ? <h1 className="bus-no"><span>Bus</span> {bus.number}</h1> : <h1 className="bus-no named">{route.name || 'School bus'}</h1>}
      <div className="live" role="status"><i><Icon size={26} strokeWidth={3} aria-hidden/></i><p><b>{headline}</b><span className="num">{say}</span></p>{fixable && <button className="btn dark" onClick={() => tracker.current?.fixPermissions()}>{asking ? 'Ask again' : 'Check again'}</button>}</div>
    </header>}
    <main className="main" ref={main} key={tab}>
      {tab === 'trip' && <>
        {fresh && <div className="note good enter"><Check size={24} aria-hidden/><div><b>This phone is activated.</b> Keep it charging near the windscreen, with this app open.<br/><button className="text-btn" onClick={onSeen}>Got it</button></div></div>}
        <Problem>{problem || s.error}</Problem>
        {lowBattery && <div className="note bad" role="alert"><BatteryLow size={24} aria-hidden/><div><b>Battery {s.battery}%.</b> Plug in the charger.</div></div>}</>}
      {tab === 'trip' && <TripPanel key={trip?.id || 'none'} token={token} trip={trip} state={state} reload={async () => { await tracker.current?.sync(true); await load() }}/>}
      {tab === 'map' && <DriveMap trip={trip} state={state} s={s} say={<button className="map-say" onClick={() => setTab('trip')}><i><Icon size={18} strokeWidth={3} aria-hidden/></i><b role="status">{headline}</b></button>}/>}
      {tab === 'stops' && <Stops trip={trip} state={state}/>}
      {tab === 'crew' && <section className="stack enter"><h2>Crew</h2><ul className="sheet">{([['Driver', state.driver], ['Attendant', state.cleaner]] as [string, Person][]).map(([role, p]) => <li key={role} className="person"><div><span className="soft">{role}</span><b>{p?.name || 'Not assigned'}</b>{p?.phone && <span className="num">{p.phone}</span>}</div>{p?.phone && <a className="btn call" href={'tel:' + p.phone.replace(/[^\d+]/g, '')} aria-label={`Call ${p.name}`}><Phone size={22} aria-hidden/>Call</a>}</li>)}</ul></section>}
      {tab === 'phone' && <>
        <section className="stack enter"><h2>Is this phone ready?</h2><dl className="sheet health">
          <Health icon={<MapPin/>} name="GPS" value={gps.label} good={gps.good} sub={s.fix?.accuracy ? `Within ${s.fix.accuracy} m` : ''}/>
          <Health icon={s.online ? <Signal/> : <SignalZero/>} name="Internet" value={s.online ? 'Connected' : 'Offline'} good={s.online} sub={s.online ? '' : 'Nothing is lost'}/>
          <Health icon={<CloudUpload/>} name="Last sync" value={synced || 'Not yet'} good={!late} sub={waiting || 'All sent'}/>
          <Health icon={s.charging ? <BatteryCharging/> : lowBattery ? <BatteryLow/> : <BatteryMedium/>} name="Battery" value={s.battery === null ? 'Not known' : s.battery + '%'} good={!lowBattery} sub={s.charging ? 'Charging' : s.battery === null ? '' : 'Not charging'}/>
        </dl>
          {s.native && !s.background && <div className="note bad"><MonitorSmartphone size={24} aria-hidden/><div>Location is not allowed all the time, so tracking stops when the screen is off.<br/><button className="text-btn" onClick={() => tracker.current?.fixPermissions()}>Allow it</button></div></div>}
          {!s.native && <p className="soft">{s.awake ? 'The screen stays on while this app is open.' : 'Keep the screen on.'} Location is sent only while this app is open. The RADX Bus Android app also sends with the screen off.</p>}
          <button className="btn quiet wide" onClick={() => { void tracker.current?.sync(true); void load() }}><RefreshCw size={20} aria-hidden/>Sync now</button></section>
        <section className="stack"><h2>Screen</h2><ThemeChoice/><Install name="Bus Device"/></section>
        <section className="stack"><h2>About</h2>{!trip && <AppVersion/>}
          {s.fix && <p className="num">{s.fix.lat.toFixed(5)}, {s.fix.lng.toFixed(5)}<span className="soft">{s.fix.speed === null ? '' : `, ${Math.round(s.fix.speed)} km/h`}, {ago(new Date(s.fix.at).toISOString(), Date.now())}</span></p>}
          <p className="soft">Activated {dayIn(state.device.activated_at, serverNow())}. {deviceInfo().model}, {deviceInfo().version}. Only the school office can remove or replace this device.</p></section></>}
    </main>
    <nav className="tabs" aria-label="Pages">{TABS.map(([k, label, I]) => <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}><I size={26} strokeWidth={tab === k ? 2.6 : 2} aria-hidden/>{label}{k === 'phone' && alarm && <i aria-label="needs attention"/>}</button>)}</nav>
    <UpdateNotice auto quiet={quiet}/>
  </div>
}
const Health = ({ icon, name, value, sub, good }: { icon: ReactNode; name: string; value: string; sub?: string; good: boolean }) => <div className={good ? '' : 'is-bad'}><dt>{icon}{name}</dt><dd><b className="num">{value}</b>{sub && <span className="soft num">{sub}</span>}</dd></div>

/** The map alone on the screen: this bus where the phone knows it to be, the stops, and the next one. Without a trip the stops of the route. */
const WORDS = { map: 'Map with this bus', yours: 'Next stop', school: 'School', bus: 'Bus', route: 'Whole route', show: 'Show on the map', closer: 'Closer', wider: 'Wider', streets: 'Streets', satellite: 'Satellite', hybrid: 'Satellite with names', kind: 'Map type', large: 'Large map', failed: 'The street map could not be loaded. The bus and the stops are still shown.', noPhoto: 'The satellite pictures could not be loaded. The street map is shown.' }
function DriveMap({ trip, state: { bus, route, place, next: plan }, s, say }: { trip: Trip | null; state: State; s: Status; say: ReactNode }) {
  const blank = { planned_at: null, arrived_at: null, departed_at: null, passed: false, eta: null, basis: null } as const, { fix } = s
  const stops: TripStop[] = trip ? trip.stops : [...route.stops.map((x, i) => ({ key: String(i), name: x.name, lat: x.lat ?? null, lng: x.lng ?? null, ...blank })), ...(place ? [{ key: 'school', name: 'School', ...place, ...blank }] : [])]
  const [open, setOpen] = useState(false), direction = trip?.direction || plan?.direction || (new Date(serverNow()).getHours() < 12 ? 'morning' : 'evening'), way = ahead(trip, route.stops.map(x => ({ lat: x.lat ?? null, lng: x.lng ?? null })), place, direction)
  const at = trip && atStop(trip), next = trip && nextStop(trip), show = at || next, old = !fix || Date.now() - fix.at > 90_000, time = show && (show.arrived_at || show.eta || show.planned_at)
  return <Suspense fallback={<Loading label="Opening the map"/>}><BusMap position={fix && { lat: fix.lat, lng: fix.lng, speed: fix.speed, heading: fix.heading ?? null, at: new Date(fix.at).toISOString() }} stops={stops} path={null} mine={next?.key || null} stale={old} label={bus.number ? 'Bus ' + bus.number : 'This bus'} detail={!old && fix?.speed != null ? `${Math.round(fix.speed)} km/h` : ''} top={78} words={WORDS}>
    {open && way.length > 0 ? <section className="map-go"><div><h2>Open Google Maps</h2><button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}><X size={24} aria-hidden/></button></div>
      <a className="btn big wide" href={mapsLink(way, true)} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}><Navigation size={22} aria-hidden/>{way.length > 1 ? trip ? 'All stops ahead' : 'The whole route' : 'Start'}</a>
      <a className="btn quiet wide" href={mapsLink(way.slice(0, 1), false)} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}><Route size={22} aria-hidden/>{way.length > 1 ? trip ? 'Roads to the next stop' : 'Roads to the first stop' : 'Possible roads'}</a>
      {way.length > MOST && <p>Google Maps takes {MOST} stops at a time. Open it again here for the others.</p>}
      {trip && !(s.native && s.background) && <p className="warn"><TriangleAlert size={22} aria-hidden/><span>Parents do not see the bus move while Google Maps covers this app. Come back here after looking.</span></p>}</section>
    : <section className="map-next"><p>{at ? 'Now at' : next ? 'Next stop' : trip ? directionName(trip.direction) : 'No trip is running'}</p><div><h2>{show ? show.name : trip ? trip.stops.length ? 'All stops reached' : 'Trip is running' : plan ? directionName(plan.direction) : 'Ready to start'}</h2>{(time || (!trip && plan)) && <b className="num">{clock(time || plan!.at)}</b>}</div>{way.length > 0 && <button className="btn wide" onClick={() => setOpen(true)}><Navigation size={21} aria-hidden/>Show me the way</button>}</section>}</BusMap>{say}</Suspense>
}

/** The whole route: with its times while a trip runs, otherwise the timetable of both ways. */
function Stops({ trip, state: { route } }: { trip: Trip | null; state: State }) {
  if (trip?.stops.length) return <section className="stack enter"><div><h2>{directionName(trip.direction)}</h2><p className="soft">Started {clock(trip.started_at)}</p></div><div className="sheet pad"><RouteLine trip={trip}/></div></section>
  return <section className="stack enter"><div><h2>{route.name || 'No route assigned'}</h2>{route.start && <p className="soft">{route.start} to {route.end}</p>}</div>
    {route.stops.length > 0 ? <table className="sheet times"><thead><tr><th>Stop</th><th>Morning</th><th>Evening</th></tr></thead><tbody>{route.stops.map((x, i) => <tr key={i}><td><b>{x.name}</b></td><td className="num">{planTime(x.pickup) || '–'}</td><td className="num">{planTime(x.drop) || '–'}</td></tr>)}</tbody></table> : <p className="soft">The school office adds stops under Transport, Routes.</p>}
    {route.stops.some(x => !x.placed) && <p className="soft">Some stops have no place on the map yet, so arrivals there are not noticed.</p>}</section>
}

function TripPanel({ token, trip, state, reload }: { token: string; trip: Trip | null; state: State; reload: () => Promise<void> }) {
  const [direction, setDirection] = useState<Direction>(state.next?.direction || (new Date(serverNow()).getHours() < 12 ? 'morning' : 'evening')), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), [problem, setProblem] = useState('')
  const go = async (what: 'start' | 'end') => { setBusy(true); setProblem(''); setAsk(false); try { await api('device_trip', { do: what, direction }, token); await reload() } catch (e) { setProblem(messageOf(e)) } finally { setBusy(false) } }
  if (trip) {
    const at = atStop(trip), next = nextStop(trip), show = at || next, reached = trip.stops.filter(x => x.arrived_at || x.passed).length, after = at ? next : next && trip.stops[trip.stops.indexOf(next) + 1], late = trip.delay_minutes || 0
    const time = (x: TripStop) => clock(x.arrived_at || x.eta || x.planned_at)
    return <><section className="board enter" key={show?.key} aria-live="polite"><p className="board-top"><span>{at ? 'Now at' : next ? 'Next stop' : directionName(trip.direction)}</span>{late > 0 && <em className="num">{late} min late</em>}</p>
      <h2>{show ? show.name : trip.stops.length ? 'All stops reached' : 'Trip is running'}</h2>
      {show && time(show) && <p className="board-time num"><b>{time(show)}</b> {at ? 'reached' : show.eta ? 'expected' : 'by timetable'}</p>}
      {trip.stops.length > 0 && <div className="board-way"><div className="ticks" aria-hidden>{trip.stops.map(x => <i key={x.key} className={x.arrived_at || x.passed ? 'done' : x === next ? 'next' : ''}/>)}</div><span className="num">{reached} of {trip.stops.length} stops reached</span></div>}</section>
      {after && <p className="then"><span className="soft">Then</span><b>{after.name}</b><span className="num">{time(after)}</span></p>}
      {trip.stops.length > 0 && <div className="sheet pad wide-only"><RouteLine trip={trip}/></div>}
      <Problem>{problem}</Problem>
      <div className="act"><button className="btn stop big wide" disabled={busy} onClick={() => setAsk(true)}>{busy ? <span className="spin"/> : <Square size={20} fill="currentColor" aria-hidden/>}End trip</button></div>
      <Dialog open={ask} onClose={() => setAsk(false)} label="End this trip"><div className="stack"><h2>End this trip?</h2><p>Parents can then no longer see the bus on the map.</p><button className="btn quiet big wide" onClick={() => setAsk(false)}>Keep driving</button><button className="btn stop big wide" onClick={() => void go('end')}>Yes, end trip</button></div></Dialog></>
  }
  return <><section className="board enter"><p className="board-top"><span>No trip is running</span></p>
    {state.next ? <><h2>{directionName(state.next.direction)}</h2><p className="board-time num"><b>{clock(state.next.at)}</b> {dayIn(state.next.at, serverNow())}</p><p>It starts by itself when the bus drives off.</p></> : <><h2>Ready to start</h2><p>The school has not planned trips yet. Start one here.</p></>}</section>
    {state.last_trip && <p className="soft num">Last: {directionName(state.last_trip.direction).toLowerCase()}, {dayIn(state.last_trip.started_at, serverNow())}, {clock(state.last_trip.started_at)} to {clock(state.last_trip.ended_at)}</p>}
    <Problem>{problem}</Problem>
    {state.bus.status !== 'active' ? <p className="note">This bus is not in service at the moment. The school office can change that.</p> : <div className="act">
      <div className="seg" role="radiogroup" aria-label="Which trip">{(['morning', 'evening'] as const).map(d => <button key={d} role="radio" aria-checked={direction === d} onClick={() => setDirection(d)}>{d === 'morning' ? <Sunrise size={20} aria-hidden/> : <Sunset size={20} aria-hidden/>}{d === 'morning' ? 'Morning' : 'Evening'}</button>)}</div>
      <button className="btn big wide" disabled={busy} onClick={() => void go('start')}>{busy ? <span className="spin"/> : <Play size={22} fill="currentColor" aria-hidden/>}Start {direction} trip</button></div>}</>
}
